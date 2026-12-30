const KEY_MEMORY = "mahder-memory-on";
const KEY_COMPARE = "mahder-compare";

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
const memoryToggle = document.getElementById("memoryToggle");
const memoryLabel = document.getElementById("memoryLabel");
const compareToggle = document.getElementById("compareToggle");
const compareEl = document.getElementById("compare");
const plainThread = document.getElementById("plainThread");
const mahderThread = document.getElementById("mahderThread");
const recallEl = document.getElementById("recall");
const recallMain = document.getElementById("recallMain");

let me = null;
let mode = "register";
let inner = null;
let chatId = null;
let listening = false;
let speakReplies = false;
let memoryOn = localStorage.getItem(KEY_MEMORY) !== "0";
let compareOn = localStorage.getItem(KEY_COMPARE) === "1";
let chats = [];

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

function persist() {
  localStorage.setItem(KEY_MEMORY, memoryOn ? "1" : "0");
  localStorage.setItem(KEY_COMPARE, compareOn ? "1" : "0");
}

function syncToggles() {
  memoryToggle.classList.toggle("on", memoryOn);
  memoryToggle.setAttribute("aria-pressed", memoryOn ? "true" : "false");
  memoryLabel.textContent = memoryOn ? "Memory: ON" : "Memory: OFF";
  compareToggle.setAttribute("aria-pressed", compareOn ? "true" : "false");
  stage.classList.toggle("comparing", compareOn);
  compareEl.hidden = !compareOn;
  if (compareOn) {
    empty.hidden = true;
    thread.hidden = true;
    stage.classList.add("chatting");
  }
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
  loadChats();
  syncToggles();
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
  if (!compareOn) thread.hidden = false;
  if (!inner) {
    inner = document.createElement("div");
    inner.className = "thread-inner";
    thread.append(inner);
  }
  return inner;
}

function addMessage(role, text, extra = "", target, sources) {
  const wrap = target || ensureThread();
  const el = document.createElement("div");
  el.className = `msg ${role} ${extra}`.trim();
  if (role === "assistant" && extra !== "error") el.append(renderMd(text));
  else el.textContent = text;
  if (role === "assistant" && sources?.length) {
    const cite = document.createElement("p");
    cite.className = "sources";
    cite.textContent =
      "Source: " +
      sources
        .map((s) => {
          const when = (s.savedAt || "").slice(0, 10);
          return `${s.content} (${when}${s.kind ? ", " + s.kind : ""})`;
        })
        .join(" · ");
    el.append(cite);
  }
  wrap.append(el);
  wrap.scrollTop = wrap.scrollHeight;
  if (!target) thread.scrollTop = thread.scrollHeight;
  return el;
}

function setTyping(on, target) {
  const host = target || inner;
  host?.querySelector(".typing")?.remove();
  if (!on || !host) return;
  const el = document.createElement("div");
  el.className = "typing";
  el.innerHTML = "<i></i><i></i><i></i>";
  host.append(el);
  host.scrollTop = host.scrollHeight;
}

function fillRecall(el, hits) {
  if (!hits?.length) {
    el.hidden = true;
    el.innerHTML = "";
    return;
  }
  el.hidden = false;
  el.innerHTML =
    "<h3>Retrieved for last answer</h3><ol>" +
    hits
      .map((hit) => {
        const score = hit.score?.total ?? hit.score ?? 0;
        const text = hit.memory?.content ?? hit.content ?? "";
        const when = (hit.source?.savedAt || hit.memory?.createdAt || "").toString().slice(0, 10);
        const expired = hit.expired ? " · expired" : "";
        return `<li>${escapeHtml(text)} <em>(${when}${expired} · ${Number(score).toFixed(2)})</em></li>`;
      })
      .join("") +
    "</ol>";
}

function renderRecall(hits) {
  if (compareOn) {
    fillRecall(recallEl, hits);
    fillRecall(recallMain, []);
  } else {
    fillRecall(recallMain, memoryOn ? hits : []);
    fillRecall(recallEl, []);
  }
}

