# Answer Eval Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An offline eval that runs 35 hand-keyed questions over five pinned repos through Repolyze's real Ask pipeline on a local Ollama model, and scores retrieval and answers separately against a saved baseline.

**Architecture:**
- The answer eval reuses the retrieval eval's approach: `loadPanel` evaluates the real extension scripts in Node, and `fetch` is routed to a repo served from disk.
- The serve-from-disk code moves into `eval/serve.js`, shared by both evals.
- `eval/answers/` holds:
  - the repo pins and fetcher;
  - an Ollama harness, which starts its own server on port 11435, wraps `fetch` and reads the server log;
  - pure scoring and reporting modules, unit-tested in `test/`;
  - the runner, the probe and the 35 question keys.

**Tech Stack:** Node 22 (`node:test`, `child_process`, global `fetch`, web streams), Ollama 0.17.4 (`/api/chat`, `/api/ps`, `/api/tags`, `/api/version`), git. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-11-30-answer-eval-design.md` (approved: all 35 questions before the first baseline)

## Global Constraints

- Node 22, **no new dependencies**, offline after `npm run eval:repos`.
- Other repos' code is never committed. `eval/repos/` and `eval/answers/results/` are git-ignored.
- **Pins:**
  - `repolyze` @ `9ed3f5359a938346a5683ef89667ca9aabf9151d` (via `git archive` from this repo);
  - `psf/requests` @ `3c7baaa05ab4aa49cc819ce3a819d260de19c157`;
  - `fastapi/fastapi` @ `05e6df7e906c3decba377c37548019973f40bf15`;
  - `Cloud-CV/EvalAI` @ `30128ca50ab24a0c65e556d78199309e8ecc3eae`;
  - `google-gemini/gemini-cli` @ `60f8082b14ffa7f10b608270232f3f57b5abbec8`.
- **The eval's Ollama server:** `OLLAMA_HOST=127.0.0.1:11435`, `OLLAMA_NUM_PARALLEL=1`, `OLLAMA_MAX_LOADED_MODELS=1`, `OLLAMA_KEEP_ALIVE=10m`, `OLLAMA_CONTEXT_LENGTH` unset. Its log goes to `eval/answers/results/ollama-<timestamp>.log`.
- **Model:** `EVAL_MODEL`, default `llama3.1:8b`.
- **Temperature and seeds:**
  - default temperature 0;
  - `--seeds` and `--prod-temp` imply temperature 0.2;
  - the wrapper merges `temperature` and `seed` into `options` and **keeps `num_ctx`**.
- **Truncation:** a run is truncated when any signal trips:
  - the log contains "truncating input prompt";
  - `prompt_eval_count ≥ 0.95 × num_ctx`;
  - the estimate `promptChars / ratio ≥ num_ctx − 1536`, where `ratio` is the probe's measurement (3 until measured).
- **Truncated runs:** left out of answer comparisons, but **the truncated count per set is compared, and a rise is a regression**.
- **Reporting:** counts, never percentages.
- **Unanswerable questions:** left out of the pass summary.
- **Pass:** all gold files sent, 0 unknown names, 0 wrong-file claims, every must-mention, 0 must-not-claim hits, and topic leak < 0.05.
- **Questions:** 35 in all. Every repo has 1 each of `locate`, `cross-file`, `whole-repo`, `topic-switch` and `unanswerable`, plus 2 `explain-file`.
  - holdout: 10 (two per repo): explain-file 3, cross-file 2, topic-switch 2, locate 1, whole-repo 1, unanswerable 1;
  - tune: 25 (explain-file 7, locate 4, whole-repo 4, unanswerable 4, cross-file 3, topic-switch 3);
  - smoke: 6 tune questions, one per type.
- **Holdout answers are never printed.** The runner prints holdout scores only.
- **Every results file and baseline records the setup:** Ollama version, server env settings, model name and digest, measured ratio, temperature and seeds.
  - `--compare` refuses runs whose setup differs, unless `--force` is given.
  - Before a run, the runner checks `/api/ps` on port 11434. If any model is loaded there, it stops, unless `--allow-shared` is given.
- The retrieval eval's result must not change: `npm run eval` still reports `overall: 11/15`, with the same per-level lines.

## Review Focus

1. **Ollama not installed, not running on 11435, or `EVAL_MODEL` not pulled.** The run stops before question 1 with one line saying which, and exits with a non-zero status. It never scores empty answers as failures. (Task 5)
2. **A stream that ends without a `done: true` line** (server crash or out of memory). That run is recorded as `error`, left out of scores and listed apart. It's never scored as an empty answer. (Task 3)
3. **A key whose gold file or symbol range doesn't exist at the pin** (a typo, or a path that moved). `npm run eval:answers` refuses to start and lists every bad key. Recall is never silently 0. (Task 7)
4. **`--compare` against a baseline from a different setup** (model digest, Ollama version, temperature, env). It's refused with the differing fields named, unless `--force` is given. (Task 4)
5. **Holdout answers leaking to the terminal** through an error message or `--only`. Holdout answers are never printed. `--only <holdout id>` prints scores only. (Task 5)

---

### Task 1: Share the serve-from-disk code

**Files:**
- Create: `eval/serve.js`
- Modify: `eval/run.js` (replace `walk`, `TREE`, `localCodeSearch`, `fetchLocal` with `createRepoServer`)
- Test: `test/eval-serve.test.js`

**Interfaces:**
- Produces:
  ```
  createRepoServer({ root, repo: {owner, repo}, skip = [".git","node_modules"], passthrough = null })
    → { tree: [{path, type:"blob", size}], fetch(url, init) → Promise<Response>, codeSearch(q) → [{path}], read(path) → string|null }
  ```
  - `fetch` serves `raw.githubusercontent.com` and `api.github.com` (repo meta → `{default_branch:"main"}`, `/git/trees/HEAD`, `/search/code`) from disk.
  - Any other host goes to `passthrough(url, init)` if it was given. Otherwise it throws `Error("no model in this eval run")`.

- [ ] **Step 1: Write the failing test.** Use a temp dir built in the test with `a/b.js` (`function foo() {}`) and `.git/x`.
  ```js
  test("createRepoServer serves a disk repo as GitHub", async () => {
    const s = createRepoServer({ root: dir, repo: { owner: "o", repo: "r" } });
    assert.deepEqual(s.tree.map(e => e.path), ["a/b.js"]);            // .git skipped
    const raw = await s.fetch("https://raw.githubusercontent.com/o/r/main/a/b.js");
    assert.equal(await raw.text(), "function foo() {}");
    const tree = await (await s.fetch("https://api.github.com/repos/o/r/git/trees/HEAD")).json();
    assert.equal(tree.tree.length, 1);
    const hits = await (await s.fetch("https://api.github.com/search/code?q=foo+repo:o/r")).json();
    assert.deepEqual(hits.items, [{ path: "a/b.js" }]);
    assert.equal((await s.fetch("https://raw.githubusercontent.com/o/r/main/nope.js")).status, 404);
    await assert.rejects(s.fetch("http://localhost:11434/api/chat"), /no model in this eval run/);
  });
  ```
- [ ] **Step 2:** Run `node --test test/eval-serve.test.js`. Expected: FAIL (cannot find module `../eval/serve`).
- [ ] **Step 3:** Implement `eval/serve.js` by moving the code out of `eval/run.js` unchanged in behaviour. `run.js` calls it with `skip: [".git","node_modules","eval"]` and `passthrough: useAI ? realFetch : null`, and keeps `fullPath` and `definitionLine`.
- [ ] **Step 4:** Run `node --test test/eval-serve.test.js && npm run eval`. Expected: the test passes, and the eval prints `overall: 11/15` with level lines 3/3, 3/3, 2/3, 3/3, 0/3.
- [ ] **Step 5: Commit**
  ```bash
  git add eval/serve.js eval/run.js test/eval-serve.test.js
  git commit -m "Eval: move the serve-from-disk GitHub stand-in into eval/serve.js"
  ```

### Task 2: Pin and fetch the five repos

**Files:**
- Create: `eval/answers/repos.json`, `eval/answers/fetch-repos.js`
- Modify: `.gitignore` (add `eval/repos/`, `eval/answers/results/`), `package.json` (add `"eval:repos": "node eval/answers/fetch-repos.js"`)

**Interfaces:**
- Produces: `repos.json` = `[{ name, owner, repo, sha, lang: "js"|"python"|"ts", licence }]`, with names `repolyze`, `requests`, `fastapi`, `evalai`, `gemini-cli` and the shas from Global Constraints. The `lang` values are: repolyze `js`, requests `python`, fastapi `python`, evalai `python` (JS too, so its allowlist includes both), gemini-cli `ts`.
- Produces: the clones at `eval/repos/<name>/`, plus `eval/repos/<name>/.pin` containing the sha.

- [ ] **Step 1:** Write `repos.json`.
- [ ] **Step 2:** Implement `fetch-repos.js`. For each pin:
  - if `.pin` equals the sha, print `<name>: up to date` and skip;
  - for `repolyze`, run `git archive <sha> | tar -x -C eval/repos/repolyze` from this repo;
  - otherwise, run `git init`, `git fetch --depth 1 https://github.com/<owner>/<repo> <sha>`, then `git checkout FETCH_HEAD`;
  - then write `.pin`.

  A failure prints the repo name and the git error, and exits with status 1.
