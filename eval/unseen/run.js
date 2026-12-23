// ── The unseen-repo eval: is the right code found in repos we don't tune on? ─
// Questions and answers come from real bug fixes (keys.js), so nobody wrote
// them. It scores retrieval only: needed files read, changed functions sent.
//   dev    — look at these while working on retrieval
//   locked — totals only, ever: the check that a gain isn't tuned to dev
//
//   npm run eval:unseen:repos            (once)
//   npm run eval:unseen -- [--set dev|locked|all] [--against <commit>]
//                          [--live gemini|anthropic] [--model id] [--max-usd 1] [--per-repo 6]
//
// Offline and free by default, with no model (what's read when the picker
// fails) and with perfect picks (the most a model could get, per budget).
// --live asks a real model to pick, never to answer.

const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFile, execFileSync } = require("child_process");
const { DEFAULT_MODEL } = require("../answers/cloud");

const ROOT = path.join(__dirname, "..", "..");
const DATA = path.join(ROOT, "eval", "repos", "unseen");

function parseArgs(argv) {
  const a = { set: "dev", against: null, live: null, model: null, maxUsd: 1, perRepo: null };
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i], next = () => argv[++i];
    if (flag === "--set") { a.set = next(); if (!["dev", "locked", "all"].includes(a.set)) throw new Error("--set must be dev, locked or all"); }
    else if (flag === "--against") { a.against = next(); if (!a.against || a.against.startsWith("-")) throw new Error("--against needs a commit"); }
    else if (flag === "--live") { a.live = next(); if (!DEFAULT_MODEL[a.live]) throw new Error("--live must be gemini or anthropic"); }
    else if (flag === "--model") a.model = next();
    else if (flag === "--max-usd") { a.maxUsd = Number(next()); if (!(a.maxUsd > 0)) throw new Error("--max-usd needs a positive number of dollars"); }
    else if (flag === "--per-repo") { a.perRepo = Number(next()); if (!Number.isInteger(a.perRepo) || a.perRepo < 1) throw new Error("--per-repo needs a whole number"); }
    else throw new Error(`unknown flag ${flag}`);
  }
  return a;
}

const totals = (rows) => rows.reduce((t, r) => ({ n: t.n + 1, files: t.files + r.files, fileTotal: t.fileTotal + r.fileTotal, sent: t.sent + r.sent, total: t.total + r.total, all: t.all + (r.sent === r.total) }),
  { n: 0, files: 0, fileTotal: 0, sent: 0, total: 0, all: 0 });

// { label, before: rows|null, now: rows } → lines. A question the model never
// answered in either version is left out of both. Locked repos: totals only.
function report({ label, before, now }, locked) {
  const bad = new Set([...(before || []), ...now].filter(r => r.failed).map(r => r.id));
  const keep = (rows) => rows.filter(r => !bad.has(r.id));
  const n = totals(keep(now)), b = before && totals(keep(before));
  const pair = (k) => `${b ? `${b[k]} → ` : ""}${n[k]}`;
  const out = [`${label.padEnd(28)} ${String(n.n).padStart(3)} questions · files read ${pair("files")} of ${n.fileTotal} · functions sent ${pair("sent")} of ${n.total} · everything sent ${pair("all")}${bad.size ? ` · ${bad.size} left out (no reply)` : ""}`];
  if (locked || !before) return out;
  const was = new Map(before.map(r => [r.id, r]));
  const moved = (sign) => keep(now).filter(r => Math.sign((r.sent - was.get(r.id).sent) || (r.files - was.get(r.id).files)) === sign).map(r => r.id);
  return [...out, `    better: ${moved(1).join(", ") || "none"}`, `    worse:  ${moved(-1).join(", ") || "none"}`];
}

const work = (job) => new Promise((resolve, reject) => execFile(process.execPath, [path.join(__dirname, "worker.js"), JSON.stringify(job)], { maxBuffer: 1 << 26 },
  (err, stdout, stderr) => (err ? reject(new Error(`a worker failed: ${stderr.trim() || err.message}`)) : resolve(JSON.parse(stdout.trim().split("\n").pop())))));

// Runs lanes of async tasks, at most `size` at once
async function pool(tasks, size) {
  const out = [];
  let next = 0;
  await Promise.all(Array.from({ length: size }, async () => { while (next < tasks.length) { const i = next++; out[i] = await tasks[i](); } }));
  return out;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const pins = require("./repos.json").filter(p => args.set === "all" || p.set === args.set);
  if (pins.some(p => !fs.existsSync(path.join(DATA, `${p.name}.keys.json`)))) throw new Error("The repos aren't fetched: run npm run eval:unseen:repos");
  const versions = [{ name: "now", root: ROOT }];
  let old = null;
  if (args.against) {
    old = fs.mkdtempSync(path.join(os.tmpdir(), "unseen-"));
    const tar = execFileSync("git", ["archive", args.against, "extension", "test/helpers"], { cwd: ROOT, maxBuffer: 1 << 30 });
    execFileSync("tar", ["-x", "-C", old], { input: tar });
    versions.push({ name: "before", root: old });
  }
  const model = args.model || DEFAULT_MODEL[args.live];
  const modes = args.live
    ? [{ mode: "live", budget: args.live, label: `${model} picks`, provider: args.live, model, maxUsd: args.maxUsd / (pins.length * versions.length) }]
    : [{ mode: "none", budget: "gemini", label: "no model" }, ...["gemini", "anthropic", "ollama"].map(budget => ({ mode: "perfect", budget, label: `perfect picks, ${budget}` }))];
  try {
    const rows = new Map(); // "set|label|version" → rows
    let usd = 0, calls = 0;
    // One lane per mode and repo, versions in turn, so live versions share replies to identical requests
    await pool(modes.flatMap(m => pins.map(pin => async () => {
      for (const v of versions) {
        const r = await work({ ...m, repo: pin.name, root: v.root, perRepo: args.perRepo });
        usd += r.usd; calls += r.calls;
        const key = `${pin.set}|${m.label}|${v.name}`;
        rows.set(key, [...(rows.get(key) || []), ...r.rows]);
      }
    })), args.live ? 3 : Math.max(2, Math.min(6, os.cpus().length - 2)));
    console.log(`Unseen-repo eval — retrieval only${args.against ? ` · ${args.against} → now` : ""}`);
    for (const set of [...new Set(pins.map(p => p.set))]) {
      console.log(`\n${set} (${pins.filter(p => p.set === set).map(p => p.name).join(", ")})`);
      for (const m of modes) report({ label: m.label, before: rows.get(`${set}|${m.label}|before`) || null, now: rows.get(`${set}|${m.label}|now`) }, set === "locked").forEach(l => console.log(`  ${l}`));
    }
    if (args.live) console.log(`\nSpent about $${usd.toFixed(4)} on ${calls} call(s), at paid-tier prices`);
  } finally {
    if (old) fs.rmSync(old, { recursive: true, force: true });
  }
}

if (require.main === module) main().catch(err => { console.error(err.message); process.exitCode = 1; });
module.exports = { parseArgs, totals, report };
