// The chat app: streams answers over SSE, renders clickable citations and
// source cards, manages the knowledge base. Shares the landing page's engine.
import { SPRING, Springs, initCursor, initNav, pulseHalo, reduced, wireButtons } from "./engine.js";

const $ = (s) => document.querySelector(s);
const messagesEl = $("#messages");
const questionEl = $("#question");
const sendBtn = $("#send-btn");
const turns = []; // [{role, content}] sent back for follow-up questions
let busy = false;

/* ---------- rendering ---------- */

/** Render answer text safely, turning [n] markers into citation buttons. */
function renderAnswer(bubble, text, msgEl) {
  bubble.replaceChildren();
  for (const part of text.split(/(\[\d+\])/g)) {
    const match = part.match(/^\[(\d+)\]$/);
    if (match) {
      const btn = document.createElement("button");
      btn.className = "cite";
      btn.type = "button";
      btn.textContent = match[1];
      btn.title = `Show source ${match[1]}`;
      btn.addEventListener("click", () => flashSource(msgEl, match[1]));
      bubble.append(btn);
    } else if (part) {
      bubble.append(document.createTextNode(part));
    }
  }
}

function flashSource(msgEl, n) {
  const card = msgEl.querySelector(`.source[data-n="${n}"]`);
  if (!card) return;
  card.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "nearest" });
  card.classList.add("flash");
  setTimeout(() => card.classList.remove("flash"), 1200);
}

function renderSources(msgEl, sources, cited = []) {
  const box = msgEl.querySelector(".sources");
  box.replaceChildren();
  sources.forEach((s, i) => {
    const card = document.createElement("div");
    card.className = "source" + (cited.includes(s.n) ? " cited" : "");
    card.dataset.n = s.n;
    const title = document.createElement("strong");
    const num = document.createElement("span");
    num.className = "num";
    num.textContent = `[${s.n}]`;
    title.append(num, document.createTextNode(s.title));
    card.append(title, document.createTextNode(s.snippet));
    box.append(card);
    if (!cited.length) riseIn(card, i * 40);
  });
  box.hidden = sources.length === 0;
}

function riseIn(el, delay = 0) {
  if (reduced) return;
  el.style.opacity = 0;
  new Springs({ o: 0, y: 10 }, SPRING, ({ o, y }) => {
    el.style.opacity = o;
    el.style.transform = y > 0.01 ? `translateY(${y}px)` : "none";
  }).to({ o: 1, y: 0 }, { delay });
}

function addMessage(role, text = "") {
  $("#empty")?.remove();
  const el = $("#msg-template").content.firstElementChild.cloneNode(true);
  el.classList.add(role === "user" ? "user" : "bot");
  el.querySelector(".bubble").textContent = text;
  messagesEl.append(el);
  riseIn(el);
  messagesEl.scrollTop = messagesEl.scrollHeight;
  return el;
}

/* ---------- chat ---------- */

async function ask(question) {
  question = question.trim();
  if (busy || !question) return;
  busy = true;
  sendBtn.disabled = true;
  addMessage("user", question);
  const botEl = addMessage("bot");
  botEl.classList.add("pending");
  const bubble = botEl.querySelector(".bubble");
  let answer = "";
  let sources = [];

  try {
    const res = await fetch("/api/chat/stream", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question, history: turns }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(typeof err.detail === "string" ? err.detail : `Request failed (${res.status})`);
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let sep;
      while ((sep = buffer.indexOf("\n\n")) !== -1) {
        const raw = buffer.slice(0, sep);
        buffer = buffer.slice(sep + 2);
        const event = raw.match(/^event: (.*)$/m)?.[1];
        const dataLine = raw.match(/^data: (.*)$/m)?.[1];
        if (!event || dataLine === undefined) continue;
        const data = JSON.parse(dataLine);
        if (event === "sources") {
          sources = data;
          renderSources(botEl, sources);
        } else if (event === "delta") {
          answer += data.text;
          renderAnswer(bubble, answer, botEl);
        } else if (event === "replace") {
          answer = data.text;
          renderAnswer(bubble, answer, botEl);
        } else if (event === "done") {
          botEl.querySelectorAll(".source").forEach((c) => c.classList.toggle("cited", data.cited.includes(Number(c.dataset.n))));
          const meta = [];
          if (data.model) meta.push(data.model);
          meta.push(`${(data.latency_ms / 1000).toFixed(1)}s`);
          if (data.output_tokens) meta.push(`${data.input_tokens}→${data.output_tokens} tokens`);
          botEl.querySelector(".meta").textContent = meta.join(" · ");
        } else if (event === "error") {
          throw new Error(data.message);
        }
        messagesEl.scrollTop = messagesEl.scrollHeight;
      }
    }
    turns.push({ role: "user", content: question }, { role: "assistant", content: answer });
    turns.splice(0, Math.max(0, turns.length - 12));
  } catch (err) {
    botEl.classList.add("error");
    bubble.textContent = err.message || "Something went wrong.";
  } finally {
    botEl.classList.remove("pending");
    busy = false;
    sendBtn.disabled = false;
    questionEl.focus();
  }
}

