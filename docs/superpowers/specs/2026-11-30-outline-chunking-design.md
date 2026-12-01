# Outline chunking — design

_2026-11-30 · status: built 2026-12-01 (plan `docs/superpowers/plans/2026-12-01-outline-chunking.md`) · answer-eval measurement pending_

## Why

Large files are cut by line count. `extractSnippets` (`shared/retrieval.js:487`) works in four steps:

1. It keeps the first 25 lines.
2. It scores overlapping 40-line windows, starting every 20 lines, by how many of the question's words they contain.
3. It gives a function the question names a 30-line window.
4. It fills the file's share of the budget with the best windows.

Windows start and stop in the middle of functions. A question with no specific words ("@retrieval.js how does it work?") gets close to random windows, and the model then describes those excerpts and guesses where everything else lives. For example, it placed `buildImportGraph` in `retrieval.js` when it's in `territory.js`.

Instead, cut large files along their code structure. The model gets an outline of the whole file plus whole functions, chosen by our code. Every character sent is then a complete unit, and the model can name a function it saw in the outline without inventing where it lives.

## Goals

- A per-file **outline**: every class, interface, enum, type, function, method, constructor and module, with its kind, parent, line range, signature and the first line of its doc comment.
- **Whole functions** as the unit we send, chosen by our ranking.
- The same `kind` vocabulary for every language. **v1 parses only Python, JS and TS**, the languages the answer eval's five repos cover. Go, Rust, Java, Kotlin, C# and Ruby are added one at a time, each once a test repo in that language is in the answer eval, so no language ships without evidence. Until then they keep today's line windows.
- No new dependencies and no build step. Anything we can't parse behaves exactly as today.

**Non-goals:** a real parser (tree-sitter or Babel); outlining small files that are already sent whole; changing which files are read; changing the README and doc sections.

**Anti-goals:** a second AI call to choose functions (decided: our code chooses, since letting a small model pick adds errors); any file getting worse context than it does today; shipping it before the answer eval can measure it.

## Approaches considered

1. **Extend the regex extractor** *(chosen)*. `codeFunctions` (`map/feature.js:40`) already finds Python and JS/TS definitions with their bodies and doc comments. It gets proper end detection, kinds, parents and more languages, and moves to `shared/`. No dependency, small, and the map's *How does X work?* improves with it.
2. **Tree-sitter (WebAssembly).** Exact, but 200 KB to 1 MB per grammar, a manifest change to allow WebAssembly, grammars to maintain, and a package of several MB for Chrome Web Store review. It remains the upgrade path: it would produce the same `outline()` shape.
3. **Babel for JS/TS, regex elsewhere.** About 2 MB for one language family, and two code paths. Rejected.

## The outline

`outline(text, path) → { lang, entries, headEnd } | null`, in the new file `extension/shared/outline.js`. It's loaded before `retrieval.js` in `sidepanel.html`, `map.html`, `background.js` and `test/helpers/panel.js`.

The return value is `null` for a language it doesn't know, or when parsing fails. Each entry has this shape:

```js
{ name: "request", kind: "method", parent: "Session",
  start: 498,        // first line, including decorators/annotations
  end: 591,          // last line of the body
  sig: "def request(self, method, url, params=None, …)",  // the definition line, trimmed, ≤ 160 chars
  doc: "Constructs a Request, prepares it and sends it" }    // first line of the doc comment or docstring, or null
```

`headEnd` is the last line of the file's **head**: its leading header comment or module docstring (often the best "what is this file" text), its shebang, and its leading import/require block, together. If the file has neither a header comment nor imports (configs, scripts), `headEnd` is 0 and the head falls back to today's first 25 lines.

### Kinds

v1 implements the Python and JS/TS columns. The other columns are the agreed mapping for when each language is added.

