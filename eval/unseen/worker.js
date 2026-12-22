// ── One repo, one version of the extension ───────────────────────────────────
// Run by run.js as its own process (loadPanel uses globals). Takes a job as
// JSON, prints { rows, usd, calls }. Only retrieval runs: no answer is asked for.
//   job: { root, repo, mode: none|perfect|live, budget, provider, model, maxUsd, perRepo }

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const C = require("../answers/cloud"); // before loadPanel, which replaces global.fetch
const { symbolRecall } = require("../answers/score");
const { createRepoServer } = require("../serve");

const DATA = path.join(__dirname, "..", "repos", "unseen");
const CACHE = path.join(DATA, ".live-cache"); // the same request gets the same picks, so versions differ only where they differ
const GAP_MS = 6000;

async function main(job) {
  const { loadPanel } = require(path.join(job.root, "test", "helpers", "panel"));
  const keys = JSON.parse(fs.readFileSync(path.join(DATA, `${job.repo}.keys.json`), "utf8")).keys.slice(0, job.perRepo || undefined);
  let cloud = null;
  if (job.mode === "live") {
    const env = path.join(__dirname, "..", "..", ".env");
    if (fs.existsSync(env)) process.loadEnvFile(env);
    fs.mkdirSync(CACHE, { recursive: true });
    const budget = C.createBudget({ provider: job.provider, model: job.model, maxUsd: job.maxUsd });
    cloud = { key: C.readKey(job.provider), budget, fetch: C.wrapCloudFetch({ budget, onCall: () => {}, gapMs: GAP_MS }) };
  }
  const rows = [];
  for (const k of keys) {
    const repo = { owner: "o", repo: k.repo };
    const server = createRepoServer({ root: path.join(DATA, k.repo), repo, skip: [".git", "node_modules", "vendor", "third_party"], passthrough: cloud?.fetch || null });
    const panel = loadPanel({ fetch: server.fetch });
    panel.run(`currentRepo = ${JSON.stringify(repo)}; onRepoPage = true; aiProvider = ${JSON.stringify(job.budget)}; aiApiKey = ${JSON.stringify(cloud?.key || "none")};${cloud ? ` aiModels = { ${job.provider}: ${JSON.stringify(job.model)} };` : ""}`);
    panel.setToken("eval-token"); // signed in: code search, answered from disk
    panel.run(`globalThis.__index = null; globalThis.__ask = callAIStreaming;
      if (typeof functionIndex === "function") { const make = functionIndex; functionIndex = (...a) => (globalThis.__index = make(...a)); }
      callAIStreaming = (contents, _, opts) => globalThis.__pick(contents, opts);`);
    const last = (name) => name.split(".").pop().replace(/^#/, "");
    const isGold = (e) => k.gold.some(g => g.file === e.path && last(g.name) === e.name.replace(/^#/, "") && e.start <= g.lines[0] + 3 && e.end >= g.lines[0]);
    let failed = false;
    globalThis.__pick = async (contents, opts) => {
      const text = contents[0].parts[0].text;
      const picksFiles = opts.system === panel.run("PICKER_SYSTEM");
      if (job.mode === "none") throw new Error("offline");
      if (job.mode === "perfect") return JSON.stringify(picksFiles ? k.goldFiles.filter(f => text.includes(f)) : panel.run("globalThis.__index").filter(isGold).map(e => e.n));
      const file = path.join(CACHE, crypto.createHash("sha1").update([job.provider, job.model, opts.system, text].join("\0")).digest("hex"));
      if (fs.existsSync(file)) return fs.readFileSync(file, "utf8");
      for (let attempt = 0; ; attempt++) {
        try {
          const reply = await panel.run("globalThis.__ask")(contents, () => {}, opts);
          fs.writeFileSync(file, reply);
          return reply;
        } catch (err) {
          if (attempt >= 3 || cloud.budget.stopped) { failed = true; throw err; }
          await new Promise(r => setTimeout(r, 15000)); // "high demand" sent mid-reply
        }
      }
    };
    const { sources } = await panel.fn.buildChatContext(repo, k.question, null, () => {}, {});
    const read = new Set(sources.map(s => s.path));
    const sent = symbolRecall(k.gold, sources);
    rows.push({ id: k.id, repo: k.repo, failed, files: k.goldFiles.filter(f => read.has(f)).length, fileTotal: k.goldFiles.length, sent: sent.hit, total: sent.total, missing: sent.missing });
  }
  console.log(JSON.stringify({ rows, usd: cloud?.budget.spent || 0, calls: cloud?.budget.calls || 0 }));
}

main(JSON.parse(process.argv[2])).catch(err => { console.error(err.message); process.exit(1); });
