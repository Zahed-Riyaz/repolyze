// ── A repo on disk, served as if it were on GitHub ───────────────────────────
// Shared by the retrieval eval (eval/run.js) and the answer eval
// (eval/answers/run.js). Raw files, the repo's metadata, its tree and code
// search are answered from the files on disk, so both evals run offline.
// Any other host goes to `passthrough` (a model) when given; without one the
// call fails, which makes the extension's file picker fall back to path ranking.

const fs = require("fs");
const path = require("path");

const CODE_SEARCH_EXT = /\.(m?js|cjs|jsx|ts|tsx|py|go|rs|json|html|css)$/;

function createRepoServer({ root, repo, skip = [".git", "node_modules"], passthrough = null }) {
  const SKIP = new Set(skip);

  function walk(dir, out = []) {
    for (const e of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
      if (SKIP.has(e.name)) continue;
      const rel = dir ? `${dir}/${e.name}` : e.name;
      if (e.isDirectory()) walk(rel, out);
      else if (e.isFile()) out.push({ path: rel, type: "blob", size: fs.statSync(path.join(root, rel)).size });
    }
    return out;
  }
  const tree = walk("");
  const inTree = new Set(tree.map(e => e.path));
  const read = (p) => (inTree.has(p) ? fs.readFileSync(path.join(root, p), "utf8") : null);

  // GitHub code search, approximated: code files containing every word, most mentions first
  const lowered = new Map();
  function codeSearch(q) {
    const words = q.split(/\s+/).filter(w => w && !w.startsWith("repo:")).map(w => w.toLowerCase());
    return tree.filter(e => CODE_SEARCH_EXT.test(e.path))
      .map(e => {
        if (!lowered.has(e.path)) lowered.set(e.path, read(e.path).toLowerCase());
        const text = lowered.get(e.path);
        const counts = words.map(w => text.split(w).length - 1);
        return { path: e.path, hits: counts.every(c => c > 0) ? counts.reduce((a, b) => a + b, 0) : 0 };
      })
      .filter(r => r.hits).sort((a, b) => b.hits - a.hits).map(r => ({ path: r.path }));
  }

  const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

  async function fetchLocal(url, init) {
    const u = new URL(url);
    if (u.host === "raw.githubusercontent.com") {
      const text = read(decodeURIComponent(u.pathname.split("/").slice(4).join("/")));
      return text == null ? new Response("404", { status: 404 }) : new Response(text);
    }
    if (u.host === "api.github.com") {
      if (u.pathname === "/search/code") return json({ items: codeSearch(u.searchParams.get("q") || "").slice(0, Number(u.searchParams.get("per_page")) || 5) });
      const p = u.pathname.replace(`/repos/${repo.owner}/${repo.repo}`, "");
      if (p === "") return json({ default_branch: "main" });
      if (p === "/git/trees/HEAD") return json({ tree });
      return json({ message: "Not Found" }, 404);
    }
    if (passthrough) return passthrough(url, init);
    throw new Error("no model in this eval run");
  }

  return { tree, fetch: fetchLocal, codeSearch, read };
}

module.exports = { createRepoServer };
