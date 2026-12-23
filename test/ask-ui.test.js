// The Ask tab: starters shaped by the repo, the model in the header, Stop, errors that can be retried
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { loadPanel, tick, plain } = require("./helpers/panel");
const { githubMock, sseReply } = require("./helpers/github-mock");

const pure = loadPanel().fn;
const repo = { owner: "o", repo: "rocket" };
const PATHS = [
  "README.md", "package.json",
  "packages/core/src/engine.ts", "packages/core/src/fuel.ts", "packages/core/src/orbit.ts",
  "packages/cli/src/index.ts", "packages/cli/src/args.ts",
  "packages/core/test/engine.test.ts", "docs/guide.md",
];
const issue = (number, extra = {}) => ({ number, title: `Issue ${number}`, state: "open", labels: [], assignees: [], ...extra });

// ── Starters ─────────────────────────────────────────────────────────────────
test("starters are shaped by the repo: a free newcomer issue, its biggest area, its entry point", () => {
  const starters = plain(pure.repoStarters({ repo, paths: PATHS, issues: [
    issue(1, { assignees: [{ login: "ada" }] }), issue(2), issue(3, { labels: [{ name: "good first issue" }] }),
  ] }));
  assert.deepEqual(starters.map(s => s.label), [
    "What does rocket do?", "Where do I start on #3?", "How does packages/core work?", "What happens in index.ts?", "How do I set it up locally?",
  ]);
  assert.equal(starters[1].issue, 3, "a newcomer label beats the first unassigned issue; assigned ones never show");
  assert.match(starters[2].q, /packages\/core\/ is organised/);
  assert.match(starters[3].q, /Walk me through packages\/cli\/src\/index\.ts/, "the question names the file, so it's read directly");
});

test("with nothing loaded yet, starters still make sense", () => {
  const starters = plain(pure.repoStarters({ repo, paths: [], issues: [] }));
  assert.deepEqual(starters.map(s => s.label), ["What does rocket do?", "How do I set it up locally?"]);
  const withTests = plain(pure.repoStarters({ repo, paths: ["lib.py", "tests/test_lib.py"], issues: [] }));
  assert.ok(withTests.some(s => s.label === "How are tests written here?"));
});

// ── Panel ────────────────────────────────────────────────────────────────────
const TREE = { tree: PATHS.map(p => ({ path: p, type: "blob", size: 200 })) };
const RAW = Object.fromEntries(PATHS.map(p => [p, `// ${p}\nexport const x = 1;\n`]));

function askPanel({ ai, configured = true } = {}) {
  const gh = githubMock({ "": { default_branch: "main" }, "/git/trees/HEAD?recursive=1": TREE }, { raw: RAW, ai });
  const panel = loadPanel({ fetch: gh.fetch });
  panel.setRepo();
  panel.run(`aiProvider = "openai"; aiApiKey = ${configured ? '"sk-test"' : '""'}; chatMessages = []`);
  return panel;
}

// An answer that streams `first`, then waits until it's stopped
function stalledReply(first) {
  return async (url, init) => new Response(new ReadableStream({
    start(ctrl) {
      if (first) ctrl.enqueue(new TextEncoder().encode(`data: ${JSON.stringify({ choices: [{ delta: { content: first } }] })}\n\n`));
      init.signal.addEventListener("abort", () => ctrl.error(new DOMException("Aborted", "AbortError")));
    },
  }));
}
const ask = async (panel, q) => { panel.el("chat-input").value = q; return panel.fn.handleChat({ files: ["README.md"] }); };