function escapeHtml(text) {
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function renderChats() {
  chatList.innerHTML = "";
  const items = chats.length ? chats : [];
  if (!items.length) {
    const emptyChats = document.createElement("p");
    emptyChats.className = "chat-empty";
    emptyChats.textContent = "No saved chats yet";
    chatList.append(emptyChats);
    return;
  }
  for (const chat of items) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "chat-item" + (chat.id === chatId ? " active" : "");
    btn.textContent = chat.title || "New chat";
    btn.addEventListener("click", () => openChat(chat.id));
    chatList.append(btn);
  }
}

async function loadChats() {
  const res = await fetch("/api/chats", { credentials: "include" });
  if (!res.ok) return;
  const data = await res.json();
  chats = data.chats || [];
  renderChats();
}

async function openChat(id) {
  const res = await fetch("/api/chats/" + encodeURIComponent(id), { credentials: "include" });
  if (!res.ok) return;
  const data = await res.json();
  chatId = data.chat.id;
  compareOn = false;
  persist();
  syncToggles();
  stage.classList.add("chatting");
  empty.hidden = true;
  thread.hidden = false;
  thread.innerHTML = "";
  inner = document.createElement("div");
  inner.className = "thread-inner";
  thread.append(inner);
  for (const msg of data.messages || []) {
    addMessage(msg.role, msg.content, "", inner);
  }
  renderChats();
  input.focus();
}

function resizeInput() {
  input.style.height = "auto";
  input.style.height = `${Math.min(input.scrollHeight, 180)}px`;
  send.disabled = !input.value.trim();
}

async function resetChat() {
  chatId = null;
  stage.classList.remove("chatting");
  empty.hidden = compareOn;
  thread.hidden = true;
  thread.innerHTML = "";
  inner = null;
  plainThread.innerHTML = "";
  mahderThread.innerHTML = "";
  renderRecall([]);
  input.value = "";
  resizeInput();
  renderChats();
  syncToggles();
  input.focus();
}

function fail(msg) {
  authError.hidden = false;
  authError.textContent = msg;
}

async function chatOnce(message, memoryEnabled, lane, target) {
  setTyping(true, target);
  try {
    const res = await fetch("/api/chat", {
      method: "POST",
      credentials: "include",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ message, memoryEnabled, lane, chatId: lane === "main" ? chatId : undefined }),
    });
    const data = await res.json();
    setTyping(false, target);
    if (!res.ok) throw new Error(data.error || "Chat failed");
    const sources = (data.recalled || [])
      .map((hit) => hit.source || hit.memory)
      .filter((row) => row && (row.content || row.id));
    addMessage("assistant", data.reply, "", target, data.memoryEnabled && sources.length ? sources : []);
    if (data.deletion) playForgetStream(data.deletion);
    if (data.chatId && lane === "main") {
      chatId = data.chatId;
      if (data.chats) chats = data.chats;
      renderChats();
    }
    if (speakReplies && data.reply) speakText(data.reply);
    return data;
  } catch (err) {
    setTyping(false, target);
    addMessage("assistant", err.message || String(err), "error", target);
    return null;
  }
}

memoryToggle.addEventListener("click", () => {
  memoryOn = !memoryOn;
  persist();
  syncToggles();
});

compareToggle.addEventListener("click", () => {
  compareOn = !compareOn;
  persist();
  syncToggles();
  if (compareOn) {
    empty.hidden = true;
    thread.hidden = true;
  } else if (!inner) {
    empty.hidden = false;
    stage.classList.remove("chatting");
  } else {
    thread.hidden = false;
  }
});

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
  send.disabled = true;
  try {
    if (compareOn) {
      stage.classList.add("chatting");
      empty.hidden = true;
      addMessage("user", message, "", plainThread);
      addMessage("user", message, "", mahderThread);
      const [, withMem] = await Promise.all([
        chatOnce(message, false, "plain", plainThread),
        chatOnce(message, true, "mahder", mahderThread),
      ]);
      renderRecall(withMem?.recalled || []);
    } else {
      addMessage("user", message);
      const data = await chatOnce(message, memoryOn, "main", inner);
      renderRecall(memoryOn ? data?.recalled || [] : []);
    }
  } finally {
    send.disabled = !input.value.trim();
    input.focus();
  }
});

