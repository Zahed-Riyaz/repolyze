// ── The answer eval's Ollama harness ─────────────────────────────────────────
// The eval runs its own `ollama serve` on 127.0.0.1:11435 with fixed settings,
// so it's isolated from the owner's Ollama (port 11434) and its log can be read
// for "truncating input prompt". The extension calls localhost:11434; the fetch
// wrapper sends those calls to the eval's server, merges temperature and seed
// into the request's options (keeping production's num_ctx), and reads Ollama's
// final stream line for its token counts.

const fs = require("fs");
const { spawn } = require("child_process");

// The real fetch, kept from load time: loadPanel() replaces global.fetch with
// the repo stand-in, so every Ollama call here must use this one
const realFetch = globalThis.fetch;

const EVAL_PORT = 11435;
const EVAL_ENV = {
  OLLAMA_HOST: `127.0.0.1:${EVAL_PORT}`,
  OLLAMA_NUM_PARALLEL: "1",
  OLLAMA_MAX_LOADED_MODELS: "1",
  OLLAMA_KEEP_ALIVE: "10m",
};
const EVAL_URL = `http://127.0.0.1:${EVAL_PORT}`;
const PRODUCTION_URL = "http://localhost:11434";

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// Starts `ollama serve` on the eval's port, its output appended to logPath
async function startEvalServer({ logPath, port = EVAL_PORT }) {
  const url = `http://127.0.0.1:${port}`;
  // Something already answering here (an orphaned eval server, another Ollama) would be
  // used silently with unknown settings and a log we can't read: refuse instead
  if (await realFetch(`${url}/api/version`).then(r => r.ok, () => false)) {
    throw new Error(`port ${port} is already in use by another server (an earlier eval's Ollama?) — stop it first (lsof -i :${port})`);
  }
  const fd = fs.openSync(logPath, "a");
  const env = { ...process.env, ...EVAL_ENV, OLLAMA_HOST: `127.0.0.1:${port}` };
  delete env.OLLAMA_CONTEXT_LENGTH; // every request sets num_ctx itself
  let spawnError = null;
  const child = spawn("ollama", ["serve"], { env, stdio: ["ignore", fd, fd] });
  child.on("error", (err) => { spawnError = err; });
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    if (spawnError || child.exitCode != null) break;
    try { if ((await realFetch(`${url}/api/version`)).ok) break; } catch { /* not up yet */ }
    await sleep(250);
  }
  const up = child.exitCode == null && !spawnError && await realFetch(`${url}/api/version`).then(r => r.ok, () => false);
  if (!up) {
    child.kill();
    fs.closeSync(fd);
    throw new Error(`Ollama didn't start on ${port} — is it installed? (log: ${logPath})`);
  }
  return {
    url,
    logOffset: () => fs.statSync(logPath).size,
    logSince: (offset) => {
      const size = fs.statSync(logPath).size;
      if (size <= offset) return "";
      const buf = Buffer.alloc(size - offset);
      const rfd = fs.openSync(logPath, "r");
      fs.readSync(rfd, buf, 0, buf.length, offset);
      fs.closeSync(rfd);
      return buf.toString("utf8");
    },
    stop: async () => {
      child.kill();
      await new Promise(r => (child.exitCode != null ? r() : child.once("exit", r)));
      fs.closeSync(fd);
    },
  };
}

// Models loaded on the owner's own Ollama; [] when it isn't running
async function loadedOnOwnServer(base = "http://127.0.0.1:11434") {
  try {
    const res = await realFetch(`${base}/api/ps`);
    if (!res.ok) return [];
    return ((await res.json()).models || []).map(m => m.name);
  } catch { return []; }
}

// What a results file records about the server and model
async function serverSetup(url, model) {
  const { version } = await (await realFetch(`${url}/api/version`)).json();
  const { models = [] } = await (await realFetch(`${url}/api/tags`)).json();
  const m = models.find(x => x.name === model || x.name === `${model}:latest`);
  if (!m) throw new Error(`model not pulled: ${model}`);
  return { ollamaVersion: version, model, digest: m.digest, env: { ...EVAL_ENV } };
}

// fetch → fetch: rewrites the extension's Ollama calls to `target`, sets the
// sampling options, and reports { numCtx, promptChars, promptEvalCount,
// evalCount, done } for each chat call through onCall
function wrapOllamaFetch({ inner = realFetch, target, temperature, seed, onCall }) {
  return async (url, init = {}) => {
    const u = String(url);
    if (!u.startsWith(PRODUCTION_URL)) return inner(url, init);
    const rewritten = target + u.slice(PRODUCTION_URL.length);
    if (!u.endsWith("/api/chat") || !init.body) return inner(rewritten, init);

    const body = JSON.parse(init.body);
    body.options = { ...(body.options || {}), temperature, seed };
    const promptChars = (body.messages || []).reduce((n, m) => n + String(m.content || "").length, 0);
    const res = await inner(rewritten, { ...init, body: JSON.stringify(body) });
    if (!res.ok || !res.body) {
      // An error status (or no stream) is a call that didn't finish
      onCall({ numCtx: body.options.num_ctx ?? null, promptChars, promptEvalCount: null, evalCount: null, done: false });
      return res;
    }

    const call = { numCtx: body.options.num_ctx ?? null, promptChars, promptEvalCount: null, evalCount: null, done: false };
    let reported = false;
    const report = () => { if (!reported) { reported = true; onCall({ ...call }); } };
    const decoder = new TextDecoder();
    let buf = "";
    const readLine = (line) => {
      if (!line.trim()) return;
      try {
        const evt = JSON.parse(line);
        if (evt.done) {
          call.done = true;
          call.promptEvalCount = evt.prompt_eval_count ?? null;
          call.evalCount = evt.eval_count ?? null;
          report(); // the extension stops reading at the done line
        }
      } catch { /* not JSON */ }
    };
    const tap = new TransformStream({
      transform(chunk, controller) {
        buf += decoder.decode(chunk, { stream: true });
        const lines = buf.split("\n");
        buf = lines.pop();
        lines.forEach(readLine);
        controller.enqueue(chunk);
      },
      flush() { readLine(buf); report(); },
    });
    return new Response(res.body.pipeThrough(tap), { status: res.status, statusText: res.statusText, headers: res.headers });
  };
}

const truncatedInLog = (text) => /truncating input prompt/i.test(text || "");

// A question's run counts only when every model call finished — the file picker's
// call failing is swallowed by the extension (it falls back to path ranking)
const allCallsDone = (calls) => calls.length > 0 && calls.every(c => c.done);

module.exports = { realFetch, allCallsDone, EVAL_ENV, EVAL_URL, startEvalServer, loadedOnOwnServer, serverSetup, wrapOllamaFetch, truncatedInLog };
