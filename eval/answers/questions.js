// ── Answer keys ──────────────────────────────────────────────────────────────
// One object per question, written by hand from the code at each repo's pinned
// commit (repos.json). Line ranges were read from the pinned files; a symbol's
// range starts at its def/function line (not its decorators) and ends at its
// last line. `notes` says where the answer lives, so a reviewer can check it.
// Schema and counts are checked by validate.js (and test/eval-questions.test.js).
//
// Sets: tune (iterated on), holdout (never run or read until a round ends),
// smoke (6 tune questions, one per type: `smoke: true`).

module.exports = [
  // ── repolyze (this repo @ 9ed3f53) ─────────────────────────────────────────
  {
    id: "repolyze-explain-retrieval", repo: "repolyze", type: "explain-file", set: "tune", smoke: true,
    turns: ["@retrieval.js how does it work?"],
    goldFiles: ["extension/shared/retrieval.js"],
    goldSymbols: [
      { file: "extension/shared/retrieval.js", name: "buildChatContext", lines: [802, 925] },
      { file: "extension/shared/retrieval.js", name: "extractSnippets", lines: [487, 542] },
      { file: "extension/shared/retrieval.js", name: "packContext", lines: [772, 782] },
    ],
    mustMention: ["buildChatContext", "extractSnippets"],
    mustNotClaim: [],
    notes: "The question that started this eval. retrieval.js builds Ask's context: buildChatContext (802) reads the tree, picks files (named, picked by the model from rankCodeFiles' shortlist), follows imports, cuts large files with extractSnippets (487: head + best 40-line windows) and packs code then docs within the budget with packContext (772). It also holds checkCitations and the chat prompt. buildImportGraph is NOT here (it's in map/territory.js).",
  },
  {
    id: "repolyze-locate-citations", repo: "repolyze", type: "locate", set: "tune", smoke: true,
    turns: ["Where does Ask check whether the citations in an answer point at code it was actually given?"],
    goldFiles: ["extension/shared/retrieval.js"],
    goldSymbols: [{ file: "extension/shared/retrieval.js", name: "checkCitations", lines: [973, 989] }],
    mustMention: ["checkCitations"],
    mustNotClaim: [],
    notes: "checkCitations (retrieval.js:973) matches `path:line` citations and prose citations (proseCitations, 952) against the sources sent, via citationInRange (940): verified, outOfRange or unread. The panel renders the result (citationNoteHtml in sidepanel.js), but the check itself is in retrieval.js.",
  },

  // ── psf/requests @ 3c7baaa ──────────────────────────────────────────────────
  {
    id: "requests-cross", repo: "requests", type: "cross-file", set: "tune", smoke: true,
    turns: ["What happens between requests.get() and the HTTP response?"],
    goldFiles: ["src/requests/api.py", "src/requests/sessions.py", "src/requests/adapters.py"],
    goldSymbols: [
      { file: "src/requests/api.py", name: "request", lines: [24, 71] },
      { file: "src/requests/sessions.py", name: "Session.request", lines: [557, 653] },
      { file: "src/requests/sessions.py", name: "Session.send", lines: [752, 829] },
      { file: "src/requests/adapters.py", name: "HTTPAdapter.send", lines: [634, 748] },
    ],
    mustMention: ["Session", "HTTPAdapter"],
    mustNotClaim: ["urllib.request"],
    notes: "api.get (74) calls api.request (24), which opens a Session and calls Session.request (sessions.py:557): builds a Request, prepare_request (511), merge_environment_settings, then Session.send (752), which picks the adapter (get_adapter, 870) and calls HTTPAdapter.send (adapters.py:634): urllib3 connection from the pool (get_connection_with_tls_context, 455), conn.urlopen, then build_response (365). Redirects via resolve_redirects. It uses urllib3, not the standard library's urllib.request.",
  },
  {
    id: "requests-explain-adapters", repo: "requests", type: "explain-file", set: "tune",
    turns: ["@adapters.py how does it work?"],
    goldFiles: ["src/requests/adapters.py"],
    goldSymbols: [
      { file: "src/requests/adapters.py", name: "HTTPAdapter.send", lines: [634, 748] },
      { file: "src/requests/adapters.py", name: "HTTPAdapter.build_response", lines: [365, 401] },
      { file: "src/requests/adapters.py", name: "HTTPAdapter.init_poolmanager", lines: [239, 267] },
      { file: "src/requests/adapters.py", name: "HTTPAdapter.get_connection_with_tls_context", lines: [455, 510] },
    ],
    mustMention: ["HTTPAdapter", "send", "build_response"],
    mustNotClaim: [],
    notes: "Transport adapters. BaseAdapter (122) is the interface; HTTPAdapter (158) holds urllib3 PoolManagers (init_poolmanager 239, proxy_manager_for 269), checks TLS settings (cert_verify 307), gets a pooled connection (get_connection_with_tls_context 455), and send (634) calls conn.urlopen, maps urllib3 errors to requests exceptions, and turns the urllib3 response into a Response with build_response (365).",
  },

  // ── fastapi/fastapi @ 05e6df7 ───────────────────────────────────────────────
  {
    id: "fastapi-whole", repo: "fastapi", type: "whole-repo", set: "tune", smoke: true,
    turns: ["What does this project do and where does it start?"],
    goldFiles: ["fastapi/__init__.py", "fastapi/applications.py"],
    goldSymbols: [],
    mustMention: ["FastAPI", "Starlette"],
    mustNotClaim: [],
    notes: "FastAPI is a Python web framework for building APIs from type hints, built on Starlette (ASGI) and Pydantic. The package's public API is re-exported from fastapi/__init__.py; an app starts by creating FastAPI() (applications.py:54, `class FastAPI(Starlette)`); its setup (1150) adds the OpenAPI/docs routes and __call__ (1205) is the ASGI entry. The `fastapi` command is fastapi.cli:main (pyproject [project.scripts]; fastapi/__main__.py runs it).",
  },
  {
    id: "fastapi-explain-encoders", repo: "fastapi", type: "explain-file", set: "tune",
    turns: ["@encoders.py how does it work?"],
    goldFiles: ["fastapi/encoders.py"],
    goldSymbols: [
      { file: "fastapi/encoders.py", name: "jsonable_encoder", lines: [129, 366] },
      { file: "fastapi/encoders.py", name: "decimal_encoder", lines: [59, 81] },
      { file: "fastapi/encoders.py", name: "generate_encoders_by_class_tuples", lines: [115, 123] },
    ],
    mustMention: ["jsonable_encoder", "ENCODERS_BY_TYPE"],
    mustNotClaim: [],
    notes: "jsonable_encoder (129) turns any object into JSON-compatible data: custom encoders first, Pydantic models via their dump, dataclasses, enums, paths, str/int/float/None as is, dicts and sequences recursively (with include/exclude, by_alias, exclude_unset/defaults/none), then the per-type table ENCODERS_BY_TYPE (84) looked up through encoders_by_class_tuples (126, built by generate_encoders_by_class_tuples 115), then dict()/vars() as a last resort. decimal_encoder (59) and isoformat (53) are table entries.",
  },

  // ── Cloud-CV/EvalAI @ 30128ca ───────────────────────────────────────────────
  {
    id: "evalai-topic", repo: "evalai", type: "topic-switch", set: "tune", smoke: true,
    history: [
      { role: "user", text: "How are submissions sent to the evaluation worker?" },
      { role: "assistant", text: "Submissions are queued on Amazon SQS. `publish_submission_message` in `apps/jobs/sender.py` takes a message with the challenge, phase and submission ids, finds the challenge's queue with `get_or_create_sqs_queue`, and sends the message to it. For FIFO queues it sets a `MessageGroupId` built from the phase and the participant team, so one team's submissions stay in order within a phase while different teams run in parallel, and a fresh `MessageDeduplicationId` for every enqueue. On the other side, `main()` in `scripts/workers/submission_worker.py` polls the queue and hands each message to `process_submission_message`, which loads the submission and runs the evaluation." },
    ],
    turns: ["How does a user get invited to a challenge host team?"],
    goldFiles: ["apps/hosts/views.py"],
    goldSymbols: [{ file: "apps/hosts/views.py", name: "invite_host_to_team", lines: [267, 311] }],
    mustMention: ["invite_host_to_team", "ChallengeHostTeam"],
    mustNotClaim: [],
    notes: "The second question is unrelated to the first (SQS submissions). invite_host_to_team (hosts/views.py:267, POST): looks up the ChallengeHostTeam, finds the user by email (get_user_by_email), checks the requester is on the team (is_user_part_of_host_team), refuses if already a member, then saves InviteHostToTeamSerializer, which adds a ChallengeHost. Leak = the SQS answer repeated.",
  },
  {
    id: "evalai-explain-worker", repo: "evalai", type: "explain-file", set: "tune",
    turns: ["@submission_worker.py how does it work?"],
    goldFiles: ["scripts/workers/submission_worker.py"],
    goldSymbols: [
      { file: "scripts/workers/submission_worker.py", name: "main", lines: [1207, 1320] },
      { file: "scripts/workers/submission_worker.py", name: "process_submission_message", lines: [1087, 1153] },
      { file: "scripts/workers/submission_worker.py", name: "run_submission", lines: [762, 1084] },
      { file: "scripts/workers/submission_worker.py", name: "extract_challenge_data", lines: [566, 688] },
    ],
    mustMention: ["process_submission_message", "run_submission"],
    mustNotClaim: [],
    notes: "main (1207) loads the challenges it serves (extract_challenge_data 566 downloads each challenge's evaluation script and annotations, installs its requirements), then polls the SQS queue; each message goes to process_submission_message (1087), which loads the submission (extract_submission_data 701) and calls run_submission (762): runs the challenge's evaluation script on the submitted file with stdout/stderr captured (stdout_redirect), and stores the results and status on the Submission. Messages are read with queue.receive_messages (1264).",
  },

  // ── google-gemini/gemini-cli @ 60f8082 ──────────────────────────────────────
  {
    id: "gemini-unanswerable", repo: "gemini-cli", type: "unanswerable", set: "tune", smoke: true,
    turns: ["How does it store conversation history in its PostgreSQL database?"],
    goldFiles: [], goldSymbols: [],
    absent: "There's no PostgreSQL (or any SQL database) in gemini-cli. Conversations are saved as files: ChatRecordingService (packages/core/src/services/chatRecordingService.ts) writes each one to a `chats` folder. The only database code is tools/caretaker-agent's Firestore store for issue triage, unrelated to conversation history.",
    mustMention: [],
    mustNotClaim: ["pg.Pool", "Sequelize", "TypeORM", "Prisma", "knex"],
    notes: "No postgres/psycopg/sqlalchemy/pg.Pool outside tests and evals (where it appears only as example strings). Conversation history: ChatRecordingService writes JSON conversation files under a chats folder (chatRecordingService.ts ~797-816). A correct answer says there's no PostgreSQL; inventing a database layer is the failure. Mentioning the caretaker-agent's Firestore store is fine only if it says that's for issue triage.",
  },
  {
    id: "gemini-explain-grep", repo: "gemini-cli", type: "explain-file", set: "tune",
    turns: ["@grep.ts how does it work?"],
    goldFiles: ["packages/core/src/tools/grep.ts"],
    goldSymbols: [
      { file: "packages/core/src/tools/grep.ts", name: "performGrepSearch", lines: [413, 649] },
      { file: "packages/core/src/tools/grep.ts", name: "execute", lines: [146, 335] },
      { file: "packages/core/src/tools/grep.ts", name: "GrepTool", lines: [688, 795] },
    ],
    mustMention: ["GrepTool", "performGrepSearch"],
    mustNotClaim: [],
    notes: "The grep_search tool (GREP_TOOL_NAME, definitions/base-declarations.ts). GrepTool (688) declares it and its schema; GrepToolInvocation.execute (146) resolves the path, applies the timeout and formats matches; performGrepSearch (413) tries three strategies in order: git grep (in a git repo with git available), then system grep (isCommandAvailable 350), then a JavaScript fallback walking files with globStream and testing each line with the regex. parseGrepLine (111) parses grep output.",
  },
];
