/* Observer service worker v71 — app-shell cache for offline open.
   Network-first for pages so new versions are never stuck behind cache;
   cache-first for versioned static files; API calls always live. */
const CACHE = "observer-v71";
const SHELL = [
  "./",
  "index.html",
  "style.css?v=70",
  "script.js?v=70",
  "manifest.json?v=70",
  "icon.svg",
  "icon-192.svg",
  "icon-512.svg",
  "icon-maskable-192.svg",
  "icon-maskable-512.svg",
  "privacy.html",
  "terms.html"
];
self.addEventListener("install", event => {
  event.waitUntil(
    caches.open(CACHE)
      .then(cache => cache.addAll(SHELL))
      .then(() => self.skipWaiting())
  );
});
self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});
self.addEventListener("fetch", event => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // Tenrai/Firebase: live only
  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req)
        .then(res => {
          const copy = res.clone();
          caches.open(CACHE).then(cache => cache.put("index.html", copy));
          return res;
        })
        .catch(() => caches.match("index.html", {ignoreSearch: true}))
    );
    return;
  }
  event.respondWith(
    caches.match(req, {ignoreSearch: false}).then(hit => hit || fetch(req).then(res => {
      if (res.ok) {
        const copy = res.clone();
        caches.open(CACHE).then(cache => cache.put(req, copy));
      }
      return res;
    }))
  );
});
