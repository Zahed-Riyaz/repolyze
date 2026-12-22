// outline.js — a file's structure: its classes, functions and methods, each with
// its kind, parent, line range, definition line and first doc line, plus where
// the file's head (header comment or docstring, and imports) ends.
//
//   outline(text, path) → { lang, entries: [{ name, kind, parent, start, end, line, sig, doc }], headEnd } | null
//
// `start` includes decorators; `line` is the def/class/function line. Nested
// functions aren't entries (they're part of their parent's body). Languages it
// doesn't know, and files it can't parse (an unterminated string, unbalanced
// braces), give null — callers then do what they did before. No DOM: the
// background worker loads it too.

const OUTLINE_JS_EXT = /\.(m|c)?(j|t)sx?$/i;
const OUTLINE_ENUM_BASES = new Set(["Enum", "IntEnum", "StrEnum", "Flag", "IntFlag"]);

function outline(text, path = "") {
  const src = String(text ?? "");
  if (/\.py$/i.test(path)) return outlinePython(src);
  if (OUTLINE_JS_EXT.test(path)) return outlineJs(src);
  return null;
}

// The first meaningful line of a doc comment or docstring, ≤ 120 chars
function outlineFirstLine(text) {
  const line = String(text).split("\n").map(l => l.trim()).find(l => l && !/^@/.test(l));
  if (!line) return null;
  return line.length > 120 ? line.slice(0, 117).trimEnd() + "…" : line;
}

const outlineSig = (line) => line.trim().slice(0, 160);

// ── Python ───────────────────────────────────────────────────────────────────
// Which lines start inside a triple-quoted string or open brackets: those are
// continuations, so they never end a block or start a definition.
function pythonContinuations(lines) {
  const cont = new Array(lines.length).fill(false);
  let tq = null, depth = 0;
  for (let i = 0; i < lines.length; i++) {
    cont[i] = tq !== null || depth > 0;
    const l = lines[i];
    let j = 0;
    while (j < l.length) {
      if (tq) {
        const k = l.indexOf(tq, j);
        if (k < 0) { j = l.length; break; }
        j = k + 3; tq = null; continue;
      }
      const c = l[j];
      if (c === "#") break;
      if (c === '"' || c === "'") {
        if (l.startsWith(c.repeat(3), j)) { tq = c.repeat(3); j += 3; continue; }
        j++;
        while (j < l.length && l[j] !== c) j += l[j] === "\\" ? 2 : 1;
        j++; continue;
      }
      if ("([{".includes(c)) depth++;
      else if (")]}".includes(c)) depth = Math.max(0, depth - 1);
      j++;
    }
  }
  return tq !== null ? null : cont;
}