- [ ] **Step 3:** Run `npm run eval:repos` twice. Expected: the first run fetches all 5, and the second prints `up to date` ×5. Also check that `git -C eval/repos/requests rev-parse HEAD` prints `3c7baaa05ab4aa49cc819ce3a819d260de19c157`, and that `git status --short` shows no `eval/repos` entries.
- [ ] **Step 4: Commit**
  ```bash
  git add eval/answers/repos.json eval/answers/fetch-repos.js .gitignore package.json
  git commit -m "Answer eval: pin five test repos and fetch them with npm run eval:repos"
  ```

### Task 3: Ollama harness

**Files:**
- Create: `eval/answers/ollama.js`
- Test: `test/eval-ollama.test.js`

**Interfaces:**
- Produces:
  ```
  EVAL_ENV = { OLLAMA_HOST: "127.0.0.1:11435", OLLAMA_NUM_PARALLEL: "1", OLLAMA_MAX_LOADED_MODELS: "1", OLLAMA_KEEP_ALIVE: "10m" }
  startEvalServer({ logPath }) → Promise<{ url: "http://127.0.0.1:11435", logOffset() → number, logSince(offset) → string, stop() → Promise<void> }>
  loadedOnOwnServer(base = "http://127.0.0.1:11434") → Promise<string[]>   // [] when unreachable
  serverSetup(url, model) → Promise<{ ollamaVersion, model, digest, env: EVAL_ENV }>  // throws "model not pulled: <m>"
  wrapOllamaFetch({ inner, target, temperature, seed, onCall }) → (url, init) → Promise<Response>
  truncatedInLog(text) → boolean
  ```
  - `startEvalServer` spawns `ollama serve` with `{...process.env, ...EVAL_ENV}`, deleting `OLLAMA_CONTEXT_LENGTH`, and pipes stdout and stderr to `logPath`. It polls `GET /api/version` for up to 20 s, and otherwise throws `"Ollama didn't start on 11435 — is it installed?"`.
  - `wrapOllamaFetch`:
    - requests to `http://localhost:11434/…` are rewritten to `target` and sent with `inner`;
    - for `/api/chat` it sets `body.options.temperature` and `body.options.seed`, keeping every other option, `num_ctx` included;
    - it returns a Response whose body streams the same bytes through while parsing NDJSON;
    - at the end it calls `onCall({ numCtx, promptChars, promptEvalCount, evalCount, done })`, where `promptChars` is the sum of message content lengths and `done` is false when no `done:true` line arrived;
    - any other URL goes to `inner` unchanged.

