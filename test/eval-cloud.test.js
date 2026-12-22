// eval/answers/cloud.js: running the answer eval on a cloud model (Gemini or Claude) with a hard spending cap
const test = require("node:test");
const assert = require("node:assert/strict");
const C = require("../eval/answers/cloud");

const CLAUDE = "https://api.anthropic.com/v1/messages";
const GEMINI = "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:streamGenerateContent?alt=sse";
const claudeReply = (input, output) => [
  { type: "message_start", message: { usage: { input_tokens: input, output_tokens: 1 } } },
  { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "hi" } },
  { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: output } },
  { type: "message_stop" },
].map(e => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join("");
const geminiReply = (input, output, thoughts = 0) => [
  { candidates: [{ content: { parts: [{ text: "hel" }] } }], usageMetadata: { promptTokenCount: input } },
  { candidates: [{ content: { parts: [{ text: "lo" }] }, finishReason: "STOP" }], usageMetadata: { promptTokenCount: input, candidatesTokenCount: output, thoughtsTokenCount: thoughts } },
].map(e => `data: ${JSON.stringify(e)}\r\n\r\n`).join("");
const read = (res) => new Response(res.body).text();
const noWait = async () => {};

test("prices are known for the models the eval may run, and an unknown model is refused", () => {
  assert.deepEqual(C.priceFor("gemini", "gemini-3.5-flash-lite"), { input: 0.30, output: 2.50 });
  assert.deepEqual(C.priceFor("gemini", "gemini-2.5-flash-lite"), { input: 0.10, output: 0.40 });
  assert.deepEqual(C.priceFor("anthropic", "claude-haiku-5-5"), { input: 0.10, output: 0.50 });
  assert.throws(() => C.priceFor("gemini", "gemini-unknown"), /no price/);
  assert.equal(C.DEFAULT_MODEL.gemini, "gemini-3.5-flash-lite");
});

test("Gemini: tokens (thinking counted as output) and cost read from the stream, passed through unchanged", async () => {
  const body = geminiReply(10_000, 1_000, 3_000);
  const calls = [];
  const budget = C.createBudget({ provider: "gemini", model: "gemini-3.5-flash-lite", maxUsd: 1 });
  const f = C.wrapCloudFetch({ inner: async () => new Response(body), budget, onCall: (c) => calls.push(c), wait: noWait });
  assert.equal(await read(await f(GEMINI, { method: "POST", body: "{}" })), body);
  assert.deepEqual(calls, [{ input: 10_000, output: 4_000, usd: 0.013, done: true }]); // 10k×0.30 + 4k×2.50 per 1M
  assert.equal(budget.spent, 0.013);
});

test("Claude: tokens and cost read from the stream", async () => {
  const calls = [];
  const budget = C.createBudget({ provider: "anthropic", model: "claude-haiku-5-5", maxUsd: 1 });
  const f = C.wrapCloudFetch({ inner: async () => new Response(claudeReply(10_000, 2_000)), budget, onCall: (c) => calls.push(c), wait: noWait });
  await read(await f(CLAUDE, { method: "POST", body: "{}" }));
  assert.deepEqual(calls, [{ input: 10_000, output: 2_000, usd: 0.002, done: true }]);
});

test("the cap stops the next call before anything is sent", async () => {
  let sent = 0;
  const budget = C.createBudget({ provider: "gemini", model: "gemini-3.5-flash-lite", maxUsd: 0.01 });
  const f = C.wrapCloudFetch({ inner: async () => { sent++; return new Response(geminiReply(10_000, 4_000)); }, budget, onCall: () => {}, wait: noWait });
  await read(await f(GEMINI, { method: "POST", body: "{}" })); // $0.013 ≥ $0.01
  await assert.rejects(f(GEMINI, { method: "POST", body: "{}" }), /spending cap of \$0\.01 reached/);
  assert.equal(sent, 1, "the second request never left");
  assert.equal(budget.stopped, true);
});

test("a rate limit (429, not billed) waits as long as the API asks and tries again, up to 5 times", async () => {
  const waits = [];
  let n = 0;
  const limited = () => new Response(JSON.stringify({ error: { details: [{ "@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay: "7s" }] } }), { status: 429 });
  const budget = C.createBudget({ provider: "gemini", model: "gemini-3.5-flash-lite", maxUsd: 1 });
  const f = C.wrapCloudFetch({ inner: async () => (++n <= 2 ? limited() : new Response(geminiReply(100, 10))), budget, onCall: () => {}, wait: async (ms) => waits.push(ms) });
  const res = await f(GEMINI, { method: "POST", body: "{}" });
  assert.equal(res.status, 200);
  assert.deepEqual(waits, [8000, 8000], "the asked delay plus a second");

  let m = 0;
  const g = C.wrapCloudFetch({ inner: async () => { m++; return limited(); }, budget, onCall: () => {}, wait: noWait });
  assert.equal((await g(GEMINI, { method: "POST", body: "{}" })).status, 429, "gives up and lets the extension report it");
  assert.equal(m, 6, "1 try + 5 retries");
});

test("an error status counts as a call that didn't finish and costs nothing", async () => {
  const calls = [];
  const budget = C.createBudget({ provider: "gemini", model: "gemini-3.5-flash-lite", maxUsd: 1 });
  const f = C.wrapCloudFetch({ inner: async () => new Response("{}", { status: 400 }), budget, onCall: (c) => calls.push(c), wait: noWait });
  assert.equal((await f(GEMINI, { method: "POST", body: "{}" })).status, 400);
  assert.deepEqual(calls, [{ input: 0, output: 0, usd: 0, done: false }]);
  assert.equal(budget.spent, 0);
});

test("other hosts pass straight through, uncounted", async () => {
  const budget = C.createBudget({ provider: "gemini", model: "gemini-3.5-flash-lite", maxUsd: 0 });
  const f = C.wrapCloudFetch({ inner: async (u) => new Response(String(u)), budget, onCall: () => assert.fail("counted"), wait: noWait });
  assert.equal(await read(await f("https://raw.githubusercontent.com/x")), "https://raw.githubusercontent.com/x");
});

test("the key comes from the environment or .env, and a placeholder is refused", () => {
  assert.equal(C.readKey("gemini", { GEMINI_API_KEY: "AIza-real" }), "AIza-real");
  assert.equal(C.readKey("anthropic", { ANTHROPIC_API_KEY: "sk-ant-real" }), "sk-ant-real");
  assert.throws(() => C.readKey("gemini", {}), /GEMINI_API_KEY/);
  assert.throws(() => C.readKey("gemini", { GEMINI_API_KEY: "REPLACE_ME" }), /placeholder/);
});

test("'high demand' (503) is waited out like a rate limit, longer each time, up to 5 retries", async () => {
  const waits = [];
  let n = 0;
  const busy = () => new Response('{"error":{"code":503}}', { status: 503 });
  const budget = C.createBudget({ provider: "gemini", model: "gemini-3.5-flash-lite", maxUsd: 1 });
  const f = C.wrapCloudFetch({ inner: async () => (++n <= 3 ? busy() : new Response(geminiReply(100, 10))), budget, onCall: () => {}, wait: async (ms) => waits.push(ms) });
  assert.equal((await f(GEMINI, { method: "POST", body: "{}" })).status, 200);
  assert.deepEqual(waits, [20000, 40000, 80000], "no delay asked: 20 s, then doubling");

  let m = 0;
  const g = C.wrapCloudFetch({ inner: async () => { m++; return busy(); }, budget, onCall: () => {}, wait: noWait });
  assert.equal((await g(GEMINI, { method: "POST", body: "{}" })).status, 503);
  assert.equal(m, 6, "1 try + 5 retries, then the extension reports it");
});

test("calls are spaced out: at least gapMs between the start of one and the next", async () => {
  const waits = [];
  let now = 0;
  const budget = C.createBudget({ provider: "gemini", model: "gemini-3.5-flash-lite", maxUsd: 1 });
  const f = C.wrapCloudFetch({ inner: async () => new Response(geminiReply(100, 10)), budget, onCall: () => {}, gapMs: 5000, clock: () => now, wait: async (ms) => { waits.push(ms); now += ms; } });
  await read(await f(GEMINI, { method: "POST", body: "{}" }));
  now += 1000; // the first call took 1 s
  await read(await f(GEMINI, { method: "POST", body: "{}" }));
  assert.deepEqual(waits, [4000], "the first call doesn't wait; the second waits out the rest of the gap");
});

test("the harness keeps the fetch it loaded with, even after loadPanel replaces global.fetch", async () => {
  const saved = globalThis.fetch;
  const seen = [];
  globalThis.fetch = async (url) => { seen.push(String(url)); return new Response(geminiReply(10, 2)); };
  delete require.cache[require.resolve("../eval/answers/cloud")];
  const fresh = require("../eval/answers/cloud");
  globalThis.fetch = async () => { throw new Error("replaced by loadPanel"); };
  try {
    const calls = [];
    const budget = fresh.createBudget({ provider: "gemini", model: "gemini-3.5-flash-lite", maxUsd: 1 });
    const f = fresh.wrapCloudFetch({ budget, onCall: (c) => calls.push(c), wait: noWait });
    await read(await f(GEMINI, { method: "POST", body: "{}" }));
    assert.deepEqual(seen, [GEMINI]);
    assert.equal(calls[0].done, true);
  } finally {
    globalThis.fetch = saved;
    delete require.cache[require.resolve("../eval/answers/cloud")];
  }
});
