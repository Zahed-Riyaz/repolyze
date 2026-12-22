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

  // Ask: replays a recorded real answer (www/replies.json) as the provider's stream,
  // faster than it was written. Only that question's answer: a request to pick files or functions, or any other
  // question, fails, so nothing is made up.
  const realFetch = window.fetch.bind(window);
  window.fetch = async (url, init) => {
    if (!String(url).startsWith("https://generativelanguage.googleapis.com/")) return realFetch(url, init);
    const text = JSON.parse(init.body).contents.at(-1).parts.map(p => p.text).join("");
    const hit = (await (await realFetch("/replies.json")).json()).find(r => text.includes("<repository_context>") && text.includes(`Question: ${r.question}`));
    if (!hit) throw new Error("no recorded answer for this question");
    const enc = new TextEncoder(), words = hit.answer.match(/\S+\s*/g);
    return new Response(new ReadableStream({ async start(c) {
      await new Promise(r => setTimeout(r, 900));
      for (let i = 0; i < words.length; i += 3) {
        c.enqueue(enc.encode(`data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: words.slice(i, i + 3).join("") }] } }] })}\n\n`));
        await new Promise(r => setTimeout(r, 45));
      }
      c.close();
    } }), { headers: { "content-type": "text/event-stream" } });
  };
})();
