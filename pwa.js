'use strict';

/* =============================================================
   DermaScan — PWA

   1. Mendaftarkan service worker agar aplikasi bisa dibuka
      tanpa internet setelah sekali dibuka.
   2. Menampilkan tombol "Pasang aplikasi" saat peramban
      menawarkannya (Chrome/Edge di Android dan komputer).
   3. Menampilkan penanda kecil saat perangkat sedang offline.
   ============================================================= */

(function () {
  var deferredPrompt = null;

  function el(id) { return document.getElementById(id); }

  /* ---------- tombol pasang ---------- */

  function showInstall(show) {
    var b = el('installBtn');
    if (b) b.hidden = !show;
  }

  function buildInstallButton() {
    var actions = document.querySelector('.actions');
    if (!actions || el('installBtn')) return;

    var btn = document.createElement('button');
    btn.id = 'installBtn';
    btn.type = 'button';
    btn.className = 'btn btn-ghost';
    btn.hidden = true;
    btn.textContent = '⬇️ Pasang aplikasi';
    btn.title = 'Pasang DermaScan di layar utama agar bisa dibuka seperti aplikasi.';
    btn.addEventListener('click', function () {
      if (!deferredPrompt) return;
      var p = deferredPrompt;
      deferredPrompt = null;
      showInstall(false);
      if (p.prompt) p.prompt();
      if (p.userChoice && p.userChoice.then) {
        p.userChoice.then(function () { /* pilihan pengguna, tidak perlu dicatat */ });
      }
    });
    actions.appendChild(btn);
  }

  window.addEventListener('beforeinstallprompt', function (e) {
    e.preventDefault();
    deferredPrompt = e;
    showInstall(true);
  });

  window.addEventListener('appinstalled', function () {
    deferredPrompt = null;
    showInstall(false);
  });

  /* ---------- penanda offline ---------- */

  function buildStatus() {
    var actions = document.querySelector('.actions');
    if (!actions || el('swStatus')) return;
    var s = document.createElement('span');
    s.id = 'swStatus';
    s.className = 'tiny';
    s.setAttribute('aria-live', 'polite');
    s.style.marginLeft = '6px';
    actions.appendChild(s);
  }

  function renderStatus() {
    var s = el('swStatus');
    if (!s) return;
    if (navigator.onLine === false) {
      s.textContent = 'Mode offline — aplikasi tetap bisa dipakai, hasil hanya tersimpan di perangkat ini.';
      return;
    }
    s.textContent = '';
  }

  window.addEventListener('online', renderStatus);
  window.addEventListener('offline', renderStatus);

  /* ---------- pendaftaran service worker ---------- */

  function register() {
    if (!('serviceWorker' in navigator)) return;
    navigator.serviceWorker.register('service-worker.js', { scope: './' }).catch(function () {
      /* misalnya saat dibuka dari file:// — tidak fatal */
    });
  }

  function start() {
    buildInstallButton();
    buildStatus();
    renderStatus();
    register();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start);
  } else {
    start();
  }
})();
