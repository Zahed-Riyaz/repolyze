// eval/answers/report.js — arguments, run summaries and baseline comparison
const test = require("node:test");
const assert = require("node:assert/strict");
const R = require("../eval/answers/report");

test("parseArgs defaults and flags", () => {
  const d = R.parseArgs([]);
  assert.equal(d.set, "tune");
  assert.equal(d.seeds, null);
  assert.equal(R.temperatureFor(d), 0);
  const a = R.parseArgs(["--seeds", "42,7,99", "--set", "smoke", "--repo", "requests", "--only", "requests-cross", "--compare", "base", "--save-baseline", "next", "--allow-shared", "--force"]);
  assert.deepEqual(a.seeds, [42, 7, 99]);
  assert.equal(R.temperatureFor(a), 0.2);
  assert.equal(a.set, "smoke");
  assert.equal(a.repo, "requests");
  assert.equal(a.only, "requests-cross");
  assert.equal(a.compare, "base");
  assert.equal(a.saveBaseline, "next");
  assert.equal(a.allowShared, true);
  assert.equal(a.force, true);
  assert.equal(R.temperatureFor(R.parseArgs(["--prod-temp"])), 0.2);
  assert.equal(R.parseArgs(["--probe"]).probe, true);
});

const scores = (o = {}) => ({
  fileRecall: { hit: 2, total: 2 }, symbolRecall: { hit: 1, total: 1, missing: [] }, unknownNames: [], wrongFile: [],
  grounded: { inContext: 3, total: 3 }, mentions: { hit: 1, total: 1, missing: [] }, claims: [], topicLeak: null, abstains: false, pass: true, ...o,
});
const result = (id, o = {}) => ({ id, repo: "requests", type: "cross-file", set: "tune", seed: 42, answer: "text", contextChars: 1000,
  truncation: { truncated: false, signals: {} }, stats: { done: true }, scores: scores(), ...o });
const setup = { ollamaVersion: "0.17.4", digest: "abc", env: { A: "1" }, temperature: 0, seeds: [42] };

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
  const cand = { setup: { ...setup, digest: "xyz", temperature: 0.2 }, results: [result("a")] };
  const r = R.compareRuns(base, cand, {});
  assert.match(r.refused, /setup differs: .*digest.*temperature.*--force/);
  assert.equal(R.compareRuns(base, cand, { force: true }).refused, null);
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

test("compareRuns refuses a different measured ratio", () => {
  const r = R.compareRuns({ setup: { ...setup, ratio: 3.92 }, results: [] }, { setup: { ...setup, ratio: 3 }, results: [] }, {});
  assert.match(r.refused, /ratio/);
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
