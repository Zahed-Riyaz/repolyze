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
  // An OpenAI-style stream, on a tight budget (14k characters) so long files have to be cut
  panel.run(`aiProvider = "openai"; aiApiKey = "sk-test"; CONTEXT_BUDGET.openai = 14000`);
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

test("when the picker says the README is enough, the entry point is still read: code is never skipped", async () => {
  const raw = { ...RAW, "src/index.ts": "export { runLaunchSequence } from './launch/sequence';" };
  const { panel } = repoPanel({ raw, ai: async () => sseReply("[]") });
  const { context, sources } = await panel.fn.buildChatContext({ owner: "o", repo: "r" }, "What is this project?", null);
  const files = [...new Set(plain(sources).map(s => s.path))];
  assert.deepEqual(files, ["src/index.ts", "package.json"], "the entry point and the manifest that names it; nothing matched by path");
  assert.equal(plain(sources)[0].via, "entry");
  assert.match(context, /=== README ===/, "the README still goes along");
});

test("an empty pick on a code question reads the entry point and the best path matches, never tests", async () => {
  const raw = { ...RAW, "src/index.ts": "export { runLaunchSequence } from './launch/sequence';" };
  const { panel } = repoPanel({ raw, ai: async () => sseReply("[]") });
  const { sources } = await panel.fn.buildChatContext({ owner: "o", repo: "r" }, "where is the launch timer created?", null);
  const files = new Set(plain(sources).map(s => s.path));
  assert.ok(files.has("src/index.ts"), [...files].join(", "));
  assert.ok(files.has("src/launch/timer.ts"), [...files].join(", "));
  assert.ok(![...files].some(f => f.startsWith("tests/")), [...files].join(", "));
});

test("the fallback's entry point comes from the manifest when there is one, like the repo map's", async () => {
  const raw = { ...RAW, "src/index.ts": "export {};", "package.json": '{"main":"src/launch/timer.ts","scripts":{"test":"jest"}}' };
  const { panel } = repoPanel({ raw, ai: async () => sseReply("[]") });
  const { sources } = await panel.fn.buildChatContext({ owner: "o", repo: "r" }, "What is this project?", null);
  const entry = plain(sources).find(s => s.via === "entry");
  assert.equal(entry?.path, "src/launch/timer.ts", "package.json main beats the shallowest index file");
});

test("the picker is told to choose entry points for general questions, not to skip code", () => {
  const { panel } = repoPanel();
  const system = panel.run("PICKER_SYSTEM");
  assert.doesNotMatch(system, /README is enough/);
  assert.match(system, /entry point/);
});

test("chat context respects the provider's budget", async () => {
  const big = { ...RAW, "src/launch/sequence.ts": Array.from({ length: 5000 }, (_, i) => `const launch${i} = runLaunchSequence(${i});`).join("\n") };
  const { panel } = repoPanel({ raw: big, ai: async () => sseReply('["src/launch/sequence.ts"]') });
  const budget = panel.fn.contextBudget();
  const { context } = await panel.fn.buildChatContext({ owner: "o", repo: "r" }, "runLaunchSequence", null);
  assert.ok(context.length <= budget, `${context.length} > ${budget}`);
});

// ── Sharing the code budget between files ────────────────────────────────────
test("allotShares: files that fit take their size, and what they leave goes to the files that are cut", () => {
  const f = (size, weight = 1) => ({ size, weight });
  assert.deepEqual(plain(pure.allotShares([f(100), f(200), f(300)], 9000)), [100, 200, 300]);
  assert.deepEqual(plain(pure.allotShares([f(500), f(50000), f(700)], 9000)), [500, 7800, 700]);
  // Two files still cut: the rest is split by weight (a followed file gets 0.6 of a chosen one's)
  assert.deepEqual(plain(pure.allotShares([f(1000), f(50000, 1), f(50000, 0.6)], 9000)), [1000, 5000, 3000]);
  // A file that only fits once a smaller one has passed its share on
  assert.deepEqual(plain(pure.allotShares([f(100), f(4000), f(50000)], 9000)), [100, 4000, 4900]);
  assert.deepEqual(plain(pure.allotShares([], 9000)), []);
  assert.deepEqual(plain(pure.allotShares([f(50000), f(50000)], 0)), [0, 0]);
});

test("allotShares never hands out more than the budget, and is the same every time", () => {
  const files = [3000, 90000, 12, 45000, 8000, 700, 20000].map((size, i) => ({ size, weight: i % 2 ? 0.6 : 1 }));
  for (const budget of [8400, 12000, 24000, 28800]) {
    const shares = plain(pure.allotShares(files, budget));
    assert.ok(shares.reduce((n, x) => n + x, 0) <= budget, `over ${budget}`);
    assert.ok(shares.every((x, i) => x <= files[i].size), "more than a file needs");
    assert.deepEqual(plain(pure.allotShares(files, budget)), shares);
  }
});

test("allotShares gives whole numbers for any input: an empty file, a negative budget, a weight of zero", () => {
  const f = (size, weight = 1) => ({ size, weight });
  assert.deepEqual(plain(pure.allotShares([f(0), f(1000)], 100)), [0, 100], "an empty file takes nothing");
  assert.deepEqual(plain(pure.allotShares([f(10)], -5)), [0]);
  for (const files of [[f(50, 0), f(50, 1)], [f(500, 0), f(500, 0)], [f(500, -1), f(500, NaN)], [f(500, undefined)]]) {
    const shares = plain(pure.allotShares(files, 60));
    assert.ok(shares.every(x => Number.isInteger(x) && x >= 0), JSON.stringify(shares));
    assert.ok(shares.reduce((n, x) => n + x, 0) <= 60, JSON.stringify(shares));
  }
});

