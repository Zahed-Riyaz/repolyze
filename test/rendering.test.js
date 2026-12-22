// Markdown rendering, citations and small helpers used across the panel
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { loadPanel } = require("./helpers/panel");

const panel = loadPanel();
const { renderMarkdown, linkifyCitations, escapeHtml, decodeGitHubContent, labelMatchesFilter,
  formatNumber, formatFileTree, avatarUrl } = panel.fn;

test("renderMarkdown escapes HTML before formatting", () => {
  const out = renderMarkdown('<img src=x onerror="alert(1)"> **bold**');
  assert.ok(!out.includes("<img"));
  assert.ok(out.includes("&lt;img"));
  assert.ok(out.includes("<strong>bold</strong>"));
});

test("renderMarkdown only turns http(s) URLs into links", () => {
  assert.match(renderMarkdown("[ok](https://a.com/b?c=1&d=2)"), /href="https:\/\/a\.com\/b\?c=1&amp;d=2"/);
  assert.ok(!renderMarkdown("[x](javascript:alert(1))").includes("<a"));
  assert.ok(!renderMarkdown('[x](https://a.com" onmouseover="y)').includes("<a"), "no attribute breakout");
});

test("renderMarkdown keeps code blocks intact, blank lines included", () => {
  const out = renderMarkdown("Intro\n\n```js\nconst a = 1;\n\nconst b = **2**;\n```\n\nAfter");
  assert.match(out, /<pre><code>const a = 1;\n\nconst b = \*\*2\*\*;<\/code><\/pre>/);
  assert.ok(!/<pre>[\s\S]*<br>[\s\S]*<\/pre>/.test(out), "no <br> inside code");
});

test("renderMarkdown shows an unclosed fence (mid-stream) as code", () => {
  assert.match(renderMarkdown("Here:\n\n```bash\nnpm install"), /<pre><code>npm install<\/code><\/pre>$/);
});

test("renderMarkdown builds ul and ol lists without stray breaks around blocks", () => {
  const out = renderMarkdown("Steps\n\n1. one\n2. two\n\n* star\n- dash *em*\n\n## Next\ntext");
  assert.match(out, /<ol><li>one<\/li>\n<li>two<\/li>\n<\/ol>/);
  assert.match(out, /<ul><li>star<\/li>\n<li>dash <em>em<\/em><\/li>\n<\/ul>/);
  assert.ok(!/<br>\s*<(ol|ul|h3)/.test(out) && !/<\/(ol|ul|h3)>\s*<br>/.test(out));
});

test("linkifyCitations links only files that were read, with line anchors", () => {
  const repo = { owner: "o", repo: "r" };
  const html = renderMarkdown("See `src/launch/sequence.ts:42`, `sequence.ts:10-20`, `other.ts:3` and `npm test`.");
  const out = linkifyCitations(html, repo, "main", [{ path: "src/launch/sequence.ts", start: 1, end: 80 }]);
  assert.ok(out.includes('href="https://github.com/o/r/blob/main/src/launch/sequence.ts#L42"'));
  assert.ok(out.includes("sequence.ts#L10-L20"));
  assert.ok(!out.includes("other.ts#"));
  assert.ok(!/<a[^>]*><code>npm test/.test(out));
});

test("escapeHtml covers attribute context", () => {
  assert.equal(escapeHtml(`<a href="x">&`), "&lt;a href=&quot;x&quot;&gt;&amp;");
});

test("decodeGitHubContent decodes base64 as UTF-8", () => {
  for (const text of ["héllo wörld 🚀 日本語 — “quotes”", "plain ascii"]) {
    const b64 = Buffer.from(text, "utf8").toString("base64").replace(/(.{60})/g, "$1\n");
    assert.equal(decodeGitHubContent({ content: b64 }), text);
  }
});

test("labelMatchesFilter matches the many spellings of beginner labels", () => {
  for (const name of ["good first issue", "good-first-issue", "Good First Issue 👋", "first-timers-only", "difficulty: beginner", "status: good first issue"]) {
    assert.ok(labelMatchesFilter(name, "good-first-issue"), name);
  }
  for (const name of ["help wanted", "Help-Wanted", "PRs welcome"]) assert.ok(labelMatchesFilter(name, "help-wanted"), name);
  for (const name of ["bug", "enhancement", "not a good first issue candidate"]) assert.ok(!labelMatchesFilter(name, "good-first-issue"), name);
});

test("formatNumber abbreviates thousands", () => {
  assert.equal(formatNumber(999), "999");
  assert.equal(formatNumber(48213), "48.2k");
});

test("formatFileTree skips noise directories and deep paths", () => {
  const tree = { entries: [
    { path: "src", type: "tree" }, { path: "src/app.js", type: "blob" },
    { path: "node_modules", type: "tree" }, { path: "node_modules/x/i.js", type: "blob" },
    { path: "a/b/c/d/e.js", type: "blob" },
  ], truncated: false };
  assert.equal(formatFileTree(tree), "src/\nsrc/app.js");
});

