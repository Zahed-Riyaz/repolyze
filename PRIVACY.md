# Repolyze privacy policy

_Last updated: 22 December 2026_

Repolyze is a Chrome extension that helps you contribute to GitHub repositories. It has **no server of its own**: everything runs in your browser. The developer collects nothing. There are no accounts, analytics, telemetry, ads or tracking, and your data is never sold or shared.

## What stays on your computer

These are kept in Chrome's local extension storage (`chrome.storage.local`) on your device. They are not synced to your Google account and never reach the developer.

| Data | Why | How long |
|---|---|---|
| Your GitHub token (from **Sign in with GitHub** or pasted) and your GitHub username and avatar | Higher GitHub rate limits; code search | Until you sign out, click **Delete token**, or uninstall |
| Your AI provider, model and API key | Answering questions in **Ask** | Until you change it, click **Delete saved key**, or uninstall |
| Chat history, per repository (up to 50 messages) | Showing past answers | Until you click **Clear** or uninstall |
| Your stack profile (languages and topics from your own public repositories and bio) and any edits you make to it | Showing which issues fit your skills | Refreshed daily while signed in; deleted on sign-out (your edits are kept) |
| Copies of GitHub API responses | Saving your GitHub quota | Up to 3 days, size-capped; those read with your token are deleted on sign-out |
| Repo maps: a repository's file paths, which files import which, file sizes, the names of functions and classes each file defines, and any one-line file descriptions written by **Explain** | Showing **How it runs** without reading the repo again | The 20 most recent repos; maps of private repos are deleted on sign-out |
| Which private repositories you allowed to be sent to which AI provider | Asking you only once for each | Deleted when you sign out or click **Delete token**, or uninstall |
| Settings, such as whether the guide card shows on issue pages | Remembering your choices | Until you change them or uninstall |

Uninstalling the extension deletes all of it.

## What is sent, and to whom

Repolyze sends data only to the services it needs, and only when you use them.

- **GitHub** (`api.github.com`, `raw.githubusercontent.com`, `github.com`, `avatars.githubusercontent.com`). Repolyze reads public information about the repository you're viewing: issues, pull requests, files and contributors. Your GitHub token is sent **only** to `api.github.com`, and only so GitHub knows the request is yours. Sign-in uses GitHub's device flow and asks for **no permissions (scopes)**. GitHub's own [privacy statement](https://docs.github.com/site-policy/privacy-policies/github-general-privacy-statement) applies to these requests.
- **The AI provider you choose** (Groq, Google Gemini, OpenAI or Anthropic). This happens only when you ask a question in **Ask**, or ask **How does … work?** on the repo map. What is sent:
  - your question and recent messages in that chat;
  - excerpts of the repository's files;
  - when your question doesn't name a file: a list of the repository's file paths and sizes to choose from, some with a short reason they're listed (such as "its code mentions login"). No code is in that list;
  - the text of the issue or pull request you're asking about, if any;
  - when you click **Explain this map**: a summary of the repo map (folders, file paths and how the files connect) and excerpts of its main files;
  - when a file chosen for your question is too long to send whole: a numbered list of its function and class names, with their parameters and one-line descriptions, so the model can say which ones to read. No code is in that list;
  - when you ask **How does … work?** on the repo map and no function matches it by name, or you click **Fill the gaps with AI**: your question and a numbered list of the repository's function names, with their file paths, line numbers and one-line descriptions. No file contents are sent for this step.

  The request goes straight from your browser to the provider, using your own API key, and that provider's privacy policy applies. **On Google Gemini's free tier, Google may use what you send to improve its products** (see the [Gemini API terms](https://ai.google.dev/gemini-api/terms)); don't ask about private code on a free Gemini key. Nothing goes to an AI provider when you browse, open an issue or pull request brief, view the guide card, open the repo map, or when **How does … work?** finds the answer by name.

Repolyze does **not** read your browsing history. It looks at the address of the active tab only to tell which GitHub repository, issue or pull request you're on. On GitHub issue pages it adds a small guide card. It uses the page's address and layout to place the card, never your activity on the page, and it never posts, clicks or changes anything on GitHub.

## Private repositories

If your GitHub token can access a private repository, Repolyze can read it the same way as a public one. It maps a private repository only after you click to allow it. Its contents and its map are cached locally (deleted on sign-out). Before anything from it is sent to an AI provider, Repolyze tells you which provider and asks you to allow it, once per repository and provider; until you do, nothing is sent. If GitHub can't confirm whether a repository is private, nothing is sent either. If that code must not leave your organisation, don't allow it; and avoid a free Gemini key for it (see above).

## Your control

- **Sign out** or **Delete token** in Settings removes your token, your profile and everything read with your token, including maps of private repositories. Chat history is kept until you click **Clear**, including answers about private repositories. To revoke the app's access on GitHub, go to GitHub → Settings → Applications → Authorized OAuth Apps (or delete a pasted token under Developer settings).
- **Delete saved key** in Settings removes your AI provider key from this browser. To revoke the key itself, delete it on your provider's site.
- **Clear** in Ask deletes a repository's chat history.
- Turn off the guide card on issue pages in Settings.
- Uninstall the extension to delete everything it stored.

## Limited use

Repolyze's use of information follows the [Chrome Web Store User Data Policy](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq), including the Limited Use requirements. Data is used only to provide the features described above. It is not transferred to anyone except as described here, and it is not used for advertising, for credit decisions or to train AI models by the developer.

## Children

Repolyze is not directed at children under 13.

## Changes

Changes to this policy are published at this address, with a new date at the top. The full history is in the repository's commit log.

## Contact

Questions or concerns: [open an issue](https://github.com/Zahed-Riyaz/repolyze/issues) on the project's GitHub repository.