// A 300-line file next to small ones, at each provider's budget: with equal shares
// it was cut though the small files left most of theirs unused
const MID = fill(300, i => `export function step${i}(input) { return input + ${i}; } // padding padding`).join("\n");
const MIXED_TREE = { tree: ["README.md", "src", "src/mid.ts", "src/a.ts", "src/b.ts", "src/c.ts"].map(p => ({ path: p, type: p.includes(".") ? "blob" : "tree", size: 3000 })) };
const MIXED_RAW = { "README.md": "# Rocket\nLaunch toolkit.", "src/mid.ts": MID, "src/a.ts": "export const a = 1;", "src/b.ts": "export const b = 2;", "src/c.ts": "export const c = 3;" };
for (const provider of ["openai", "gemini"]) {
  test(`chat context (${provider}): a mid-sized file read with small ones is sent whole, within the budget`, async () => {
    const { panel } = repoPanel({ raw: MIXED_RAW, routes: { "/git/trees/HEAD?recursive=1": MIXED_TREE } });
    panel.run(`aiProvider = ${JSON.stringify(provider)}; CONTEXT_BUDGET.openai = 40000`); // the real budgets
    const { context, sources } = await panel.fn.buildChatContext({ owner: "o", repo: "r" }, "how does it work?", null, () => {},
      { files: ["src/mid.ts", "src/a.ts", "src/b.ts", "src/c.ts"] });
    assert.deepEqual(plain(sources.filter(s => s.path === "src/mid.ts").map(s => [s.start, s.end])), [[1, 300]]);
    assert.ok(context.length <= panel.fn.contextBudget(), `${context.length} over the budget`);
  });
}

test("chat context: on a small budget the same file is still cut, and the context stays within it", async () => {
  const { panel } = repoPanel({ raw: MIXED_RAW, routes: { "/git/trees/HEAD?recursive=1": MIXED_TREE } }); // 14k
  const { context, sources } = await panel.fn.buildChatContext({ owner: "o", repo: "r" }, "how does it work?", null, () => {},
    { files: ["src/mid.ts", "src/a.ts", "src/b.ts", "src/c.ts"] });
  assert.ok(context.length <= panel.fn.contextBudget());
  assert.ok(sources.some(s => s.path === "src/a.ts"), "the small files are still sent");
});

test("chat context: room the docs don't need goes to code", async () => {
  // One 33k file, a two-line README: more than 60% of the budget is code
  const big = fill(600, i => `export function step${i}(input) { return input + ${i}; } // padding padding`).join("\n");
  const { panel } = repoPanel({ raw: { ...MIXED_RAW, "src/mid.ts": big }, routes: { "/git/trees/HEAD?recursive=1": MIXED_TREE } });
  panel.run(`aiProvider = "openai"`);
  const { context } = await panel.fn.buildChatContext({ owner: "o", repo: "r" }, "what does each step do?", null, () => {}, { files: ["src/mid.ts"] });
  const budget = panel.fn.contextBudget();
  // The file's outline and code used to stop at 60% of the budget
  assert.ok(context.length > budget * 0.8, `only ${context.length} of ${budget} used`);
  assert.ok(context.length <= budget);
});

// ── Long files: the model picks the functions ────────────────────────────────
// A 450-line Python file: handlers whose names share words with the question, and
// accept_entry — the one that does the work — whose name shares none
const HANDLERS = ["upload_report", "queue_report", "finish_upload", "list_queue", "clear_queue", "retry_upload"];
const LONG = [
  "import os", "",
  ...HANDLERS.flatMap(n => [`def ${n}(request):`, `    """Handles ${n.replace("_", " ")}."""`, ...fill(60, i => `    value_${i} = compute(request, ${i})  # upload queue step`), "    return value_0", ""]),
  "def accept_entry(request):", '    """Entry point for new work."""', ...fill(60, i => `    item_${i} = prepare(request, ${i})`), "    return publish(item_0)", "",
].join("\n");
const LONG_AT = LONG.split("\n").indexOf("def accept_entry(request):") + 1;
const LONG_TREE = { tree: ["README.md", "app", "app/views.py"].map(p => ({ path: p, type: p.includes(".") ? "blob" : "tree", size: 3000 })) };
const LONG_Q = "What happens between uploading a report and it being queued?";
function longPanel(ai) {
  const calls = [];
  const env = repoPanel({ raw: { "README.md": "# App", "app/views.py": LONG }, routes: { "/git/trees/HEAD?recursive=1": LONG_TREE },
    ai: async (url, init) => { const body = JSON.parse(init.body); calls.push(body); return ai(body, calls.length); } });
  return { ...env, calls };
}
const pickOf = (body) => body.messages.find(m => m.role === "user").content;
const numberOf = (prompt, name) => +prompt.split("\n").find(l => l.includes(` ${name}(`)).split(".")[0];

