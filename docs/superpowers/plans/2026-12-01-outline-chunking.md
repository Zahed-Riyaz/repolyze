# Outline Chunking Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Cut large Python/JS/TS files along their code structure: the model gets an outline of the file plus whole functions our code chooses, instead of 40-line windows.

**Architecture:** A new classic script `extension/shared/outline.js` parses a file into entries (regex + indentation for Python, a brace scanner for JS/TS). `extractSnippets` in `shared/retrieval.js` uses it to rank and send whole entries and returns `{ ranges, outline, outlineTrimmed }`; its two callers add the outline as its own part. Files it can't parse keep today's line windows, unchanged.

**Tech Stack:** Plain JS (classic scripts, one global scope), `node --test`.

**Spec:** `docs/superpowers/specs/2026-11-30-outline-chunking-design.md`

## Global Constraints

- Classic scripts in one global scope, no build step, no new dependencies. `outline.js` touches no DOM.
- Script order: `outline.js` before `retrieval.js` in `sidepanel.html`, `map.html`, `background.js` (`importScripts`), `test/helpers/panel.js` `SCRIPTS`; `guide.test.js` order test and `package.json` `check` updated.
- v1 parses only Python (`.py`) and JS/TS (`.js .jsx .mjs .cjs .ts .tsx .mts .cts`). Every other path → `outline()` returns `null` → today's ranges exactly.
- Kinds: `class, interface, enum, type, function, method, constructor, module`.
- Entry shape: `{ name, kind, parent, start, end, line, sig, doc }` — `start` includes decorators; `line` is the definition line (Ruling: added so `codeFunctions` and gold symbols keep the `def` line); `sig` ≤ 160 chars; `doc` first line or `null`.
- Nested functions (def in def, closures) are not entries.
- Unbalanced braces, an unterminated triple-quoted string, or any `end < start` → `null`.
- `extractSnippets(text, terms, maxChars, strong = [], path = "") → { ranges, outline, outlineTrimmed }`. Small files (`text.length <= maxChars`), unknown languages, parse failures and outlines with no entries → `outline: null`, `outlineTrimmed: false`, `ranges` exactly today's.
- Outline cap 40% of the share; score weights strong 1000, name 6, doc 3, body 1 per term (≤ 4 terms); centrality capped at 3, only when no entry has a term in its name or doc. Head = lines 1..headEnd capped at 40; headEnd 0 → first 25 lines.
- `share` and `CONTEXT_BUDGET` unchanged. The outline counts against the share.

## Review Focus

1. A JSX `.tsx` file with an apostrophe in text (`<p>Don't</p>`) — quoted strings end at end of line, so a stray quote can't swallow the rest of the file; the outline survives or falls back to `null`, never wrong ranges. (Task 2 test.)
2. A Python docstring whose continuation lines are indented less than the `def` — must not end the function early. (Task 1 test.)
3. A huge single function the question names (bigger than the share) — sends its signature plus inner windows, never nothing. (Task 4 test.)
4. Total characters (outline + ranges) never exceed `maxChars`. (Task 4 test, asserted on every new extractSnippets test.)
5. A JS file with only top-level statements (no entries) — behaves exactly as today. (Task 4 test.)

---

### Task 1: `outline()` for Python, wired into every loader

**Files:**
- Create: `extension/shared/outline.js`, `test/outline.test.js`
- Modify: `extension/panel/sidepanel.html`, `extension/map/map.html`, `extension/background.js:10`, `test/helpers/panel.js:16`, `test/guide.test.js:157`, `package.json` (`check`)

**Interfaces:**
- Produces: `outline(text: string, path: string) → { lang: "python"|"js", entries: Entry[], headEnd: number } | null` (global), entries sorted by `start`.

