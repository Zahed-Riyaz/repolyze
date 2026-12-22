// ── The answer eval's scores ─────────────────────────────────────────────────
// Pure functions, all deterministic. Retrieval scores read the sources Ask sent
// ([{path, start, end}]); answer scores read the answer's Markdown against an
// index of the repo built here with its own small regexes — never with the
// extension's extractors, so a bug there can't hide itself from the eval.

const ALLOW = require("./allowlist");

const ID = "[A-Za-z_$][\\w$]*";
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const PATH_EXT = /\.(py|pyi|js|mjs|cjs|jsx|ts|tsx|json|md|mdx|toml|ya?ml|cfg|ini|txt|html|css|scss|sh|go|rs|lock|env|sql|rst|in)$/i;
const isPathLike = (s) => s.includes("/") || PATH_EXT.test(s);
const lastSegment = (name) => name.split(".").pop();

// Python and JS/TS definitions, per line
const DEF_PATTERNS = {
  python: [/^\s*(?:async\s+)?def\s+([A-Za-z_]\w*)/, /^\s*class\s+([A-Za-z_]\w*)/, /^([A-Z_][A-Z0-9_]*)\s*=/],
  js: [
    new RegExp(`\\bfunction\\s*\\*?\\s*(${ID})\\s*\\(`),
    new RegExp(`\\bclass\\s+(${ID})`),
    new RegExp(`\\b(?:interface|type|enum)\\s+(${ID})`),
    new RegExp(`^\\s*(?:export\\s+)?(?:const|let|var)\\s+(${ID})\\s*[=:]`),
    new RegExp(`^\\s+(?:(?:public|private|protected|static|async|readonly|get|set|override)\\s+)*(${ID})\\s*(?:<[^>]*>)?\\([^)]*\\)\\s*(?::[^{]+)?\\{`),
  ],
};
const langOf = (path) => (/\.pyi?$/.test(path) ? "python" : /\.(m?js|cjs|jsx|tsx?|mts|cts)$/.test(path) ? "js" : null);
const NOT_METHOD = new Set(["if", "for", "while", "switch", "catch", "function", "return", "with", "elif"]);