| Kind | Python | JS/TS | Go | Rust | Java / Kotlin / C# | Ruby |
|---|---|---|---|---|---|---|
| class | `class` | `class` | `type X struct` | `struct` | `class`, `record`, `data class`, `object` | `class` |
| interface | `class X(Protocol)` | `interface` | `type X interface` | `trait` | `interface` | — |
| enum | `class X(Enum)` (and `IntEnum`, `StrEnum`, `Flag`) | `enum` | — | `enum` | `enum` | — |
| type | — | `type X =` | `type X Y` | `type` | — | — |
| function | top-level `def` | `function`, `const x = (…) =>` / `function` | `func f(` | `fn` outside `impl` | Kotlin top-level `fun` | top-level `def` |
| method | `def` in a class | method in a class body | `func (r *T) f(` | `fn` in `impl T` / `impl X for T` | method in a class | `def` in a class/module |
| constructor | `__init__` | `constructor` | — | — | Java/C# method named like the class; Kotlin `init`/`constructor` | `initialize` |
| module | — | `namespace` | — | `mod` | — | `module` |

- **Parents:** by nesting for Python, JS/TS, Java/Kotlin/C# and Ruby; by receiver type for Go; by `impl` target for Rust. A Go method or Rust `impl` far from its type is still listed under that type.
- **Kind from a base class:** a Python enum or protocol is recognised only by its base class name. An aliased import (`Enum as E`) falls back to `class`.
- **Nested functions** (a `def` inside a `def`, or a closure) aren't listed. They're part of their parent's body.

### Finding the end

- **Indentation languages (Python):** the end is the last non-blank line before indentation returns to the definition's level. This is what `codeFunctions` does now.
- **Brace languages (JS/TS, Go, Rust, Java, Kotlin, C#):** count `{`/`}` from the definition line to the line where the count returns to zero. A small scanner skips:
  - string literals (`'`, `"`);
  - template literals, including `${…}` nesting;
  - line and block comments;
  - Rust raw strings and Go backtick strings.
- **JS regex literals:** the scanner treats `/` as starting a regex after `(`, `,`, `=`, `:`, `[`, `!`, `&`, `|`, `?`, `{`, `}`, `;` or a keyword such as `return`, and as division otherwise.
- **Ruby:** match `def`, `class`, `module`, `do`, `if`/`unless`/`while` (as a statement) and `begin` against `end`.
- **Fallback:** if a file's braces don't balance, or any entry's end comes before its start, `outline` returns `null` and that file is chunked as today.

## Choosing what to send

**This is not a drop-in change: both callers change.** `extractSnippets` gains a `path` argument (it needs the language) and returns an object instead of a bare array:

```js
extractSnippets(text, terms, maxChars, strong = [], path = "") → { ranges: [{start, end}], outline: string | null }
```

`outline` is `null` for small files sent whole, unknown languages and files that fail to parse. In those cases `ranges` is exactly what today's function returns. The two callers, `buildChatContext` (`retrieval.js:914`) and the map's focus (`territory.js:1010`), destructure the result, add `outline` as its own part ahead of the ranges when it's present, and iterate `ranges` as before. The 8 existing test call sites move to `.ranges`. (A property on the array was considered and rejected: it's lost on `.map`, `.filter` and spread.)

For a large file with an outline:

1. **The outline goes first** as its own part, labelled `path (outline)`. Methods are indented under their parent:
   ```
   L 40-412   class Session — A Requests session
     L 52-60    constructor __init__(self)
     L 498-591  method request(self, method, url, …) — Constructs a Request, prepares it and sends it
   L 700-720  function session() — Returns a Session
   ```
   It's returned as `outline` and counts against the file's share. If the outline alone exceeds 40% of the share, only top-level entries and classes' method names are kept. This will trigger often on small shares, so every trim is counted: `extractSnippets` sets `outlineTrimmed: true` on its result, and the answer eval reports how many files per run had their outline trimmed.
