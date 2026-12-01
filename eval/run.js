// ── Retrieval eval ───────────────────────────────────────────────────────────
// Runs made-up issues about this repo (eval/issues.js) through the two paths a
// real user hits, and scores them against the code a correct answer needs:
//   brief — the issue brief's "Where to start" (resolveIssueFiles): is a needed
//           file in its first 5?
//   ask   — Ask's retrieval for "Summary & plan": are the needed files read, and
//           is each needed function's definition line in what's sent?
//   whole — is each needed function sent whole (its outline range), not just its first line?
// This repo is served from disk as if it were on GitHub (eval/ itself excluded),
// so it's offline and repeatable. Without a model, the file picker's fallback
// (path ranking) stands in for it; set EVAL_AI_PROVIDER and EVAL_AI_KEY to use a
// real one (e.g. groq / gsk_…), and EVAL_AI_MODEL to pick its model (e.g.
// moonshotai/kimi-k2-instruct) — the context budget then matches that setup too. Not part of `npm test`: it measures, it doesn't pass or fail.
// By default it runs signed in, with GitHub code search answered from the files
// on disk; --anonymous runs signed out (no code search), the harder case.
//
//   npm run eval                  table per issue + a summary per level
//   npm run eval -- --anonymous   signed out
//   npm run eval -- --json        the same as JSON

const fs = require("fs");
const path = require("path");
const { loadPanel } = require("../test/helpers/panel");
const ISSUES = require("./issues");
const { createRepoServer } = require("./serve");

const ROOT = path.join(__dirname, "..");
const REPO = { owner: "local", repo: "this-repo" };

// GitHub, served from disk; AI hosts pass through only when a real model is configured
const useAI = !!(process.env.EVAL_AI_PROVIDER && process.env.EVAL_AI_KEY);
const anonymous = process.argv.includes("--anonymous");
const realFetch = globalThis.fetch;
const server = createRepoServer({ root: ROOT, repo: REPO, skip: [".git", "node_modules", "eval"], passthrough: useAI ? realFetch : null });
const TREE = server.tree;
const fetchLocal = server.fetch;
// Issues name files the way a reporter would (retrieval.js); the tree has extension/shared/retrieval.js
const fullPath = (name) => TREE.find(e => e.path === name || e.path.endsWith("/" + name))?.path || name;

const SUMMARY = (n) => `Summarise issue #${n} in two sentences: what's broken or missing, and what "done" looks like. Then give numbered steps to fix it, each naming the file and function to change and what to change, including how to reproduce it first and which test to add.`;

// The line a function is defined on in a local file (1-based), or null
function definitionLine(panel, file, name) {
  const lines = fs.readFileSync(path.join(ROOT, file), "utf8").split("\n");
  const i = lines.findIndex(l => panel.fn.definesIdentifier(l, name));
  return i < 0 ? null : i + 1;
}

async function runOne(panel, issue, n) {
  const gh = { number: n, title: issue.title, body: issue.body, labels: [], state: "open", comments: 0, assignees: [], created_at: "2026-01-01T00:00:00Z" };
  const briefFiles = await panel.fn.resolveIssueFiles(REPO, gh, { comments: [], timeline: [] });
  const briefTop = briefFiles.slice(0, 5).map(f => f.path);
  const { sources } = await panel.fn.buildChatContext(REPO, SUMMARY(n), issue.title, () => {}, {
    about: `Issue #${n}: ${issue.title}\n${issue.body}`,
    seedFiles: briefFiles.filter(f => f.confidence !== "low").map(f => f.path),
  });
  const read = [...new Set(sources.map(s => s.path))];

  const need = issue.expect.files.map(fullPath);
  const hit = (list) => (issue.expect.any ? need.some(f => list.includes(f)) : need.every(f => list.includes(f)));
  const defs = (issue.expect.defs || []).map(name => {
    const file = need.find(f => definitionLine(panel, f, name));
    const line = file && definitionLine(panel, file, name);
    const sent = !!line && sources.some(s => s.path === file && s.start <= line && s.end >= line);
    // Whole: every line of the definition (its outline range) was sent, not just its first
    const entry = line && panel.fn.outline(fs.readFileSync(path.join(ROOT, file), "utf8"), file)?.entries.find(e => e.line === line);
    const whole = !!entry && Array.from({ length: entry.end - entry.start + 1 }, (_, k) => entry.start + k)
      .every(l => sources.some(s => s.path === file && s.start <= l && s.end >= l));
    return { name, file, line, sent, whole };
  });
  return {
    level: issue.level, n, title: issue.title,
    brief: hit(briefTop), ask: hit(read), defs, pass: hit(read) && defs.every(d => d.sent),
    briefTop, read,
  };
}

