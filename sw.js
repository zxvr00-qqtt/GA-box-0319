const CACHE = "task-game-box-v53";
const ASSETS = [
  "./",
  "./index.html",
  "./manifest.webmanifest",
  "./css/styles.css",
  "./js/store.js",
  "./js/app.js",
  "./js/version.js",
  "./js/sw-update.js",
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
  "./js/chat.js",
  "./js/chat-api.js",
  "./js/chat-live.js",
  "./js/chat-ui.js",
  "./js/push.js",
  "./js/autolock.js",
  "./js/chat-keyboard.js",
  "./js/chat-time-swipe.js",
  "./js/chat-links.js",
  "./js/chat-media-ui.js",
  "./js/chat-viewer-zoom.js",
  "./js/media.js",
  "./js/location-consent.js",
  "./js/wallpaper.js",
  "./js/video-compress.js",
  "./js/vendor/mp4-muxer.mjs",
  "./js/duel.js",
  "./js/duel-api.js",
  "./js/duel-ui.js",
  "./js/niuniu.js",
  "./js/poker-dice.js",
  "./js/yahtzee.js",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/icon-512-maskable.png",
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

  // v51: icons are requested with ?v=… from index.html / the manifest; match them regardless of the query.
  const iconRequest = url.pathname.includes("/icons/");
  event.respondWith(
    caches.match(request, iconRequest ? { ignoreSearch: true } : undefined).then((cached) => {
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

/* New-message notifications. Pushes carry no payload on purpose: the text stays discreet. */
self.addEventListener("push", (event) => {
  event.waitUntil(
    self.registration.showNotification("遊戲", {
      body: "活動簽到已刷新",
      icon: "./icons/icon-192.png",
      badge: "./icons/icon-192.png",
      tag: "game-hub-chat",
      renotify: true,
      data: { url: "./#/chat" },
    })
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = new URL(event.notification.data?.url || "./#/chat", self.location.href).href;
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((wins) => {
      for (const win of wins) {
        if (new URL(win.url).origin === self.location.origin) {
          return win.focus().then((w) => (w && "navigate" in w ? w.navigate(target) : w)).catch(() => self.clients.openWindow(target));
        }
      }
      return self.clients.openWindow(target);
    })
  );
});
