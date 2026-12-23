# Repolyze privacy policy

## 1. Effective date

_Effective and last updated: 23 December 2026_

Changes are published at this address with a new date above. The full history is in the repository's commit log.

## 2. About Repolyze

Repolyze is a free Chrome extension that helps you contribute to GitHub repositories: find issues that are free to work on, see where to start and who to ask, follow pull requests, map how a repository's code fits together, and ask questions answered from its source code.

**The short version:** Repolyze has no server of its own. Everything runs in your browser. The developer never receives, sees or stores any of your data. There are no accounts, analytics, ads or tracking, and your data is never sold.

## 3. Information we collect

**The developer collects nothing.** What follows is what the extension keeps **on your own device**, in Chrome's local extension storage (`chrome.storage.local`). It is not synced to your Google account and never reaches the developer.

| Data | Category |
|---|---|
| Your GitHub token (from **Sign in with GitHub**, or pasted), your GitHub username and avatar | Account information, authentication |
| Your AI provider, model and API key (none for Ollama) | Authentication |
| Chat history per repository (up to 50 messages) | Content you create |
| Your stack profile: languages and topics from your own public repositories and bio, and any edits you make to it | Public profile information |
| Copies of GitHub responses (issues, pull requests, files) | Website content |
| Repo maps: a repository's file paths, which files import which, file sizes, the names of functions and classes each file defines, and one-line file descriptions written by **Explain this map** (20 most recent repositories) | Website content |
| Which private repositories you allowed to be sent to which AI provider | Settings |
| Settings, such as whether the guide card shows on issue pages | Settings |

Repolyze does **not** collect payment information, location, browsing history, health or financial data, or your activity on web pages.

## 4. How information is collected

- **From you:** what you type in Settings (keys, tokens, choices) and in **Ask**.
- **From GitHub**, when you use a feature: information about the repository you're viewing (issues, pull requests, files, contributors). When you're signed in, also your own public profile and repositories, for your stack profile. Sign-in uses GitHub's device flow and asks for **no permissions (scopes)**.
- **From the browser tab:** the address of the active tab, only to tell which GitHub repository, issue or pull request you're on. On GitHub issue pages a small guide card is added; it uses the page's address and layout to place itself, never your activity on the page, and it never posts, clicks or changes anything on GitHub.

No automatic logs are kept and nothing is sent to the developer.

## 5. How and why information is used

All of it is used only to provide the extension's features, on your device:

| Use | Data |
|---|---|
| Showing issues, pull requests, briefs and the repo map | GitHub responses, repo maps |
| Higher GitHub rate limits and code search | GitHub token |
| Answering your questions in **Ask** | AI key, your question, repository content (see section 7) |
| Showing past answers | Chat history |
| Showing which issues fit your skills | Stack profile |
| Asking you only once before private code goes to an AI provider | Private-repository permissions |

**Legal bases:** the extension processes data to do what you ask it to (performance of the service you requested), and sends repository content to an AI provider only on your action, and for private repositories only after your explicit consent. Nothing is used for analytics, marketing, profiling, advertising or training AI models by the developer.

## 6. Cookies and tracking technologies

None. Repolyze uses no cookies, analytics, pixels, SDKs, ad trackers or fingerprinting. There is nothing to opt out of.

## 7. Sharing and disclosure

Data leaves your browser only to these services, only when you use a feature, and straight from your browser (never through a server of ours):

**GitHub** (`api.github.com`, `raw.githubusercontent.com`, `github.com`, `avatars.githubusercontent.com`)
- Requests for the repository you're viewing.
- Words you type in a **Find** box and, when you're signed in, code names from a question in **Ask**, go to GitHub's search.
- Your GitHub token is sent **only** to `api.github.com`, so GitHub knows the request is yours.
- GitHub's [privacy statement](https://docs.github.com/site-policy/privacy-policies/github-general-privacy-statement) applies.

