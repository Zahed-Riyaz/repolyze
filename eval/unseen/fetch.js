// ── Fetch the unseen-repo eval's repos and build their keys ──────────────────
// Each repo in repos.json, with 500 commits of history, into the git-ignored
// eval/repos/unseen/<name>/, and its keys beside it. Their code is only read,
// never run or committed. Counts are printed, never questions.
//
//   npm run eval:unseen:repos

const fs = require("fs");
const path = require("path");
const { execFile } = require("child_process");
const { promisify } = require("util");
const { loadPanel } = require("../../test/helpers/panel");
const { buildKeys } = require("./keys");

const DEST = path.join(__dirname, "..", "repos", "unseen");
const run = promisify(execFile);

async function fetchOne(pin, outline) {
  const dir = path.join(DEST, pin.name), keysFile = path.join(DEST, `${pin.name}.keys.json`);
  if (fs.existsSync(keysFile)) {
    const saved = JSON.parse(fs.readFileSync(keysFile, "utf8"));
    if (saved.sha === pin.sha && fs.existsSync(dir)) return console.log(`${pin.name}: up to date (${saved.keys.length} questions, ${pin.set})`);
  }
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  await run("git", ["init", "-q"], { cwd: dir });
  await run("git", ["fetch", "-q", "--depth", "500", `https://github.com/${pin.owner}/${pin.repo}`, pin.sha], { cwd: dir });
  const keys = buildKeys(dir, pin.name, pin.sha, outline);
  fs.writeFileSync(keysFile, JSON.stringify({ sha: pin.sha, keys }));
  console.log(`${pin.name}: fetched, ${keys.length} questions (${pin.set})`);
}

(async () => {
  const { outline } = loadPanel({ fetch: async () => { throw new Error("offline"); } }).fn;
  const done = await Promise.allSettled(require("./repos.json").map(pin => fetchOne(pin, outline).catch(err => { console.error(`${pin.name}: failed — ${String(err.stderr || err.message).trim()}`); throw err; })));
  process.exitCode = done.some(d => d.status === "rejected") ? 1 : 0;
})();
