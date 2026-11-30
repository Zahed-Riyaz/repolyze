// ── Probe the Ollama setup ───────────────────────────────────────────────────
// Measures what the answer eval's truncation checks rely on, on this machine's
// Ollama, before any question is scored (npm run eval:answers -- --probe):
//   ratio   — real characters per token: real Ask prompts from the five repos
//             sent with a large num_ctx (the count is the true token count),
//             then with a small one (a count capped near num_ctx = cut)
//   cache   — the same prompt twice: does prompt_eval_count drop on a cache hit?
//   markers — an oversized prompt with a marker in each part, 3 times: which
//             parts survive? (a hint only; the log and count are ground truth)
// Writes eval/answers/probe.json, which the runner reads.

const fs = require("fs");
const path = require("path");
const { loadPanel } = require("../../test/helpers/panel");
const { createRepoServer } = require("../serve");
const O = require("./ollama");

const HERE = __dirname;
const REPOS_DIR = path.join(HERE, "..", "repos");
const PINS = require("./repos.json");
const QUESTION = "How does this project start?";
const LARGE = 32768, SMALL = 2048;

// Production's Ollama messages for one repo's prompt (no picker call: path ranking)
async function realPrompt(pin, model) {
  const server = createRepoServer({ root: path.join(REPOS_DIR, pin.name), repo: { owner: pin.owner, repo: pin.repo }, skip: [".git", "node_modules", "vendor", "third_party"] });
  const panel = loadPanel({ fetch: server.fetch });
  panel.run(`currentRepo = ${JSON.stringify({ owner: pin.owner, repo: pin.repo })}; onRepoPage = true; aiProvider = "ollama"; aiApiKey = ""; ollamaModel = ${JSON.stringify(model)};`);
  panel.setToken("eval-token");
  const repo = { owner: pin.owner, repo: pin.repo };
  const { context } = await panel.fn.buildChatContext(repo, QUESTION, undefined, () => {}, { picker: false });
  const { system, contents } = panel.fn.buildChatPrompt({ repo, context, question: QUESTION, history: [] });
  const body = panel.fn.providerBody("ollama", contents, { system });
  return { messages: body.messages, productionCtx: body.options.num_ctx };
}

const charsOf = (messages) => messages.reduce((n, m) => n + m.content.length, 0);

async function chat(server, model, messages, options) {
  const offset = server.logOffset();
  const res = await O.realFetch(`${server.url}/api/chat`, { method: "POST", body: JSON.stringify({ model, messages, stream: false, options }) });
  const data = await res.json();
  await new Promise(r => setTimeout(r, 150));
  return { count: data.prompt_eval_count ?? null, reply: data.message?.content || "", logCut: O.truncatedInLog(server.logSince(offset)) };
}

const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2; };

