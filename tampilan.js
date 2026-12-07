'use strict';

/* =============================================================
   3. TAMPILAN HASIL
   ============================================================= */

function renderResult(res) {
  const box = $('result');
  $('empty').hidden = true;
  box.hidden = false;

  const levelLabel = { aman: 'Indikasi aman', perhatian: 'Perlu perhatian', rujuk: 'Perlu diperiksa dokter', mendesak: 'Perlu segera diperiksa' }[res.level] || 'Hasil analisis';
  const conf = Math.round(res.top.ratio * 100);

  const scores = res.conditions.map((c) => {
    const isTop = c.id === res.top.id;
    const cls = ['score-row'];
    if (isTop) cls.push('top');
    if (c.id === 'melanoma') cls.push('mendesak');
    return `
      <div class="${cls.join(' ')}">
        <div class="score-name">${c.name}</div>
        <div class="score-val">${Math.round(c.ratio * 100)}%</div>
        <div class="score-track"><div class="score-fill" style="width:${Math.max(2, Math.round(c.ratio * 100))}%"></div></div>
      </div>`;
  }).join('');

  const f = res.features;
  const metrics = `
    <div class="metrics">
      <dl class="metric"><dt>Luas area terdeteksi</dt><dd>${(f.areaFrac * 100).toFixed(1)}<small>% frame</small></dd></dl>
      <dl class="metric"><dt>Kemerahan (eritema)</dt><dd>${f.redness.toFixed(1)}<small> indeks</small></dd></dl>
      <dl class="metric"><dt>Kontras kecerahan</dt><dd>${f.darkness.toFixed(1)}<small> level</small></dd></dl>
      <dl class="metric"><dt>Asimetri</dt><dd>${pct(f.asym)}<small>/100</small></dd></dl>
      <dl class="metric"><dt>Ketidakteraturan tepi</dt><dd>${pct(f.irr)}<small>/100</small></dd></dl>
      <dl class="metric"><dt>Warna dalam lesi</dt><dd>${f.colorCount}<small> kelompok</small></dd></dl>
      <dl class="metric"><dt>Bercak terpisah</dt><dd>${f.blobCount}</dd></dl>
      <dl class="metric"><dt>Kepadatan tekstur</dt><dd>${pct(f.edgeDensity)}<small>/100</small></dd></dl>
    </div>`;

  const abcde = res.abcde.map((a) => `
    <div class="abcde-row${a.warn ? ' warn' : ''}">
      <div class="abcde-key">${a.key}</div>
      <div class="abcde-text"><b>${a.title}</b><span>${a.text}</span></div>
    </div>`).join('');

  const advice = res.advice.length
    ? `<ul class="advice">${res.advice.map((a) => `<li>${a}</li>`).join('')}</ul>`
    : '';

  const quality = res.issues.length
    ? `<div class="quality"><b>Catatan kualitas foto</b><ul>${res.issues.map((i) => `<li>${i}</li>`).join('')}</ul></div>`
    : `<div class="quality ok"><b>Kualitas foto baik</b>Gambar cukup tajam dan terang untuk dianalisis.</div>`;

  box.innerHTML = `
    <div class="verdict ${res.level}">
      <div class="kicker">${levelLabel} · kecocokan ${conf}%</div>
      <h2>${res.headline}</h2>
      <p>${res.summary}</p>
    </div>

    <div class="save-row">
      <button id="saveEntry" class="btn btn-save" type="button">📝 Simpan ke catatan penyembuhan</button>
      <span id="saveMsg" class="tiny"></span>
    </div>

    <div class="card">
      <div class="section-title">Kecocokan tiap kemungkinan</div>
      <div class="scores">${scores}</div>

      ${res.top.why.length ? `<div class="section-title">Dasar penilaian</div>
        <ul class="advice">${res.top.why.map((w) => `<li>${w}</li>`).join('')}</ul>` : ''}

      <div class="section-title">Ciri citra yang terukur</div>
      ${metrics}

      <div class="section-title">Checklist ABCDE (untuk lesi berpigmen)</div>
      <div class="abcde">${abcde}</div>

      ${advice ? `<div class="section-title">Saran tindakan</div>${advice}` : ''}
    </div>

    ${quality}
  `;

  const saveBtn = $('saveEntry');
  if (saveBtn) saveBtn.addEventListener('click', saveCurrentEntry);
}

