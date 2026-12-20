const CACHE_NAME = "scampton-app-shell-v2";
const APP_SHELL = [
  "./",
  "./index.html",
  "./style.css?v=2",
  "./player.js?v=2",
  "./butterscotch.mjs",
  "./butterscotch.wasm",
  "./manifest.webmanifest",
  "./apple-touch-icon.png",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./control-textures/button-c-up.svg",
  "./control-textures/button-c-down.svg",
  "./control-textures/button-x-up.svg",
  "./control-textures/button-x-down.svg",
  "./control-textures/button-z-up.svg",
  "./control-textures/button-z-down.svg",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((key) => key.startsWith("scampton-app-shell-") && key !== CACHE_NAME)
          .map((key) => caches.delete(key)),
      ))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;

  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request).catch(async () => {
        const cache = await caches.open(CACHE_NAME);
        return cache.match(new URL("./index.html", self.registration.scope));
      }),
    );
    return;
  }

  const shellPath = APP_SHELL.some((path) => new URL(path, self.registration.scope).pathname === url.pathname);
  if (!shellPath) return;

  event.respondWith(
    fetch(request).then(async (response) => {
      if (response.ok) {
        const cache = await caches.open(CACHE_NAME);
        await cache.put(request, response.clone());
      }
      return response;
    }).catch(async () => {
      const cached = await caches.match(request);
      if (cached) return cached;
      if (request.mode === "navigate") {
        const cache = await caches.open(CACHE_NAME);
        return cache.match(new URL("./index.html", self.registration.scope));
      }
      throw new Error(`Offline app asset is not cached: ${url.pathname}`);
    }),
  );
});