test("the empty chat shows the repo's own starters, or a way to set up an AI provider", async () => {
  const panel = askPanel();
  panel.run(`issueIndex.set(9, ${JSON.stringify(issue(9, { labels: [{ name: "help wanted" }] }))})`);
  panel.fn.renderChatStarters();
  await tick(20);
  const html = panel.el("chat-starters").innerHTML;
  assert.match(html, /Ask about r</);
  assert.match(html, /class="starter-chip starter-issue" data-issue="9"[\s\S]*Where do I start on #9\?/);
  assert.match(html, /data-q="Explain how packages\/core\/ is organised/, "redrawn once the file tree arrives");

  const none = askPanel({ configured: false });
  none.fn.renderChatStarters();
  assert.match(none.el("chat-starters").innerHTML, /chat-setup-btn">Set up an AI provider/);
  assert.doesNotMatch(none.el("chat-starters").innerHTML, /starter-chip/);

  // Saving a key swaps the set-up button for the starters, without reopening the repo
  none.fn.initSettingsTab();
  none.run(`aiProvider = "gemini"`);
  none.el("sp-api-key").value = "AQ.new-key";
  await none.el("sp-save-btn").listeners.click[0]();
  assert.doesNotMatch(none.el("chat-starters").innerHTML, /chat-setup-btn/);
  assert.match(none.el("chat-starters").innerHTML, /starter-chip/);
});

test("the header names the model in use and offers Clear only when there's something to clear", () => {
  const panel = askPanel();
  panel.fn.renderChatHeader();
  assert.match(panel.el("chat-model").innerHTML, /chat-model-dot"><\/span>OpenAI · /);
  assert.equal(panel.el("clear-chat-btn").hidden, true);
  panel.run(`chatMessages = [{ role: "user", text: "hi" }]`);
  panel.fn.renderChatHeader();
  assert.equal(panel.el("clear-chat-btn").hidden, false);
  panel.run(`aiApiKey = ""`);
  panel.fn.renderChatHeader();
  assert.match(panel.el("chat-model").innerHTML, /No AI provider · set one up/);
});

test("Stop mid-answer keeps what arrived, marked as stopped; Send comes back", async () => {
  const panel = askPanel({ ai: stalledReply("The engine burns fuel") });
  const pending = ask(panel, "How does the engine work?");
  await tick(30);
  assert.equal(panel.el("stop-btn").hidden, false, "Stop replaces Send while answering");
  assert.equal(panel.el("send-btn").hidden, true);
  panel.fn.stopAnswer();
  await pending;
  const last = plain(panel.run("chatMessages")).at(-1);
  assert.equal(last.role, "bot");
  assert.equal(last.text, "The engine burns fuel");
  assert.equal(last.ending, "stopped");
  assert.equal(panel.el("stop-btn").hidden, true);
  assert.equal(panel.el("send-btn").hidden, false);
  assert.equal(panel.run("activeReply"), null);
});

test("Stop before a word arrives puts the question back in the box and drops it from the chat", async () => {
  const panel = askPanel({ ai: stalledReply("") });
  const pending = ask(panel, "Where is fuel measured?");
  await tick(30);
  panel.fn.stopAnswer();
  await pending;
  assert.equal(panel.el("chat-input").value, "Where is fuel measured?");
  assert.deepEqual(plain(panel.run("chatMessages")), []);
});

test("a failed answer is saved as an error that can be retried, and progress shows the step", async () => {
  const panel = askPanel({ ai: async () => new Response(JSON.stringify({ error: { message: "boom" } }), { status: 500 }) });
  await ask(panel, "How does orbit work?");
  const last = plain(panel.run("chatMessages")).at(-1);
  assert.equal(last.error, true);
  assert.match(last.text, /OpenAI 500: boom/);
  assert.equal(panel.el("typing-stage").textContent, "Writing", "it got as far as writing");
  assert.equal(panel.el("send-btn").disabled, false);
});

test("only one answer at a time: a second send while one is on its way is ignored", async () => {
  let calls = 0;
  const panel = askPanel({ ai: async (url, init) => { calls++; return stalledReply("…")(url, init); } });
  const first = ask(panel, "one");
  await tick(30);
  await ask(panel, "two");
  assert.equal(calls, 1);
  panel.fn.stopAnswer();
  await first;
  assert.equal(plain(panel.run("chatMessages")).filter(m => m.role === "user").length, 1);
});

// ── History ──────────────────────────────────────────────────────────────────
test("chat history is kept per repo, the newest 50 messages, and one repo never shows another's", async () => {
  const panel = loadPanel();
  const msg = (i) => ({ role: i % 2 ? "bot" : "user", text: `m${i}`, time: 1 });
  await panel.fn.saveChatHistory({ owner: "o", repo: "rocket" }, Array.from({ length: 64 }, (_, i) => msg(i)));
  await panel.fn.saveChatHistory({ owner: "o", repo: "other" }, [msg(0)]);
  const stored = panel.chrome.storage.local.data;
  assert.equal(stored.chat_o_rocket.length, 50);
  assert.deepEqual([stored.chat_o_rocket[0].text, stored.chat_o_rocket[49].text], ["m14", "m63"], "the oldest are dropped");

  panel.setRepo("o", "other");
  await panel.fn.loadChatHistory();
  assert.deepEqual(plain(panel.run("chatMessages")).map(m => m.text), ["m0"]);
  panel.setRepo("o", "never-asked");
  await panel.fn.loadChatHistory();
  assert.deepEqual(plain(panel.run("chatMessages")), [], "a repo with no history starts empty");
  await panel.fn.saveChatHistory(null, [msg(1)]);
  assert.deepEqual(Object.keys(stored).filter(k => k.startsWith("chat_")).sort(), ["chat_o_other", "chat_o_rocket"], "no repo, nothing saved");
});

// ── Private repositories ─────────────────────────────────────────────────────
function privatePanel({ meta = { default_branch: "main", private: true } } = {}) {
  const sent = [];
  const contents = Object.fromEntries(Object.entries(RAW).map(([p, t]) => [`/contents/${p}`, { content: Buffer.from(t).toString("base64"), encoding: "base64" }]));
  const gh = githubMock({ "": meta, "/git/trees/HEAD?recursive=1": TREE, ...contents }, { raw: RAW, ai: async (url) => { sent.push(url); return sseReply("The engine burns fuel."); } });
  const panel = loadPanel({ fetch: gh.fetch });
  panel.setRepo();
  panel.setToken("tok");
  panel.run(`aiProvider = "openai"; aiApiKey = "sk-test"; chatMessages = []`);
  const press = (cls) => panel.el("private-note").onclick({ target: { closest: (sel) => (sel === cls ? {} : null) } });
  return { panel, sent, press };
}

test("a private repo: nothing goes to the AI until it's allowed, then the waiting question is sent; asked once per provider", async () => {
  const { panel, sent, press } = privatePanel();
  await ask(panel, "How does the engine work?");
  assert.equal(sent.length, 0, "nothing sent before the OK");
  assert.equal(panel.el("private-note").hidden, false);
  assert.match(panel.el("private-note").innerHTML, /o\/r is private\.[\s\S]*OpenAI[\s\S]*Nothing has been sent yet/);
  assert.equal(panel.el("chat-input").value, "How does the engine work?", "the question waits in the box");
  assert.deepEqual(plain(panel.run("chatMessages")), []);

  await press(".private-allow");
  assert.ok(sent.length > 0);
  assert.equal(panel.el("private-note").hidden, true);
  const last = plain(panel.run("chatMessages")).at(-1);
  assert.equal(last.text, "The engine burns fuel.");
  assert.deepEqual(last.sources.map(s => s.path), ["README.md"], "the edited file list is kept");
  assert.deepEqual(plain(panel.chrome.storage.local.data.privateAiOk), { "o/r": ["openai"] });

  const before = sent.length;
  await ask(panel, "And the orbit?");
  assert.ok(sent.length > before, "not asked again");
  assert.equal(panel.el("private-note").hidden, true);

  const n = sent.length;
  panel.run(`aiProvider = "gemini"`);
  await ask(panel, "And the fuel?");
  assert.equal(sent.length, n, "another provider needs its own OK");
  assert.match(panel.el("private-note").innerHTML, /Gemini's free tier, Google may use/);
});

test("a private repo: Don't send keeps the question and sends nothing; so does changing repo", async () => {
  const { panel, sent, press } = privatePanel();
  await ask(panel, "How does the engine work?");
  await press(".private-cancel");
  assert.equal(panel.el("private-note").hidden, true);
  assert.equal(panel.el("chat-input").value, "How does the engine work?");
  await ask(panel, "How does the engine work?");
  assert.equal(panel.el("private-note").hidden, false, "asked again next time");
  await panel.fn.loadChatHistory(); // what opening another repo runs
  assert.equal(panel.el("private-note").hidden, true);
  assert.equal(sent.length, 0);
  assert.equal(panel.chrome.storage.local.data.privateAiOk, undefined);
});

test("a private repo: the map's function list waits for the same OK; if we can't tell whether a repo is private, nothing is sent", async () => {
  const { panel, sent, press } = privatePanel();
  const index = [{ path: "a.ts", name: "burn", line: 1, doc: "" }];
  assert.deepEqual(plain(await panel.fn.featurePickWithAI("How does fuel work?", [], index)), { error: "private" });
  assert.equal(sent.length, 0);
  await press(".private-allow");
  assert.equal(sent.length, 0, "allowing sends nothing by itself when no question is waiting");
  assert.ok((await panel.fn.featurePickWithAI("How does fuel work?", [], index)).picks);
  assert.equal(sent.length, 1);

  const unknown = privatePanel({ meta: () => new Response("{}", { status: 500 }) });
  await ask(unknown.panel, "How does the engine work?");
  assert.equal(unknown.sent.length, 0);
  assert.equal(plain(unknown.panel.run("chatMessages")).at(-1).error, true);
});

test("a public repo is never asked about", async () => {
  const { panel, sent } = privatePanel({ meta: { default_branch: "main", private: false } });
  await ask(panel, "How does the engine work?");
  assert.ok(sent.length > 0);
  assert.notEqual(panel.el("private-note").hidden, false);
});

// ── Files ────────────────────────────────────────────────────────────────────
test("the box says to mention files; an answer whose citations don't check out offers to change its files", () => {
  const html = require("fs").readFileSync(require("path").join(__dirname, "../extension/panel/sidepanel.html"), "utf8");
  assert.match(html, /Mention files for best results!/);
  const { fn } = loadPanel();
  const sources = [{ path: "src/a.ts", start: 1, end: 20 }];
  assert.match(fn.citationNoteHtml("See `src/a.ts:90`.", sources, { editable: true }), /class="note-files">Change the files it read</);
  assert.match(fn.citationNoteHtml("word ".repeat(100), sources, { editable: true }), /note-files/, "and one that cites nothing");
  assert.doesNotMatch(fn.citationNoteHtml("See `src/a.ts:90`.", sources), /note-files/, "not where the file list can't be changed (a PR)");
  assert.equal(fn.citationNoteHtml("See `src/a.ts:9`.", sources, { editable: true }), "", "a checked answer gets no note");
});

// ── Welcome (every open: the set-up steps, or just the logo once set up) ─────
test("welcomeMode: the set-up steps until signed in and an AI provider is set, then just the logo", () => {
  assert.equal(pure.welcomeMode({}), "setup");
  assert.equal(pure.welcomeMode({ githubToken: "gho_x" }), "setup");
  assert.equal(pure.welcomeMode({ aiReady: true }), "setup");
  assert.equal(pure.welcomeMode({ githubToken: "gho_x", aiReady: true }), "splash");
  // Ollama counts as set up with no key
  const local = askPanel({ configured: false });
  local.run(`aiProvider = "ollama"; githubToken = "gho_x"`);
  assert.equal(local.fn.openWelcome(), "splash");
});

test("every open shows the welcome; a step already done is ticked", () => {
  const panel = askPanel(); // an AI key, not signed in
  assert.equal(panel.fn.openWelcome(), "setup");
  assert.equal(panel.el("welcome").hidden, false);
  assert.equal(panel.el("welcome").classList.contains("is-splash"), false);
  assert.equal(panel.el("welcome-step-ai").classList.contains("is-done"), true);
  assert.equal(panel.el("welcome-step-github").classList.contains("is-done"), false);
  assert.equal(panel.el("main-content").style.display, "none");
});

test("signed in with an AI provider: just the logo, then on to the repo by itself", async () => {
  const panel = askPanel();
  panel.setToken("gho_x");
  assert.equal(panel.fn.openWelcome(), "splash");
  assert.equal(panel.el("welcome").classList.contains("is-splash"), true);
  assert.equal(panel.el("welcome").hidden, false);
  await tick(panel.run("WELCOME_SPLASH_MS") + 50);
  assert.equal(panel.run("welcomeOpen"), false);
  assert.equal(panel.el("welcome").hidden, true);
  assert.equal(panel.el("main-content").style.display, "");
});

test("the welcome shows ahead of the repo; the gear still reaches Settings and comes back to it", () => {
  const panel = askPanel({ configured: false });
  panel.run(`welcomeOpen = true`);
  panel.fn.applyView();
  assert.equal(panel.el("welcome").hidden, false);
  assert.equal(panel.el("main-content").style.display, "none");
  assert.equal(panel.el("not-repo-msg").style.display, "none");

  panel.el("settings-tab").classList.add("active");
  panel.fn.applyView();
  assert.equal(panel.el("welcome").hidden, true, "Settings overrides the welcome");
  assert.equal(panel.el("main-content").style.display, "");

  panel.el("settings-tab").classList.remove("active");
  panel.fn.applyView();
  assert.equal(panel.el("welcome").hidden, false, "back from Settings, the welcome is still there");
});

test("Skip for now shows the repo; off a repo, the not-a-repo screen; nothing is stored", async () => {
  const panel = askPanel({ configured: false });
  panel.run(`welcomeOpen = true`);
  await panel.fn.closeWelcome("skip");
  assert.equal(panel.run("welcomeOpen"), false);
  assert.equal(panel.el("welcome").hidden, true);
  assert.equal(panel.el("main-content").style.display, "");
  assert.equal(panel.run("lastContentTab"), "contribute");
  assert.equal((await panel.chrome.storage.local.get(null)).welcomeDone, undefined, "it shows again next time");

  const off = loadPanel();
  off.run(`welcomeOpen = true; onRepoPage = false`);
  await off.fn.closeWelcome("skip");
  assert.equal(off.el("welcome").hidden, true);
  assert.equal(off.el("not-repo-msg").style.display, "");
});

test("Set up in Ask opens the Ask tab, where the set-up button is", async () => {
  const panel = askPanel({ configured: false });
  panel.run(`welcomeOpen = true`);
  await panel.fn.closeWelcome("ask");
  assert.equal(panel.run("lastContentTab"), "chat");
  assert.equal(panel.run("welcomeOpen"), false);
});

test("signing in from Settings closes the welcome", async () => {
  const panel = askPanel({ configured: false });
  panel.run(`welcomeOpen = true; githubToken = "gho_x"`);
  await panel.fn.onGitHubTokenChanged().catch(() => {});
  assert.equal(panel.run("welcomeOpen"), false);
});

test("the panel no longer jumps to Settings when no AI key is saved", () => {
  const src = fs.readFileSync(path.join(__dirname, "..", "extension", "panel", "sidepanel.js"), "utf8");
  assert.doesNotMatch(src, /if \(!aiApiKey\) \{\s*document\.querySelector\('\.tab-btn\[data-tab="settings"\]'\)/);
  const html = fs.readFileSync(path.join(__dirname, "..", "extension", "panel", "sidepanel.html"), "utf8");
  assert.match(html, /<div id="welcome"[^>]*hidden/);
  assert.match(html, /Welcome to Repolyze/);
  assert.match(html, /class="[^"]*welcome-signin[^"]*"[^>]*>[\s\S]*?Sign in with GitHub/);
  assert.match(html, /class="[^"]*welcome-ask[^"]*"[^>]*>Set up in Ask/);
  assert.match(html, /class="[^"]*welcome-skip[^"]*"[^>]*>Skip for now/);
});
