import { collection, doc, addDoc, setDoc, updateDoc, deleteDoc, onSnapshot, query, where, orderBy, limit,
  writeBatch, increment, serverTimestamp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

import { openPage, closePage } from "./more.js";
import { isSubscribed } from "./push.js";

const $ = id => document.getElementById(id);
const DEFAULT_CATEGORIES = ["سنوي", "كيهكي", "صوم كبير", "فرايحي", "حزايني"];
let db, ctx, fail, say;
let hymns = [], cats = [], favs = new Set(), top = [], stops = [], logged = new Map(), loaded = false, viewed = "", opened = "", unread = 0;

const normalize = s => String(s || "").replace(/[\u064B-\u065F\u0670\u0640]/g, "")
  .replace(/[أإآٱ]/g, "ا").replace(/ة/g, "ه").replace(/[ىئ]/g, "ي").replace(/ؤ/g, "و")
  .toLowerCase().replace(/\s+/g, " ").trim();

// Only YouTube https links are accepted
function youtube(url) {
  try {
    const u = new URL(String(url).trim());
    const ok = u.protocol === "https:" && /^((www|m|music)\.)?youtube\.com$|^youtu\.be$/.test(u.hostname);
    return ok ? u.href : "";
  } catch { return ""; }
}

function el(tag, text, cls) {
  const e = document.createElement(tag);
  if (text) e.textContent = text;
  if (cls) e.className = cls;
  return e;
}
function button(text, action, cls) {
  const b = el("button", text, cls);
  b.type = "button";
  b.onclick = action;
  return b;
}
function fill(id, items, empty) {
  $(id).replaceChildren(...(items.length ? items : [el("p", empty)]));
}
const card = h => {
  const a = el("a", "", "card item");
  a.href = "#hymn/" + h.id;
  a.append(el("strong", h.name), el("small", h.category));
  return a;
};
const byId = id => hymns.find(h => h.id === id);

function log(type, h) {
  const key = type + h.id;
  if (Date.now() - (logged.get(key) || 0) < 60000) return;
  logged.set(key, Date.now());
  addDoc(collection(db, "activityLogs"), {
    uid: ctx.uid, userName: ctx.name, type, hymnId: h.id, hymnName: h.name, createdAt: serverTimestamp()
  }).catch(e => console.warn(e.code));
  if (type.startsWith("fav")) return;
  // Counts once per user per hymn per day; the rules reject the repeat
  const d = new Date();
  const mark = `${ctx.uid}_${h.id}_${d.getUTCFullYear()}-${d.getUTCMonth() + 1}-${d.getUTCDate()}`;
  const batch = writeBatch(db);
  batch.set(doc(db, "dailyMarks", mark), { uid: ctx.uid, hymnId: h.id });
  batch.set(doc(db, "hymnStats", h.id), { score: increment(1), lastMark: mark }, { merge: true });
  batch.commit().catch(() => {});
}

function search() {
  const words = normalize($("search").value).split(" ").filter(Boolean);
  $("sections").hidden = words.length > 0;
  $("results").hidden = !words.length;
  if (!words.length) return;
  const found = hymns.filter(h => words.every(w => normalize(h.name + " " + (h.altNames || "")).includes(w)));
  fill("results", found.map(card), "مفيش لحن بالاسم ده.");
}

function linkBox(h, title, url, type) {
  const box = el("div", "", "card");
  box.append(el("h2", title));
  const safe = youtube(url);
  if (!safe) { box.append(el("p", "غير متاح حاليًا")); return box; }
  const open = el("a", "فتح على YouTube", "btn");
  open.href = safe;
  open.target = "_blank";
  open.rel = "noopener";
  open.onclick = () => log(type, h);
  box.append(open, button("نسخ الرابط", () => copy(safe), "link"));
  return box;
}
const copy = text => navigator.clipboard.writeText(text)
  .then(() => say("تم النسخ."), () => say("معرفتش أنسخ الرابط."));

function renderHymn(id) {
  const h = byId(id);
  if (!h) return $("vHymn").replaceChildren(el("p", loaded ? "اللحن مش موجود." : "جاري التحميل..."));
  const isFav = favs.has(id);
  const ref = doc(db, "users", ctx.uid, "favorites", id);
  const fav = button(isFav ? "★ إزالة من المفضلة" : "☆ إضافة للمفضلة", () => {
    (isFav ? deleteDoc(ref) : setDoc(ref, { createdAt: serverTimestamp() })).catch(fail);
    log(isFav ? "fav_remove" : "fav_add", h);
  });
  const share = button("مشاركة اللحن", () => {
    if (navigator.share) navigator.share({ title: h.name, url: location.href }).catch(() => {});
    else copy(location.href);
  }, "link");
  $("vHymn").replaceChildren(el("h2", h.name), el("small", h.category), fav,
    linkBox(h, "التسليم", h.tasleemUrl, "tasleem"), linkBox(h, "المراجعة", h.muragaaUrl, "muragaa"), share);
  if (viewed !== id) log("view", h);
  viewed = id;
}

function renderManage() {
  if (!ctx.isAdmin) return;
  const select = $("hymnForm").category;
  const chosen = select.value;
  select.replaceChildren(...cats.map(c => new Option(c.name, c.name)));
  if (chosen) select.value = chosen;

  fill("catList", cats.map(c => {
    const row = el("div", "", "row");
    row.append(el("span", c.name), button("حذف", () => {
      if (confirm(`حذف تصنيف ${c.name}؟`)) deleteDoc(doc(db, "categories", c.id)).catch(fail);
    }));
    return row;
  }), "مفيش تصنيفات.");

  fill("manageList", hymns.map(h => {
    const row = el("div", "", "row");
    row.append(el("span", `${h.name} (${h.category})`), button("تعديل", () => edit(h)),
      button("حذف", () => {
        if (!confirm(`حذف ${h.name}؟`)) return;
        deleteDoc(doc(db, "hymns", h.id)).catch(fail);
        deleteDoc(doc(db, "hymnStats", h.id)).catch(fail);
      }));
    return row;
  }), "مفيش ألحان.");
}

function edit(h) {
  const f = $("hymnForm");
  f.dataset.id = h.id;
  f.elements.hymnName.value = h.name;
  if (![...f.category.options].some(o => o.value === h.category)) f.category.add(new Option(h.category, h.category));
  f.category.value = h.category;
  f.altNames.value = h.altNames || "";
  f.tasleem.value = h.tasleemUrl;
  f.muragaa.value = h.muragaaUrl;
  f.scrollIntoView();
}

function resetForm() {
  $("hymnForm").reset();
  delete $("hymnForm").dataset.id;
}

function render() {
  if (!ctx) return;
  const [page, id] = location.hash.slice(1).split("/");
  const adminPage = ctx.isAdmin && (page === "manage" || page?.startsWith("a-"));
  const view = page === "hymn" ? "vHymn" : page === "fav" ? "vFav" : page === "manage" && ctx.isAdmin ? "vManage"
    : ["sugg", "msgs", "notif", "activity", "account"].includes(page) || adminPage ? "vPage" : "vHome";
  ["vHome", "vFav", "vHymn", "vManage", "vPage"].forEach(v => $(v).hidden = v !== view);
  sidebar(adminPage, page || "home");
  // Pages keep their own listeners, so open them only when the route changes
  const route = view === "vPage" ? page + loaded : "";
  if (route !== opened) {
    opened = route;
    if (route) openPage(page, { db, ctx, fail, say, youtube, toHymn, hymns: () => hymns });
    else closePage();
  }
  if (view === "vPage") return;
  if (view === "vHymn") return renderHymn(id);
  viewed = "";
  if (view === "vFav") return fill("favList", hymns.filter(h => favs.has(h.id)).map(card), "لسه مفيش ألحان في المفضلة.");
  if (view === "vManage") return renderManage();
  fill("recent", hymns.slice(0, 5).map(card), "لسه مفيش ألحان.");
  fill("top", top.map(byId).filter(Boolean).slice(0, 5).map(card), "لسه مفيش تفاعل.");
  search();
}

const ICONS = {
  home: "M3 11 12 4l9 7M5 10v10h14V10", fav: "M12 4l2.5 5 5.500.8-4 3.900 1 5.500-5-2.600-5 2.600 1-5.500-4-3.900 5.500-.8z",
  sugg: "M9 18h6M10 21h4M12 3a6 6 0 0 0-3 11v1h6v-1a6 6 0 0 0-3-11z", msgs: "M4 5h16v11H9l-5 4z",
  activity: "M12 7v5l3 2M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z", account: "M12 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM4 21c1-5 15-5 16 0",
  manage: "M9 18V5l11-2v13M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM20 16a3 3 0 1 1-6 0 3 3 0 0 1 6 0z",
  "a-users": "M9 5a3.500 3.500 0 1 0 0 7 3.500 3.500 0 0 0 0-7zM2 20c1-6 13-6 14 0M16 5a3.500 3.500 0 0 1 0 7M18 15c2 .5 3.500 2 4 5",
  "a-stats": "M5 20V11M12 20V4M19 20v-6"
};
ICONS["a-sugg"] = ICONS.sugg; ICONS["a-msgs"] = ICONS.msgs; ICONS["a-log"] = ICONS.activity;

function sidebar(admin, current) {
  const links = admin
    ? [["manage", "الألحان"], ["a-sugg", "الاقتراحات"], ["a-users", "المستخدمين"], ["a-msgs", "الرسائل"],
      ["a-stats", "الإحصائيات"], ["a-log", "السجل"]]
    : [["home", "الرئيسية"], ["fav", "المفضلة"], ["sugg", "اقتراحات"], ["msgs", "الرسائل"],
      ["activity", "نشاطي"], ["account", "حسابي"]];
  $("side").replaceChildren(...links.map(([hash, text]) => {
    const a = el("a", "", hash === current ? "active" : "");
    a.href = "#" + hash;
    const icon = el("span");
    icon.innerHTML = `<svg viewBox="0 0 24 24"><path d="${ICONS[hash]}"/></svg>`;
    a.append(icon, text);
    return a;
  }));
  $("switch").hidden = !ctx.isAdmin;
  $("switch").href = admin ? "#home" : "#manage";
  $("switch").textContent = admin ? "⇄ Switch to Prayer" : "⇄ Switch to Admin";
  $("bell").hidden = admin;
  $("badge").hidden = !unread;
  $("badge").textContent = unread;
}

async function popup(id, n) {
  if (!("Notification" in window) || Notification.permission !== "granted") return;
  if (await isSubscribed()) return; // the server push already shows it
  const reg = await navigator.serviceWorker.ready;
  reg.showNotification("Coptic Hymns", { body: n.text, icon: "icon-192.png", dir: "rtl", lang: "ar",
    tag: id, data: { url: n.type === "suggestion" ? "#sugg" : "#msgs" } });
}

function toHymn(name, url) {
  resetForm();
  $("hymnForm").elements.hymnName.value = name;
  $("hymnForm").tasleem.value = url;
  location.hash = "manage";
  say("راجع التصنيف والروابط ودوس حفظ.");
}

function setup() {
  $("search").oninput = search;
  $("cancelEdit").onclick = resetForm;
  addEventListener("hashchange", () => { say(""); render(); });

  $("hymnForm").onsubmit = async e => {
    e.preventDefault();
    const f = e.target;
    const links = [f.tasleem.value.trim(), f.muragaa.value.trim()];
    if (links.some(l => l && !youtube(l))) return say("الرابط لازم يكون YouTube ويبدأ بـ https");
    const data = { name: f.elements.hymnName.value.trim(), category: f.category.value,
      tasleemUrl: youtube(links[0]), muragaaUrl: youtube(links[1]), altNames: f.altNames.value.trim() };
    if (!data.name || !data.category) return say("اكتب الاسم واختار التصنيف.");
    try {
      if (f.dataset.id) await updateDoc(doc(db, "hymns", f.dataset.id), data);
      else await addDoc(collection(db, "hymns"), { ...data, createdAt: serverTimestamp() });
      resetForm();
      say("تم الحفظ.");
    } catch (err) { fail(err); }
  };

  $("bulkForm").onsubmit = async e => {
    e.preventDefault();
    const rows = [], bad = [];
    $("bulkText").value.split("\n").forEach((line, i) => {
      if (!line.trim()) return;
      const [name = "", category = "", t = "", m = ""] = line.split("|").map(x => x.trim());
      if (!name || !category || (t && !youtube(t)) || (m && !youtube(m))) return bad.push(i + 1);
      const row = { name, category, tasleemUrl: youtube(t), muragaaUrl: youtube(m) };
      const same = x => ["name", "category", "tasleemUrl", "muragaaUrl"].every(k => x[k] === row[k]);
      if (!hymns.some(same) && !rows.some(same)) rows.push(row);
    });
    if (bad.length) return say("راجع السطور رقم: " + bad.join("، ") + " (محدش اتضاف)");
    const submit = e.target.querySelector("button");
    submit.disabled = true;
    try {
      const names = new Set(cats.map(c => c.name));
      for (let i = 0; i < rows.length; i += 400) {
        const batch = writeBatch(db);
        rows.slice(i, i + 400).forEach(r => batch.set(doc(collection(db, "hymns")), { ...r, createdAt: serverTimestamp() }));
        await batch.commit();
      }
      for (const c of new Set(rows.map(r => r.category))) if (!names.has(c)) await addCategory(c);
      $("bulkText").value = "";
      say(`اتضاف ${rows.length} لحن.`);
    } catch (err) { fail(err); }
    submit.disabled = false;
  };

  $("catForm").onsubmit = e => {
    e.preventDefault();
    const name = e.target.elements.catName.value.trim();
    if (name && !cats.some(c => c.name === name)) addCategory(name).catch(fail);
    e.target.reset();
  };
}
const addCategory = name => addDoc(collection(db, "categories"), { name, order: Date.now() });

export function startLibrary(database, context, onError, notify) {
  if (ctx) { Object.assign(ctx, context); return; }
  if (!db) { db = database; fail = onError; say = notify; setup(); }
  ctx = context;
  if (ctx.isAdmin && !location.hash) location.hash = "manage"; // admin lands on the dashboard
  render();
  let seeded = false;
  let first = true;
  stops = [
    onSnapshot(query(collection(db, "notifications"), where("toUid", "==", ctx.uid)), s => {
      // Only notifications that arrive after opening the app
      if (!first) s.docChanges().filter(c => c.type === "added" && !c.doc.data().read).forEach(c => popup(c.doc.id, c.doc.data()));
      if (!s.metadata.fromCache) first = false;
      unread = s.docs.filter(d => !d.data().read).length;
      render();
    }, fail),
    onSnapshot(collection(db, "hymns"), s => {
      const time = h => h.createdAt?.toMillis() ?? Date.now();
      hymns = s.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => time(b) - time(a));
      loaded = true;
      render();
    }, fail),
    onSnapshot(query(collection(db, "categories"), orderBy("order")), s => {
      cats = s.docs.map(d => ({ id: d.id, ...d.data() }));
      if (!cats.length && ctx.isAdmin && !seeded && !s.metadata.fromCache) {
        seeded = true;
        DEFAULT_CATEGORIES.forEach((name, i) => setDoc(doc(db, "categories", "c" + i), { name, order: i }).catch(fail));
      }
      renderManage();
    }, fail),
    onSnapshot(collection(db, "users", ctx.uid, "favorites"), s => {
      favs = new Set(s.docs.map(d => d.id));
      render();
    }, fail),
    onSnapshot(query(collection(db, "hymnStats"), orderBy("score", "desc"), limit(10)), s => {
      top = s.docs.map(d => d.id);
      if (!$("vHome").hidden) render();
    }, fail)
  ];
}

export function stopLibrary() {
  closePage();
  opened = ""; unread = 0;
  stops.forEach(f => f());
  stops = []; hymns = []; cats = []; favs = new Set(); top = []; logged = new Map(); loaded = false; viewed = ""; ctx = null;
}
