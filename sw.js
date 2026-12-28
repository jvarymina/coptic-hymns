const CACHE = "coptic-hymns-v8";
const FILES = ["./", "index.html", "style.css", "app.js", "library.js", "more.js", "theme.js", "push.js", "push-config.js", "firebase-config.js", "manifest.json",
  "offline.html", "icon-192.png", "icon-512.png"];

self.addEventListener("install", e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k.startsWith("coptic-hymns-") && k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// Network first, so new uploads show up without clearing the cache
self.addEventListener("fetch", e => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return;
  e.respondWith(fetch(e.request).then(res => {
    if (res.ok) {
      const copy = res.clone();
      e.waitUntil(caches.open(CACHE).then(c => c.put(e.request, copy)));
    }
    return res;
  }).catch(async () => {
    if (e.request.mode === "navigate") return caches.match("offline.html");
    return (await caches.match(e.request)) || Response.error();
  }));
});

// Ready for server push (needs a sender); expects JSON: { "body": "...", "url": "#msgs" }
self.addEventListener("push", e => {
  let data = {};
  try { data = e.data?.json() || {}; } catch {}
  e.waitUntil(self.registration.showNotification("Coptic Hymns", {
    body: data.body || "عندك إشعار جديد", icon: "icon-192.png", dir: "rtl", lang: "ar", tag: "coptic-new", renotify: true, data: { url: data.url || "#notif" }
  }));
});

self.addEventListener("notificationclick", e => {
  e.notification.close();
  const target = new URL(e.notification.data?.url || "#notif", self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(list => {
    const open = list.find(c => c.url.startsWith(self.registration.scope));
    if (open) return open.navigate(target).then(c => (c || open).focus()).catch(() => open.focus());
    return self.clients.openWindow(target);
  }));
});
