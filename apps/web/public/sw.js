const version = "billkart-shell-3";
const assets = ["/offline.html", "/merchant-192.png", "/merchant-512.png"];
self.addEventListener("install", (event) =>
  event.waitUntil(
    (async () => {
      const cache = await caches.open(version);
      for (const path of assets) {
        const response = await fetch(path, {
          credentials: "omit",
          redirect: "error",
          cache: "reload",
        });
        const expected = path.endsWith(".png") ? "image/png" : "text/html";
        if (
          response.status !== 200 ||
          response.headers.get("content-type")?.split(";")[0] !== expected
        )
          throw Error("Offline assets unavailable");
        await cache.put(path, response);
      }
    })(),
  ),
);
self.addEventListener("activate", (event) =>
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys())
        if (key.startsWith("billkart-shell-") && key !== version)
          await caches.delete(key);
      await self.clients.claim();
    })(),
  ),
);
self.addEventListener("fetch", (event) => {
  const req = event.request,
    url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== location.origin) return;
  if (assets.includes(url.pathname) && !url.search) {
    event.respondWith(
      caches
        .match(req, { cacheName: version })
        .then((hit) => hit || fetch(req)),
    );
    return;
  }
  if (req.mode === "navigate" && !url.pathname.startsWith("/auth/")) {
    event.respondWith(
      fetch(req).catch(() =>
        caches.match("/offline.html", { cacheName: version }),
      ),
    );
  }
});
