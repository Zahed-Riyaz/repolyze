// eval/answers/chart.js — the answer eval's results as a chart page
const test = require("node:test");
const assert = require("node:assert/strict");
const { renderReport, renderHistory } = require("../eval/answers/chart");

const scores = (o = {}) => ({
  fileRecall: { hit: 2, total: 2 }, symbolRecall: { hit: 1, total: 2, missing: ["x"] }, unknownNames: [], wrongFile: [],
  grounded: { inContext: 3, total: 3 }, mentions: { hit: 1, total: 2, missing: ["y"] }, claims: [], topicLeak: null, abstains: false, pass: true, ...o,
});
const result = (id, o = {}) => ({ id, repo: "requests", type: "cross-file", set: "tune", seed: null, answer: "ANSWER TEXT " + id, contextChars: 1000,
  truncation: { truncated: false, signals: {} }, stats: { done: true }, scores: scores(), ...o });
const setup = { provider: "gemini", model: "gemini-3.5-flash-lite", temperature: "production", oracle: false };
const run = (results, o = {}) => ({ setup, args: { set: "tune" }, date: "2026-12-01T10:00:00.000Z", results, ...o });

test("a report draws every question type as counts, with a table view", () => {
  const html = renderReport(run([
    result("a"),
    result("b", { scores: scores({ pass: false, fileRecall: { hit: 1, total: 2 } }) }),
    result("u", { type: "unanswerable", scores: scores({ pass: null, abstains: true, fileRecall: { hit: 0, total: 0 } }) }),
  ]));
  assert.match(html, /^<!doctype html>/i);
  assert.match(html, /<svg[\s\S]*<\/svg>/);
  assert.match(html, /cross-file/);
  assert.match(html, /unanswerable/);
  assert.match(html, />1\/2</);          // pass count for cross-file, as a count
  assert.match(html, />3\/4</);          // file recall summed over the type
  assert.match(html, /<table/);          // the table view
  assert.doesNotMatch(html, /%/);        // counts, never percentages
  assert.match(html, /gemini gemini-3\.5-flash-lite · temperature production/); // the setup is named
});

test("a report never includes answer text (holdout or not)", () => {
  const html = renderReport(run([result("t1"), result("h1", { set: "holdout" })]));
  assert.doesNotMatch(html, /ANSWER TEXT/);
});

test("a report escapes what it prints", () => {
  const html = renderReport(run([result("<img src=x>", { type: "locate" })]), {
    comparison: { refused: null, byTypeDelta: {}, truncatedDelta: {}, gotWorse: [{ id: "<script>alert(1)</script>", seed: 42, components: ["fileRecall"] }], gotBetter: [] },
    baseline: run([result("<img src=x>", { type: "locate" })]),
  });
  assert.doesNotMatch(html, /<script>alert/);
  assert.doesNotMatch(html, /<img src=x>/);
  assert.match(html, /&lt;script&gt;alert/);
});

test("with a baseline, both series are drawn with a legend, and the got-worse list is shown", () => {
  const base = run([result("a"), result("b")]);
  const cand = run([result("a", { scores: scores({ fileRecall: { hit: 1, total: 2 }, pass: false }) }), result("b")]);
  const comparison = { refused: null, byTypeDelta: { "cross-file": { pass: -1 } }, truncatedDelta: { tune: 2 }, gotWorse: [{ id: "a", seed: 42, components: ["fileRecall", "pass"] }], gotBetter: [] };
  const html = renderReport(cand, { baseline: base, comparison });
  assert.match(html, /class="legend"[\s\S]*baseline[\s\S]*this run/i);
  assert.match(html, /Got worse \(1\)/);
  assert.match(html, /fileRecall, pass/);
  assert.match(html, /Truncated in tune: \+2/);
  assert.match(html, /regression/i);
});

test("a refused comparison says why instead of drawing deltas", () => {
  const html = renderReport(run([result("a")]), { baseline: run([result("a")]), comparison: { refused: "setup differs: digest — use --force", byTypeDelta: {}, truncatedDelta: {}, gotWorse: [], gotBetter: [] } });
  assert.match(html, /setup differs: digest/);
  assert.doesNotMatch(html, /Got worse/);
});

test("history draws one small chart per measure across saved baselines, oldest first", () => {
  const b1 = { name: "base", ...run([result("a", { scores: scores({ pass: false }) }), result("b")], { date: "2026-12-01T10:00:00.000Z" }) };
  const b2 = { name: "outline", ...run([result("a"), result("b")], { date: "2026-12-05T10:00:00.000Z" }) };
  const html = renderHistory([b2, b1]);
  assert.match(html, /<svg/);
  assert.ok(html.indexOf("base") < html.indexOf("outline"));     // oldest first
  for (const m of ["Pass", "Files", "Functions", "Must-mention"]) assert.match(html, new RegExp(m));
  assert.match(html, /<table/);
  assert.equal((html.match(/class="pt"/g) || []).length, 2 * 4); // a point per baseline per measure
});

test("an unanswerable row labels its count as abstained, and an empty measure draws no bar", () => {
  const html = renderReport(run([result("u", { type: "unanswerable", scores: scores({ pass: null, abstains: true, fileRecall: { hit: 0, total: 0 }, symbolRecall: { hit: 0, total: 0, missing: [] }, mentions: { hit: 0, total: 0, missing: [] } }) })]));
  assert.match(html, />1\/1 abstained</);
  const svg = html.match(/<svg[\s\S]*?<\/svg>/)[0];
  assert.doesNotMatch(svg, />0\/0</);               // nothing to count → a dash, not a sliver (the table still says 0/0)
  assert.equal((html.match(/class="track"/g) || []).length, 1);
});
