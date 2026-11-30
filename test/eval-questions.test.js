// eval/answers/validate.js — answer keys are checked before any run
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { validateKeys } = require("../eval/answers/validate");

const REPOS_DIR = path.join(__dirname, "..", "eval", "repos");

test("the committed keys are valid", () => {
  const problems = validateKeys(require("../eval/answers/questions"), { reposDir: REPOS_DIR, final: true });
  assert.deepEqual(problems, []);
});

function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "keys-"));
  fs.mkdirSync(path.join(dir, "requests", "src"), { recursive: true });
  fs.writeFileSync(path.join(dir, "requests", ".pin"), "x\n");
  fs.writeFileSync(path.join(dir, "requests", "src", "api.py"), "import x\n\n@decorator\ndef get(url):\n    return url\n");
  return dir;
}
const good = {
  id: "requests-locate", repo: "requests", type: "locate", set: "tune", turns: ["Where is get?"],
  goldFiles: ["src/api.py"], goldSymbols: [{ file: "src/api.py", name: "get", lines: [3, 5] }],
  mustMention: ["get"], mustNotClaim: [], notes: "get is in api.py",
};

test("validateKeys accepts a good key, including a decorator line above the name", () => {
  assert.deepEqual(validateKeys([good], { reposDir: fixture() }), []);
});

test("validateKeys reports a missing gold file and a bad range", () => {
  const problems = validateKeys([
    { ...good, id: "a", goldFiles: ["src/nope.py"] },
    { ...good, id: "b", goldSymbols: [{ file: "src/api.py", name: "get", lines: [3, 99] }] },
  ], { reposDir: fixture() });
  assert.equal(problems.length, 2);
  assert.match(problems[0], /a: gold file src\/nope\.py isn't in requests/);
  assert.match(problems[1], /b: get's lines 3-99 run past the end of src\/api\.py/);
});

test("validateKeys checks the shape of each type", () => {
  const dir = fixture();
  const problems = validateKeys([
    { ...good, id: "dup" }, { ...good, id: "dup" },
    { ...good, id: "t", type: "topic-switch" },                                   // no history
    { ...good, id: "u", type: "unanswerable" },                                    // no absent, has gold files
    { ...good, id: "m", mustMention: ["two words"] },
    { ...good, id: "n", notes: "" },
    { ...good, id: "s", goldSymbols: [{ file: "src/api.py", name: "post", lines: [3, 5] }] }, // name not at the range's start
  ], { reposDir: dir });
  assert.ok(problems.some(p => /dup: duplicate id/.test(p)));
  assert.ok(problems.some(p => /t: topic-switch needs a history/.test(p)));
  assert.ok(problems.some(p => /u: unanswerable needs `absent`/.test(p)));
  assert.ok(problems.some(p => /u: unanswerable has no gold files/.test(p)));
  assert.ok(problems.some(p => /m: mustMention "two words"/.test(p)));
  assert.ok(problems.some(p => /n: notes/.test(p)));
  assert.ok(problems.some(p => /s: post isn't defined at line 3/.test(p)));
});

test("validateKeys with final:true checks the counts", () => {
  const problems = validateKeys([good], { reposDir: fixture(), final: true });
  assert.ok(problems.some(p => /35 questions/.test(p)));
});