**The AI provider you choose** (Google Gemini, OpenAI or Anthropic, using your own API key; or Ollama, which runs on your own computer). Only when you ask a question in **Ask**, or ask **How does … work?** on the repo map. What is sent:
- your question and recent messages in that chat;
- excerpts of the repository's files and docs (such as the README, CONTRIBUTING and config files) and an outline of its file tree;
- when your question doesn't name a file: a list of file paths and sizes to choose from, some with a short reason they're listed (such as "its code mentions login"). No code is in that list;
- when you ask about an issue or pull request: its title, description and discussion, including the GitHub usernames of the people in it; for a pull request also its changes (diff), reviews, activity and check results;
- when you click **Explain this map**: a summary of the repo map (folders, file paths and how the files connect) and excerpts of its main files;
- when a file chosen for your question is too long to send whole: a numbered list of its function and class names, parameters and one-line descriptions. No code is in that list;
- when **How does … work?** finds no function by name, or you click **Fill the gaps with AI**: your question and a numbered list of function names with their file paths, line numbers and one-line descriptions. No file contents.

**With Ollama, all of this stays on your computer:** Repolyze sends it to Ollama at `localhost:11434`, and no API key is used. Ollama's own settings decide whether it connects to anything else.

Nothing goes to an AI provider when you browse, open an issue or pull request brief, view the guide card, open the repo map, or when **How does … work?** finds the answer by name. The provider's own privacy policy applies to what you send it. **On Google Gemini's free tier, Google may use what you send to improve its products** (see the [Gemini API terms](https://ai.google.dev/gemini-api/terms)); don't ask about private code on a free Gemini key.

**Private repositories:** if your GitHub token can access a private repository, Repolyze can read it like a public one. It maps one only after you click to allow it. Before anything from it goes to an AI provider, Repolyze names the provider and asks you, once per repository and provider; until you allow it, nothing is sent. If GitHub can't confirm whether a repository is private, nothing is sent either. If that code must not leave your organisation, don't allow it.

**Nobody else.** No data is sold, rented or shared with advertisers, partners or affiliates. The developer has no data to hand over in response to legal requests or a business transfer.

**Limited use:** Repolyze's use of information follows the [Chrome Web Store User Data Policy](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq), including the Limited Use requirements.

## 8. Data retention

| Data | Kept until |
|---|---|
| GitHub token, username and avatar | You sign out, click **Delete token**, or uninstall |
| AI provider, model and key | You change it, click **Delete saved key**, or uninstall |
| Chat history (including answers about private repositories) | You click **Clear** in Ask, or uninstall |
| Stack profile | Refreshed daily while signed in; deleted on sign-out (your edits are kept) |
| Copies of GitHub responses | Up to 3 days, oldest removed first past a size limit; those read with your token are deleted on sign-out |
| Repo maps | The 20 most recent repositories; maps of private repositories are deleted on sign-out |
| Private-repository permissions | You sign out, click **Delete token**, or uninstall |
| Settings | You change them or uninstall |

Uninstalling the extension deletes everything it stored. What an AI provider or GitHub keeps is governed by their own policies.

## 9. Data security

- Every request uses HTTPS and goes straight from your browser to GitHub or your AI provider.
- Your GitHub token is only ever sent to `api.github.com`; your AI key only to the provider you chose.
- Keys and tokens are shown in password fields and can be deleted from Settings at any time.
- The guide card that runs on GitHub's pages never reads your key or token.
- Text from GitHub and AI providers is escaped before it is shown, so it can't run code in the extension.
- The extension asks for only the permissions it needs: the side panel, local storage, tabs (to read the active tab's address), and access to GitHub, the three cloud AI providers, and Ollama on your own computer (`localhost:11434` only).

**Limits:** data in Chrome's local storage is not encrypted by the extension. Anyone with access to your computer and Chrome profile could read it. Protect your device, and delete keys you no longer use.

## 10. Your rights and choices

Because all data is on your device, you exercise these rights yourself, at any time:

- **Access:** everything Repolyze stores is visible in the extension (Settings, Ask, the repo map).
- **Correction:** change your keys, model, settings and stack profile in Settings.
- **Deletion:** **Sign out** or **Delete token** removes your token, profile, everything read with your token and maps of private repositories. **Delete saved key** removes your AI key. **Clear** in Ask deletes a repository's chat history. Uninstalling deletes everything.
- **Withdrawing consent:** sign out, delete your AI key, or don't allow a private repository. Turn off the guide card in Settings.
- **Revoking access elsewhere:** revoke the app on GitHub under Settings → Applications → Authorized OAuth Apps (or delete a pasted token under Developer settings), and delete your AI key on your provider's site.
- **Portability:** the developer holds no data about you to export.
- **Ad opt-outs:** there are no ads.

Repolyze is not directed at children under 13.

Questions or concerns: [open an issue](https://github.com/Zahed-Riyaz/repolyze/issues) on Repolyze's public GitHub page.
