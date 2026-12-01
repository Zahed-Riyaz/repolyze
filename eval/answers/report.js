// ── Arguments, run summaries and baseline comparison ─────────────────────────
// Everything is counted, never turned into percentages: a type has 3–10
// questions. A change is judged by the got-worse list and component deltas;
// truncated or failed runs are left out of scores but their count is compared.

function parseArgs(argv) {
  const a = { set: "tune", repo: null, only: null, seeds: null, compare: null, saveBaseline: null, prodTemp: false, allowShared: false, force: false, probe: false };
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i], next = () => argv[++i];
    if (flag === "--set") a.set = next();
    else if (flag === "--repo") a.repo = next();
    else if (flag === "--only") a.only = next();
    else if (flag === "--seeds") a.seeds = next().split(",").map(Number).filter(Number.isFinite);
    else if (flag === "--compare") a.compare = next();
    else if (flag === "--save-baseline") a.saveBaseline = next();
    else if (flag === "--prod-temp") a.prodTemp = true;
    else if (flag === "--allow-shared") a.allowShared = true;
    else if (flag === "--force") a.force = true;
    else if (flag === "--probe") a.probe = true;
    else throw new Error(`unknown flag ${flag}`);
  }
  return a;
}

// At temperature 0 the seed is never used, so seeds imply production's 0.2
const temperatureFor = (args) => (args.seeds || args.prodTemp ? 0.2 : 0);

const excluded = (r) => !!(r.error || r.stats?.done === false || r.truncation?.truncated);
const failed = (r) => !!(r.error || r.stats?.done === false);

function summarise(results) {
  const byType = {}, truncated = {}, errors = [];
  const outlines = { sent: 0, trimmed: 0 }; // large files sent as an outline, and how many hit the 40% cap
  for (const r of results) {
    if (r.truncation?.truncated) truncated[r.set] = (truncated[r.set] || 0) + 1;
    if (failed(r)) errors.push(r.id);
    else for (const o of r.outlines || []) { outlines.sent++; if (o.trimmed) outlines.trimmed++; }
    if (excluded(r)) continue;
    const t = (byType[r.type] ||= { n: 0, pass: 0, fileHit: 0, fileTotal: 0, symHit: 0, symTotal: 0, mentionHit: 0, mentionTotal: 0, abstains: 0, unknown: 0, wrongFile: 0, groundedIn: 0, groundedTotal: 0, contextChars: 0 });
    const s = r.scores;
    t.n++;
    if (s.pass === true) t.pass++;
    t.fileHit += s.fileRecall.hit; t.fileTotal += s.fileRecall.total;
    t.symHit += s.symbolRecall?.hit || 0; t.symTotal += s.symbolRecall?.total || 0;
    t.mentionHit += s.mentions.hit; t.mentionTotal += s.mentions.total;
    if (s.abstains) t.abstains++;
    t.unknown += s.unknownNames.length;
    t.wrongFile += s.wrongFile.length;
    t.groundedIn += s.grounded?.inContext || 0; t.groundedTotal += s.grounded?.total || 0;
    t.contextChars += r.contextChars || 0;
  }
  for (const t of Object.values(byType)) t.contextChars = Math.round(t.contextChars / t.n);
  return { byType, truncated, errors, outlines };
}

// A baseline keeps scores, never answers
function toBaseline(run) {
  const copy = JSON.parse(JSON.stringify(run));
  copy.results = copy.results.map(({ answer, ...rest }) => rest);
  return copy;
}

const SETUP_FIELDS = ["ollamaVersion", "digest", "env", "temperature", "seeds", "ratio"];
// Per question: higher is better for every component. Abstaining is right only
// on an unanswerable question; on any other it counts against the answer.
function components(s, type) {
  return {
    fileRecall: s.fileRecall.hit,
    symbolRecall: s.symbolRecall?.hit || 0,
    mustMention: s.mentions.hit,
    unknownNames: -s.unknownNames.length,
    wrongFile: -s.wrongFile.length,
    mustNotClaim: -s.claims.length,
    topicLeak: s.topicLeak == null ? 0 : -s.topicLeak,
    abstains: type === "unanswerable" ? (s.abstains ? 1 : 0) : (s.abstains ? -1 : 0),
    grounded: s.grounded?.total ? s.grounded.inContext / s.grounded.total : 1,
    pass: s.pass === true ? 1 : 0,
  };
}

function compareRuns(baseline, candidate, { force = false } = {}) {
  const differs = SETUP_FIELDS.filter(f => JSON.stringify(baseline.setup?.[f]) !== JSON.stringify(candidate.setup?.[f]));
  const empty = { byTypeDelta: {}, truncatedDelta: {}, gotWorse: [], gotBetter: [] };
  if (differs.length && !force) return { refused: `setup differs: ${differs.join(", ")} — use --force`, ...empty };

  // Only the questions (and seeds) this run has: a tune run against an "all" baseline
  // must not count the baseline's extra questions as losses
  const key = (r) => `${r.id}|${r.seed}`;
  const asked = new Set(candidate.results.map(key));
  const baseResults = baseline.results.filter(r => asked.has(key(r)));
  const a = summarise(baseResults), b = summarise(candidate.results);
  const byTypeDelta = {};
  for (const type of new Set([...Object.keys(a.byType), ...Object.keys(b.byType)])) {
    const x = a.byType[type] || {}, y = b.byType[type] || {};
    byTypeDelta[type] = {};
    for (const k of new Set([...Object.keys(x), ...Object.keys(y)])) byTypeDelta[type][k] = (y[k] || 0) - (x[k] || 0);
  }
  const truncatedDelta = {};
  for (const set of new Set([...Object.keys(a.truncated), ...Object.keys(b.truncated)])) truncatedDelta[set] = (b.truncated[set] || 0) - (a.truncated[set] || 0);

  const base = new Map(baseResults.map(r => [key(r), r]));
  const gotWorse = [], gotBetter = [];
  for (const r of candidate.results) {
    const old = base.get(key(r));
    if (!old || excluded(old) || excluded(r)) continue;
    const before = components(old.scores, old.type), after = components(r.scores, r.type);
    const worse = Object.keys(after).filter(k => after[k] < before[k] - 1e-9);
    const better = Object.keys(after).filter(k => after[k] > before[k] + 1e-9);
    if (worse.length) gotWorse.push({ id: r.id, seed: r.seed, components: worse });
    if (better.length) gotBetter.push({ id: r.id, seed: r.seed, components: better });
  }
  gotWorse.sort((x, y) => y.components.length - x.components.length);
  gotBetter.sort((x, y) => y.components.length - x.components.length);
  return { refused: null, byTypeDelta, truncatedDelta, gotWorse, gotBetter };
}

module.exports = { parseArgs, temperatureFor, summarise, toBaseline, compareRuns, excluded };
