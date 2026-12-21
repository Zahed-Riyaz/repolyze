// ── Answer eval ──────────────────────────────────────────────────────────────
// Runs hand-keyed questions (questions.js) over five pinned repos (repos.json,
// fetched by `npm run eval:repos`) through Ask's real pipeline —
// buildChatContext → buildChatPrompt → callAIStreaming — on a cloud model, with
// Ask's own request for that provider against the real API, and scores
// retrieval and answers separately.
// Design: docs/superpowers/specs/2026-11-30-answer-eval-design.md
//
//   npm run eval:answers -- [--provider gemini|anthropic] [--model id] [--max-usd 1]
//                           [--set smoke|tune|holdout|all] [--repo requests] [--only id]
//                           [--oracle] [--compare name] [--save-baseline name] [--force]
//
// The key comes from .env (GEMINI_API_KEY / ANTHROPIC_API_KEY); the run stops
// before a call once it has spent --max-usd (default $1). See cloud.js.
//
// Holdout answers are never printed or saved: only their scores.

const fs = require("fs");
const path = require("path");
const { loadPanel } = require("../../test/helpers/panel");
const { createRepoServer } = require("../serve");
const C = require("./cloud");
const S = require("./score");
const R = require("./report");
const Chart = require("./chart");

const HERE = __dirname;
const REPOS_DIR = path.join(HERE, "..", "repos");
const RESULTS_DIR = path.join(HERE, "results");
const BASELINES_DIR = path.join(HERE, "baselines");
const PINS = require("./repos.json");
const SKIP = [".git", "node_modules", "vendor", "third_party"];
const CLOUD_GAP_MS = 6000; // cloud calls at most 10 a minute: fewer rate limits, and time is cheap here
const TYPES = ["locate", "explain-file", "cross-file", "whole-repo", "topic-switch", "unanswerable"];

function selectQuestions(all, args) {
  let qs = all;
  if (args.only) qs = qs.filter(q => q.id === args.only);
  else {
    if (args.set === "smoke") qs = qs.filter(q => q.smoke);
    else if (args.set !== "all") qs = qs.filter(q => q.set === args.set);
    if (args.repo) qs = qs.filter(q => q.repo === args.repo);
  }
  return qs;
}

// The repo's code files, read once per repo for the answer checks
const indexes = new Map();
function repoIndex(pin, server) {
  if (!indexes.has(pin.name)) {
    const files = server.tree
      .filter(e => /\.(pyi?|m?js|cjs|jsx|tsx?)$/.test(e.path) && e.size < 400000)
      .map(e => ({ path: e.path, text: server.read(e.path) }));
    indexes.set(pin.name, S.indexRepo(files, pin.lang));
  }
  return indexes.get(pin.name);
}

// Cloud models: no server log, and a context window far past these prompts, so cost instead of truncation
function cloudStats(calls) {
  const sum = (k) => calls.reduce((n, c) => n + c[k], 0);
  return {
    stats: { done: calls.length > 0 && calls.every(c => c.done), cost: { input: sum("input"), output: sum("output"), usd: Math.round(sum("usd") * 1e6) / 1e6 } },
    truncation: { truncated: false, signals: { log: false, count: false, estimate: false } },
  };
}

// One question through the production pipeline (sidepanel.js send path)
async function runQuestion({ q, pin, cloud, options = {} }) {
  const calls = [];
  const aiFetch = C.wrapCloudFetch({ budget: cloud.budget, onCall: (c) => calls.push(c), gapMs: CLOUD_GAP_MS });
  const server = createRepoServer({ root: path.join(REPOS_DIR, pin.name), repo: { owner: pin.owner, repo: pin.repo }, skip: SKIP, passthrough: aiFetch });
  const base = { id: q.id, repo: q.repo, type: q.type, set: q.set, seed: null };
  const t0 = Date.now();
  try {
    const panel = loadPanel({ fetch: server.fetch });
    panel.run(`currentRepo = ${JSON.stringify({ owner: pin.owner, repo: pin.repo })}; onRepoPage = true;`);
    panel.setToken("eval-token"); // signed in: code search, answered from disk
    panel.run(`aiProvider = ${JSON.stringify(cloud.provider)}; aiApiKey = ${JSON.stringify(cloud.key)}; aiModels = { ${cloud.provider}: ${JSON.stringify(cloud.model)} };`);
    const repo = { owner: pin.owner, repo: pin.repo };
    const history = (q.history || []).map(m => ({ role: m.role === "user" ? "user" : "bot", text: m.text }));
    const previousQuestion = [...history].reverse().find(m => m.role === "user")?.text;
    const question = q.turns[q.turns.length - 1];

    const { context, sources, outlines = [], key = null } = await panel.fn.buildChatContext(repo, question, previousQuestion, () => {}, options);
    const { system, contents } = panel.fn.buildChatPrompt({ repo, context, question, history, key, historyBudget: Math.floor(panel.fn.contextBudget() * 0.25) });
    const answer = await panel.fn.callAIStreaming(contents, () => {}, { system });
    const latencyMs = Date.now() - t0;

    const { stats, truncation } = cloudStats(calls);

    const index = repoIndex(pin, server);
    const firstAnswer = (q.history || []).find(m => m.role !== "user")?.text || "";
    const scores = {
      fileRecall: S.fileRecall(q.goldFiles || [], sources),
      symbolRecall: S.symbolRecall(q.goldSymbols || [], sources),
      unknownNames: S.unknownNames(answer, index, pin.lang),
      wrongFile: S.wrongFileClaims(answer, index),
      grounded: S.groundedShare(answer, index, context),
      mentions: S.mentions(answer, q.mustMention || []),
      claims: S.claims(answer, q.mustNotClaim || []),
      citations: panel.fn.checkCitations(answer, sources),
      topicLeak: q.type === "topic-switch" ? S.topicLeak(firstAnswer, answer) : null,
      abstains: S.abstains(answer),
    };
    scores.pass = S.passes(scores, q.type);
    return {
      ...base,
      sources: sources.map(s => ({ path: s.path, start: s.start, end: s.end, via: s.via })),
      contextChars: context.length,
      outlines,
      answer: q.set === "holdout" ? null : answer, // holdout answers are never kept
      answerChars: answer.length,
      stats, calls: calls.length, truncation, scores, latencyMs,
    };
  } catch (err) {
    return { ...base, error: String(err?.message || err), stats: { done: false }, latencyMs: Date.now() - t0 };
  }
}

