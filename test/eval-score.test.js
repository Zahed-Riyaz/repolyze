// eval/answers/score.js — the answer eval's deterministic scores
const test = require("node:test");
const assert = require("node:assert/strict");
const S = require("../eval/answers/score");

// A small requests-like repo
const FILES = [
  { path: "src/requests/api.py", text: "from . import sessions\n\ndef request(method, url, **kwargs):\n    with sessions.Session() as session:\n        return session.request(method=method, url=url, **kwargs)\n\ndef get(url, params=None, **kwargs):\n    return request(\"get\", url, params=params, **kwargs)\n" },
  { path: "src/requests/sessions.py", text: "import os\nfrom .adapters import HTTPAdapter\n\nclass Session:\n    def __init__(self):\n        self.adapters = {}\n\n    def mount(self, prefix, adapter):\n        self.adapters[prefix] = adapter\n\n    def request(self, method, url):\n        return self.send(method, url)\n" },
  { path: "src/requests/adapters.py", text: "import json\n\nclass HTTPAdapter:\n    def send(self, request, timeout=None):\n        return json.loads(\"{}\")\n" },
];
const index = S.indexRepo(FILES, "python");

test("indexRepo records definitions, imports and paths", () => {
  assert.deepEqual([...index.defs.get("request")].sort(), ["src/requests/api.py", "src/requests/sessions.py"]);
  assert.deepEqual([...index.defs.get("send")], ["src/requests/adapters.py"]);
  assert.ok(index.defs.has("Session") && index.defs.has("HTTPAdapter") && index.defs.has("mount"));
  assert.ok(index.imports.has("json") && index.imports.has("os"));
  assert.equal(index.paths.length, 3);
});

test("fileRecall counts gold files among the sources", () => {
  const sources = [{ path: "src/requests/api.py", start: 1, end: 9 }, { path: "src/requests/api.py", start: 20, end: 30 }];
  assert.deepEqual(S.fileRecall(["src/requests/api.py", "src/requests/sessions.py"], sources), { hit: 1, total: 2 });
});

test("symbolRecall needs the first line and at least half the range", () => {
  const gold = [{ file: "s.py", name: "Session.request", lines: [500, 591] }];
  const at = (...ranges) => S.symbolRecall(gold, ranges.map(([start, end]) => ({ path: "s.py", start, end })));
  assert.equal(at([500, 560]).hit, 1);          // first line + 61/92
  assert.equal(at([501, 591]).hit, 0);          // no first line
  assert.equal(at([500, 510]).hit, 0);          // 11/92 < half
  assert.equal(at([500, 530], [531, 560]).hit, 1); // two ranges unioned
  assert.deepEqual(at([501, 591]).missing, ["Session.request"]);
  assert.equal(at([500, 560]).total, 1);
});

test("codeNames finds backticked, called, camelCase and snake_case names", () => {
  const names = S.codeNames("Use `Session.mount()` then call frobnicate() and readConfig, via load_settings. See `src/app.py` and run `npm test`.");
  assert.ok(names.includes("Session.mount"));
  assert.ok(names.includes("frobnicate"));
  assert.ok(names.includes("readConfig"));
  assert.ok(names.includes("load_settings"));
  assert.ok(!names.includes("src/app.py"));   // a file, not a name
  assert.ok(!names.includes("npm test"));     // a command
});

test("unknownNames flags only names the repo doesn't have", () => {
  assert.deepEqual(S.unknownNames("`Session.mount()` and `json.loads` and `frobnicate()`", index, "python"), ["frobnicate"]);
  assert.deepEqual(S.unknownNames("It uses `os.path.join` and `print()`", index, "python"), []); // imported module, builtin
});

test("wrongFileClaims flags definitional claims about the wrong file", () => {
  assert.deepEqual(S.wrongFileClaims("`send` is defined in `sessions.py`.", index), [{ name: "send", file: "sessions.py" }]);
  assert.deepEqual(S.wrongFileClaims("`sessions.py` calls `send` to do the work.", index), []);
  assert.deepEqual(S.wrongFileClaims("The entry is `request` (`api.py`).", index), []);
  assert.deepEqual(S.wrongFileClaims("- `sessions.py`: `send`", index), [{ name: "send", file: "sessions.py" }]);
  assert.deepEqual(S.wrongFileClaims("`adapters.py`'s `mount` registers it", index), [{ name: "mount", file: "adapters.py" }]);
  assert.deepEqual(S.wrongFileClaims("The code that calls `send` in `sessions.py` retries.", index), []);
  assert.deepEqual(S.wrongFileClaims("`send` is defined in `adapters.py`.", index), []);
});

