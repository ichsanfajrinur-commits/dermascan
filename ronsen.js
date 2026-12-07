'use strict';

/* =============================================================
   DermaScan — kamera ronsen

   Kamera langsung dengan tampilan hitam-putih kontras tinggi
   seperti foto rontgen, supaya tekstur, bercak, dan tepi lesi
   lebih mudah terlihat saat memotret. Di atas tampilan itu
   digambar garis batas kulit/tubuh terhadap latar, memakai
   model AI yang berjalan di perangkat (tanpa server).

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

  /* ---------- garis batas kulit / tubuh ---------- */

  var BOUNDARY_ON = true;
  var ai = null;
  var aiState = 'idle';          /* idle | loading | ready | failed */
  var aiStamp = 0;
  var segBusy = false;
  var mask = null, maskW = 0, maskH = 0;
  var B_THICK = 1;                 /* ketebalan garis, dalam piksel pratinjau */
  var B_DASH = false;              /* garis putus-putus */
  var B_RGB = [255, 214, 10];      /* warna garis */
  var ZOOM = 1;                    /* pendekatan kamera (1x - 4x) */
  var AI_CDN = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14';
  var AI_MODEL = 'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/latest/selfie_segmenter.tflite';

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
      /* pendekatan: ambil bagian tengah frame sesuai zoom */
      var vw = v.videoWidth, vh = v.videoHeight;
      var zw = Math.max(16, Math.round(vw / ZOOM));
      var zh = Math.max(12, Math.round(vh / ZOOM));
      var zx = Math.round((vw - zw) / 2), zy = Math.round((vh - zh) / 2);
      workCtx.drawImage(v, zx, zy, zw, zh, 0, 0, w, h);
      var img = workCtx.getImageData(0, 0, w, h);
      var px = renderFrame(img, mode);

      /* garis batas kulit/tubuh di atas tampilan.
         Peta dari AI dibuat dari seluruh frame kamera, sedangkan layar
         hanya menampilkan bagian tengah yang diperbesar — jadi peta itu
         ikut dipotong dengan kadar pendekatan yang sama (frac). */
      if (BOUNDARY_ON) {
        segment();
        var pm = personMask();
        if (pm) drawBoundary(px, w, h, pm, 1 / ZOOM);
        else drawBoundary(px, w, h, skinMask(img), 1);
      }

      liveCtx.putImageData(new ImageData(px, w, h), 0, 0);
    } catch (err) {
      /* frame belum siap: lewati putaran ini */
    }
  }

  /* ---------- deteksi batas: AI di perangkat, cadangan warna kulit ---------- */

  function setAiNote(text) {
    var s = el('ronAi');
    if (s) s.textContent = text ? '· ' + text : '';
  }

  /* model pemisah orang/latar (MediaPipe selfie segmenter) dimuat sekali saja */
  function initAI() {
    if (aiState === 'loading' || aiState === 'ready') return;
    if (ai) { aiState = 'ready'; setAiNote('AI aktif'); return; }

    aiState = 'loading';
    setAiNote('menyiapkan AI…');

    import(AI_CDN + '/vision_bundle.mjs').then(function (mod) {
      return mod.FilesetResolver.forVisionTasks(AI_CDN + '/wasm').then(function (fileset) {
        var base = { modelAssetPath: AI_MODEL };
        return mod.ImageSegmenter.createFromOptions(fileset, {
          baseOptions: { modelAssetPath: AI_MODEL, delegate: 'GPU' },
          runningMode: 'VIDEO',
          outputConfidenceMasks: true
        }).catch(function () {
          /* sebagian perangkat menolak GPU: pakai CPU */
          return mod.ImageSegmenter.createFromOptions(fileset, {
            baseOptions: base,
            runningMode: 'VIDEO',
            outputConfidenceMasks: true
          });
        });
      });
    }).then(function (seg) {
      ai = seg;
      aiState = 'ready';
      setAiNote('AI aktif');
    }).catch(function () {
      aiState = 'failed';
      setAiNote(navigator.onLine === false
        ? 'offline — memakai deteksi warna kulit'
        : 'AI tidak bisa dimuat — memakai deteksi warna kulit');
    });
  }

  /* jalankan AI pada frame kamera, hasilnya disimpan sebagai peta 0/1 */
  function segment() {
    if (!ai || aiState !== 'ready' || segBusy) return;
    var v = el('ronVideo');
    if (!v || !v.videoWidth) return;

    var now = (window.performance && performance.now) ? performance.now() : Date.now();
    if (now - aiStamp < 250) return;   /* ~4 kali per detik cukup untuk garis batas */
    aiStamp = now;
    segBusy = true;

    try {
      var res = ai.segmentForVideo(v, now);
      var m = res && res.confidenceMasks && res.confidenceMasks[0];
      if (m) {
        var f = m.getAsFloat32Array();
        var w = m.width, h = m.height, n = w * h;
        var out = new Uint8Array(n);
        for (var i = 0; i < n; i++) out[i] = f[i] > 0.5 ? 1 : 0;
        mask = out;
        maskW = w;
        maskH = h;
      }
    } catch (err) {
      /* frame belum siap: coba lagi di putaran berikutnya */
    }

    segBusy = false;
  }

  /* peta dari AI, hanya dipakai bila memang ada orang/tubuh di frame */
  function personMask() {
    if (!mask || !maskW || !maskH) return null;
    var langkah = 37, isi = 0, n = 0;
    for (var i = 0; i < mask.length; i += langkah) { n++; if (mask[i]) isi++; }
    if (!n || isi / n < 0.02) return null;   /* tidak ada tubuh terdeteksi */
    return { m: mask, w: maskW, h: maskH };
  }

  /* cadangan tanpa AI: kenali warna kulit (YCbCr) dari frame kamera */
  function skinMask(img) {
    var w = img.width, h = img.height, src = img.data, n = w * h;
    var m = new Uint8Array(n);
    for (var i = 0; i < n; i++) {
      var o = i << 2, r = src[o], g = src[o + 1], b = src[o + 2];
      var y = 0.299 * r + 0.587 * g + 0.114 * b;
      var cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
      var cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
      var terang = Math.max(r, g, b) - Math.min(r, g, b);
      m[i] = (y > 40 && r > 55 && r > b && g > 25 && terang > 8 &&
        cb >= 77 && cb <= 137 && cr >= 133 && cr <= 180) ? 1 : 0;
    }
    return { m: m, w: w, h: h };
  }

  /* warna garis dari kotak warna (#rrggbb) */
  function setColor(hex) {
    var m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '').trim());
    if (!m) return;
    var n = parseInt(m[1], 16);
    B_RGB = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }

  /* gambar garis batas antara kulit/tubuh dan latar.
     frac = bagian peta yang terlihat (1 = seluruh frame, 0,25 = 4x) */
  function drawBoundary(out, w, h, src, frac) {
    var mw = src.w, mh = src.h, m = src.m;
    if (!mw || !mh || !m) return;

    /* potong peta sesuai pendekatan, tepat seperti potongan gambar kamera */
    frac = (frac > 0 && frac <= 1) ? frac : 1;
    var cx0 = Math.round((1 - frac) / 2 * mw);
    var cx1 = Math.round((1 + frac) / 2 * mw);
    var cy0 = Math.round((1 - frac) / 2 * mh);
    var cy1 = Math.round((1 + frac) / 2 * mh);
    if (cx1 - cx0 < 2) { cx0 = 0; cx1 = mw; }
    if (cy1 - cy0 < 2) { cy0 = 0; cy1 = mh; }

    var cw = cx1 - cx0, ch = cy1 - cy0;
    var sx = w / cw, sy = h / ch;
    var tebal = Math.max(1, Math.min(6, B_THICK || 1));
    var r = B_RGB[0], g2 = B_RGB[1], b2 = B_RGB[2];

    for (var my = cy0; my < cy1; my++) {
      for (var mx = cx0; mx < cx1; mx++) {
        var i = my * mw + mx, v = m[i];
        /* tepi hanya dibandingkan di dalam bagian yang terlihat, supaya
           ujung potongan tidak muncul sebagai garis palsu */
        var tepi = (mx > cx0 && m[i - 1] !== v) ||
          (mx < cx1 - 1 && m[i + 1] !== v) ||
          (my > cy0 && m[i - mw] !== v) ||
          (my < cy1 - 1 && m[i + mw] !== v);
        if (!tepi) continue;

        /* garis putus-putus: 5 bagian terlihat, 3 bagian kosong */
        if (B_DASH && ((mx + my) % 8) >= 5) continue;

        var px = ((mx - cx0) * sx) | 0, py = ((my - cy0) * sy) | 0;
        for (var yy = py; yy < py + tebal && yy < h; yy++) {
          for (var xx = px; xx < px + tebal && xx < w; xx++) {
            var o = (yy * w + xx) << 2;
            out[o] = r;
            out[o + 1] = g2;
            out[o + 2] = b2;
            out[o + 3] = 255;
          }
        }
      }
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
      if (BOUNDARY_ON) initAI();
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

    /* foto diambil dari bagian yang sedang diperdekatkan */
    var vw = v.videoWidth, vh = v.videoHeight;
    var zw = Math.max(16, Math.round(vw / ZOOM));
    var zh = Math.max(12, Math.round(vh / ZOOM));
    var zx = Math.round((vw - zw) / 2), zy = Math.round((vh - zh) / 2);

    var frame = document.createElement('canvas');
    frame.width = zw;
    frame.height = zh;
    var g = frame.getContext('2d');
    /* sama seperti pratinjau: kamera depan dibalik seperti cermin */
    if (facing === 'user') { g.translate(frame.width, 0); g.scale(-1, 1); }
    g.drawImage(v, zx, zy, zw, zh, 0, 0, zw, zh);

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
      '<p class="tiny">Tampilan rontgen membuat tekstur, bercak, dan tepi lesi lebih terlihat saat memotret. Ini <strong>hanya efek gambar</strong> (hitam-putih kontras tinggi), bukan sinar-X sungguhan, tidak menembus kulit, dan belum memeriksa apa pun. <strong>Pemeriksaan sebenarnya baru berjalan saat Anda menekan “Jepret &amp; periksa”</strong> — yang diperiksa adalah foto asli berwarnanya, bukan tampilan ronsen ini.</p>' +
      '<div class="ron-tabs" role="group" aria-label="Mode kamera ronsen">' +
      '<button class="ron-tab active" type="button" data-mode="ronsen">Ronsen</button>' +
      '<button class="ron-tab" type="button" data-mode="kontras">Kontras</button>' +
      '<button class="ron-tab" type="button" data-mode="asli">Foto asli</button>' +
      '</div>' +
      '<label class="toggle"><input type="checkbox" id="ronBoundary" checked /> Garis batas kulit &amp; latar <span id="ronAi" class="tiny"></span></label>' +
      '<div class="ron-ctl">' +
      '<label>Gaya <select id="ronDash"><option value="penuh" selected>garis penuh</option><option value="putus">putus-putus</option></select></label>' +
      '<label>Tebal <select id="ronThick"><option value="1" selected>tipis</option><option value="2">sedang</option><option value="3">tebal</option><option value="4">sangat tebal</option></select></label>' +
      '<label>Warna <input type="color" id="ronColor" value="#ffd60a" /></label>' +
      '<label>Dekat <select id="ronZoom"><option value="1" selected>1×</option><option value="1.5">1,5×</option><option value="2">2×</option><option value="3">3×</option><option value="4">4×</option></select></label>' +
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
      '<p class="ron-note">Gambar kamera tidak disimpan atau dikirim ke mana pun, kecuali Anda sendiri yang menyimpannya ke catatan kemajuan. Garis batas memakai model AI yang berjalan di perangkat; saat pertama dipakai, model diunduh sekali dari internet.</p>';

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

    /* pengaturan garis batas: gaya, ketebalan, warna */
    var dash = el('ronDash');
    if (dash) dash.addEventListener('change', function () { B_DASH = dash.value === 'putus'; tick(); });

    var thick = el('ronThick');
    if (thick) {
      B_THICK = parseInt(thick.value, 10) || 1;
      thick.addEventListener('change', function () {
        B_THICK = parseInt(thick.value, 10) || 1;
        tick();
      });
    }

    var zoomSel = el('ronZoom');
    if (zoomSel) {
      zoomSel.addEventListener('change', function () {
        ZOOM = parseFloat(zoomSel.value) || 1;
        tick();
      });
    }

    var col = el('ronColor');
    if (col) {
      setColor(col.value);
      col.addEventListener('input', function () { setColor(col.value); tick(); });
      col.addEventListener('change', function () { setColor(col.value); tick(); });
    }

    /* garis batas kulit/latar: bisa dimatikan, AI disiapkan saat panel dipakai */
    var boundary = el('ronBoundary');
    if (boundary) {
      BOUNDARY_ON = boundary.checked !== false;
      boundary.addEventListener('change', function () {
        BOUNDARY_ON = !!boundary.checked;
        if (BOUNDARY_ON) { initAI(); tick(); }
      });
    }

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
