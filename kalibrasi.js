'use strict';

/* =============================================================
   DermaScan — kalibrasi cahaya

   Warna lampu (kuning, biru, atau hijau dari jendela) membuat
   angka kemerahan pada kulit bergeser. Modul ini mengambil acuan
   dari kertas putih di bawah cahaya yang sama, lalu menetralkan
   warna citra sebelum diukur.

   Acuan disimpan di perangkat (localStorage) dan dipakai otomatis
   pada analisis berikutnya.
   ============================================================= */

(function () {
  var KEY = 'dermascan.wb.v1';
  var MIN_LUM = 70;
  var MAX_LUM = 250;

  var stream = null;
  var facing = 'environment';

  function el(id) { return document.getElementById(id); }

  /* ---------- acuan tersimpan ---------- */

  function readCal() {
    try {
      var raw = localStorage.getItem(KEY);
      if (!raw) return null;
      var o = JSON.parse(raw);
      if (!o || !(o.r > 0) || !(o.g > 0) || !(o.b > 0)) return null;
      return o;
    } catch (e) { return null; }
  }

  function writeCal(o) {
    try { localStorage.setItem(KEY, JSON.stringify(o)); return true; } catch (e) { return false; }
  }

  function clearCal() {
    try { localStorage.removeItem(KEY); } catch (e) { /* abaikan */ }
  }

  function gainsOf(cal) {
    var mean = (cal.r + cal.g + cal.b) / 3;
    var clamp = function (v) { return Math.min(1.6, Math.max(0.62, v)); };
    return { r: clamp(mean / cal.r), g: clamp(mean / cal.g), b: clamp(mean / cal.b) };
  }

  function gainsText(cal) {
    var g = gainsOf(cal);
    return 'R×' + g.r.toFixed(2) + ' · G×' + g.g.toFixed(2) + ' · B×' + g.b.toFixed(2);
  }

  function fmtDate(ts) {
    var d = new Date(ts);
    try {
      return d.toLocaleDateString('id-ID', { day: '2-digit', month: 'short' }) + ' ' +
        String(d.getHours()).padStart(2, '0') + '.' + String(d.getMinutes()).padStart(2, '0');
    } catch (e) { return 'sebelumnya'; }
  }

  /* ---------- terapkan ke citra ---------- */

  function applyWB(img, cal) {
    var g = gainsOf(cal);
    var d = img.data;
    for (var i = 0; i < d.length; i += 4) {
      var r = d[i] * g.r, gg = d[i + 1] * g.g, b = d[i + 2] * g.b;
      d[i] = r > 255 ? 255 : r;
      d[i + 1] = gg > 255 ? 255 : gg;
      d[i + 2] = b > 255 ? 255 : b;
    }
    return img;
  }

  if (typeof window.analyze === 'function' && !window.__dermascanWB) {
    var origAnalyze = window.analyze;
    window.analyze = function (img) {
      var cal = readCal();
      if (cal && img && img.data && img.width) applyWB(img, cal);
      return origAnalyze.apply(this, arguments);
    };
    window.__dermascanWB = true;
  }

  /* ---------- kamera untuk acuan ---------- */

  function setMsg(text, kind) {
    var m = el('kalMsg');
    if (!m) return;
    m.textContent = text || '';
    m.className = 'kal-msg' + (kind ? ' ' + kind : '');
  }

  function stopCam() {
    if (stream) {
      stream.getTracks().forEach(function (t) { t.stop(); });
      stream = null;
    }
    var v = el('kalVideo');
    if (v) {
      try { v.pause(); } catch (e) { /* abaikan */ }
      v.removeAttribute('src');
      try { v.load(); } catch (e) { /* abaikan */ }
    }
  }

  function startCam() {
    var v = el('kalVideo');
    if (!v) return;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setMsg('Kamera tidak tersedia di peramban ini. Kalibrasi bisa dilewati.', 'warn');
      return;
    }
    stopCam();
    setMsg('Menyiapkan kamera…');
    navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: facing }, width: { ideal: 1280 }, height: { ideal: 960 } },
      audio: false,
    }).then(function (s) {
      stream = s;
      v.srcObject = s;
      v.play().then(function () {
        setMsg('Isi kotak garis putus-putus dengan kertas putih, lalu tekan "Ambil acuan".');
      }).catch(function () {
        setMsg('Ketuk pratinjau kamera untuk menyalakannya.', 'warn');
      });
    }).catch(function (err) {
      var msg = 'Kamera tidak bisa dibuka. Kalibrasi bisa dilewati.';
      if (err && err.name === 'NotAllowedError') msg = 'Izin kamera ditolak. Kalibrasi bisa dilewati.';
      setMsg(msg, 'warn');
    });
  }

  /* ---------- ambil acuan ---------- */

  function capture() {
    var v = el('kalVideo');
    if (!v || !v.videoWidth) { setMsg('Kamera belum siap. Tunggu sebentar lalu coba lagi.', 'warn'); return; }

    var w = 320;
    var h = Math.max(1, Math.round(w * v.videoHeight / v.videoWidth));
    var c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    var g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(v, 0, 0, w, h);

    var bx = Math.round(w * 0.3), by = Math.round(h * 0.3);
    var bw = Math.round(w * 0.4), bh = Math.round(h * 0.4);
    var data = g.getImageData(bx, by, bw, bh).data;

    var r = 0, gg = 0, b = 0, n = 0;
    for (var i = 0; i < data.length; i += 4) {
      r += data[i]; gg += data[i + 1]; b += data[i + 2]; n++;
    }
    if (!n) { setMsg('Acuan gagal dibaca. Coba lagi.', 'warn'); return; }
    r /= n; gg /= n; b /= n;

    var lum = 0.299 * r + 0.587 * gg + 0.114 * b;
    if (lum < MIN_LUM) { setMsg('Acuan terlalu gelap (terang ' + Math.round(lum) + '). Tambah cahaya lalu coba lagi.', 'warn'); return; }
    if (lum > MAX_LUM) { setMsg('Acuan terlalu terang (terang ' + Math.round(lum) + ') dan bisa jenuh. Kurangi cahaya atau jauhkan lampu.', 'warn'); return; }

    var mx = Math.max(r, gg, b), mn = Math.min(r, gg, b);
    var spread = mx > 0 ? (mx - mn) / mx : 0;

    var cal = { r: r, g: gg, b: b, ts: Date.now() };
    if (!writeCal(cal)) {
      setMsg('Penyimpanan diblokir (mode privat), acuan hanya dipakai sesi ini.', 'warn');
    }

    renderState();
    if (spread > 0.35) {
      setMsg('Acuan tersimpan, tetapi warnanya cukup pekat (' + gainsText(cal) + '). Pastikan yang difoto benar-benar kertas putih, bukan kain berwarna.', 'warn');
    } else {
      setMsg('Acuan tersimpan: terang ' + Math.round(lum) + ', koreksi ' + gainsText(cal) + '. Analisis berikutnya memakai koreksi ini.', 'ok');
    }
  }

  /* ---------- tampilan status ---------- */

  function renderState() {
    var cal = readCal();
    var btn = el('kalBtn');
    var state = el('kalState');
    var reset = el('kalReset');

    if (btn) btn.textContent = cal ? '🎯 Kalibrasi cahaya · aktif' : '🎯 Kalibrasi cahaya';
    if (state) {
      state.textContent = cal ? 'acuan ' + fmtDate(cal.ts) : 'belum dikalibrasi';
      state.className = 'kal-state' + (cal ? ' on' : '');
    }
    if (reset) reset.hidden = !cal;
  }

  /* ---------- panel ---------- */

  function buildPanel() {
    var panel = document.createElement('div');
    panel.id = 'kalPanel';
    panel.className = 'kal-panel';
    panel.hidden = true;
    panel.innerHTML =
      '<div class="kal-head">' +
      '<h3>Kalibrasi cahaya <span id="kalState" class="kal-state"></span></h3>' +
      '<button id="kalClose" class="link-btn" type="button">Tutup</button>' +
      '</div>' +
      '<p class="tiny">Lampu kuning, biru, atau hijau membuat warna kulit terbaca berbeda. Ambil acuan dari kertas putih di bawah cahaya yang sama, lalu foto kulit Anda. Angka kemerahan jadi lebih bisa dibandingkan antar hari.</p>' +
      '<div class="kal-view"><video id="kalVideo" playsinline muted autoplay></video><div class="kal-target"></div></div>' +
      '<div class="kal-actions">' +
      '<button id="kalShoot" class="btn btn-sm" type="button">Ambil acuan</button>' +
      '<button id="kalSwitch" class="btn btn-sm btn-ghost" type="button">Ganti kamera</button>' +
      '<button id="kalReset" class="btn btn-sm btn-ghost" type="button" hidden>Hapus acuan</button>' +
      '</div>' +
      '<p id="kalMsg" class="kal-msg" aria-live="polite"></p>' +
      '<p class="kal-note">Kamera hanya untuk mengambil acuan; gambarnya tidak disimpan atau dikirim ke mana pun.</p>';

    var actions = document.querySelector('.actions');
    if (actions && actions.parentNode) actions.parentNode.insertBefore(panel, actions.nextSibling);
    else document.querySelector('main').appendChild(panel);

    var btn = document.createElement('button');
    btn.id = 'kalBtn';
    btn.type = 'button';
    btn.className = 'btn btn-ghost';
    btn.textContent = '🎯 Kalibrasi cahaya';
    if (actions) actions.appendChild(btn);

    btn.addEventListener('click', function () {
      if (panel.hidden) {
        panel.hidden = false;
        startCam();
      } else {
        panel.hidden = true;
        stopCam();
      }
    });

    el('kalClose').addEventListener('click', function () {
      panel.hidden = true;
      stopCam();
    });

    el('kalShoot').addEventListener('click', capture);

    el('kalSwitch').addEventListener('click', function () {
      facing = facing === 'environment' ? 'user' : 'environment';
      startCam();
    });

    el('kalReset').addEventListener('click', function () {
      clearCal();
      renderState();
      setMsg('Acuan dihapus. Analisis kembali memakai warna asli foto.');
    });

    var video = el('kalVideo');
    if (video) {
      video.addEventListener('click', function () {
        if (!stream) startCam();
        else if (video.paused) video.play().catch(function () {});
      });
    }

    renderState();
  }

  function start() {
    if (el('kalPanel')) return;
    buildPanel();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start);
  } else {
    start();
  }
})();