test("functionIndex numbers what long files define, file by file in code order: names and docs but no code, capped", () => {
  const entries = (path, text) => ({ path, entries: plain(pure.outline(text, path).entries) });
  const a = entries("a.py", 'class Store:\n    def save(self, row):\n        """Writes a row."""\n        return row\n\ndef load(path):\n    return path\n');
  const b = entries("b.py", "def run(job):\n    secret_body = 1\n    return job\n");
  const index = plain(pure.functionIndex([a, b]));
  assert.deepEqual(index.map(e => [e.n, e.path, e.name]), [[1, "a.py", "Store"], [2, "a.py", "save"], [3, "a.py", "load"], [4, "b.py", "run"]]);
  assert.match(index[1].line, /^method Store\.save\(self, row\) — Writes a row\.$/);
  assert.ok(!index.some(e => e.line.includes("secret_body")), "code is never listed");
  assert.equal(pure.functionIndex([a, b], { maxEntries: 2 }).length, 2);
  assert.ok(pure.functionIndex([a, b], { maxChars: 60 }).length < 4);
  assert.equal(pure.functionPickPrompt({ owner: "o", repo: "r" }, "q", null, index).match(/a\.py/g).length, 1, "each path is written once");
});

test("functionIndex: a file of many small classes can't crowd out the methods that do the work", () => {
  const entries = (path, text) => ({ path, entries: plain(pure.outline(text, path).entries) });
  const errors = entries("errors.py", Array.from({ length: 150 }, (_, i) => `class Problem${i}(Exception):\n    """Something specific went wrong, number ${i}."""\n`).join("\n"));
  const long = (name) => `    def ${name}(self, item):\n${"        self.count += 1\n".repeat(40)}`;
  const small = Array.from({ length: 80 }, (_, i) => `    def option_number_${i}(self):\n        return ${i}\n`).join("\n");
  const client = entries("client.py", `class Client:\n${small}\n${long("deliver")}`);
  const index = plain(pure.functionIndex([errors, client], { maxChars: 3000 }));
  assert.ok(index.some(e => e.name === "deliver"), "the long method is listed");
  assert.ok(index.some(e => e.path === "errors.py"), "every file is on the list");
  assert.ok(pure.functionPickPrompt({ owner: "o", repo: "r" }, "q", null, index).length < 3200);
  // A word from the question keeps a short function on the list too
  assert.ok(plain(pure.functionIndex([errors, client], { maxChars: 3000, terms: ["number_79"] })).some(e => e.name === "option_number_79"));
});

test("parseFunctionPicks keeps numbers on the list, in order, at most 8; tolerates fences and objects", () => {
  assert.deepEqual(plain(pure.parseFunctionPicks("```json\n[3, 1, 99, 3, 0, \"x\"]\n```", 5)), [3, 1]);
  assert.deepEqual(plain(pure.parseFunctionPicks('Here: [{"n": 2}, {"n": 4}]', 5)), [2, 4]);
  assert.equal(pure.parseFunctionPicks("[1,2,3,4,5,6,7,8,9,10]", 20).length, 8);
  assert.deepEqual(plain(pure.parseFunctionPicks("[]", 5)), []);
  assert.equal(pure.parseFunctionPicks("no idea", 5), null);
});

test("a long file: the function the model picks is sent though its name shares no word with the question", async () => {
  const { panel, calls } = longPanel((body) => sseReply(`[${numberOf(pickOf(body), "accept_entry")}]`));
  const { sources, context } = await panel.fn.buildChatContext({ owner: "o", repo: "r" }, LONG_Q, null, () => {}, { files: ["app/views.py"] });
  assert.equal(calls.length, 1);
  assert.ok(sources.some(s => s.start <= LONG_AT && s.end >= LONG_AT + 50), "accept_entry is sent");
  assert.ok(context.length <= panel.fn.contextBudget());
  // The request: instructions in the system slot, temperature 0, names only
  assert.equal(calls[0].temperature, 0);
  assert.match(calls[0].messages.find(m => m.role === "system").content, /ONLY a JSON array of up to 8 numbers/);
  assert.match(pickOf(calls[0]), /In app\/views\.py:\n[\s\S]*\d+\. function accept_entry\(request\) — Entry point for new work\./);
  assert.ok(!pickOf(calls[0]).includes("prepare(request"), "no code in the request");
  assert.ok(pickOf(calls[0]).length < 2000);
});

test("a failed, empty or unreadable pick sends exactly what the question's words choose", async () => {
  const ranges = async (ai, opts = {}) => {
    const { panel, calls } = longPanel(ai);
    const { sources } = await panel.fn.buildChatContext({ owner: "o", repo: "r" }, LONG_Q, null, () => {}, { files: ["app/views.py"], ...opts });
    return { ranges: plain(sources.map(s => [s.start, s.end])), calls: calls.length };
  };
  const off = await ranges(() => sseReply("[]"), { picker: false });
  assert.equal(off.calls, 0, "picker off: no request");
  assert.ok(!off.ranges.some(([a, b]) => a <= LONG_AT && b >= LONG_AT + 50), "word matching misses accept_entry");
  for (const ai of [() => sseReply("[]"), () => sseReply("I can't tell"), () => new Response("busy", { status: 429 })]) {
    assert.deepEqual((await ranges(ai)).ranges, off.ranges);
  }
});

