// retrieval.js: ranking files, picking, snippets, context packing, chat context
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { loadPanel, plain } = require("./helpers/panel");
const { githubMock, sseReply, json } = require("./helpers/github-mock");

const pure = loadPanel().fn;

// ── Pure helpers ─────────────────────────────────────────────────────────────
test("queryTerms keeps identifiers whole and split; drops plain stopwords; stems plurals", () => {
  assert.deepEqual(plain(pure.queryTerms("How does handleRepoRefresh parse the URLs?")),
    ["handlereporefresh", "handle", "repo", "refresh", "parse", "url"]);
  assert.deepEqual(plain(pure.queryTerms("load_repo_data")), ["loadrepodata", "load", "repo", "data"]);
  assert.deepEqual(plain(pure.queryTerms("what does the repo do")), []);
});

test("rankCodeFiles: file-name hits first; tests demoted; vendor, lockfiles, huge files excluded", () => {
  const entries = [
    { path: "src/auth/session.ts", type: "blob", size: 900 },
    { path: "src/auth.ts", type: "blob", size: 900 },
    { path: "tests/auth.test.ts", type: "blob", size: 900 },
    { path: "node_modules/auth/index.js", type: "blob", size: 900 },
    { path: "package-lock.json", type: "blob", size: 900 },
    { path: "src/huge_auth.js", type: "blob", size: 5_000_000 },
    { path: "src/billing.ts", type: "blob", size: 900 },
    { path: "src", type: "tree", size: 0 },
  ];
  const ranked = pure.rankCodeFiles(entries, pure.queryTerms("how is the auth session handled"));
  const paths = ranked.map(r => r.path);
  assert.equal(paths[0], "src/auth/session.ts");
  assert.ok(paths.indexOf("src/auth.ts") < paths.indexOf("tests/auth.test.ts"));
  for (const p of ["node_modules/auth/index.js", "package-lock.json", "src/huge_auth.js", "src"]) assert.ok(!paths.includes(p), p);
});

test("parsePickedPaths tolerates fences and chatter, drops unknown paths, caps at 5", () => {
  const valid = new Set(["a.ts", "b.ts", "c.ts", "d.ts", "e.ts", "f.ts"]);
  assert.deepEqual(plain(pure.parsePickedPaths('Sure!\n```json\n["b.ts", "nope.ts", "a.ts"]\n```', valid)), ["b.ts", "a.ts"]);
  assert.equal(pure.parsePickedPaths(JSON.stringify([...valid]), valid).length, 5);
  assert.deepEqual(plain(pure.parsePickedPaths("[]", valid)), []);
  assert.equal(pure.parsePickedPaths("I'd read a.ts", valid), null);
});

test("extractSnippets keeps small files whole", () => {
  assert.deepEqual(plain(pure.extractSnippets("a\nb\nc", ["x"], 1000, [], "a.py")), { ranges: [{ start: 1, end: 3 }], outline: null, outlineTrimmed: false });
});

test("extractSnippets keeps the head plus the matching definition, within budget", () => {
  const lines = Array.from({ length: 400 }, (_, i) => `line ${i + 1} filler text here`);
  lines[250] = "export function refreshToken(session) {";
  lines[252] = "  return session.refresh();";
  const ranges = plain(pure.extractSnippets(lines.join("\n"), pure.queryTerms("refresh token"), 3000).ranges);
  assert.equal(ranges[0].start, 1);
  assert.ok(ranges.some(r => r.start <= 251 && r.end >= 253), JSON.stringify(ranges));
  const chars = ranges.reduce((n, r) => n + lines.slice(r.start - 1, r.end).join("\n").length, 0);
  assert.ok(chars <= 3000, `over budget: ${chars}`);
});

// ── Outline chunking: large Python/JS/TS files ───────────────────────────────
// What a result costs: the outline plus each sent line with its "NNN| " prefix
const cost = (text, r) => { const lines = text.split("\n"); return (r.outline || "").length + r.ranges.reduce((n, x) => n + lines.slice(x.start - 1, x.end).reduce((m, l) => m + l.length + 6, 0), 0); };
const covers = (r, a, b = a) => r.ranges.some(x => x.start <= a && x.end >= b);
const fill = (n, f) => Array.from({ length: n }, (_, i) => f(i));

test("an unknown language gets today's ranges and no outline", () => {
  const lines = fill(400, i => `line ${i + 1} filler text here`);
  lines[250] = "func refreshToken(session) {";
  const text = lines.join("\n"), terms = pure.queryTerms("refresh token");
  assert.deepEqual(plain(pure.extractSnippets(text, terms, 3000, [], "auth/x.go")),
    { ranges: plain(pure.lineWindowSnippets(text, terms, 3000, [])), outline: null, outlineTrimmed: false });
});