- [ ] **Step 1: Write the failing tests.** `inner` is a fake that records the request and returns an NDJSON stream.
  ```js
  test("wrapper merges temperature and seed, keeps num_ctx, rewrites the port", async () => { /* body.options after = { num_ctx: 16384, temperature: 0, seed: 42 }; url = "http://127.0.0.1:11435/api/chat" */ });
  test("wrapper passes the stream through and reports the final counts", async () => {
    // lines: {"message":{"content":"Hi"},"done":false} then {"done":true,"prompt_eval_count":900,"eval_count":12}
    // reading the returned Response yields both lines unchanged; onCall gets { numCtx:16384, promptEvalCount:900, evalCount:12, done:true, promptChars:<sum> }
  });
  test("a stream with no done line reports done:false", async () => { /* onCall(...).done === false */ });
  test("truncatedInLog finds Ollama's warning", () => {
    assert.equal(truncatedInLog('level=WARN msg="truncating input prompt" limit=8192 prompt=9100'), true);
    assert.equal(truncatedInLog("level=INFO msg=ok"), false);
  });
  ```
- [ ] **Step 2:** Run `node --test test/eval-ollama.test.js`. Expected: FAIL (module missing).
- [ ] **Step 3:** Implement `eval/answers/ollama.js` to the interface above.
- [ ] **Step 4:** Run `node --test test/eval-ollama.test.js`. Expected: PASS (4 tests).
- [ ] **Step 5: Commit**
  ```bash
  git add eval/answers/ollama.js test/eval-ollama.test.js
  git commit -m "Answer eval: Ollama harness (own server, fetch wrapper, final counts, log check)"
  ```

