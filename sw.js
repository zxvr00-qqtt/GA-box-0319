const CACHE = "task-game-box-v26";
const ASSETS = [
  "./",
  "./index.html",
  "./manifest.webmanifest",
  "./css/styles.css",
  "./js/store.js",
  "./js/app.js",
  "./js/games.js",
  "./js/publish.js",
  "./js/sync.js",
  "./js/cloud.js",
  "./js/wish-sync.js",
  "./js/auth.js",
  "./js/bets.js",
  "./js/bets-ui.js",
  "./js/dice-duel.js",
  "./js/liar-dice.js",
  "./js/liar-ui.js",
  "./js/slot-machine.js",
  "./js/slot-ui.js",
  "./js/kuji.js",
  "./js/kuji-ui.js",
  "./js/wishes.js",
  "./js/wishes-ui.js",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/apple-touch-icon.png",
];

function samePath(url, relative) {
  return new URL(relative, self.location.href).pathname === new URL(url, self.location.href).pathname;
}

function isNetworkFirst(request) {
  if (request.mode === "navigate") return true;
  return samePath(request.url, "./index.html") || samePath(request.url, "./");
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(ASSETS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("message", (event) => {
  if (event.data === "SKIP_WAITING" || event.data?.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Never cache content.json: GitHub Pages already has a 10-minute CDN TTL,
  // and a cache-busting query string is not always enough to bypass it.
  if (samePath(request.url, "./content.json")) {
    event.respondWith(
      fetch(request, { cache: "no-store" }).catch(() => undefined)
    );
    return;
  }

  if (isNetworkFirst(request)) {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.ok) {
            const copy = response.clone();
            caches.open(CACHE).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() =>
          caches.match(request).then((cached) => {
            if (cached) return cached;
            if (request.mode === "navigate" || samePath(request.url, "./") || samePath(request.url, "./index.html")) {
              return caches.match("./index.html");
            }
            return undefined;
          })
        )
    );
    return;
  }

  event.respondWith(
    caches.match(request).then((cached) => {
      if (cached) return cached;
      return fetch(request)
        .then((response) => {
          if (response && response.ok && response.type === "basic") {
            const copy = response.clone();
            caches.open(CACHE).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() => undefined);
    })
  );
});
