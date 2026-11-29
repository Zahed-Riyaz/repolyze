// chrome.* stand-in for running extension pages outside an extension. Storage lives on the top window so every frame shares it.
(() => {
  if (!location.pathname.startsWith("/ext/")) return;
  const top = window.top;
  top.__store ||= { local: {}, session: {} };
  top.__changed ||= [];
  const area = (name) => ({
    async get(keys) {
      const d = top.__store[name];
      const list = keys == null ? Object.keys(d) : Array.isArray(keys) ? keys : typeof keys === "string" ? [keys] : Object.keys(keys);
      const out = {};
      for (const k of list) if (k in d) out[k] = structuredClone(d[k]); else if (keys && typeof keys === "object" && !Array.isArray(keys)) out[k] = keys[k];
      return out;
    },
    async set(obj) {
      const changes = {};
      for (const [k, v] of Object.entries(obj)) { changes[k] = { oldValue: top.__store[name][k], newValue: structuredClone(v) }; top.__store[name][k] = structuredClone(v); }
      top.__changed.forEach(fn => { try { fn(changes, name); } catch {} });
    },
    async remove(keys) { for (const k of [].concat(keys)) delete top.__store[name][k]; },
    async clear() { top.__store[name] = {}; },
  });
  const ev = () => ({ addListener() {}, removeListener() {} });
  const base = location.origin + "/ext/";
  window.chrome = {
    storage: { local: area("local"), session: area("session"), sync: area("local"), onChanged: { addListener: fn => top.__changed.push(fn) } },
    tabs: {
      query: async () => [{ id: 1, windowId: 1, active: true, url: top.__demoUrl }],
      get: async () => ({ id: 1, windowId: 1, url: top.__demoUrl }),
      create: async ({ url }) => { top.__openTab?.(url); return { id: 2 }; },
      update: async () => ({}),
      onUpdated: ev(), onActivated: ev(),
    },
    windows: { getCurrent: async () => ({ id: 1 }) },
    runtime: { getURL: p => base + p, sendMessage: async () => { throw new Error("no receiver"); }, onMessage: ev(), id: "demo" },
    sidePanel: { open: async () => {} },
  };
})();
