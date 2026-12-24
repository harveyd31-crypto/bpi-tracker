const CACHE = "bpi-tracker-v4";
const ASSETS = ["/", "/index.html", "/scan.html", "/logo.png", "/manifest.json", "/scan.webmanifest", "/scan-mark.png"];

self.addEventListener("install", e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS)));
  self.skipWaiting();
});

self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(keys =>
    Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))
  ));
  self.clients.claim();
});

self.addEventListener("fetch", e => {
  const url = new URL(e.request.url);
  // Only handle our own GET requests; never cache the version file
  if (e.request.method !== "GET" || url.origin !== self.location.origin || url.pathname === "/version.json") return;
  // Network first, fall back to cache for navigation requests
  if (e.request.mode === "navigate") {
    e.respondWith(
      fetch(e.request).catch(() => caches.match(url.pathname.startsWith("/scan") ? "/scan.html" : "/index.html"))
    );
    return;
  }
  // Cache first for static assets
  e.respondWith(
    caches.match(e.request).then(cached => cached || fetch(e.request))
  );
});
