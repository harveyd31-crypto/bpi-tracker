const CACHE = "bpi-tracker-v5";
const STATIC = ["/logo.png", "/bpi-mark.png", "/bpi-logo.png", "/manifest.json", "/scan.webmanifest", "/scan-mark.png"];
const PAGES = ["/index.html", "/scan.html"];

// Keep a page together with the scripts it needs, so the app opens with no signal
async function storePage(key, resp) {
  const c = await caches.open(CACHE);
  const html = await resp.clone().text();
  const files = [...new Set([...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map(m => m[1]))];
  await Promise.all(files.map(async f => { if (!(await c.match(f, { ignoreVary: true }))) await c.add(f); }));
  await c.put(key, resp); // last, so the stored page never points at missing scripts
}

self.addEventListener("install", e => {
  self.skipWaiting();
  e.waitUntil((async () => {
    const c = await caches.open(CACHE);
    await Promise.all(STATIC.map(u => c.add(u).catch(() => {})));
    await Promise.all(PAGES.map(async p => { try { const r = await fetch(p, { cache: "no-store" }); if (r.ok && !r.redirected) await storePage(p, r); } catch { /* next visit */ } }));
  })());
});

self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener("fetch", e => {
  const url = new URL(e.request.url);
  // Only our own GET requests; never the version file or the API
  if (e.request.method !== "GET" || url.origin !== self.location.origin || url.pathname === "/version.json" || url.pathname.startsWith("/api/")) return;
  if (e.request.mode === "navigate") {
    const key = url.pathname.startsWith("/scan") ? "/scan.html" : "/index.html";
    const net = fetch(e.request).then(r => {
      if (r.ok && !r.redirected) e.waitUntil(storePage(key, r.clone()).catch(() => {}));
      return r;
    });
    // Network first; with a weak signal open the stored copy after 4 seconds
    e.respondWith((async () => {
      const stored = await caches.match(key, { ignoreVary: true });
      if (!stored) return net;
      const wait = new Promise(res => setTimeout(() => res(stored.clone()), 4000));
      return Promise.race([net.catch(() => stored.clone()), wait]);
    })());
    e.waitUntil(net.catch(() => {}));
    return;
  }
  e.respondWith(caches.match(e.request, { ignoreVary: true }).then(hit => hit || fetch(e.request).then(r => {
    if (r.ok && url.pathname.startsWith("/assets/")) { const copy = r.clone(); e.waitUntil(caches.open(CACHE).then(c => c.put(e.request, copy))); }
    return r;
  })));
});