2. **The head:** lines 1 to `headEnd` (header comment or docstring, plus imports), capped at 40 lines. When `headEnd` is 0, the first 25 lines, as today.
3. **Entries ranked, whole bodies sent best first:**
   - **Score** per function, method or constructor:
     - a `strong` name (one the question or issue names) defined here: 1,000;
     - each of the question's words in the name: 6;
     - each in the doc line: 3;
     - each in the body, up to 4 counted: 1;
     - plus a centrality bonus (below).

     These weights are starting points, to be tuned against the answer eval.
   - **Centrality** applies only when no entry has a word in its name or doc (a vague question). It counts how many other entries in this file call the entry by name, adds the entry's own calls to other entries, and adds that sum, capped at 3. A call is the entry's name as a whole word followed by `(` (or `.name(` for methods) inside another entry's range. "How does it work?" then gets the hubs.
   - **A class or interface entry** isn't sent whole. When a strong name or the question's words point at it, it sends its header (definition line through the first member), its constructor and the signature line of each method. Its methods are ranked on their own.
   - **An entry bigger than what's left of the share** sends its signature plus the best 40-line windows inside its own range, using today's window scoring confined to that range.
   - **When entries run out with budget left,** the rest is filled with today's windows from code outside any entry (top-level statements).
4. The ranges are merged as today, so `formatSnippet`, citation checks and source chips are unchanged.

## Measuring it

It's built after the answer eval has a baseline, and both evals run before and after:

- **The retrieval eval (`npm run eval`)** gets one extra column. For each `expect.defs`, it reports whether the **whole** definition (its outline range) was sent, not just its first line. Today's score is 11/15 (re-run 2026-11-30; CLAUDE.md's stale 12/15 corrected). The outline must not lose any issue that passes now, and should turn `startGuide` (issue 9) from missing to sent.
- **The answer eval:**
  - how many files had their outline trimmed by the 40% cap (reported per run);
  - symbol recall, file recall and wrong-file claims, compared against the baseline with `--seeds 42,7,99`;
  - the **truncated** count, which must not rise, since the outline adds characters;
  - `explain-file` is the type expected to move most.

## Tests

`test/outline.test.js`, with small fixture snippets in Python, JS and TS (each later language brings its own fixtures):

- kinds and parents;
- decorators and annotations included in `start`;
- `}` inside strings, template literals (with `${}`), comments and regex literals;
- multi-line signatures;
- JSX in a `.tsx` file;
- Python docstrings with odd indentation;
- unbalanced input returning `null`.

In `retrieval.test.js`:

- the outline part comes first and counts against the share;
- a named function is sent whole;
- a class sends its header and signatures, not its whole body;
- an oversized function sends its signature plus inner windows;
- a vague question ranks the most-called functions first;
- an unknown language (including Go, Rust, Java, Kotlin, C# and Ruby in v1) gives exactly today's ranges and `outline: null`;
- the head keeps a header comment or docstring plus imports, and a file with neither gets the first 25 lines.

`feature.test.js` stays green with `codeFunctions` reading from `outline()`.

## Constraints

- Classic scripts in one global scope, no build step, no new dependencies. `outline.js` touches no DOM, so it's safe in the worker.
- Script order: `outline.js` before `retrieval.js` everywhere. The `guide.test.js` `importScripts` order test and `package.json` `check` are updated.
- CLAUDE.md's RAG table "Chunk" row and the retrieval test count are updated in the same change.
- The per-file `share` and `CONTEXT_BUDGET` are unchanged. The outline lives within the share.

## Left to the builder

- The exact regexes per language.
- How `codeFunctions` maps onto `outline()`. It keeps returning `{name, line, doc, body}` for `featureTrace`.
- The 40% outline cap and the score weights, as starting points.

## Results so far (2026-12-01)

- **Parsing, on the answer eval's five repos:** 4,183 of 4,197 Python/JS/TS files outline (the rest, JSX-heavy TSX and a few test files, fall back to line windows), and all 41 tune-set gold function ranges match the outline exactly.
- **Retrieval eval:** 12/15, up from 11/15. Issue 9 (`startGuide`) now passes, and none that passed before fails. Definition lines sent: 10/10. Functions sent whole: 7/10.
- **Two fixes the retrieval eval forced:** a word and its stem ("issue", "issu") count once in a name or doc line; and a `//` block's first line is its doc (the line above the function was used before). Without them, `scoreHealth` lost its place in `insights.js` to functions with stem-inflated scores.
- **Answer eval:** not yet run against `base`. Two attempts hung inside Ollama while the machine's swap was full: a plain 40k-character prompt to a fresh server didn't finish in 5 minutes, against about 1 minute in the base run.
