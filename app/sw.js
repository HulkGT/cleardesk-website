// Minimaler Service Worker: macht die App installierbar. Es wird nichts zwischengespeichert,
// damit Kundendaten nie im Gerätespeicher landen und Updates sofort ankommen.
self.addEventListener('install', function () { self.skipWaiting(); });
self.addEventListener('activate', function (e) { e.waitUntil(self.clients.claim()); });
self.addEventListener('fetch', function () {});