$("#composer").addEventListener("submit", (e) => {
  e.preventDefault();
  const q = questionEl.value;
  questionEl.value = "";
  questionEl.style.height = "";
  ask(q);
});
questionEl.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    $("#composer").requestSubmit();
  }
});
questionEl.addEventListener("input", () => {
  questionEl.style.height = "auto";
  questionEl.style.height = `${questionEl.scrollHeight}px`;
});
$("#suggestions").addEventListener("click", (e) => {
  if (e.target.matches(".chip-btn")) ask(e.target.textContent);
});
$("#clear-btn").addEventListener("click", () => {
  turns.length = 0;
  messagesEl.replaceChildren();
  const empty = document.createElement("div");
  empty.className = "empty";
  empty.id = "empty";
  const h = document.createElement("h1");
  h.className = "display";
  h.innerHTML = "New conversation. <em>Ask away</em>.";
  empty.append(h);
  messagesEl.append(empty);
  riseIn(empty);
});

const sidebar = $("#sidebar");
const docsBtn = $("#docs-btn");
docsBtn.addEventListener("click", () => {
  const open = sidebar.classList.toggle("open");
  docsBtn.setAttribute("aria-expanded", open);
});
document.addEventListener("pointerdown", (e) => {
  if (sidebar.classList.contains("open") && !sidebar.contains(e.target) && !docsBtn.contains(e.target)) {
    sidebar.classList.remove("open");
    docsBtn.setAttribute("aria-expanded", "false");
  }
});

/* ---------- documents ---------- */

const adminKeyEl = $("#admin-key");
adminKeyEl.value = sessionStorage.getItem("adminKey") || "";

async function loadDocuments() {
  const list = $("#doc-list");
  try {
    const docs = await (await fetch("/api/documents")).json();
    list.replaceChildren();
    if (!docs.length) {
      list.innerHTML = '<li class="mono dim">no documents yet</li>';
      return;
    }
    for (const d of docs) {
      const li = document.createElement("li");
      const name = document.createElement("span");
      name.textContent = d.title;
      name.title = d.source;
      const chunks = document.createElement("span");
      chunks.className = "chunks";
      chunks.textContent = `${d.chunk_count} chunks`;
      const del = document.createElement("button");
      del.type = "button";
      del.textContent = "✕";
      del.title = "Delete (admin key needed)";
      del.setAttribute("aria-label", `Delete ${d.title}`);
      del.addEventListener("click", () => deleteDocument(d));
      li.append(name, chunks, del);
      list.append(li);
    }
  } catch {
    list.innerHTML = '<li class="mono dim">could not load documents</li>';
  }
}

async function deleteDocument(doc) {
  if (!confirm(`Delete "${doc.title}" from the knowledge base?`)) return;
  const res = await fetch(`/api/documents/${doc.id}`, { method: "DELETE", headers: { "X-Admin-Key": adminKeyEl.value } });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    alert(err.detail || "Delete failed.");
  }
  loadDocuments();
}

$("#file-input").addEventListener("change", (e) => {
  $("#file-label").textContent = e.target.files[0]?.name || "Choose a PDF, Markdown or text file";
});

$("#upload-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const file = $("#file-input").files[0];
  const status = $("#upload-status");
  status.className = "status mono";
  if (!file) {
    status.textContent = "choose a file first";
    return;
  }
  sessionStorage.setItem("adminKey", adminKeyEl.value);
  const form = new FormData();
  form.append("file", file);
  $("#upload-btn").disabled = true;
  status.textContent = "uploading and indexing";
  try {
    const res = await fetch("/api/documents", { method: "POST", headers: { "X-Admin-Key": adminKeyEl.value }, body: form });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.detail || `Upload failed (${res.status})`);
    status.textContent = `indexed "${body.title}" (${body.chunk_count} chunks)`;
    $("#upload-form").reset();
    $("#file-label").textContent = "Choose a PDF, Markdown or text file";
    loadDocuments();
  } catch (err) {
    status.className = "status mono error";
    status.textContent = err.message;
  } finally {
    $("#upload-btn").disabled = false;
  }
});

/* ---------- startup ---------- */

wireButtons();
initCursor();
initNav();
document.querySelectorAll(".badge .pulse-dot").forEach((d) => pulseHalo(d));
riseIn($("#empty"));

(async () => {
  try {
    const cfg = await (await fetch("/api/config")).json();
    $("#app-name").textContent = cfg.app_name;
    $("#model-line").textContent = cfg.llm_provider === "bedrock" ? `bedrock · ${cfg.chat_model}` : "offline demo mode";
    if (!cfg.uploads_enabled) $("#upload-panel").hidden = true;
  } catch {
    $("#model-line").textContent = "status unavailable";
  }
  loadDocuments();
  const q = new URLSearchParams(location.search).get("q");
  if (q) {
    window.history.replaceState(null, "", "/chat");
    ask(q.slice(0, 2000));
  }
})();