test("a JS file with no functions or classes behaves as today", () => {
  const text = fill(400, i => `const value${i} = compute(${i}, "refresh");`).join("\n");
  const r = plain(pure.extractSnippets(text, ["refresh"], 3000, [], "src/values.js"));
  assert.deepEqual(r, { ranges: plain(pure.lineWindowSnippets(text, ["refresh"], 3000, [])), outline: null, outlineTrimmed: false });
});

test("a named function is sent whole, after the outline", () => {
  const text = [
    'import { a } from "a";',
    ...fill(298, i => `const filler${i} = "${"x".repeat(30)}";`),
    "export function refreshToken(session) {", ...fill(59, i => `  session.step${i}();`), "}",
    ...fill(60, k => `function helper${k}() {\n  return ${k};\n}`),
  ].join("\n");
  const r = plain(pure.extractSnippets(text, ["refresh", "token"], 6000, ["refreshtoken"], "src/auth.js"));
  assert.match(r.outline, /L 300-360  function refreshToken\(session\)/);
  assert.ok(covers(r, 300, 360), JSON.stringify(r.ranges));
  assert.deepEqual(r.ranges[0], { start: 1, end: 1 }, "the head: its imports");
  assert.ok(cost(text, r) <= 6000, `over budget: ${cost(text, r)}`);
});

test("a class the question names sends its header, constructor and method signatures, not their bodies", () => {
  const text = [
    ...fill(99, i => `const filler${i} = ${i};`),
    "class Store {", "  constructor() {", "    this.items = [];", "    this.size = 0;", "  }",
    "  get(key) {", ...fill(43, i => `    this.items.push(${i}); // look it up`), "  }",
    "  put(key, value) {", ...fill(48, i => `    this.items.push(${i}); // keep it`), "  }",
    "}",
    ...fill(200, i => `const after${i} = ${i};`),
  ].join("\n");
  const r = plain(pure.extractSnippets(text, ["store"], 4000, ["store"], "src/store.js"));
  assert.ok(covers(r, 100, 105), `header + constructor + get's signature: ${JSON.stringify(r.ranges)}`);
  assert.ok(covers(r, 150), "put's signature");
  assert.ok(!covers(r, 120) && !covers(r, 170), "no method bodies");
  assert.ok(cost(text, r) <= 4000);
});

test("an oversized named function sends its signature plus windows inside it", () => {
  const text = [
    ...fill(49, i => `const filler${i} = ${i};`),
    "function bigOne() {", ...fill(399, i => `  step${i}(); // filler text to take up room`), "}",
  ].join("\n");
  const r = plain(pure.extractSnippets(text, ["step3"], 3000, ["bigone"], "src/big.js"));
  assert.ok(covers(r, 50), "the signature");
  assert.ok(r.ranges.some(x => x.start > 51 && x.end < 450), `a window inside: ${JSON.stringify(r.ranges)}`);
  assert.ok(cost(text, r) <= 3000, `over budget: ${cost(text, r)}`);
});

test("a vague question gets the most-called functions, not the uncalled ones", () => {
  const body = (call) => fill(20, i => `  ${call && i === 0 ? "hub();" : `work(${i});`}`);
  const text = [
    ...fill(150, i => `const filler${i} = "${"x".repeat(40)}";`),
    "function hub() {", ...body(false), "}",
    "function first() {", ...body(true), "}",
    "function second() {", ...body(true), "}",
    "function lonely() {", ...body(false), "}",
  ].join("\n");
  const lines = text.split("\n");
  const at = (name) => lines.findIndex(l => l.startsWith(`function ${name}(`)) + 1;
  const r = plain(pure.extractSnippets(text, [], 4000, [], "src/app.js"));
  assert.ok(covers(r, at("hub"), at("hub") + 21), JSON.stringify(r.ranges));
  assert.ok(!covers(r, at("lonely") + 5), "an uncalled function isn't sent");
  assert.ok(cost(text, r) <= 4000);
});

test("a word and its stem count once in a name", () => {
  const body = fill(30, i => `  work(${i}); // some filler text`);
  const text = [...fill(150, i => `const filler${i} = "${"x".repeat(40)}";`),
    "function healthCheck() {", ...body, "}",
    "function issueList() {", ...body, "}"].join("\n");
  // Room for one function: both name one question word, so the earlier one wins
  const r = plain(pure.extractSnippets(text, ["issue", "issu", "health"], 3200, [], "src/h.js"));
  assert.ok(covers(r, 151, 182), JSON.stringify(r.ranges));
  assert.ok(!covers(r, 190), "issue + issu isn't two words");
});

