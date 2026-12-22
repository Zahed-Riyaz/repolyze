// ── Answer key checks ────────────────────────────────────────────────────────
// Run before every answer eval run (and by test/eval-questions.test.js), so a
// typo in a key is reported up front instead of scoring as a silent 0.
// Against a fetched repo, gold files must exist and each gold symbol's name must
// be defined at the start of its line range (or up to 3 lines below, for
// decorators). With final: true, the exact counts the design fixes are checked.

const fs = require("fs");
const path = require("path");

const REPOS = ["repolyze", "requests", "fastapi", "evalai", "gemini-cli"];
const TYPES = ["locate", "explain-file", "cross-file", "whole-repo", "topic-switch", "unanswerable"];
const SETS = ["tune", "holdout"];
const PER_REPO = { "locate": 1, "explain-file": 2, "cross-file": 1, "whole-repo": 1, "topic-switch": 1, "unanswerable": 1 };
const HOLDOUT = { "explain-file": 3, "cross-file": 2, "topic-switch": 2, "locate": 1, "whole-repo": 1, "unanswerable": 1 };
const TUNE = { "explain-file": 7, "locate": 4, "whole-repo": 4, "unanswerable": 4, "cross-file": 3, "topic-switch": 3 };

function countBy(list, key) {
  const out = {};
  for (const x of list) out[key(x)] = (out[key(x)] || 0) + 1;
  return out;
}

function validateKeys(questions, { reposDir, final = false } = {}) {
  const problems = [];
  const seen = new Set();
  const lines = new Map(); // repo/file → lines, read once
  const fileLines = (repo, file) => {
    const k = `${repo}/${file}`;
    if (!lines.has(k)) {
      const p = path.join(reposDir, repo, file);
      lines.set(k, fs.existsSync(p) ? fs.readFileSync(p, "utf8").split("\n") : null);
    }
    return lines.get(k);
  };

  for (const q of questions) {
    const id = q.id || "(no id)";
    const bad = (msg) => problems.push(`${id}: ${msg}`);
    if (seen.has(q.id)) bad("duplicate id");
    seen.add(q.id);
    if (!REPOS.includes(q.repo) && !(reposDir && fs.existsSync(path.join(reposDir, q.repo || "")))) bad(`unknown repo ${q.repo}`);
    if (!TYPES.includes(q.type)) bad(`unknown type ${q.type}`);
    if (!SETS.includes(q.set)) bad(`unknown set ${q.set}`);
    if (q.smoke && q.set !== "tune") bad("smoke questions must be in the tune set");
    if (!Array.isArray(q.turns) || q.turns.length !== 1 || !q.turns[0]) bad("needs exactly one turn");
    if (q.type === "topic-switch") {
      const h = q.history || [];
      if (h.length !== 2 || h[0].role !== "user" || h[1].role !== "assistant" || !h[0].text || !h[1].text) bad("topic-switch needs a history of one user turn and one assistant turn");
    }
    if (q.type === "unanswerable") {
      if (!q.absent) bad("unanswerable needs `absent`");
      if ((q.goldFiles || []).length) bad("unanswerable has no gold files");
    } else if (!(q.goldFiles || []).length) bad("needs at least one gold file");
    for (const m of q.mustMention || []) if (!/^[A-Za-z_$][\w$.]*$/.test(m)) bad(`mustMention "${m}" must be one code word`);
    if (!q.notes || !String(q.notes).trim()) bad("notes must say where the answer lives");
    for (const s of q.goldSymbols || []) {
      if (!s.file || !s.name || !Array.isArray(s.lines) || s.lines.length !== 2 || !(s.lines[0] <= s.lines[1])) bad(`gold symbol ${s.name} needs {file, name, lines:[a,b]} with a ≤ b`);
    }

    // Against the repo on disk, when it's fetched
    if (!reposDir || !fs.existsSync(path.join(reposDir, q.repo || "", ".pin"))) continue;
    for (const f of q.goldFiles || []) if (!fileLines(q.repo, f)) bad(`gold file ${f} isn't in ${q.repo}`);
    for (const s of q.goldSymbols || []) {
      const text = fileLines(q.repo, s.file);
      if (!text) { bad(`gold symbol file ${s.file} isn't in ${q.repo}`); continue; }
      const [a, b] = s.lines;
      if (b > text.length) { bad(`${s.name}'s lines ${a}-${b} run past the end of ${s.file} (${text.length} lines)`); continue; }
      const name = s.name.split(".").pop();
      const re = new RegExp(`(^|[^\\w$])${name.replace(/[$]/g, "\\$")}(?![\\w$])`);
      if (!text.slice(a - 1, a + 3).some(l => re.test(l))) bad(`${s.name} isn't defined at line ${a} of ${s.file}`);
    }
  }

  if (final) {
    if (questions.length !== 35) problems.push(`expected 35 questions, found ${questions.length}`);
    for (const repo of REPOS) {
      const types = countBy(questions.filter(q => q.repo === repo), q => q.type);
      for (const [t, n] of Object.entries(PER_REPO)) if ((types[t] || 0) !== n) problems.push(`${repo}: expected ${n} ${t}, found ${types[t] || 0}`);
      const held = questions.filter(q => q.repo === repo && q.set === "holdout").length;
      if (held !== 2) problems.push(`${repo}: expected 2 holdout questions, found ${held}`);
    }
    for (const [set, want] of [["holdout", HOLDOUT], ["tune", TUNE]]) {
      const types = countBy(questions.filter(q => q.set === set), q => q.type);
      for (const [t, n] of Object.entries(want)) if ((types[t] || 0) !== n) problems.push(`${set}: expected ${n} ${t}, found ${types[t] || 0}`);
    }
    const smoke = questions.filter(q => q.smoke);
    const smokeTypes = countBy(smoke, q => q.type);
    if (smoke.length !== 6 || TYPES.some(t => smokeTypes[t] !== 1)) problems.push(`smoke: expected 6 questions, one per type, found ${smoke.length}`);
  }
  return problems;
}

module.exports = { validateKeys, TYPES, REPOS };