function outlinePython(src) {
  const lines = src.split("\n");
  const cont = pythonContinuations(lines);
  if (!cont) return null;
  const indentOf = (l) => l.match(/^\s*/)[0].length;
  const quiet = (i) => !lines[i].trim() || (!cont[i] && /^\s*#/.test(lines[i])); // blank or comment-only

  const entries = [];
  const stack = []; // { indent, type, name, end }
  for (let i = 0; i < lines.length; i++) {
    if (cont[i]) continue;
    const m = lines[i].match(/^(\s*)(?:async\s+)?(def|class)\s+([A-Za-z_]\w*)/);
    if (!m) continue;
    const indent = m[1].length, type = m[2], name = m[3];
    // The body: everything until a line at this indentation or less
    let last = i;
    for (let k = i + 1; k < lines.length; k++) {
      if (cont[k]) { if (lines[k].trim()) last = k; continue; }
      if (quiet(k)) continue;
      if (indentOf(lines[k]) <= indent) break;
      last = k;
    }
    while (stack.length && (stack[stack.length - 1].indent >= indent || stack[stack.length - 1].end < i)) stack.pop();
    const top = stack[stack.length - 1];
    if (top && top.type === "def") continue; // nested in a function: part of its body
    stack.push({ indent, type, name, end: last });

    let kind;
    if (type === "def") kind = top ? (name === "__init__" ? "constructor" : "method") : "function";
    else {
      const bases = (lines[i].match(/^\s*class\s+\w+\s*\(([^)]*)/) || [])[1] || "";
      const names = bases.split(",").map(b => b.trim().split(/[\s[]/)[0].split(".").pop());
      kind = names.some(b => OUTLINE_ENUM_BASES.has(b)) ? "enum" : names.includes("Protocol") ? "interface" : "class";
    }
    // Decorators above it (and their continuation lines)
    let start = i;
    for (let j = i - 1; j >= 0; j--) {
      if (!cont[j] && /^\s*@/.test(lines[j]) && indentOf(lines[j]) === indent) start = j;
      else if (!(cont[j] && lines[j].trim())) break;
    }
    // Docstring: the first statement after the signature
    let k = i + 1;
    while (k < lines.length && cont[k]) k++;
    while (k < lines.length && !lines[k].trim()) k++;
    const ds = k < lines.length && lines.slice(k, k + 40).join("\n").match(/^\s*[rRuUbB]?("""|'''|"|')([\s\S]*?)\1/);
    entries.push({ name, kind, parent: top ? top.name : null, start: start + 1, end: last + 1, line: i + 1, sig: outlineSig(lines[i]), doc: ds ? outlineFirstLine(ds[2]) : null });
  }
  return { lang: "python", entries, headEnd: pythonHeadEnd(lines, cont) };
}

// Shebang, header comments, the module docstring and the leading imports.
// 0 when there's neither a header comment/docstring nor an import.
function pythonHeadEnd(lines, cont) {
  let last = 0, seen = false;
  const statementEnd = (i) => { let k = i + 1; while (k < lines.length && cont[k]) k++; return k; }; // 1-based last line
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].trim();
    if (!t) continue;
    if (i === 0 && t.startsWith("#!")) { last = 1; continue; }
    if (t.startsWith("#")) { seen = true; last = i + 1; continue; }
    if (/^[rRuU]?("""|'''|"|')/.test(t) || /^(import|from)\s/.test(t)) {
      seen = true; last = statementEnd(i); i = last - 1; continue;
    }
    break;
  }
  return seen ? last : 0;
}

// ── JS / TS ──────────────────────────────────────────────────────────────────
// One pass over the text gives each line's "code view": strings, template text,
// comments and regex literals blanked to spaces, so braces in them don't count.
// Quoted strings end at their quote or the end of the line (a stray apostrophe
// in JSX text can't swallow the file). null when the text never closes a
// template literal or block comment.
const OUTLINE_REGEX_AFTER = new Set(["(", ",", "=", ":", "[", "!", "&", "|", "?", "{", "}", ";", "=>"]);
const OUTLINE_REGEX_KEYWORDS = new Set(["return", "typeof", "case", "do", "else", "in", "of", "yield", "await", "delete", "void", "instanceof", "new"]);

function jsCodeView(src) {
  const out = [];
  const frames = []; // template literal nesting: { braces } per open `${`
  let mode = "code", prevSig = "", prevWord = "";
  let i = 0;
  const n = src.length;
  while (i < n) {
    const c = src[i];
    if (mode === "line") { if (c === "\n") { mode = "code"; out.push(c); } else out.push(" "); i++; continue; }
    if (mode === "block") {
      if (c === "*" && src[i + 1] === "/") { out.push("  "); i += 2; mode = "code"; continue; }
      out.push(c === "\n" ? c : " "); i++; continue;
    }
    if (mode === "tpl") {
      if (c === "\\") { out.push(src[i + 1] === "\n" ? " \n" : "  "); i += 2; continue; }
      if (c === "`") { out.push(" "); i++; mode = "code"; prevSig = "`"; prevWord = ""; continue; }
      if (c === "$" && src[i + 1] === "{") { out.push("  "); i += 2; frames.push({ braces: 0 }); mode = "code"; prevSig = "{"; continue; }
      out.push(c === "\n" ? c : " "); i++; continue;
    }
    // code
    if (c === "/" && src[i + 1] === "/") { mode = "line"; out.push("  "); i += 2; continue; }
    if (c === "/" && src[i + 1] === "*") { mode = "block"; out.push("  "); i += 2; continue; }
    if (c === '"' || c === "'") {
      out.push(" "); i++;
      while (i < n && src[i] !== c && src[i] !== "\n") { if (src[i] === "\\" && src[i + 1] !== "\n") { out.push(" "); i++; } out.push(" "); i++; }
      if (src[i] === c) { out.push(" "); i++; }
      prevSig = c; prevWord = ""; continue;
    }
    if (c === "`") { out.push(" "); i++; mode = "tpl"; continue; }
    if (c === "/" && (!prevSig || OUTLINE_REGEX_AFTER.has(prevSig) || OUTLINE_REGEX_KEYWORDS.has(prevWord))) {
      // A regex literal: to its closing / (not inside [...]) or the end of the line
      out.push(" "); i++;
      let cls = false;
      while (i < n && src[i] !== "\n") {
        const r = src[i];
        if (r === "\\") { out.push("  "); i += 2; continue; }
        if (r === "[") cls = true; else if (r === "]") cls = false;
        else if (r === "/" && !cls) { out.push(" "); i++; break; }
        out.push(" "); i++;
      }
      while (i < n && /[a-z]/i.test(src[i])) { out.push(" "); i++; }
      prevSig = "/re"; prevWord = ""; continue;
    }
    if (frames.length) {
      const f = frames[frames.length - 1];
      if (c === "{") f.braces++;
      else if (c === "}") {
        if (f.braces === 0) { frames.pop(); out.push(" "); i++; mode = "tpl"; continue; }
        f.braces--;
      }
    }
    out.push(c);
    if (/[A-Za-z0-9_$]/.test(c)) { prevWord = (/[A-Za-z0-9_$]/.test(prevSig) ? prevWord : "") + c; prevSig = c; }
    else if (!/\s/.test(c)) { prevSig = c === ">" && prevSig === "=" && src[i - 1] === "=" ? "=>" : c; prevWord = ""; }
    i++;
  }
  if (mode === "tpl" || mode === "block" || frames.length) return null;
  return out.join("").split("\n");
}

const JS_NAME = "#?[A-Za-z_$][\\w$]*";
const JS_TOP = [
  ["function", new RegExp(`^\\s*(?:export\\s+)?(?:default\\s+)?(?:declare\\s+)?(?:async\\s+)?function\\s*\\*?\\s*(${JS_NAME})`)],
  ["class", new RegExp(`^\\s*(?:export\\s+)?(?:default\\s+)?(?:declare\\s+)?(?:abstract\\s+)?class\\s+(${JS_NAME})`)],
  ["interface", new RegExp(`^\\s*(?:export\\s+)?(?:declare\\s+)?interface\\s+(${JS_NAME})`)],
  ["enum", new RegExp(`^\\s*(?:export\\s+)?(?:declare\\s+)?(?:const\\s+)?enum\\s+(${JS_NAME})`)],
  ["type", new RegExp(`^\\s*(?:export\\s+)?(?:declare\\s+)?type\\s+(${JS_NAME})\\s*(?:<[^=]*>)?\\s*=`)],
  ["module", new RegExp(`^\\s*(?:export\\s+)?(?:declare\\s+)?(?:namespace|module)\\s+([A-Za-z_$][\\w$.]*)\\s*\\{`)],
  ["function", new RegExp(`^\\s*(?:export\\s+)?(?:const|let|var)\\s+(${JS_NAME})\\s*(?::[^=]+)?=\\s*(?:async\\s*)?(?:function\\b|(?:<[^>]*>\\s*)?\\([^)]*\\)\\s*(?::[^=]+)?=>|[A-Za-z_$][\\w$]*\\s*=>|\\(\\s*$)`)],
];
const JS_MODS = "(?:(?:public|private|protected|static|async|readonly|override|abstract|declare|get|set)\\s+)*";
const JS_METHOD = new RegExp(`^\\s*${JS_MODS}\\*?\\s*(${JS_NAME})\\s*(?:<[^>]*>)?\\s*\\(`);
const JS_ARROW_PROP = new RegExp(`^\\s*${JS_MODS}(${JS_NAME})\\s*(?::[^=]+)?=\\s*(?:async\\s*)?(?:\\([^)]*\\)|[A-Za-z_$][\\w$]*)\\s*(?::[^=]+)?=>`);
const JS_NOT_METHODS = new Set(["if", "for", "while", "switch", "catch", "return", "with", "function", "super", "new", "typeof", "await"]);

function outlineJs(src) {
  const lines = src.split("\n");
  const code = jsCodeView(src);
  if (!code) return null;
  // Brace and paren depth at the start of each line. Parens are counted per
  // brace level: closing a } drops any ( left open inside it (JSX text like
  // "Don't" can hide a closing paren in what looks like a string).
  const depth = [], paren = [];
  const saved = [];
  let d = 0, p = 0;
  for (const l of code) {
    depth.push(d); paren.push(p);
    for (const c of l) {
      if (c === "{") { d++; saved.push(p); p = 0; }
      else if (c === "}") { d--; p = saved.pop() ?? 0; }
      else if (c === "(" || c === "[") p++;
      else if (c === ")" || c === "]") p = Math.max(0, p - 1);
      if (d < 0) return null;
    }
  }
  if (d !== 0) return null;

  // Where the declaration on line i ends: when its braces close, or, with no
  // braces, at its `;` or — for what may have no body (types, arrow
  // expressions, methods) — the end of a line the next line doesn't carry on
  const endOf = (i, needsBody) => {
    const base = depth[i];
    let dd = base, pp = 0, opened = false;
    for (let k = i; k < code.length; k++) {
      for (const c of code[k]) {
        if (c === "(" || c === "[") pp++;
        else if (c === ")" || c === "]") pp--;
        else if (c === "{") { dd++; if (pp <= 0) opened = true; }
        else if (c === "}") { dd--; if (opened && dd === base) return k; }
        else if (c === ";" && !opened && dd === base && pp <= 0) return k;
      }
      const t = code[k].trim();
      if (needsBody || opened || dd !== base || pp > 0 || !t) continue;
      const next = code.slice(k + 1).find(x => x.trim());
      const carriesOn = /(?:[=|&,(<:?+\-*/.]|=>)$/.test(t) || (next !== undefined && /^\s*[|&.?:=+\-*/,{]/.test(next));
      if (!carriesOn) return k;
    }
    return code.length - 1;
  };

  const entries = [];
  const containers = []; // { name, kind, body, end }
  for (let i = 0; i < code.length; i++) {
    while (containers.length && containers[containers.length - 1].end < i) containers.pop();
    const top = containers[containers.length - 1];
    if (paren[i] > 0 || !code[i].trim()) continue;
    let kind = null, name = null, parent = null;
    if (top && top.kind === "class" && depth[i] === top.body) {
      const m = code[i].match(JS_ARROW_PROP) || code[i].match(JS_METHOD);
      if (m && !JS_NOT_METHODS.has(m[1])) { name = m[1]; kind = name === "constructor" ? "constructor" : "method"; parent = top.name; }
    } else if (depth[i] === (top ? top.body : 0) && (!top || top.kind === "module")) {
      for (const [k, re] of JS_TOP) {
        const m = code[i].match(re);
        if (!m) continue;
        if (k === "function" && /\(\s*$/.test(code[i]) && !/=>/.test(code.slice(i, i + 12).join(" ").split(/[{;]/)[0])) break;
        kind = k; name = m[1]; parent = top ? top.name : null; break;
      }
    }
    if (!kind) continue;
    const end = endOf(i, ["class", "interface", "enum", "module"].includes(kind) || (kind === "function" && /\bfunction\b/.test(code[i])));
    if (end < i) return null;
    if (kind === "class" || kind === "module") {
      containers.push({ name, kind, body: depth[i] + 1, end });
    }
    // Decorators directly above
    let start = i;
    for (let j = i - 1; j >= 0; j--) {
      if (/^\s*@/.test(code[j]) && paren[j] === 0) start = j;
      else if (paren[j] > 0 && code[j].trim()) continue;
      else break;
    }
    entries.push({ name, kind, parent, start: start + 1, end: end + 1, line: i + 1, sig: outlineSig(lines[i]), doc: jsDocAbove(lines, start) });
  }
  return { lang: "js", entries, headEnd: jsHeadEnd(lines, code, depth) };
}

// The first line of a /** … */ block or // block directly above line index `start`
function jsDocAbove(lines, start) {
  const j = start - 1;
  if (j < 0) return null;
  if (/\*\/\s*$/.test(lines[j])) {
    let a = j;
    while (a > 0 && !/\/\*/.test(lines[a])) a--;
    return outlineFirstLine(lines.slice(a, j + 1).join("\n").replace(/\/\*\*?|\*\//g, "").replace(/^\s*\*\s?/gm, ""));
  }
  if (/^\s*\/\//.test(lines[j])) {
    let a = j; // the first line of the // block
    while (a > 0 && /^\s*\/\//.test(lines[a - 1])) a--;
    return outlineFirstLine(lines.slice(a, j + 1).map(l => l.replace(/^\s*\/\/+\s?/, "")).join("\n"));
  }
  return null;
}

// Shebang, header comments, directives ('use strict') and the leading imports/requires
function jsHeadEnd(lines, code, depth) {
  let last = 0, seen = false;
  const statementEnd = (i) => { let k = i; while (k + 1 < code.length && depth[k + 1] > 0) k++; return k + 1; };
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].trim();
    if (!t) continue;
    if (i === 0 && t.startsWith("#!")) { last = 1; continue; }
    const c = code[i].trim();
    if (!c || c === ";") { seen = seen || !/^['"]use /.test(t); last = i + 1; continue; } // comments, directives
    if (/^import\b(?!\s*\()/.test(c) || /^(?:const|let|var)\s+[^=]+=\s*require\s*\(/.test(c) || /^export\s*(\*|\{)[^;]*\bfrom\b/.test(c)) {
      seen = true; last = statementEnd(i); i = last - 1; continue;
    }
    break;
  }
  return seen ? last : 0;
}

// ── The outline as text ──────────────────────────────────────────────────────
//   L 40-412   class Session — A Requests session
//     L 498-591  method request(self, method, url, …) — Constructs a Request
// Over maxChars: only top-level entries, each container's members as one
// "methods:" line; still over, lines are cut from the end. trimmed says so.
const OUTLINE_CALLABLE = new Set(["function", "method", "constructor"]);

function outlineParams(entry) {
  const sig = entry.sig || "";
  const at = sig.indexOf("(", Math.max(0, sig.indexOf(entry.name.replace(/^#/, "")) ));
  if (at < 0) return "()";
  let depth = 0, end = -1;
  for (let i = at; i < sig.length; i++) {
    if ("([{<".includes(sig[i])) depth++;
    else if (")]}>".includes(sig[i]) && !(sig[i] === ">" && sig[i - 1] === "=")) { depth--; if (depth === 0) { end = i; break; } }
  }
  const inner = sig.slice(at + 1, end < 0 ? sig.length : end).trim();
  const parts = inner ? inner.split(",").map(p => p.trim()).filter(Boolean) : [];
  const kept = [];
  for (const p of parts) { if ([...kept, p].join(", ").length > 24) break; kept.push(p); }
  const more = end < 0 || kept.length < parts.length;
  return `(${[...kept, ...(more ? ["…"] : [])].join(", ")})`;
}

function formatOutline(entries, maxChars) {
  const byName = new Map(entries.map(e => [e.name, e]));
  const level = (e) => { let n = 0, p = e.parent; while (p && n < 4) { n++; p = byName.get(p)?.parent; } return n; };
  const lineOf = (e) => `${"  ".repeat(level(e))}${`L ${e.start}-${e.end}`.padEnd(11)}${e.kind} ${e.name}${OUTLINE_CALLABLE.has(e.kind) ? outlineParams(e) : ""}${e.doc ? ` — ${e.doc}` : ""}`;
  const full = entries.map(lineOf).join("\n");
  if (full.length <= maxChars) return { text: full, trimmed: false };
  const lines = [];
  for (const e of entries.filter(e => !e.parent)) {
    lines.push(lineOf(e));
    const members = entries.filter(m => m.parent === e.name).map(m => m.name);
    if (members.length) lines.push(`  methods: ${members.join(", ")}`);
  }
  while (lines.length && lines.join("\n").length > maxChars) lines.pop();
  return { text: lines.join("\n"), trimmed: true };
}