// ── Terminal output ──────────────────────────────────────────────────────────
const pad = (s, n) => String(s).padEnd(n);
function printSummary(summary) {
  console.log(`\n${pad("type", 14)}${pad("n", 4)}${pad("pass", 6)}${pad("files", 8)}${pad("symbols", 9)}${pad("mention", 9)}${pad("abstain", 9)}${pad("unknown", 9)}${pad("wrongF", 8)}${pad("grounded", 10)}ctx chars`);
  for (const type of TYPES) {
    const t = summary.byType[type];
    if (!t) continue;
    const pass = type === "unanswerable" ? "–" : `${t.pass}/${t.n}`;
    console.log(`${pad(type, 14)}${pad(t.n, 4)}${pad(pass, 6)}${pad(`${t.fileHit}/${t.fileTotal}`, 8)}${pad(`${t.symHit}/${t.symTotal}`, 9)}${pad(`${t.mentionHit}/${t.mentionTotal}`, 9)}${pad(type === "unanswerable" ? `${t.abstains}/${t.n}` : "–", 9)}${pad(t.unknown, 9)}${pad(t.wrongFile, 8)}${pad(`${t.groundedIn}/${t.groundedTotal}`, 10)}${t.contextChars}`);
  }
  const truncated = Object.entries(summary.truncated).map(([s, n]) => `${s} ${n}`).join(", ") || "none";
  console.log(`\ntruncated? ${truncated}`);
  console.log(`outlines sent: ${summary.outlines.sent} · trimmed by the 40% cap: ${summary.outlines.trimmed}`);
  if (summary.errors.length) console.log(`failed (no answer, left out): ${summary.errors.join(", ")}`);
}

function printComparison(cmp) {
  if (cmp.refused) { console.log(`\n--compare refused: ${cmp.refused}`); return; }
  console.log("\nΔ against the baseline (candidate − baseline):");
  for (const [type, d] of Object.entries(cmp.byTypeDelta)) {
    const moved = Object.entries(d).filter(([k, v]) => v && k !== "contextChars").map(([k, v]) => `${k} ${v > 0 ? "+" : ""}${v}`);
    console.log(`  ${pad(type, 14)}${moved.join(", ") || "no change"}${d.contextChars ? `  (ctx chars ${d.contextChars > 0 ? "+" : ""}${d.contextChars})` : ""}`);
  }
  for (const [set, n] of Object.entries(cmp.truncatedDelta)) if (n) console.log(`  truncated in ${set}: ${n > 0 ? "+" : ""}${n}${n > 0 ? "  ← regression" : ""}`);
  console.log(`\ngot worse (${cmp.gotWorse.length}):`);
  for (const w of cmp.gotWorse) console.log(`  ${w.id}: ${w.components.join(", ")}`);
  console.log(`got better (${cmp.gotBetter.length}):`);
  for (const w of cmp.gotBetter) console.log(`  ${w.id}: ${w.components.join(", ")}`);
}

