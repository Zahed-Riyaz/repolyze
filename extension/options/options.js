const PROVIDER_META = {
  groq: {
    label: "Groq API Key",
    placeholder: "gsk_xxxxxxxxxxxxxxxxxxxx",
    helpHtml: 'Get a free key at <a href="https://console.groq.com/keys" target="_blank">console.groq.com</a>. ' +
              'Uses <strong>Llama 3.3 70B</strong> — 14,400 req/day free.',
  },
  gemini: {
    label: "Gemini API Key",
    placeholder: "AIzaSy...",
    helpHtml: 'Get a free key at <a href="https://aistudio.google.com/app/apikey" target="_blank">aistudio.google.com</a>. ' +
              'Uses <strong>Gemini 2.5 Flash</strong> — generous free tier.',
  },
  ollama: {
    label: null,
    placeholder: null,
    helpHtml: 'Ollama at <a href="https://ollama.com" target="_blank">ollama.com</a>. The steps above install it, download the model and start it for the extension.',
  },
  openai: {
    label: "OpenAI API Key",
    placeholder: "sk-...",
    helpHtml: 'Get a key at <a href="https://platform.openai.com/api-keys" target="_blank">platform.openai.com/api-keys</a>. ' +
              'Uses <strong>GPT-4o mini</strong> — pay-as-you-go.',
  },
  anthropic: {
    label: "Anthropic API Key",
    placeholder: "sk-ant-...",
    helpHtml: 'Get a key at <a href="https://console.anthropic.com/settings/keys" target="_blank">console.anthropic.com</a>. ' +
              'Uses <strong>Claude Haiku 4.5</strong> — pay-as-you-go.',
  },
};

let selectedProvider = "groq";

document.addEventListener("DOMContentLoaded", async () => {
  const stored = await chrome.storage.local.get(["aiProvider", "aiApiKey", "ollamaModel", "githubToken"]);

  selectedProvider = stored.aiProvider || "groq";
  const savedKey = stored.aiApiKey || "";
  const savedModel = stored.ollamaModel || "";

  // Apply saved provider
  selectProvider(selectedProvider, false);

  // Populate masked key
  if (savedKey) {
    document.getElementById("ai-key").placeholder = maskKey(savedKey);
  }

  // Populate ollama model, and the terminal steps for it (ollama.js)
  if (savedModel) {
    document.getElementById("ollama-model").value = savedModel;
  }
  let setupOS = detectOS();
  const renderSetup = (os = setupOS) => {
    setupOS = os;
    const model = document.getElementById("ollama-model").value.trim() || "llama3.1:8b";
    document.getElementById("ollama-setup").innerHTML = ollamaSetupHtml({ model, os, steps: ["install", "pull", "serve", "list"] });
  };
  renderSetup();
  document.getElementById("ollama-model").addEventListener("input", () => renderSetup());
  document.getElementById("ollama-setup").addEventListener("click", (e) => handleOllamaSetupClick(e, renderSetup));

  // Populate GitHub token
  if (stored.githubToken) {
    document.getElementById("gh-token").placeholder = maskKey(stored.githubToken);
  }

  // Update badge
  updateBadge(selectedProvider, savedKey);

  // Provider card clicks
  document.querySelectorAll(".provider-card").forEach(card => {
    card.addEventListener("click", () => {
      selectedProvider = card.dataset.provider;
      selectProvider(selectedProvider, true);
    });
    // Cards are focusable divs, so give them button-like keyboard activation
    card.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); card.click(); }
    });
  });

  // Show/Hide toggles
  document.querySelectorAll(".toggle-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      const input = document.getElementById(btn.dataset.target);
      if (input.type === "password") {
        input.type = "text";
        btn.textContent = "Hide";
      } else {
        input.type = "password";
        btn.textContent = "Show";
      }
    });
  });

  // Save AI settings
  document.getElementById("save-btn").addEventListener("click", async () => {
    const toSave = { aiProvider: selectedProvider };

    if (selectedProvider === "ollama") {
      const model = document.getElementById("ollama-model").value.trim() || "llama3.1:8b";
      toSave.ollamaModel = model;
      toSave.aiApiKey = "";
    } else {
      const key = document.getElementById("ai-key").value.trim();
      if (!key) {
        showStatus("status-msg", "Enter an API key to save.", true);
        return;
      }
      toSave.aiApiKey = key;
      document.getElementById("ai-key").value = "";
      document.getElementById("ai-key").placeholder = maskKey(key);
    }

    await chrome.storage.local.set(toSave);
    updateBadge(selectedProvider, toSave.aiApiKey);
    showStatus("status-msg", "Settings saved!");
  });

  // Clear AI settings
  document.getElementById("clear-ai-btn").addEventListener("click", async () => {
    await chrome.storage.local.remove(["aiProvider", "aiApiKey", "ollamaModel"]);
    document.getElementById("ai-key").value = "";
    document.getElementById("ai-key").placeholder = PROVIDER_META[selectedProvider]?.placeholder || "";
    document.getElementById("ollama-model").value = "";
    selectedProvider = "groq";
    selectProvider("groq", false);
    updateBadge("groq", "");
    showStatus("status-msg", "Key deleted from this browser. To revoke it too, delete it on your provider's site.");
  });

  // Save GitHub token
  document.getElementById("save-gh-btn").addEventListener("click", async () => {
    const token = document.getElementById("gh-token").value.trim();
    if (!token) { showStatus("gh-status-msg", "Enter a token to save.", true); return; }
    await chrome.storage.local.set({ githubToken: token });
    document.getElementById("gh-token").value = "";
    document.getElementById("gh-token").placeholder = maskKey(token);
    showStatus("gh-status-msg", "Token saved!");
  });

  // Clear GitHub token
  document.getElementById("clear-gh-btn").addEventListener("click", async () => {
    await forgetGitHubToken(); // and everything read with it, as Sign out does
    document.getElementById("gh-token").value = "";
    document.getElementById("gh-token").placeholder = "ghp_xxxxxxxxxxxxxxxxxxxx";
    showStatus("gh-status-msg", "Token deleted from this browser. To revoke it too, delete it on GitHub → Settings → Developer settings.");
  });
});