test("avatarUrl requests a sized image and tolerates bad input", () => {
  assert.equal(avatarUrl("https://avatars.githubusercontent.com/u/1?v=4", 64), "https://avatars.githubusercontent.com/u/1?v=4&s=64");
  assert.equal(avatarUrl("not a url", 64), "not a url");
});

// ── Hostile text from GitHub ─────────────────────────────────────────────────
// Titles, logins, labels, branch names and paths are written by strangers. None
// of it may reach the page as markup, in any of the places it's shown.
test("hostile issue, PR, label, user and path text is never rendered as markup", () => {
  const p = loadPanel();
  p.setRepo();
  const X = `"><img src=x onerror=alert(1)>`;
  const now = new Date().toISOString();
  const user = { login: X, type: "User", avatar_url: `https://a/${X}`, html_url: `https://github.com/${X}` };
  const issue = { number: 7, title: X, body: X, state: "open", html_url: `https://github.com/o/r/issues/7${X}`, user, assignees: [user],
    labels: [{ name: X, color: `fff" onload="alert(1)` }, { name: "bug", color: X }], created_at: now, updated_at: now, comments: 3, author_association: "NONE" };
  const pr = { ...issue, draft: false, head: { ref: X, sha: "abc", repo: { full_name: X, html_url: X } }, base: { ref: X }, requested_reviewers: [user],
    merged_at: null, additions: 1, deletions: 1, changed_files: 1, commits: 1 };
  const repo = { owner: "o", repo: "r" };
  p.fn.renderPeople({ maintainers: { people: [{ ...user, threads: 1, replies: 1, role: X, owns: [X], codeOwner: true, lastActive: now }], teams: [X] },
    partialSample: false, contributors: [{ ...user, contributions: 5 }] });
  const html = {
    issueCard: p.fn.issueCard(issue),
    prCard: p.fn.prCard(pr),
    labelDotHtml: p.fn.labelDotHtml({ name: X, color: X }),
    briefHeaderHtml: p.fn.briefHeaderHtml(issue),
    prHeaderHtml: p.fn.prHeaderHtml(pr, pr),
    reasonsHtml: p.fn.reasonsHtml([1, 2, 3, 4].map(n => ({ tone: "bad", group: "open-pr", text: X, num: n, who: X, when: now, url: `https://github.com/o/r/pull/${n}${X}` }))),
    briefHeroHtml: p.fn.briefHeroHtml({ tone: "free", verdict: X, item: issue, by: "", advice: X }) /* `by` and `chips` are HTML: their callers escape */,
    fileRowHtml: p.fn.fileRowHtml(repo, { path: X, why: X, confidence: "high", owners: [X] }),
    whereToStartHtml: p.fn.whereToStartHtml(repo, [{ path: X, why: X, confidence: "low" }], { items: [{ name: X, kind: "lang", paths: [X] }] }),
    sourcesHtml: p.fn.sourcesHtml([{ path: X, start: 1, end: 2, via: X, why: X }], X, { editable: true }),
    citationNoteHtml: p.fn.citationNoteHtml("`x<img src=x onerror=alert(1)>.ts:3`", [{ path: "b.ts", start: 1, end: 2 }]),
    linkifyCitations: p.fn.linkifyCitations(renderMarkdown("`a.ts:3`"), repo, X, [{ path: "a.ts", start: 1, end: 9 }]),
    stackLineHtml: p.fn.stackLineHtml({ items: [{ name: X, kind: "tech", paths: [X] }] }, null),
    renderMarkdown: renderMarkdown(`![a](https://x/${X}) [${X}](https://x.dev) <details ontoggle=alert(1)>`),
    people: ["maintainers-list", "maintainer-teams", "contributors-list"].map(id => p.el(id).innerHTML).join(""),
  };
  for (const [where, out] of Object.entries(html)) {
    assert.ok(!/<img src=x|<details ontoggle/i.test(out), `${where}: raw tag in ${out.slice(0, 200)}`);
    // an attribute value can't be closed early: every onerror/onload/ontoggle sits inside escaped text
    assert.ok(!/"\s*on(error|load|toggle|mouseover)\s*=/i.test(out), `${where}: attribute breakout in ${out.slice(0, 200)}`);
  }
  assert.match(html.issueCard, /&lt;img src=x onerror=alert\(1\)&gt;/, "the text is shown, escaped");
  assert.doesNotMatch(html.labelDotHtml + html.issueCard, /onload/, "a label colour that isn't a hex colour is dropped");
});

test("small helpers take the odd values GitHub sends", () => {
  assert.equal(formatNumber(0), "0");
  assert.equal(formatNumber(1000), "1.0k");
  assert.equal(avatarUrl(null, 64), null);
  assert.equal(avatarUrl("", 64), "");
  assert.equal(escapeHtml(null), "null");
  assert.equal(escapeHtml(5), "5");
  assert.equal(renderMarkdown(""), "");
  assert.equal(formatFileTree({ entries: [], truncated: false }), "");
  assert.equal(decodeGitHubContent({ content: "" }), "");
});
