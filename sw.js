const CACHE_NAME = "presenziario-cache-v22"; // v22: post-Stitch dual-theme, bypass /api/ e /config.js, network-first HTML
const RUNTIME_CACHE = "presenziario-runtime-v6";
const URLS_TO_CACHE = [
  "/",
  "/index.html",
  "/home.js",
  // Pagine principali
  "/presenze.html",
  "/storico-presenze.html",
  "/dashboard.html",
  "/calendario.html",
  "/esploratori.html",
  "/staff.html",
  "/statistiche.html",
  "/liste.html",
  "/pagamenti.html",
  "/documenti.html",
  "/preferenze.html",
  "/attivita.html",
  "/scout2.html",
  "/archivio.html",
  "/scadenze.html",
  "/scorte.html",
  "/preventivo.html",
  "/gara.html",
  "/menu.html",
  // Shared & modals
  "/shared.html",
  "/modals.html",
  // Stili e manifest (config.js e /api/* sono esclusi intenzionalmente dalla cache SW)
  "/style.css",
  "/manifest.json",
  // JS pagine
  "/shared.js",
  "/date-picker.js",
  "/presenze.js",
  "/storico-presenze.js",
  "/dashboard.js",
  "/calendario.js",
  "/esploratori.js",
  "/staff.js",
  "/statistiche.js",
  "/liste.js",
  "/pagamenti.js",
  "/documenti.js",
  "/preferenze.js",
  "/attivita.js",
  "/scout2.js",
  "/archivio.js",
  "/scadenze.js",
  "/scorte.js",
  "/preventivo.js",
  "/gara.js",
  "/menu.js",
  // Moduli core, servizi e UI JS
  "/js/core/firebase.js",
  "/js/utils/constants.js",
  "/js/utils/utils.js",
  "/js/utils/validation.js",
  "/js/utils/menu-utils.js",
  "/js/ui/ui.js",
  "/js/ui/ai-chat-ui.js",
  "/js/data/data-facade.js",
  "/js/data/adapters/firestore-adapter.js",
  "/js/data/adapters/local-adapter.js",
  "/js/data/alimenti-base.js",
  "/js/data/ricette-base.js",
  "/js/data/utils/constants.js",
  "/js/services/ai-data-tools.js",
  "/js/services/cngei-eventi-sync.js",
  "/js/services/cngei-meeting-sync.js",
  "/js/services/cngei-progressioni.js",
  "/js/services/cngei-service.js",
  "/js/services/cngei-sync.js",
  "/js/services/nutrition-service.js",
  // Icone e asset
  "/favicon.ico",
  "/icon-192.png",
  "/icon-512.png",
  "/img/passi/promessa.png",
  "/img/passi/passo1.png",
  "/img/passi/passo2.png",
  "/img/passi/passo3.png",
  "/img/passi/giglio-trifoglio.png",
  // Dati statici
  "/challenges.json",
  "/specialita.json",
  "/descriptions.json"
];

function createOfflineResponse() {
  return new Response("Sei offline e questa risorsa non è disponibile in cache.", {
    status: 503,
    statusText: "Service Unavailable",
    headers: { "Content-Type": "text/plain; charset=utf-8" }
  });
}

function shouldBypassRequest(url) {
  return (
    url.pathname.startsWith("/api/") ||
    url.pathname === "/config.js"
  );
}

// Install: cache preconfigured (tollerante a percorsi non presenti in dist/ Vite) e skipWaiting
self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      Promise.allSettled(
        URLS_TO_CACHE.map(async (url) => {
          try {
            const resp = await fetch(url, { cache: "no-cache" });
            if (resp && resp.ok && resp.type === "basic") {
              await cache.put(url, resp);
            }
          } catch (err) {
            console.warn(`[SW] Failed to cache ${url}:`, err);
          }
        })
      )
    ).then(() => self.skipWaiting())
  );
});

// Activate: pulisce le cache obsolete e prende controllo di tutte le tab
self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((names) =>
      Promise.all(
        names
          .filter((n) => n !== CACHE_NAME && n !== RUNTIME_CACHE)
          .map((n) => {
            console.info(`[SW] Removing old cache: ${n}`);
            return caches.delete(n);
          })
      )
    ).then(() => self.clients.claim())
  );
});

// Fetch: bypass /api/ e /config.js, Network-First per navigazioni HTML, precache-priority SWR per asset statici
self.addEventListener("fetch", (event) => {
  const { request } = event;
  // Non intercettare su localhost/127.0.0.1 per non servire codice stale durante lo sviluppo
  if (self.location.hostname === "localhost" || self.location.hostname === "127.0.0.1") {
    return;
  }
  const url = new URL(request.url);
  // Solo GET stessa origine ed esclusione esplicita di API e config dinamica
  if (request.method !== "GET" || url.origin !== self.location.origin || shouldBypassRequest(url)) {
    return;
  }

  const isHtmlNavigation =
    request.mode === "navigate" ||
    (request.headers.get("accept") || "").includes("text/html") ||
    url.pathname.endsWith(".html");

  if (isHtmlNavigation) {
    event.respondWith((async () => {
      const runtimeCache = await caches.open(RUNTIME_CACHE);
      try {
        const networkResponse = await fetch(request);
        if (networkResponse && networkResponse.status === 200 && networkResponse.type === "basic") {
          try { await runtimeCache.put(request, networkResponse.clone()); } catch (_) { }
        }
        return networkResponse;
      } catch (_) {
        const precache = await caches.open(CACHE_NAME);
        return (
          (await precache.match(request)) ||
          (await runtimeCache.match(request)) ||
          createOfflineResponse()
        );
      }
    })());
    return;
  }

  event.respondWith((async () => {
    const precache = await caches.open(CACHE_NAME);
    const runtimeCache = await caches.open(RUNTIME_CACHE);
    // Priorità esplicita alla cache precache corrente rispetto alla runtime cache
    const cached = (await precache.match(request)) || (await runtimeCache.match(request));
    const fetchPromise = fetch(request)
      .then(async (networkResponse) => {
        if (networkResponse && networkResponse.status === 200 && networkResponse.type === "basic") {
          try { await runtimeCache.put(request, networkResponse.clone()); } catch (_) { }
        }
        return networkResponse;
      })
      .catch(() => cached || createOfflineResponse());

    if (cached) {
      event.waitUntil(fetchPromise);
      return cached;
    }
    return fetchPromise;
  })());
});

// Gestione click sulle notifiche push/browser del Service Worker (solo URL same-origin)
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const rawUrl = String(event.notification.data?.url || "/");
  let targetUrl = "/";
  let targetPath = "/";
  try {
    const parsed = new URL(rawUrl, self.location.origin);
    if (parsed.origin === self.location.origin) {
      targetUrl = `${parsed.pathname}${parsed.search}${parsed.hash}`;
      targetPath = parsed.pathname;
    }
  } catch (_) {
    targetUrl = "/";
    targetPath = "/";
  }

  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        try {
          if (new URL(client.url).pathname === targetPath && "focus" in client) {
            return client.focus();
          }
        } catch (_) { }
      }
      if (clientList.length > 0 && "focus" in clientList[0]) {
        return clientList[0].focus();
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
    })
  );
});
