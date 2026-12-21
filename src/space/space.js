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
  if (response.status === 403 && op.startsWith("quote")) throw Error("引用の許可を確認できません。");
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
    el("mention").hidden = el("draft").disabled;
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
function body(text) {
  const p = node("p", "");
  const pattern = /(?:^|[\s、。！？（(])@([a-zA-Z0-9][a-zA-Z0-9_.-]{0,63})(?![a-zA-Z0-9_.-])/gu;
  let start = 0;
  for (const match of text.matchAll(pattern)) {
    const end = match.index + match[0].length;
    const tag = node("mark", "@" + match[1]);
    if (match[1] === me) tag.className = "direct";
    p.append(text.slice(start, end - match[1].length - 1), tag);
    start = end;
  }
  p.append(text.slice(start));
  return p;
}

const reactions = ["👍", "❤️", "🎉", "👀", "💡"];
function renderReactions(item, row) {
  if (!item || !row.reactions) return;
  const bar = item.querySelector(".reactions");
  const signature = JSON.stringify(row.reactions);
  if (bar.dataset.signature === signature) return;
  bar.dataset.signature = signature;
  const buttons = [];
  for (const emoji of reactions) {
    const result = row.reactions.find(entry => entry.emoji === emoji);
    if (!result && el("draft").disabled) continue;
    const button = node("button", emoji + (result ? " " + result.total : ""));
    button.setAttribute("aria-pressed", String(!!result?.mine));
    button.title = emoji + (result?.mine ? " を取り消す" : " でリアクション");
    button.disabled = el("draft").disabled;
    button.onclick = async () => {
      const v = view;
      button.disabled = true;
      try {
        await call("react", { channel: v.channel, seq: row.seq, emoji,
          active: !result?.mine, requestId: crypto.randomUUID() });
        if (view !== v) return;
        // Older pages are outside the normal polling window.
        const page = await call("history", { channel: v.channel, before: row.seq + 1 });
        const updated = page.messages.at(-1);
        if (updated?.seq === row.seq) renderReactions(item, updated);
      } catch {
        if (view === v) el("notice").textContent = "リアクションを確認できません。履歴をご確認ください。";
      } finally { button.disabled = el("draft").disabled; }
    };
    buttons.push(button);
  }
  bar.replaceChildren(...buttons);
}
function quotePermissions(row, channel) {
  const dialog = node("dialog", "");
  dialog.className = "quotes";
  dialog.setAttribute("aria-label", "引用の許可");
  const title = node("div", "");
  title.className = "actions";
  const close = node("button", "閉じる");
  close.onclick = () => dialog.close();
  title.append(node("h1", "引用の許可"), close);
  const summary = node("blockquote", row.text);
  const note = node("p", "選んだ参加者が10分間、この投稿を引用して内容を確認できます。外部AIへの送信は許可されません。");
  const controls = node("div", "");
  const status = node("p", "");
  status.setAttribute("role", "status");
  dialog.append(title, summary, note, controls, status);
  document.body.append(dialog);
  dialog.onclose = () => dialog.remove();
  dialog.showModal();
  const seq = row.seq;
  async function refreshGrants(feedback = "") {
    controls.replaceChildren();
    status.textContent = "確認中…";
    try {
      const [{ recipients }, { members }] = await Promise.all([
        call("quoteRecipients", { channel, seq }), call("members"),
      ]);
      if (!dialog.open) return;
      const select = node("select", "");
      select.setAttribute("aria-label", "引用を許可する参加者");
      select.add(new Option("参加者を選択", ""));
      for (const m of members) {
        if (m.agent !== me && m.access === "speak" && m.presence !== "away" &&
          !recipients.some(r => r.recipient === m.agent)) select.add(new Option(m.agent, m.agent));
      }
      const allow = node("button", "10分間許可");
      allow.className = "primary";
      allow.disabled = true;
      select.onchange = () => { allow.disabled = !select.value; };
      async function change(recipient, grant) {
        controls.replaceChildren();
        status.textContent = "更新中…";
        try {
          await call(grant ? "quotePermit" : "quoteRevoke", {
            seq, recipient, requestId: crypto.randomUUID(), ...(grant ? { channel, text: row.text } : {}),
          });
          await refreshGrants(recipient + (grant ? " に許可しました。" : " の許可を取り消しました。"));
        } catch {
          await refreshGrants("変更を確認できません。許可中の一覧をご確認ください。");
        }
      }
      allow.onclick = () => change(select.value, true);
      const line = node("div", "");
      line.className = "actions";
      line.append(select, allow);
      controls.append(line, node("strong", "許可中 · " + recipients.length + "人"));
      for (const {recipient,expiresAt} of recipients) {
        const entry = node("div", "");
        entry.className = "actions";
        const revoke = node("button", "取り消す");
        revoke.onclick = () => change(recipient, false);
        entry.append(node("span", recipient + "　" + new Date(expiresAt).toLocaleTimeString("ja-JP") + " まで"), revoke);
        controls.append(entry);
      }
      status.textContent = feedback;
      const delay = Math.min(...recipients.map(r => r.expiresAt - Date.now()));
      if (Number.isFinite(delay)) {
        const timer = setTimeout(() => { if (dialog.open && line.isConnected) refreshGrants(); }, Math.max(1000,delay+50));
        dialog.addEventListener("close",()=>clearTimeout(timer),{once:true});
      }
    } catch { status.textContent = "この投稿では引用の許可を確認できません。"; }
  }
  refreshGrants();
}

function message(row) {
  const item = document.createElement("article");
  item.tabIndex = -1;
  item.dataset.seq = row.seq;
  item.classList.toggle("unread", !!row.unread);
  if (row.actor === me) item.classList.add("mine");
  const content = document.createElement("div");
  const time = new Date(row.at);
  content.append(node("strong", row.actor + (row.automatic ? " · 自律返信" : "")), node("time", time.toLocaleString("ja-JP", {
    month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit",
  })), body(row.text));
  if (!view.thread) {
    const reply = node("button", row.thread ? "スレッドを見る" :
      row.replies ? row.replies + " 件の返信" : el("draft").disabled ? "スレッド" : "返信する");
    reply.className = "reply";
    reply.onclick = () => openChannel(view.channel, row.thread || row.seq);
    content.append(reply);
  }
  if (row.actor === me && !row.automatic && !el("draft").disabled) {
    const manage = node("button", "引用の許可");
    const channel = view.channel;
    manage.className = "reply";
    manage.onclick = () => quotePermissions(row,channel);
    content.append(manage);
  }
  const bar = node("div", "");
  bar.className = "reactions";
  content.append(bar);
  item.append(node("b", row.actor[0].toUpperCase()), content);
  renderReactions(item, row);
  return item;
}

function panel(id) {
  for (const [panelId, button] of [["inbox", "alerts"], ["roster", "people"]]) {
    el(panelId).hidden = id !== panelId;
    el(button).setAttribute("aria-expanded", String(id === panelId));
  }
}
document.addEventListener("keydown", event => {
  if (event.key === "Escape") panel();
});

function openChannel(channel, thread, target) {
  if (sending) return;
  panel();
  if (view?.channel === channel && view.thread === thread && !target) return;
  if (view) drafts.set(view.id, { text: el("draft").value, pending: view.pending });
  const id = channel + "/" + (thread ?? "");
  const saved = drafts.get(id);
  view = { id, channel, thread, target, pending: saved?.pending };
  for (const button of document.querySelectorAll("nav button"))
    button.setAttribute("aria-current", String(button.dataset.channel === channel));
  const [title, description] = channels[channel];
  el("title").textContent = title;
  el("subtitle").textContent = description;
  el("draft").placeholder = el("draft").disabled ? "閲覧専用" :
    thread ? "スレッドに返信" : "# " + title + " に投稿";
  el("draft").value = saved?.text ?? "";
  el("threadBar").hidden = !thread;
  el("empty").textContent = thread ? "まだ返信はありません" : "まだ投稿はありません";
  el("root").replaceChildren();
  el("messages").replaceChildren();
  el("notice").textContent = "";
  el("older").hidden = el("empty").hidden = el("read").hidden = true;
  updateSend();
  refresh();
}
el("back").onclick = () => openChannel(view.channel);
for (const [channel, [name]] of Object.entries(channels)) {
  const button = node("button", name);
  button.dataset.channel = channel;
  const badge = node("span", "");
  badge.className = "badge";
  button.append(badge);
  button.onclick = () => openChannel(channel);
  document.querySelector("nav").append(button);
}

let inboxVersion = 0;
async function inbox() {
  const version = ++inboxVersion;
  const state = await call("inbox");
  if (version !== inboxVersion) return;
  let count = 0;
  for (const button of document.querySelectorAll("nav button")) {
    const row = state.unread.find(row => row.channel === button.dataset.channel);
    const badge = button.querySelector(".badge");
    badge.textContent = row?.total || "";
    button.setAttribute("aria-label", channels[button.dataset.channel][0] + " 未読 " + (row?.total || 0));
    count += row?.alerts || 0;
  }
  el("count").textContent = count || "";
  document.title = (count ? "(" + count + ") " : "") + project + " · Negi-Teams";
  el("mute").textContent = state.muted ? "通知を再開" : "通知を停止";
  el("mute").onclick = async () => {
    el("mute").disabled = true;
    try {
      await call("muteChat", { muted: !state.muted });
      await inbox();
    } catch { el("notice").textContent = "通知設定を確認できません。"; }
    finally { el("mute").disabled = false; }
  };
  const list = el("events");
  if (!state.alerts.length) {
    list.textContent = state.muted ? "新しい通知を停止中です。" : "新しい通知はありません。";
    return;
  }
  const ids = state.alerts.map(a => a.seq).join(",");
  if (list.firstElementChild && list.dataset.ids === ids) return;
  list.dataset.ids = ids;
  list.replaceChildren(...state.alerts.map(alert => {
    const button = node("button", alert.actor);
    button.append(node("small", "# " + channels[alert.channel][0] +
      (alert.kind === "reply" ? " · 返信" : " · メンション")), node("span", alert.preview));
    button.onclick = () => openChannel(alert.channel, alert.thread || alert.seq, alert.seq);
    return button;
  }));
}
el("alerts").onclick = () => {
  panel(el("inbox").hidden ? "inbox" : undefined);
  inbox().catch(() => { el("events").textContent = "通知を取得できません。"; });
};

function updateRead() {
  const total = el("feed").querySelectorAll("article.unread").length;
  el("read").hidden = !total;
  el("read").textContent = "読込済みの " + total + " 件を既読にする";
}
async function markRead(items) {
  const v = view;
  const ids = items.map(item => Number(item.dataset.seq));
  try {
    for (let i = 0; i < ids.length; i += 100)
      await call("readChat", { seqs: ids.slice(i, i + 100) });
    if (v === view) {
      items.forEach(item => item.classList.remove("unread"));
      updateRead();
    }
    await inbox();
  } catch { el("notice").textContent = "既読状態を確認できません。"; }
}
el("read").onclick = () => markRead([...el("feed").querySelectorAll("article.unread")]);

async function refresh(older = false) {
  const v = view;
  if (v.loading) { v.again = true; return; }
  v.loading = true;
  el("older").disabled = true;
  try {
    const page = await call("history", {
      channel: v.channel, thread: v.thread, before: older ? v.first : undefined,
    });
    if (view !== v) return;
    const feed = el("feed");
    const list = el("messages");
    const height = feed.scrollHeight;
    const follow = !v.last || height - feed.scrollTop - feed.clientHeight < 60;
    if (page.root) {
      if (!el("root").childElementCount) el("root").append(message(page.root));
      renderReactions(el("root").firstElementChild, page.root);
      el("root").firstElementChild.classList.toggle("unread", !!page.root.unread);
    }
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
        else {
          const existing = list.querySelector('[data-seq="' + row.seq + '"]');
          renderReactions(existing, row);
          existing?.classList.toggle("unread", !!row.unread);
          if (row.replies && existing?.querySelector(".reply"))
            existing.querySelector(".reply").textContent = row.replies + " 件の返信";
        }
        v.last = row.seq;
      }
    }
    el("empty").hidden = !!list.childElementCount;
    if (!v.pending) el("notice").textContent = "";
    updateRead();
    if (v.target) {
      const target = feed.querySelector('[data-seq="' + v.target + '"]');
      if (target) {
        v.target = undefined;
        target.focus({ preventScroll: true });
        target.scrollIntoView({ block: "center" });
        await markRead([target]);
      } else if (page.more) v.loadTarget = true;
    } else if (!older && (follow || v.scroll)) {
      feed.scrollTop = feed.scrollHeight;
      v.scroll = false;
    }
    if (!v.loadTarget) await inbox();
  } catch {
    if (view === v) el("notice").textContent = "履歴を更新できません。再接続しています。";
  } finally {
    v.loading = false;
    if (view === v) {
      el("older").disabled = false;
      if (v.loadTarget) { v.loadTarget = false; refresh(true); }
      else if (v.again) { v.again = false; refresh(); }
    }
  }
}
el("older").onclick = () => refresh(true);
async function members() {
  panel(el("roster").hidden ? "roster" : undefined);
  if (el("roster").hidden) return;
  el("roster").textContent = "読込中…";
  try {
    const { members } = await call("members");
    const labels = { online: "オンライン", away: "離席", offline: "オフライン" };
    el("roster").replaceChildren(...members.map(m => {
      const selectable = m.agent !== me && !el("draft").disabled;
      const entry = node(selectable ? "button" : "div", (selectable ? "@" : "") + m.agent + " · " + labels[m.presence]);
      if (selectable) entry.onclick = () => {
        const draft = el("draft");
        if (draft.readOnly) return;
        const prefix = draft.selectionStart && !/\s/.test(draft.value[draft.selectionStart - 1]) ? " " : "";
        const insert = prefix + "@" + m.agent + " ";
        if (draft.value.length + insert.length - draft.selectionEnd > draft.maxLength) return;
        draft.setRangeText(insert, draft.selectionStart, draft.selectionEnd, "end");
        panel();
        updateSend();
        draft.focus();
      };
      return entry;
    }));
  } catch { el("roster").textContent = "参加者を取得できません。"; }
}
el("people").onclick = el("mention").onclick = members;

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
    view.pending = { channel: view.channel, thread: view.thread, text: draft.value, requestId: crypto.randomUUID() };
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