/* =============================================================
   4. CATATAN KEMAJUAN PENYEMBUHAN
   foto disimpan di perangkat (localStorage), lalu dibandingkan
   ============================================================= */

const STORE_KEY = 'dermascan.entries.v1';
const MAX_ENTRIES = 60;

function loadEntries() {
  try {
    const raw = window.localStorage.getItem(STORE_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr.filter((e) => e && e.id && e.m && e.ts) : [];
  } catch (err) {
    return [];
  }
}

function saveEntries(list) {
  try {
    window.localStorage.setItem(STORE_KEY, JSON.stringify(list.slice(-MAX_ENTRIES)));
    return true;
  } catch (err) {
    return false;
  }
}

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function fmtDate(ts) {
  const d = new Date(ts);
  try {
    return d.toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' });
  } catch (err) {
    return d.toLocaleDateString();
  }
}

function fmtNum(v, digits) {
  const n = Number(v) || 0;
  try {
    return n.toLocaleString('id-ID', { minimumFractionDigits: digits, maximumFractionDigits: digits });
  } catch (err) {
    return n.toFixed(digits);
  }
}

/* thumbnail kecil agar hemat penyimpanan */
function makeThumb() {
  const src = state.imageData;
  const c = document.createElement('canvas');
  c.width = src.width;
  c.height = src.height;
  c.getContext('2d').putImageData(src, 0, 0);

  const size = 112;
  const s = Math.min(1, size / Math.max(src.width, src.height));
  const t = document.createElement('canvas');
  t.width = Math.max(1, Math.round(src.width * s));
  t.height = Math.max(1, Math.round(src.height * s));
  t.getContext('2d').drawImage(c, 0, 0, t.width, t.height);
  return t.toDataURL('image/jpeg', 0.72);
}

function saveCurrentEntry() {
  const res = state.result;
  if (!state.imageData || !res) return;

  const list = loadEntries();
  list.push({
    id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    ts: Date.now(),
    name: $('filename').textContent || 'foto',
    thumb: makeThumb(),
    cond: res.top.name,
    level: res.level,
    m: {
      area: +res.features.areaFrac.toFixed(4),
      redness: +res.features.redness.toFixed(1),
      darkness: +res.features.darkness.toFixed(1),
      irr: +res.features.irr.toFixed(3),
      asym: +res.features.asym.toFixed(3),
      colors: res.features.colorCount,
    },
  });

  const ok = saveEntries(list);
  const btn = $('saveEntry');
  const msg = $('saveMsg');

  if (!ok) {
    if (msg) msg.textContent = 'Penyimpanan penuh atau diblokir (mode privat). Hapus beberapa catatan lama, lalu coba lagi.';
    return;
  }
  if (msg) msg.textContent = '';
  if (btn) { btn.textContent = 'Tersimpan di catatan ✓'; btn.disabled = true; }
  renderTracker();
}

/* bandingkan catatan pertama dengan yang terbaru */
function compareEntries(a, b) {
  const rArea = a.m.area > 0.001 ? ((b.m.area - a.m.area) / a.m.area) * 100 : 0;
  const dRed = b.m.redness - a.m.redness;

  let score = 0;
  if (rArea < -12) score++; else if (rArea > 12) score--;
  if (dRed < -3) score++; else if (dRed > 3) score--;

  return {
    rArea,
    dRed,
    days: Math.max(0, Math.round((b.ts - a.ts) / 86400000)),
    verdict: score > 0 ? 'Membaik' : score < 0 ? 'Memburuk' : 'Belum jelas',
    cls: score > 0 ? 'good' : score < 0 ? 'bad' : 'same',
  };
}

function renderTracker() {
  const box = $('tracker');
  if (!box) return;

  const list = loadEntries().sort((a, b) => a.ts - b.ts);
  if (!list.length) { box.hidden = true; box.innerHTML = ''; return; }
  box.hidden = false;

  const first = list[0];
  const last = list[list.length - 1];
  let cmpHtml = '';

  if (list.length >= 2) {
    const c = compareEntries(first, last);
    const areaWord = c.rArea < -1 ? 'turun' : c.rArea > 1 ? 'naik' : 'tetap';
    const redWord = c.dRed < -0.5 ? 'turun' : c.dRed > 0.5 ? 'naik' : 'tetap';

    cmpHtml = `
      <div class="cmp ${c.cls}">
        <div class="cmp-head">
          <span class="badge">${c.verdict}</span>
          <span class="cmp-sub">${fmtDate(first.ts)} → ${fmtDate(last.ts)} · ${c.days} hari</span>
        </div>
        <div class="cmp-grid">
          <figure>
            <img src="${first.thumb}" alt="Foto pertama ${fmtDate(first.ts)}" />
            <figcaption><b>Sebelum</b>${fmtDate(first.ts)}<br>luas ${fmtNum(first.m.area * 100, 1)}% · kemerahan ${fmtNum(first.m.redness, 1)}</figcaption>
          </figure>
          <figure>
            <img src="${last.thumb}" alt="Foto terbaru ${fmtDate(last.ts)}" />
            <figcaption><b>Terbaru</b>${fmtDate(last.ts)}<br>luas ${fmtNum(last.m.area * 100, 1)}% · kemerahan ${fmtNum(last.m.redness, 1)}</figcaption>
          </figure>
        </div>
        <ul class="cmp-lines">
          <li>Luas area lesi <b>${areaWord} ${fmtNum(Math.abs(c.rArea), 0)}%</b> dibanding foto pertama.</li>
          <li>Kemerahan <b>${redWord} ${fmtNum(Math.abs(c.dRed), 1)} poin</b>.</li>
          <li>Jumlah catatan <b>${list.length}</b> dalam ${c.days} hari.</li>
        </ul>
        <p class="tiny">Perbandingan dihitung dari ukuran citra, jadi bisa terpengaruh cahaya, jarak, dan sudut foto. Simpan foto dengan cara yang sama tiap kali agar adil.</p>
      </div>`;
  } else {
    cmpHtml = '<p class="tiny">Butuh minimal 2 catatan untuk melihat perbandingan. Simpan foto lagi di hari lain dengan pencahayaan serupa.</p>';
  }

  const items = list.slice().reverse().map((e) => `
    <li class="entry">
      <img src="${e.thumb}" alt="Foto ${fmtDate(e.ts)}" loading="lazy" />
      <div class="entry-meta">
        <div class="entry-date">${fmtDate(e.ts)}</div>
        <div class="entry-cond">${esc(e.cond)}</div>
        <div class="entry-nums">luas ${fmtNum(e.m.area * 100, 1)}% · kemerahan ${fmtNum(e.m.redness, 1)} · ${esc(e.name)}</div>
      </div>
      <button class="del" type="button" data-id="${esc(e.id)}" aria-label="Hapus catatan ${fmtDate(e.ts)}">Hapus</button>
    </li>`).join('');

  box.innerHTML = `
    <h3>Catatan kemajuan penyembuhan</h3>
    <p class="tiny">${list.length} foto tersimpan di perangkat ini. Bandingkan foto pertama dengan yang terbaru.</p>
    ${cmpHtml}
    <ul class="entries">${items}</ul>
  `;

  box.querySelectorAll('.del').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!window.confirm('Hapus catatan tanggal ini?')) return;
      saveEntries(loadEntries().filter((e) => e.id !== btn.dataset.id));
      renderTracker();
    });
  });
}