function selectProvider(provider, clearKey) {
  // Update card active state
  document.querySelectorAll(".provider-card").forEach(c => {
    c.classList.toggle("active", c.dataset.provider === provider);
  });

  const meta = PROVIDER_META[provider];
  const keySection = document.getElementById("key-section");
  const ollamaSection = document.getElementById("ollama-section");
  const helpLinks = document.getElementById("help-links");

  if (provider === "ollama") {
    keySection.style.display = "none";
    ollamaSection.style.display = "block";
  } else {
    keySection.style.display = "block";
    ollamaSection.style.display = "none";
    document.getElementById("key-label").textContent = meta.label;
    if (clearKey) {
      document.getElementById("ai-key").value = "";
      document.getElementById("ai-key").placeholder = meta.placeholder;
    } else {
      // Only update placeholder if field is empty (don't overwrite masked key)
      if (!document.getElementById("ai-key").value) {
        document.getElementById("ai-key").placeholder = meta.placeholder;
      }
    }
  }

  helpLinks.innerHTML = meta.helpHtml;
}

function updateBadge(provider, key) {
  const badge = document.getElementById("current-provider-badge");
  const labels = { groq: "Groq (Llama 3.3)", gemini: "Gemini 2.5 Flash", ollama: "Ollama (local)", openai: "OpenAI (GPT-4o mini)", anthropic: "Anthropic (Claude Haiku 4.5)" };
  const hasKey = provider === "ollama" || !!key;
  if (hasKey) {
    badge.textContent = `Active: ${labels[provider] || provider}`;
  } else {
    badge.textContent = "Not configured — select a provider and save a key.";
  }
  badge.classList.toggle("is-ok", hasKey);
  badge.classList.toggle("is-warn", !hasKey);
}

function maskKey(key) {
  if (!key || key.length < 8) return "****";
  return key.substring(0, 6) + "****" + key.substring(key.length - 2);
}

function showStatus(elementId, msg, isError = false) {
  const el = document.getElementById(elementId);
  el.textContent = msg;
  el.classList.toggle("is-error", isError);
  setTimeout(() => { el.textContent = ""; }, 3000);
}