async function main({ model }) {
  if ((await O.loadedOnOwnServer()).length) { console.error("Your Ollama on 11434 has a model loaded; unload it first (ollama stop <model>)"); process.exit(1); }
  fs.mkdirSync(path.join(HERE, "results"), { recursive: true });
  const logPath = path.join(HERE, "results", `ollama-probe-${new Date().toISOString().replace(/[:.]/g, "-")}.log`);
  const server = await O.startEvalServer({ logPath });
  try {
    const setup = await O.serverSetup(server.url, model);
    console.log(`Probe — ${model} on Ollama ${setup.ollamaVersion}\n`);
    const base = { temperature: 0, seed: 42, num_predict: 1 };

    // 1. Ratio, and what production's own num_ctx does with each prompt
    const ratios = [], prompts = [];
    console.log("ratio (real Ask prompts, \"" + QUESTION + "\"):");
    for (const pin of PINS) {
      const p = await realPrompt(pin, model);
      prompts.push(p);
      const chars = charsOf(p.messages);
      const large = await chat(server, model, p.messages, { ...base, num_ctx: LARGE });
      const small = await chat(server, model, p.messages, { ...base, num_ctx: SMALL });
      const prod = await chat(server, model, p.messages, { ...base, num_ctx: p.productionCtx });
      const ratio = chars / large.count;
      ratios.push(ratio);
      pin.result = { chars, tokens: large.count, ratio: +ratio.toFixed(2), largeNearCap: large.count >= 0.95 * LARGE, smallCount: small.count, smallLogCut: small.logCut, productionCtx: p.productionCtx, productionCount: prod.count, productionCut: prod.logCut || prod.count >= 0.95 * p.productionCtx };
      console.log(`  ${pin.name.padEnd(11)} ${chars} chars → ${large.count} tokens (${ratio.toFixed(2)}/token) · at num_ctx ${SMALL}: count ${small.count}, log cut ${small.logCut} · at production num_ctx ${p.productionCtx}: count ${prod.count}, cut ${pin.result.productionCut}`);
    }
    const ratio = +median(ratios).toFixed(2);
    console.log(`  median: ${ratio} characters per token (production estimates 3.5)\n`);

    // 2. Cache: the same prompt twice in a row
    const mid = prompts[0].messages;
    const first = await chat(server, model, mid, { ...base, num_ctx: 16384 });
    const second = await chat(server, model, mid, { ...base, num_ctx: 16384 });
    const cacheUnderReports = second.count < 0.8 * first.count;
    console.log(`cache: first send ${first.count} tokens, identical second send ${second.count} → ${cacheUnderReports ? "UNDER-REPORTS on a cache hit (runner will interleave)" : "counts the full prompt"}\n`);

    // 3. Markers in each part of an oversized prompt (~1.5 × num_ctx 8192)
    const filler = fs.readFileSync(path.join(REPOS_DIR, "requests", "src", "requests", "sessions.py"), "utf8");
    const target = Math.round(8192 * 1.5 * ratio);
    let body = "";
    while (body.length < target) body += filler;
    body = body.slice(0, target);
    const half = Math.floor(body.length / 2);
    const MARKERS = { system: "SYS-7Q", history: "HIST-3K", start: "MSG-START-9Z", middle: "MSG-MID-4W", end: "MSG-END-2P" };
    const messages = [
      { role: "system", content: `Marker: ${MARKERS.system}. You answer questions about code.` },
      { role: "user", content: `Marker: ${MARKERS.history}. Remember this.` },
      { role: "assistant", content: "Noted." },
      { role: "user", content: `${MARKERS.start}\n${body.slice(0, half)}\n${MARKERS.middle}\n${body.slice(half)}\n${MARKERS.end}\nList every code like XXX-9Z you can see in this conversation.` },
    ];
    const markers = [];
    console.log(`markers (${charsOf(messages)} chars at num_ctx 8192, 3 runs):`);
    for (const seed of [1, 2, 3]) {
      const r = await chat(server, model, messages, { temperature: 0.2, seed, num_predict: 120, num_ctx: 8192 });
      const seen = Object.entries(MARKERS).filter(([, m]) => r.reply.includes(m)).map(([k]) => k);
      markers.push({ run: seed, seen, count: r.count, logCut: r.logCut });
      console.log(`  run ${seed}: saw ${seen.join(", ") || "none"} · count ${r.count} · log cut ${r.logCut}`);
    }

    const out = {
      ollamaVersion: setup.ollamaVersion, model, digest: setup.digest, ratio,
      perRepo: Object.fromEntries(PINS.map(p => [p.name, p.result])),
      cache: { first: first.count, second: second.count }, cacheUnderReports, interleave: cacheUnderReports,
      markers, logTruncated: markers.some(m => m.logCut), date: new Date().toISOString().slice(0, 10),
    };
    fs.writeFileSync(path.join(HERE, "probe.json"), JSON.stringify(out, null, 2) + "\n");
    console.log(`\nWrote eval/answers/probe.json · server log: ${path.relative(process.cwd(), logPath)}`);
  } finally {
    await server.stop();
  }
}

module.exports = { main };
