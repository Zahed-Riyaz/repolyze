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