- [ ] **Step 1: Write failing tests** in `test/outline.test.js` (load via `loadPanel().fn.outline`):
  - `"python: kinds, parents and ranges"` — fixture with a module docstring, `import os`, `from x import (\n a,\n b)`, `class Color(Enum)`, `class Store(Protocol)`, `@dataclass\nclass Session:` holding `def __init__(self)`, a decorated `@property def size(self)`, an `async def fetch(...)` with a nested `def helper()`, and a top-level `def main()`. Assert kinds `enum, interface, class, constructor, method, method, function` for `Color, Store, Session, __init__, size, fetch… main` as written, `parent: "Session"` for its methods, `start` = decorator line for `size` and `Session`, `line` = the `def`/`class` line, no entry named `helper`, `headEnd` = the last import line.
  - `"python: docstring with odd indentation doesn't end the function"` — a `def` whose `"""` docstring has a continuation line at column 0; `end` is the function's last body line.
  - `"python: multi-line signature"` — `def f(\n    a,\n    b,\n):\n    return a` → one entry, `end` on `return`, `sig` = `"def f("`.
  - `"python: doc is the docstring's first line"`, `"python: no docstring or imports → headEnd 0"`, `"unterminated triple quote → null"`, `"unknown language → null"` (`x.go`, `x.rb`).
  - Loader test in `guide.test.js`: order becomes `["shared/github.js", "shared/outline.js", "shared/retrieval.js", …]`.
- [ ] **Step 2: Run** `node --test test/outline.test.js test/guide.test.js` — Expected: FAIL (`outline is not a function` / order mismatch).
- [ ] **Step 3: Implement** Python in `outline.js`. Approach: one pass that blanks triple-quoted string contents and `#` comments into a per-line "code" view (unterminated triple quote → return `null`); definitions match `^(\s*)(async\s+)?(def|class)\s+(\w+)` on that view; an indentation stack gives parents (a def whose nearest enclosing definition is a def is nested → skipped); the end is the last non-blank code line before a non-blank code line at indentation ≤ the definition's (continuation lines of a multi-line signature are inside the open parens and skipped by paren depth). Kind from base classes per the spec table. headEnd: skip shebang/encoding/comments/blank/module docstring/`import`/`from … import` (parenthesised continuation included); headEnd = last such line if a docstring, header comment or import was seen, else 0. Add the script to all four loaders, `check`, and the guide test.
- [ ] **Step 4: Run** `node --test test/outline.test.js test/guide.test.js` then `npm test` — Expected: PASS, suite green.
- [ ] **Step 5: Commit** `outline.js: Python outline, loaded before retrieval.js`.

### Task 2: `outline()` for JS/TS

**Files:** Modify `extension/shared/outline.js`; Test `test/outline.test.js`

**Interfaces:** Same `outline()`; `lang: "js"` for the JS/TS extensions.

- [ ] **Step 1: Write failing tests:**
  - `"js: kinds and parents"` — `export default class A extends B {` with `constructor()`, `static async load()`, `get size()`, `#priv()`, `handle = (e) => {…}`; `function top() {}`; `export const go = async (x) => {…}`; `const old = function () {…}`; `interface I {…}`, `enum E {…}`, `type T = { a: string };`, `type U = A | B;`, `namespace N { function inner() {} }`. Assert kinds (`class, constructor, method×4, function×3, interface, enum, type, type, module, function`), `parent: "A"` on methods, `parent: "N"` on `inner`, closures inside `top` not listed.
  - `"js: braces inside strings, templates, comments and regex don't count"` — a function body containing `"}"`, `'{'`, `` `${ {a:1}.a } }` ``, `// }`, `/* { */`, `/\}+/g` after `=` and `return /[{]/.test(x)`; `end` is its real closing line.
  - `"js: a division isn't a regex"` — `const r = a / b; function f() { return x / 2 / y; }` → `f` ends on its own line.
  - `"tsx: JSX with an apostrophe in text"` — `export function Card() {\n  return (<p>Don't {name}</p>);\n}\nfunction Next() {\n}` → two entries with correct ends.
  - `"js: decorators and the doc comment above"` — `/** Opens it. */\n@Injectable()\nclass S {}` → `start` at `@Injectable` line, `doc: "Opens it."`.
  - `"js: headEnd covers header comment, 'use strict' and imports/requires"` and `"→ 0 with neither"`.
  - `"js: unbalanced braces → null"`.
