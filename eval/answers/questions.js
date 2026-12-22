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
    mustMention: ["jsonable_encoder"],
    mustNotClaim: [],
    notes: "jsonable_encoder (129) turns any object into JSON-compatible data: custom encoders first, Pydantic models via their dump, dataclasses, enums, paths, str/int/float/None as is, dicts and sequences recursively (with include/exclude, by_alias, exclude_unset/defaults/none), then the per-type table ENCODERS_BY_TYPE (84) looked up through encoders_by_class_tuples (126, built by generate_encoders_by_class_tuples 115), then dict()/vars() as a last resort. decimal_encoder (59) and isoformat (53) are table entries. Describing the table without its name is fine.",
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

  // ════ Remaining 25 (Task 9): 15 tune, 10 holdout ═══════════════════════════

  // ── repolyze ──────────────────────────────────────────────────────────────
  {
    id: "repolyze-whole", repo: "repolyze", type: "whole-repo", set: "tune",
    turns: ["What does this project do and where does it start?"],
    goldFiles: ["extension/manifest.json", "extension/panel/sidepanel.js", "extension/background.js"],
    goldSymbols: [],
    mustMention: ["manifest.json"],
    mustNotClaim: [],
    notes: "A Chrome MV3 side-panel extension for contributing to GitHub repos (issue briefs, PR briefs, a repo map, Ask grounded in the repo's code). It starts from extension/manifest.json: side_panel default_path panel/sidepanel.html (which loads the shared scripts then panel/sidepanel.js), background.service_worker background.js (the page guide), a content script (content.js) on github.com, and options/options.html. No build step.",
  },
  {
    id: "repolyze-topic", repo: "repolyze", type: "topic-switch", set: "tune",
    history: [
      { role: "user", text: "How does the repo map find the files to draw?" },
      { role: "assistant", text: "The map is built by `buildImportGraph` in `extension/map/territory.js`. It starts from the entry points that `findEntryPoints` reads out of the manifests (package.json main and bin, pyproject scripts, manage.py, extension manifests), then crawls breadth-first: each file is read from raw GitHub, its imports are parsed with `parseImports` and resolved with `resolveImport`, and the new files are queued, about eight reads at a time, up to 300 files on a public repo. When the imports reach little of the code, it also reads the main code folders. The graph is stored per repo and reused until the tree changes." },
    ],
    turns: ["How does signing in with GitHub work?"],
    goldFiles: ["extension/panel/auth.js"],
    goldSymbols: [
      { file: "extension/panel/auth.js", name: "deviceFlowSignIn", lines: [64, 77] },
      { file: "extension/panel/auth.js", name: "pollDeviceToken", lines: [47, 59] },
      { file: "extension/panel/auth.js", name: "requestDeviceCode", lines: [36, 44] },
    ],
    mustMention: ["deviceFlowSignIn"],
    mustNotClaim: [],
    notes: "Unrelated to the map. OAuth device flow, no backend, no scopes (auth.js): requestDeviceCode (36) POSTs to github.com/login/device/code, the panel shows the user code and opens github.com/login/device, pollDeviceToken (47) polls login/oauth/access_token every interval (slow_down lengthens it), deviceFlowSignIn (64) runs the loop; startGitHubSignIn (126) wires it to the UI, validates the token and saves it; signOutOfGitHub (170).",
  },
  {
    id: "repolyze-unanswerable", repo: "repolyze", type: "unanswerable", set: "tune",
    turns: ["How does it store the code embeddings in its vector database?"],
    goldFiles: [], goldSymbols: [],
    absent: "There are no embeddings and no vector database. Retrieval is lexical at question time (queryTerms, rankCodeFiles, extractSnippets in shared/retrieval.js) plus the model picking files from a shortlist; nothing is indexed up front.",
    mustMention: [],
    mustNotClaim: ["Pinecone", "Chroma", "FAISS", "pgvector", "Weaviate", "text-embedding"],
    notes: "No embedding or vector store anywhere in extension/. The only stored data is chrome.storage.local (settings, chat history, cached GitHub responses, repo maps).",
  },
  {
    id: "repolyze-explain-territory", repo: "repolyze", type: "explain-file", set: "holdout",
    turns: ["@territory.js how does it work?"],
    goldFiles: ["extension/map/territory.js"],
    goldSymbols: [
      { file: "extension/map/territory.js", name: "buildImportGraph", lines: [492, 585] },
      { file: "extension/map/territory.js", name: "findEntryPoints", lines: [127, 163] },
      { file: "extension/map/territory.js", name: "readingPath", lines: [718, 775] },
      { file: "extension/map/territory.js", name: "rankCore", lines: [692, 711] },
    ],
    mustMention: ["buildImportGraph", "readingPath"],
    mustNotClaim: [],
    notes: "The repo map's logic: findEntryPoints (127) from manifests; buildImportGraph (492) crawls imports breadth-first from them (≤300 files public); loadRepoMap (603) reuses a stored map keyed by the tree SHA; rankCore (692) picks the most-imported files; readingPath (718) orders ≤6 files that explain how it runs; mapFocusContext (983) and parseAreaRoles (1025) serve Explain this map.",
  },
  {
    id: "repolyze-cross", repo: "repolyze", type: "cross-file", set: "holdout",
    turns: ["What happens when I click Explain it on the repo map card?"],
    goldFiles: ["extension/map/territory.js", "extension/panel/ask-focus.js"],
    goldSymbols: [
      { file: "extension/map/territory.js", name: "explainMap", lines: [1051, 1061] },
      { file: "extension/panel/ask-focus.js", name: "buildFocusedContext", lines: [120, 166] },
      { file: "extension/map/territory.js", name: "mapFocusContext", lines: [983, 1019] },
      { file: "extension/map/territory.js", name: "parseAreaRoles", lines: [1025, 1035] },
    ],
    mustMention: ["explainMap", "mapFocusContext"],
    mustNotClaim: [],
    notes: "explainMap (territory.js:1051) sets the chat focus to {kind: 'map'}, switches to Ask, fills 'Explain how this repo is organised and how it runs.' and calls handleChat (sidepanel.js); buildFocusedContext (ask-focus.js:120) sees kind 'map' and calls mapFocusContext (983): a <repo_map> summary plus the reading path's files; the answer streams, then parseAreaRoles (1025) reads the roles block and saveMapRoles (1043) stores them with the map. From the map tab the click goes by message to handleMapTabMessage (1165), which calls explainMap.",
  },

  // ── requests ──────────────────────────────────────────────────────────────
  {
    id: "requests-locate", repo: "requests", type: "locate", set: "tune",
    turns: ["Where are redirects followed?"],
    goldFiles: ["src/requests/sessions.py"],
    goldSymbols: [
      { file: "src/requests/sessions.py", name: "SessionRedirectMixin.resolve_redirects", lines: [186, 307] },
      { file: "src/requests/sessions.py", name: "SessionRedirectMixin.get_redirect_target", lines: [134, 152] },
    ],
    mustMention: ["resolve_redirects"],
    mustNotClaim: [],
    notes: "SessionRedirectMixin.resolve_redirects (sessions.py:186) loops while get_redirect_target (134) finds a Location, raises TooManyRedirects past max_redirects (216), rebuilds method/auth/proxies (rebuild_method, rebuild_auth 309) and sends again; Session.send (752) calls it when allow_redirects is true.",
  },
  {
    id: "requests-whole", repo: "requests", type: "whole-repo", set: "tune",
    turns: ["What does this project do and where does it start?"],
    goldFiles: ["src/requests/__init__.py", "src/requests/api.py"],
    goldSymbols: [],
    mustMention: [],
    mustNotClaim: [],
    notes: "Requests is a Python HTTP library. It's a library, not an app: the public API is re-exported from src/requests/__init__.py (get/post/... from api.py, Session from sessions.py, Request/Response from models.py). A call starts in api.py (request 24 → Session.request), then sessions.py and adapters.py (urllib3 underneath). Naming Session is optional: the question asks where it starts.",
  },
  {
    id: "requests-unanswerable", repo: "requests", type: "unanswerable", set: "tune",
    turns: ["How does requests negotiate HTTP/2 with the server?"],
    goldFiles: [], goldSymbols: [],
    absent: "Requests has no HTTP/2 support; it speaks HTTP/1.1 through urllib3's connection pools (HTTPAdapter). No h2/http2 code exists in src/requests.",
    mustMention: [],
    mustNotClaim: ["h2", "hyper", "HTTP2Adapter", "ALPN"],
    notes: "A search for http2/HTTP/2/h2 in src/requests finds nothing.",
  },
  {
    id: "requests-topic", repo: "requests", type: "topic-switch", set: "holdout",
    history: [
      { role: "user", text: "How are cookies kept between requests in a Session?" },
      { role: "assistant", text: "A `Session` keeps a cookie jar in `self.cookies`, created empty with `cookiejar_from_dict` when the session starts. Every request merges the session's cookies with the request's own through `merge_cookies` while it is prepared. After each response, `extract_cookies_to_jar` copies the Set-Cookie headers from the raw response into the jar, and the redirect loop does the same for every hop, so the next request on the same session sends them back automatically. The jar is a `RequestsCookieJar` from `cookies.py`, which behaves like a dict." },
    ],
    turns: ["How does Digest authentication work?"],
    goldFiles: ["src/requests/auth.py"],
    goldSymbols: [
      { file: "src/requests/auth.py", name: "HTTPDigestAuth.build_digest_header", lines: [157, 266] },
      { file: "src/requests/auth.py", name: "HTTPDigestAuth.handle_401", lines: [273, 319] },
    ],
    mustMention: ["HTTPDigestAuth", "handle_401"],
    mustNotClaim: [],
    notes: "Unrelated to cookies. HTTPDigestAuth (auth.py:124): __call__ (321) registers handle_401 as a response hook; on a 401 with a Digest challenge, handle_401 (273) parses WWW-Authenticate, builds the Authorization header with build_digest_header (157: MD5/SHA hashes of user:realm:password and method:path, nonce count, cnonce, qop) and resends; per-thread state (init_per_thread_state 147).",
  },
  {
    id: "requests-explain-utils", repo: "requests", type: "explain-file", set: "holdout",
    turns: ["@src/requests/utils.py how does it work?"],
    goldFiles: ["src/requests/utils.py"],
    goldSymbols: [
      { file: "src/requests/utils.py", name: "get_environ_proxies", lines: [873, 882] },
      { file: "src/requests/utils.py", name: "should_bypass_proxies", lines: [810, 870] },
      { file: "src/requests/utils.py", name: "get_netrc_auth", lines: [231, 280] },
    ],
    mustMention: ["get_netrc_auth", "should_bypass_proxies"],
    mustNotClaim: [],
    notes: "A grab-bag of helpers used by sessions and models, not one flow: credentials from .netrc (get_netrc_auth 231), proxy selection from the environment (should_bypass_proxies 810 honouring no_proxy, get_environ_proxies 873), URL quoting (requote_uri), header and encoding helpers, CA bundle lookup. Named with the full path because tests/utils.py also exists.",
  },

  // ── fastapi ───────────────────────────────────────────────────────────────
  {
    id: "fastapi-locate", repo: "fastapi", type: "locate", set: "tune",
    turns: ["Where are request validation errors turned into the 422 response?"],
    goldFiles: ["fastapi/exception_handlers.py"],
    goldSymbols: [{ file: "fastapi/exception_handlers.py", name: "request_validation_exception_handler", lines: [20, 26] }],
    mustMention: ["request_validation_exception_handler"],
    mustNotClaim: [],
    notes: "request_validation_exception_handler (exception_handlers.py:20) returns a JSONResponse with status 422 and the jsonable_encoder'ed errors; FastAPI registers it for RequestValidationError in __init__ (applications.py:1031, exception_handlers.setdefault) and build_middleware_stack (1061) wires the handlers into ExceptionMiddleware. The error itself is raised in routing.py's request handler when solve_dependencies returns errors.",
  },
  {
    id: "fastapi-explain-oauth2", repo: "fastapi", type: "explain-file", set: "tune",
    turns: ["@oauth2.py how does it work?"],
    goldFiles: ["fastapi/security/oauth2.py"],
    goldSymbols: [
      { file: "fastapi/security/oauth2.py", name: "OAuth2PasswordBearer.__call__", lines: [536, 544] },
      { file: "fastapi/security/oauth2.py", name: "OAuth2PasswordBearer", lines: [433, 544] },
    ],
    mustMention: ["OAuth2PasswordBearer", "OAuth2PasswordRequestForm"],
    mustNotClaim: [],
    notes: "Security dependencies for OAuth2: OAuth2PasswordRequestForm (14) collects username/password/scope from a form; OAuth2 (330) is the base that records the OpenAPI flows; OAuth2PasswordBearer (433) declares the tokenUrl, and its __call__ (536) reads the Authorization header, checks the Bearer scheme and returns the token (or raises 401 when auto_error). OAuth2AuthorizationCodeBearer and SecurityScopes are also here. It doesn't validate tokens; the app does.",
  },
  {
    id: "fastapi-topic", repo: "fastapi", type: "topic-switch", set: "tune",
    history: [
      { role: "user", text: "How does FastAPI generate the OpenAPI schema?" },
      { role: "assistant", text: "The schema is built by `get_openapi` in `fastapi/openapi/utils.py`. `FastAPI.openapi()` in `applications.py` calls it once with the app's title, version and routes, and caches the result on the app. `get_openapi` walks every route, collects each path operation's parameters, request body and responses from the dependencies FastAPI already analysed, and turns the Pydantic models into JSON Schema definitions under components. The `/openapi.json` route and the docs pages added in `setup()` serve that cached dictionary." },
    ],
    turns: ["How do background tasks run after the response is sent?"],
    goldFiles: ["fastapi/background.py", "fastapi/routing.py"],
    goldSymbols: [{ file: "fastapi/background.py", name: "BackgroundTasks.add_task", lines: [41, 62] }],
    mustMention: ["BackgroundTasks"],
    mustNotClaim: [],
    notes: "Unrelated to OpenAPI. BackgroundTasks (background.py:12) subclasses Starlette's; a path operation declares a BackgroundTasks parameter, add_task (41) queues a function; the request handler attaches them to the response (routing.py:769, response.background = solved_result.background_tasks) and Starlette runs them (BackgroundTasks.__call__, background.py:64) after the response body is sent. routing.py is what ties them to the response, so it must be read; add_task only queues, so naming it is optional.",
  },
  {
    id: "fastapi-cross", repo: "fastapi", type: "cross-file", set: "holdout",
    turns: ["How does a path operation function get its parameters from the request?"],
    goldFiles: ["fastapi/routing.py", "fastapi/dependencies/utils.py"],
    goldSymbols: [
      { file: "fastapi/dependencies/utils.py", name: "solve_dependencies", lines: [671, 829] },
      { file: "fastapi/dependencies/utils.py", name: "request_params_to_args", lines: [979, 1008] },
      { file: "fastapi/routing.py", name: "run_endpoint_function", lines: [372, 385] },
    ],
    mustMention: ["solve_dependencies", "get_request_handler"],
    mustNotClaim: [],
    notes: "When a route is added, the function's signature is analysed into a Dependant (dependencies/utils.py get_dependant). Per request, get_request_handler's inner app (routing.py:406) reads the body, then solve_dependencies (671) resolves sub-dependencies and extracts path/query/header/cookie params with request_params_to_args (979) and the body with request_body_to_args (1204), validating with Pydantic; errors raise RequestValidationError; otherwise run_endpoint_function (372) calls the function with the values.",
  },
  {
    id: "fastapi-unanswerable", repo: "fastapi", type: "unanswerable", set: "holdout",
    turns: ["How does FastAPI's built-in ORM map models to database tables?"],
    goldFiles: [], goldSymbols: [],
    absent: "FastAPI has no ORM or database layer. Models are Pydantic models for validation and serialization; databases are left to the app (the docs point to SQLModel/SQLAlchemy).",
    mustMention: [],
    mustNotClaim: ["fastapi.orm", "fastapi.db", "declarative_base"],
    notes: "No ORM code in fastapi/: the only 'sqlalchemy' is the sqlalchemy_safe flag in jsonable_encoder (encoders.py).",
  },

  // ── EvalAI ────────────────────────────────────────────────────────────────
  {
    id: "evalai-cross", repo: "evalai", type: "cross-file", set: "tune",
    turns: ["What happens between a participant uploading a submission and it being queued for evaluation?"],
    goldFiles: ["apps/jobs/views.py", "apps/jobs/sender.py"],
    goldSymbols: [
      { file: "apps/jobs/views.py", name: "challenge_submission", lines: [149, 449] },
      { file: "apps/jobs/sender.py", name: "publish_submission_message", lines: [15, 113] },
    ],
    mustMention: ["challenge_submission", "publish_submission_message"],
    mustNotClaim: [],
    notes: "challenge_submission (apps/jobs/views.py:149, POST) checks the challenge and phase exist and are active, the participant team, submission limits and file, saves the Submission through its serializer (430), builds a message with challenge_pk/phase_pk/submission_pk and calls publish_submission_message (sender.py:15, 439), which sends it to the challenge's SQS queue (FIFO group per phase and team); then trigger_eks_node_autoscale. Two other routes end in publish_submission_message too: a file_url submission goes through the Celery task download_file_and_publish_submission_message (tasks.py:24), and a presigned upload is queued by send_submission_message (views.py:3254). The worker picks it up (scripts/workers/submission_worker.py).",
  },
  {
    id: "evalai-whole", repo: "evalai", type: "whole-repo", set: "tune",
    turns: ["What does this project do and where does it start?"],
    goldFiles: ["evalai/urls.py"],
    goldSymbols: [],
    mustMention: ["Django"],
    mustNotClaim: [],
    notes: "EvalAI is an open-source platform for hosting and evaluating AI challenges: hosts create challenges and phases, participants submit, workers run the challenge's evaluation script and fill leaderboards. Backend: Django (manage.py, DJANGO_SETTINGS_MODULE=settings; URLs in evalai/urls.py; apps in apps/: challenges, jobs, participants, hosts, accounts…), Celery (evalai/celery.py), submission workers in scripts/workers/, an AngularJS frontend in frontend/. Either start point is right: manage.py (the command line) or evalai/wsgi.py (what uWSGI serves, docker/prod/django/uwsgi.ini:7), so neither is required.",
  },
  {
    id: "evalai-unanswerable", repo: "evalai", type: "unanswerable", set: "tune",
    turns: ["How does EvalAI's GraphQL API resolve challenge queries?"],
    goldFiles: [], goldSymbols: [],
    absent: "EvalAI has no GraphQL API. Its API is REST, built with Django REST Framework (@api_view views in apps/*/views.py, routes in apps/*/urls.py).",
    mustMention: [],
    mustNotClaim: ["graphene", "strawberry", "DjangoObjectType"],
    notes: "No 'graphql' anywhere in apps/, evalai/, scripts/ or settings/.",
  },
  {
    id: "evalai-locate", repo: "evalai", type: "locate", set: "holdout",
    turns: ["Where is a challenge phase's leaderboard sorted so each team appears only once?"],
    goldFiles: ["apps/jobs/utils.py"],
    goldSymbols: [{ file: "apps/jobs/utils.py", name: "calculate_distinct_sorted_leaderboard_data", lines: [310, 576] }],
    mustMention: ["calculate_distinct_sorted_leaderboard_data"],
    mustNotClaim: [],
    notes: "calculate_distinct_sorted_leaderboard_data (apps/jobs/utils.py:310) sorts entries by the default ordering metric and keeps each team's best entry; the leaderboard view (apps/jobs/views.py:632) calls it and paginates.",
  },
  {
    id: "evalai-explain-aws", repo: "evalai", type: "explain-file", set: "holdout",
    turns: ["@apps/challenges/aws_utils.py how does it work?"],
    goldFiles: ["apps/challenges/aws_utils.py"],
    goldSymbols: [
      { file: "apps/challenges/aws_utils.py", name: "start_workers", lines: [2067, 2117] },
      { file: "apps/challenges/aws_utils.py", name: "create_service_by_challenge_pk", lines: [1336, 1428] },
      { file: "apps/challenges/aws_utils.py", name: "register_task_def_by_challenge_pk", lines: [1125, 1178] },
      { file: "apps/challenges/aws_utils.py", name: "service_manager", lines: [1669, 1715] },
    ],
    mustMention: ["start_workers", "register_task_def_by_challenge_pk"],
    mustNotClaim: [],
    notes: "Manages each challenge's evaluation workers on AWS ECS (Fargate/EC2) and EKS: register_task_def_by_challenge_pk (1125) registers a task definition for the challenge's worker image (build_task_definition_dict 325), create_service_by_challenge_pk (1336) creates the ECS service, service_manager (1669) creates or updates it, start_workers/stop_workers/scale_workers (2067, 2120, 2169) act on admin querysets; also auto scaling, cleanup schedules, EC2 instances and log groups. Named with the full path because apps/jobs/aws_utils.py also exists.",
  },

  // ── gemini-cli ────────────────────────────────────────────────────────────
  {
    id: "gemini-locate", repo: "gemini-cli", type: "locate", set: "tune",
    turns: ["Where are .geminiignore patterns applied when deciding which files the tools can see?"],
    goldFiles: ["packages/core/src/services/fileDiscoveryService.ts"],
    goldSymbols: [
      { file: "packages/core/src/services/fileDiscoveryService.ts", name: "initFilters", lines: [82, 122] },
      { file: "packages/core/src/services/fileDiscoveryService.ts", name: "filterFiles", lines: [204, 210] },
    ],
    mustMention: ["FileDiscoveryService"],
    mustNotClaim: [],
    notes: "FileDiscoveryService (services/fileDiscoveryService.ts:39): initFilters (82) builds a GitIgnoreParser for .gitignore, an IgnoreFileParser for GEMINI_IGNORE_FILE_NAME (.geminiignore) and custom ignore files, combined into one filter; filterFiles (204) and getIgnoredPaths (127) apply it. Tools such as read-many-files, glob, ls, read-file and ripGrep consult it; grep.ts (the fallback without ripgrep) does not. FileExclusions (utils/ignorePatterns.ts) is a separate list that never reads .geminiignore.",
  },
  {
    id: "gemini-explain-readfile", repo: "gemini-cli", type: "explain-file", set: "tune",
    turns: ["@read-file.ts how does it work?"],
    goldFiles: ["packages/core/src/tools/read-file.ts"],
    goldSymbols: [
      { file: "packages/core/src/tools/read-file.ts", name: "ReadFileToolInvocation.execute", lines: [125, 241] },
      { file: "packages/core/src/tools/read-file.ts", name: "ReadFileTool", lines: [247, 342] },
    ],
    mustMention: ["ReadFileTool", "processSingleFileContent"],
    mustNotClaim: [],
    notes: "The read_file tool. ReadFileTool (247) declares it, its schema (getSchema 339) and parameter validation; ReadFileToolInvocation.execute (125) resolves and sanitises the path inside the workspace, then calls processSingleFileContent (158; utils) to read text with optional line ranges, or images/PDFs as inline data, and returns the content plus a display summary.",
  },
  {
    id: "gemini-cross", repo: "gemini-cli", type: "cross-file", set: "tune",
    turns: ["How does a tool call requested by the model get executed?"],
    goldFiles: ["packages/core/src/scheduler/scheduler.ts", "packages/core/src/scheduler/tool-executor.ts"],
    goldSymbols: [
      { file: "packages/core/src/scheduler/scheduler.ts", name: "Scheduler.schedule", lines: [263, 291] },
      { file: "packages/core/src/scheduler/scheduler.ts", name: "Scheduler._execute", lines: [818, 1049] },
      { file: "packages/core/src/scheduler/tool-executor.ts", name: "ToolExecutor.execute", lines: [66, 208] },
    ],
    mustMention: ["Scheduler", "ToolExecutor"],
    mustNotClaim: [],
    notes: "The model's function calls become ToolCallRequestInfo; Scheduler.schedule (scheduler.ts:263) queues them; the scheduler looks up each tool in the registry, builds the invocation, applies policy and asks for confirmation when needed (scheduler/confirmation.ts, policy.ts), then _execute (818) runs it through ToolExecutor.execute (tool-executor.ts:66), which calls the invocation's execute with the abort signal, streams output and returns a CompletedToolCall whose response is sent back to the model.",
  },
  {
    id: "gemini-topic", repo: "gemini-cli", type: "topic-switch", set: "holdout",
    history: [
      { role: "user", text: "How does the grep tool search files?" },
      { role: "assistant", text: "The grep tool lives in `packages/core/src/tools/grep.ts`. `GrepTool` declares it, and each call runs a `GrepToolInvocation`, whose `execute` resolves the search path and formats the matches. The search itself is in `performGrepSearch`, which tries three strategies in order: `git grep` when the folder is a git repository and git is installed, then the system `grep` command, and finally a JavaScript fallback that walks the files with `globStream` and tests each line against the regular expression. Output lines are parsed by `parseGrepLine`." },
    ],
    turns: ["How are MCP servers connected when the CLI starts?"],
    goldFiles: ["packages/core/src/tools/mcp-client-manager.ts", "packages/core/src/tools/mcp-client.ts"],
    goldSymbols: [
      { file: "packages/core/src/tools/mcp-client-manager.ts", name: "McpClientManager.startConfiguredMcpServers", lines: [575, 617] },
      { file: "packages/core/src/tools/mcp-client-manager.ts", name: "McpClientManager.maybeDiscoverMcpServer", lines: [375, 561] },
      { file: "packages/core/src/tools/mcp-client.ts", name: "McpClient.connect", lines: [198, 236] },
    ],
    mustMention: ["McpClientManager", "startConfiguredMcpServers"],
    mustNotClaim: [],
    notes: "Unrelated to grep. McpClientManager.startConfiguredMcpServers (mcp-client-manager.ts:575) goes through the configured servers (settings and extensions) and calls maybeDiscoverMcpServer (375) for each allowed one, which creates an McpClient and connects it (McpClient.connect, mcp-client.ts:198; transport from createTransport 2459: stdio, SSE or streamable HTTP) and discovers its tools, prompts and resources into the registries (discoverTools 1452).",
  },
  {
    id: "gemini-whole", repo: "gemini-cli", type: "whole-repo", set: "holdout",
    turns: ["What does this project do and where does it start?"],
    goldFiles: ["packages/cli/index.ts", "packages/cli/src/gemini.tsx"],
    goldSymbols: [],
    mustMention: ["main"],
    mustNotClaim: [],
    notes: "Gemini CLI, an open-source AI agent for the terminal that uses Gemini models with built-in tools (files, shell, web fetch/search, MCP). A monorepo: packages/cli (the `gemini` bin, dist/index.js from packages/cli/index.ts, which relaunches itself if needed and calls main in packages/cli/src/gemini.tsx:469 — settings, auth, then the interactive Ink UI or non-interactive mode) and packages/core (the model client, tools, scheduler, services), plus a2a-server, sdk, vscode-ide-companion.",
  },
];
