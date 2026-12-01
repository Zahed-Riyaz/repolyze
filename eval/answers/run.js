// ── Answer eval ──────────────────────────────────────────────────────────────
// Runs hand-keyed questions (questions.js) over five pinned repos (repos.json,
// fetched by `npm run eval:repos`) through Ask's real pipeline —
// buildChatContext → buildChatPrompt → callAIStreaming — on a local Ollama
// model, and scores retrieval and answers separately. The eval starts its own
// Ollama on 127.0.0.1:11435 (see ollama.js) so its log and settings are known.
// Design: docs/superpowers/specs/2026-11-30-answer-eval-design.md
//
//   npm run eval:answers -- [--set smoke|tune|holdout|all] [--repo requests] [--only id]
//                           [--seeds 42,7,99] [--prod-temp] [--compare base] [--save-baseline base]
//                           [--allow-shared] [--force] [--probe]
//   EVAL_MODEL=qwen2.5-coder:7b npm run eval:answers   another model (default llama3.1:8b)
//
// Holdout answers are never printed or saved: only their scores.

const fs = require("fs");
const path = require("path");
const { loadPanel } = require("../../test/helpers/panel");
const { createRepoServer } = require("../serve");
const O = require("./ollama");
const S = require("./score");
const R = require("./report");
const Chart = require("./chart");

const HERE = __dirname;
const REPOS_DIR = path.join(HERE, "..", "repos");
const RESULTS_DIR = path.join(HERE, "results");
const BASELINES_DIR = path.join(HERE, "baselines");
const PINS = require("./repos.json");
const MODEL = process.env.EVAL_MODEL || "llama3.1:8b";
const SKIP = [".git", "node_modules", "vendor", "third_party"];
const TYPES = ["locate", "explain-file", "cross-file", "whole-repo", "topic-switch", "unanswerable"];

