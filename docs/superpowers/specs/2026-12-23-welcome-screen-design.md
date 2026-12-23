# Welcome screen instead of opening on Settings (short design)

## Why
With no AI key saved, the panel switches to Settings on every open (`sidepanel.js`, `if (!aiApiKey) …click()`), so a new user's first sight of Repolyze is a form. The user wants it to open with "Welcome to Repolyze", recommend signing in with GitHub, and leave AI setup to the Ask tab.

## Goals / non-goals
- Goal: a welcome screen that greets, recommends GitHub sign-in, offers AI setup as optional.
- Goal: fix **Delete saved key** showing with no key (`.btn { display:inline-flex }` beats `[hidden]`).
- Non-goal: Ollama (separate piece of work, after this ships). No change to what Contribute, Repo or Ask do.
- Anti-goal: nagging people who already use it daily.

## Approaches
- **A. Welcome until signed in or skipped** (picked by the user): shown on open while no GitHub token is saved and the user hasn't dismissed it (`welcomeDone` in storage). Daily users never see it again.
- B. Welcome on every open: always an entry point, but an extra click forever.

## Design
- New `#welcome` view in `sidepanel.html` (logo, "Welcome to Repolyze", one line on what it does), two numbered steps and a skip link:
  1. **Sign in with GitHub** — "Recommended · 5,000 requests an hour instead of 60 · read-only". Button: marks the welcome done, opens Settings at the GitHub card and starts the existing device flow (`startGitHubSignIn`); without a client ID, `openTokenSettings()`.
  2. **Ask questions with AI** — "Optional · free with Groq or Gemini". Button **Set up in Ask** marks it done and opens the Ask tab (its existing **Set up an AI provider** button).
  - **Skip for now** marks it done and shows the normal view (repo → Contribute; other pages → the existing "Find an issue" screen).
- `applyView()` gains the welcome as the first view: shown when `welcomeOpen` and Settings isn't open (the gear still reaches Settings). The repo still loads behind it.
- The automatic switch to Settings is removed. The retired-provider note (`noteProviderRetired`) still opens Settings — it only fires for an old unsupported setting.
- `welcomeDone` (a boolean) goes in `chrome.storage.local`; signing in from Settings also ends the welcome. PRIVACY.md (both copies) gets it under Settings.
- Version 1.0.1; `npm run package`.

## Tests
- Fresh panel, no token, no `welcomeDone`: welcome shown, Settings not active.
- Skip → `welcomeDone` stored, welcome hidden, Contribute shown on a repo.
- Set up in Ask → Ask tab active with the setup button. Sign in → Settings active, device flow started.
- Signed in or `welcomeDone`: no welcome.
- Delete saved key hidden with no key.

## Left to the builder
Exact copy and styling, reusing `.welcome-screen` and theme tokens.
