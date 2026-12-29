const stage = document.getElementById("stage");
const thread = document.getElementById("thread");
const empty = document.getElementById("empty");
const form = document.getElementById("form");
const input = document.getElementById("input");
const send = document.getElementById("send");
const greetText = document.getElementById("greetText");
const modelLabel = document.getElementById("modelLabel");
const chatList = document.getElementById("chatList");
const gate = document.getElementById("gate");
const app = document.getElementById("app");
const authForm = document.getElementById("authForm");
const authError = document.getElementById("authError");
const authToggle = document.getElementById("authToggle");
const authSubmit = document.getElementById("authSubmit");
const authName = document.getElementById("authName");
const googleBtn = document.getElementById("googleBtn");
const orRow = document.getElementById("orRow");

let me = null;
let mode = "register";
let inner = null;
const chats = [];

function firstName(name) {
  return (name || "there").trim().split(/\s+/)[0];
}

function hourGreeting(name) {
  const h = new Date().getHours();
  const who = firstName(name);
  if (h < 12) return `Good morning, ${who}`;
  if (h < 18) return `Good afternoon, ${who}`;
  return `Good evening, ${who}`;
}

function showUser(user) {
  me = user;
  gate.hidden = true;
  app.hidden = false;
  greetText.textContent = hourGreeting(user.name);
  document.getElementById("accountName").textContent = user.name;
  document.getElementById("accountEmail").textContent = user.email;
  document.getElementById("avatar").textContent = (user.name[0] || "M").toUpperCase();
  document.getElementById("accountHint").textContent = user.email;
  renderChats();
  input.focus();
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
  if (role === "assistant" && extra !== "error") el.append(renderMd(text));
  else el.textContent = text;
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

function renderChats() {
  chatList.innerHTML = "";
  const items = chats.length ? chats : [{ title: "New chat", active: true }];
  for (const chat of items) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "chat-item" + (chat.active ? " active" : "");
    btn.textContent = chat.title;
    chatList.append(btn);
  }
}

function resizeInput() {
  input.style.height = "auto";
  input.style.height = `${Math.min(input.scrollHeight, 180)}px`;
  send.disabled = !input.value.trim();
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

function fail(msg) {
  authError.hidden = false;
  authError.textContent = msg;
}

authToggle.addEventListener("click", () => {
  mode = mode === "register" ? "login" : "register";
  authName.hidden = mode === "login";
  authName.required = mode === "register";
  authSubmit.textContent = mode === "register" ? "Create account" : "Sign in";
  authToggle.textContent =
    mode === "register" ? "Already have an account? Sign in" : "New here? Create an account";
  authError.hidden = true;
});

authForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  authError.hidden = true;
  const body = {
    email: document.getElementById("authEmail").value,
    password: document.getElementById("authPassword").value,
    name: authName.value,
  };
  const path = mode === "register" ? "/api/auth/register" : "/api/auth/login";
  const res = await fetch(path, {
    method: "POST",
    credentials: "include",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok) return fail(data.error || "Could not sign in");
  showUser(data);
});

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  const message = input.value.trim();
  if (!message) return;
  input.value = "";
  resizeInput();
  addMessage("user", message);
  if (!chats[0]) chats.unshift({ title: message.slice(0, 42), active: true });
  renderChats();
  send.disabled = true;
  setTyping(true);
  try {
    const res = await fetch("/api/chat", {
      method: "POST",
      credentials: "include",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ message }),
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
document.getElementById("accountBtn").addEventListener("click", () => {
  document.getElementById("accountDlg").showModal();
});
document.getElementById("logoutBtn").addEventListener("click", async () => {
  await fetch("/api/auth/logout", { method: "POST", credentials: "include" });
  location.reload();
});

input.addEventListener("input", resizeInput);
input.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.ShiftKey && !e.shiftKey) {
    e.preventDefault();
    form.requestSubmit();
  }
});

async function boot() {
  const status = await fetch("/api/status", { credentials: "include" }).then((r) => r.json());
  if (status.model) modelLabel.textContent = "Mahder";
  if (status.google) {
    googleBtn.hidden = false;
    orRow.hidden = false;
  }
  const meRes = await fetch("/api/me", { credentials: "include" });
  if (meRes.ok) showUser(await meRes.json());
}

boot();
resizeInput();
