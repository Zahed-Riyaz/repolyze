// ── Answer keys from real fixes ──────────────────────────────────────────────
// Nobody writes these keys, so they can't lean towards code we know. A repo is
// checked out some commits back; each later small bug fix gives one question
// (its commit subject) and the answer: the functions its diff changed.
// Function ranges come from the extension's own outline(), so a function it
// can't see is never asked about; Python, JavaScript and TypeScript only.

const { execFileSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const BACK = 260, PER_REPO = 12, MAX_FILES = 3, MAX_FUNCTIONS = 5, MIN_WORDS = 4;
const CODE = /\.(py|m?js|cjs|jsx|tsx?)$/;
const NOT_SOURCE = /(^|\/)(t|tests?|__tests__|docs?|examples?|benchmarks?|scripts|types|node_modules|dist|migrations)(\/|$)|\.(test|spec|d)\.|conftest|runtime-tests|locale/i;
const FIX = /\bfix|\bbug|prevent|handle|avoid|correct|issue|fail/i;
const NOT_FIX = /^(chore|docs?|ci|build|test|style|refactor|release|revert)\b|bump|typo|readme|\bdeps\b|\blint|typing|type hint|mypy|flaky|coverage/i;

const isFix = (subject) => FIX.test(subject) && !NOT_FIX.test(subject);
const isSource = (file) => CODE.test(file) && !NOT_SOURCE.test(file);

// "fix(etag): skip unsafe methods (#123)" → "skip unsafe methods"
const questionFrom = (subject) => subject.replace(/\s*\(#\d+\)\s*$/, "").replace(/^\w+(\([^)]*\))?!?:\s*/, "").replace(/#\d+/g, "").trim();

// Old line ranges a -U0 diff touches
const hunksOf = (diff) => [...diff.matchAll(/^@@ -(\d+)(?:,(\d+))?/gm)].map(m => [+m[1], +m[1] + Math.max(0, (m[2] ?? 1) - 1)]);

// The functions those lines sit in, as they stand in the snapshot
function touchedFunctions(file, before, snapshot, hunks) {
  const out = [];
  for (const e of before.filter(e => /function|method|constructor/.test(e.kind))) {
    if (!hunks.some(([a, b]) => a <= e.end && b >= e.line)) continue;
    const now = snapshot.find(x => x.name === e.name && x.parent === e.parent && x.kind === e.kind);
    if (now && !out.some(g => g.lines[0] === now.line)) out.push({ file, name: `${now.parent ? `${now.parent}.` : ""}${now.name}`, lines: [now.line, now.end] });
  }
  return out;
}

// Checks out the snapshot in `dir` and returns its questions
function buildKeys(dir, name, tip, outline, { back = BACK, perRepo = PER_REPO } = {}) {
  const git = (...args) => execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "pipe"] });
  const chain = git("log", "--first-parent", "--no-merges", "--format=%H%x09%s", tip).trim().split("\n").map(l => { const at = l.indexOf("\t"); return [l.slice(0, at), l.slice(at + 1)]; });
  const n = Math.min(back, Math.floor(chain.length * 0.7));
  git("checkout", "-q", "--detach", chain[n][0]);
  const entries = (text, file) => outline(text, file)?.entries;
  const keys = [];
  for (const [sha, subject] of chain.slice(0, n).reverse()) {
    if (keys.length >= perRepo) break;
    const q = questionFrom(subject);
    if (!isFix(subject) || q.split(/\s+/).length < MIN_WORDS) continue;
    const files = git("diff-tree", "--no-commit-id", "--name-only", "-r", sha).trim().split("\n").filter(isSource);
    if (!files.length || files.length > MAX_FILES || files.some(f => !fs.existsSync(path.join(dir, f)))) continue;
    const gold = [];
    for (const f of files) {
      let old;
      try { old = entries(git("show", `${sha}^:${f}`), f); } catch { old = null; }
      const now = entries(fs.readFileSync(path.join(dir, f), "utf8"), f);
      if (old && now) gold.push(...touchedFunctions(f, old, now, hunksOf(git("diff", "-U0", `${sha}^`, sha, "--", f))));
    }
    if (!gold.length || gold.length > MAX_FUNCTIONS) continue;
    keys.push({ id: `${name}-${keys.length + 1}`, repo: name, commit: sha, question: `Where is the code behind this: ${q}?`, goldFiles: [...new Set(gold.map(g => g.file))], gold });
  }
  return keys;
}

module.exports = { isFix, isSource, questionFrom, hunksOf, touchedFunctions, buildKeys };
