'use strict';

/* =============================================================
   DermaScan — kamera ronsen

   Kamera langsung dengan tampilan hitam-putih kontras tinggi
   seperti foto rontgen, supaya tekstur, bercak, dan tepi lesi
   lebih mudah terlihat saat memotret.

   Tampilan ronsen hanya efek gambar. Angka analisis tetap
   dihitung dari foto aslinya, sama seperti mode tampilan pada
   kartu pratinjau.
   ============================================================= */

(function () {
  var LIVE_W = 320;      /* lebar kerja pratinjau ronsen */
  var PERIOD = 110;      /* ms antar frame pratinjau (~9 fps) */

  var stream = null;
  var facing = 'environment';
  var mode = 'ronsen';
  var timer = null;
  var work = null, workCtx = null, live = null, liveCtx = null;

  function el(id) { return document.getElementById(id); }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function pad(n) { return String(n).padStart(2, '0'); }

  /* ---------- satu frame ditampilkan gaya ronsen ---------- */

  function renderFrame(img, kind) {
    var w = img.width, h = img.height, src = img.data, n = w * h;
    var out = new Uint8ClampedArray(n * 4);
    var i, o, v;

    if (kind === 'asli') {
      out.set(src);
      return out;
    }

    var L = new Float32Array(n);
    var hist = new Uint32Array(256);
    for (i = 0; i < n; i++) {
      o = i << 2;
      var l = 0.299 * src[o] + 0.587 * src[o + 1] + 0.114 * src[o + 2];
      L[i] = l;
      hist[l | 0]++;
    }

    /* rentang kontras 2%-98% agar gambar tidak terlihat rata */
    var acc = 0, lo = 0, hi = 255;
    for (v = 0; v < 256; v++) { acc += hist[v]; if (acc >= n * 0.02) { lo = v; break; } }
    acc = 0;
    for (v = 255; v >= 0; v--) { acc += hist[v]; if (acc >= n * 0.02) { hi = v; break; } }
    if (hi - lo < 12) { lo = Math.max(0, lo - 6); hi = Math.min(255, hi + 6); }
    var span = Math.max(1, hi - lo);

    for (i = 0; i < n; i++) {
      var norm = clamp((L[i] - lo) / span, 0, 1);
      var val;
      if (kind === 'ronsen') {
        /* dibalik lalu diposter: bagian terang jadi gelap, 5 tingkat abu */
        val = Math.round(Math.round((1 - norm) * 4) * 63.75);
      } else {
        /* kontras: abu-abu dengan bagian gelap dinaikkan agar tekstur terlihat */
        val = Math.round(255 * Math.pow(norm, 0.72));
      }
      o = i << 2;
      out[o] = val;
      out[o + 1] = val;
      out[o + 2] = val;
      out[o + 3] = 255;
    }
    return out;
  }

  /* ---------- pratinjau langsung ---------- */

  function tick() {
    var v = el('ronVideo');
    if (!v || !v.videoWidth || !v.videoHeight) return;

    var w = LIVE_W;
    var h = Math.max(1, Math.round(w * v.videoHeight / v.videoWidth));

    if (!work) work = document.createElement('canvas');
    if (work.width !== w || work.height !== h) {
      work.width = w;
      work.height = h;
      workCtx = work.getContext('2d', { willReadFrequently: true });
      if (live) { live.width = w; live.height = h; }
    }
    if (!workCtx) return;

    try {
      workCtx.drawImage(v, 0, 0, w, h);
      var img = workCtx.getImageData(0, 0, w, h);
      liveCtx.putImageData(new ImageData(renderFrame(img, mode), w, h), 0, 0);
    } catch (err) {
      /* frame belum siap: lewati putaran ini */
    }
  }

  function startLoop() {
    if (timer) return;
    if (!live) live = el('ronCanvas');
    if (!live) return;
    if (!liveCtx) liveCtx = live.getContext('2d');
    timer = setInterval(tick, PERIOD);
    tick();
  }

  function stopLoop() {
    if (timer) { clearInterval(timer); timer = null; }
  }

  /* ---------- pesan & label ---------- */

  function setMsg(text, kind) {
    var m = el('ronMsg');
    if (!m) return;
    m.textContent = text || '';
    m.className = 'ron-msg' + (kind ? ' ' + kind : '');
    /* tombol coba lagi hanya muncul saat ada masalah */
    var retry = el('ronRetry');
    if (retry) retry.hidden = kind !== 'warn';
  }

  /* tulis status izin kamera dari peramban: diblokir / belum diizinkan */
  function notePermission() {
    if (!navigator.permissions || !navigator.permissions.query) return;
    navigator.permissions.query({ name: 'camera' }).then(function (st) {
      var label = st.state === 'denied' ? 'diblokir'
        : st.state === 'granted' ? 'diizinkan' : 'belum diizinkan';
      var m = el('ronMsg');
      if (m && m.textContent && m.textContent.indexOf('Status izin') < 0) {
        m.textContent = m.textContent + ' Status izin di peramban: ' + label + '.';
      }
    }).catch(function () { /* peramban tidak mendukung pemeriksaan izin */ });
  }

  function camMessage(err, cams) {
    var name = (err && err.name) || '';
    if (name === 'NotAllowedError' || name === 'SecurityError') {
      return 'Izin kamera diblokir untuk situs ini, jadi peramban tidak menanyakan lagi. Di Chrome/Edge: klik ikon kamera atau gembok di kiri alamat situs, pilih Kamera lalu Izinkan. Bila pilihan itu tidak muncul, buka Setelan situs (atau chrome://settings/content/camera), cari larangan untuk situs ini lalu hapus, kemudian muat ulang halaman dengan Ctrl+R. Di Windows, pastikan juga Setelan, Privasi & keamanan, Kamera menyala dan "Izinkan aplikasi desktop mengakses kamera" aktif, serta kamera tidak dimatikan lewat tombol Fn. Sementara itu, tombol "Kamera bawaan HP" dan unggah foto tetap bisa dipakai.';
    }
    if (typeof window.camErrorMessage === 'function') return window.camErrorMessage(err, cams);
    return 'Kamera tidak bisa dibuka. Periksa izin kamera, atau pakai "Kamera bawaan HP".';
  }

  function setTag() {
    var tag = el('ronTag');
    if (tag) tag.textContent = mode === 'kontras' ? 'tampilan kontras'
      : mode === 'asli' ? 'foto asli' : 'tampilan ronsen';
  }

  function setTabs() {
    Array.prototype.forEach.call(document.querySelectorAll('.ron-tab'), function (b) {
      b.classList.toggle('active', b.dataset.mode === mode);
    });
  }

  /* ---------- kamera ---------- */

  function stopCam() {
    stopLoop();
    if (stream) {
      stream.getTracks().forEach(function (t) { t.stop(); });
      stream = null;
    }
    var v = el('ronVideo');
    if (v) {
      try { v.pause(); } catch (e) { /* abaikan */ }
      v.srcObject = null;
    }
  }

  function startCam() {
    var v = el('ronVideo');
    if (!v) return;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setMsg('Kamera tidak tersedia di peramban ini. Pakai tombol "Ambil foto dengan kamera" atau unggah foto.', 'warn');
      return;
    }

    stopCam();

    /* kamera utama bisa sedang menyala di panel atas: lepaskan dulu,
       supaya kamera tidak dilaporkan "sedang dipakai program lain" */
    if (typeof window.closeCamera === 'function') {
      try { window.closeCamera(); } catch (e) { /* abaikan */ }
    }

    setMsg('Menyiapkan kamera…');

    /* buka kamera dengan cara yang sama seperti tombol kamera utama:
       sesuai arah kamera, lalu per kamera yang terdeteksi, terakhir
       permintaan paling sederhana (openStream di inti.js) */
    var open = typeof window.openStream === 'function' ? window.openStream : function (dir) {
      return navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: dir } } })
        .then(function (s) { return { stream: s, err: null, cams: [] }; })
        .catch(function (err) { return { stream: null, err: err, cams: [] }; });
    };

    open(facing).then(function (got) {
      if (!got || !got.stream) {
        var err = got && got.err;
        var nm = (err && err.name) || '';
        setMsg(camMessage(err, got && got.cams) + (nm ? ' (galat: ' + nm + ')' : ''), 'warn');
        if (nm === 'NotAllowedError' || nm === 'SecurityError') notePermission();
        return;
      }

      stream = got.stream;
      var track = stream.getVideoTracks()[0];
      if (track) {
        var s = track.getSettings ? track.getSettings() : {};
        if (s.facingMode === 'user' || s.facingMode === 'environment') facing = s.facingMode;
        track.addEventListener('ended', function () {
          setMsg('Kamera berhenti — ketuk tombol "Kamera ronsen" untuk menyalakan lagi.', 'warn');
          stopCam();
        });
      }

      v.srcObject = stream;
      v.play().catch(function () { /* iOS kadang menunggu ketukan */ });
      var view = el('ronView');
      if (view) view.classList.toggle('mirror', facing === 'user');
      startLoop();
      setMsg('Arahkan ke area kulit. Ketuk mode untuk melihat tampilan lain, lalu jepret.');
    });
  }

  /* ---------- jepret lalu periksa ---------- */

  function capture() {
    var v = el('ronVideo');
    if (!v || !v.videoWidth) { setMsg('Kamera belum siap. Tunggu sebentar lalu coba lagi.', 'warn'); return; }

    if (typeof window.processSource !== 'function') {
      setMsg('Bagian analisis tidak ditemukan di halaman ini. Muat ulang halaman, lalu coba lagi.', 'warn');
      return;
    }

    var frame = document.createElement('canvas');
    frame.width = v.videoWidth;
    frame.height = v.videoHeight;
    var g = frame.getContext('2d');
    /* sama seperti pratinjau: kamera depan dibalik seperti cermin */
    if (facing === 'user') { g.translate(frame.width, 0); g.scale(-1, 1); }
    g.drawImage(v, 0, 0, frame.width, frame.height);

    var d = new Date();
    var name = 'ronsen-' + pad(d.getHours()) + pad(d.getMinutes()) + pad(d.getSeconds()) + '.png';

    hidePanel();

    /* angka analisis dihitung dari foto asli, bukan dari tampilan ronsen */
    window.processSource(frame, name);

    /* tampilkan hasilnya langsung dalam gaya ronsen */
    var tab = document.querySelector('.vtab[data-view="ronsen"]');
    if (tab && !tab.classList.contains('active')) tab.click();

    var stage = el('stage');
    if (stage && stage.scrollIntoView) {
      try { stage.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch (e) { /* abaikan */ }
    }
  }

  /* ---------- panel ---------- */

  function hidePanel() {
    var panel = el('ronPanel');
    if (panel) panel.hidden = true;
    stopCam();
  }

  function showPanel() {
    var panel = el('ronPanel');
    if (!panel) return;
    panel.hidden = false;
    startCam();
  }

  function buildPanel() {
    var panel = document.createElement('div');
    panel.id = 'ronPanel';
    panel.className = 'ron-panel';
    panel.hidden = true;
    panel.innerHTML =
      '<div class="ron-head">' +
      '<h3>Kamera ronsen <span class="ron-badge">efek tampilan</span></h3>' +
      '<button id="ronClose" class="link-btn" type="button">Tutup</button>' +
      '</div>' +
      '<p class="tiny">Tampilan rontgen membuat tekstur, bercak, dan tepi lesi lebih terlihat saat memotret. Ini efek hitam-putih kontras tinggi, bukan sinar-X sungguhan dan tidak menembus kulit — angka analisis tetap dihitung dari foto asli.</p>' +
      '<div class="ron-tabs" role="group" aria-label="Mode kamera ronsen">' +
      '<button class="ron-tab active" type="button" data-mode="ronsen">Ronsen</button>' +
      '<button class="ron-tab" type="button" data-mode="kontras">Kontras</button>' +
      '<button class="ron-tab" type="button" data-mode="asli">Foto asli</button>' +
      '</div>' +
      '<div class="ron-view" id="ronView">' +
      '<video id="ronVideo" playsinline muted autoplay></video>' +
      '<canvas id="ronCanvas" width="320" height="240"></canvas>' +
      '<span class="ron-tag" id="ronTag">tampilan ronsen</span>' +
      '</div>' +
      '<div class="ron-actions">' +
      '<button id="ronShoot" class="btn btn-sm" type="button">📸 Jepret &amp; periksa</button>' +
      '<button id="ronSwitch" class="btn btn-sm btn-ghost" type="button">Ganti kamera</button>' +
      '</div>' +
      '<p id="ronMsg" class="ron-msg" aria-live="polite"></p>' +
      '<p><button id="ronRetry" class="link-btn" type="button" hidden>Coba lagi</button></p>' +
      '<p class="ron-note">Gambar kamera tidak disimpan atau dikirim ke mana pun, kecuali Anda sendiri yang menyimpannya ke catatan kemajuan.</p>';

    var actions = document.querySelector('.actions');
    if (actions && actions.parentNode) actions.parentNode.insertBefore(panel, actions.nextSibling);
    else document.querySelector('main').appendChild(panel);

    var btn = document.createElement('button');
    btn.id = 'ronBtn';
    btn.type = 'button';
    btn.className = 'btn btn-ghost';
    btn.textContent = '🩻 Kamera ronsen';
    if (actions) actions.appendChild(btn);

    btn.addEventListener('click', function () {
      var p = el('ronPanel');
      if (p && p.hidden) showPanel(); else hidePanel();
    });

    el('ronClose').addEventListener('click', hidePanel);
    el('ronShoot').addEventListener('click', capture);
    if (el('ronRetry')) el('ronRetry').addEventListener('click', startCam);

    /* kalau tombol kamera utama dipakai, lepaskan kamera ronsen lebih dulu
       agar keduanya tidak berebut kamera yang sama */
    var mainCam = el('openCam');
    if (mainCam) mainCam.addEventListener('click', stopCam);

    el('ronSwitch').addEventListener('click', function () {
      facing = facing === 'environment' ? 'user' : 'environment';
      startCam();
    });

    Array.prototype.forEach.call(panel.querySelectorAll('.ron-tab'), function (b) {
      b.addEventListener('click', function () {
        mode = b.dataset.mode || 'ronsen';
        setTabs();
        setTag();
        tick();
      });
    });

    var video = el('ronVideo');
    if (video) {
      video.addEventListener('click', function () {
        if (!stream) startCam();
        else if (video.paused) video.play().catch(function () {});
      });
    }

    var view = el('ronView');
    if (view) view.addEventListener('click', function () {
      if (!stream) startCam();
    });

    setTag();
    setTabs();
  }

  /* kamera dimatikan saat panel disembunyikan atau tab ditinggalkan */
  document.addEventListener('visibilitychange', function () {
    var p = el('ronPanel');
    if (!p || p.hidden) { stopCam(); return; }
    if (document.visibilityState !== 'visible') { stopCam(); return; }
    var alive = stream && stream.getTracks().some(function (t) { return t.readyState === 'live'; });
    if (!alive) startCam();
  });

  window.addEventListener('pagehide', stopCam);

  function start() {
    if (el('ronPanel')) return;
    buildPanel();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start);
  } else {
    start();
  }
})();
