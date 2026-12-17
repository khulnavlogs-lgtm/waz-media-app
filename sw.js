/* Waz Media service worker.
   Strategy (deliberate — stale cache must never trap anyone):
   - HTML page (navigations): NETWORK-FIRST, bypassing the HTTP cache,
     so a fresh deploy is always what loads. The cached copy is only
     an offline fallback.
   - Static assets (assets/, icons, manifest) and web fonts:
     CACHE-FIRST, filled at runtime.
   - Everything else (Firebase, Hadith API, CDNs' scripts): network,
     untouched.
   Bump CACHE_VERSION on every deploy that changes static assets;
   old caches are deleted on activate. The page shows a Bangla
   "নতুন version এসেছে — refresh করুন" prompt when a new worker is
   waiting, and only then sends SKIP_WAITING. */
var CACHE_VERSION = "waz-media-v3.12.2";
var STATIC_CACHE = CACHE_VERSION + "-static";
var PAGE_CACHE = CACHE_VERSION + "-page";
var PRECACHE = [
  "icon-192.png",
  "icon-512.png",
  "manifest.webmanifest",
  "assets/reel-bg-mosque.jpg",
  "assets/reel-bg-prayer.jpg",
  "assets/reel-bg-jannah.jpg"
];

self.addEventListener("install", function (event) {
  event.waitUntil(
    caches.open(STATIC_CACHE).then(function (cache) {
      /* addAll is all-or-nothing; add one by one so a single missing
         file can never block installation. */
      return Promise.all(PRECACHE.map(function (url) {
        return cache.add(url).catch(function () { /* optional */ });
      }));
    })
  );
  /* No skipWaiting here: the page asks the user first. */
});

self.addEventListener("message", function (event) {
  if (event.data && event.data.type === "SKIP_WAITING") self.skipWaiting();
});

self.addEventListener("activate", function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.map(function (key) {
        if (key !== STATIC_CACHE && key !== PAGE_CACHE) return caches.delete(key);
        return null;
      }));
    }).then(function () { return self.clients.claim(); })
  );
});

function isStaticAsset(url) {
  return /\/assets\//.test(url.pathname) ||
    /\.(?:png|jpe?g|webp|gif|svg|ico|woff2?|ttf)$/i.test(url.pathname) ||
    /manifest\.webmanifest$/.test(url.pathname);
}
function isFont(url) {
  return url.hostname === "fonts.googleapis.com" || url.hostname === "fonts.gstatic.com";
}

self.addEventListener("fetch", function (event) {
  var req = event.request;
  if (req.method !== "GET") return;
  var url;
  try { url = new URL(req.url); } catch (e) { return; }

  /* HTML: network-first, no HTTP cache — always the newest deploy. */
  if (req.mode === "navigate" || (url.origin === self.location.origin && /\.html?$/.test(url.pathname))) {
    event.respondWith(
      fetch(req, { cache: "no-store" }).then(function (res) {
        if (res && res.ok) {
          var copy = res.clone();
          caches.open(PAGE_CACHE).then(function (cache) { cache.put("index.html", copy); });
        }
        return res;
      }).catch(function () {
        return caches.open(PAGE_CACHE).then(function (cache) {
          return cache.match("index.html", { ignoreSearch: true });
        }).then(function (cached) {
          return cached || new Response(
            "<!doctype html><html lang=\"bn\"><meta charset=\"utf-8\"><title>Waz Media</title>" +
            "<body style=\"font-family:sans-serif;text-align:center;padding:48px 20px\">" +
            "<h1>Waz Media</h1><p>ইন্টারনেট সংযোগ নেই — সংযোগ ফিরলেই পেজটা আবার খুলুন।</p></body></html>",
            { headers: { "Content-Type": "text/html; charset=utf-8" } }
          );
        });
      })
    );
    return;
  }

  /* Static assets + fonts: cache-first. */
  if ((url.origin === self.location.origin && isStaticAsset(url)) || isFont(url)) {
    event.respondWith(
      caches.open(STATIC_CACHE).then(function (cache) {
        return cache.match(req, { ignoreSearch: false }).then(function (cached) {
          if (cached) return cached;
          return fetch(req).then(function (res) {
            if (res && (res.ok || res.type === "opaque")) cache.put(req, res.clone());
            return res;
          });
        });
      })
    );
    return;
  }
  /* Everything else: plain network, no caching. */
});
