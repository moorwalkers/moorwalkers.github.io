// Browser entry: loads data (backend first, in-browser fallback), caches it, renders it.
import { CONFIG, mergeConfig } from "./config.js";
import { getTargetDate } from "./dates.js";
import { buildNightSky } from "./engine.js";
import { computeSatellites } from "./satellites.js";
import { renderError, renderLoading, renderSummary, renderWidget } from "./ui.js";

const NIGHT_KEY = "dns:night-mode";
const DATA_KEY = (iso) => `dns:v4:data:${iso}`;

const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* storage unavailable: preference simply isn't persisted */ } }
};

async function timedFetch(url, ms, parse = "json") {
  const res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(ms) });
  if (!res.ok) throw new Error(`HTTP ${res.status} from ${new URL(url, location.href).host}`);
  return parse === "text" ? res.text() : res.json();
}

async function fetchBackend(config, iso) {
  const data = await timedFetch(`${config.backendUrl}?date=${iso}`, config.requestTimeoutMs * 2);
  if (!data?.target || !Array.isArray(data.sources) || !data.satellites) throw new Error("Malformed backend response");
  return data;
}

async function calculateInBrowser(config, target) {
  const catalogue = await timedFetch(new URL("../data/sky-objects.json", import.meta.url).href, config.requestTimeoutMs);
  const fetchJson = (url) => timedFetch(url, config.requestTimeoutMs);
  return buildNightSky({
    target, config, catalogue, fetchJson, fetchText: (u) => timedFetch(u, config.requestTimeoutMs, "text"),
    providers: { computeSatellites }
  });
}

export async function loadData(config, { force = false, now = new Date() } = {}) {
  const target = getTargetDate(now, config);
  const key = DATA_KEY(target.iso);
  let cached = null;
  try { cached = JSON.parse(store.get(key) || "null"); } catch { cached = null; }
  const fresh = cached && Date.now() - cached.fetchedAt < config.cacheTtlMinutes.client * 60e3;
  if (fresh && !force) return { data: cached.data, meta: { fetchedAt: cached.fetchedAt, mode: cached.mode, cached: true } };
  let backendError = null;
  if (config.backendUrl) {
    try {
      const data = await fetchBackend(config, target.iso);
      const out = { data, meta: { fetchedAt: Date.now(), mode: "backend" } };
      store.set(key, JSON.stringify({ ...out.meta, data }));
      return out;
    } catch (err) { console.warn("[app] backend unavailable, calculating in browser", err); backendError = err; }
  }
  try {
    const data = JSON.parse(JSON.stringify(await calculateInBrowser(config, target)));
    const out = { data, meta: { fetchedAt: Date.now(), mode: "browser" } };
    store.set(key, JSON.stringify({ ...out.meta, data }));
    return out;
  } catch (err) {
    console.error("[app] browser calculation failed", err);
    if (cached) return { data: cached.data, meta: { fetchedAt: cached.fetchedAt, mode: cached.mode, cached: true, backendError } };
    throw err;
  }
}

export function mount(el, options = {}) {
  const config = mergeConfig(CONFIG, options.config ?? {});
  if (options.backendUrl !== undefined) config.backendUrl = options.backendUrl;
  const summary = options.mode === "summary";
  const fullUrl = options.fullUrl || "dartmoor-night-sky.html";
  el.classList.add("dns");
  el.classList.toggle("dns--summary", summary);
  let nightMode = store.get(NIGHT_KEY) === "1";
  let state = { phase: "loading" };

  function render() {
    el.dataset.theme = nightMode ? "night" : "default";
    if (state.phase === "loading") el.innerHTML = renderLoading();
    else if (state.phase === "error") el.innerHTML = renderError("We couldn't load the sky guide. Check your connection and try again.");
    else el.innerHTML = summary
      ? renderSummary(state.data, { fullUrl })
      : renderWidget(state.data, { nightMode, meta: state.meta });
  }
  async function load(force = false) {
    state = { phase: "loading" }; render();
    try {
      const { data, meta } = await loadData(config, { force });
      state = { phase: "ready", data, meta };
    } catch { state = { phase: "error" }; }
    render();
  }
  el.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-action]");
    if (!btn) return;
    if (btn.dataset.action === "night") {
      nightMode = !nightMode; store.set(NIGHT_KEY, nightMode ? "1" : "0"); render();
      el.querySelector('[data-action="night"]')?.focus();
    } else if (btn.dataset.action === "retry") load(true);
  });
  load();
  return { reload: () => load(true), setNightMode(v) { nightMode = !!v; store.set(NIGHT_KEY, v ? "1" : "0"); render(); } };
}

if (typeof document !== "undefined") {
  const auto = document.getElementById("dartmoor-night-sky");
  if (auto && !auto.dataset.manual) mount(auto, {
    backendUrl: auto.dataset.backendUrl,
    mode: auto.dataset.mode,
    fullUrl: auto.dataset.fullUrl
  });
}
