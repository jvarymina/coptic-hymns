const CACHE = "coptic-hymns-v5";
const FILES = ["./", "index.html", "style.css", "app.js", "library.js", "more.js", "theme.js", "firebase-config.js", "manifest.json",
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
