// eval/answers/report.js — arguments, run summaries and baseline comparison
const test = require("node:test");
const assert = require("node:assert/strict");
const R = require("../eval/answers/report");

test("parseArgs defaults and flags", () => {
  const d = R.parseArgs([]);
  assert.equal(d.set, "tune");
  assert.equal(d.force, false);
  const a = R.parseArgs(["--set", "smoke", "--repo", "requests", "--only", "requests-cross", "--compare", "base", "--save-baseline", "next", "--force"]);
  assert.equal(a.set, "smoke");
  assert.equal(a.repo, "requests");
  assert.equal(a.only, "requests-cross");
  assert.equal(a.compare, "base");
  assert.equal(a.saveBaseline, "next");
  assert.equal(a.force, true);
  assert.throws(() => R.parseArgs(["--nope"]), /unknown flag --nope/);
});

test("the local-model flags are gone: the eval runs on a cloud provider only", () => {
  for (const flag of ["--seeds", "--prod-temp", "--allow-shared", "--probe"]) assert.throws(() => R.parseArgs([flag, "1"]), /unknown flag/, flag);
  assert.throws(() => R.parseArgs(["--provider", "ollama"]), /must be gemini or anthropic/);
  assert.equal(R.temperatureFor, undefined);
});

test("parseArgs: cloud runs name a provider and model, with a spending cap of $1 unless set", () => {
  const d = R.parseArgs([]);
  assert.deepEqual([d.provider, d.model, d.maxUsd], ["gemini", null, 1]);
  const a = R.parseArgs(["--provider", "anthropic", "--model", "claude-haiku-5-5", "--max-usd", "0.5"]);
  assert.deepEqual([a.provider, a.model, a.maxUsd], ["anthropic", "claude-haiku-5-5", 0.5]);
  assert.equal(R.parseArgs(["--provider", "gemini"]).provider, "gemini");
  assert.throws(() => R.parseArgs(["--provider", "openai"]), /provider/);
  assert.throws(() => R.parseArgs(["--max-usd", "lots"]), /max-usd/);
});

const scores = (o = {}) => ({
  fileRecall: { hit: 2, total: 2 }, symbolRecall: { hit: 1, total: 1, missing: [] }, unknownNames: [], wrongFile: [],
  grounded: { inContext: 3, total: 3 }, mentions: { hit: 1, total: 1, missing: [] }, claims: [], topicLeak: null, abstains: false, pass: true, ...o,
});
const result = (id, o = {}) => ({ id, repo: "requests", type: "cross-file", set: "tune", seed: null, answer: "text", contextChars: 1000,
  truncation: { truncated: false, signals: {} }, stats: { done: true }, scores: scores(), ...o });
const setup = { provider: "gemini", model: "gemini-3.5-flash-lite", temperature: "production", oracle: false, maxUsd: 1 };

test("summarise counts per type and lists truncated and failed runs apart", () => {
  const s = R.summarise([
    result("a"),
    result("b", { scores: scores({ pass: false, fileRecall: { hit: 1, total: 2 } }) }),
    result("c", { truncation: { truncated: true, signals: { log: true } } }),
    result("d", { stats: { done: false } }),
  ]);
  assert.equal(s.byType["cross-file"].n, 2);
  assert.equal(s.byType["cross-file"].pass, 1);
  assert.equal(s.byType["cross-file"].fileHit, 3);
  assert.equal(s.byType["cross-file"].fileTotal, 4);
  assert.deepEqual(s.truncated, { tune: 1 });
  assert.deepEqual(s.errors, ["d"]);
});

test("toBaseline strips every answer", () => {
  const b = R.toBaseline({ setup, args: {}, results: [result("a"), result("b")] });
  assert.equal(JSON.stringify(b).includes('"answer"'), false);
  assert.equal(b.results.length, 2);
});