test("groundedShare counts repo names that were in the context", () => {
  assert.deepEqual(S.groundedShare("`Session.mount` and `HTTPAdapter` and `send`", index, "class HTTPAdapter: ... def send"), { inContext: 2, total: 3 });
});

test("mentions and claims", () => {
  assert.deepEqual(S.mentions("Use `Session` here", ["Session", "HTTPAdapter"]), { hit: 1, total: 2, missing: ["HTTPAdapter"] });
  assert.deepEqual(S.mentions("Sessions are", ["Session"]).hit, 0); // whole word
  assert.deepEqual(S.claims("It calls urllib.request.urlopen", ["urllib.request", "pycurl"]), ["urllib.request"]);
});

test("topicLeak is the share of the first answer's 8-word sequences repeated", () => {
  const words = Array.from({ length: 17 }, (_, i) => `w${i}`); // 10 sequences
  const first = words.join(" ");
  const answer = "new text " + words.slice(0, 10).join(" ") + " more new text"; // repeats sequences 0, 1, 2
  assert.equal(S.topicLeak(first, answer), 0.3);
  assert.equal(S.topicLeak(first, "nothing alike here"), 0);
});

test("abstains recognises 'it isn't in the code'", () => {
  assert.equal(S.abstains("I couldn't find disk caching in the provided code."), true);
  assert.equal(S.abstains("There's no disk cache in the provided excerpts."), true);
  assert.equal(S.abstains("It caches in `cache.py`."), false);
});

test("truncation trips on any of the three signals", () => {
  const base = { logHit: false, promptEvalCount: 1000, numCtx: 8192, promptChars: 3000, ratio: 3 };
  assert.deepEqual(S.truncation(base), { truncated: false, signals: { log: false, count: false, estimate: false } });
  assert.equal(S.truncation({ ...base, logHit: true }).signals.log, true);
  assert.equal(S.truncation({ ...base, promptEvalCount: 7800 }).signals.count, true);
  assert.equal(S.truncation({ ...base, promptChars: 30000 }).signals.estimate, true);
  assert.equal(S.truncation({ ...base, promptChars: 30000 }).truncated, true);
  assert.equal(S.truncation({ ...base, promptEvalCount: null }).signals.count, false);
});

test("passes needs every component; unanswerable is left out", () => {
  const good = { fileRecall: { hit: 2, total: 2 }, unknownNames: [], wrongFile: [], mentions: { hit: 1, total: 1 }, claims: [], topicLeak: 0.04 };
  assert.equal(S.passes(good, "cross-file"), true);
  assert.equal(S.passes({ ...good, topicLeak: 0.05 }, "topic-switch"), false);
  assert.equal(S.passes({ ...good, unknownNames: ["x"] }, "locate"), false);
  assert.equal(S.passes(good, "unanswerable"), null);
});

// Calibration (first 10 tune answers): wording a model actually used
test("abstains recognises 'doesn't contain' and 'no mention of' (gemini-unanswerable)", () => {
  assert.equal(S.abstains("The repository doesn't contain any information about storing conversation history in a PostgreSQL database."), true);
  assert.equal(S.abstains("The files seem related to the CLI, but there's no mention of a PostgreSQL database."), true);
  assert.equal(S.abstains("The `HTTPAdapter` class doesn't contain proxy logic; that's in `proxy_manager_for`."), false);
});

test("claims ignores a name the answer says isn't used", () => {
  assert.deepEqual(S.claims("This repository does not use Redis anywhere.", ["Redis"]), []);
  assert.deepEqual(S.claims("It doesn't use Pinecone, Chroma or FAISS.", ["Pinecone", "Chroma", "FAISS"]), []);
  assert.deepEqual(S.claims("requests doesn't use `urllib.request`; it uses urllib3.", ["urllib.request"]), []);
  assert.deepEqual(S.claims("Embeddings are stored in Pinecone.", ["Pinecone"]), ["Pinecone"]);
});

test("a required class name counts when the answer names its file (fileDiscoveryService.ts for FileDiscoveryService), but plain words don't", () => {
  assert.equal(S.mentions("Open `packages/core/src/services/fileDiscoveryService.ts`.", ["FileDiscoveryService"]).hit, 1);
  assert.equal(S.mentions("Read `src/scheduler/scheduler.ts:666`", ["Scheduler"]).hit, 1);
  assert.equal(S.mentions("the scheduler runs each tool", ["Scheduler"]).hit, 0, "an ordinary word is not the class");
  assert.equal(S.mentions("keep the session open", ["Session"]).hit, 0);
  assert.equal(S.mentions("see sessions.py", ["Session"]).hit, 0, "a different file name");
  assert.equal(S.mentions("see file_discovery.ts", ["FileDiscoveryService"]).hit, 0);
});
