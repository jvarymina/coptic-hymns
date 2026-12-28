import { collection, doc, addDoc, updateDoc, getDocs, getCountFromServer, onSnapshot, query, where, orderBy, limit,
  writeBatch, serverTimestamp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

import { pushReady, isSubscribed, enablePush, sendPush } from "./push.js";

const $ = id => document.getElementById(id);
const TYPES = { view: "فتح صفحة", tasleem: "فتح التسليم", muragaa: "فتح المراجعة",
  fav_add: "إضافة للمفضلة", fav_remove: "إزالة من المفضلة", suggest: "اقتراح لحن" };
const STATUS = { pending: "في الانتظار", approved: "مقبول", rejected: "مرفوض" };
let api, stops = [], generation = 0;

const el = (tag, text, cls) => {
  const e = document.createElement(tag);
  if (text) e.textContent = text;
  if (cls) e.className = cls;
  return e;
};
const button = (text, action, cls) => {
  const b = el("button", text, cls);
  b.type = "button";
  b.onclick = async () => {
    b.disabled = true;
    try { await action(); } catch (e) { api.fail(e); }
    b.disabled = false;
  };
  return b;
};
const box = (...items) => { const d = el("div", "", "card"); d.append(...items.filter(Boolean)); return d; };
const field = (placeholder, max, tag = "input") => {
  const i = el(tag); i.placeholder = placeholder; i.maxLength = max; return i;
};
const option = (select, value, text) => select.add(new Option(text, value));
const when = x => x.createdAt?.toDate().toLocaleString("ar-EG", { dateStyle: "short", timeStyle: "short" }) || "الآن";
const list = snap => snap.docs.map(d => ({ id: d.id, ...d.data() }));
const newest = items => items.sort((a, b) => (b.createdAt?.toMillis() ?? Date.now()) - (a.createdAt?.toMillis() ?? Date.now()));
const col = name => collection(api.db, name);
const mine = (name, key) => query(col(name), where(key, "==", api.ctx.uid));
const watch = (q, draw) => stops.push(onSnapshot(q, s => draw(newest(list(s))), api.fail));
const fillBox = (target, items, empty) => target.replaceChildren(...(items.length ? items : [el("p", empty)]));
const wake = uids => sendPush(api.db, uids).catch(e => { console.warn(e); api.say("اتحفظ، بس إشعار الموبايل ما اتبعتش."); });
const note = (batch, toUid, type, refId, text) => batch.set(doc(col("notifications")),
  { toUid, type, refId, text, read: false, createdAt: serverTimestamp() });

export function closePage() { stops.forEach(f => f()); stops = []; generation++; }

export function openPage(page, context) {
  closePage();
  api = context;
  const view = $("vPage");
  view.replaceChildren();
  const pages = { sugg, msgs, notif, activity, account };
  const admin = { "a-sugg": adminSugg, "a-users": adminUsers, "a-msgs": adminMsgs, "a-stats": adminStats, "a-log": adminLog };
  const draw = pages[page] || (api.ctx.isAdmin && admin[page]);
  if (draw) Promise.resolve(draw(view)).catch(api.fail);
}

/* ---------- User pages ---------- */
function sugg(view) {
  const name = field("اسم اللحن المقترح", 120), church = field("اسم الكنيسة", 80),
    url = field("رابط الفيديو (اختياري)", 300), notes = field("ملاحظات (اختياري)", 1000, "textarea");
  church.value = api.ctx.church || "";
  const rows = el("div");
  const send = button("إرسال الاقتراح", async () => {
    const link = url.value.trim() ? api.youtube(url.value) : "";
    if (!name.value.trim() || !church.value.trim()) return api.say("اكتب اسم اللحن والكنيسة.");
    if (url.value.trim() && !link) return api.say("الرابط لازم يكون YouTube ويبدأ بـ https");
    await addDoc(col("suggestions"), { uid: api.ctx.uid, userName: api.ctx.name, church: church.value.trim(),
      hymnName: name.value.trim(), url: link, notes: notes.value.trim(), status: "pending", createdAt: serverTimestamp() });
    addDoc(col("activityLogs"), { uid: api.ctx.uid, userName: api.ctx.name, type: "suggest", hymnId: "",
      hymnName: name.value.trim(), createdAt: serverTimestamp() }).catch(console.warn);
    name.value = url.value = notes.value = "";
    api.say("تم إرسال الاقتراح.");
  });
  view.append(el("h2", "اقتراح لحن"), box(el("small", "من: " + api.ctx.name), church, name, url, notes, send),
    el("h2", "اقتراحاتي"), rows);
  watch(mine("suggestions", "uid"), items => fillBox(rows,
    items.map(s => box(el("strong", s.hymnName), el("small", `${STATUS[s.status]} - ${when(s)}`))), "مفيش اقتراحات."));
}

function msgs(view) {
  const rows = el("div");
  view.append(el("h2", "الرسائل"), rows);
  const cards = new Map(); // keeps typed text while other messages update
  watch(mine("messages", "toUid"), items => {
    fillBox(rows, items.map(m => {
      const key = [m.repliesUsed, m.repliesAllowed].join();
      if (cards.get(m.id)?.key === key) return cards.get(m.id).node;
      const node = box(el("p", m.body), el("small", when(m)));
      if (m.repliesUsed) getDocs(collection(api.db, "messages", m.id, "replies"))
        .then(s => list(s).forEach(r => node.append(el("p", "ردك: " + r.body, "reply")))).catch(api.fail);
      if (m.allowReply && m.repliesUsed < m.repliesAllowed) {
        const text = field("اكتب ردك", 1000, "textarea");
        node.append(text, button("إرسال الرد", async () => {
          if (!text.value.trim()) return;
          const n = m.repliesUsed + 1, batch = writeBatch(api.db);
          batch.set(doc(api.db, "messages", m.id, "replies", String(n)),
            { uid: api.ctx.uid, body: text.value.trim(), createdAt: serverTimestamp() });
          batch.update(doc(api.db, "messages", m.id), { repliesUsed: n });
          await batch.commit();
          api.say("تم إرسال الرد.");
        }));
      }
      cards.set(m.id, { key, node });
      if (!m.read) updateDoc(doc(api.db, "messages", m.id), { read: true }).catch(console.warn);
      return node;
    }), "مفيش رسائل.");
  });
}

function notif(view) {
  const rows = el("div");
  view.append(el("h2", "الإشعارات"));
  const enable = button("🔔 تفعيل إشعارات الموبايل", async () => {
    const ok = pushReady() ? await enablePush(api.db, api.ctx.uid) : await Notification.requestPermission() === "granted";
    if (!ok) return api.say("الإشعارات مقفولة. افتحها من إعدادات المتصفح.");
    enable.remove();
    api.say("تم التفعيل.");
  });
  if ("Notification" in window) isSubscribed().then(on => {
    if (!on && (pushReady() || Notification.permission !== "granted")) rows.before(enable);
  }).catch(console.warn);
  view.append(rows);
  watch(mine("notifications", "toUid"), items => fillBox(rows, items.map(n => {
    const b = box(el(n.read ? "span" : "strong", n.text), el("small", when(n)));
    b.classList.add("item");
    b.onclick = () => {
      if (!n.read) updateDoc(doc(api.db, "notifications", n.id), { read: true }).catch(api.fail);
      location.hash = n.type === "suggestion" ? "sugg" : "msgs";
    };
    return b;
  }), "مفيش إشعارات."));
}

const logRow = (l, withName) => box(el("strong", `${TYPES[l.type] || l.type}: ${l.hymnName}`),
  el("small", (withName ? l.userName + " - " : "") + when(l)));

async function activity(view) {
  const run = generation;
  view.append(el("h2", "نشاطي"));
  const logs = newest(list(await getDocs(mine("activityLogs", "uid"))));
  if (run !== generation) return;
  view.append(...countCards(logs), el("h2", "السجل"), ...logs.slice(0, 100).map(l => logRow(l)));
  if (!logs.length) view.append(el("p", "لسه مفيش نشاط."));
}

function countCards(logs) {
  const map = new Map();
  logs.filter(l => l.hymnId).forEach(l => {
    const c = map.get(l.hymnId) || { name: l.hymnName, view: 0, tasleem: 0, muragaa: 0 };
    if (l.type in c) c[l.type]++;
    map.set(l.hymnId, c);
  });
  return [...map.values()].sort((a, b) => b.view - a.view).map(c => box(el("strong", c.name),
    el("small", `الصفحة: ${c.view} | التسليم: ${c.tasleem} | المراجعة: ${c.muragaa}`)));
}

function account(view) {
  const name = field("الاسم", 60), church = field("اسم الكنيسة", 80);
  name.value = api.ctx.name; church.value = api.ctx.church || "";
  view.append(el("h2", "حسابي"), box(name, church, button("حفظ", async () => {
    if (!name.value.trim() || !church.value.trim()) return api.say("اكمل الخانات.");
    await updateDoc(doc(api.db, "users", api.ctx.uid), { name: name.value.trim(), church: church.value.trim() });
    api.say("تم الحفظ.");
  })));
}

/* ---------- Admin pages ---------- */
function adminSugg(view) {
  const rows = el("div");
  view.append(el("h2", "الاقتراحات"), rows);
  const decide = async (s, status) => {
    const batch = writeBatch(api.db);
    batch.update(doc(api.db, "suggestions", s.id), { status });
    note(batch, s.uid, "suggestion", s.id, `اقتراحك "${s.hymnName}" ${STATUS[status]}.`);
    await batch.commit();
    wake([s.uid]);
  };
  watch(col("suggestions"), items => fillBox(rows, items.map(s => {
    const card = box(el("strong", s.hymnName), el("small", `${s.userName} - ${s.church} - ${when(s)}`),
      el("small", STATUS[s.status]), s.notes && el("p", s.notes));
    const link = s.url && api.youtube(s.url);
    if (link) {
      const a = el("a", "فتح الرابط"); a.href = link; a.target = "_blank"; a.rel = "noopener";
      card.append(a, button("نسخ الرابط", () => navigator.clipboard.writeText(link), "link"));
    }
    if (s.status === "pending") card.append(button("قبول", () => decide(s, "approved")),
      button("رفض", () => decide(s, "rejected"), "link"));
    if (s.status === "approved") card.append(button("تحويل للحن", () => api.toHymn(s.hymnName, link || "")));
    return card;
  }), "مفيش اقتراحات."));
}

function adminUsers(view) {
  const rows = el("div");
  view.append(el("h2", "المستخدمين"), rows);
  watch(col("users"), items => {
    items.sort((a, b) => (b.status === "pending") - (a.status === "pending"));
    fillBox(rows, items.map(u => {
      const set = status => updateDoc(doc(api.db, "users", u.id), { status });
      const activityBox = el("div");
      return box(el("strong", u.name), el("small", `${u.church} - ${u.email}`), el("small", STATUS[u.status]),
        u.status !== "approved" && button("موافقة", () => set("approved")),
        u.status !== "rejected" && u.id !== api.ctx.uid && button("رفض", () => set("rejected"), "link"),
        button("عرض النشاط", async () => {
          const logs = newest(list(await getDocs(query(col("activityLogs"), where("uid", "==", u.id)))));
          fillBox(activityBox, logs.slice(0, 50).map(l => logRow(l)), "مفيش نشاط.");
        }, "link"), activityBox);
    }), "مفيش مستخدمين.");
  });
}

async function adminMsgs(view) {
  const run = generation;
  const users = list(await getDocs(col("users"))).filter(u => u.status === "approved" && u.id !== api.ctx.uid);
  if (run !== generation) return;
  const body = field("نص الرسالة", 2000, "textarea"), target = el("select"), hymn = el("select"), picks = el("div");
  [["all", "جميع المستخدمين"], ["pick", "مستخدم أو مجموعة"], ["view", "اللي فتحوا صفحة لحن"],
    ["tasleem", "اللي فتحوا التسليم"], ["muragaa", "اللي فتحوا المراجعة"], ["link", "اللي فتحوا أي رابط للحن"]]
    .forEach(([v, t]) => option(target, v, t));
  api.hymns().forEach(h => option(hymn, h.id, `${h.name} (${h.category})`));
  const checks = users.map(u => {
    const label = el("label"), c = el("input");
    c.type = "checkbox"; c.value = u.id;
    label.append(c, ` ${u.name} - ${u.church}`);
    picks.append(label);
    return c;
  });
  const allow = el("input"), allowLabel = el("label");
  allow.type = "checkbox";
  allowLabel.append(allow, " السماح بالرد");
  target.onchange = () => {
    picks.hidden = target.value !== "pick";
    hymn.hidden = ["all", "pick"].includes(target.value);
  };
  target.onchange();

  const send = button("إرسال", async () => {
    const text = body.value.trim();
    if (!text) return api.say("اكتب الرسالة.");
    let ids = users.map(u => u.id);
    if (target.value === "pick") ids = checks.filter(c => c.checked).map(c => c.value);
    else if (target.value !== "all") {
      const types = target.value === "link" ? ["tasleem", "muragaa"] : [target.value];
      const logs = list(await getDocs(query(col("activityLogs"), where("hymnId", "==", hymn.value))));
      const opened = new Set(logs.filter(l => types.includes(l.type)).map(l => l.uid));
      ids = ids.filter(id => opened.has(id));
    }
    if (!ids.length) return api.say("مفيش مستلمين.");
    if (!confirm(`إرسال الرسالة لعدد ${ids.length}؟`)) return;
    for (let i = 0; i < ids.length; i += 200) {
      const batch = writeBatch(api.db);
      ids.slice(i, i + 200).forEach(toUid => {
        const ref = doc(col("messages"));
        batch.set(ref, { toUid, body: text, allowReply: allow.checked, repliesAllowed: allow.checked ? 1 : 0,
          repliesUsed: 0, read: false, createdAt: serverTimestamp() });
        note(batch, toUid, "message", ref.id, "وصلتك رسالة جديدة.");
      });
      await batch.commit();
    }
    body.value = "";
    api.say("تم الإرسال.");
    await wake(ids);
  });

  const rows = el("div");
  view.append(el("h2", "رسالة جديدة"), box(body, target, hymn, picks, allowLabel, send), el("h2", "المرسلة والردود"), rows);
  const nameOf = id => users.find(u => u.id === id)?.name || "مستخدم";
  watch(query(col("messages"), orderBy("createdAt", "desc"), limit(100)), items => fillBox(rows, items.map(m => {
    const card = box(el("small", `إلى: ${nameOf(m.toUid)} - ${when(m)} - ${m.read ? "اتقرت" : "لسه"}`), el("p", m.body));
    if (m.repliesUsed) getDocs(collection(api.db, "messages", m.id, "replies"))
      .then(s => list(s).forEach(r => card.append(el("p", "الرد: " + r.body, "reply")))).catch(api.fail);
    if (!m.allowReply || m.repliesUsed >= m.repliesAllowed) card.append(button("السماح برد إضافي", async () => {
      const batch = writeBatch(api.db);
      batch.update(doc(api.db, "messages", m.id), { allowReply: true, repliesAllowed: m.repliesUsed + 1 });
      note(batch, m.toUid, "message", m.id, "تقدر ترد على الرسالة.");
      await batch.commit();
      wake([m.toUid]);
    }, "link"));
    return card;
  }), "مفيش رسائل."));
}

async function adminStats(view) {
  const run = generation;
  const count = async type => (await getCountFromServer(type
    ? query(col("activityLogs"), where("type", "==", type)) : col("activityLogs"))).data().count;
  const [all, views, tasleem, muragaa] = await Promise.all(["", "view", "tasleem", "muragaa"].map(count));
  const recent = list(await getDocs(query(col("activityLogs"), orderBy("createdAt", "desc"), limit(1000))));
  if (run !== generation) return;

  const select = el("select"), details = el("div");
  option(select, "", "اختار لحن");
  api.hymns().forEach(h => option(select, h.id, `${h.name} (${h.category})`));
  select.onchange = async () => {
    const id = select.value;
    if (!id) return details.replaceChildren();
    const logs = list(await getDocs(query(col("activityLogs"), where("hymnId", "==", id)))).filter(l => select.value === l.hymnId);
    if (select.value !== id) return;
    details.replaceChildren(...["view", "tasleem", "muragaa"].map(type => {
      const found = logs.filter(l => l.type === type);
      const names = [...new Map(found.map(l => [l.uid, l.userName])).values()];
      return box(el("strong", `${TYPES[type]}: ${found.length} مرة`), el("small", names.join("، ") || "محدش"));
    }));
  };
  view.append(el("h2", "الإحصائيات"),
    box(el("p", `إجمالي النشاط: ${all}`), el("p", `فتح الصفحات: ${views}`), el("p", `التسليم: ${tasleem}`), el("p", `المراجعة: ${muragaa}`)),
    box(el("h2", "تفاصيل لحن"), select, details),
    el("h2", "الأكثر استخدامًا (آخر 1000 حدث)"), ...countCards(recent));
}

function adminLog(view) {
  const rows = el("div");
  view.append(el("h2", "سجل النشاط (آخر 200)"), rows);
  watch(query(col("activityLogs"), orderBy("createdAt", "desc"), limit(200)),
    items => fillBox(rows, items.map(l => logRow(l, true)), "لسه مفيش نشاط."));
}