async function main() {
  const panel = loadPanel({ fetch: fetchLocal });
  panel.run(`currentRepo = ${JSON.stringify(REPO)}; onRepoPage = true;`);
  if (!anonymous) panel.setToken("eval-token"); // signed in → code search (answered from disk)
  panel.run(useAI ? `aiProvider = ${JSON.stringify(process.env.EVAL_AI_PROVIDER)}; aiApiKey = ${JSON.stringify(process.env.EVAL_AI_KEY)}` : `aiProvider = "openai"; aiApiKey = "none"`);
  const model = process.env.EVAL_AI_MODEL;
  if (useAI && model) panel.run(process.env.EVAL_AI_PROVIDER === "ollama" ? `ollamaModel = ${JSON.stringify(model)}` : `aiModels = { ${JSON.stringify(process.env.EVAL_AI_PROVIDER)}: ${JSON.stringify(model)} }`);

  const results = [];
  for (const [i, issue] of ISSUES.entries()) results.push(await runOne(panel, issue, i + 1));

  if (process.argv.includes("--json")) { console.log(JSON.stringify(results, null, 2)); return; }
  const mark = (b) => (b ? "✓" : "✗");
  console.log(`Retrieval eval — ${ISSUES.length} made-up issues about this repo · ${anonymous ? "signed out" : "signed in (code search from disk)"} · picker: ${useAI ? `${process.env.EVAL_AI_PROVIDER} ${panel.fn.modelFor()}` : "path ranking (no model)"}\n`);
  console.log("lvl  #   brief  ask  defs   whole  issue");
  for (const r of results) {
    const d = r.defs.length ? `${r.defs.filter(x => x.sent).length}/${r.defs.length}` : " – ";
    const w = r.defs.length ? `${r.defs.filter(x => x.whole).length}/${r.defs.length}` : " – ";
    console.log(` ${r.level}  ${String(r.n).padStart(2)}    ${mark(r.brief)}     ${mark(r.ask)}   ${d.padEnd(4)}   ${w.padEnd(5)}  ${r.title}`);
    if (!r.pass) {
      console.log(`         read: ${r.read.join(", ") || "(nothing)"}`);
      for (const d of r.defs.filter(x => !x.sent)) console.log(`         missing: ${d.name} (${d.file || "not found"}${d.line ? `:${d.line}` : ""})`);
    }
  }
  console.log("\nBy level (issues where Ask got everything it needed):");
  for (let lvl = 1; lvl <= 5; lvl++) {
    const rs = results.filter(r => r.level === lvl);
    if (!rs.length) continue;
    const ok = rs.filter(r => r.pass).length;
    console.log(`  level ${lvl}: ${ok}/${rs.length}   brief found a needed file: ${rs.filter(r => r.brief).length}/${rs.length}`);
  }
  const total = results.filter(r => r.pass).length;
  console.log(`  overall: ${total}/${results.length}`);
  const defs = results.flatMap(r => r.defs);
  console.log(`  needed functions sent whole: ${defs.filter(d => d.whole).length}/${defs.length} (definition line sent: ${defs.filter(d => d.sent).length}/${defs.length})`);
}

main().catch(err => { console.error(err); process.exit(1); });