test("the head keeps the header comment and imports; with neither, the first 25 lines", () => {
  const code = fill(300, i => `function f${i}() { return ${i}; }`);
  const withHead = ["// Auth helpers.", "// Tokens and sessions.", 'import a from "a";', 'import b from "b";', "", ...code].join("\n");
  assert.deepEqual(plain(pure.extractSnippets(withHead, ["zzz"], 3000, [], "src/a.js").ranges[0]), { start: 1, end: 4 });
  const bare = [...fill(40, i => `let v${i} = ${i};`), ...code].join("\n");
  assert.deepEqual(plain(pure.extractSnippets(bare, ["zzz"], 3000, [], "src/b.js").ranges[0]), { start: 1, end: 25 });
});

test("chat context: a large file's outline comes first, as its own part", async () => {
  const big = ['import { x } from "./x";', ...fill(400, i => `export function launch${i}(a) {\n  return runLaunchSequence(a, ${i});\n}`)].join("\n");
  const { panel } = repoPanel({ raw: { ...RAW, "src/launch/sequence.ts": big }, ai: async () => sseReply('["src/launch/sequence.ts"]') });
  const { context, outlines } = await panel.fn.buildChatContext({ owner: "o", repo: "r" }, "how does launch7 work", null);
  const o = context.indexOf("=== src/launch/sequence.ts (outline) ===");
  assert.ok(o >= 0, "outline part present");
  assert.ok(o < context.indexOf("=== src/launch/sequence.ts (lines"), "before the file's lines");
  assert.deepEqual(plain(outlines).map(x => x.path), ["src/launch/sequence.ts"]);
});

test("formatSnippet numbers lines from the range start", () => {
  assert.equal(pure.formatSnippet("src/x.ts", ["a", "b", "c", "d"], { start: 2, end: 3 }), "=== src/x.ts (lines 2-3) ===\n2| b\n3| c");
});

test("packContext orders by priority and trims the last part to fit the budget", () => {
  const out = pure.packContext([
    { label: "Tree", text: "t".repeat(3000), priority: 2 },
    { label: "code.ts (lines 1-9)", text: "c".repeat(2000), priority: 0 },
    { label: "README", text: "r".repeat(2000), priority: 1 },
  ], 5500);
  assert.ok(out.indexOf("code.ts") < out.indexOf("README") && out.indexOf("README") < out.indexOf("Tree"));
  assert.ok(out.length <= 5500, `too long: ${out.length}`);
  assert.ok(out.endsWith("…"));
});

test("sourceUrl builds blob links with line anchors", () => {
  const repo = { owner: "o", repo: "r" };
  assert.equal(pure.sourceUrl(repo, "main", "src/a b.ts", 3, 9), "https://github.com/o/r/blob/main/src/a%20b.ts#L3-L9");
  assert.equal(pure.sourceUrl(repo, "release/1.0", "x.ts"), "https://github.com/o/r/blob/release/1.0/x.ts");
});

// ── Against a mocked repo ────────────────────────────────────────────────────
const TREE = {
  tree: [
    "README.md", ".github/CONTRIBUTING.md", "package.json", ".github/workflows/lint.yml", ".github/workflows/test.yml",
    "src", "src/index.ts", "src/launch/sequence.ts", "src/launch/timer.ts", "tests/sequence.spec.ts",
  ].map(p => ({ path: p, type: p.includes(".") ? "blob" : "tree", size: 3000 })),
};
const SEQUENCE = Array.from({ length: 200 }, (_, i) => `// filler ${i + 1}`);
SEQUENCE[0] = "import { Timer } from './timer';";
SEQUENCE[120] = "export async function runLaunchSequence(config) {";
SEQUENCE[121] = "  const timer = new Timer(config.countdown);";
const RAW = {
  "README.md": "# Rocket\nLaunch toolkit.",
  ".github/CONTRIBUTING.md": "Run npm test before opening a PR.",
  "package.json": '{"scripts":{"test":"jest"}}',
  ".github/workflows/test.yml": "jobs:\n  test:\n    steps:\n      - run: npm test",
  "src/launch/sequence.ts": SEQUENCE.join("\n"),
  "src/launch/timer.ts": "export class Timer {}",
};

function repoPanel({ ai, raw = RAW, repoData = { default_branch: "main" }, routes = {} } = {}) {
  const gh = githubMock({ "": repoData, "/git/trees/HEAD?recursive=1": TREE, ...routes }, { raw, ai });
  const panel = loadPanel({ fetch: gh.fetch });
  panel.setRepo();
  panel.run(`aiProvider = "groq"; aiApiKey = "gsk_test"`);
  return { gh, panel };
}

