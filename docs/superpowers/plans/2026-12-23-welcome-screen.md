# Welcome screen Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The panel opens with "Welcome to Repolyze" (recommend GitHub sign-in, AI optional) instead of jumping to Settings, until the user signs in or skips; plus the always-visible **Delete saved key** fix. Ships as 1.0.1.

**Architecture:** A new `#welcome` view in `sidepanel.html`, shown by `applyView()` ahead of the other views while `welcomeOpen` is true. A pure `shouldShowWelcome()` decides it from storage; one click handler `handleWelcomeClick(e)` handles its three actions. The automatic switch to Settings is removed.

**Tech Stack:** Plain JS classic scripts, `node --test` with `loadPanel()` (the tests don't run the `DOMContentLoaded` handler, so logic is reached through `panel.fn` / `panel.run`).

**Spec:** `docs/superpowers/specs/2026-12-23-welcome-screen-design.md`

## Global Constraints

- Copy: title **"Welcome to Repolyze"**; step 1 **"Sign in with GitHub"**, note "Recommended · 5,000 requests an hour instead of 60 · read-only"; step 2 **"Ask questions with AI"**, note "Optional · free with Groq or Gemini", button **"Set up in Ask"**; link **"Skip for now"**.
- Storage key `welcomeDone: true` in `chrome.storage.local`.
- Escape nothing new (static markup only). Theme tokens only; reuse `.welcome-screen`, `.welcome-logo`, `.welcome-title`, `.welcome-sub`.
- `manifest.json` version `1.0.1`. No new permissions.
- No commits without the user's say-so.

## Review Focus

- Gear clicked while the welcome shows → Settings appears; clicking the gear again returns to the welcome, not a blank pane. (Task 2 test: `settings overrides the welcome and back`.)
- Signing in from Settings with the welcome still pending → welcome never comes back. (Task 2 test: `a saved token ends the welcome`.)
- Off a repo page, Skip → the existing "Find an issue" screen, not an empty main view. (Task 2 test: `skip off a repo shows the not-a-repo screen`.)
- No sign-in client ID → the sign-in button opens the token field (`openTokenSettings`). (Task 2 test.)
- Retired-provider note still opens Settings over the welcome. (Covered by the existing `noteProviderRetired` path; no change.)

---

### Task 1: Delete saved key stays hidden with no key

**Files:**
- Modify: `extension/panel/styles.css` (next to `.sp-delete-key`, ~line 1659)
- Test: `test/ai-requests.test.js` (the existing Delete saved key test)

- [ ] **Step 1: Write the failing test** `the delete-key button's [hidden] beats .btn's display`: read `extension/panel/styles.css` and assert it matches `/\.sp-delete-key\[hidden\]\s*\{\s*display:\s*none/`.
- [ ] **Step 2: Run** `node --test test/ai-requests.test.js` → FAIL.
- [ ] **Step 3: Add** `.sp-delete-key[hidden] { display: none; }`.
- [ ] **Step 4: Run** → PASS.

### Task 2: The welcome view

**Files:**
- Modify: `extension/panel/sidepanel.html` (new `<div id="welcome" hidden>` before `#not-repo-msg`)
- Modify: `extension/panel/sidepanel.js` (`applyView`, init around line 185, new functions near `switchTab`)
- Modify: `extension/panel/styles.css` (welcome steps, under "Not-a-repo welcome")
- Test: `test/ask-ui.test.js` (new "Welcome" section)

**Interfaces:**
- Produces: `let welcomeOpen = false;` · `shouldShowWelcome({ githubToken, welcomeDone }) -> boolean` (true only when both are falsy) · `async closeWelcome(next: "skip"|"signin"|"ask") -> void` (stores `welcomeDone: true`, sets `welcomeOpen = false`, then: `"skip"` → `applyView()` (+ `switchTab(lastContentTab)` on a repo), `"ask"` → `switchTab("chat")`, `"signin"` → `signInAvailable() ? (switchTab("settings"), startGitHubSignIn()) : openTokenSettings()`) · `handleWelcomeClick(e)` dispatching `.welcome-signin`, `.welcome-ask`, `.welcome-skip` to `closeWelcome`.
- `applyView()`: when `welcomeOpen` and Settings isn't active, show `#welcome` and hide `#not-repo-msg` and `#main-content`; otherwise today's behaviour with `#welcome` hidden.
- `onGitHubTokenChanged()` (or where the token is saved): a token sets `welcomeOpen = false` and stores `welcomeDone: true`.

- [ ] **Step 1: Write the failing tests** (in `test/ask-ui.test.js`):
  - `shouldShowWelcome: only with no token and not dismissed` — `{}` → true; `{ githubToken: "t" }` → false; `{ welcomeDone: true }` → false.
  - `the welcome shows ahead of the repo and Settings isn't opened` — `panel.run("welcomeOpen = true; onRepoPage = true")`, `applyView()`; `#welcome` not hidden, `#main-content` display `none`, settings pane not active.
  - `skip stores welcomeDone and shows Contribute` — `await closeWelcome("skip")` on a repo; storage `welcomeDone === true`, `#welcome` hidden, contribute pane active.
  - `skip off a repo shows the not-a-repo screen` — `onRepoPage = false`; `#not-repo-msg` display `""`.
  - `Set up in Ask opens Ask with its setup button` — no AI key; `closeWelcome("ask")`; chat pane active, `#chat-history` contains `chat-setup-btn`.
  - `sign in opens Settings and starts the device flow` — mocked device-code endpoint; `closeWelcome("signin")`; settings active, a request to `github.com/login/device/code` recorded. Without a client ID (`AUTH.clientId = ""`): the token field's details open.
  - `settings overrides the welcome and back` — welcome open, `switchTab("settings")` → `#welcome` hidden; `switchTab(lastContentTab)` → `#welcome` shown again.
  - `a saved token ends the welcome` — welcome open, token saved through the existing path → `welcomeOpen` false, `welcomeDone` stored.
- [ ] **Step 2: Run** `node --test test/ask-ui.test.js` → the new tests FAIL.
- [ ] **Step 3: Implement** the markup (logo, title, one-line sub "Find issues you can take, see where to start, and ask the code questions.", two numbered steps with the copy above, Sign in button `.btn.btn-primary.welcome-signin`, `.btn.welcome-ask`, link-style `.welcome-skip`), the functions above, and in init: replace `if (!aiApiKey) …click()` with reading `welcomeDone` and setting `welcomeOpen = shouldShowWelcome(...)`, then `applyView()`; attach `handleWelcomeClick` to `#welcome`.
- [ ] **Step 4: Run** `node --test test/ask-ui.test.js` → PASS; `npm test` → all pass.

### Task 3: Ship 1.0.1

**Files:** `extension/manifest.json`, `PRIVACY.md`, `CLAUDE.md`, the public repo's `privacy.md`

- [ ] **Step 1:** `manifest.json` `"version": "1.0.1"`.
- [ ] **Step 2:** `PRIVACY.md` §3 Settings row and §8 Settings row mention "whether you've dismissed the welcome screen"; date line unchanged unless content changes (it does: set 23 December 2026).
- [ ] **Step 3:** `CLAUDE.md`: FR-2 says the panel opens with the welcome until sign-in or Skip (`welcomeDone`); test counts updated.
- [ ] **Step 4:** `npm test`, `npm run check`, `npm run package`; unzip and `diff -rq` against `extension/` → identical.
- [ ] **Step 5:** Report to the user; ask before committing, pushing, and copying `privacy.md` to the public repo.
