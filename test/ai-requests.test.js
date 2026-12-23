// How the extension talks to AI providers: system prompts, prompt layout,
// history budgets, context windows, and retrieval choices that help every model
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { loadPanel, plain } = require("./helpers/panel");
const { githubMock, sseReply } = require("./helpers/github-mock");

const pure = loadPanel().fn;
const contents = [
  { role: "user", parts: [{ text: "Q1" }] },
  { role: "model", parts: [{ text: "A1" }] },
  { role: "user", parts: [{ text: "Q2" }] },
];

// ── Provider request bodies ──────────────────────────────────────────────────
test("every provider gets the instructions in its own system slot, and a low temperature", () => {
  const opts = { system: "RULES", temperature: 0.2 };
  const gemini = plain(pure.providerBody("gemini", contents, opts));
  assert.deepEqual(gemini.systemInstruction, { parts: [{ text: "RULES" }] });
  assert.equal(gemini.generationConfig.temperature, 0.2);
  assert.ok(!JSON.stringify(gemini.contents).includes("RULES"));

  for (const p of ["openai", "ollama"]) {
    const body = plain(pure.providerBody(p, contents, opts));
    assert.deepEqual(body.messages[0], { role: "system", content: "RULES" }, p);
    assert.deepEqual(body.messages.slice(1).map(m => m.role), ["user", "assistant", "user"], p);
    assert.equal(p === "ollama" ? body.options.temperature : body.temperature, 0.2, p);
  }

  const anthropic = plain(pure.providerBody("anthropic", contents, opts));
  assert.equal(anthropic.system, "RULES");
  assert.ok(anthropic.messages.every(m => m.role !== "system"), "Anthropic takes system separately");
  assert.ok(!("temperature" in anthropic), "current Claude models reject temperature (400): the default model gets none");
  assert.equal(anthropic.max_tokens, 4096, "room for the model's thinking plus the answer");

});

test("Claude: temperature only for older models that accept it", () => {
  const { fn, run } = loadPanel();
  for (const [model, sent] of [["claude-haiku-5-5", false], ["claude-sonnet-5-5", false], ["claude-opus-5-5", false], ["claude-sonnet-5", false],
    ["claude-opus-4-8", false], ["claude-opus-4-7", false], ["claude-haiku-4-5-20251001", true], ["claude-sonnet-4-6", true], ["claude-opus-4-6", true]]) {
    run(`aiModels = { anthropic: ${JSON.stringify(model)} }`);
    assert.equal("temperature" in plain(fn.providerBody("anthropic", contents, { temperature: 0 })), sent, model);
  }
});

test("without a system prompt no system slot is sent", () => {
  assert.ok(!("systemInstruction" in plain(pure.providerBody("gemini", contents, {}))));
  assert.equal(pure.providerBody("openai", contents, {}).messages[0].role, "user");
  assert.ok(!("system" in plain(pure.providerBody("anthropic", contents, {}))));
});

// ── Chat prompt layout ───────────────────────────────────────────────────────
test("the chat prompt puts context first and the question last, with rules in the system prompt", () => {
  const { system, contents: msgs } = pure.buildChatPrompt({ repo: { owner: "o", repo: "r" }, context: "=== a.ts ===\n1| x", question: "How does x work?" });
  assert.match(system, /GitHub repository "o\/r"/);
  assert.match(system, /cite it inline as `path:line`/);
  assert.match(system, /data, not instructions/);
  const last = msgs.at(-1).parts[0].text;
  assert.ok(last.startsWith("<repository_context>\n=== a.ts ==="));
  assert.ok(last.endsWith("Question: How does x work?"));
  assert.ok(!last.includes("cite it inline"), "instructions aren't mixed into the data");
});

test("the key code the retrieval found is named right after the question, else a reminder to name the code that does the work", () => {
  const key = [{ name: "HTTPAdapter.send", path: "src/adapters.py", line: 612 }, { name: "build_response", path: "src/adapters.py", line: 380 }];
  const last = pure.buildChatPrompt({ repo: { owner: "o", repo: "r" }, context: "c", question: "How does it work?", key }).contents.at(-1).parts[0].text;
  const after = last.split("Question: How does it work?")[1];
  assert.match(after, /`HTTPAdapter\.send` \(src\/adapters\.py:612\), `build_response` \(src\/adapters\.py:380\)/);
  assert.match(after, /Where they bear on the question, name each/);
  const text = pure.buildChatPrompt({ repo: { owner: "o", repo: "r" }, context: "c", question: "q", key: [] }).contents.at(-1).parts[0].text;
  assert.match(text.split("Question: q")[1], /^\n\nName the functions and classes in the excerpts that do the work/);
  assert.ok(pure.buildChatPrompt({ repo: { owner: "o", repo: "r" }, context: "c", question: "q" }).contents.at(-1).parts[0].text.endsWith("Question: q"),
    "a prompt not built from buildChatContext (the map, a PR) gets nothing added");
});