test("repo context is found through the tree: no 404 probing, CONTRIBUTING in .github, test workflow preferred", async () => {
  const { gh, panel } = repoPanel();
  const ctx = (await panel.fn.getRepoContextParts()).map(p => `=== ${p.label} ===\n${p.text}`).join("\n\n");
  assert.match(ctx, /=== README ===\n# Rocket/);
  assert.match(ctx, /=== CONTRIBUTING ===\nRun npm test/);
  assert.match(ctx, /=== package\.json ===/);
  assert.match(ctx, /=== CI workflow \(\.github\/workflows\/test\.yml\) ===/);
  assert.match(ctx, /=== File tree ===/);
  assert.deepEqual(gh.apiCalls.sort(), ["", "/git/trees/HEAD?recursive=1"], "only metadata + tree cost API quota");
  assert.ok(gh.rawCalls.every(u => u.includes("/o/r/main/")), "raw reads use the default branch");
});

test("chat context: model picks files, relevant lines are read and cited as sources", async () => {
  let pickerPrompt = "", pickerBody = null;
  const { gh, panel } = repoPanel({
    ai: async (url, init) => {
      pickerBody = JSON.parse(init.body);
      pickerPrompt = pickerBody.messages.find(m => m.role === "user").content;
      return sseReply('["src/launch/sequence.ts", "src/launch/timer.ts", "made/up.ts"]');
    },
  });
  const statuses = [];
  const { context, sources, ref } = await panel.fn.buildChatContext(
    { owner: "o", repo: "r" }, "How does runLaunchSequence start the timer?", null, (s) => statuses.push(s));

  assert.equal(ref, "main");
  assert.ok(pickerPrompt.includes("src/launch/sequence.ts"), "shortlist is offered to the model");
  assert.equal(pickerBody.messages[0].role, "system", "picker instructions go in the system slot");
  assert.match(pickerBody.messages[0].content, /ONLY a JSON array/);
  assert.equal(pickerBody.temperature, 0, "file picking is deterministic");
  assert.ok(!pickerPrompt.includes("node_modules"));
  const files = [...new Set(plain(sources).map(s => s.path))];
  assert.deepEqual(files, ["src/launch/sequence.ts", "src/launch/timer.ts"], "made-up paths are ignored");
  assert.match(context, /121\| export async function runLaunchSequence/, "numbered lines around the match");
  assert.ok(context.indexOf("runLaunchSequence") < context.indexOf("=== README ==="), "code comes before README");
  assert.ok(statuses.some(s => s.startsWith("Reading sequence.ts")));
  assert.deepEqual(gh.apiCalls.sort(), ["", "/git/trees/HEAD?recursive=1"], "reading code costs no extra API quota");
});

test("chat context falls back to path matches when the picker fails", async () => {
  const { panel } = repoPanel({ ai: async () => new Response('{"error":{"message":"rate limited"}}', { status: 429 }) });
  const { sources } = await panel.fn.buildChatContext({ owner: "o", repo: "r" }, "how is the launch timer created?", null);
  const files = new Set(plain(sources).map(s => s.path));
  assert.ok(files.has("src/launch/timer.ts"), [...files].join(", "));
});

test("chat context reads no code when the model says the README is enough", async () => {
  const { panel } = repoPanel({ ai: async () => sseReply("[]") });
  const { context, sources } = await panel.fn.buildChatContext({ owner: "o", repo: "r" }, "What is this project?", null);
  assert.equal(sources.length, 0);
  assert.match(context, /=== README ===/);
});

test("chat context respects the provider's budget", async () => {
  const big = { ...RAW, "src/launch/sequence.ts": Array.from({ length: 5000 }, (_, i) => `const launch${i} = runLaunchSequence(${i});`).join("\n") };
  const { panel } = repoPanel({ raw: big, ai: async () => sseReply('["src/launch/sequence.ts"]') });
  const budget = panel.run("CONTEXT_BUDGET.groq");
  const { context } = await panel.fn.buildChatContext({ owner: "o", repo: "r" }, "runLaunchSequence", null);
  assert.ok(context.length <= budget, `${context.length} > ${budget}`);
});

test("private repos read files through the contents API instead of raw", async () => {
  const b64 = Buffer.from("export class Timer {}").toString("base64");
  const { gh, panel } = repoPanel({
    repoData: { default_branch: "main", private: true },
    routes: { "/contents/src/launch/timer.ts?ref=main": { content: b64 } },
  });
  assert.equal(await panel.fn.readRepoFile("src/launch/timer.ts"), "export class Timer {}");
  assert.equal(await panel.fn.readRepoFile("missing.ts"), null);
  assert.equal(gh.rawCalls.length, 0);
});

test("a rate-limited tree surfaces as a rate-limit error instead of an empty context", async () => {
  const { panel } = repoPanel({ routes: { "/git/trees/HEAD?recursive=1": json({ message: "API rate limit exceeded" }, {
    status: 403, headers: { "X-RateLimit-Remaining": "0", "X-RateLimit-Reset": String(Math.floor(Date.now() / 1000) + 600) } }) } });
  const err = await panel.fn.getRepoContextParts().catch(e => e);
  assert.equal(err.rateLimited, true);
});
