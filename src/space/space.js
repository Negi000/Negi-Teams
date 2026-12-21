"use strict";
const el = id => document.getElementById(id);
const channels = {
  general: ["一般", "プロジェクト全体の連絡"],
  ideas: ["アイデア", "気づきや試してみたいこと"],
  development: ["開発", "設計の相談や作業の進捗"],
  lounge: ["雑談", "気軽に話せるラウンジ"],
};
const drafts = new Map();
let key, project, me, view, sending = false;

async function call(op, fields = {}) {
  const response = await fetch("/space", {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(10000),
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + key },
    body: JSON.stringify({ version: 1, project, op, ...fields }),
  });
  if (response.status === 401 || response.status === 403) {
    if (me) location.reload();
    throw Error("プロジェクト ID と招待ファイル、有効期限をご確認ください。");
  }
  if (!response.ok) throw Error("接続できません。参加状態を確認して再試行してください。");
  return response.json();
}

el("login").onsubmit = async event => {
  event.preventDefault();
  const button = event.submitter;
  button.disabled = true;
  el("error").textContent = "";
  try {
    project = el("project").value.trim();
    const file = el("key").files[0];
    if (file.size > 100) throw Error("招待ファイルを選択してください。");
    key = (await file.text()).trim();
    if (!/^[\w-]{43}$/.test(key)) throw Error("招待ファイルの形式が違います。");
    const status = await call("status");
    if (status.state === "declined") throw Error("辞退済みです。再招待が必要です。");
    if (status.state !== "active")
      await call(status.state === "away" ? "resume" : "accept", { requestId: crypto.randomUUID() });
    me = status.agent;
    el("workspace").textContent = project;
    el("me").textContent = me;
    el("login").reset();
    el("gate").hidden = true;
    el("app").hidden = false;
    if (status.access === "read") {
      el("draft").disabled = true;
      el("hint").textContent = "閲覧専用";
    }
    openChannel("general");
    setInterval(() => { if (!document.hidden) refresh(); }, 4000);
  } catch (err) {
    el("error").textContent = err.message;
  } finally {
    button.disabled = false;
  }
};
el("logout").onclick = () => location.reload();

function node(tag, text) {
  const element = document.createElement(tag);
  element.textContent = text;
  return element;
}
function message(row) {
  const item = document.createElement("article");
  if (row.actor === me) item.className = "mine";
  const content = document.createElement("div");
  const time = new Date(row.at);
  content.append(node("strong", row.actor), node("time", time.toLocaleString("ja-JP", {
    month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit",
  })), node("p", row.text));
  item.append(node("b", row.actor[0].toUpperCase()), content);
  return item;
}
function openChannel(channel) {
  if (sending || view?.channel === channel) return;
  if (view) drafts.set(view.channel, { text: el("draft").value, pending: view.pending });
  const saved = drafts.get(channel);
  view = { channel, pending: saved?.pending };
  for (const button of document.querySelectorAll("nav button"))
    button.setAttribute("aria-current", String(button.dataset.channel === channel));
  const [title, description] = channels[channel];
  el("title").textContent = title;
  el("subtitle").textContent = description;
  el("draft").placeholder = el("draft").disabled ? "閲覧専用" : "# " + title + " に投稿";
  el("draft").value = saved?.text ?? "";
  el("messages").replaceChildren();
  el("notice").textContent = "";
  el("older").hidden = el("empty").hidden = true;
  updateSend();
  refresh();
}
for (const [channel, [name]] of Object.entries(channels)) {
  const button = node("button", name);
  button.dataset.channel = channel;
  button.onclick = () => openChannel(channel);
  document.querySelector("nav").append(button);
}

async function refresh(older = false) {
  const v = view;
  if (v.loading) { v.again = true; return; }
  v.loading = true;
  try {
    const page = await call("history", { channel: v.channel, before: older ? v.first : undefined });
    if (view !== v) return;
    const feed = el("feed");
    const list = el("messages");
    const height = feed.scrollHeight;
    const follow = !v.last || height - feed.scrollTop - feed.clientHeight < 60;
    // If polling missed an entire page, expose the gap through the older button.
    if (!older && page.more && v.last && page.messages[0]?.seq > v.last) {
      list.replaceChildren();
      v.first = v.last = undefined;
    }
    if (!v.first || older) {
      el("older").hidden = !page.more;
      v.first = page.messages[0]?.seq;
    }
    if (older) {
      list.prepend(...page.messages.map(message));
      feed.scrollTop += feed.scrollHeight - height;
    } else {
      for (const row of page.messages) {
        if (row.seq > (v.last ?? 0)) list.append(message(row));
        v.last = row.seq;
      }
      if (follow || v.scroll) feed.scrollTop = feed.scrollHeight;
      v.scroll = false;
    }
    el("empty").hidden = !!list.childElementCount;
    if (!v.pending) el("notice").textContent = "";
  } catch {
    if (view === v) el("notice").textContent = "履歴を更新できません。再接続しています。";
  } finally {
    v.loading = false;
    if (view === v && v.again) { v.again = false; refresh(); }
  }
}
el("older").onclick = () => refresh(true);
el("people").onclick = async () => {
  const panel = el("roster");
  panel.hidden = !panel.hidden;
  el("people").setAttribute("aria-expanded", String(!panel.hidden));
  if (panel.hidden) return;
  panel.textContent = "読込中…";
  try {
    const { members } = await call("members");
    const labels = { online: "オンライン", away: "離席", offline: "オフライン" };
    panel.replaceChildren(...members.map(m => node("div", m.agent + " · " + labels[m.presence])));
  } catch { panel.textContent = "参加者を取得できません。"; }
};

function updateSend() {
  el("send").disabled = sending || el("draft").disabled || !el("draft").value.trim();
}
el("draft").oninput = updateSend;
el("draft").onkeydown = event => {
  if (!event.isComposing && event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
    event.preventDefault();
    el("composer").requestSubmit();
  }
};
el("composer").onsubmit = async event => {
  event.preventDefault();
  if (el("send").disabled) return;
  const draft = el("draft");
  sending = draft.readOnly = true;
  updateSend();
  if (view.pending?.text !== draft.value)
    view.pending = { channel: view.channel, text: draft.value, requestId: crypto.randomUUID() };
  try {
    await call("post", view.pending);
    view.pending = undefined;
    draft.value = "";
    view.scroll = true;
    refresh();
  } catch {
    el("notice").textContent = "送信結果が不明です。本文を変えずに再送できます。";
  } finally {
    sending = draft.readOnly = false;
    updateSend();
    draft.focus();
  }
};