### Task 4: Scores and reports (pure)

**Files:**
- Create: `eval/answers/score.js`, `eval/answers/allowlist.js`, `eval/answers/report.js`
- Test: `test/eval-score.test.js`, `test/eval-report.test.js`

**Interfaces:**
- Produces, in `score.js` (every function is pure; `sources` = `[{path, start, end}]` as `buildChatContext` returns them):
  ```
  indexRepo(files: [{path, text}], lang) → { defs: Map<name, Set<path>>, words: Set<string>, imports: Set<string>, paths: string[] }
  fileRecall(goldFiles, sources) → { hit, total }
  symbolRecall(goldSymbols, sources) → { hit, total, missing: [name] }
  codeNames(answer) → string[]
  unknownNames(answer, index, lang) → string[]
  wrongFileClaims(answer, index) → [{ name, file }]
  groundedShare(answer, index, contextText) → { inContext, total }
  mentions(answer, mustMention) → { hit, total, missing }
  claims(answer, mustNotClaim) → string[]
  topicLeak(firstAnswer, answer) → number   // 0..1
  abstains(answer) → boolean
  truncation({ logHit, promptEvalCount, numCtx, promptChars, ratio }) → { truncated, signals: { log, count, estimate } }
  passes(scores, type) → boolean | null     // null for unanswerable
  ```
  - `indexRepo` uses its **own** small definition regexes (Python `def`/`class`; JS/TS `function`, `class`, `const x =`, methods). It never uses the extension's `codeFunctions`.
  - `allowlist.js` exports `{ python: [...], js: [...], ts: [...], english: [...] }`: standard-library and well-known names. The calibration task extends it.
- Produces, in `report.js`:
  ```
  parseArgs(argv) → { set: "tune", repo, only, seeds: number[]|null, compare, saveBaseline, prodTemp, allowShared, force, probe }
  temperatureFor(args) → 0 | 0.2
  summarise(results) → { byType: { [type]: { n, pass, fileHit, fileTotal, symHit, symTotal, mentionHit, mentionTotal, abstains, unknown, wrongFile, grounded, contextChars } }, truncated: { [set]: n }, errors: [id] }
  toBaseline(run) → run without any `answer` fields
  compareRuns(baseline, candidate, { force }) → { refused: string|null, byTypeDelta, truncatedDelta: { [set]: n }, gotWorse: [{ id, seed, components: [name] }], gotBetter: [...] }
  ```
  `compareRuns` refuses when `setup.ollamaVersion`, `setup.digest`, `setup.env`, `setup.temperature` or `setup.seeds` differ, naming the fields: `"setup differs: digest, temperature — use --force"`.

