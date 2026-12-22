// ── The answer eval on a cloud model (Gemini or Claude) ──────────────────────
// `--provider gemini|anthropic` runs Ask's real request for that provider
// (sidepanel.js) against the real API. Every call's tokens are read from its
// stream and priced; once the run has spent --max-usd, the next call is refused
// before it's sent. Calls are spaced out (gapMs), and a rate limit (429) or "high
// demand" (503) — neither billed — is waited out and retried, up to 5 times.

const PRICES = { // $ per million tokens, paid tier (input, output incl. thinking), checked 2026-12-03
  gemini: {
    "gemini-3.5-flash-lite": { input: 0.30, output: 2.50 },
    "gemini-2.5-flash-lite": { input: 0.10, output: 0.40 },
    "gemini-3.6-flash": { input: 0.75, output: 3.75 }, // rises to 1.50 / 7.50 on 2027-01-01
    "gemini-3.8-flash": { input: 0.75, output: 3.75 }, // rises to 1.50 / 7.50 on 2027-01-01
  },
  anthropic: {
    "claude-haiku-5-5": { input: 0.10, output: 0.50 },
    "claude-sonnet-5-5": { input: 2, output: 10 },
    "claude-opus-5-5": { input: 4, output: 20 },
  },
};
const DEFAULT_MODEL = { gemini: "gemini-3.5-flash-lite", anthropic: "claude-haiku-5-5" };
const HOSTS = { gemini: "https://generativelanguage.googleapis.com/", anthropic: "https://api.anthropic.com/" };
const KEY_VARS = { gemini: "GEMINI_API_KEY", anthropic: "ANTHROPIC_API_KEY" };
const MAX_RETRIES = 5;
// The real fetch, kept from load time: loadPanel replaces global.fetch with the repo server's
const realFetch = globalThis.fetch;
const RETRY_STATUS = new Set([429, 503]);

function priceFor(provider, model) {
  const p = PRICES[provider]?.[model];
  if (!p) throw new Error(`no price for ${provider} ${model}: add it to PRICES in eval/answers/cloud.js so the cap can work`);
  return p;
}

function createBudget({ provider, model, maxUsd }) {
  return { provider, model, maxUsd, price: priceFor(provider, model), spent: 0, calls: 0, input: 0, output: 0, stopped: false, lastStart: null };
}

const round = (n) => Math.round(n * 1e6) / 1e6;
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// How long to wait before retry n (0-based): the delay the API asks for (Gemini's
// RetryInfo, else Retry-After) plus a second, else 20 s doubling each time
async function retryDelayMs(res, attempt) {
  const text = await res.text().catch(() => "");
  let seconds = null;
  try {
    const info = (JSON.parse(text).error?.details || []).find(d => /RetryInfo$/.test(d["@type"] || ""));
    if (info?.retryDelay) seconds = parseFloat(info.retryDelay);
  } catch { /* not JSON */ }
  if (seconds === null && res.headers.get("retry-after")) seconds = parseFloat(res.headers.get("retry-after"));
  return { ms: Number.isFinite(seconds) ? (seconds + 1) * 1000 : 20000 * 2 ** attempt, text };
}

// Usage per provider, from one parsed SSE event; `call` collects input/output/done
const readUsage = {
  anthropic(evt, call) {
    if (evt.type === "message_start" && evt.message?.usage) {
      const u = evt.message.usage; // cache writes and reads priced as plain input: never under-counts
      call.input = (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0);
    }
    if (evt.type === "message_delta" && evt.usage) call.output = evt.usage.output_tokens || 0;
    return evt.type === "message_stop";
  },
  gemini(evt, call) {
    const u = evt.usageMetadata;
    if (u) {
      call.input = u.promptTokenCount || 0;
      call.output = (u.candidatesTokenCount || 0) + (u.thoughtsTokenCount || 0); // thinking is billed as output
    }
    return !!evt.candidates?.[0]?.finishReason;
  },
};

function wrapCloudFetch({ inner = realFetch, budget, onCall, wait = sleep, gapMs = 0, clock = Date.now }) {
  const host = HOSTS[budget.provider];
  return async (url, init = {}) => {
    if (!String(url).startsWith(host)) return inner(url, init);
    if (budget.spent >= budget.maxUsd) {
      budget.stopped = true;
      throw new Error(`spending cap of $${budget.maxUsd.toFixed(2)} reached ($${budget.spent.toFixed(4)} spent)`);
    }
    // Space calls out: at least gapMs from the start of the last one
    if (budget.lastStart != null && gapMs) {
      const left = budget.lastStart + gapMs - clock();
      if (left > 0) await wait(left);
    }
    budget.lastStart = clock();
    let res = await inner(url, init);
    for (let attempt = 0; RETRY_STATUS.has(res.status); attempt++) {
      const { ms, text } = await retryDelayMs(res, attempt);
      if (attempt >= MAX_RETRIES) { res = new Response(text, { status: res.status, headers: res.headers }); break; }
      await wait(ms);
      res = await inner(url, init);
    }
    if (!res.ok || !res.body) {
      onCall({ input: 0, output: 0, usd: 0, done: false });
      return res;
    }
    const call = { input: 0, output: 0, done: false };
    let reported = false;
    const report = () => {
      if (reported) return;
      reported = true;
      const usd = round((call.input * budget.price.input + call.output * budget.price.output) / 1e6);
      budget.spent = round(budget.spent + usd);
      budget.calls++;
      budget.input += call.input;
      budget.output += call.output;
      onCall({ input: call.input, output: call.output, usd, done: call.done });
    };
    const decoder = new TextDecoder();
    let buf = "";
    const readLine = (line) => {
      line = line.trim();
      if (!line.startsWith("data: ")) return;
      try {
        if (readUsage[budget.provider](JSON.parse(line.slice(6)), call)) { call.done = true; report(); } // the extension may stop reading here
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

function readKey(provider, env = process.env) {
  const name = KEY_VARS[provider];
  const key = (env[name] || "").trim();
  if (!key) throw new Error(`${name} isn't set: put it in .env at the repo root`);
  if (/REPLACE_ME/.test(key)) throw new Error(`${name} in .env is still the placeholder: paste your key`);
  return key;
}

module.exports = { realFetch, PRICES, DEFAULT_MODEL, priceFor, createBudget, wrapCloudFetch, readKey };
