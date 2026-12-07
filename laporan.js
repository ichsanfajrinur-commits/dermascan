'use strict';

/* =============================================================
   DermaScan — ekspor laporan untuk dokter
   Menyusun satu gambar laporan (PNG) dari hasil analisis yang
   sedang tampil: foto, indikasi, kecocokan, ciri terukur, cek
   ABCDE, saran tindakan, catatan kualitas, dan kolom catatan
   dokter. Tanpa server: gambar dibuat di peramban lalu diunduh
   atau dicetak (simpan sebagai PDF).
   ============================================================= */

(function () {
  var BTN_ID = 'exportReport';
  var PRINT_ID = 'printReport';
  var COLOR = {
    teal: '#0d8a83', ink: '#10242c', muted: '#5b7280', line: '#e2eaef',
    green: '#16794a', greenSoft: '#e6f5ec',
    amber: '#b8720a', amberSoft: '#fdf1dd',
    red: '#b3261e', redSoft: '#fdeceb',
  };

  function el(id) { return document.getElementById(id); }

  /* ---------- tombol di panel hasil ---------- */

  function injectButton() {
    var box = el('result');
    if (!box || box.hidden) return;
    if (el(BTN_ID)) return;
    var row = box.querySelector('.save-row');
    if (!row) return;

    var btn = document.createElement('button');
    btn.id = BTN_ID;
    btn.type = 'button';
    btn.className = 'btn btn-save btn-report';
    btn.textContent = '📄 Unduh laporan untuk dokter';
    btn.addEventListener('click', exportReport);
    row.appendChild(btn);

    /* tombol kedua: cetak / simpan sebagai PDF */
    var print = document.createElement('button');
    print.id = PRINT_ID;
    print.type = 'button';
    print.className = 'btn btn-save btn-report';
    print.textContent = '🖨️ Cetak / simpan PDF';
    print.title = 'Membuka dialog cetak; pilih "Simpan sebagai PDF" untuk berkas PDF.';
    print.addEventListener('click', printReport);
    row.appendChild(print);
  }

  function watch() {
    var box = el('result');
    if (!box) return;
    if (window.MutationObserver) {
      new MutationObserver(injectButton).observe(box, {
        childList: true, attributes: true, attributeFilter: ['hidden'],
      });
    }
    injectButton();
  }

  /* ---------- pembuat laporan ---------- */

  function todayLabel(d) {
    var bulan = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
      'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
    return d.getDate() + ' ' + bulan[d.getMonth()] + ' ' + d.getFullYear() +
      ', ' + String(d.getHours()).padStart(2, '0') + '.' + String(d.getMinutes()).padStart(2, '0');
  }

  function stampName(d) {
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' +
      String(d.getDate()).padStart(2, '0');
  }

  function wrap(ctx, text, maxW) {
    var words = String(text == null ? '' : text).split(/\s+/);
    var lines = [], line = '';
    for (var i = 0; i < words.length; i++) {
      var tryLine = line ? line + ' ' + words[i] : words[i];
      if (ctx.measureText(tryLine).width > maxW && line) {
        lines.push(line);
        line = words[i];
      } else {
        line = tryLine;
      }
    }
    if (line) lines.push(line);
    return lines;
  }

  function drawLines(ctx, text, x, y, maxW, lh) {
    var lines = wrap(ctx, text, maxW);
    for (var i = 0; i < lines.length; i++) ctx.fillText(lines[i], x, y + i * lh);
    return y + lines.length * lh;
  }

  function sourcePhoto() {
    var c = document.createElement('canvas');
    var src = null;
    try {
      if (typeof state !== 'undefined' && state && state.imageData) {
        c.width = state.imageData.width;
        c.height = state.imageData.height;
        c.getContext('2d').putImageData(state.imageData, 0, 0);
        return c;
      }
    } catch (e) { /* lanjut ke kanvas pratinjau */ }
    src = el('preview');
    return src && src.width ? src : null;
  }

  function buildCanvas(res) {
    var W = 1000, PAD = 48, INNER = W - PAD * 2;
    var c = document.createElement('canvas');
    c.width = W;
    c.height = 2800;
    var ctx = c.getContext('2d');
    var y = 0;

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, W, c.height);

    /* kepala */
    ctx.fillStyle = COLOR.teal;
    ctx.fillRect(0, 0, W, 104);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 34px system-ui, "Segoe UI", Arial, sans-serif';
    ctx.fillText('DermaScan', PAD, 52);
    ctx.font = '18px system-ui, "Segoe UI", Arial, sans-serif';
    ctx.fillText('Laporan pemeriksaan citra kulit — buatan otomatis', PAD, 80);
    y = 104;

    /* baris waktu */
    ctx.fillStyle = COLOR.ink;
    ctx.font = 'bold 17px system-ui, "Segoe UI", Arial, sans-serif';
    y = drawLines(ctx, 'Dibuat: ' + todayLabel(new Date()), PAD, y + 32, INNER, 24);

    var file = el('filename');
    ctx.fillStyle = COLOR.muted;
    ctx.font = '15px system-ui, "Segoe UI", Arial, sans-serif';
    if (file && file.textContent) {
      y = drawLines(ctx, 'Sumber gambar: ' + file.textContent, PAD, y + 8, INNER, 20);
    }
    y += 22;

    /* foto + ringkasan */
    var photo = sourcePhoto();
    var photoW = 380, photoH = 0, photoX = PAD, photoY = y;
    if (photo) {
      var ratio = photo.height / photo.width;
      photoH = Math.min(Math.round(photoW * ratio), 420);
      ctx.drawImage(photo, photoX, photoY, photoW, Math.round(photoW * ratio));
      ctx.strokeStyle = COLOR.line;
      ctx.lineWidth = 2;
      ctx.strokeRect(photoX, photoY, photoW, Math.round(photoW * ratio));
      ctx.fillStyle = COLOR.muted;
      ctx.font = '14px system-ui, "Segoe UI", Arial, sans-serif';
      ctx.fillText('Foto yang dianalisis', photoX, photoY + Math.round(photoW * ratio) + 20);
      photoH = Math.round(photoW * ratio) + 20;
    }

    var colX = photo ? PAD + photoW + 28 : PAD;
    var colW = photo ? INNER - photoW - 28 : INNER;
    var cy = photoY;

    var levelLabel = { aman: 'Indikasi aman', perhatian: 'Perlu perhatian', rujuk: 'Perlu diperiksa dokter', mendesak: 'Perlu segera diperiksa' }[res.level] || 'Hasil analisis';
    var conf = Math.round((res.top && res.top.ratio ? res.top.ratio : 0) * 100);
    var tone = res.level === 'mendesak'
      ? { bg: '#f2dcdc', fg: '#6f1b14' }
      : res.level === 'rujuk'
        ? { bg: COLOR.redSoft, fg: COLOR.red }
        : res.level === 'aman'
          ? { bg: COLOR.greenSoft, fg: COLOR.green }
          : { bg: COLOR.amberSoft, fg: COLOR.amber };

    ctx.fillStyle = tone.bg;
    var boxTop = cy;
    ctx.fillRect(colX, boxTop, colW, 132);
    ctx.fillStyle = tone.fg;
    ctx.font = 'bold 14px system-ui, "Segoe UI", Arial, sans-serif';
    ctx.fillText(levelLabel.toUpperCase() + ' · KECOCOKAN ' + conf + '%', colX + 16, boxTop + 28);
    ctx.fillStyle = COLOR.ink;
    ctx.font = 'bold 23px system-ui, "Segoe UI", Arial, sans-serif';
    var headEnd = drawLines(ctx, res.headline, colX + 16, boxTop + 60, colW - 32, 29);
    ctx.fillStyle = COLOR.muted;
    ctx.font = '15px system-ui, "Segoe UI", Arial, sans-serif';
    var sumEnd = drawLines(ctx, res.summary, colX + 16, headEnd + 8, colW - 32, 21);
    if (sumEnd - boxTop > 132) {
      ctx.fillStyle = tone.bg;
      ctx.fillRect(colX, boxTop + 132, colW, sumEnd - boxTop - 128);
    }
    cy = Math.max(boxTop + Math.max(132, sumEnd - boxTop + 10), photoY + photoH);
    y = cy + 30;

    /* kemungkinan kondisi */
    ctx.fillStyle = COLOR.muted;
    ctx.font = 'bold 14px system-ui, "Segoe UI", Arial, sans-serif';
    ctx.fillText('KEMUNGKINAN KONDISI', PAD, y);
    y += 16;

    var conds = (res.conditions || []).slice(0, 4);
    for (var i = 0; i < conds.length; i++) {
      var cond = conds[i];
      var p = Math.round((cond.ratio || 0) * 100);
      ctx.fillStyle = COLOR.ink;
      ctx.font = (cond === res.top ? 'bold ' : '') + '16px system-ui, "Segoe UI", Arial, sans-serif';
      ctx.fillText(cond.name + ' — ' + p + '%', PAD, y + 16);
      var barY = y + 24;
      ctx.fillStyle = '#eef3f6';
      ctx.fillRect(PAD, barY, INNER, 8);
      ctx.fillStyle = cond.id === 'melanoma' ? COLOR.red : cond === res.top ? COLOR.teal : '#9db4be';
      ctx.fillRect(PAD, barY, Math.max(4, Math.round(INNER * (cond.ratio || 0))), 8);
      y = barY + 26;
    }
    y += 10;

    /* ciri terukur */
    var f = res.features || {};
    var num = function (v, d) { return typeof v === 'number' ? v.toFixed(d) : '-'; };
    var pctv = function (v) { return typeof v === 'number' ? Math.round(v * 100) + '/100' : '-'; };
    var metrics = [
      ['Luas area terdeteksi', num(f.areaFrac, 3) === '-' ? '-' : (f.areaFrac * 100).toFixed(1) + '% frame'],
      ['Kemerahan (eritema)', num(f.redness, 1)],
      ['Kontras kecerahan', num(f.darkness, 1)],
      ['Asimetri', pctv(f.asym)],
      ['Ketidakteraturan tepi', pctv(f.irr)],
      ['Warna dalam lesi', (f.colorCount || 0) + ' kelompok'],
      ['Bercak terpisah', String(f.blobCount == null ? '-' : f.blobCount)],
      ['Kepadatan tekstur', pctv(f.edgeDensity)],
    ];

    ctx.fillStyle = COLOR.muted;
    ctx.font = 'bold 14px system-ui, "Segoe UI", Arial, sans-serif';
    ctx.fillText('CIRI CITRA TERUKUR', PAD, y);
    y += 14;
    var colW2 = INNER / 2;
    for (var m = 0; m < metrics.length; m++) {
      var col = m % 2;
      var rowY = y + Math.floor(m / 2) * 26;
      var mx = PAD + col * colW2;
      ctx.fillStyle = COLOR.muted;
      ctx.font = '15px system-ui, "Segoe UI", Arial, sans-serif';
      ctx.fillText(metrics[m][0], mx, rowY + 13);
      ctx.fillStyle = COLOR.ink;
      ctx.font = 'bold 15px system-ui, "Segoe UI", Arial, sans-serif';
      var val = metrics[m][1];
      ctx.fillText(val, mx + colW2 - ctx.measureText(val).width - 14, rowY + 13);
    }
    y += Math.ceil(metrics.length / 2) * 26 + 16;

    /* ABCDE */
    if (res.abcde && res.abcde.length) {
      ctx.fillStyle = COLOR.muted;
      ctx.font = 'bold 14px system-ui, "Segoe UI", Arial, sans-serif';
      ctx.fillText('CEK ABCDE', PAD, y);
      y += 12;
      for (var a = 0; a < res.abcde.length; a++) {
        var item = res.abcde[a];

        /* ukur judul dengan huruf yang benar-benar dipakai, lalu bungkus
           keterangannya supaya tidak bertumpuk */
        ctx.font = 'bold 16px system-ui, "Segoe UI", Arial, sans-serif';
        var keyW = ctx.measureText(item.key).width;
        ctx.font = 'bold 15px system-ui, "Segoe UI", Arial, sans-serif';
        var titleW = ctx.measureText(item.title).width;
        ctx.font = '14px system-ui, "Segoe UI", Arial, sans-serif';
        var textX = PAD + 36 + keyW + 10 + titleW + 10;
        var lines = wrap(ctx, item.text, INNER - (textX - PAD) - 14);
        var rowH = Math.max(46, 22 + lines.length * 18 + 8);

        ctx.fillStyle = item.warn ? COLOR.amberSoft : '#fbfdfe';
        ctx.fillRect(PAD, y, INNER, rowH);

        ctx.fillStyle = item.warn ? COLOR.amber : COLOR.muted;
        ctx.font = 'bold 16px system-ui, "Segoe UI", Arial, sans-serif';
        ctx.fillText(item.key, PAD + 12, y + 22);

        ctx.fillStyle = COLOR.ink;
        ctx.font = 'bold 15px system-ui, "Segoe UI", Arial, sans-serif';
        ctx.fillText(item.title, PAD + 36 + keyW + 10, y + 22);

        ctx.fillStyle = COLOR.muted;
        ctx.font = '14px system-ui, "Segoe UI", Arial, sans-serif';
        for (var li = 0; li < lines.length; li++) {
          ctx.fillText(lines[li], textX, y + 22 + li * 18);
        }
        y += rowH + 6;
      }
      y += 14;
    }

    /* saran */
    if (res.advice && res.advice.length) {
      ctx.fillStyle = COLOR.muted;
      ctx.font = 'bold 14px system-ui, "Segoe UI", Arial, sans-serif';
      ctx.fillText('SARAN TINDAKAN', PAD, y);
      y += 16;
      ctx.fillStyle = COLOR.ink;
      ctx.font = '15px system-ui, "Segoe UI", Arial, sans-serif';
      for (var s = 0; s < res.advice.length; s++) {
        ctx.fillText('•', PAD, y + 4);
        y = drawLines(ctx, res.advice[s], PAD + 16, y + 4, INNER - 16, 21) + 4;
      }
      y += 10;
    }

    /* kualitas foto */
    var issues = res.issues || [];
    ctx.fillStyle = issues.length ? COLOR.amberSoft : COLOR.greenSoft;
    var qTop = y;
    ctx.fillRect(PAD, qTop, INNER, 30);
    ctx.fillStyle = issues.length ? COLOR.amber : COLOR.green;
    ctx.font = 'bold 15px system-ui, "Segoe UI", Arial, sans-serif';
    ctx.fillText(issues.length ? 'Catatan kualitas foto' : 'Kualitas foto baik', PAD + 12, qTop + 20);
    y = qTop + 30;
    if (issues.length) {
      ctx.fillStyle = COLOR.ink;
      ctx.font = '14px system-ui, "Segoe UI", Arial, sans-serif';
      for (var q = 0; q < issues.length; q++) {
        y = drawLines(ctx, '• ' + issues[q], PAD + 12, y + 18, INNER - 24, 19) + 2;
      }
      y += 8;
    } else {
      y += 12;
    }

    /* catatan dokter */
    y += 10;
    ctx.fillStyle = COLOR.muted;
    ctx.font = 'bold 14px system-ui, "Segoe UI", Arial, sans-serif';
    ctx.fillText('CATATAN DOKTER / PEMERIKSA', PAD, y);
    y += 16;
    ctx.strokeStyle = COLOR.line;
    ctx.lineWidth = 1.5;
    for (var l = 0; l < 3; l++) {
      ctx.beginPath();
      ctx.moveTo(PAD, y + l * 30);
      ctx.lineTo(PAD + INNER, y + l * 30);
      ctx.stroke();
    }
    y += 3 * 30 + 26;

    /* catatan kaki */
    ctx.fillStyle = COLOR.muted;
    ctx.font = '13px system-ui, "Segoe UI", Arial, sans-serif';
    y = drawLines(ctx,
      'Laporan ini dihasilkan otomatis oleh DermaScan, prototipe pengolahan citra berbasis aturan. ' +
      'Hasilnya hanya indikasi awal dari warna dan tekstur foto, bukan diagnosis medis, dan tidak ' +
      'dapat memastikan jenis penyakit kulit. Pemeriksaan tetap dilakukan oleh tenaga kesehatan.',
      PAD, y, INNER, 19);

    /* potong sesuai isi */
    var finalH = Math.min(c.height, Math.ceil(y + 10));
    var out = document.createElement('canvas');
    out.width = W;
    out.height = finalH;
    out.getContext('2d').drawImage(c, 0, 0);
    return out;
  }

  function saveBlob(blob, name) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    setTimeout(function () {
      URL.revokeObjectURL(url);
      if (a.parentNode) a.parentNode.removeChild(a);
    }, 4000);
  }

  function currentResult() {
    try {
      return (typeof state !== 'undefined' && state && state.result) ? state.result : null;
    } catch (e) { return null; }
  }

  function exportReport() {
    var btn = el(BTN_ID);
    var res = currentResult();
    if (!res) return;

    var label = btn ? btn.textContent : '';
    if (btn) { btn.disabled = true; btn.textContent = 'Menyiapkan laporan…'; }

    setTimeout(function () {
      try {
        var canvas = buildCanvas(res);
        var name = 'laporan-dermascan-' + stampName(new Date()) + '.png';
        if (canvas.toBlob) {
          canvas.toBlob(function (blob) {
            if (blob) saveBlob(blob, name);
            if (btn) { btn.disabled = false; btn.textContent = label; }
          }, 'image/png');
        } else {
          var a = document.createElement('a');
          a.href = canvas.toDataURL('image/png');
          a.download = name;
          a.click();
          if (btn) { btn.disabled = false; btn.textContent = label; }
        }
      } catch (err) {
        if (btn) { btn.disabled = false; btn.textContent = label; }
        var msg = el('saveMsg');
        if (msg) msg.textContent = 'Laporan gagal dibuat. Coba lagi.';
      }
    }, 30);
  }

  /* cetak: laporan yang sama, ditempel ke halaman A4 lalu dibuka dialog cetak */
  function printReport() {
    var btn = el(PRINT_ID);
    var res = currentResult();
    if (!res) return;

    var label = btn ? btn.textContent : '';
    if (btn) { btn.disabled = true; btn.textContent = 'Menyiapkan…'; }

    setTimeout(function () {
      var dataUrl = null;
      try { dataUrl = buildCanvas(res).toDataURL('image/png'); } catch (e) { dataUrl = null; }
      if (btn) { btn.disabled = false; btn.textContent = label; }

      if (!dataUrl) {
        var msg = el('saveMsg');
        if (msg) msg.textContent = 'Cetak gagal disiapkan. Coba tombol unduh laporan.';
        return;
      }

      var old = el('reportPrintFrame');
      if (old && old.parentNode) old.parentNode.removeChild(old);

      var frame = document.createElement('iframe');
      frame.id = 'reportPrintFrame';
      frame.setAttribute('aria-hidden', 'true');
      frame.setAttribute('tabindex', '-1');
      frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;opacity:0.01;';

      frame.onload = function () {
        try {
          var w = frame.contentWindow;
          w.focus();
          w.print();
        } catch (e) { /* peramban memblokir cetak otomatis */ }
        setTimeout(function () {
          if (frame.parentNode) frame.parentNode.removeChild(frame);
        }, 120000);
      };

      frame.srcdoc = '<!doctype html><html><head><meta charset="utf-8">' +
        '<title>Laporan DermaScan</title>' +
        '<style>' +
        '@page{size:A4 portrait;margin:8mm}' +
        'html,body{margin:0;padding:0;background:#fff}' +
        'img{display:block;margin:0 auto;width:auto;height:auto;max-width:100%;max-height:281mm;' +
        '-webkit-print-color-adjust:exact;print-color-adjust:exact}' +
        '</style></head><body>' +
        '<img src="' + dataUrl + '" alt="Laporan pemeriksaan DermaScan">' +
        '</body></html>';

      document.body.appendChild(frame);
    }, 30);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', watch);
  } else {
    watch();
  }
})();