function readProbe() {
  const file = path.join(HERE, "probe.json");
  if (!fs.existsSync(file)) return null;
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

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

// One question, one seed, through the production pipeline (sidepanel.js send path)
async function runQuestion({ q, pin, evalServer, temperature, seed, ratio }) {
  const calls = [];
  const ollamaFetch = O.wrapOllamaFetch({ inner: O.realFetch, target: evalServer.url, temperature, seed, onCall: (c) => calls.push(c) });
  const server = createRepoServer({ root: path.join(REPOS_DIR, pin.name), repo: { owner: pin.owner, repo: pin.repo }, skip: SKIP, passthrough: ollamaFetch });
  const base = { id: q.id, repo: q.repo, type: q.type, set: q.set, seed };
  const logStart = evalServer.logOffset();
  const t0 = Date.now();
  try {
    const panel = loadPanel({ fetch: server.fetch });
    panel.run(`currentRepo = ${JSON.stringify({ owner: pin.owner, repo: pin.repo })}; onRepoPage = true;`);
    panel.setToken("eval-token"); // signed in: code search, answered from disk
    panel.run(`aiProvider = "ollama"; aiApiKey = ""; ollamaModel = ${JSON.stringify(MODEL)};`);
    const repo = { owner: pin.owner, repo: pin.repo };
    const history = (q.history || []).map(m => ({ role: m.role === "user" ? "user" : "bot", text: m.text }));
    const previousQuestion = [...history].reverse().find(m => m.role === "user")?.text;
    const question = q.turns[q.turns.length - 1];

    const { context, sources, outlines = [] } = await panel.fn.buildChatContext(repo, question, previousQuestion, () => {}, {});
    const { system, contents } = panel.fn.buildChatPrompt({ repo, context, question, history, historyBudget: Math.floor(panel.fn.contextBudget() * 0.25) });
    const answer = await panel.fn.callAIStreaming(contents, () => {}, { system });
    const latencyMs = Date.now() - t0;

    await new Promise(r => setTimeout(r, 150)); // let the server's log catch up
    const logHit = O.truncatedInLog(evalServer.logSince(logStart));
    // The answer's counts are the last call's; the run is done only if every call (picker too) finished
    const stats = { ...(calls[calls.length - 1] || { numCtx: null, promptChars: 0, promptEvalCount: null, evalCount: null }), done: O.allCallsDone(calls) };
    const truncation = calls.length
      ? calls.map(c => S.truncation({ logHit, promptEvalCount: c.promptEvalCount, numCtx: c.numCtx, promptChars: c.promptChars, ratio }))
          .reduce((a, b) => ({ truncated: a.truncated || b.truncated, signals: { log: a.signals.log || b.signals.log, count: a.signals.count || b.signals.count, estimate: a.signals.estimate || b.signals.estimate } }))
      : S.truncation({ logHit, promptEvalCount: null, numCtx: null, promptChars: 0, ratio });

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
  for (const w of cmp.gotWorse) console.log(`  ${w.id} [seed ${w.seed}]: ${w.components.join(", ")}`);
  console.log(`got better (${cmp.gotBetter.length}):`);
  for (const w of cmp.gotBetter) console.log(`  ${w.id} [seed ${w.seed}]: ${w.components.join(", ")}`);
}

// ── Main ─────────────────────────────────────────────────────────────────────
async function main() {
  const args = R.parseArgs(process.argv.slice(2));
  if (args.probe) return require("./probe").main({ model: MODEL });
  const allQuestions = require("./questions");
  const problems = require("./validate").validateKeys(allQuestions, { reposDir: REPOS_DIR, final: args.set === "all" || args.set === "holdout" });
  if (problems.length) {
    console.error(`The answer keys have ${problems.length} problem(s); fix them before running:\n  ${problems.join("\n  ")}`);
    process.exit(1);
  }
  const questions = selectQuestions(allQuestions, args);
  if (!questions.length) { console.error("No questions match. (questions.js has none yet, or the filter matches none.)"); process.exit(1); }

  // 1. The owner's Ollama mustn't hold a model: two 8B models don't fit in 16 GB
  const loaded = await O.loadedOnOwnServer();
  if (loaded.length && !args.allowShared) {
    console.error(`Your Ollama on 11434 has ${loaded.join(", ")} loaded; unload them (ollama stop ${loaded[0]}) or pass --allow-shared`);
    process.exit(1);
  }
  // 2. Every repo the questions need is fetched at its pin
  const pins = new Map(PINS.map(p => [p.name, p]));
  for (const name of new Set(questions.map(q => q.repo))) {
    const pinFile = path.join(REPOS_DIR, name, ".pin");
    if (!pins.has(name) || !fs.existsSync(pinFile) || fs.readFileSync(pinFile, "utf8").trim() !== pins.get(name).sha) {
      console.error(`${name} isn't fetched at its pin: run npm run eval:repos`);
      process.exit(1);
    }
  }
  // 3–4. The eval's own server, with the model pulled
  fs.mkdirSync(RESULTS_DIR, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const logPath = path.join(RESULTS_DIR, `ollama-${stamp}.log`);
  let evalServer;
  try { evalServer = await O.startEvalServer({ logPath }); }
  catch (err) { console.error(err.message); process.exit(1); }
  try {
    let setup;
    try { setup = await O.serverSetup(evalServer.url, MODEL); }
    catch (err) { console.error(`${err.message} — run: ollama pull ${MODEL}`); process.exitCode = 1; return; }

    const probe = readProbe();
    if (!probe) console.warn("No probe.json yet (run --probe): using 3 characters per token and no interleaving.");
    else if (probe.ollamaVersion !== setup.ollamaVersion) console.warn(`probe.json was measured on Ollama ${probe.ollamaVersion}, this is ${setup.ollamaVersion}: re-run --probe.`);
    const ratio = probe?.ratio || 3;
    const temperature = R.temperatureFor(args);
    const seeds = args.seeds || [42];
    Object.assign(setup, { temperature, seeds, ratio, probeDate: probe?.date || null });

    console.log(`Answer eval — ${questions.length} question(s) · ${MODEL} (${setup.digest.slice(0, 12)}) · Ollama ${setup.ollamaVersion} · temperature ${temperature} · seeds ${seeds.join(",")} · set ${args.only ? `only ${args.only}` : args.set}${args.repo ? ` · repo ${args.repo}` : ""}`);
    const results = [];
    for (const seed of seeds) {
      for (const q of questions) {
        if (probe?.interleave && results.length) {
          // Keep two questions from sharing a cached prompt prefix (it lowers prompt_eval_count)
          await O.realFetch(`${evalServer.url}/api/chat`, { method: "POST", body: JSON.stringify({ model: MODEL, stream: false, messages: [{ role: "user", content: "Say OK." }], options: { num_ctx: 2048, temperature: 0, seed } }) }).then(r => r.text()).catch(() => {});
        }
        const r = await runQuestion({ q, pin: pins.get(q.repo), evalServer, temperature, seed, ratio });
        results.push(r);
        const mark = r.error ? `error: ${r.error}` : r.truncation.truncated ? "truncated?" : r.scores.pass === true ? "pass" : r.scores.pass === null ? (r.scores.abstains ? "abstained" : "no abstain") : "fail";
        console.log(`  ${pad(q.id, 28)} seed ${seed}  ${pad(mark, 12)} files ${r.scores ? `${r.scores.fileRecall.hit}/${r.scores.fileRecall.total}` : "–"}  ${Math.round(r.latencyMs / 1000)}s`);
      }
    }

    const run = { setup, args, date: new Date().toISOString(), results };
    const out = path.join(RESULTS_DIR, `${stamp}.json`);
    fs.writeFileSync(out, JSON.stringify(run, null, 2));
    printSummary(R.summarise(results));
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
    console.log(`\nResults: ${path.relative(process.cwd(), out)} · chart: ${path.relative(process.cwd(), report)} · server log: ${path.relative(process.cwd(), logPath)}`);
  } finally {
    await evalServer.stop();
  }
}

if (require.main === module) main().catch(err => { console.error(err); process.exit(1); });
module.exports = { runQuestion, selectQuestions };
