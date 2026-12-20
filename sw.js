'use strict';

const SHELL_CACHE = 'blockcare-shell-v2';
const API_CACHE = 'blockcare-api-v1';

const APP_SHELL_ASSETS = [
  '/',
  '/index.html',
  '/manifest.webmanifest',
  '/images/blockcare-icon.svg',
  '/images/favicon.png',
  '/css/vertical-layout-light/style.css',
  '/css/blockcare-pwa.css',
  '/js/blockcare-offline.js',
  '/js/blockcare-app.js',
  '/js/off-canvas.js',
  '/js/hoverable-collapse.js',
  '/js/template.js',
  '/js/settings.js',
  '/vendors/feather/feather.css',
  '/vendors/mdi/css/materialdesignicons.min.css',
  '/vendors/ti-icons/css/themify-icons.css',
  '/vendors/typicons/typicons.css',
  '/vendors/simple-line-icons/css/simple-line-icons.css',
  '/vendors/css/vendor.bundle.base.css',
  '/vendors/js/vendor.bundle.base.js',
  '/pages/forms/Add-patient-form.html',
  '/pages/forms/record-form.html',
  '/pages/tables/Patients-table.html',
  '/pages/tables/Physician-table.html',
  '/pages/ledger/audit-consent.html',
  '/pages/samples/login.html',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE).then((cache) => {
      return Promise.allSettled(
        APP_SHELL_ASSETS.map((url) => cache.add(url).catch(() => null))
      );
    })
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key !== SHELL_CACHE && key !== API_CACHE)
          .map((key) => caches.delete(key))
      )
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Network-first with cache fallback for read API endpoints
  if (url.pathname.startsWith('/api/')) {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok) {
            const clone = response.clone();
            caches.open(API_CACHE).then((cache) => cache.put(request, clone));
          }
          return response;
        })
        .catch(() =>
          caches.match(request).then(
            (cached) =>
              cached ||
              new Response(
                JSON.stringify({ offline: true, error: 'Offline and no cached data available yet.' }),
                { status: 503, headers: { 'Content-Type': 'application/json' } }
              )
          )
        )
    );
    return;
  }

  // Cache-first with background refresh (stale-while-revalidate) for app shell & static assets
  event.respondWith(
    caches.match(request).then((cached) => {
      const networkFetch = fetch(request)
        .then((response) => {
          if (response.ok) {
            const clone = response.clone();
            caches.open(SHELL_CACHE).then((cache) => cache.put(request, clone));
          }
          return response;
        })
        .catch(() => cached);

      return cached || networkFetch;
    })
  );
});

self.addEventListener('sync', (event) => {
  if (event.tag === 'blockcare-sync-queue') {
    event.waitUntil(
      self.clients.matchAll({ includeUncontrolled: true }).then((clients) => {
        clients.forEach((client) => client.postMessage({ type: 'TRIGGER_SYNC' }));
      })
    );
  }
});
