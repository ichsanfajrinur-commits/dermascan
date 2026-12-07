'use strict';

/* =============================================================
   DermaScan — peta tubuh & riwayat per area

   Menambah penanda area tubuh saat sebuah foto disimpan ke
   catatan, lalu menampilkan peta tubuh sederhana: area yang
   pernah difoto diberi warna sesuai hasil terakhir, dan
   riwayat tiap area bisa dibuka satu per satu.

   Semua data tetap di perangkat (localStorage), tidak ada yang
   dikirim ke server.
   ============================================================= */

(function () {
  var AREA_KEY = 'dermascan.area.v1';

  var AREAS = [
    { id: 'wajah', label: 'Wajah' },
    { id: 'leher', label: 'Leher' },
    { id: 'dada', label: 'Dada' },
    { id: 'perut', label: 'Perut' },
    { id: 'punggung', label: 'Punggung' },
    { id: 'pinggang', label: 'Pinggang' },
    { id: 'lengan', label: 'Lengan' },
    { id: 'tangan', label: 'Tangan' },
    { id: 'kaki', label: 'Kaki' },
    { id: 'lainnya', label: 'Lainnya' },
  ];

  var LABEL = {};
  AREAS.forEach(function (a) { LABEL[a.id] = a.label; });

  /* empat tingkat indikasi: hijau, kuning, merah, merah tua */
  var LEVEL_TEXT = {
    aman: 'aman',
    perhatian: 'perlu perhatian',
    rujuk: 'perlu diperiksa dokter',
    mendesak: 'perlu segera diperiksa',
  };

  var selected = 'semua';
  var saveArea = 'wajah';

  function el(id) { return document.getElementById(id); }

  /* ---------- penyimpanan ---------- */

  function readArea() {
    try { return localStorage.getItem(AREA_KEY) || 'wajah'; } catch (e) { return 'wajah'; }
  }

  function writeArea(a) {
    try { localStorage.setItem(AREA_KEY, a); } catch (e) { /* mode privat */ }
  }

  function readEntries() {
    if (typeof window.loadEntries === 'function') {
      try { return window.loadEntries(); } catch (e) { /* lanjut cadangan */ }
    }
    try {
      var raw = localStorage.getItem('dermascan.entries.v1');
      var arr = raw ? JSON.parse(raw) : [];
      return Array.isArray(arr) ? arr.filter(function (e) { return e && e.id && e.m && e.ts; }) : [];
    } catch (e) { return []; }
  }

  function writeEntries(list) {
    if (typeof window.saveEntries === 'function') {
      try { return window.saveEntries(list); } catch (e) { /* lanjut cadangan */ }
    }
    try {
      localStorage.setItem('dermascan.entries.v1', JSON.stringify(list.slice(-60)));
      return true;
    } catch (e) { return false; }
  }

  /* ---------- format ---------- */

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function fmtDate(ts) {
    var d = new Date(ts);
    try {
      return d.toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' });
    } catch (e) { return d.toLocaleDateString(); }
  }

  function fmtNum(v, digits) {
    var n = Number(v) || 0;
    try {
      return n.toLocaleString('id-ID', { minimumFractionDigits: digits, maximumFractionDigits: digits });
    } catch (e) { return n.toFixed(digits); }
  }

  function levelOf(e) {
    var lv = e && e.level;
    if (lv === 'mendesak') return 'mendesak';
    if (lv === 'rujuk') {
      /* catatan lama: suspek melanoma dulu tercatat "perlu rujukan" */
      return /melanoma|nevus/i.test(String((e && e.cond) || '')) ? 'mendesak' : 'rujuk';
    }
    if (lv === 'perhatian' || lv === 'aman') return lv;
    return 'perhatian';
  }

  function areaOf(e) {
    return e && e.area && LABEL[e.area] ? e.area : 'lainnya';
  }

  /* ---------- pilih area sebelum menyimpan ---------- */

  function paintChips(wrap) {
    var chips = wrap.querySelectorAll('.area-chip');
    for (var i = 0; i < chips.length; i++) {
      chips[i].setAttribute('aria-pressed', String(chips[i].getAttribute('data-area') === saveArea));
    }
  }

  function injectChips() {
    var box = el('result');
    if (!box || box.hidden) return;
    var row = box.querySelector('.save-row');
    if (!row || !row.parentNode) return;
    if (box.querySelector('.area-pick')) return;

    var wrap = document.createElement('div');
    wrap.className = 'area-pick';

    var lab = document.createElement('span');
    lab.className = 'area-label';
    lab.textContent = 'Area tubuh:';
    wrap.appendChild(lab);

    AREAS.forEach(function (a) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'area-chip';
      b.setAttribute('data-area', a.id);
      b.textContent = a.label;
      b.addEventListener('click', function () {
        saveArea = a.id;
        writeArea(a.id);
        paintChips(wrap);
      });
      wrap.appendChild(b);
    });

    paintChips(wrap);
    row.parentNode.insertBefore(wrap, row);
  }

  /* setelah catatan tersimpan, tandai entri terbaru dengan area terpilih */
  function annotateNewest(area) {
    var list = readEntries();
    if (!list.length) return;
    var newest = list[0];
    for (var i = 1; i < list.length; i++) {
      if (list[i].ts > newest.ts) newest = list[i];
    }
    if (newest.area === area) return;
    newest.area = area;
    writeEntries(list);
    renderPeta();
  }

  document.addEventListener('click', function (ev) {
    var t = ev.target;
    if (!t || !t.closest || !t.closest('#saveEntry')) return;
    var area = saveArea;
    setTimeout(function () { annotateNewest(area); }, 80);
  }, true);

  /* ---------- gambar tubuh ---------- */

  var SVG_FRONT = '<svg class="peta-svg" viewBox="0 0 160 380" role="img" aria-label="Peta tubuh tampak depan">' +
    '<ellipse class="zone" data-area="wajah" cx="80" cy="36" rx="24" ry="28"></ellipse>' +
    '<rect class="zone" data-area="leher" x="70" y="62" width="20" height="16" rx="7"></rect>' +
    '<path class="zone" data-area="dada" d="M52 80 q28 -8 56 0 l3 70 q-31 9 -62 0 z"></path>' +
    '<path class="zone" data-area="perut" d="M55 154 q25 7 50 0 l2 68 q-27 9 -54 0 z"></path>' +
    '<rect class="zone" data-area="lengan" x="33" y="82" width="16" height="92" rx="8"></rect>' +
    '<rect class="zone" data-area="lengan" x="111" y="82" width="16" height="92" rx="8"></rect>' +
    '<ellipse class="zone" data-area="tangan" cx="41" cy="186" rx="10" ry="12"></ellipse>' +
    '<ellipse class="zone" data-area="tangan" cx="119" cy="186" rx="10" ry="12"></ellipse>' +
    '<rect class="zone" data-area="kaki" x="58" y="228" width="20" height="124" rx="10"></rect>' +
    '<rect class="zone" data-area="kaki" x="82" y="228" width="20" height="124" rx="10"></rect>' +
    '</svg>';

  var SVG_BACK = '<svg class="peta-svg" viewBox="0 0 160 380" role="img" aria-label="Peta tubuh tampak belakang">' +
    '<ellipse class="zone off" cx="80" cy="36" rx="24" ry="28"></ellipse>' +
    '<rect class="zone off" x="70" y="62" width="20" height="16" rx="7"></rect>' +
    '<path class="zone" data-area="punggung" d="M52 80 q28 -8 56 0 l3 70 q-31 9 -62 0 z"></path>' +
    '<path class="zone" data-area="pinggang" d="M55 154 q25 7 50 0 l2 68 q-27 9 -54 0 z"></path>' +
    '<rect class="zone off" x="33" y="82" width="16" height="92" rx="8"></rect>' +
    '<rect class="zone off" x="111" y="82" width="16" height="92" rx="8"></rect>' +
    '<ellipse class="zone off" cx="41" cy="186" rx="10" ry="12"></ellipse>' +
    '<ellipse class="zone off" cx="119" cy="186" rx="10" ry="12"></ellipse>' +
    '<rect class="zone off" x="58" y="228" width="20" height="124" rx="10"></rect>' +
    '<rect class="zone off" x="82" y="228" width="20" height="124" rx="10"></rect>' +
    '</svg>';

  /* ---------- panel peta ---------- */

  function ensureCard() {
    var card = el('petaCard');
    if (card) return card;
    card = document.createElement('div');
    card.id = 'petaCard';
    card.className = 'peta-card';
    var tracker = el('tracker');
    if (tracker && tracker.parentNode) {
      tracker.parentNode.insertBefore(card, tracker.nextSibling);
    } else {
      var cols = document.querySelectorAll('main .col');
      var host = cols && cols.length > 1 ? cols[cols.length - 1] : document.querySelector('main');
      if (host) host.appendChild(card);
    }
    return card;
  }

  function groupByArea(list) {
    var map = {};
    list.forEach(function (e) {
      var a = areaOf(e);
      if (!map[a]) map[a] = [];
      map[a].push(e);
    });
    Object.keys(map).forEach(function (k) { map[k].sort(function (x, y) { return x.ts - y.ts; }); });
    return map;
  }

  function summaryHtml(list) {
    if (!list.length) {
      return '<div class="peta-sum"><b>' + (selected === 'semua' ? 'Belum ada catatan' : esc(LABEL[selected] || '')) + '</b>' +
        '<div>Simpan foto setelah analisis untuk mulai mencatat riwayat area ini.</div></div>';
    }

    var first = list[0];
    var last = list[list.length - 1];
    var title = selected === 'semua' ? 'Semua area · ' + list.length + ' catatan' : esc(LABEL[selected]) + ' · ' + list.length + ' catatan';

    if (list.length === 1) {
      return '<div class="peta-sum"><b>' + title + '</b>' +
        '<ul><li>Baru satu catatan (' + fmtDate(last.ts) + '): ' + esc(last.cond) + ', ' + LEVEL_TEXT[levelOf(last)] + '.</li>' +
        '<li>Simpan foto lagi di hari lain untuk melihat perubahan.</li></ul></div>';
    }

    var rArea = first.m.area > 0.001 ? ((last.m.area - first.m.area) / first.m.area) * 100 : 0;
    var dRed = last.m.redness - first.m.redness;
    var areaWord = rArea < -1 ? 'turun' : rArea > 1 ? 'naik' : 'tetap';
    var redWord = dRed < -0.5 ? 'turun' : dRed > 0.5 ? 'naik' : 'tetap';
    var days = Math.max(0, Math.round((last.ts - first.ts) / 86400000));

    return '<div class="peta-sum"><b>' + title + '</b>' +
      '<ul>' +
      '<li>Dibanding catatan pertama (' + fmtDate(first.ts) + '), luas lesi <b>' + areaWord + ' ' +
      fmtNum(Math.abs(rArea), 0) + '%</b> dan kemerahan <b>' + redWord + ' ' + fmtNum(Math.abs(dRed), 1) + ' poin</b>.</li>' +
      '<li>Rentang ' + days + ' hari. Hasil terakhir: ' + esc(last.cond) + ', ' + LEVEL_TEXT[levelOf(last)] + '.</li>' +
      '</ul>' +
      '<div class="tiny" style="margin:6px 0 0">Bandingkan foto dengan cahaya, jarak, dan sudut yang mirip agar adil.</div></div>';
  }

  function entriesHtml(list) {
    if (!list.length) {
      return '<p class="peta-empty">Belum ada catatan untuk ' + (selected === 'semua' ? 'area mana pun' : 'area ' + esc(LABEL[selected])) + '.</p>';
    }

    var sorted = list.slice().sort(function (a, b) { return b.ts - a.ts; });
    var items = sorted.map(function (e) {
      return '<li>' +
        '<img src="' + e.thumb + '" alt="Foto ' + fmtDate(e.ts) + '" loading="lazy" />' +
        '<div>' +
        '<div class="c">' + esc(e.cond) + '<span class="tag">' + esc(LABEL[areaOf(e)]) + '</span>' +
        (/^ronsen-/i.test(String(e.name || '')) ? '<span class="tag">kamera ronsen</span>' : '') + '</div>' +
        '<div class="d">' + fmtDate(e.ts) + ' · ' + esc(e.name || 'foto') + '</div>' +
        '<div class="v">luas ' + fmtNum(e.m.area * 100, 1) + '% · kemerahan ' + fmtNum(e.m.redness, 1) +
        ' · <span class="peta-dot ' + levelOf(e) + '"></span>' + LEVEL_TEXT[levelOf(e)] + '</div>' +
        '</div>' +
        '<button class="del del-peta" type="button" data-id="' + esc(e.id) + '" aria-label="Hapus catatan ' + fmtDate(e.ts) + '">Hapus</button>' +
        '</li>';
    }).join('');

    return '<ul class="peta-list">' + items + '</ul>';
  }

  function decorate(svg) {
    var zones = svg.querySelectorAll('.zone[data-area]');
    for (var i = 0; i < zones.length; i++) {
      var z = zones[i];
      z.classList.toggle('sel', z.getAttribute('data-area') === selected);
      z.addEventListener('click', function () {
        selected = this.getAttribute('data-area');
        renderPeta();
      });
    }
  }

  function renderPeta() {
    var card = ensureCard();
    if (!card) return;

    var list = readEntries();
    var byArea = groupByArea(list);

    var counts = {};
    var levels = {};
    Object.keys(byArea).forEach(function (a) {
      counts[a] = byArea[a].length;
      levels[a] = levelOf(byArea[a][byArea[a].length - 1]);
    });

    var legend = '<button type="button" data-area="semua" aria-pressed="' + (selected === 'semua') + '">' +
      'Semua<span class="n">' + list.length + '</span></button>' +
      AREAS.map(function (a) {
        var n = counts[a.id] || 0;
        return '<button type="button" data-area="' + a.id + '" aria-pressed="' + (selected === a.id) + '">' +
          (n ? '<span class="peta-dot ' + levels[a.id] + '"></span>' : '') +
          a.label + '<span class="n">' + n + '</span></button>';
      }).join('');

    var shown = selected === 'semua' ? list : (byArea[selected] || []);

    card.innerHTML =
      '<h3>Peta tubuh &amp; riwayat per area</h3>' +
      '<p class="tiny">Ketuk bagian tubuh atau nama area untuk melihat riwayatnya. Warna area dan titiknya menunjukkan indikasi hasil terakhir — termasuk foto dari kamera ronsen: ' +
      '<span class="peta-dot aman"></span>hijau = aman, ' +
      '<span class="peta-dot perhatian"></span>kuning = perlu perhatian, ' +
      '<span class="peta-dot rujuk"></span>merah = perlu diperiksa dokter, ' +
      '<span class="peta-dot mendesak"></span>merah tua = perlu segera diperiksa.</p>' +
      '<div class="peta-body">' +
      '<figure class="peta-fig">' + SVG_FRONT + '<figcaption>Tampak depan</figcaption></figure>' +
      '<figure class="peta-fig">' + SVG_BACK + '<figcaption>Tampak belakang</figcaption></figure>' +
      '</div>' +
      '<div class="peta-legend">' + legend + '</div>' +
      summaryHtml(shown) +
      entriesHtml(shown);

    /* warnai zona sesuai hasil terakhir tiap area */
    var zones = card.querySelectorAll('.zone[data-area]');
    for (var i = 0; i < zones.length; i++) {
      var area = zones[i].getAttribute('data-area');
      zones[i].classList.remove('has', 'level-aman', 'level-perhatian', 'level-rujuk', 'level-mendesak');
      if (counts[area]) {
        zones[i].classList.add('has', 'level-' + levels[area]);
      }
    }
    decorate(card);

    var legendBtns = card.querySelectorAll('.peta-legend button');
    for (var j = 0; j < legendBtns.length; j++) {
      legendBtns[j].addEventListener('click', function () {
        selected = this.getAttribute('data-area');
        renderPeta();
      });
    }

    var dels = card.querySelectorAll('.del-peta');
    for (var k = 0; k < dels.length; k++) {
      dels[k].addEventListener('click', function () {
        var id = this.getAttribute('data-id');
        if (!window.confirm('Hapus catatan ini dari riwayat?')) return;
        writeEntries(readEntries().filter(function (e) { return e.id !== id; }));
        if (typeof window.renderTracker === 'function') window.renderTracker();
        renderPeta();
      });
    }
  }

  /* ---------- mulai ---------- */

  function start() {
    saveArea = readArea();
    if (!LABEL[saveArea]) saveArea = 'wajah';
    selected = 'semua';
    injectChips();
    renderPeta();

    var box = el('result');
    if (box && window.MutationObserver) {
      new MutationObserver(function () { injectChips(); }).observe(box, { childList: true, subtree: true });
    }
    var tracker = el('tracker');
    if (tracker && window.MutationObserver) {
      new MutationObserver(function () { renderPeta(); }).observe(tracker, { childList: true });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start);
  } else {
    start();
  }
})();