- [ ] **Step 2: Run** `node --test test/outline.test.js` — Expected: FAIL.
- [ ] **Step 3: Implement** a scanner that walks the text once, tracking brace depth and producing for each line its depth at line start and a code view with strings/comments/regex blanked. Rules: `'`/`"` strings end at their quote or end of line; template literals span lines and push a brace frame for `${`; `/` starts a regex after `( , = : [ ! & | ? { } ;`, at line start, or after the keywords `return typeof case do else in of yield await`, else division. Declarations are matched on the code view at a depth equal to the module depth (0, or a namespace's inner depth) or a class body's inner depth (methods). End = the line where depth returns to the declaration's depth after its first `{`; a `type X = …` with no `{` before `;` ends at the `;` line. Any depth < 0 or ≠ 0 at EOF → `null`. Doc: a `/** */` block or `//` line directly above `start` (reuse `featureFirstLine` rules: skip `@tag` lines, ≤ 120 chars; define a local copy in outline.js since feature.js loads later).
- [ ] **Step 4: Run** `node --test test/outline.test.js` then `npm test` — Expected: PASS.
- [ ] **Step 5: Commit** `outline.js: JS/TS outline with a brace scanner`.

### Task 3: Outline text and the 40% cap

**Files:** Modify `extension/shared/outline.js`; Test `test/outline.test.js`

**Interfaces:**
- Produces: `formatOutline(entries: Entry[], maxChars: number) → { text: string, trimmed: boolean }`.

- [ ] **Step 1: Write failing tests:**
  - `"formatOutline lists entries with methods under their parent"` — expects exactly:
    ```
    L 40-412   class Session — A Requests session
      L 52-60    constructor __init__(self)
      L 498-591  method request(self, method, url, …) — Constructs a Request
    L 700-720  function session() — Returns a Session
    ```
    (`L a-b` padded to 11 chars; label `kind name(params)`; params cut to 24 chars with `, …`; `— doc` when present.)
  - `"formatOutline trims to top-level entries plus method names when over maxChars"` → `trimmed: true`, the class line followed by `  methods: __init__, request`; still over → lines dropped from the end until it fits, `trimmed: true`.
- [ ] **Step 2: Run** — Expected: FAIL. **Step 3: Implement.** **Step 4: Run** — PASS, `npm test` green.
- [ ] **Step 5: Commit** `outline.js: outline text with the 40% cap`.

### Task 4: `extractSnippets` sends the outline and whole functions

**Files:**
- Modify: `extension/shared/retrieval.js:482-542` (extractSnippets), `:911-917` (buildChatContext caller + return value), `extension/map/territory.js:1010`
- Test: `test/retrieval.test.js`, `test/retrieval-focus.test.js:171`

**Interfaces:**
- Consumes: `outline()`, `formatOutline()`.
- Produces: `extractSnippets(text, terms, maxChars, strong = [], path = "") → { ranges: {start,end}[], outline: string|null, outlineTrimmed: boolean }`; `buildChatContext` result gains `outlines: [{ path, trimmed }]`.

- [ ] **Step 1: Write failing tests** (each also asserts outline length + Σ range chars (line length + 6 per line) ≤ maxChars):
  - existing call sites read `.ranges`; small file → `{ ranges: [{1,3}], outline: null, outlineTrimmed: false }`.
  - `"an unknown language gives today's ranges and no outline"` — the 400-line filler fixture with path `x.go` deep-equals the old algorithm's result (keep it as `lineWindowSnippets`, exported for this test).
  - `"a JS file with no entries behaves as today"`.
  - `"the outline comes first and counts against the share"` — buildChatContext over a large `.js` file: the `(outline)` part precedes that file's line parts; `outlines` lists it.
  - `"a named function is sent whole"` — 600-line JS with `function refreshToken` spanning lines 300–360, `strong: ["refreshtoken"]` → one range covers 300–360.
  - `"a class sends its header, constructor and method signatures, not its body"`.
  - `"an oversized named function sends its signature plus inner windows"`.
  - `"a vague question ranks the most-called functions first"` — three functions, two call `hub(` → `hub` is sent, an uncalled one isn't when the budget fits one.
  - `"the head keeps the header comment and imports; with neither, the first 25 lines"`.
  - `"the map focus adds the outline part"` (territory caller): its context has `=== path (outline) ===` before that file's snippets.
- [ ] **Step 2: Run** `node --test test/retrieval.test.js test/retrieval-focus.test.js test/territory.test.js` — Expected: FAIL.
- [ ] **Step 3: Implement** per spec "Choosing what to send": rename today's body `lineWindowSnippets(text, terms, maxChars, strong)` (returns merged ranges); `extractSnippets` returns it unchanged when there's no usable outline. Otherwise: outline text via `formatOutline(entries, floor(0.4 * maxChars))`; head range; score callable entries (function/method/constructor) and class/interface entries; centrality per spec; sort by score desc, then start; take score > 0 entries whole while they fit; a class hit sends header (start..first member start − 1), constructor, each method's `line`; an oversized entry with score ≥ 6 sends `line` plus `lineWindowSnippets`-style windows confined to its range within what's left; leftover budget → windows from lines outside every entry; merge as today. Callers: buildChatContext pushes `{ label: \`${path} (outline)\`, text: outline, priority: 0 }` before the file's ranges and records `outlines`; territory pushes `=== ${path} (outline) ===\n${outline}` and charges `left`.
- [ ] **Step 4: Run** the three files, then `npm test` — Expected: PASS, green.
- [ ] **Step 5: Commit** `retrieval: outline plus whole functions for large Python/JS/TS files`.

### Task 5: `codeFunctions` reads from `outline()`

**Files:** Modify `extension/map/feature.js:38-77`; Test `test/feature.test.js`

- [ ] **Step 1: Write failing test** `"codeFunctions uses the outline's real ends"` — a JS file where a function is followed by top-level code before the next function: its `body` stops at its closing brace (today it runs to the next function).
- [ ] **Step 2: Run** `node --test test/feature.test.js` — Expected: FAIL.
- [ ] **Step 3: Implement**: `outline(text, path)` non-null → map entries except `type/enum/interface/module` to `{ name, line, doc, body: lines (line+1..end) }`; `null` → today's code (kept as the fallback).
- [ ] **Step 4: Run** `node --test test/feature.test.js` then `npm test` — PASS.
- [ ] **Step 5: Commit** `feature.js: codeFunctions reads the outline`.

### Task 6: Measure, and record

**Files:** Modify `eval/run.js`, `eval/answers/run.js`, `eval/answers/report.js` (summarise sums `outlinesSent`, `outlinesTrimmed`), `test/eval-report.test.js`, `CLAUDE.md`, the spec (status → built, results).

- [ ] **Step 1: Failing test** `"summarise counts outlines sent and trimmed"` in `eval-report.test.js`; run → FAIL; implement (`r.outlines` per result from `buildChatContext`); PASS.
- [ ] **Step 2: Retrieval eval `whole` column**: for each def, the outline entry with that name in its file; whole = every line `start..end` inside some source range for that file. Print `whole a/b` per issue and overall.
- [ ] **Step 3: Run** `npm run eval`. Expected: overall ≥ 11/15, no issue that passed before fails; note `startGuide` (issue 9).
- [ ] **Step 4: Run** the answer eval tune set against `base`: `npm run eval:answers -- --set tune --compare base`. Ruling: temperature 0 against `base` instead of `--seeds 42,7,99` — base was saved at temperature 0 and `--compare` refuses a different temperature; the noise floor at 0 was measured as 0. Expected: truncated count not up; symbol recall up on explain-file; read the got-worse list.
- [ ] **Step 5:** Update CLAUDE.md (RAG "Chunk" row, script order, test counts) and the spec (status built, results). Commit `outline chunking: measured against base`.
