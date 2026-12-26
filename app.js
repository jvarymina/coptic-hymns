import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getAuth, onAuthStateChanged, createUserWithEmailAndPassword, signInWithEmailAndPassword,
  sendPasswordResetEmail, signOut } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { getFirestore, doc, getDoc, setDoc, updateDoc, collection, query, where, onSnapshot,
  serverTimestamp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { firebaseConfig } from "./firebase-config.js";
import { startLibrary, stopLibrary } from "./library.js";

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);
const $ = id => document.getElementById(id);
const screens = ["loading", "auth", "complete", "pending", "rejected", "home"];
let stops = [];

const show = name => screens.forEach(s => $(s).hidden = s !== name);
const say = text => $("msg").textContent = text;
const stopAll = () => { stops.forEach(f => f()); stops = []; stopLibrary(); };

const errors = {
  "auth/email-already-in-use": "الإيميل ده مسجل قبل كده.",
  "auth/invalid-credential": "الإيميل أو كلمة السر غلط.",
  "auth/invalid-email": "الإيميل مكتوب غلط.",
  "auth/weak-password": "كلمة السر ضعيفة.",
  "auth/too-many-requests": "محاولات كتير، استنى شوية.",
  "auth/network-request-failed": "مفيش اتصال بالإنترنت.",
  "permission-denied": "مفيش صلاحية. راجع الـ Rules."
};
const fail = e => { console.error(e); say(errors[e.code] || "حصل خطأ، حاول تاني."); };

const saveProfile = (user, data) => setDoc(doc(db, "users", user.uid), {
  name: data.name.trim(), church: data.church.trim(), email: user.email,
  status: "pending", createdAt: serverTimestamp()
});

function onSubmit(id, action) {
  $(id).addEventListener("submit", async e => {
    e.preventDefault();
    const button = e.target.querySelector("button");
    button.disabled = true;
    say("");
    try { await action(Object.fromEntries(new FormData(e.target))); }
    catch (err) { fail(err); }
    button.disabled = false;
  });
}

onSubmit("loginForm", d => signInWithEmailAndPassword(auth, d.email, d.password));
onSubmit("signupForm", async d => {
  const { user } = await createUserWithEmailAndPassword(auth, d.email, d.password);
  await saveProfile(user, d);
});
onSubmit("completeForm", d => saveProfile(auth.currentUser, d));

document.querySelectorAll("[data-show]").forEach(b => b.onclick = () => {
  ["loginForm", "signupForm"].forEach(f => $(f).hidden = f !== b.dataset.show);
  say("");
});

$("forgot").onclick = async () => {
  const email = $("loginForm").email.value.trim();
  if (!email) return say("اكتب الإيميل الأول.");
  try {
    await sendPasswordResetEmail(auth, email);
    say("لو الإيميل مسجل هتوصلك رسالة (شوف الـ Spam).");
  } catch (e) { fail(e); }
};

$("logout").onclick = () => signOut(auth);

function watchPending() {
  const q = query(collection(db, "users"), where("status", "==", "pending"));
  stops.push(onSnapshot(q, snap => {
    const list = $("pendingList");
    list.textContent = snap.empty ? "مفيش طلبات." : "";
    snap.forEach(d => {
      const row = document.createElement("div");
      row.className = "row";
      const info = document.createElement("span");
      info.textContent = `${d.data().name} - ${d.data().church}`;
      row.append(info);
      for (const [label, status] of [["موافقة", "approved"], ["رفض", "rejected"]]) {
        const b = document.createElement("button");
        b.textContent = label;
        b.onclick = () => updateDoc(d.ref, { status }).catch(fail);
        row.append(b);
      }
      list.append(row);
    });
  }, fail));
}

onAuthStateChanged(auth, async user => {
  stopAll();
  say("");
  $("logout").hidden = !user;
  $("manageLink").hidden = true;
  $("pendingList").textContent = "";
  if (!user) return show("auth");
  show("loading");
  try {
    const isAdmin = (await getDoc(doc(db, "admins", user.uid))).exists();
    if (auth.currentUser?.uid !== user.uid) return;
    if (isAdmin) { $("manageLink").hidden = false; watchPending(); }
    stops.push(onSnapshot(doc(db, "users", user.uid), snap => {
      const p = snap.data();
      if (!p && !isAdmin) return show("complete");
      if (!isAdmin && p.status !== "approved") { stopLibrary(); return show(p.status === "rejected" ? "rejected" : "pending"); }
      $("welcome").textContent = `أهلًا ${p?.name || "بالمسؤول"}`;
      show("home");
      startLibrary(db, { uid: user.uid, name: p?.name || "المسؤول", isAdmin }, fail, say);
    }, fail));
  } catch (e) { fail(e); show("auth"); }
});
