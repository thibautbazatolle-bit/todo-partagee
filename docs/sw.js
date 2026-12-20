// Service worker : l'application s'ouvre et fonctionne sans réseau.
// Après toute modification des fichiers, incrémenter VERSION pour que les téléphones se mettent à jour.
const VERSION = "v7";
const SHELL = `duo-${VERSION}`;
const FILES = ["./", "index.html", "style.css", "app.js", "parse.js", "config.js", "manifest.webmanifest",
  "icons/icon-192-v2.png", "icons/icon-512-v2.png", "icons/apple-touch-icon-v2.png", "icons/logo-96-v2.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(FILES.map((u) => new Request(u, { cache: "reload" })))).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith("duo-") && k !== SHELL).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return; // Supabase : réseau direct
  // réponse immédiate depuis le cache, mise à jour en arrière-plan
  e.respondWith(caches.open(SHELL).then(async (c) => {
    const hit = await c.match(e.request, { ignoreSearch: true });
    const net = fetch(e.request).then((res) => { if (res.ok) c.put(e.request, res.clone()); return res; }).catch(() => hit);
    return hit || net;
  }));
});
