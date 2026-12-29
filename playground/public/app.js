const USER_ID = "demo-user";
const stage = document.getElementById("stage");
const thread = document.getElementById("thread");
const empty = document.getElementById("empty");
const form = document.getElementById("form");
const input = document.getElementById("input");
const send = document.getElementById("send");
const greetText = document.getElementById("greetText");
const modelLabel = document.getElementById("modelLabel");
const chatList = document.getElementById("chatList");
const settingsDlg = document.getElementById("settings");
const settingsForm = document.getElementById("settingsForm");

let inner = null;
const chats = JSON.parse(localStorage.getItem("am-chats") || "[]");

function hourGreeting() {
  const h = new Date().getHours();
  if (h < 12) return "Good morning, Aymen";
  if (h < 18) return "Good afternoon, Aymen";
  return "Good evening, Aymen";
}

function renderMd(text) {
  const el = document.createElement("div");
  el.className = "md";
  const escaped = text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
  el.innerHTML = escaped.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>").replace(/\n/g, "<br>");
  return el;
}

function ensureThread() {
  stage.classList.add("chatting");
  empty.hidden = true;
  thread.hidden = false;
  if (!inner) {
    inner = document.createElement("div");
    inner.className = "thread-inner";
    thread.append(inner);
  }
  return inner;
}

function addMessage(role, text, extra = "") {
  const wrap = ensureThread();
  const el = document.createElement("div");
  el.className = `msg ${role} ${extra}`.trim();
  if (role === "assistant" && extra !== "error") {
    el.append(renderMd(text));
  } else {
    el.textContent = text;
  }
  wrap.append(el);
  thread.scrollTop = thread.scrollHeight;
  return el;
}

function setTyping(on) {
  inner?.querySelector(".typing")?.remove();
  if (!on) return;
  const el = document.createElement("div");
  el.className = "typing";
  el.innerHTML = "<i></i><i></i><i></i>";
  ensureThread().append(el);
  thread.scrollTop = thread.scrollHeight;
}

function saveChats() {
  localStorage.setItem("am-chats", JSON.stringify(chats.slice(0, 24)));
  renderChats();
}

function renderChats() {
  chatList.innerHTML = "";
  const items = chats.length
    ? chats
    : [{ title: "New chat", active: true }];
  for (const chat of items) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "chat-item" + (chat.active ? " active" : "");
    btn.innerHTML = `<svg viewBox="0 0 24 24"><path d="m12 3 2.1 6.4H21l-5.3 3.9 2 6.5L12 16.4 6.3 19.8l2-6.5L3 9.4h6.9z"/></svg>`;
    btn.append(document.createTextNode(chat.title));
    chatList.append(btn);
  }
}

function titleFrom(message) {
  return message.length > 42 ? `${message.slice(0, 42)}…` : message;
}

function resizeInput() {
  input.style.height = "auto";
  input.style.height = `${Math.min(input.scrollHeight, 180)}px`;
  send.disabled = !input.value.trim();
}

async function loadStatus() {
  const res = await fetch("/api/status");
  const data = await res.json();
  document.getElementById("baseUrl").value ||= data.baseUrl || "";
  document.getElementById("chatModel").value ||= data.model || "";
  document.getElementById("embeddingModel").value ||= data.embeddings || "";
  if (data.model) {
    modelLabel.textContent = data.model;
  }
}

function resetChat() {
  stage.classList.remove("chatting");
  empty.hidden = false;
  thread.hidden = true;
  thread.innerHTML = "";
  inner = null;
  input.value = "";
  resizeInput();
  input.focus();
}

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  const message = input.value.trim();
  if (!message) return;
  input.value = "";
  resizeInput();
  addMessage("user", message);
  if (!chats[0] || chats[0].placeholder) {
    chats.unshift({ title: titleFrom(message), active: true });
    saveChats();
  }
  send.disabled = true;
  setTyping(true);
  try {
    const res = await fetch("/api/chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ userId: USER_ID, message }),
    });
    const data = await res.json();
    setTyping(false);
    if (!res.ok) throw new Error(data.error || "Chat failed");
    addMessage("assistant", data.reply);
  } catch (err) {
    setTyping(false);
    addMessage("assistant", err.message || String(err), "error");
  } finally {
    send.disabled = !input.value.trim();
    input.focus();
  }
});

document.getElementById("newChat").addEventListener("click", resetChat);
document.getElementById("settingsBtn").addEventListener("click", () => settingsDlg.showModal());
document.getElementById("modelBtn").addEventListener("click", () => settingsDlg.showModal());

settingsForm.addEventListener("submit", async (e) => {
  const submitter = e.submitter;
  if (submitter?.value !== "save") return;
  e.preventDefault();
  const res = await fetch("/api/settings", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      apiKey: document.getElementById("apiKey").value,
      baseUrl: document.getElementById("baseUrl").value,
      chatModel: document.getElementById("chatModel").value,
      embeddingModel: document.getElementById("embeddingModel").value,
    }),
  });
  const data = await res.json();
  if (data.model) modelLabel.textContent = data.model;
  settingsDlg.close();
});

input.addEventListener("input", resizeInput);
input.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    form.requestSubmit();
  }
});

greetText.textContent = hourGreeting();
renderChats();
loadStatus();
resizeInput();
input.focus();
