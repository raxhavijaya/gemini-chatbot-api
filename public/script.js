// public/script.js
document.addEventListener("DOMContentLoaded", () => {
  const chatForm = document.getElementById("chat-form");
  const userInput = document.getElementById("user-input");
  const chatBox = document.getElementById("chat-box");
  const emptyState = document.getElementById("empty-state");
  const sendBtn = document.getElementById("send-btn");
  const fabJump = document.getElementById("fab-jump");
  const fileInput = document.getElementById("file-input");
  const attachBar = document.getElementById("attach-bar");

  if (!chatForm || !userInput || !chatBox) {
    console.error("Required HTML elements not found.");
    return;
  }

  // ── State ───────────────────────────────────────────────────────────────────
  let chatHistory = []; // riwayat chat {role, content}[]
  let pending = false; // blokir submit ganda
  let autoScrollLocked = false; // true saat user scroll ke atas
  let pendingAttachments = []; // {name,url,mime,size} untuk pesan berikutnya

  // ── Utils waktu & scroll ────────────────────────────────────────────────────
  function formatTime(ts = Date.now()) {
    const d = new Date(ts);
    return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  }
  function isAtBottom() {
    const threshold = 24;
    return (
      chatBox.scrollHeight - chatBox.scrollTop - chatBox.clientHeight <
      threshold
    );
  }
  function safeScrollToBottom() {
    if (!autoScrollLocked) {
      chatBox.scrollTo({ top: chatBox.scrollHeight, behavior: "smooth" });
    }
  }
  chatBox.addEventListener("scroll", () => {
    autoScrollLocked = !isAtBottom();
    fabJump?.classList.toggle("hidden", !autoScrollLocked);
  });
  fabJump?.addEventListener("click", () => {
    autoScrollLocked = false;
    safeScrollToBottom();
  });

  // ── Markdown renderer (AMAN) untuk pesan BOT ────────────────────────────────
  // Fitur: bullet list (* / -), **bold**, `inline code`, ``` code block ```
  function renderMarkdownSafe(input) {
    const src = String(input ?? "");
    const lines = src.split(/\r?\n/);
    const blocks = [];
    let inCode = false,
      buf = [];
    for (const ln of lines) {
      if (/^```/.test(ln.trim())) {
        if (inCode) {
          blocks.push({ type: "code", text: buf.join("\n") });
          buf = [];
          inCode = false;
        } else {
          if (buf.length) {
            blocks.push({ type: "text", text: buf.join("\n") });
            buf = [];
          }
          inCode = true;
        }
      } else {
        buf.push(ln);
      }
    }
    if (buf.length)
      blocks.push({ type: inCode ? "code" : "text", text: buf.join("\n") });

    const esc = (s) =>
      s
        .replaceAll(/&/g, "&amp;")
        .replaceAll(/</g, "&lt;")
        .replaceAll(/>/g, "&gt;");

    const out = [];
    for (const b of blocks) {
      if (b.type === "code") {
        out.push(`<pre><code>${esc(b.text)}</code></pre>`);
        continue;
      }
      const ll = b.text.split("\n");
      let inList = false;
      const buf2 = [];
      const flush = () => {
        if (inList) {
          buf2.push("</ul>");
          inList = false;
        }
      };
      for (let raw of ll) {
        let line = esc(raw);
        // **bold**
        line = line.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
        // `inline code`
        line = line.replace(/`([^`]+)`/g, "<code>$1</code>");

        const m = line.match(/^\s*[\*\-]\s+(.*)$/);
        if (m) {
          if (!inList) {
            inList = true;
            buf2.push("<ul>");
          }
          buf2.push(`<li>${m[1]}</li>`);
        } else {
          flush();
          buf2.push(line === "" ? "<br>" : line + "<br>");
        }
      }
      flush();
      out.push(buf2.join(""));
    }
    return out.join("");
  }

  // ── Render bubble pesan ─────────────────────────────────────────────────────
  function appendMessage(role, content, opts = { thinking: false, media: [] }) {
    if (emptyState) emptyState.classList.add("hidden");

    const el = document.createElement("div");
    el.classList.add("message", role);
    if (opts.thinking) el.classList.add("thinking");

    const body = document.createElement("div");
    body.className = "message-body";

    // Konten teks:
    if (role === "model" && !opts.thinking) {
      body.innerHTML = renderMarkdownSafe(content || "");
    } else {
      body.textContent = content || "";
    }

    // Media (gambar) inline—hanya render kalau ada
    const images = Array.isArray(opts.media)
      ? opts.media.filter((m) => m?.mime?.startsWith("image/") && m?.url)
      : [];
    if (images.length) {
      const grid = document.createElement("div");
      grid.className = "media-grid";
      images.forEach((imgMeta) => {
        const img = document.createElement("img");
        img.className = "msg-image";
        img.src = imgMeta.url;
        img.alt = imgMeta.name || "attachment";
        img.loading = "lazy";
        grid.appendChild(img);
      });
      body.appendChild(grid);
    }

    const time = document.createElement("div");
    time.className = "timestamp";
    time.textContent = formatTime();

    el.appendChild(body);
    el.appendChild(time);
    chatBox.appendChild(el);
    safeScrollToBottom();
    return el;
  }

  // ── Upload file → /api/upload ───────────────────────────────────────────────
  async function uploadFile(file) {
    const form = new FormData();
    form.append("file", file);
    const res = await fetch("/api/upload", { method: "POST", body: form });
    if (!res.ok) throw new Error(`Upload gagal: HTTP ${res.status}`);
    const data = await res.json();
    if (!data?.ok) throw new Error(data?.error?.message || "Upload gagal");
    return data.file; // { name, url, mime, size }
  }

  function renderAttachBar() {
    if (!attachBar) return;
    if (!pendingAttachments.length) {
      attachBar.classList.add("hidden");
      attachBar.innerHTML = "";
      return;
    }
    attachBar.classList.remove("hidden");
    attachBar.innerHTML = "";
    pendingAttachments.forEach((f, idx) => {
      const chip = document.createElement("div");
      chip.className = "attach-chip";
      chip.innerHTML = `
        <span>📎</span>
        <a href="${f.url}" target="_blank" rel="noopener">${f.name}</a>
        <button type="button" aria-label="Hapus" data-idx="${idx}">×</button>
      `;
      chip.querySelector("button").addEventListener("click", (e) => {
        const i = Number(e.currentTarget.dataset.idx);
        pendingAttachments.splice(i, 1);
        renderAttachBar();
      });
      attachBar.appendChild(chip);
    });
  }

  fileInput?.addEventListener("change", async () => {
    const file = fileInput.files?.[0];
    if (!file) return;
    try {
      sendBtn?.setAttribute("disabled", "true");
      const uploaded = await uploadFile(file);
      pendingAttachments.push(uploaded);
      renderAttachBar();
    } catch (err) {
      console.error(err);
      appendMessage(
        "model",
        "⚠️ Upload gagal. Coba file lain atau kecilkan ukuran."
      );
    } finally {
      fileInput.value = "";
      sendBtn?.removeAttribute("disabled");
    }
  });

  // ── Submit chat ─────────────────────────────────────────────────────────────
  chatForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (pending) return;

    const userMessage = userInput.value.trim();
    if (!userMessage && pendingAttachments.length === 0) return;

    // Tampilkan ringkasan lampiran di bubble user (opsional)
    let contentToShow = userMessage;
    if (pendingAttachments.length) {
      const files = pendingAttachments.map((f) => f.name).join(", ");
      contentToShow += (contentToShow ? "\n" : "") + `(melampirkan: ${files})`;
    }

    // Simpan & render pesan user
    chatHistory.push({
      role: "user",
      content: userMessage || "(melampirkan file)",
    });
    appendMessage("user", contentToShow, { media: pendingAttachments });
    userInput.value = "";
    userInput.focus();

    // Buat placeholder "Thinking…"
    const botMsg = appendMessage("model", "Thinking", { thinking: true });

    try {
      pending = true;
      sendBtn?.setAttribute("disabled", "true");

      const response = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: chatHistory,
          attachments: pendingAttachments, // kirim meta file ke backend (dipakai buat konteks)
        }),
      });

      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json();
      const bot = data?.response;

      // Render jawaban bot (Markdown aman)
      const bodyEl = botMsg.querySelector(".message-body");
      bodyEl.innerHTML = renderMarkdownSafe(
        bot || "Sorry, no response received."
      );
      botMsg.classList.remove("thinking");

      if (bot) {
        chatHistory.push({ role: "model", content: bot });
      }
    } catch (err) {
      console.error("Failed to get response from server:", err);
      const bodyEl = botMsg.querySelector(".message-body");
      bodyEl.textContent = "⚠️ Gagal menghubungi server. Coba lagi.";
      botMsg.classList.remove("thinking");
    } finally {
      pending = false;
      sendBtn?.removeAttribute("disabled");
      userInput.focus();
      // reset attachments setelah pesan terkirim
      pendingAttachments = [];
      renderAttachBar();
    }
  });
});
