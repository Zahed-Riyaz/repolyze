// eval/unseen — keys made from real fixes, and totals-only output for locked repos
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");
const { loadPanel } = require("./helpers/panel");
const K = require("../eval/unseen/keys");
const U = require("../eval/unseen/run");

test("only source fixes become questions, without their prefix and PR number", () => {
  assert.ok(K.isFix("fix(etag): skip unsafe methods (#123)"));
  for (const s of ["chore: fix build", "docs: fix typo", "Revert \"fix x\"", "Add a new option"]) assert.ok(!K.isFix(s), s);
  assert.equal(K.questionFrom("fix(etag): skip unsafe methods (#123)"), "skip unsafe methods");
  assert.ok(K.isSource("src/a.ts"));
  for (const f of ["t/unit/test_a.py", "src/a.test.ts", "src/a.d.ts", "docs/conf.py", "src/a.css"]) assert.ok(!K.isSource(f), f);
  assert.deepEqual(K.hunksOf("@@ -3 +3 @@\n@@ -10,4 +10,2 @@\n@@ -20,0 +21 @@"), [[3, 3], [10, 13], [20, 20]]);
});

test("buildKeys: the snapshot predates the fix, and the answer is the function it changed, at its line there", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "unseen-keys-"));
  const git = (...a) => execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  const commit = (text, msg) => { fs.writeFileSync(path.join(dir, "app.py"), text); git("add", "."); git("commit", "-q", "-m", msg); };
  const app = (n, top = "") => `${top}def keep():\n    return 1\n\n\ndef total(items):\n    return ${n}\n`;
  git("init", "-q");
  commit(app(0), "start");
  commit(app(0, "import os\n"), "Add an import");
  commit(app(1, "import os\n"), "fix: count the items that are empty (#7)");
  commit(app(1, "import os\nimport re\n"), "chore: fix imports for the linter");
  const { outline } = loadPanel({ fetch: async () => { throw new Error("offline"); } }).fn;
  const keys = K.buildKeys(dir, "app", git("rev-parse", "HEAD").trim(), outline);
  assert.equal(keys.length, 1);
  assert.equal(keys[0].question, "Where is the code behind this: count the items that are empty?");
  assert.deepEqual(keys[0].goldFiles, ["app.py"]);
  const [g] = keys[0].gold;
  const lines = fs.readFileSync(path.join(dir, "app.py"), "utf8").split("\n");
  assert.equal(g.name, "total");
  assert.match(lines[g.lines[0] - 1], /def total/);
  assert.match(lines[g.lines[0]], /return 0/, "the code as it was before the fix");
  fs.rmSync(dir, { recursive: true, force: true });
});

test("report: dev names what moved; locked shows totals and never a question; unanswered questions leave both sides", () => {
  const row = (id, sent, failed = false) => ({ id, files: 1, fileTotal: 1, sent, total: 2, failed });
  const data = { label: "picks", before: [row("a-1", 0), row("a-2", 2), row("a-3", 0)], now: [row("a-1", 2), row("a-2", 1), row("a-3", 0, true)] };
  const dev = U.report(data, false).join("\n");
  assert.match(dev, /2 questions .* functions sent 2 → 3 of 4 · everything sent 1 → 1 · 1 left out/);
  assert.match(dev, /better: a-1\n\s+worse:  a-2/);
  assert.ok(!/a-\d/.test(U.report(data, true).join("\n")));
});

test("arguments are checked", () => {
  assert.equal(U.parseArgs([]).set, "dev");
  for (const bad of [["--set", "x"], ["--live", "groq"], ["--max-usd", "0"], ["--against"], ["--nope"]]) assert.throws(() => U.parseArgs(bad));
});
