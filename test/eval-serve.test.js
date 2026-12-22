// eval/serve.js — a repo on disk served as if it were on GitHub (shared by both evals)
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { createRepoServer } = require("../eval/serve");

function fixtureRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "serve-"));
  fs.mkdirSync(path.join(dir, "a"));
  fs.mkdirSync(path.join(dir, ".git"));
  fs.writeFileSync(path.join(dir, "a", "b.js"), "function foo() {}");
  fs.writeFileSync(path.join(dir, ".git", "x"), "secret");
  return dir;
}

test("createRepoServer serves a disk repo as GitHub", async () => {
  const s = createRepoServer({ root: fixtureRepo(), repo: { owner: "o", repo: "r" } });
  assert.deepEqual(s.tree.map(e => e.path), ["a/b.js"]); // .git skipped
  const raw = await s.fetch("https://raw.githubusercontent.com/o/r/main/a/b.js");
  assert.equal(await raw.text(), "function foo() {}");
  const tree = await (await s.fetch("https://api.github.com/repos/o/r/git/trees/HEAD")).json();
  assert.equal(tree.tree.length, 1);
  const meta = await (await s.fetch("https://api.github.com/repos/o/r")).json();
  assert.equal(meta.default_branch, "main");
  const hits = await (await s.fetch("https://api.github.com/search/code?q=foo+repo:o/r")).json();
  assert.deepEqual(hits.items, [{ path: "a/b.js" }]);
  assert.equal((await s.fetch("https://raw.githubusercontent.com/o/r/main/nope.js")).status, 404);
  assert.equal(s.read("a/b.js"), "function foo() {}");
  assert.equal(s.read("nope.js"), null);
  await assert.rejects(s.fetch("http://localhost:11434/api/chat"), /no model in this eval run/);
});

test("createRepoServer hands other hosts to passthrough", async () => {
  const seen = [];
  const s = createRepoServer({ root: fixtureRepo(), repo: { owner: "o", repo: "r" }, passthrough: async (url) => { seen.push(url); return new Response("ok"); } });
  assert.equal(await (await s.fetch("http://localhost:11434/api/chat", { method: "POST" })).text(), "ok");
  assert.deepEqual(seen, ["http://localhost:11434/api/chat"]);
});