// Save the run, print its scores, compare, draw the chart; for every run
function finishRun({ run, args, stamp }) {
  const out = path.join(RESULTS_DIR, `${stamp}.json`);
  fs.writeFileSync(out, JSON.stringify(run, null, 2));
  printSummary(R.summarise(run.results));
  let baseline = null, comparison = null;
  if (args.compare) {
    const file = path.join(BASELINES_DIR, `${args.compare}.json`);
    if (!fs.existsSync(file)) console.log(`\nNo baseline named ${args.compare}`);
    else {
      baseline = JSON.parse(fs.readFileSync(file, "utf8"));
      comparison = R.compareRuns(baseline, run, { force: args.force });
      printComparison(comparison);
    }
  }
  // The run as a chart page, next to its results (scores only, never answers)
  const report = out.replace(/\.json$/, ".html");
  fs.writeFileSync(report, Chart.renderReport(run, { baseline, comparison }));
  if (args.saveBaseline) {
    fs.mkdirSync(BASELINES_DIR, { recursive: true });
    const saved = R.toBaseline(run);
    fs.writeFileSync(path.join(BASELINES_DIR, `${args.saveBaseline}.json`), JSON.stringify(saved, null, 2));
    fs.writeFileSync(path.join(BASELINES_DIR, `${args.saveBaseline}.html`), Chart.renderReport(saved));
    fs.writeFileSync(path.join(BASELINES_DIR, "history.html"), Chart.renderHistory(Chart.loadBaselines(BASELINES_DIR)));
    console.log(`\nSaved baseline ${args.saveBaseline} (+ ${args.saveBaseline}.html, history.html)`);
  }
  return { out, report };
}

// A cloud model: Ask's own request for the provider against the real API, within --max-usd
async function runOnCloud({ args, questions, pins, stamp }) {
  const envFile = path.join(HERE, "..", "..", ".env");
  if (fs.existsSync(envFile)) process.loadEnvFile(envFile);
  const provider = args.provider;
  const model = args.model || C.DEFAULT_MODEL[provider];
  let key, budget;
  try { key = C.readKey(provider); budget = C.createBudget({ provider, model, maxUsd: args.maxUsd }); }
  catch (err) { console.error(err.message); process.exitCode = 1; return; }
  const setup = { provider, model, temperature: "production", maxUsd: args.maxUsd, oracle: args.oracle };
  const money = (n) => `$${n.toFixed(4)}`;
  console.log(`Answer eval — ${questions.length} question(s) · ${provider} ${model}${args.oracle ? " · ORACLE (answer key's files)" : ""} · cap $${args.maxUsd.toFixed(2)} · set ${args.only ? `only ${args.only}` : args.set}${args.repo ? ` · repo ${args.repo}` : ""}`);
  const results = [];
  for (const q of questions) {
    if (budget.stopped) break;
    const r = await runQuestion({ q, pin: pins.get(q.repo), cloud: { provider, key, model, budget }, options: R.contextOptions(q, args) });
    results.push(r);
    const mark = r.error ? `error: ${r.error}` : r.stats?.done === false ? "incomplete" : r.scores.pass === true ? "pass" : r.scores.pass === null ? (r.scores.abstains ? "abstained" : "no abstain") : "fail";
    console.log(`  ${pad(q.id, 28)} ${pad(mark, 12)} files ${r.scores ? `${r.scores.fileRecall.hit}/${r.scores.fileRecall.total}` : "–"}  ${Math.round(r.latencyMs / 1000)}s  ${money(r.stats?.cost?.usd || 0)}  (total ${money(budget.spent)})`);
  }
  if (budget.stopped) console.log(`\nStopped: the $${args.maxUsd.toFixed(2)} cap was reached; ${questions.length - results.length} question(s) not asked.`);
  const spend = { usd: budget.spent, calls: budget.calls, input: budget.input, output: budget.output };
  const { out, report } = finishRun({ run: { setup, args, date: new Date().toISOString(), results, spend }, args, stamp });
  console.log(`\nSpent about ${money(budget.spent)} on ${budget.calls} call(s) · ${budget.input.toLocaleString()} tokens in, ${budget.output.toLocaleString()} out, at paid-tier prices (a free-tier key is charged nothing; your provider's usage page has the real figure)`);
  console.log(`Results: ${path.relative(process.cwd(), out)} · chart: ${path.relative(process.cwd(), report)}`);
}

// ── Main ─────────────────────────────────────────────────────────────────────
async function main() {
  const args = R.parseArgs(process.argv.slice(2));
  const allQuestions = require("./questions");
  const problems = require("./validate").validateKeys(allQuestions, { reposDir: REPOS_DIR, final: args.set === "all" || args.set === "holdout" });
  if (problems.length) {
    console.error(`The answer keys have ${problems.length} problem(s); fix them before running:\n  ${problems.join("\n  ")}`);
    process.exit(1);
  }
  const questions = selectQuestions(allQuestions, args);
  if (!questions.length) { console.error("No questions match. (questions.js has none yet, or the filter matches none.)"); process.exit(1); }

  // Every repo the questions need is fetched at its pin
  const pins = new Map(PINS.map(p => [p.name, p]));
  for (const name of new Set(questions.map(q => q.repo))) {
    const pinFile = path.join(REPOS_DIR, name, ".pin");
    if (!pins.has(name) || !fs.existsSync(pinFile) || fs.readFileSync(pinFile, "utf8").trim() !== pins.get(name).sha) {
      console.error(`${name} isn't fetched at its pin: run npm run eval:repos`);
      process.exit(1);
    }
  }
  fs.mkdirSync(RESULTS_DIR, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  return runOnCloud({ args, questions, pins, stamp });
}

// A bad flag is a message, not a stack trace
if (require.main === module) main().catch(err => { console.error(/^(unknown flag|--)/.test(err.message) ? err.message : err); process.exit(1); });
module.exports = { runQuestion, selectQuestions };
