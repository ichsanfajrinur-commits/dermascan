'use strict';

/* =============================================================
   DermaScan — service worker

   Menyimpan berkas aplikasi (HTML, CSS, JS, ikon) di perangkat
   supaya DermaScan tetap bisa dibuka dan dipakai tanpa internet.
   Karena semua berkas gaya dan skrip memakai penanda versi di
   alamatnya (?v=...), berkas lama tidak perlu ditimpa: versi baru
   otomatis diambil saat halaman baru menunjuk ke alamat baru.

   Naikkan angka CACHE bila daftar berkas di bawah berubah.
   ============================================================= */

var CACHE = 'dermascan-v21';

var ASSETS = [
  './',
  './index.html',
  './style.css?v=8',
  './kamera.css?v=1',
  './laporan.css?v=1',
  './peta.css?v=2',
  './kalibrasi.css?v=1',
  './ronsen.css?v=2',
  './sentuh.css?v=1',
  './analisis.js?v=12',
  './tampilan.js?v=8',
  './inti.js?v=9',
  './kamera.js?v=1',
  './laporan.js?v=3',
  './peta.js?v=2',
  './kalibrasi.js?v=1',
  './ronsen.js?v=10',
  './pwa.js?v=1',
  './manifest.webmanifest',
  './favicon.svg',
  './icon-192.png',
  './icon-maskable-512.png',
];

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(CACHE).then(function (cache) {
      return cache.addAll(ASSETS);
    }).then(function () {
      return self.skipWaiting();
    })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.map(function (key) {
        if (key !== CACHE) return caches.delete(key);
        return null;
      }));
    }).then(function () {
      return self.clients.claim();
    })
  );
});

self.addEventListener('fetch', function (event) {
  var req = event.request;
  if (req.method !== 'GET') return;

  var url;
  try { url = new URL(req.url); } catch (e) { return; }
  if (url.origin !== self.location.origin) return;

  /* halaman dan manifest: ambil versi terbaru, kalau gagal pakai simpanan */
  var isManifest = /manifest\.webmanifest$/.test(url.pathname);
  if (req.mode === 'navigate' || isManifest) {
    event.respondWith(
      fetch(req).then(function (res) {
        if (res && res.ok) {
          var copy = res.clone();
          var key = isManifest ? './manifest.webmanifest' : './index.html';
          caches.open(CACHE).then(function (cache) { cache.put(key, copy); });
        }
        return res;
      }).catch(function () {
        if (isManifest) {
          return caches.match('./manifest.webmanifest').then(function (hit) {
            return hit || new Response('{}', { status: 200, headers: { 'Content-Type': 'application/manifest+json' } });
          });
        }
        return caches.match('./index.html').then(function (hit) {
          return hit || caches.match('./');
        });
      })
    );
    return;
  }

  /* berkas lain: pakai simpanan dulu, lalu perbarui diam-diam */
  event.respondWith(
    caches.match(req).then(function (hit) {
      if (hit) return hit;
      return fetch(req).then(function (res) {
        if (res && res.status === 200 && res.type === 'basic') {
          var copy = res.clone();
          caches.open(CACHE).then(function (cache) { cache.put(req, copy); });
        }
        return res;
      });
    })
  );
});
