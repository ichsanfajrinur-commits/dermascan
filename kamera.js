'use strict';

/* =============================================================
   DermaScan — panduan kualitas foto saat kamera hidup
   Membaca frame kamera yang sedang tampil, lalu memberi satu
   baris petunjuk: terlalu gelap, terlalu terang, kurang tajam,
   atau area kulit belum mengisi frame.
   Berdiri sendiri: hanya membaca #camPanel, #camVideo, #camHint.
   ============================================================= */

(function () {
  var W = 96, H = 72;
  var timer = null, canvas = null, ctx = null;

  function el(id) { return document.getElementById(id); }

  function stop() {
    if (timer) { clearInterval(timer); timer = null; }
    var hint = el('camHint');
    if (hint) hint.hidden = true;
  }

  /* kecerahan, ketajaman (beda piksel tetangga), porsi warna kulit */
  function measure(data) {
    var n = W * H;
    var gray = new Uint8Array(n);
    var sum = 0;
    var i, o, x, y;

    for (i = 0; i < n; i++) {
      o = i << 2;
      var l = (0.299 * data[o] + 0.587 * data[o + 1] + 0.114 * data[o + 2]) | 0;
      gray[i] = l;
      sum += l;
    }

    var edge = 0, count = 0;
    for (y = 0; y < H - 1; y++) {
      for (x = 0; x < W - 1; x++) {
        i = y * W + x;
        edge += Math.abs(gray[i] - gray[i + 1]) + Math.abs(gray[i] - gray[i + W]);
        count += 2;
      }
    }

    var skin = 0, total = 0;
    var x0 = (W * 0.15) | 0, x1 = (W * 0.85) | 0;
    var y0 = (H * 0.15) | 0, y1 = (H * 0.85) | 0;
    for (y = y0; y < y1; y++) {
      for (x = x0; x < x1; x++) {
        o = ((y * W + x) << 2);
        var r = data[o], g = data[o + 1], b = data[o + 2];
        var hi = Math.max(r, g, b), lo = Math.min(r, g, b);
        if (r > 60 && r >= g && g >= b - 6 && hi - lo > 10 && r - b > 10) skin++;
        total++;
      }
    }

    return {
      bright: sum / n,
      sharp: count ? edge / count : 0,
      fill: total ? skin / total : 0,
    };
  }

  function show(q) {
    var hint = el('camHint');
    if (!hint) return;

    var tone = 'ok';
    var text = 'Cahaya cukup — tahan HP diam, lalu jepret';

    if (q.bright < 42) {
      tone = 'bad';
      text = 'Terlalu gelap — cari cahaya yang lebih terang';
    } else if (q.bright > 232) {
      tone = 'bad';
      text = 'Terlalu terang — hindari lampu/blitz langsung';
    } else if (q.fill < 0.2) {
      tone = 'warn';
      text = 'Dekatkan kamera — isi frame dengan area kulit';
    } else if (q.sharp < 0.4) {
      /* ambang sengaja rendah: foto tajam tanpa banyak detail (kulit halus)
         juga bisa bernilai kecil, jadi hanya frame yang benar-benar datar
         yang diperingatkan agar tidak salah menuduh foto buram */
      tone = 'warn';
      text = 'Gambar kurang tajam — tahan HP diam sampai fokus';
    } else if (q.fill < 0.4) {
      tone = 'ok';
      text = 'Cukup baik — isi frame sedikit lebih penuh untuk hasil terbaik';
    }

    hint.className = 'cam-hint ' + tone;
    hint.textContent = text;
    hint.hidden = false;
  }

  function tick() {
    var panel = el('camPanel');
    var video = el('camVideo');
    var hint = el('camHint');

    /* tidak ada kamera yang menyala: sembunyikan petunjuk */
    if (!panel || panel.hidden || !video || !video.videoWidth || !video.srcObject) {
      if (hint) hint.hidden = true;
      return;
    }

    if (!canvas) {
      canvas = document.createElement('canvas');
      canvas.width = W;
      canvas.height = H;
      ctx = canvas.getContext('2d', { willReadFrequently: true });
    }

    try {
      ctx.drawImage(video, 0, 0, W, H);
      show(measure(ctx.getImageData(0, 0, W, H).data));
    } catch (err) {
      /* frame belum siap: lewati putaran ini */
    }
  }

  function start() {
    if (timer) return;
    timer = setInterval(tick, 500);
    tick();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start);
  } else {
    start();
  }

  /* berhenti memantau saat halaman ditinggalkan */
  window.addEventListener('pagehide', stop);
})();