test("no function pick when every file fits, or when the question names a function the file defines", async () => {
  const small = longPanel(() => sseReply("[1]"));
  small.panel.run(`CONTEXT_BUDGET.openai = 40000`); // the file fits whole
  await small.panel.fn.buildChatContext({ owner: "o", repo: "r" }, LONG_Q, null, () => {}, { files: ["app/views.py"] });
  assert.equal(small.calls.length, 0);
  const named = longPanel(() => sseReply("[1]"));
  const { sources } = await named.panel.fn.buildChatContext({ owner: "o", repo: "r" }, "what does accept_entry do?", null, () => {}, { files: ["app/views.py"] });
  assert.equal(named.calls.length, 0);
  assert.ok(sources.some(s => s.start <= LONG_AT && s.end >= LONG_AT + 50));
});

test("picked functions that can't all fit: the first pick wins", () => {
  const text = LONG, terms = pure.queryTerms("anything");
  const r = plain(pure.extractSnippets(text, terms, 9000, ["accept_entry", "upload_report"], "app/views.py"));
  assert.ok(r.ranges.some(x => x.start <= LONG_AT && x.end >= LONG_AT + 50), JSON.stringify(r.ranges));
});

test("a file that fits its share stays whole when functions are picked in a longer one", async () => {
  // Its text fits half the code budget; with line numbers counted it doesn't quite
  const SNUG = Array.from({ length: 32 }, (_, i) => `def step_${i}(x):\n${`    x += 1  # ${"-".repeat(28)}\n`.repeat(4)}    return x\n`).join("");
  const { panel, calls } = repoPanelWithSnug(SNUG);
  const { sources } = await panel.fn.buildChatContext({ owner: "o", repo: "r" }, LONG_Q, null, () => {}, { files: ["app/views.py", "app/snug.py"] });
  assert.equal(calls.length, 1);
  assert.deepEqual(plain(sources.filter(s => s.path === "app/snug.py").map(s => [s.start, s.end])), [[1, SNUG.split("\n").length]]);
});
function repoPanelWithSnug(snug) {
  const calls = [];
  const tree = { ...LONG_TREE, tree: [...LONG_TREE.tree, { type: "blob", path: "app/snug.py", size: snug.length }] };
  const env = repoPanel({ raw: { "README.md": "# App", "app/views.py": LONG, "app/snug.py": snug }, routes: { "/git/trees/HEAD?recursive=1": tree },
    ai: async (url, init) => { const body = JSON.parse(init.body); calls.push(body); return sseReply(`[${numberOf(pickOf(body), "accept_entry")}]`); } });
  return { ...env, calls };
}

test("sharesForPicks: the files being cut pool their shares and the picked functions are paid for first, in order", () => {
  const f = (size, weight = 1) => ({ size, weight });
  const files = [f(500), f(50000), f(50000), f(50000)];
  const shares = plain(pure.allotShares(files, 9500)); // [500, 3000, 3000, 3000]
  // A 4,000-character function picked in the second file: it gets that on top of an equal part of the rest
  assert.deepEqual(plain(pure.sharesForPicks(files, shares, [{ file: 1, cost: 4000 }])), [500, 5666, 1666, 1666]);
  // Picks beyond 70% of the pool are left to the usual cut (signature and windows); later ones that fit still count
  assert.deepEqual(plain(pure.sharesForPicks(files, shares, [{ file: 1, cost: 4000 }, { file: 2, cost: 5000 }, { file: 3, cost: 2000 }])),
    [500, 5000, 1000, 3000]);
  // No picks, a pick too big for the pool, or a pick in a file sent whole: nothing changes
  assert.deepEqual(plain(pure.sharesForPicks(files, shares, [])), shares);
  assert.deepEqual(plain(pure.sharesForPicks(files, shares, [{ file: 1, cost: 8000 }])), shares);
  assert.deepEqual(plain(pure.sharesForPicks(files, shares, [{ file: 0, cost: 100 }])), shares);
  for (const picks of [[{ file: 1, cost: 4000 }], [{ file: 2, cost: 6000 }, { file: 3, cost: 300 }]]) {
    assert.ok(plain(pure.sharesForPicks(files, shares, picks)).reduce((n, x) => n + x, 0) <= 9500, "never more than the budget");
  }
});

test("a picked function too big for an equal share is sent whole when its file is read with other long files", async () => {
  // Three long files on a 14k budget: equal shares can't hold accept_entry's 60 lines plus the outline
  const other = (name) => fill(40, i => `def ${name}_${i}(request):\n${fill(8, j => `    step_${j} = compute(request, ${j})  # upload queue`).join("\n")}\n    return step_0\n`).join("\n");
  const raw = { "README.md": "# App", "app/views.py": LONG, "app/jobs.py": other("job"), "app/tasks.py": other("task") };
  const tree = { tree: ["README.md", "app", ...Object.keys(raw).slice(1)].map(p => ({ path: p, type: p.includes(".") ? "blob" : "tree", size: 3000 })) };
  const run = async (reply) => {
    const { panel } = repoPanel({ raw, routes: { "/git/trees/HEAD?recursive=1": tree }, ai: async (url, init) => sseReply(reply(pickOf(JSON.parse(init.body)))) });
    const { sources, context } = await panel.fn.buildChatContext({ owner: "o", repo: "r" }, LONG_Q, null, () => {}, { files: ["app/views.py", "app/jobs.py", "app/tasks.py"] });
    assert.ok(context.length <= panel.fn.contextBudget());
    return sources.filter(s => s.path === "app/views.py").some(s => s.start <= LONG_AT && s.end >= LONG_AT + 61);
  };
  assert.equal(await run(() => "[]"), false, "without a pick it isn't sent");
  assert.equal(await run((prompt) => `[${numberOf(prompt, "accept_entry")}]`), true, "picked: sent whole");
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

// ── The picker's shortlist ──────────────────────────────────────────────────
const shortlistEntries = (paths) => paths.map((path, i) => ({ path, size: 2048, score: 10 - i * 0.1 }));

test("the picker's shortlist leaves out tests, migrations, docs and data files", () => {
  const { panel } = repoPanel();
  const ranked = shortlistEntries(["tests/test_views.py", "apps/hosts/migrations/0001_initial.py", "docs/guide.md", "config/settings.json",
    "packages/core/integration-tests/run.ts", "src/app/views.spec.ts", "apps/hosts/views.py"]);
  const list = plain(panel.fn.buildShortlist(ranked, { size: 10, question: "How is a user invited to a host team?" })).map(c => c.path);
  assert.deepEqual(list, ["apps/hosts/views.py"]);
});

test("the shortlist keeps tests, docs or config when the question asks about them", () => {
  const { panel } = repoPanel();
  const ranked = shortlistEntries(["tests/test_views.py", "docs/guide.md", "config/settings.json", "apps/hosts/views.py"]);
  const list = (q) => plain(panel.fn.buildShortlist(ranked, { size: 10, question: q })).map(c => c.path);
  assert.ok(list("Which test covers the invite flow?").includes("tests/test_views.py"));
  assert.ok(list("Where are the docs for invites?").includes("docs/guide.md"));
  assert.ok(list("Which config setting turns invites off?").includes("config/settings.json"));
});

test("the shortlist puts files carried from the last answer first and respects its size", () => {
  const { panel } = repoPanel();
  const ranked = shortlistEntries(["a.py", "b.py", "c.py", "d.py"]);
  const list = plain(panel.fn.buildShortlist(ranked, { size: 2, question: "q", carried: ["c.py"] })).map(c => c.path);
  assert.deepEqual(list, ["c.py", "a.py"]);
});

test("the picker isn't offered test files for an ordinary code question", async () => {
  let pickerPrompt = "";
  const { panel } = repoPanel({ ai: async (url, init) => {
    const body = JSON.parse(init.body);
    if (/ONLY a JSON array/.test(body.messages[0].content)) pickerPrompt = body.messages.at(-1).content;
    return sseReply('["src/launch/timer.ts"]');
  } });
  await panel.fn.buildChatContext({ owner: "o", repo: "r" }, "how is the launch sequence run?", null);
  assert.ok(pickerPrompt.includes("src/launch/sequence.ts"), pickerPrompt);
  assert.ok(!pickerPrompt.includes("tests/sequence.spec.ts"), "the spec file is left off the list");
});

test("files next to the best path matches join the shortlist, marked, even with no matching words", () => {
  const { panel } = repoPanel();
  const ranked = shortlistEntries(["src/scheduler/tool-executor.ts", "src/agents/local-executor.ts", "src/tools/tool-registry.ts",
    ...Array.from({ length: 20 }, (_, i) => `src/other/file${i}.ts`), "src/scheduler/scheduler.ts", "src/scheduler/tool-executor.test.ts"]);
  const list = plain(panel.fn.buildShortlist(ranked, { size: 6, question: "How is a tool call executed?" }));
  const sibling = list.find(c => c.path === "src/scheduler/scheduler.ts");
  assert.ok(sibling, list.map(c => c.path).join(", "));
  assert.equal(sibling.note, "next to tool-executor.ts");
  assert.ok(!list.some(c => c.path.endsWith(".test.ts")), "siblings skip the noise too");
  assert.equal(list.length, 6);
});

test("siblings are capped so one big folder can't take over the shortlist", () => {
  const { panel } = repoPanel();
  const ranked = shortlistEntries(["src/a/top.ts", ...Array.from({ length: 40 }, (_, i) => `src/z/f${i}.ts`), ...Array.from({ length: 40 }, (_, i) => `src/a/s${i}.ts`)]);
  const list = plain(panel.fn.buildShortlist(ranked, { size: 100, question: "q" }));
  assert.equal(list.filter(c => c.note).length, 15);
});

test("the picker sees why a file is on its list", () => {
  const { panel } = repoPanel();
  const prompt = panel.fn.filePickerPrompt({ owner: "o", repo: "r" }, "q", null,
    [{ path: "src/scheduler/scheduler.ts", size: 4096, note: "next to tool-executor.ts" }]);
  assert.match(prompt, /src\/scheduler\/scheduler\.ts \(4 KB\) — next to tool-executor\.ts/);
});

test("code-like words in a question: dotfile names, status codes and backticked words; not ordinary words", () => {
  const { panel } = repoPanel();
  const words = (q) => plain(panel.fn.codeLikeWords(q));
  assert.deepEqual(words("Where are .geminiignore patterns applied?"), ["geminiignore"]);
  assert.deepEqual(words("Where are validation errors turned into the 422 response?"), ["422"]);
  assert.deepEqual(words("What reads `launch_config`?"), ["launch_config"]);
  assert.deepEqual(words("How does signing in with GitHub work?"), []);
  assert.deepEqual(words("What happens in 2024 or v1.2?"), [], "years and versions aren't code");
});

test("files found by searching the code for such a word go first on the shortlist, marked", () => {
  const { panel } = repoPanel();
  const ranked = shortlistEntries(["src/a.ts", "src/b.ts", "src/services/discovery.ts"]);
  const list = plain(panel.fn.buildShortlist(ranked, { size: 10, question: "q",
    found: [{ path: "src/services/discovery.ts", note: "its code mentions geminiignore" }] }));
  assert.equal(list[0].path, "src/services/discovery.ts");
  assert.equal(list[0].note, "its code mentions geminiignore");
  assert.equal(list.filter(c => c.path === "src/services/discovery.ts").length, 1);
});

function searchPanel({ signedIn = true, search }) {
  const raw = { ...RAW, "src/launch/rc.ts": "export const RC = '.launchrc';" };
  const tree = { tree: [...TREE.tree, { path: "src/launch/rc.ts", type: "blob", size: 3000 }] };
  let pickerPrompt = "";
  const searches = [];
  const gh = githubMock({ "": { default_branch: "main" }, "/git/trees/HEAD?recursive=1": tree,
    "/search/code": (url) => { searches.push(new URL(url).searchParams.get("q")); return search(); } }, { raw, ai: async (url, init) => {
      const body = JSON.parse(init.body);
      if (/ONLY a JSON array/.test(body.messages[0].content)) pickerPrompt = body.messages.at(-1).content;
      return sseReply('["src/launch/rc.ts"]');
    } });
  const panel = loadPanel({ fetch: gh.fetch });
  panel.setRepo();
  panel.run(`aiProvider = "openai"; aiApiKey = "sk-test"`);
  if (signedIn) panel.setToken("tok");
  return { panel, searches, prompt: () => pickerPrompt };
}

test("signed in, a code-like word is searched once and the hits reach the picker, marked", async () => {
  const s = searchPanel({ search: () => json({ items: [{ path: "tests/rc.spec.ts" }, { path: "src/launch/rc.ts" }] }) });
  await s.panel.fn.buildChatContext({ owner: "o", repo: "r" }, "Where is .launchrc read?", null);
  assert.deepEqual(s.searches, ["launchrc repo:o/r"]);
  assert.match(s.prompt(), /src\/launch\/rc\.ts \(\d+ KB\) — its code mentions launchrc/);
  assert.doesNotMatch(s.prompt(), /tests\/rc\.spec\.ts/, "noise in the hits is dropped");
});

test("a failed search, a question with no code-like word, or being signed out adds nothing and doesn't break Ask", async () => {
  const limited = searchPanel({ search: () => json({ message: "rate limited" }, { status: 403 }) });
  const { sources } = await limited.panel.fn.buildChatContext({ owner: "o", repo: "r" }, "Where is .launchrc read?", null);
  assert.ok(plain(sources).some(x => x.path === "src/launch/rc.ts"), "the picker still answers");

  const plainQ = searchPanel({ search: () => json({ items: [] }) });
  await plainQ.panel.fn.buildChatContext({ owner: "o", repo: "r" }, "How is the launch timer created?", null);
  assert.deepEqual(plainQ.searches, []);

  const out = searchPanel({ signedIn: false, search: () => json({ items: [{ path: "src/launch/rc.ts" }] }) });
  await out.panel.fn.buildChatContext({ owner: "o", repo: "r" }, "Where is .launchrc read?", null);
  assert.deepEqual(out.searches, []);
});

test("the project's manifest is offered to the picker, marked, though data files otherwise aren't", () => {
  const { panel } = repoPanel();
  const ranked = shortlistEntries(["extension/background.js", "extension/panel/sidepanel.js"]);
  const list = plain(panel.fn.buildShortlist(ranked, { size: 10, question: "What does this project do?",
    manifests: [{ path: "extension/manifest.json", size: 2048 }] }));
  const m = list.find(c => c.path === "extension/manifest.json");
  assert.equal(m?.note, "the project's manifest");
});

test("in a real request, the root package.json is on the picker's list", async () => {
  let pickerPrompt = "";
  const { panel } = repoPanel({ ai: async (url, init) => {
    const body = JSON.parse(init.body);
    if (/ONLY a JSON array/.test(body.messages[0].content)) pickerPrompt = body.messages.at(-1).content;
    return sseReply('["src/launch/sequence.ts"]');
  } });
  await panel.fn.buildChatContext({ owner: "o", repo: "r" }, "What does this project do and where does it start?", null);
  assert.match(pickerPrompt, /^package\.json \(\d+ KB\) — the project's manifest$/m);
});

test("when the picker says the README is enough, the manifest that named the entry point is read too", async () => {
  const raw = { ...RAW, "src/index.ts": "export {};", "package.json": '{"main":"src/launch/timer.ts","scripts":{"test":"jest"}}' };
  const { panel } = repoPanel({ raw, ai: async () => sseReply("[]") });
  const { sources } = await panel.fn.buildChatContext({ owner: "o", repo: "r" }, "What is this project?", null);
  const files = [...new Set(plain(sources).map(s => s.path))];
  assert.ok(files.includes("package.json"), files.join(", "));
  assert.equal(plain(sources).find(s => s.path === "package.json").via, "entry");
});

// ── Key code: what the answer should be built around ─────────────────────────
const ADAPTERS = [
  "class HTTPAdapter:",
  "    def __init__(self):",
  "        self.pool = None",
  "",
  "    def send(self, request):",
  "        conn = self.get_connection(request)",
  "        raw = conn.urlopen(request)",
  "        return self.build_response(request, raw)",
  "",
  "    def get_connection(self, request):",
  "        return self.pool",
  "",
  "    def build_response(self, request, raw):",
  "        return self.make_headers(raw)",
  "",
  "    def make_headers(self, raw):",
  "        return dict(raw)",
  "",
  "    def close(self):",
  "        self.pool = None",
].join("\n");
const whole = (text) => [{ start: 1, end: text.split("\n").length }];

test("keyCode: explaining a whole file lists only what the model picked or the question names, never the file's name matches", () => {
  const terms = pure.queryTerms("@src/adapters.py how does the adapter work?");
  const file = (strong = []) => [{ path: "src/adapters.py", text: ADAPTERS, ranges: whole(ADAPTERS), strong }];
  assert.deepEqual(plain(pure.keyCode(file(), terms)), [], "'adapter' is the file's own name: no list");
  const picked = plain(pure.keyCode(file(["build_response", "send"]), terms));
  assert.deepEqual(picked.map(k => k.name), ["HTTPAdapter.build_response", "HTTPAdapter.send"]);
  assert.deepEqual(picked[1], { name: "HTTPAdapter.send", path: "src/adapters.py", line: 5 });
  assert.deepEqual(plain(pure.keyCode(file(["__init__"]), terms)), [], "constructors are left out even when named");
  const oauth = "class OAuth2:\n    pass\n\nclass PasswordForm:\n    pass";
  assert.deepEqual(plain(pure.keyCode([{ path: "security/oauth2.py", text: oauth, ranges: whole(oauth), strong: ["oauth2"] }], pure.queryTerms("@oauth2.py how does it work?"))), [],
    "naming the file isn't naming the class that shares its name");
});

test("keyCode: question words in names rank first, a strong name first of all, only what was sent counts, ≤ 6", () => {
  const text = ["def build_response(r):", "    return r", "", "def get_connection(p):", "    return p", "", "def response_hook(r):", "    return r"].join("\n");
  const terms = pure.queryTerms("how is the response built");
  const sent = (ranges, strong = []) => plain(pure.keyCode([{ path: "lib/http.py", text, ranges, strong }], terms)).map(k => k.name);
  assert.deepEqual(sent(whole(text)), ["build_response", "response_hook"]);
  assert.deepEqual(sent([{ start: 4, end: 8 }]), ["response_hook"], "build_response's definition wasn't sent");
  assert.equal(sent(whole(text), ["get_connection"])[0], "get_connection");
  const many = Array.from({ length: 10 }, (_, i) => `def response_${i}():\n    return ${i}\n`).join("\n");
  assert.equal(pure.keyCode([{ path: "m.py", text: many, ranges: whole(many) }], terms).length, 6);
  assert.deepEqual(plain(pure.keyCode([{ path: "README.md", text: "# response", ranges: [{ start: 1, end: 1 }] }], terms)), []);
});

test("keyCode: the repo's own name names everything in it, so it doesn't count; followed files weigh less", () => {
  const text = ["def request(m):", "    return m", "", "def merge_settings(a, b):", "    return a"].join("\n");
  const terms = pure.queryTerms("how does requests merge settings");
  assert.deepEqual(plain(pure.keyCode([{ path: "api.py", text, ranges: whole(text) }], terms, "requests")).map(k => k.name), ["merge_settings"]);
  const a = "def merge_settings(a):\n    return a", b = "def merge_defaults(a):\n    return a";
  const both = pure.keyCode([{ path: "b.py", text: b, ranges: whole(b), weight: 0.6 }, { path: "a.py", text: a, ranges: whole(a) }], terms);
  assert.deepEqual(plain(both).map(k => k.name), ["merge_settings", "merge_defaults"]);
});

test("buildChatContext returns the key code from what it sent", async () => {
  const gh = githubMock({ "": json({ default_branch: "main" }), "/git/trees/HEAD": json({ tree: [{ path: "src/adapters.py", type: "blob", size: ADAPTERS.length }] }) }, { raw: { "src/adapters.py": ADAPTERS } });
  const panel = loadPanel({ fetch: gh.fetch });
  const { key } = await panel.fn.buildChatContext({ owner: "o", repo: "r" }, "How does @src/adapters.py build the response?", null);
  assert.deepEqual(plain(key), [{ name: "HTTPAdapter.build_response", path: "src/adapters.py", line: 13 }]);
});

test("buildChatContext: a file the question names isn't a word to match in the other files read", async () => {
  const main = "from .models import OAuth2\n\ndef login(form):\n    return OAuth2(form)\n";
  const models = "class OAuth2:\n    def __init__(self, f):\n        self.f = f\n";
  const gh = githubMock({ "": json({ default_branch: "main" }), "/git/trees/HEAD": json({ tree: [
    { path: "pkg/oauth2.py", type: "blob", size: main.length }, { path: "pkg/models.py", type: "blob", size: models.length }] }) },
  { raw: { "pkg/oauth2.py": main, "pkg/models.py": models } });
  const panel = loadPanel({ fetch: gh.fetch });
  const { sources, key } = await panel.fn.buildChatContext({ owner: "o", repo: "r" }, "@pkg/oauth2.py how does it work?", null);
  assert.ok(plain(sources).some(s => s.path === "pkg/models.py"), "the import was followed");
  assert.deepEqual(plain(key), []);
});

// ── Re-ranking by what's inside ──────────────────────────────────────────────
const JOBS = [
  '"""Views for submissions and jobs."""',
  "def challenge_submission(request, challenge_id):",
  '    """A participant uploads a submission to a challenge phase."""',
  "    publish_submission_message(request.data)",
  "def leaderboard(request):",
  "    return []",
].join("\n");

test("contentScore: a question word in a function name 3, in a doc line or the header 2, each word once; filler doesn't count", () => {
  const terms = pure.queryTerms("What happens when a participant uploads a submission?");
  // submission: in a name (3); participant, upload: in a doc line (2 each); "happens" is filler
  assert.equal(pure.contentScore(JOBS, "apps/jobs/views.py", terms), 7);
  assert.equal(pure.contentScore("x = 1", "a.py", terms), 0);
  // Other languages: definition lines stand in for the outline
  assert.equal(pure.contentScore("func uploadSubmission() {}", "jobs.go", terms), 6);
});

test("rerankByContent: files whose code matches rise above files whose name only looks right; unread files keep their place after", () => {
  const ranked = [
    { path: "scripts/submission_worker.py", score: 3, size: 100 },
    { path: "apps/jobs/views.py", score: 0.5, size: 9000 },
    { path: "apps/other.py", score: 0.2, size: 100 },
  ];
  const files = [{ path: "scripts/submission_worker.py", text: "def main():\n    pass" }, { path: "apps/jobs/views.py", text: JOBS }];
  const out = plain(pure.rerankByContent(ranked, files, pure.queryTerms("a participant uploading a submission")));
  assert.deepEqual(out.map(r => r.path), ["apps/jobs/views.py", "scripts/submission_worker.py", "apps/other.py"]);
  assert.equal(out[2].content, undefined, "not read, not scored");
});

test("rerankPool: the best path matches, then the biggest code files of the folders the matches gather in (their migrations count as evidence)", () => {
  const ranked = [
    { path: "scripts/submission_worker.py", score: 3, size: 100 },
    { path: "apps/jobs/migrations/0001_submission.py", score: 3, size: 100 },
    { path: "apps/jobs/migrations/0002_submission_file.py", score: 3, size: 100 },
    { path: "apps/jobs/views.py", score: 0, size: 9000 },
    { path: "apps/jobs/urls.py", score: 0, size: 300 },
    { path: "apps/web/views.py", score: 0, size: 99999 },
  ];
  const wanted = (r) => !/migrations/.test(r.path);
  const pool = plain(pure.rerankPool(ranked, wanted, { size: 4, first: ["src/hit.py"] }));
  assert.deepEqual(pool, ["src/hit.py", "scripts/submission_worker.py", "apps/jobs/views.py", "apps/jobs/urls.py"]);
});

test("Ask: when the picker fails, a file whose name says nothing but whose code answers is read; a private repo reads fewer; nothing extra is read when it replies", async () => {
  const many = Array.from({ length: 30 }, (_, i) => `src/zz/mod${i}.py`);
  // Nothing in the name of views.py; its folder's migrations name submissions
  const tree = { tree: [...TREE.tree, { path: "apps/jobs/views.py", type: "blob", size: 9000 },
    { path: "apps/jobs/migrations/0001_submission_upload.py", type: "blob", size: 100 },
    ...many.map(path => ({ path, type: "blob", size: 100 }))] };
  const raw = { ...RAW, "apps/jobs/views.py": JOBS, ...Object.fromEntries(many.map(p => [p, "x = 1"])) };
  for (const [priv, replies] of [[false, false], [true, false], [false, true]]) {
    const gh = githubMock({ "": { default_branch: "main", private: priv }, "/git/trees/HEAD?recursive=1": tree,
      ...Object.fromEntries(Object.entries(raw).map(([p, text]) => [`/contents/${p}`, { content: Buffer.from(text).toString("base64"), encoding: "base64" }])),
    }, { raw, ai: async () => (replies ? sseReply('["apps/jobs/views.py"]') : new Response("busy", { status: 503 })) });
    const panel = loadPanel({ fetch: gh.fetch });
    panel.setRepo();
    panel.run(`aiProvider = "openai"; aiApiKey = "sk-test"`);
    if (priv) panel.setToken("tok");
    const { sources } = await panel.fn.buildChatContext({ owner: "o", repo: "r" }, "What happens when a participant uploads a submission?", null);
    assert.ok(sources.some(s => s.path === "apps/jobs/views.py"));
    if (replies) assert.ok(gh.rawCalls.length <= 8, `only the picked file and the docs are read (${gh.rawCalls.length})`);
    else if (!priv) {
      assert.ok(gh.rawCalls.length <= 28 + 8, `reads are capped (${gh.rawCalls.length})`);
    } else {
      const reads = gh.apiCalls.filter(c => c.startsWith("/contents/")).length;
      assert.ok(reads <= 8 + 5, `a private repo pays per read, so it reads fewer (${reads})`);
    }
  }
});