test("compareRuns refuses a different setup unless forced", () => {
  const base = { setup, results: [result("a")] };
  const cand = { setup: { ...setup, provider: "anthropic", model: "claude-haiku-5-5" }, results: [result("a")] };
  const r = R.compareRuns(base, cand, {});
  assert.match(r.refused, /setup differs: provider, model — use --force/);
  assert.equal(R.compareRuns(base, cand, { force: true }).refused, null);
  assert.equal(R.compareRuns(base, { setup: { ...setup, maxUsd: 5 }, results: [result("a")] }, {}).refused, null, "the spending cap isn't part of the setup");
});

test("compareRuns reports the truncated delta and what got worse", () => {
  const base = { setup, results: [result("a"), result("b"), result("t1", { truncation: { truncated: true, signals: {} } })] };
  const cand = { setup, results: [
    result("a", { scores: scores({ fileRecall: { hit: 1, total: 2 }, pass: false }) }),
    result("b", { scores: scores({ unknownNames: [] , mentions: { hit: 1, total: 1, missing: [] } }) }),
    result("t1", { truncation: { truncated: true, signals: {} } }),
    result("t2", { truncation: { truncated: true, signals: {} } }),
    result("t3", { truncation: { truncated: true, signals: {} } }),
  ] };
  const r = R.compareRuns(base, cand, {});
  assert.equal(r.refused, null);
  assert.equal(r.truncatedDelta.tune, 2);
  assert.deepEqual(r.gotWorse.map(w => w.id), ["a"]);
  assert.ok(r.gotWorse[0].components.includes("fileRecall"));
  assert.deepEqual(r.gotBetter, []);
  assert.equal(r.byTypeDelta["cross-file"].pass, -1);
});

// Final review fixes
test("compareRuns compares only the questions both runs have (a tune run against an all baseline)", () => {
  const base = { setup, results: [result("a"), result("b"), result("h", { set: "holdout", truncation: { truncated: true, signals: {} } })] };
  const cand = { setup, results: [result("a"), result("b")] };
  const r = R.compareRuns(base, cand, {});
  assert.equal(r.byTypeDelta["cross-file"].n, 0);
  assert.equal(r.byTypeDelta["cross-file"].fileHit, 0);
  assert.equal(r.truncatedDelta.holdout || 0, 0);
});

test("compareRuns refuses an oracle run against a normal one: retrieval was skipped in one of them", () => {
  const r = R.compareRuns({ setup, results: [] }, { setup: { ...setup, oracle: true }, results: [] }, {});
  assert.match(r.refused, /oracle/);
});

test("abstaining on an answerable question is not 'better'", () => {
  const base = { setup, results: [result("a", { type: "explain-file" })] };
  const cand = { setup, results: [result("a", { type: "explain-file", scores: scores({ abstains: true }) })] };
  const r = R.compareRuns(base, cand, {});
  assert.deepEqual(r.gotBetter, []);
  assert.ok(r.gotWorse.some(w => w.components.includes("abstains")));
});

test("summarise counts the outlines sent and trimmed", () => {
  const s = R.summarise([
    result("a", { outlines: [{ path: "x.py", trimmed: true }, { path: "y.py", trimmed: false }] }),
    result("b", { outlines: [{ path: "z.ts", trimmed: true }] }),
    result("c"),
    result("d", { stats: { done: false }, outlines: [{ path: "q.py", trimmed: true }] }),
  ]);
  assert.deepEqual(s.outlines, { sent: 3, trimmed: 2 });
});

test("--oracle hands Ask exactly the answer key's files, skipping ranking, picking and following", () => {
  assert.equal(R.parseArgs([]).oracle, false);
  assert.equal(R.parseArgs(["--oracle"]).oracle, true);
  const q = { goldFiles: ["src/a.py", "src/b.py"] };
  assert.deepEqual(R.contextOptions(q, { oracle: true }), { files: ["src/a.py", "src/b.py"] });
  assert.deepEqual(R.contextOptions({}, { oracle: true }), { files: [] }, "unanswerable: no files, only the docs");
  assert.deepEqual(R.contextOptions(q, { oracle: false }), {}, "normal runs: the real pipeline");
});