- [ ] **Step 1: Write the failing tests.** One `test()` per function, with these cases:
  ```js
  // symbolRecall: range [500,591]; sent {500..560} → hit (first line + 61/92 ≥ half);
  //   sent {501..591} → miss (no first line); sent {500..510} → miss (11/92 < half); two ranges {500..530},{531..560} unioned → hit
  // wrongFileClaims (index: request defined in sessions.py and api.py; send in adapters.py):
  //   "`send` is defined in `sessions.py`" → [{name:"send", file:"sessions.py"}]
  //   "`sessions.py` calls `send`" → []          (uses, not definitional)
  //   "`request` (`api.py`)" → []                  (defined in several files; one matches)
  //   "- `sessions.py`: `send`" → [{name:"send", file:"sessions.py"}]
  // unknownNames: "`Session.mount()` and `json.loads` and `frobnicate()`" with Session, mount defined and json imported → ["frobnicate"]
  // topicLeak: an answer repeating 3 of 10 8-word sequences from the first → 0.3
  // abstains: "I couldn't find disk caching in the provided code" → true; "It caches in `cache.py`" → false
  // truncation: log hit alone → truncated, signals.log; count 7800/8192 → signals.count; 30000 chars / ratio 3 ≥ 8192-1536 → signals.estimate; none → false
  // passes: unanswerable → null; all good with leak 0.04 → true; leak 0.05 → false
  // parseArgs(["--seeds","42,7,99"]) → seeds [42,7,99]; temperatureFor → 0.2; default → set "tune", temperature 0
  // compareRuns: digest differs → refused names "digest"; with force → not refused;
  //   truncated tune 1 → 3 → truncatedDelta.tune === 2; a question whose fileRecall drops → in gotWorse with "fileRecall"
  // toBaseline strips every answer field
  ```
- [ ] **Step 2:** Run `node --test test/eval-score.test.js test/eval-report.test.js`. Expected: FAIL (modules missing).
- [ ] **Step 3:** Implement `score.js`, `allowlist.js` and `report.js` to these interfaces.
  - **Code-looking names:** text in backticks, `name(`, camelCase, or snake_case with at least one `_`. Common English words are dropped via `allowlist.english`.
  - **Definitional patterns:**
    - `` `X` is defined in `F` ``
    - `` `X` in `F` `` (not preceded by "calls", "imports" or "uses" within the same clause)
    - `` `F`'s `X` ``
    - `` - `F`: `X` ``
    - `` `X` (`F`) ``
  - **Files** are matched by full path, or by basename when it's unique in `index.paths`.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Commit**
  ```bash
  git add eval/answers/score.js eval/answers/allowlist.js eval/answers/report.js test/eval-score.test.js test/eval-report.test.js
  git commit -m "Answer eval: deterministic scores, run summary and baseline comparison"
  ```

### Task 5: The runner

**Files:**
- Create: `eval/answers/run.js`, `eval/answers/questions.js` (starts as `module.exports = []`)
- Modify: `package.json` (add `"eval:answers": "node eval/answers/run.js"`)