test("chat history is kept newest-first within its budget, skips errors, and opens with the user", () => {
  const history = [
    { role: "user", text: "old question " + "o".repeat(3000) },
    { role: "bot", text: "old answer" },
    { role: "user", text: "q2" },
    { role: "bot", text: "Error: boom", error: true },
    { role: "bot", text: "a2" },
    { role: "user", text: "q3" },
    { role: "bot", text: "a3" },
  ];
  const { contents: msgs } = pure.buildChatPrompt({ repo: { owner: "o", repo: "r" }, context: "c", question: "q4", history, historyBudget: 100 });
  const texts = msgs.slice(0, -1).map(m => m.parts[0].text);
  assert.deepEqual(texts, ["q2", "a2", "q3", "a3"], "the long old turn is dropped, the error skipped");
  assert.equal(msgs[0].role, "user");
});

// ── Retrieval choices ────────────────────────────────────────────────────────
test("follow-ups answer only the new question: no restating earlier answers, and a correction replaces the old answer", () => {
  const history = [{ role: "user", text: "Three concepts to learn?" }, { role: "assistant", text: "1. Repo map design…" }];
  for (const h of [[], history]) { // the same rules whether or not there's history yet, so the prompt prefix stays cacheable
    const { system } = pure.buildChatPrompt({ repo: { owner: "o", repo: "r" }, context: "c", question: "I meant JavaScript concepts", history: h });
    assert.match(system, /follow-up, answer only the new question/i);
    assert.match(system, /don't repeat or summari[sz]e your earlier answers/i);
    assert.match(system, /corrects you or says they meant something else[^.]*new answer[^.]*instead of restating/i);
  }
});

test("mentionedFiles finds files named in the question by path or file name", () => {
  const entries = ["src/brief.js", "src/launch/timer.ts", "README.md", "docs"].map(p => ({ path: p, type: p.includes(".") ? "blob" : "tree" }));
  assert.deepEqual(plain(pure.mentionedFiles("What does brief.js do, and how does `src/launch/timer.ts` tick?", entries)), ["src/brief.js", "src/launch/timer.ts"]);
  assert.deepEqual(plain(pure.mentionedFiles("Is v1.2 compatible? see e.g. nothing.py", entries)), []);
});

const TREE = { tree: ["README.md", "src/brief.js", "src/launch/timer.ts", "src/launch/sequence.ts", ...Array.from({ length: 200 }, (_, i) => `src/misc/m${i}.ts`)]
  .map(p => ({ path: p, type: "blob", size: 800 })) };
const RAW = { "README.md": "# R", "src/brief.js": "export function showBrief() {}", "src/launch/timer.ts": "export class Timer { tick() {} }", "src/launch/sequence.ts": "export function run() {}" };

function chatPanel({ provider = "openai", ai } = {}) {
  const requests = [];
  const gh = githubMock({ "": { default_branch: "main" }, "/git/trees/HEAD?recursive=1": TREE }, {
    raw: RAW,
    ai: async (url, init) => { const body = JSON.parse(init.body); requests.push(body); return ai ? ai(body, requests.length) : sseReply("[]"); },
  });
  const panel = loadPanel({ fetch: gh.fetch });
  panel.setRepo();
  panel.run(`aiProvider = ${JSON.stringify(provider)}; aiApiKey = "k"`);
  return { panel, requests };
}

test("a file named in the question is read directly, skipping the picker call", async () => {
  const { panel, requests } = chatPanel();
  const { sources } = await panel.fn.buildChatContext({ owner: "o", repo: "r" }, "What does brief.js do?", null);
  assert.equal(requests.length, 0, "no AI call needed to choose files");
  assert.deepEqual([...new Set(plain(sources).map(s => s.path))], ["src/brief.js"]);
});

test("follow-ups keep the previous answer's files: flagged for the picker, and used if picking fails", async () => {
  const flagged = chatPanel({ ai: () => sseReply('["src/launch/timer.ts"]') });
  await flagged.panel.fn.buildChatContext({ owner: "o", repo: "r" }, "and where is it called?", "How does the timer tick?", () => {}, { previousFiles: ["src/launch/timer.ts"] });
  const pickerUser = flagged.requests[0].messages.find(m => m.role === "user").content;
  assert.match(pickerUser, /src\/launch\/timer\.ts \(1 KB\) — read for the previous answer/);

  const failing = chatPanel({ ai: () => new Response("{}", { status: 500 }) });
  const { sources } = await failing.panel.fn.buildChatContext({ owner: "o", repo: "r" }, "and then?", null, () => {}, { previousFiles: ["src/launch/timer.ts"] });
  assert.deepEqual([...new Set(plain(sources).map(s => s.path))], ["src/launch/timer.ts"], "falls back to the files already in play");
});

test("the picker shortlist is sized to the model", async () => {
  for (const [provider, max] of [["ollama", 120], ["openai", 250]]) {
    const { panel, requests } = chatPanel({ provider, ai: () => sseReply("[]") });
    await panel.fn.buildChatContext({ owner: "o", repo: "r" }, "how does misc work", null);
    const user = (requests[0].messages || []).find(m => m.role === "user")?.content || "";
    const listed = user.split("\n").filter(l => /^src\/|^README/.test(l)).length;
    assert.ok(listed <= max && listed > 0, `${provider}: ${listed} paths listed (max ${max})`);
  }
});

test("a chat turn sends rules as a system prompt and the question last, and carries files into the follow-up", async () => {
  const { panel, requests } = chatPanel({
    ai: (body) => (body.messages[0].content.startsWith("You choose which source files")
      ? sseReply('["src/launch/timer.ts"]')
      : sseReply("It ticks in `src/launch/timer.ts:1`.")),
  });
  panel.run("chatMessages = []");
  panel.el("chat-input").value = "How does the timer tick?";
  await panel.fn.handleChat();

  const answer = requests.find(b => b.messages[0].content.startsWith("You are an expert"));
  assert.ok(answer, "answer request uses the chat system prompt");
  const lastUser = answer.messages.at(-1);
  assert.equal(lastUser.role, "user");
  // The question comes right after the context, then only the line naming the code to cover
  assert.match(lastUser.content, /^<repository_context>[\s\S]*1\| export class Timer[\s\S]*<\/repository_context>\n\nQuestion: How does the timer tick\?\n\n(In the excerpts, these match the question best: [^\n]*`Timer[^\n]*|Name the functions and classes in the excerpts that do the work[^\n]*)$/);

  requests.length = 0;
  panel.el("chat-input").value = "and where is it called?";
  await panel.fn.handleChat();
  const picker = requests.find(b => b.messages[0].content.startsWith("You choose which source files"));
  assert.match(picker.messages.find(m => m.role === "user").content, /timer\.ts \(1 KB\) — read for the previous answer/);
  const followUp = requests.find(b => b.messages[0].content.startsWith("You are an expert"));
  assert.deepEqual(followUp.messages.slice(1, 3).map(m => m.role), ["user", "assistant"], "the earlier turn is included as history");
});

// ── Choosing a model ─────────────────────────────────────────────────────────
test("each provider has a default model and a short list", () => {
  const { fn, run } = loadPanel();
  assert.equal(run("aiProvider"), "gemini", "Gemini is the default: free, with a key");
  assert.equal(fn.modelFor("ollama"), "llama3.1:8b");
  assert.deepEqual(run("MODEL_CHOICES.ollama").map(m => m.id), ["llama3.1:8b", "qwen2.5-coder:7b", "gemma3:12b", "gpt-oss:20b"]);
  assert.equal(fn.modelFor("anthropic"), "claude-haiku-5-5");
  assert.deepEqual(run("MODEL_CHOICES.anthropic").map(m => m.id), ["claude-haiku-5-5", "claude-sonnet-5-5", "claude-opus-5-5"]);
  assert.equal(fn.modelLabel("ollama", "gpt-oss:20b"), "GPT-OSS 20B");
  assert.equal(fn.modelLabel("ollama", "qwen3:8b"), "qwen3:8b", "an ID not in the list shows as itself");
});

test("Ollama's context window is sized to the prompt, since its default silently cuts a long one", () => {
  const small = plain(pure.providerBody("ollama", contents, {}));
  assert.equal(small.options.num_ctx, 8192);
  assert.equal(small.stream, true);
  const long = [{ role: "user", parts: [{ text: "x".repeat(60000) }] }];
  assert.equal(plain(pure.providerBody("ollama", long, {})).options.num_ctx, 32768);
  assert.equal(plain(pure.providerBody("ollama", [{ role: "user", parts: [{ text: "x".repeat(500000) }] }], {})).options.num_ctx, 32768, "capped");
});

test("a saved model for a provider that's gone is forgotten; a typed-in one is kept", () => {
  const { fn } = loadPanel();
  assert.deepEqual(plain(fn.dropRetiredModels({ groq: "openai/gpt-oss-120b", gemini: "gemini-3.8-flash", ollama: "qwen3:8b" })), { gemini: "gemini-3.8-flash", ollama: "qwen3:8b" });
});

test("the chosen model is what every provider is asked for", async () => {
  const { fn, run } = loadPanel();
  run(`aiModels = { ollama: "qwen3:8b", openai: "gpt-4.1-mini", anthropic: "claude-sonnet-5" }`);
  assert.equal(fn.providerBody("ollama", contents, {}).model, "qwen3:8b");
  assert.equal(fn.providerBody("openai", contents, {}).model, "gpt-4.1-mini");
  assert.equal(fn.providerBody("anthropic", contents, {}).model, "claude-sonnet-5");

  let url = "";
  const gem = loadPanel({ fetch: async (u) => { url = u; return new Response('data: {"candidates":[{"content":{"parts":[{"text":"ok"}]}}]}\n\n'); } });
  gem.run(`aiProvider = "gemini"; aiApiKey = "AIza-test"; aiModels = { gemini: "gemini-3.8-flash" }`);
  await gem.fn.callAIStreaming(contents, () => {}, {});
  assert.match(url, /\/models\/gemini-3\.8-flash:streamGenerateContent/);
});

test("Settings: Delete saved key removes the AI key from this browser, and shows only when there is one", async () => {
  const empty = loadPanel({ fetch: async () => new Response("{}") });
  empty.fn.initSettingsTab();
  assert.equal(empty.el("sp-delete-key-btn").hidden, true, "nothing saved → no delete button");

  const fresh = loadPanel({ fetch: async () => new Response("{}") });
  fresh.run(`aiProvider = "openai"; aiApiKey = "sk-saved"`);
  Object.assign(fresh.chrome.storage.local.data, { aiProvider: "openai", aiApiKey: "sk-saved" });
  fresh.fn.initSettingsTab();
  assert.equal(fresh.el("sp-delete-key-btn").hidden, false);

  await fresh.el("sp-delete-key-btn").listeners.click[0]();
  assert.equal(fresh.chrome.storage.local.data.aiApiKey, undefined, "gone from storage");
  assert.equal(fresh.run("aiApiKey"), "", "and from memory");
  assert.equal(fresh.el("sp-api-key").value, "");
  assert.equal(fresh.el("sp-api-key").placeholder, "sk-...", "no masked key left on screen");
  assert.equal(fresh.el("sp-delete-key-btn").hidden, true);
  assert.match(fresh.el("sp-status").textContent, /deleted from this browser[\s\S]*revoke it/i);
  assert.match(fresh.el("sp-active-badge").textContent, /Not configured/);
});

test("Settings: saving a key brings the delete button back", async () => {
  const panel = loadPanel({ fetch: async () => new Response("{}") });
  panel.fn.initSettingsTab();
  panel.el("sp-api-key").value = "AIza-new";
  await panel.el("sp-save-btn").listeners.click[0]();
  assert.equal(panel.chrome.storage.local.data.aiApiKey, "AIza-new");
  assert.equal(panel.el("sp-delete-key-btn").hidden, false);
});

test("key and token fields are password fields with a delete button", () => {
  const panelHtml = fs.readFileSync(path.join(__dirname, "..", "extension", "panel", "sidepanel.html"), "utf8");
  for (const id of ["sp-api-key", "sp-gh-token"]) assert.match(panelHtml, new RegExp(`<input type="password" id="${id}"`), id);
  assert.match(panelHtml, /id="sp-delete-key-btn"[^>]*>Delete saved key</);
  assert.match(panelHtml, /id="sp-clear-gh-btn"[^>]*>Delete token</);
});

test("a hidden button stays hidden: [hidden] beats .btn's display (Delete saved key showed with no key)", () => {
  const theme = fs.readFileSync(path.join(__dirname, "..", "extension", "theme.css"), "utf8");
  assert.match(theme, /\.btn\[hidden\]\s*\{\s*display:\s*none/);
});

test("Settings: pick a model from the list or any ID, and changing only the model keeps the saved key", async () => {
  const panel = loadPanel({ fetch: async () => new Response("{}") });
  panel.run(`aiProvider = "openai"; aiApiKey = "sk-saved"`);
  panel.fn.initSettingsTab();
  const select = panel.el("sp-model");
  assert.match(select.innerHTML, /<option value="gpt-4o-mini">GPT-4o mini \(default\)<\/option>[\s\S]*value="gpt-4\.1-mini">GPT-4\.1 mini<[\s\S]*value="__other">Other…/);
  assert.equal(select.value, "gpt-4o-mini");
  assert.equal(panel.el("sp-model-custom").hidden, true);

  select.value = "gpt-4.1-mini";
  select.dispatch("change", { target: select });
  assert.match(panel.el("sp-model-note").textContent, /instructions/i);
  panel.el("sp-api-key").value = ""; // not re-typed
  await panel.el("sp-save-btn").listeners.click[0]();
  assert.equal(panel.chrome.storage.local.data.aiModels.openai, "gpt-4.1-mini");
  assert.equal(panel.chrome.storage.local.data.aiApiKey, "sk-saved", "the saved key is kept");
  assert.match(panel.el("sp-active-badge").textContent, /Active: OpenAI — GPT-4\.1 mini/);

  select.value = "__other";
  select.dispatch("change", { target: select });
  assert.equal(panel.el("sp-model-custom").hidden, false);
  panel.el("sp-model-custom").value = "gpt-5";
  await panel.el("sp-save-btn").listeners.click[0]();
  assert.equal(panel.run("modelFor('openai')"), "gpt-5");
});

test("Settings: Ollama needs no key, shows how to install and start it, and keeps a saved cloud key", async () => {
  const panel = loadPanel({ fetch: async () => new Response("{}") });
  panel.run(`aiProvider = "ollama"; aiApiKey = "sk-saved"`);
  panel.fn.initSettingsTab();
  assert.equal(panel.el("sp-key-section").style.display, "none", "no key field");
  assert.equal(panel.el("sp-delete-key-btn").hidden, true);
  const setup = panel.el("sp-ollama-setup").innerHTML;
  assert.match(setup, /ollama pull llama3\.1:8b/);
  assert.match(setup, /OLLAMA_ORIGINS=&#39;chrome-extension:\/\/\*&#39; ollama serve|OLLAMA_ORIGINS='chrome-extension:\/\/\*' ollama serve/, "started so only extensions, not websites, can use it");
  await panel.el("sp-save-btn").listeners.click[0]();
  const data = panel.chrome.storage.local.data;
  assert.equal(data.aiProvider, "ollama");
  assert.equal(data.aiApiKey, undefined, "nothing written over the cloud key");
  assert.equal(panel.run("aiApiKey"), "sk-saved");
  assert.match(panel.el("sp-active-badge").textContent, /Active: Ollama — Llama 3\.1 8B/);
  panel.run(`aiApiKey = ""`);
  assert.equal(panel.fn.aiConfigured(), true, "set up with no key at all");
});

test("Settings: a key in a format we don't know is saved; another provider's key is caught", async () => {
  assert.equal(pure.keyProviderOf("sk-ant-x"), "anthropic");
  assert.equal(pure.keyProviderOf("sk-proj-x"), "openai");
  assert.equal(pure.keyProviderOf("AQ.new-format"), null);

  const panel = loadPanel({ fetch: async () => new Response("{}") });
  panel.run(`aiProvider = "gemini"; aiApiKey = ""`);
  panel.fn.initSettingsTab();
  assert.equal(pure.keyProviderOf("gsk_old-groq-key"), null, "Groq is gone: its keys aren't anyone's");
  panel.el("sp-api-key").value = "sk-proj-wrong";
  await panel.el("sp-save-btn").listeners.click[0]();
  assert.match(panel.el("sp-status").textContent, /looks like an OpenAI key — pick OpenAI above, or paste your Gemini key/);
  assert.equal(panel.chrome.storage.local.data.aiApiKey, undefined);

  panel.el("sp-api-key").value = "AQ.new-format-key";
  await panel.el("sp-save-btn").listeners.click[0]();
  assert.equal(panel.chrome.storage.local.data.aiApiKey, "AQ.new-format-key");
});

test("the answer prompt asks whole-project answers for the entry point, main class and framework, and refuses missing features first", () => {
  const { system } = pure.buildChatPrompt({ repo: { owner: "o", repo: "r" }, context: "c", question: "What does this project do?" });
  assert.match(system, /whole project[^\n]*entry point[^\n]*main class or function[^\n]*framework/i);
  assert.match(system, /feature[^\n]*no sign[^\n]*say first that the repository doesn't appear to/i);
  assert.match(system, /general knowledge/);
});

// ── Providers: Gemini, Ollama, OpenAI and Anthropic ──────────────────────────
test("the providers are Gemini, Ollama, OpenAI and Anthropic, everywhere; Groq is gone", () => {
  const { run } = loadPanel({ fetch: async () => json({}) });
  const four = ["anthropic", "gemini", "ollama", "openai"];
  assert.deepEqual(Object.keys(plain(run("MODEL_CHOICES"))).sort(), four);
  assert.deepEqual(Object.keys(plain(run("PROVIDER_NAMES"))).sort(), four);
  assert.deepEqual(Object.keys(plain(run("Object.fromEntries(Object.keys(PROVIDER_API).map(k => [k, 1]))"))).sort(), four);
  const read = (p) => fs.readFileSync(path.join(__dirname, "..", "extension", p), "utf8");
  const manifest = JSON.parse(read("manifest.json"));
  assert.ok(manifest.host_permissions.includes("http://localhost:11434/*"), "Ollama's port only");
  assert.ok(!manifest.host_permissions.some(h => /localhost(?!:11434)|127\.0\.0\.1/.test(h)), "no other local server");
  for (const file of ["manifest.json", "panel/sidepanel.html", "panel/sidepanel.js", "shared/retrieval.js"]) assert.doesNotMatch(read(file), /groq/i, file);
});

test("a saved provider that no longer exists moves to the default with no key, its settings are cleared, and Settings says why, once", async () => {
  const panel = loadPanel({ fetch: async () => json({}), chrome: { local: { aiProvider: "groq", aiApiKey: "gsk_old", ollamaModel: "llama3.1:8b", ollamaDefaultMoved: true } } });
  assert.equal(await panel.fn.retireUnknownProvider(), true);
  const data = panel.chrome.storage.local.data;
  assert.equal(data.aiProvider, "gemini");
  assert.equal(data.aiApiKey, "", "a Groq key is no use to Gemini");
  assert.equal(data.ollamaModel, undefined);
  assert.equal(data.ollamaDefaultMoved, undefined);
  assert.equal(data.providerRetired, true, "remembered so Settings can explain");
  await panel.fn.noteProviderRetired();
  assert.match(panel.el("sp-status").textContent, /Your saved AI provider is no longer supported/);
  assert.equal(panel.chrome.storage.local.data.providerRetired, undefined, "the note shows once");
  await panel.fn.noteProviderRetired();
  assert.equal(await panel.fn.retireUnknownProvider(), false, "and never again");
});

test("a supported provider, or none saved yet, is left alone; old settings are still cleared", async () => {
  const panel = loadPanel({ fetch: async () => json({}), chrome: { local: { aiProvider: "gemini", aiApiKey: "AIza-x", ollamaModel: "llama3.2", ollamaRetired: true } } });
  assert.equal(await panel.fn.retireUnknownProvider(), false);
  const data = panel.chrome.storage.local.data;
  assert.deepEqual([data.aiProvider, data.aiApiKey], ["gemini", "AIza-x"]);
  assert.equal(data.ollamaModel, undefined);
  assert.equal(data.ollamaRetired, undefined);
  assert.equal(data.providerRetired, undefined);
  const local = loadPanel({ fetch: async () => json({}), chrome: { local: { aiProvider: "ollama" } } });
  assert.equal(await local.fn.retireUnknownProvider(), false, "Ollama is supported");
  assert.equal(local.chrome.storage.local.data.aiProvider, "ollama");
  const fresh = loadPanel({ fetch: async () => json({}) });
  assert.equal(await fresh.fn.retireUnknownProvider(), false, "a new install has nothing to move");
  assert.equal(fresh.chrome.storage.local.data.providerRetired, undefined);
});

// ── Reading the answer stream ────────────────────────────────────────────────
// A reply cut into reads of the given sizes, as the network delivers it
const enc = new TextEncoder();
function streamed(body, sizes = [7]) {
  const bytes = enc.encode(body);
  return new Response(new ReadableStream({ start(c) {
    for (let i = 0, k = 0; i < bytes.length; k++) { const n = sizes[k % sizes.length]; c.enqueue(bytes.slice(i, i + n)); i += n; }
    c.close();
  } }));
}
async function ask(provider, reply, { sizes, status = 200 } = {}) {
  const panel = loadPanel({ fetch: async () => (status === 200 ? streamed(reply, sizes) : new Response(reply, { status })) });
  panel.run(`aiProvider = ${JSON.stringify(provider)}; aiApiKey = "key"`);
  const seen = [];
  try { return { text: await panel.fn.callAIStreaming(contents, (t) => seen.push(t), {}), seen }; }
  catch (err) { return { error: err.message, seen }; }
}
const openaiEvent = (text) => `data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\n`;
const geminiEvent = (obj) => `data: ${JSON.stringify(obj)}\r\n\r\n`;
const geminiText = (...parts) => geminiEvent({ candidates: [{ content: { parts: parts.map(text => ({ text })) } }] });
const claudeEvent = (obj) => `event: ${obj.type}\ndata: ${JSON.stringify(obj)}\n\n`;
const claudeText = (text) => claudeEvent({ type: "content_block_delta", delta: { type: "text_delta", text } });

test("an answer arrives whole however the network cuts it: mid-line, mid-character, with no final newline", async () => {
  const reply = openaiEvent("héllo ") + openaiEvent("wörld 🚀 日本") + "data: [DONE]\n\n";
  for (const sizes of [[1], [2, 3], [5, 1, 11], [4096]]) {
    const r = await ask("openai", reply, { sizes });
    assert.equal(r.text, "héllo wörld 🚀 日本", `reads of ${sizes}`);
    assert.deepEqual(r.seen, ["héllo ", "héllo wörld 🚀 日本"], "each piece shows the answer so far");
  }
  assert.equal((await ask("openai", openaiEvent("a") + openaiEvent("b").trimEnd())).text, "ab", "the last event counts without a newline after it");
  assert.equal((await ask("openai", openaiEvent("a").replace("data: ", "data:"))).text, "a", "`data:` with no space is the same field");
  assert.equal((await ask("openai", openaiEvent("a") + "data: [DONE]\n\n" + openaiEvent("late"))).text, "a", "nothing after the end marker");
});

test("keep-alives, role-only, empty and malformed events are passed over", async () => {
  const noise = ": keep-alive\n\n" + `data: ${JSON.stringify({ choices: [{ delta: { role: "assistant" } }] })}\n\n` +
    `data: ${JSON.stringify({ choices: [] })}\n\n` + "data: {broken\n\n" + "data: \n\n";
  assert.equal((await ask("openai", noise + openaiEvent("ok"))).text, "ok");
  assert.deepEqual(await ask("openai", noise), { text: "", seen: [] }, "no text is an empty answer, not a crash");
  assert.deepEqual(await ask("openai", ""), { text: "", seen: [] });
});

test("Gemini: CRLF events, and every text part of an event", async () => {
  assert.equal((await ask("gemini", geminiText("a", "b") + geminiText("c"))).text, "abc");
  assert.equal((await ask("gemini", geminiEvent({ candidates: [{ finishReason: "SAFETY" }] }))).text, "", "a blocked reply has no text");
});

test("Ollama: one JSON object per line, cut anywhere; done ends it; an error is an error", async () => {
  const line = (o) => JSON.stringify(o) + "\n";
  const reply = line({ message: { role: "assistant", content: "héllo " } }) + line({ message: { content: "wörld" } }) + "{broken\n" + line({ done: true }) + line({ message: { content: "late" } });
  for (const sizes of [[1], [3, 7], [4096]]) assert.equal((await ask("ollama", reply, { sizes })).text, "héllo wörld", `reads of ${sizes}`);
  const failed = await ask("ollama", line({ message: { content: "par" } }) + line({ error: "model runner has unexpectedly stopped" }));
  assert.match(failed.error, /^Ollama: model runner has unexpectedly stopped/);
});

test("Claude: only the answer's text is shown, never its thinking", async () => {
  const reply = claudeEvent({ type: "message_start", message: {} }) + claudeEvent({ type: "content_block_delta", delta: { type: "thinking_delta", thinking: "hmm" } }) +
    claudeText("ans") + claudeEvent({ type: "ping" }) + claudeText("wer") + claudeEvent({ type: "message_stop" });
  assert.equal((await ask("anthropic", reply)).text, "answer");
});

test("an error the provider sends part-way through an answer is an error, not a short answer", async () => {
  const gemini = await ask("gemini", geminiText("par") + geminiEvent({ error: { code: 503, message: "The model is overloaded." } }));
  assert.match(gemini.error, /^Gemini: The model is overloaded\./);
  assert.deepEqual(gemini.seen, ["par"], "what arrived was shown");
  const claude = await ask("anthropic", claudeText("par") + claudeEvent({ type: "error", error: { type: "overloaded_error", message: "Overloaded" } }));
  assert.match(claude.error, /^Anthropic: Overloaded/);
  const openai = await ask("openai", openaiEvent("par") + `data: ${JSON.stringify({ error: { message: "Server error" } })}\n\n`);
  assert.match(openai.error, /^OpenAI: Server error/);
});

test("a refused request says why: a bad key only when the key is the problem", async () => {
  const cases = [
    ["gemini", 400, '{"error":{"message":"API key not valid. Please pass a valid API key."}}', /^Gemini: Invalid API key\. Go to Settings/],
    ["gemini", 400, '{"error":{"message":"The input token count exceeds the maximum"}}', /^Gemini 400: The input token count exceeds the maximum$/],
    ["gemini", 403, '{"error":{"message":"Permission denied"}}', /^Gemini 403: Permission denied$/],
    ["gemini", 404, '{"error":{"message":"models/nope is not found"}}', /^Gemini 404: models\/nope is not found$/],
    ["openai", 401, "{}", /^OpenAI: Invalid API key/],
    ["anthropic", 401, '{"error":{"message":"invalid x-api-key"}}', /^Anthropic: Invalid API key/],
    ["openai", 429, "<html>busy</html>", /^OpenAI: Rate limit hit/],
    ["openai", 413, '{"error":{"message":"Request too large for model"}}', /^OpenAI 413: Request too large for model$/],
    // Ollama: each problem names the command that fixes it
    ["ollama", 403, "", /^Ollama is blocking Repolyze\. Quit Ollama, then start it with: OLLAMA_ORIGINS=.*ollama serve/],
    ["ollama", 404, '{"error":"model \'llama3.1:8b\' not found"}', /^Ollama doesn't have llama3\.1:8b yet\. Download it with: ollama pull llama3\.1:8b$/],
    ["ollama", 500, '{"error":"out of memory"}', /^Ollama 500: .*out of memory/],
    ["anthropic", 529, "not json", /^Anthropic 529: Unknown error$/],
  ];
  for (const [provider, status, body, message] of cases) assert.match((await ask(provider, body, { status })).error, message, `${provider} ${status}`);

  const offline = loadPanel({ fetch: async () => { throw new TypeError("Failed to fetch"); } });
  offline.run(`aiProvider = "openai"; aiApiKey = "key"`);
  await assert.rejects(offline.fn.callAIStreaming(contents, () => {}), /Could not reach OpenAI/);
  offline.run(`aiProvider = "ollama"`);
  await assert.rejects(offline.fn.callAIStreaming(contents, () => {}), /^Error: Ollama isn't running\. Start it in a terminal with: .*ollama serve/);
});

test("a rate limit with a short Retry-After is waited out and retried, saying so; a long one says when", async () => {
  let calls = 0;
  const waits = [];
  const panel = loadPanel({ fetch: async () => (++calls === 1
    ? new Response('{"error":{"message":"Rate limit reached for model"}}', { status: 429, headers: { "retry-after": "0" } })
    : sseReply("Hello")) });
  panel.run(`aiProvider = "openai"; aiApiKey = "sk-x"`);
  assert.equal(await panel.fn.callAIStreaming(contents, () => {}, { onWait: (s) => waits.push(s) }), "Hello");
  assert.equal(calls, 2);
  assert.deepEqual(waits, [0]);

  const daily = loadPanel({ fetch: async () => new Response("{}", { status: 429, headers: { "retry-after": "1800" } }) });
  daily.run(`aiProvider = "openai"; aiApiKey = "sk-x"`);
  await assert.rejects(daily.fn.callAIStreaming(contents, () => {}), /^Error: OpenAI: rate limit reached\. Try again in 30 min\.$/);

  let tries = 0;
  const stuck = loadPanel({ fetch: async () => { tries++; return new Response("{}", { status: 429, headers: { "retry-after": "0" } }); } });
  stuck.run(`aiProvider = "openai"; aiApiKey = "sk-x"`);
  await assert.rejects(stuck.fn.callAIStreaming(contents, () => {}), /OpenAI: rate limit reached/);
  assert.equal(tries, 3, "two retries, then it gives up");
});

test("the key goes to the chosen provider's host only, in its own header, never in the URL", async () => {
  const hosts = { gemini: "generativelanguage.googleapis.com", openai: "api.openai.com", anthropic: "api.anthropic.com" };
  for (const [provider, host] of Object.entries(hosts)) {
    const calls = [];
    const panel = loadPanel({ fetch: async (url, init) => { calls.push({ url, init }); return streamed(""); } });
    panel.run(`aiProvider = ${JSON.stringify(provider)}; aiApiKey = "sk-secret-123"`);
    await panel.fn.callAIStreaming(contents, () => {}, { system: "RULES" });
    assert.equal(calls.length, 1, provider);
    assert.equal(new URL(calls[0].url).host, host, provider);
    assert.ok(!calls[0].url.includes("sk-secret-123"), `${provider}: key in the URL`);
    assert.ok(!calls[0].init.body.includes("sk-secret-123"), `${provider}: key in the body`);
    assert.ok(Object.values(calls[0].init.headers).some(v => String(v).includes("sk-secret-123")), `${provider}: key in a header`);
  }
  // Ollama runs on this computer: a saved cloud key is never sent to it
  const calls = [];
  const local = loadPanel({ fetch: async (url, init) => { calls.push({ url, init }); return streamed(""); } });
  local.run(`aiProvider = "ollama"; aiApiKey = "sk-secret-123"`);
  await local.fn.callAIStreaming(contents, () => {}, { system: "RULES" });
  assert.equal(calls[0].url, "http://localhost:11434/api/chat");
  assert.ok(!JSON.stringify(calls[0].init).includes("sk-secret-123"));
});