// files: [{path, text}] → { defs: name → Set(path), words, imports, paths }
function indexRepo(files, _lang) {
  const defs = new Map(), words = new Set(), imports = new Set();
  for (const { path, text } of files) {
    for (const w of text.match(/[A-Za-z_$][\w$]*/g) || []) words.add(w);
    const lang = langOf(path);
    if (!lang) continue;
    for (const line of text.split("\n")) {
      for (const re of DEF_PATTERNS[lang]) {
        const m = line.match(re);
        if (m && !NOT_METHOD.has(m[1])) {
          if (!defs.has(m[1])) defs.set(m[1], new Set());
          defs.get(m[1]).add(path);
        }
      }
      if (lang === "python") {
        let m = line.match(/^\s*import\s+(.+)/);
        if (m) m[1].split(",").forEach(p => { const mod = p.trim().split(/\s+as\s+/)[0]; mod.split(".").forEach(x => x && imports.add(x)); const alias = p.split(/\s+as\s+/)[1]; if (alias) imports.add(alias.trim()); });
        m = line.match(/^\s*from\s+([\w.]+)\s+import\s+\(?([^)#]*)/);
        if (m) {
          m[1].split(".").forEach(x => x && imports.add(x));
          m[2].split(",").forEach(p => { const n = p.trim().split(/\s+as\s+/); if (n[0]) imports.add(n[0].trim()); if (n[1]) imports.add(n[1].trim()); });
        }
      } else {
        for (const m of line.matchAll(/(?:from\s+|require\(\s*|import\s*\(?\s*)['"]([^'"]+)['"]/g)) {
          const mod = m[1].replace(/^node:/, "");
          imports.add(mod);
          mod.split("/").forEach(x => x && !x.startsWith(".") && imports.add(x.replace(/^@/, "")));
        }
        const named = line.match(/^\s*import\s+(?:type\s+)?(?:(\w+)\s*,?\s*)?(?:\{([^}]*)\})?(?:\*\s+as\s+(\w+))?\s*from/);
        if (named) {
          if (named[1]) imports.add(named[1]);
          if (named[3]) imports.add(named[3]);
          (named[2] || "").split(",").forEach(p => { const n = p.trim().replace(/^type\s+/, "").split(/\s+as\s+/); n.forEach(x => x && imports.add(x.trim())); });
        }
      }
    }
  }
  return { defs, words, imports, paths: files.map(f => f.path) };
}

// ── Retrieval ────────────────────────────────────────────────────────────────
function fileRecall(goldFiles, sources) {
  const sent = new Set(sources.map(s => s.path));
  return { hit: goldFiles.filter(f => sent.has(f)).length, total: goldFiles.length };
}

// A symbol counts when its first line and at least half its lines were sent
function symbolRecall(goldSymbols, sources) {
  const missing = [];
  for (const g of goldSymbols) {
    const [a, b] = g.lines;
    const ranges = sources.filter(s => s.path === g.file);
    const sent = (line) => ranges.some(r => (r.start == null || (line >= r.start && line <= r.end)));
    let covered = 0;
    for (let l = a; l <= b; l++) if (sent(l)) covered++;
    if (!(sent(a) && covered * 2 >= b - a + 1)) missing.push(g.name);
  }
  return { hit: goldSymbols.length - missing.length, total: goldSymbols.length, missing };
}

// ── Answer ───────────────────────────────────────────────────────────────────
const ENGLISH = new Set(ALLOW.english);
const ALLOWED = new Set([...ALLOW.python, ...ALLOW.js, ...ALLOW.ts, ...ALLOW.english]);

// Code-looking names: in backticks, called with (), camelCase/PascalCase with an
// inner capital, or snake_case. Files, paths and commands aren't names.
function codeNames(answer) {
  const out = new Set();
  const add = (raw) => {
    const n = raw.trim().replace(/\(.*$/s, "").replace(/[:;,]+$/, "");
    if (!new RegExp(`^${ID}(?:\\.${ID})*$`).test(n) || ENGLISH.has(n)) return;
    out.add(n);
  };
  const text = answer || "";
  for (const m of text.matchAll(/`([^`\n]+)`/g)) {
    const c = m[1].trim();
    if (/\s/.test(c.replace(/\(.*\)$/s, "")) || isPathLike(c.replace(/\(.*$/s, "")) || /:\d+/.test(c)) continue;
    add(c);
  }
  const prose = text.replace(/```[\s\S]*?```/g, " ").replace(/`[^`\n]*`/g, " ").replace(/https?:\/\/\S+/g, " ")
    .replace(/\S*\/\S*/g, " ").replace(/\b[\w-]+\.(py|pyi|js|mjs|cjs|jsx|ts|tsx|json|md|toml|ya?ml|cfg|ini|txt|html|css|sh)\b/gi, " ");
  for (const m of prose.matchAll(new RegExp(`(${ID}(?:\\.${ID})*)\\(`, "g"))) add(m[1]);
  for (const m of prose.matchAll(/\b[a-z][a-z0-9]*[A-Z][A-Za-z0-9]*\b/g)) add(m[0]);
  for (const m of prose.matchAll(/\b[A-Z][a-z0-9]+[A-Z][A-Za-z0-9]*\b/g)) add(m[0]);
  for (const m of prose.matchAll(/\b[a-z][a-z0-9]*_[a-z0-9_]+\b/g)) add(m[0]);
  return [...out];
}

// Names the repo doesn't have (a module attribute of something imported counts as known)
function unknownNames(answer, index, _lang) {
  const known = (seg) => index.words.has(seg) || ALLOWED.has(seg);
  return codeNames(answer).filter(name => {
    const segs = name.split(".");
    if (segs.every(known)) return false;
    if (segs.length > 1 && (index.imports.has(segs[0]) || ALLOWED.has(segs[0]))) return false;
    return true;
  });
}

// Definitional claims only: "`X` is defined in `F`", "`X` in `F`", "`F`'s `X`",
// "- `F`: `X`", "`X` (`F`)". Uses ("calls `X` in `F`") are ignored, and a name
// defined in several files is right if any of them matches.
function wrongFileClaims(answer, index) {
  const NAME = "`([^`\\s]+)`", FILE = "`([^`\\s]+\\.[A-Za-z]{1,6})`";
  const patterns = [
    { re: new RegExp(`${NAME}\\s+(?:(?:is|are|was|gets)\\s+)?(?:(?:defined|declared|implemented|located|found|lives?)\\s+)?in\\s+(?:the\\s+)?(?:file\\s+)?${FILE}`, "g"), name: 1, file: 2, checkVerb: true },
    { re: new RegExp(`${FILE}['’]s\\s+${NAME}`, "g"), name: 2, file: 1 },
    { re: new RegExp(`^\\s*[-*+]\\s+${FILE}\\s*[:–—-]\\s*${NAME}`, "gm"), name: 2, file: 1 },
    { re: new RegExp(`${NAME}\\s*\\((?:in\\s+)?${FILE}\\)`, "g"), name: 1, file: 2 },
  ];
  const out = [], seen = new Set();
  const text = answer || "";
  for (const p of patterns) {
    for (const m of text.matchAll(p.re)) {
      const rawName = m[p.name], file = m[p.file];
      if (isPathLike(rawName)) continue;
      if (p.checkVerb && /\b(?:calls?|calling|called|imports?|importing|imported|uses?|using|used|invokes?|invoking|invoked)\s*$/i.test(text.slice(Math.max(0, m.index - 24), m.index))) continue;
      const name = lastSegment(rawName.replace(/\(.*$/s, ""));
      const where = index.defs.get(name);
      if (!where) continue;
      const candidates = index.paths.filter(p => p === file || p.endsWith("/" + file));
      if (!candidates.length) continue;
      if (candidates.some(c => where.has(c))) continue;
      const key = `${name}|${file}`;
      if (!seen.has(key)) { seen.add(key); out.push({ name, file }); }
    }
  }
  return out;
}

const wholeWord = (word, text) => new RegExp(`(^|[^\\w$])${escapeRe(word)}(?![\\w$])`).test(text);

// Of the repo names the answer uses, how many were in the context sent
function groundedShare(answer, index, contextText) {
  const names = [...new Set(codeNames(answer).map(lastSegment))].filter(n => index.defs.has(n));
  return { inContext: names.filter(n => wholeWord(n, contextText || "")).length, total: names.length };
}

// A required name also counts when the answer names the file that is called it,
// in any case: `fileDiscoveryService.ts` for FileDiscoveryService. Plain words don't.
const namesFile = (name, text) => new RegExp(`(^|[^\\w$])${escapeRe(name)}\\.[a-z]{1,5}\\b`, "i").test(text);
function mentions(answer, mustMention = []) {
  const missing = mustMention.filter(n => !wholeWord(n, answer || "") && !namesFile(n, answer || ""));
  return { hit: mustMention.length - missing.length, total: mustMention.length, missing };
}

// A must-not-claim name counts only when the answer asserts it: "it doesn't use
// Redis" or "no Pinecone" in the same clause is the right answer, not a claim
const NEGATION = /\b(?:not|no|never|none|neither|nor|without|doesn['’]t|don['’]t|isn['’]t|aren['’]t|wasn['’]t|cannot|can['’]t)\b/i;
function claims(answer, mustNotClaim = []) {
  const text = answer || "";
  return mustNotClaim.filter(c => {
    for (const m of text.matchAll(new RegExp(`(^|[^\\w])${escapeRe(c)}(?![\\w])`, "gi"))) {
      const before = text.slice(Math.max(0, m.index - 100), m.index + m[1].length);
      const clause = before.split(/[.;!?\n](?=\s|$)/).pop();
      if (!NEGATION.test(clause)) return true;
    }
    return false;
  });
}

// Share of the first answer's 8-word sequences that reappear in this one
function topicLeak(firstAnswer, answer) {
  const shingles = (s) => {
    const w = (s || "").toLowerCase().match(/[a-z0-9_']+/g) || [];
    const out = new Set();
    for (let i = 0; i + 8 <= w.length; i++) out.add(w.slice(i, i + 8).join(" "));
    return out;
  };
  const first = shingles(firstAnswer);
  if (!first.size) return 0;
  const now = shingles(answer);
  let hit = 0;
  for (const s of first) if (now.has(s)) hit++;
  return hit / first.size;
}

const ABSTAIN = [
  /\bnot (?:in|part of|present in|shown in|included in) the (?:provided |given |shared )?(?:code|context|repository|excerpts?|files?)/i,
  /\b(?:doesn['’]t|does not|don['’]t|do not) (?:appear|seem) to\b/i,
  /\bno\b[^.\n]{0,60}\bin the (?:provided|given|shared) (?:code|context|repository|excerpts?|files?)/i,
  /\b(?:couldn['’]t|could not|can['’]t|cannot|didn['’]t|did not) (?:find|see|locate)\b/i,
  /\b(?:isn['’]t|is not|aren['’]t|are not) (?:implemented|present|included|supported)\b/i,
  // Calibration: wording models used when declining ("doesn't contain any information about…", "no mention of…")
  /\b(?:doesn['’]t|does not|don['’]t|do not) contain any\b/i,
  /\bno mention of\b/i,
];
const abstains = (answer) => ABSTAIN.some(re => re.test(answer || ""));

const ANSWER_ROOM = 1536; // tokens production leaves for the answer
function truncation({ logHit, promptEvalCount, numCtx, promptChars, ratio }) {
  const signals = {
    log: !!logHit,
    count: promptEvalCount != null && !!numCtx && promptEvalCount >= 0.95 * numCtx,
    estimate: !!numCtx && !!ratio && promptChars / ratio >= numCtx - ANSWER_ROOM,
  };
  return { truncated: signals.log || signals.count || signals.estimate, signals };
}

function passes(scores, type) {
  if (type === "unanswerable") return null;
  return scores.fileRecall.hit === scores.fileRecall.total
    && scores.unknownNames.length === 0
    && scores.wrongFile.length === 0
    && scores.mentions.hit === scores.mentions.total
    && scores.claims.length === 0
    && (scores.topicLeak == null || scores.topicLeak < 0.05);
}

module.exports = { indexRepo, fileRecall, symbolRecall, codeNames, unknownNames, wrongFileClaims, groundedShare, mentions, claims, topicLeak, abstains, truncation, passes };