**Interfaces:**
- Consumes: `createRepoServer` (Task 1), `repos.json` (Task 2), the harness (Task 3), `score.js` and `report.js` (Task 4), and `eval/answers/probe.json` (Task 6; when it's missing, `ratio` = 3 and `interleave` = false, with a warning).
- Produces:
  ```
  runQuestion({ q, pin, server, ollama, temperature, seed, ratio }) → Promise<result>
  result = { id, repo, type, set, seed, sources, contextChars, answer, stats: {numCtx, promptChars, promptEvalCount, evalCount, done}, truncation, scores, latencyMs, error? }
  ```
  These are the results-file fields, written to `eval/answers/results/<timestamp>.json` as `{ setup, args, results }`.

The steps for each question mirror production (`sidepanel.js:1462-1490`):
1. A fresh `loadPanel({ fetch })`. The `fetch` chain is `createRepoServer({ root: eval/repos/<name>, repo, skip: [".git","node_modules","vendor","third_party"], passthrough: wrapOllamaFetch(...) }).fetch`.
2. `currentRepo = {owner, repo}` from the pin, `setToken("eval-token")`, `aiProvider = "ollama"`, `ollamaModel = EVAL_MODEL`.
3. `history` = the key's `history` mapped to `{role: "user"|"bot", text}`, and `previousQuestion` = its last user text.
4. `buildChatContext(repo, question, previousQuestion, () => {}, {})`, then `buildChatPrompt({ repo, context, question, history, historyBudget: Math.floor(contextBudget() * 0.25) })`, then `callAIStreaming(contents, () => {}, { system })`.
5. The answer's stats come from the **last** `onCall` (the picker call can come first). Truncation is checked on every call, using `logSince(offset)` taken before the question.

- [ ] **Step 1:** Implement the startup checks, in this order:
  1. `loadedOnOwnServer()` is non-empty and `--allow-shared` wasn't given → print `Your Ollama on 11434 has <models> loaded; unload them (ollama stop <m>) or pass --allow-shared` and exit 1;
  2. any repo in the selected set is missing its `.pin` → print `run npm run eval:repos` and exit 1;
  3. `startEvalServer`;
  4. `serverSetup` (a missing model → `ollama pull <m>` hint, exit 1).
- [ ] **Step 2:** Implement selection (`--set`, `--repo`, `--only`) and seeds: `seeds ?? [42]`, at `temperatureFor(args)`. When `probe.json` says `interleave`, send a one-line unrelated `/api/chat` request ("Say OK.") between questions.
- [ ] **Step 3:** Implement scoring:
  - `indexRepo` over the pin's code files, once per repo;
  - `checkCitations` via `panel.fn.checkCitations(answer, sources)`;
  - topic leak uses the key's fixed `history` assistant text;
  - truncated runs, and runs with `stats.done === false`, are excluded from `summarise` scores and listed apart.
- [ ] **Step 4:** Implement output:
  - **Terminal:** a header with model, digest, Ollama version, temperature, seeds and set; the per-type table (counts); truncated and errors, with ids; under `--compare`, the deltas, the truncated Δ per set (flagged `regression` when > 0), and the got-worse and got-better lists.
  - **Holdout:** for results with `set === "holdout"`, the answer is never printed, including in error messages (they print the id and the error only).
  - **Files:** `--save-baseline <name>` writes `eval/answers/baselines/<name>.json` via `toBaseline`.
- [ ] **Step 5: Verify the failure paths.**
  - `ollama stop` everything on 11434, then load a model there (`ollama run llama3.1:8b ""`) and run `npm run eval:answers -- --set smoke`. Expected: it exits 1 with the "unload them" line.
  - `EVAL_MODEL=nope:1b npm run eval:answers -- --allow-shared`. Expected: it exits 1 with the `ollama pull nope:1b` hint.
- [ ] **Step 6:** Run `npm test`. Expected: all suites pass, existing and new.
- [ ] **Step 7: Commit**
  ```bash
  git add eval/answers/run.js eval/answers/questions.js package.json
  git commit -m "Answer eval: runner over the real Ask pipeline with setup checks and reports"
  ```

### Task 6: Probe the Ollama setup

**Files:**
- Create: `eval/answers/probe.js` (run with `npm run eval:answers -- --probe`, which `run.js` dispatches to it), `eval/answers/probe.json` (committed: measurements only)
- Modify: `docs/superpowers/specs/2026-11-30-answer-eval-design.md` (a "Probe results (Ollama 0.17.4)" section)

**Interfaces:**
- Produces: `probe.json` = `{ ollamaVersion, model, digest, ratio, cacheUnderReports: boolean, interleave: boolean, markers: [{ run, seen: [label] }], logTruncated: boolean, date }`

- [ ] **Step 1:** Implement the three measurements, each through `wrapOllamaFetch` against the eval server.
  - **Ratio:**
    - For 5 real prompts, one per repo, built the way the runner builds them for a fixed question ("How does this project start?"), send each with `num_ctx: 65536`.
    - `ratio` = the median of `promptChars / promptEvalCount`.
    - Then send each with `num_ctx: 2048`, and record whether the count is capped near 2048 and whether the log says truncated.
  - **Cache:** send the same mid-size prompt twice in a row. `cacheUnderReports` = the second `promptEvalCount` < 0.8 × the first. `interleave` = `cacheUnderReports`.
  - **Markers:** a prompt about 1.5× `num_ctx: 8192` with markers `SYS-7Q`, `HIST-3K`, `MSG-START-9Z`, `MSG-MID-4W` and `MSG-END-2P` in the system prompt, the history, and the start, middle and end of the final message, ending "List every code like XXX-9Z you can see." Repeat it 3 times, and record what was seen each time plus whether the log reported truncation.
- [ ] **Step 2:** Run `npm run eval:answers -- --probe`. Expected: it prints the ratio, the cache verdict and the markers seen per run, and writes `probe.json`.
- [ ] **Step 3:** Record the observations in the design doc: the ratio, production's 3.5 checked against it, the cache behaviour, what was cut (with the log and count as ground truth and the markers as a hint). If production at its own settings truncates any of the 5 prompts, note it as a product bug to fix before tuning.
- [ ] **Step 4: Commit**
  ```bash
  git add eval/answers/probe.js eval/answers/probe.json eval/answers/run.js docs/superpowers/specs/2026-11-30-answer-eval-design.md
  git commit -m "Answer eval: probe Ollama's token ratio, cache counts and truncation; record results"
  ```

### Task 7: Key validation and the first 10 tune questions

**Files:**
- Create: `eval/answers/validate.js`
- Modify: `eval/answers/questions.js`, `eval/answers/run.js` (call `validateKeys` at startup)
- Test: `test/eval-questions.test.js`

**Interfaces:**
- Produces:
  ```
  validateKeys(questions, { reposDir, final = false }) → string[]   // problems; empty = valid
  ```
  - **Always checked:**
    - unique `id`;
    - a known `repo`, `type` and `set`;
    - `turns.length === 1`;
    - a `topic-switch` key has a `history` with one user turn and one assistant turn;
    - an `unanswerable` key has `absent` and empty `goldFiles`;
    - every other key has at least one `goldFiles` entry, and `goldSymbols` entries that are `{file, name, lines:[a,b]}` with a ≤ b;
    - `mustMention` names are single code words;
    - `notes` is non-empty.
  - **Checked when the repo is fetched:** every gold file exists, every symbol's `lines[1]` ≤ the file's line count, and the symbol's name appears on line `lines[0]` or one of the 3 lines below it (decorators).
  - **Checked when `final`:** the exact counts in Global Constraints (35; per repo and type; holdout and tune per type; exactly 6 smoke, one per type, all tune).

- [ ] **Step 1: Write the failing test.**
  ```js
  test("the committed keys are valid", () => {
    const problems = validateKeys(require("../eval/answers/questions"), { reposDir: path.join(__dirname, "../eval/repos") });
    assert.deepEqual(problems, []);
  });
  test("validateKeys reports a missing gold file and a bad range", () => { /* a fixture repo dir + two broken keys → two named problems */ });
  ```
- [ ] **Step 2:** Run `node --test test/eval-questions.test.js`. Expected: the fixture test fails (module missing).
- [ ] **Step 3:** Implement `validate.js`. In `run.js`, refuse to start and list the problems when there are any (with `final: true` when `--set all|holdout`).
- [ ] **Step 4: Write 10 tune questions,** two per repo, from the code at each pin.
  - The 6 smoke questions go here: one per type, spread across repos, marked `smoke: true`. Add 4 more `explain-file` questions.
  - Every symbol's line range is read by hand from the pinned file.
  - The `notes` field says where the answer lives.
  - The repolyze `explain-file` question is "@retrieval.js how does it work?". Its gold symbols include `extractSnippets` and `buildChatContext`, with their ranges at `9ed3f53`.
- [ ] **Step 5:** Run `node --test test/eval-questions.test.js`. Expected: PASS.
- [ ] **Step 6: Commit**
  ```bash
  git add eval/answers/validate.js eval/answers/questions.js eval/answers/run.js test/eval-questions.test.js
  git commit -m "Answer eval: key validation and the first 10 tune questions"
  ```

### Task 8: Calibrate the checks

**Files:**
- Modify: `eval/answers/allowlist.js`, `eval/answers/score.js`, `test/eval-score.test.js`, `docs/superpowers/specs/2026-11-30-answer-eval-design.md`

- [ ] **Step 1:** Run `npm run eval:answers -- --set tune` (the 10 questions) and save the results path.
- [ ] **Step 2:** Read every answer. For each flag (unknown name, wrong-file claim, abstain, leak, symbol recall, grounded share), write down whether it's right. Write the review to `eval/answers/results/calibration-<timestamp>.md`, which is git-ignored.
- [ ] **Step 3:** For each wrong flag, add a test case to `test/eval-score.test.js` reproducing it from the answer's actual wording. Then fix `score.js` or `allowlist.js` until it passes.
- [ ] **Step 4:** Re-run step 1. Expected: no flag you judged wrong in step 2 is still raised, and `node --test test/eval-score.test.js` passes.
- [ ] **Step 5:** Add a short "Calibration (first 10)" note to the design doc: which heuristics changed and why, as counts.
- [ ] **Step 6: Commit**
  ```bash
  git add eval/answers/allowlist.js eval/answers/score.js test/eval-score.test.js docs/superpowers/specs/2026-11-30-answer-eval-design.md
  git commit -m "Answer eval: calibrate the answer checks on the first 10 questions"
  ```

### Task 9: The remaining 25 questions

**Files:**
- Modify: `eval/answers/questions.js`, `test/eval-questions.test.js` (the "committed keys" test passes `final: true`)

- [ ] **Step 1:** Write 15 more tune questions and 10 holdout questions, so the counts match Global Constraints exactly. Write the holdout keys from the code, and **never run them**.
- [ ] **Step 2:** Run `node --test test/eval-questions.test.js`. Expected: PASS with `final: true`.
- [ ] **Step 3: Commit**
  ```bash
  git add eval/answers/questions.js test/eval-questions.test.js
  git commit -m "Answer eval: all 35 questions (25 tune, 10 holdout)"
  ```
- [ ] **Step 4: Owner review checkpoint.** Stop and ask the owner to review all 35 keys. Apply their corrections, re-run step 2, and commit.

### Task 10: First baseline and docs

**Files:**
- Create: `eval/answers/baselines/base.json`
- Modify: `CLAUDE.md` (Tests and evals: an "Answer eval" subsection; the test table rows for the new suites; the test total; "Not yet done" drops "real-model answer evaluation"), `docs/superpowers/specs/2026-11-30-answer-eval-design.md` (status: built)

- [ ] **Step 1:** Run `npm run eval:answers -- --set all --save-baseline base`. Expected:
  - all 35 complete;
  - truncated and error counts printed;
  - `baselines/base.json` written with no `answer` fields (check with `grep -c '"answer"' eval/answers/baselines/base.json`, which should print `0`);
  - no holdout answer text in the terminal.
- [ ] **Step 2:** Run `npm run eval:answers -- --set all --compare base`. Expected: it isn't refused, and the Δs are 0 or close to it (same setup, temperature 0). Ollama isn't guaranteed to be bit-for-bit identical, so record any non-zero Δ in CLAUDE.md as the eval's noise floor.
- [ ] **Step 3:** Update `CLAUDE.md`:
  - **Commands:** `eval:repos`, `eval:answers`.
  - **Flags:** `--set`, `--repo`, `--only`, `--seeds`, `--prod-temp`, `--compare`, `--save-baseline`, `--probe`, `--allow-shared`, `--force`.
  - **How a change is judged:** the got-worse list, the component deltas, a check across seeds, and the truncated count.
  - **Baseline numbers:** per type, as counts.
- [ ] **Step 4:** Run `npm test && npm run eval`. Expected: everything passes, and the retrieval eval still prints `overall: 11/15`.
- [ ] **Step 5: Commit**
  ```bash
  git add eval/answers/baselines/base.json CLAUDE.md docs/superpowers/specs/2026-11-30-answer-eval-design.md
  git commit -m "Answer eval: first baseline over all 35 questions; document it"
  ```
