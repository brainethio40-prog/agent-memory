const KEY_MEMORY = "mahder-memory-on";
const KEY_COMPARE = "mahder-compare";
const KEY_STREAM = "mahder-stream-on";
const KEY_STREAM_SIDE = "mahder-stream-side";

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
let streamOn = localStorage.getItem(KEY_STREAM) !== "0";
let streamSide = localStorage.getItem(KEY_STREAM_SIDE) === "left" ? "left" : "right";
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
  localStorage.setItem(KEY_STREAM, streamOn ? "1" : "0");
  localStorage.setItem(KEY_STREAM_SIDE, streamSide);
}

function syncToggles() {
  memoryToggle.classList.toggle("on", memoryOn);
  memoryToggle.setAttribute("aria-pressed", memoryOn ? "true" : "false");
  memoryLabel.textContent = memoryOn ? "Memory: ON" : "Memory: OFF";
  compareToggle.setAttribute("aria-pressed", compareOn ? "true" : "false");
  const streamToggle = document.getElementById("streamToggle");
  const streamSideBtn = document.getElementById("streamSide");
  const activity = document.getElementById("activity");
  streamToggle?.setAttribute("aria-pressed", streamOn ? "true" : "false");
  streamSideBtn?.setAttribute("aria-pressed", streamSide === "left" ? "true" : "false");
  if (streamSideBtn) streamSideBtn.textContent = streamSide === "left" ? "Right" : "Left";
  activity?.classList.toggle("off", !streamOn);
  activity?.classList.toggle("left", streamSide === "left");
  activity?.classList.toggle("right", streamSide === "right");
  activity?.toggleAttribute("hidden", !streamOn);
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

function uniqueSources(sources) {
  const seen = new Set();
  const out = [];
  for (const source of sources || []) {
    const key = String(source.line || source.content || "")
      .toLowerCase()
      .replace(/^remembered from[^:]+:\s*/, "")
      .replace(/[^a-z0-9\u1200-\u137F]+/g, " ")
      .replace(/\b(plans? to|has plans for|aymen|user)\b/g, "")
      .trim();
    const compact = key.split(/\s+/).slice(0, 6).join(" ");
    if (!compact || seen.has(compact)) continue;
    seen.add(compact);
    out.push(source);
    if (out.length === 2) break;
  }
  return out;
}

function addMessage(role, text, extra = "", target, sources) {
  const wrap = target || ensureThread();
  const el = document.createElement("div");
  el.className = `msg ${role} ${extra}`.trim();
  if (role === "assistant" && extra !== "error") el.append(renderMd(text));
  else el.textContent = text;
  const cited = uniqueSources(sources);
  if (role === "assistant" && cited.length) {
    const cite = document.createElement("div");
    cite.className = "sources";
    for (const s of cited) {
      const p = document.createElement("p");
      p.textContent = s.line || `Remembered from ${(s.savedAt || "").slice(0, 10)}`;
      cite.append(p);
    }
    const details = document.createElement("details");
    const sum = document.createElement("summary");
    sum.textContent = "Details";
    details.append(sum);
    const tech = document.createElement("p");
    tech.className = "tech";
    tech.textContent = cited
      .map((s) => {
        const d = s.details || s;
        return `${d.kind || "fact"} · ${d.savedAt || ""}`;
      })
      .join("\n");
    details.append(tech);
    cite.append(details);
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
  const unique = uniqueSources(
    hits.map((hit) => hit.source || { line: hit.memory?.content || hit.content || "" }),
  );
  el.innerHTML =
    "<h3>Retrieved for last answer</h3><ol>" +
    unique
      .map((source, i) => {
        const expired = hits[i]?.expired ? " · not sure if still true" : "";
        return `<li>${escapeHtml(source.line || "")}${expired}</li>`;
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
      .map((hit) => hit.source)
      .filter((row) => row && row.line);
    addMessage(
      "assistant",
      data.reply,
      "",
      target,
      data.memoryEnabled && !data.forgot && sources.length ? sources : [],
    );
    feedActivity(data.activity);
    if (data.forgot) renderRecall([]);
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

function activityLine(event) {
  if (!event || !event.type) return "";
  switch (event.type) {
    case "fact.extracted":
      return `extract: ${event.kind} ×${event.count}`;
    case "memory.saved":
      return `save: ${event.kind}`;
    case "memory.updated":
      return `update: ${event.kind}`;
    case "memory.searched":
      return `search: retrieved ${event.retrieved}`;
    case "knowledge.registered":
      return `register: ${event.kind}`;
    case "lesson.recorded":
      return "lesson: recorded";
    case "delete.locate":
      return `delete: locate ${event.scope} matched ${event.matched}`;
    case "delete.store":
      return `store.${event.store}: ${event.cleared ? "removed" : "failed"} ${event.entries}`;
    case "delete.confirm":
      return event.leftover
        ? `confirm: leftover after removing ${event.removed}`
        : `confirm: removed ${event.removed}`;
    default:
      return event.type;
  }
}

function feedActivity(events) {
  const host = document.getElementById("activity");
  const log = document.getElementById("activityLog");
  const idle = host?.querySelector(".activity-idle");
  if (!host || !log || !streamOn) return;
  const lines = (events || []).map(activityLine).filter(Boolean);
  if (!lines.length) return;
  idle.hidden = true;
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  lines.forEach((line, i) => {
    const p = document.createElement("p");
    p.textContent = line;
    if (!reduce) p.style.animationDelay = `${i * 220}ms`;
    log.append(p);
  });
  while (log.children.length > 24) log.firstChild.remove();
  clearTimeout(feedActivity._t);
  feedActivity._t = setTimeout(() => {
    if (idle) idle.hidden = false;
  }, 8000);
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
      feedActivity(body.activity);
      await loadLibrary();
    });
    li.append(del);
    list.append(li);
  }
  if (!data.memories?.length) {
    list.innerHTML = "<li class='empty-lib'>No stored facts yet.</li>";
  }
  const lessons = document.getElementById("lessonList");
  if (lessons) {
    lessons.innerHTML = "";
    const rows = data.lessons || [];
    for (const row of rows) {
      const li = document.createElement("li");
      li.innerHTML = `<span>${escapeHtml(row.content)} <em>${String(row.createdAt || "").slice(0, 10)}</em></span>`;
      const del = document.createElement("button");
      del.type = "button";
      del.textContent = "Delete";
      del.addEventListener("click", async () => {
        const gone = await fetch("/api/memories?id=" + encodeURIComponent(row.id), {
          method: "DELETE",
          credentials: "include",
        });
        const body = await gone.json();
        feedActivity(body.activity);
        await loadLibrary();
      });
      li.append(del);
      lessons.append(li);
    }
    if (!rows.length) lessons.innerHTML = "<li class='empty-lib'>No lessons yet.</li>";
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
  feedActivity(body.activity);
  await loadLibrary();
});

document.getElementById("streamToggle")?.addEventListener("click", () => {
  streamOn = !streamOn;
  persist();
  syncToggles();
});

document.getElementById("streamSide")?.addEventListener("click", () => {
  streamSide = streamSide === "left" ? "right" : "left";
  persist();
  syncToggles();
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
