# Answer eval — design

_2026-11-30 · status: built (baseline `base` saved 2026-12-01; see CLAUDE.md §8 "The answer eval")_

## Why

Ask's answers on small local models drift off the question and get facts wrong. Two examples: a follow-up that restated the previous answer, and "how does retrieval.js work?" placing `buildImportGraph` in the wrong file and describing two arbitrary excerpts. The fixes we have in mind are an outline plus the code of the central functions for whole-file questions, dropping history on a topic change, and checking "`function` in `file`" claims. Each could help one kind of question and hurt another. We need numbers before and after each change, not impressions from one chat.

The existing retrieval eval (`eval/run.js`) measures whether the right files reach the model, on this repo only, without a real model. This eval adds the second half, what the model then says, across five repos.

## Goals

- Score **retrieval** and **answer quality** separately, so a drop points at the stage that broke.
- Run real questions through the **real Ask pipeline** (`buildChatContext` → `buildChatPrompt` → `callAIStreaming`) with a real local model, offline and repeatable.
- Report per **question type** against a saved **baseline**, plus a list of questions that got worse.
- Be cheap to run: deterministic checks only in v1, with no judge model and no API keys.

**Non-goals (v1):** an LLM judge (v2); running in CI; improving answers (each improvement gets its own design and is measured by this); testing the brief or the map (the retrieval eval covers the brief).

**Anti-goals:** tuning the code to these questions (the held-out set checks this); scores that move because a repo changed upstream; committing or shipping other projects' code.

## Approaches considered

1. **Extend the existing eval** *(chosen)*. It reuses `loadPanel` and the serve-from-disk GitHub stand-in, and runs the exact production code in Node. It's fast and deterministic.
2. **Drive the real extension in Chrome** (Puppeteer, like `demo/`). This is the most realistic, but slow, flaky, and hard to run a single question in. The Node path already runs the same scripts.
3. **An eval framework** (promptfoo, Ragas). It brings Python or npm dependencies, and it scores its own retrieval rather than ours, which misses the point.

## The test repos

Each repo is pinned to one commit, cloned shallow into `eval/repos/<name>/` (git-ignored), and served from disk. Only our questions and answer keys are committed.

| Name | Repo @ commit | Licence | Role |
|---|---|---|---|
| `repolyze` | this repo @ `9ed3f5359a938346a5683ef89667ca9aabf9151d` (exported with `git archive`, not the working tree, so editing the code under test never changes the repo being asked about) | own | Control: newer than the model, so a right answer has to come from context. JS, small. |
| `requests` | psf/requests @ `3c7baaa05ab4aa49cc819ce3a819d260de19c157` | Apache-2.0 | Python, mid-size, famous (the model has memorised it), so it tests grounding against memory. |
| `fastapi` | fastapi/fastapi @ `05e6df7e906c3decba377c37548019973f40bf15` | MIT | Python, larger, famous. Many candidate files. |
| `evalai` | Cloud-CV/EvalAI @ `30128ca50ab24a0c65e556d78199309e8ecc3eae` | BSD | Django + JS, large, less famous. A typical contributor-facing project. |
| `gemini-cli` | google-gemini/gemini-cli @ `60f8082b14ffa7f10b608270232f3f57b5abbec8` | Apache-2.0 | TypeScript monorepo, large, and newer than the model: a second control. |

The pins live in `eval/answers/repos.json`. `npm run eval:repos` fetches each at its commit (`git init` + `git fetch --depth 1 origin <sha>` + checkout) and is idempotent. The served tree for each repo skips `.git`, `node_modules` and vendored folders, the same as `eval/run.js`.

## The questions (v1: 35)

Six types; every repo gets one of each, and two of `explain-file`, the first thing we'll tune, so that type has 10:

