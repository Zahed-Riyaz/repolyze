// eval/answers/ollama.js — the answer eval's Ollama harness (no real Ollama needed)
const test = require("node:test");
const assert = require("node:assert/strict");
const { wrapOllamaFetch, truncatedInLog, EVAL_ENV } = require("../eval/answers/ollama");

// A fake Ollama: records each request, answers with the given NDJSON lines
function fakeOllama(lines) {
  const calls = [];
  const inner = async (url, init) => {
    calls.push({ url, body: init?.body ? JSON.parse(init.body) : null });
    return new Response(lines.map(l => JSON.stringify(l)).join("\n") + "\n");
  };
  return { inner, calls };
}
const chatBody = { model: "llama3.1:8b", stream: true, messages: [{ role: "system", content: "abcd" }, { role: "user", content: "123456" }], options: { temperature: 0.2, num_ctx: 16384 } };
const post = (body) => ({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

test("wrapper merges temperature and seed, keeps num_ctx, rewrites the port", async () => {
  const { inner, calls } = fakeOllama([{ done: true, prompt_eval_count: 1, eval_count: 1 }]);
  const f = wrapOllamaFetch({ inner, target: "http://127.0.0.1:11435", temperature: 0, seed: 42, onCall() {} });
  await (await f("http://localhost:11434/api/chat", post(chatBody))).text();
  assert.equal(calls[0].url, "http://127.0.0.1:11435/api/chat");
  assert.deepEqual(calls[0].body.options, { num_ctx: 16384, temperature: 0, seed: 42 });
  assert.equal(calls[0].body.model, "llama3.1:8b");
});

test("wrapper passes the stream through and reports the final counts", async () => {
  const lines = [{ message: { content: "Hi" }, done: false }, { done: true, prompt_eval_count: 900, eval_count: 12 }];
  const { inner } = fakeOllama(lines);
  const seen = [];
  const f = wrapOllamaFetch({ inner, target: "http://127.0.0.1:11435", temperature: 0, seed: 42, onCall: (c) => seen.push(c) });
  const text = await (await f("http://localhost:11434/api/chat", post(chatBody))).text();
  assert.equal(text, lines.map(l => JSON.stringify(l)).join("\n") + "\n");
  assert.deepEqual(seen, [{ numCtx: 16384, promptChars: 10, promptEvalCount: 900, evalCount: 12, done: true }]);
});

test("a stream with no done line reports done:false", async () => {
  const { inner } = fakeOllama([{ message: { content: "Hi" }, done: false }]);
  const seen = [];
  const f = wrapOllamaFetch({ inner, target: "http://127.0.0.1:11435", temperature: 0, seed: 42, onCall: (c) => seen.push(c) });
  await (await f("http://localhost:11434/api/chat", post(chatBody))).text();
  assert.equal(seen.length, 1);
  assert.equal(seen[0].done, false);
});

test("non-chat URLs go to inner unchanged", async () => {
  const { inner, calls } = fakeOllama([]);
  const f = wrapOllamaFetch({ inner, target: "http://127.0.0.1:11435", temperature: 0, seed: 42, onCall() {} });
  await f("https://example.com/x", { method: "GET" });
  assert.equal(calls[0].url, "https://example.com/x");
});

test("the harness keeps the fetch it loaded with, even after loadPanel replaces global.fetch", async () => {
  const saved = globalThis.fetch;
  const seen = [];
  globalThis.fetch = async (url) => { seen.push(String(url)); return new Response(JSON.stringify({ done: true, prompt_eval_count: 5 }) + "\n"); };
  delete require.cache[require.resolve("../eval/answers/ollama")];
  const fresh = require("../eval/answers/ollama");
  globalThis.fetch = async () => { throw new Error("replaced by loadPanel"); };
  try {
    const calls = [];
    const f = fresh.wrapOllamaFetch({ target: "http://127.0.0.1:11435", temperature: 0, seed: 1, onCall: (c) => calls.push(c) });
    await (await f("http://localhost:11434/api/chat", post(chatBody))).text();
    assert.deepEqual(seen, ["http://127.0.0.1:11435/api/chat"]);
    assert.equal(calls[0].promptEvalCount, 5);
    assert.equal(fresh.realFetch, fresh.realFetch); // exported for the runner and probe
    assert.equal(typeof fresh.realFetch, "function");
  } finally {
    globalThis.fetch = saved;
    delete require.cache[require.resolve("../eval/answers/ollama")];
  }
});

test("truncatedInLog finds Ollama's warning", () => {
  assert.equal(truncatedInLog('level=WARN msg="truncating input prompt" limit=8192 prompt=9100'), true);
  assert.equal(truncatedInLog("level=INFO msg=ok"), false);
});

test("the eval server's settings are fixed", () => {
  assert.deepEqual(EVAL_ENV, { OLLAMA_HOST: "127.0.0.1:11435", OLLAMA_NUM_PARALLEL: "1", OLLAMA_MAX_LOADED_MODELS: "1", OLLAMA_KEEP_ALIVE: "10m" });
});

test("a non-ok Ollama response is reported as not done", async () => {
  const inner = async () => new Response("model crashed", { status: 500 });
  const seen = [];
  const f = wrapOllamaFetch({ inner, target: "http://127.0.0.1:11435", temperature: 0, seed: 1, onCall: (c) => seen.push(c) });
  await (await f("http://localhost:11434/api/chat", post(chatBody))).text();
  assert.equal(seen.length, 1);
  assert.equal(seen[0].done, false);
});

test("a run is done only when every model call finished", () => {
  const { allCallsDone } = require("../eval/answers/ollama");
  assert.equal(allCallsDone([{ done: false }, { done: true }]), false); // a failed picker call
  assert.equal(allCallsDone([{ done: true }, { done: true }]), true);
  assert.equal(allCallsDone([]), false);
});

test("startEvalServer refuses a port something is already answering on", async () => {
  const http = require("http");
  const srv = http.createServer((req, res) => res.end('{"version":"0.0.1"}')).listen(0);
  await new Promise(r => srv.once("listening", r));
  const { startEvalServer } = require("../eval/answers/ollama");
  const log = require("path").join(require("os").tmpdir(), `ollama-test-${process.pid}.log`);
  try {
    await assert.rejects(startEvalServer({ logPath: log, port: srv.address().port }), /already in use/);
  } finally { srv.close(); }
});
