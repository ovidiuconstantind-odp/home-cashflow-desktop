// Versiunea web: la fiecare deschidere ia fișierele de pe internet (așa se
// actualizează singură), iar fără internet folosește copia păstrată.
// shortcut: un fișier care nu se descarcă rămâne cel vechi lângă cele noi;
// cache versionat dacă o versiune viitoare schimbă formatul datelor.
const CACHE = "home-cashflow";
const FILES = ["./", "index.html", "style.css", "version.js", "icons.js", "core.js", "app.js", "manifest.webmanifest", "icon.ico", "icon-192.png", "icon-512.png"];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(FILES)));
  self.skipWaiting();
});
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));
self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== "GET" || url.origin !== location.origin) return;
  const key = url.pathname; // fără „?…”, ca să nu se adune copii
  event.respondWith(
    fetch(event.request, { cache: "no-cache" })
      .then((response) => {
        if (response.ok) {
          const copy = response.clone();
          event.waitUntil(caches.open(CACHE).then((cache) => cache.put(key, copy)));
        }
        return response;
      })
      .catch(async () => (await caches.match(key)) ?? Response.error()),
  );
});