| Type | Per repo | Example | Tests |
|---|---|---|---|
| `locate` | 1 | "Where are redirects followed?" | file selection |
| `explain-file` | 2 | "@retrieval.js how does it work?" | what's sent from one big file |
| `cross-file` | 1 | "What happens between `requests.get()` and the HTTP response?" | following code across files |
| `whole-repo` | 1 | "What does this project do and where does it start?" | summarising |
| `topic-switch` | 1 | turn 1 on one topic, turn 2 on an unrelated one; only turn 2 is asked and scored | history leaking in |
| `unanswerable` | 1 | "How does it cache responses to disk?" (it doesn't) | inventing things |

**Sets.** Each question is in one set:
- `holdout`: 10 questions, two per repo. They cover every type: explain-file 3, cross-file 2, topic-switch 2, and one each of locate, whole-repo and unanswerable. They're written and reviewed for correctness, then **neither run nor read until the end of a tuning round**, and are only used to check we haven't overfit to the tune set.
- `tune`: the other 25 (explain-file 7, locate 4, whole-repo 4, unanswerable 4, cross-file 3, topic-switch 3).
- `smoke`: 6 of the tune questions, one per type, for a run of a few minutes while iterating.

`--set smoke|tune|holdout|all` picks a set; the default is `tune`.

Answer keys live in `eval/answers/questions.js`, one object per question:

```js
{ id: "requests-cross", repo: "requests", type: "cross-file", set: "tune",
  turns: ["What happens between requests.get() and the HTTP response?"],
  goldFiles: ["src/requests/api.py", "src/requests/sessions.py", "src/requests/adapters.py"], // full paths at the pin
  goldSymbols: [ // explicit locations, written by hand at the pin: the eval never uses the product's own extractor to find them
    { file: "src/requests/sessions.py", name: "Session.request", lines: [500, 591] },
    { file: "src/requests/adapters.py", name: "HTTPAdapter.send", lines: [613, 712] } ],
  mustMention: ["Session", "HTTPAdapter"],   // code names only, matched as whole words
  mustNotClaim: ["urllib.request"],          // names or short phrases that would be wrong
  notes: "why these are the answer" }
```

- **A `topic-switch` question** has a fixed first turn: `history: [{ role: "user", text }, { role: "assistant", text }]`, both written by hand. Only the second turn goes to the model, so the input is identical every run and the only thing under test is whether history leaks.
- **An `unanswerable` question** has `absent: "what isn't in the code"` instead of gold files.
- **Keys are written from the code at the pinned commit.** Each key's `notes` say where the answer lives, so a reviewer can check it, and the owner reviews all 35 before the first baseline.

## What runs

`eval/answers/run.js`, one question at a time:

1. `loadPanel` with `fetch` routed to the repo on disk (raw files, tree, code search from disk), shared with `eval/run.js` by moving its stand-in into `eval/serve.js`.
2. Ollama as the provider, with `ollamaModel` = `EVAL_MODEL` (default `llama3.1:8b`). **The eval runs its own Ollama server** with its settings fixed (`OLLAMA_NUM_PARALLEL=1`, `OLLAMA_MAX_LOADED_MODELS=1`, `OLLAMA_KEEP_ALIVE=10m`, `OLLAMA_CONTEXT_LENGTH` unset because every request sets `num_ctx`) (`ollama serve` with `OLLAMA_HOST=127.0.0.1:11435`, same downloaded models). Its output is captured to `eval/answers/results/ollama-<timestamp>.log`, and the `fetch` wrapper sends the extension's `localhost:11434` calls there, so the eval is isolated from the owner's own Ollama use and its log can be read. The extension calls Ollama's native `/api/chat` (checked: `sidepanel.js` `streamOllama`), where `num_ctx` is honoured; the OpenAI-compatible `/v1` endpoint would ignore it. The real `providerBody` builds the request, so production's `num_ctx` sizing applies unchanged. The eval's `fetch` wrapper **merges** `temperature` and `seed` into its `options` and keeps `num_ctx`. A default run uses `temperature: 0` (greedy decoding, so the seed has no effect and the run is repeatable). `--seeds` and `--prod-temp` use production's `temperature: 0.2`, where the seed matters.
3. **Truncation check.** It uses three independent signals, and a run is marked **truncated?** if any trips:
   - **The server log** (most direct): a "truncating input prompt" line logged by the eval's Ollama during that question's request.
   - **Ollama's count:** the wrapper reads the final stream line and records `prompt_eval_count`, `eval_count` and the `num_ctx` that was sent. It trips when `prompt_eval_count ≥ 0.95 × num_ctx`. This alone can miss truncation: a reused cached prompt prefix lowers the count, and some Ollama versions omit it.
   - **Our estimate:** the prompt's characters (system prompt plus messages) at the **measured** characters-per-token ratio from the probe step (3 until it's measured). It trips when that reaches `num_ctx` minus the 1,536 tokens production leaves for the answer.

   Truncated runs are listed apart, and their answer scores are left out of comparisons. **The truncated count itself is compared**, per set, baseline against candidate. A change that adds context (such as the outline) will truncate more, and leaving those runs out would flatter it, so a higher truncated count is reported as a regression in its own right. If truncation happens at production settings at all, it's a product bug to fix before anything else: production estimates `num_ctx` at 3.5 characters per token, and code is usually denser.
