import { getAuth } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { doc, setDoc, deleteDoc, getDocs, collection } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { PUSH } from "./push-config.js";

export const pushReady = () => !!(PUSH.publicKey && PUSH.workerUrl)
  && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

const bytes = s => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));
const idOf = async text => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)))]
  .slice(0, 16).map(b => b.toString(16).padStart(2, "0")).join("");
const subscription = async () => (await navigator.serviceWorker.ready).pushManager.getSubscription();
export const isSubscribed = async () => pushReady() && Notification.permission === "granted" && !!(await subscription());

export async function enablePush(db, uid) {
  if (await Notification.requestPermission() !== "granted") return false;
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.getSubscription()
    || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(PUSH.publicKey) });
  await setDoc(doc(db, "users", uid, "push", await idOf(sub.endpoint)), { endpoint: sub.endpoint });
  return true;
}

export async function disablePush(db, uid) {
  if (!pushReady()) return;
  const sub = await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription();
  if (!sub) return;
  await deleteDoc(doc(db, "users", uid, "push", await idOf(sub.endpoint)));
  await sub.unsubscribe();
}

// Admin only: wake the devices of these users
export async function sendPush(db, uids) {
  if (!PUSH.workerUrl) return;
  const docs = (await Promise.all([...new Set(uids)].map(uid => getDocs(collection(db, "users", uid, "push")))))
    .flatMap(s => s.docs);
  if (!docs.length) return;
  const token = await getAuth().currentUser.getIdToken();
  for (let i = 0; i < docs.length; i += 40) { // free Workers allow 50 requests per call
    const chunk = docs.slice(i, i + 40);
    const res = await fetch(PUSH.workerUrl, { method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
      body: JSON.stringify({ endpoints: chunk.map(d => d.data().endpoint) }) });
    if (!res.ok) throw new Error("push " + res.status);
    const { gone } = await res.json();
    await Promise.all(chunk.filter(d => gone.includes(d.data().endpoint)).map(d => deleteDoc(d.ref)));
  }
}
