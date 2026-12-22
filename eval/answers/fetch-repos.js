// ── Fetch the answer eval's test repos ───────────────────────────────────────
// Each repo in repos.json is checked out at its pinned commit into
// eval/repos/<name>/ (git-ignored; other projects' code is never committed).
// Repolyze itself is exported from this repo with `git archive`, so editing the
// code under test never changes the repo being asked about. A `.pin` file holds
// the commit, so re-running skips repos that are already in place.
//
//   npm run eval:repos

const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const ROOT = path.join(__dirname, "..", "..");
const DEST = path.join(ROOT, "eval", "repos");
const PINS = require("./repos.json");

const git = (cwd, ...args) => execFileSync("git", args, { cwd, stdio: ["ignore", "pipe", "pipe"] });

function fetchOne(pin) {
  const dir = path.join(DEST, pin.name);
  const pinFile = path.join(dir, ".pin");
  if (fs.existsSync(pinFile) && fs.readFileSync(pinFile, "utf8").trim() === pin.sha) {
    console.log(`${pin.name}: up to date`);
    return;
  }
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  if (pin.name === "repolyze") {
    const tar = execFileSync("git", ["archive", pin.sha], { cwd: ROOT, maxBuffer: 1 << 30 });
    execFileSync("tar", ["-x", "-C", dir], { input: tar });
  } else {
    git(dir, "init", "-q");
    git(dir, "fetch", "-q", "--depth", "1", `https://github.com/${pin.owner}/${pin.repo}`, pin.sha);
    git(dir, "checkout", "-q", "FETCH_HEAD");
  }
  fs.writeFileSync(pinFile, pin.sha + "\n");
  console.log(`${pin.name}: fetched @ ${pin.sha.slice(0, 7)}`);
}

let failed = false;
for (const pin of PINS) {
  try { fetchOne(pin); }
  catch (err) {
    failed = true;
    console.error(`${pin.name}: failed — ${String(err.stderr || err.message).trim()}`);
  }
}
process.exit(failed ? 1 : 0);