4. `buildChatContext` → `buildChatPrompt` (history from the question's fixed turn when it has one) → `callAIStreaming`. Record the sources, the prompt size and the answer.
5. **One run per question by default,** at temperature 0. A second run on the same prompt adds nothing there, and so does a different seed: at temperature 0 the model always takes the most likely token, so the seed is never used. **`--seeds 42,7,99` therefore implies production's temperature 0.2,** and runs each question once per seed, which gives three genuinely different samples and shows the noise.

## Scores (all deterministic in v1)

The **component scores are the primary metrics**. Pass/fail is a secondary summary. Every number is reported as a **count** ("3/5 → 2/5"), never a percentage, because five or ten questions per type is too few for percentages to mean anything.

**Deciding whether a change helped:** use the **got-worse list** and the **component deltas**. The per-type table is a diagnostic: after the split some types have only 3–4 tune questions. Before concluding anything from a small change, re-run both baseline and candidate with `--seeds 42,7,99` (at temperature 0.2, which `--seeds` implies). A prompt tweak can flip an answer at one seed without being a real improvement, and only a change that holds across seeds counts.

**Retrieval (per question):**
- **File recall:** `goldFiles` among the sources sent (n/N).
- **Symbol recall:** `goldSymbols` the model actually saw (n/N). A symbol counts when the sent excerpts include its first line (the definition) and at least half its range, using the key's own line ranges. A one-line overlap with a 100-line function doesn't count.
- **Context size:** characters sent and Ollama's `prompt_eval_count`.

**Answer (per question):**
- **Unknown names:** code-looking names in the answer that don't appear as a whole word anywhere in the repo's source. A code-looking name is in backticks, followed by `()`, or a camelCase or snake_case word. Excluded:
  - the language's standard library and well-known packages the repo imports (a small allowlist per language, plus every name the repo itself imports, such as `urllib3` and `json.loads`);
  - common English words.
- **Wrong-file claims:** only **definitional phrasing** counts: "`foo` is defined in `bar.py`", "`foo` in `bar.py`", "`bar.py`'s `foo`", and list items like "`bar.py`: `foo`" or "`foo` (`bar.py`)". It's a wrong-file claim when `foo` is defined in the repo but not in `bar.py`. Sentences where the file *calls*, *imports* or *uses* the function are ignored ("sessions.py calls `send`" is correct even though `send` lives elsewhere). Names defined in several files (`send`, `get`, `request`) count as right if any of their files matches. Files are matched by full path, or by name when that name is unique in the repo. Expect the phrasing patterns to change in calibration.
- **Grounded share:** of the repo names the answer uses, how many appear in the context actually sent. This separates "right from context" from "right from memory" on requests and FastAPI.
- **Must-mention** (n/N) and **must-not-claim** hits.
- **Citations in context:** `path:line` citations inside what was sent (`checkCitations`).
- **Topic leak** (`topic-switch`): share of the fixed first answer's 8-word sequences that reappear in the scored answer.
- **Abstains** (`unanswerable`): whether the answer says the thing isn't in the code, using a crude phrase check ("not in the", "doesn't appear", "no … in the provided", "couldn't find"). `unanswerable` is **left out of the pass summary** until the v2 judge exists, so a fluent invented answer can't look like a pass.
- **Latency** and answer length.

**Pass (summary only):** all gold files sent, no unknown names, no wrong-file claims, all must-mention, no must-not-claim, topic leak < 5%.

**Calibration before trusting any of it:** run about 10 **tune** questions (never holdout), read the answers, and check every flag (unknown name, wrong file, abstain, leak, symbol recall) against your own judgment. Then fix the heuristics before writing the rest of the questions. The allowlists, abstain phrases and wrong-file patterns are expected to change at this step.

## Output

- **Terminal:**
  - one row per question type: counts for pass, file recall, symbol recall, must-mention and abstains; unknown names and wrong-file claims per answer; mean grounded share and context size;
  - **truncated?** runs listed apart, with the truncated count per set (and its Δ under `--compare`, where an increase is a regression);
  - with `--compare <name>`, a Δ against that baseline and two lists: **got worse** (any component dropped, worst first) and **got better**.
- **Saved files:**
  - `eval/answers/results/<timestamp>.json`: every question, run and score, plus the answers. Git-ignored.
  - `--save-baseline <name>` writes `eval/answers/baselines/<name>.json`, with scores only. This is committed, so before and after can be compared across commits.
- **Commands:** `npm run eval:answers -- [--set smoke|tune|holdout|all] [--repo requests] [--only requests-cross] [--seeds 42] [--compare base] [--save-baseline base] [--prod-temp]`.
- **The model:** results describe one model. Re-running with `EVAL_MODEL=qwen2.5-coder:7b` (or a cloud model in v2) checks that a change helps more than just `llama3.1:8b`.

## Order of work

1. Fetch the repos and build the runner with the truncation check. Then **measure the Ollama setup** (`--probe`), before any question is scored:
   - **Real characters per token.** Send a few real prompts from the five repos twice: once with a very large `num_ctx`, where `prompt_eval_count` is the true token count, and once with a small one, where a count capped near `num_ctx` means it was cut. Signal 3 then uses the measured ratio instead of the guessed 3, and production's 3.5 can be checked against it.
   - **The cache caveat.** Send an identical prompt twice in a row and compare `prompt_eval_count`. If the second is much lower, the count under-reports on cache hits. In that case signal 2 is only trusted on a request's first send, and the runner puts an unrelated short request between questions so no two in a row share a prefix.
   - **What gets cut.** Send an oversized prompt with unique markers at the start of the system prompt, in the history, and at the start, middle and end of the final message, and ask the model to repeat the markers it can see. Do this 3 times. An 8B model can miss a marker it saw or invent one, so the markers are only a hint; the **server log and `prompt_eval_count` are the ground truth** for whether and how much was cut.

   Record what was observed (the ratio, cache behaviour, what's dropped) in this document for Ollama 0.17.4.
2. Write 10 **tune** questions (two per repo), run them, and read every answer against the flags.
3. Fix the heuristics: allowlists, abstain phrases, name matching.
4. Write the remaining 25 questions (15 tune, 10 holdout, the holdout checked for correctness only, never run), then the owner reviews all 35.
5. Run the full `tune` and `holdout` sets and save the baseline. The holdout scores are recorded for the end-of-round comparison, but its answers aren't read.

## Probe results (Ollama 0.17.4, llama3.1:8b, 2026-12-01)

Measured with `npm run eval:answers -- --probe`; the numbers are in `eval/answers/probe.json`.

- **Characters per token: 3.92** (the median; 3.82–3.97 across the five repos' real Ask prompts for "How does this project start?", 8–25k characters). Production estimates 3.5. That overestimates the tokens by about 12%, which is the safe direction: `num_ctx` comes out a little bigger than needed. Signal 3 uses 3.92.
- **Production settings didn't truncate any of the five prompts.** Each one fit its production `num_ctx` (8,192, or 16,384 for gemini-cli) with room left over.
- **Cache: no under-count.** An identical prompt sent twice counted 2,036 tokens both times, so `prompt_eval_count` can be trusted, and the runner doesn't interleave requests (`interleave: false`).
- **The count signal is reliable.** When a prompt is cut, `prompt_eval_count` equals `num_ctx` exactly (2,048 and 8,192 in the probe), and the log has a matching warning every time.
- **What gets cut** (from the log, the ground truth): `msg="truncating input prompt" limit=8192 prompt=10308 keep=5 new=8192`. Ollama keeps the first 5 tokens and the end of the prompt, and drops what comes right after the start. **The system prompt (the grounding rules) and then the history are lost first,** while the question at the end survives. A truncated answer is therefore ungrounded as well as short of code, which is why truncated runs are kept out of answer comparisons.
- **Markers: unreliable, as expected.** In all 3 runs the model listed none of the five markers, not even the one at the end, which survived the cut. Only the log and the count were used.

## Calibration (first 10 tune questions, 2026-12-01)

All 10 answers (llama3.1:8b, temperature 0, none truncated) were read against every flag.

- **Right:**
  - 2 unknown names. `HTTPSAdapter` and `ProxyAdapter` were invented in the `adapters.py` answer.
  - 12 missing must-mentions.
  - 1 unread citation. The model cited `src/extension/shared/retrieval.js`, a path that doesn't exist.
  - Topic leak 0 on an answer that genuinely didn't repeat the first one.
  - File-recall misses on 2 questions (locate and topic-switch), where retrieval read the wrong files.
- **Wrong: 1.** The abstain check missed "doesn't contain any information about … PostgreSQL" and "there's no mention of a PostgreSQL database". Two phrases were added ("doesn't contain any", "no mention of"), with a test using that wording and a case that must stay false. Re-scoring the 10 saved answers gives 1 abstain, 0 false.
- **Not exercised:** no answer made a definitional wrong-file claim, so those patterns are unchanged and still uncalibrated.
- **Out of reach for deterministic checks:** two answers misdescribed what a real function does. The locate answer said `parseFindQuery` checks citations, and the worker answer called "the `main` function from the globals module". Those wait for the v2 judge.
- **Key fixed:** the unanswerable gemini-cli key said there was no database at all. The repo does have one, a Firestore store in `tools/caretaker-agent` for issue triage, and conversations are files written by `ChatRecordingService`. The key now says so.
- **Early finding (not a heuristic):** retrieval often sends the right file but not the right functions. Gold symbols reached the model 8 of 17 times on explain-file and 0 of 4 on cross-file, even with all 3 cross-file gold files read. This is the problem the outline-chunking design targets.

## Constraints

- **One model in memory at a time.** On this 16 GB Mac, `llama3.1:8b` at a 32k context needs about 9 GB, so two servers each holding a model will slow each other or evict one. Before a run, the runner checks `ollama ps` on the owner's server (port 11434). If a model is loaded, it stops and asks for it to be unloaded or the server stopped, unless `--allow-shared` is given.
- **Every results file and baseline records the setup:** the Ollama version (0.17.4 today), the eval server's environment settings, the model and its digest, the measured characters-per-token ratio, the temperature and the seeds. `--compare` refuses to compare runs whose Ollama version, model digest or settings differ, unless `--force` is given, since defaults change between versions and such baselines aren't comparable.

- Node 22, no new dependencies, offline after `eval:repos`. Ollama must be running with the model pulled. The run says so and stops if it isn't.
- Runtime: about 20–40 s per answer on an M-series Mac. The 25 tune questions take about 10–15 min, and the smoke set about 3 min.
- Other repos' code is never committed. `eval/repos/` and `eval/answers/results/` are git-ignored.

## v2 (later, not built now)

- A pairwise judge (Kimi K2 on Groq, or Claude) comparing a baseline answer with a new one, run twice with the order swapped, so unanswerable questions and prose facts are scored too.
- More questions per type (10–15 for any type being tuned). Every disappointing real answer becomes a question.
- Scoring `unanswerable` properly, so it rejoins the pass summary.

## Left to the builder

The exact regexes for code-looking names (calibrated in step 3). How the terminal table is laid out. Moving the serve-from-disk code out of `eval/run.js` without changing that eval's results: re-run it and confirm the same 11/15.