function playForgetStream(deletion) {
  const host = document.getElementById("forgetStream");
  if (!host || !deletion) return;
  const stores = deletion.stores || [];
  const lines = [
    `locating ${deletion.query ? "“" + deletion.query + "”" : "selected memories"}`,
    ...stores.map(
      (s) =>
        `${s.cleared ? "cleared" : "failed"} ${s.name}: ${s.entries} ${s.entries === 1 ? "entry" : "entries"}${s.note ? " — " + s.note : ""}`,
    ),
    deletion.removed
      ? `confirmed: removed ${deletion.removed}`
      : "confirmed: nothing matched",
  ];
  host.hidden = false;
  host.innerHTML = "";
  lines.forEach((line, i) => {
    const p = document.createElement("p");
    p.textContent = line;
    p.style.animationDelay = `${i * 140}ms`;
    host.append(p);
  });
  clearTimeout(playForgetStream._t);
  playForgetStream._t = setTimeout(() => {
    host.hidden = true;
    host.innerHTML = "";
  }, 4200);
}

async function loadLibrary() {
  const res = await fetch("/api/memories", { credentials: "include" });
  const data = await res.json();
  const list = document.getElementById("libraryList");
  list.innerHTML = "";
  for (const row of data.memories || []) {
    const li = document.createElement("li");
    const when = String(row.createdAt || "").slice(0, 10);
    li.innerHTML = `<span>${escapeHtml(row.content)} <em>${when}</em></span>`;
    const del = document.createElement("button");
    del.type = "button";
    del.textContent = "Delete";
    del.addEventListener("click", async () => {
      const gone = await fetch("/api/memories?id=" + encodeURIComponent(row.id), {
        method: "DELETE",
        credentials: "include",
      });
      const body = await gone.json();
      playForgetStream(body.deletion);
      await loadLibrary();
    });
    li.append(del);
    list.append(li);
  }
  if (!data.memories?.length) {
    list.innerHTML = "<li class='empty-lib'>No stored facts yet.</li>";
  }
}

document.querySelectorAll(".chip[data-fill]").forEach((btn) => {
  btn.addEventListener("click", () => {
    input.value = btn.getAttribute("data-fill");
    resizeInput();
    input.focus();
  });
});

document.getElementById("libraryBtn").addEventListener("click", async () => {
  await loadLibrary();
  document.getElementById("libraryDlg").showModal();
});

document.getElementById("clearAllMem").addEventListener("click", async () => {
  const gone = await fetch("/api/memories", { method: "DELETE", credentials: "include" });
  const body = await gone.json();
  playForgetStream(body.deletion);
  await loadLibrary();
});

document.getElementById("newChat").addEventListener("click", () => resetChat());

function speakText(text) {
  if (!window.speechSynthesis) return;
  window.speechSynthesis.cancel();
  const utter = new SpeechSynthesisUtterance(text.replace(/\s+/g, " ").slice(0, 800));
  utter.rate = 1;
  window.speechSynthesis.speak(utter);
}

function toggleVoice() {
  const Speech = window.SpeechRecognition || window.webkitSpeechRecognition;
  const btn = document.getElementById("micBtn");
  if (!Speech) {
    addMessage("assistant", "Voice is not supported in this browser. Try Chrome or Edge.", "error");
    return;
  }
  if (listening) {
    listening = false;
    btn.classList.remove("listening");
    return;
  }
  const rec = new Speech();
  rec.lang = navigator.language || "en-US";
  rec.interimResults = true;
  rec.continuous = false;
  listening = true;
  speakReplies = true;
  btn.classList.add("listening");
  rec.onresult = (event) => {
    let said = "";
    for (let i = event.resultIndex; i < event.results.length; i += 1) {
      said += event.results[i][0].transcript;
    }
    input.value = said.trim();
    resizeInput();
    if (event.results[event.results.length - 1].isFinal && said.trim()) {
      listening = false;
      btn.classList.remove("listening");
      form.requestSubmit();
    }
  };
  rec.onerror = () => {
    listening = false;
    btn.classList.remove("listening");
  };
  rec.onend = () => {
    listening = false;
    btn.classList.remove("listening");
  };
  rec.start();
}

document.getElementById("micBtn").addEventListener("click", toggleVoice);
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
  else syncToggles();
}

boot();
resizeInput();
syncToggles();
