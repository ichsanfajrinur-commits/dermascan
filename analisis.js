'use strict';

/* =============================================================
   1. ANALISIS CITRA
   ============================================================= */

function analyze(img) {
  const w = img.width, h = img.height, n = w * h, d = img.data;

  /* ---- kanal warna + luma ---- */
  const R = new Float32Array(n), G = new Float32Array(n), B = new Float32Array(n), L = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const o = i << 2;
    const r = d[o], g = d[o + 1], b = d[o + 2];
    R[i] = r; G[i] = g; B[i] = b;
    L[i] = 0.299 * r + 0.587 * g + 0.114 * b;
  }

  /* ---- kualitas: ketajaman (varians Laplacian) & kecerahan ---- */
  let lapS = 0, lapS2 = 0, lapN = 0, lumSum = 0;
  for (let i = 0; i < n; i++) lumSum += L[i];
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const v = 4 * L[i] - L[i - 1] - L[i + 1] - L[i - w] - L[i + w];
      lapS += v; lapS2 += v * v; lapN++;
    }
  }
  const lapVar = lapN ? Math.max(0, lapS2 / lapN - (lapS / lapN) ** 2) : 0;
  const brightness = lumSum / n;

  /* ---- warna acuan = median citra (dianggap kulit normal) ---- */
  const rs = [], gs = [], bs = [];
  for (let i = 0; i < n; i += 2) { rs.push(R[i]); gs.push(G[i]); bs.push(B[i]); }
  rs.sort((a, b) => a - b); gs.sort((a, b) => a - b); bs.sort((a, b) => a - b);
  const ref = {
    r: rs[rs.length >> 1] || 0,
    g: gs[gs.length >> 1] || 0,
    b: bs[bs.length >> 1] || 0,
  };
  const refLum = 0.299 * ref.r + 0.587 * ref.g + 0.114 * ref.b;
  const refRed = ref.r - (ref.g + ref.b) / 2;

  /* ---- area menyimpang dari warna acuan (kandidat lesi) ---- */
  const dist = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const dr = R[i] - ref.r, dg = G[i] - ref.g, db = B[i] - ref.b;
    dist[i] = Math.sqrt(dr * dr + dg * dg + db * db);
  }
  const ds = Array.from(dist).sort((a, b) => a - b);
  const dMed = ds[ds.length >> 1] || 0;
  const dev = ds.map((v) => Math.abs(v - dMed)).sort((a, b) => a - b);
  const mad = dev[dev.length >> 1] || 0;
  const thr = Math.max(22, dMed + 3 * mad * 1.4826);

  const mask = new Uint8Array(n);
  let maskCount = 0;
  for (let i = 0; i < n; i++) if (dist[i] > thr) { mask[i] = 1; maskCount++; }

  let areaFrac = maskCount / n;

  /* bila hampir tak ada kontras (mis. lesi memenuhi frame), analisis area
     tengah frame; luas lesi diperkirakan dari beda warna tengah vs cincin luar */
  let fallbackCenter = false;
  let fallbackContrast = 0;   /* beda warna tengah vs cincin luar, saat kontras rendah */
  if (areaFrac < 0.008) {
    fallbackCenter = true;
    mask.fill(0); maskCount = 0;
    const cx = w / 2, cy = h / 2, rx = w * 0.28, ry = h * 0.28;

    let inR = 0, inG = 0, inB = 0, inN = 0, outR = 0, outG = 0, outB = 0, outN = 0;
    const R0 = Math.min(w, h);
    for (let y = 0; y < h; y += 2) {
      for (let x = 0; x < w; x += 2) {
        const i = y * w + x;
        const d2 = (x - cx) ** 2 + (y - cy) ** 2;
        if (d2 <= (0.30 * R0) ** 2) { inR += R[i]; inG += G[i]; inB += B[i]; inN++; }
        else if (d2 >= (0.42 * R0) ** 2) { outR += R[i]; outG += G[i]; outB += B[i]; outN++; }
      }
    }
    const contrast = inN && outN
      ? Math.hypot(inR / inN - outR / outN, inG / inN - outG / outN, inB / inN - outB / outN)
      : 0;
    fallbackContrast = contrast;
    if (contrast > 22) areaFrac = 0.28;

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const dx = (x - cx) / rx, dy = (y - cy) / ry;
        if (dx * dx + dy * dy <= 1) { mask[y * w + x] = 1; maskCount++; }
      }
    }
  }

  /* ---- komponen terhubung: bercak-bercak terpisah ---- */
  const seen = new Uint8Array(n);
  const stack = new Int32Array(n);
  const minBlob = Math.max(36, Math.round(n * 0.0005));
  const comps = [];   // semua komponen
  const blobs = [];   // komponen yang cukup besar

  for (let start = 0; start < n; start++) {
    if (!mask[start] || seen[start]) continue;
    let sp = 0;
    stack[sp++] = start;
    seen[start] = 1;
    let area = 0, per = 0, bx0 = w, bx1 = -1, by0 = h, by1 = -1;

    while (sp > 0) {
      const p = stack[--sp];
      area++;
      const py = (p / w) | 0, px = p - py * w;
      if (px < bx0) bx0 = px; if (px > bx1) bx1 = px;
      if (py < by0) by0 = py; if (py > by1) by1 = py;

      if (px === 0 || !mask[p - 1]) per++;
      else if (!seen[p - 1]) { seen[p - 1] = 1; stack[sp++] = p - 1; }

      if (px === w - 1 || !mask[p + 1]) per++;
      else if (!seen[p + 1]) { seen[p + 1] = 1; stack[sp++] = p + 1; }

      if (py === 0 || !mask[p - w]) per++;
      else if (!seen[p - w]) { seen[p - w] = 1; stack[sp++] = p - w; }

      if (py === h - 1 || !mask[p + w]) per++;
      else if (!seen[p + w]) { seen[p + w] = 1; stack[sp++] = p + w; }
    }
    const item = { start, area, per, bw: bx1 - bx0 + 1, bh: by1 - by0 + 1 };
    comps.push(item);
    if (area >= minBlob) blobs.push(item);
  }

  comps.sort((a, b) => b.area - a.area);
  const big = comps[0] || null;

  /* ---- geometri LESI UTAMA (komponen terbesar) ---- */
  const bigMask = new Uint8Array(n);
  let minX = w, maxX = -1, minY = h, maxY = -1, cnt = 0, perim = 0;

  if (big) {
    let sp = 0;
    stack[sp++] = big.start;
    bigMask[big.start] = 1;
    while (sp > 0) {
      const p = stack[--sp];
      cnt++;
      const py = (p / w) | 0, px = p - py * w;
      if (px < minX) minX = px; if (px > maxX) maxX = px;
      if (py < minY) minY = py; if (py > maxY) maxY = py;

      if (px === 0 || !mask[p - 1]) perim++;
      else if (!bigMask[p - 1]) { bigMask[p - 1] = 1; stack[sp++] = p - 1; }

      if (px === w - 1 || !mask[p + 1]) perim++;
      else if (!bigMask[p + 1]) { bigMask[p + 1] = 1; stack[sp++] = p + 1; }

      if (py === 0 || !mask[p - w]) perim++;
      else if (!bigMask[p - w]) { bigMask[p - w] = 1; stack[sp++] = p - w; }

      if (py === h - 1 || !mask[p + w]) perim++;
      else if (!bigMask[p + w]) { bigMask[p + w] = 1; stack[sp++] = p + w; }
    }
  }
  if (cnt === 0) { cnt = 1; minX = minY = 0; maxX = w - 1; maxY = h - 1; }

  const circularity = perim > 0 ? Math.min(1, (4 * Math.PI * cnt) / (perim * perim)) : 0;

  /* asimetri: bandingkan lesi dengan cerminannya (vertikal & horizontal) */
  const mirrorIoU = (horizontal) => {
    let inter = 0;
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const i = y * w + x;
        if (!bigMask[i]) continue;
        const mx = horizontal ? x : minX + maxX - x;
        const my = horizontal ? minY + maxY - y : y;
        if (bigMask[my * w + mx]) inter++;
      }
    }
    return inter / Math.max(1, 2 * cnt - inter);
  };
  const asym = clamp(1 - (mirrorIoU(false) + mirrorIoU(true)) / 2, 0, 1);

  /* ketidakteraturan tepi: variasi jari-jari lesi dari pusat massa */
  let sx = 0, sy = 0;
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      if (bigMask[y * w + x]) { sx += x; sy += y; }
    }
  }
  const cx0 = sx / cnt, cy0 = sy / cnt;
  const NR = 72;
  const radii = [];
  const rayMax = Math.hypot(w, h);
  for (let k = 0; k < NR; k++) {
    const th = (k / NR) * Math.PI * 2;
    const cos = Math.cos(th), sin = Math.sin(th);
    let r = 0;
    for (let t = 1; t < rayMax; t += 1) {
      const x = Math.round(cx0 + cos * t), y = Math.round(cy0 + sin * t);
      if (x < 0 || y < 0 || x >= w || y >= h) break;
      if (bigMask[y * w + x]) r = t;
      else if (t > 3) break;
    }
    radii.push(r);
  }
  const rMean = radii.reduce((a, b) => a + b, 0) / NR;
  const rStd = Math.sqrt(radii.reduce((a, b) => a + (b - rMean) ** 2, 0) / NR);
  const cvR = rMean > 1 ? rStd / rMean : 0;
  const irr = clamp(0.8 * clamp(cvR / 0.30, 0, 1) + 0.2 * (1 - circularity), 0, 1);

  /* ---- statistik warna & tekstur ---- */
  let statN = 0, redSum = 0, lumInSum = 0, satSum = 0, whiteN = 0, edgeN = 0, hfSum = 0;
  const colorBins = new Float64Array(24); // 8 hue x 3 tingkat kecerahan
  let colorTotal = 0;

  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      if (!mask[i]) continue;
      statN++;
      redSum += R[i] - (G[i] + B[i]) / 2;
      lumInSum += L[i];

      const gx = (L[i - w + 1] + 2 * L[i + 1] + L[i + w + 1]) -
                 (L[i - w - 1] + 2 * L[i - 1] + L[i + w - 1]);
      const gy = (L[i + w - 1] + 2 * L[i + w] + L[i + w + 1]) -
                 (L[i - w - 1] + 2 * L[i - w] + L[i - w + 1]);
      if (Math.hypot(gx, gy) > 70) edgeN++;
      hfSum += Math.abs(4 * L[i] - L[i - 1] - L[i + 1] - L[i - w] - L[i + w]);

      const r = R[i] / 255, g = G[i] / 255, b = B[i] / 255;
      const mx = Math.max(r, g, b), mn = Math.min(r, g, b), df = mx - mn;
      const sat = mx > 0 ? df / mx : 0;
      satSum += sat;
      if (sat < 0.26 && L[i] > refLum + 8) whiteN++;

      /* warna: hanya di dalam lesi utama */
      if (bigMask[i]) {
        let hb = 7; // 7 = abu-abu / tanpa warna jelas
        if (df > 0.08) {
          let hue;
          if (mx === r) hue = ((g - b) / df) % 6;
          else if (mx === g) hue = (b - r) / df + 2;
          else hue = (r - g) / df + 4;
          hue *= 60;
          if (hue < 0) hue += 360;
          hb = Math.min(7, Math.floor(hue / 45));
        }
        const vb = mx < 0.36 ? 0 : mx < 0.62 ? 1 : 2;
        colorBins[hb * 3 + vb]++;
        colorTotal++;
      }
    }
  }
  const sn = Math.max(1, statN);

  let colorCount = 0;
  if (colorTotal > 20) {
    for (let k = 0; k < 24; k++) if (colorBins[k] / colorTotal > 0.08) colorCount++;
  }

  /* ---- ringkasan fitur ---- */
  const F = {
    areaFrac,
    areaBig: big ? big.area / n : 0,
    redness: redSum / sn - refRed,
    darkness: refLum - lumInSum / sn,
    satMean: satSum / sn,
    whiteFrac: whiteN / sn,
    edgeDensity: edgeN / sn,
    hf: hfSum / sn,
    colorCount: Math.max(1, colorCount),
    asym,
    irr,
    circularity,
    blobCount: blobs.length,
    blobCirc: blobs.length
      ? blobs.reduce((s, b) => s + Math.min(1, (4 * Math.PI * b.area) / Math.max(1, b.per * b.per)), 0) / blobs.length
      : 0,
  };

  /* ---- kualitas foto ---- */
  const issues = [];
  if (lapVar < 28) issues.push('Foto tampak kurang tajam / sedikit blur. Tahan kamera lebih stabil, lalu ketuk layar untuk memfokuskan.');
  if (brightness < 60) issues.push('Foto terlalu gelap. Ambil di tempat yang lebih terang atau dekatkan ke jendela.');
  if (brightness > 215) issues.push('Foto terlalu terang. Hindari lampu langsung atau kilat, lalu ambil ulang.');

  /* warna cahaya: kulit normalnya hangat (merah lebih tinggi dari biru).
     Selisih ekstrem menandakan lampu kuning atau cahaya kebiruan yang
     menggeser warna lesi, sehingga angka kemerahan ikut meleset. */
  const warm = ref.r - ref.b;
  if (warm > 125) issues.push('Cahaya tampak kekuningan. Pakai tombol "Kalibrasi cahaya" dengan kertas putih, atau memotret dekat jendela.');
  else if (warm < 5) issues.push('Cahaya tampak kebiruan / terlalu dingin. Pakai tombol "Kalibrasi cahaya" dengan kertas putih agar warna lesi tidak bergeser.');

  /* jarak kamera: area yang diperiksa terlalu kecil atau memenuhi seluruh foto */
  if (!fallbackCenter && areaFrac > 0.55) {
    issues.push('Area yang diperiksa hampir memenuhi seluruh foto. Mundurkan sedikit agar tepi lesi dan kulit sekitarnya ikut terlihat.');
  } else if (!fallbackCenter && areaFrac < 0.01) {
    issues.push('Lesi tampak kecil di dalam foto. Dekatkan kamera sampai area yang diperiksa mengisi sekitar sepertiga layar.');
  }

  /* saat kontras sangat rendah, citra tidak memberi batas lesi yang jelas.
     Bedakan dua kemungkinan: lesi memenuhi hampir seluruh foto (kontras tengah
     vs pinggir tinggi) atau lesi tidak menonjol / terlalu jauh (kontras rendah). */
  if (fallbackCenter) {
    if (fallbackContrast > 22) {
      issues.push('Lesi tampak memenuhi sebagian besar foto. Mundurkan sedikit (sekitar 15–20 cm) agar tepi lesi dan kulit di sekitarnya ikut terlihat.');
    } else {
      issues.push('Tidak ada area lesi yang menonjol di foto ini. Dekatkan kamera sampai lesi mengisi sekitar sepertiga layar dan berada di tengah foto.');
    }
  }

  /* =============================================================
     2. PENILAIAN KONDISI (skor aturan + alasan)
     ============================================================= */
  const g = areaFrac >= 0.003 ? 1 : 0;
  const C = [];

  /* 2.1 kulit tampak normal */
  {
    let sc = 0; const why = [];
    if (areaFrac < 0.008) { sc += 4; why.push('tidak ada area yang menyimpang jelas dari warna kulit'); }
    else if (areaFrac < 0.03) { sc += 2.5; why.push('area menyimpang sangat kecil'); }
    else if (areaFrac < 0.06) { sc += 1; why.push('lesi kecil dan terbatas'); }
    if (F.redness < 5) { sc += 1; why.push('tidak ada kemerahan berarti'); }
    if (F.irr < 0.45) { sc += 1; why.push('tepi area relatif halus'); }
    if (F.colorCount <= 1) { sc += 1; why.push('warna lesi seragam'); }
    C.push({ id: 'normal', name: 'Kulit tampak normal', max: 7, score: Math.min(sc, 7), why });
  }

  /* 2.2 jerawat */
  {
    let sc = 0; const why = [];
    const many = F.blobCount >= 4, few = F.blobCount >= 2 && F.blobCount < 4;
    if (many) { sc += 3; why.push(F.blobCount + ' bintil/bercak terpisah terdeteksi'); }
    else if (few) { sc += 1.5; why.push(F.blobCount + ' bercak terpisah terdeteksi'); }
    if (F.redness > 10) { sc += 2; why.push('kemerahan dominan pada area lesi'); }
    else if (F.redness > 5) sc += 1;
    if (many && F.blobCirc > 0.5) { sc += 1; why.push('bentuk bintil cenderung membulat'); }
    if (many && F.edgeDensity > 0.12) { sc += 1; why.push('tekstur permukaan tidak rata'); }
    C.push({ id: 'acne', name: 'Jerawat (acne vulgaris)', max: 7, score: Math.min(sc, 7) * g, why });
  }

  /* 2.3 eksim / dermatitis */
  {
    let sc = 0; const why = [];
    if (areaFrac > 0.12) { sc += 2; why.push('area menyimpang cukup luas'); }
    else if (areaFrac > 0.05) sc += 1;
    if (F.redness > 8) { sc += 2; why.push('kemerahan merata pada area luas'); }
    if (F.irr > 0.35) { sc += 2; why.push('batas lesi tidak tegas / menyebar'); }
    if (F.edgeDensity > 0.10 || F.hf > 24) { sc += 1; why.push('permukaan tampak kasar / bersisik'); }
    if (F.blobCount <= 2) { sc += 1; why.push('lesi menyatu, bukan bintil terpisah'); }
    C.push({ id: 'eczema', name: 'Eksim / dermatitis', max: 8, score: Math.min(sc, 8) * g, why });
  }

  /* 2.4 panu / tinea versikolor */
  {
    let sc = 0; const why = [];
    if (F.whiteFrac > 0.30) { sc += 3; why.push('bercak lebih pucat dari kulit sekitar'); }
    else if (F.whiteFrac > 0.12) { sc += 1.5; why.push('sebagian area tampak lebih pucat'); }
    if (F.redness < 5) { sc += 1; why.push('tanpa kemerahan berarti'); }
    if (F.satMean < 0.32) { sc += 1; why.push('warna lesi pudar / kusam'); }
    if (F.edgeDensity < 0.11) { sc += 1; why.push('permukaan relatif halus'); }
    if (areaFrac > 0.02) sc += 1;
    C.push({ id: 'tinea', name: 'Panu / tinea versikolor', max: 7, score: Math.min(sc, 7) * g, why });
  }

  /* 2.5 suspek nevus atipikal / melanoma (ABCDE) */
  {
    let sc = 0; const why = [];
    if (F.areaBig > 0.004) {
      if (F.irr > 0.50) { sc += 2; why.push('tepi lesi tidak beraturan'); }
      else if (F.irr > 0.38) { sc += 1; why.push('tepi lesi agak tidak rata'); }
      if (F.asym > 0.25) { sc += 2; why.push('bentuk asimetris'); }
      else if (F.asym > 0.16) sc += 1;
      if (F.colorCount >= 3) { sc += 2; why.push(F.colorCount + ' kelompok warna berbeda dalam satu lesi'); }
      else if (F.colorCount === 2) { sc += 1; why.push('dua kelompok warna berbeda dalam lesi'); }
      if (F.darkness > 12) { sc += 1; why.push('area lebih pekat/gelap dari kulit sekitar'); }
      if (F.areaBig > 0.05) { sc += 1; why.push('lesi menempati porsi besar frame'); }
    }
    C.push({ id: 'melanoma', name: 'Suspek nevus atipikal / melanoma', max: 8, score: Math.min(sc, 8), why, level: 'mendesak' });
  }

  /* 2.6 pigmentasi / bekas luka */
  {
    let sc = 0; const why = [];
    if (F.darkness > 6 && F.redness < 8) {
      sc += 2; why.push('area lebih gelap tanpa kemerahan');
      if (F.blobCount <= 3) { sc += 1; why.push('bercak terbatas / terlokalisasi'); }
      if (F.irr < 0.40) { sc += 1; why.push('tepi relatif rata'); }
      if (F.colorCount <= 2) { sc += 1; why.push('warna seragam'); }
      if (F.asym < 0.25) { sc += 1; why.push('bentuk simetris'); }
    }
    C.push({ id: 'pigment', name: 'Pigmentasi / bekas luka', max: 6, score: Math.min(sc, 6), why });
  }

  /* 2.7 bisul / furunkel (abses) — benjolan merah terpusat, menonjol */
  {
    let sc = 0; const why = [];
    if (F.blobCount <= 3 && F.areaFrac > 0.008) { sc += 1; why.push('bercak terpusat dengan jumlah sedikit'); }
    if (F.redness > 14) { sc += 2.5; why.push('kemerahan kuat pada area lesi'); }
    else if (F.redness > 9) { sc += 1.5; why.push('kemerahan nyata pada area lesi'); }
    if (F.hf > 28) { sc += 1.5; why.push('permukaan tampak menonjol / tidak rata'); }
    else if (F.hf > 18) { sc += 1; why.push('permukaan agak tidak rata'); }
    if (F.blobCirc > 0.45) { sc += 1; why.push('bentuk bintil membulat'); }
    if (F.darkness > 8) { sc += 1; why.push('bagian tengah area lebih pekat'); }
    if (F.areaFrac > 0.18) { sc -= 1.5; why.push('area menyebar luas, kurang khas bisul tunggal'); }
    C.push({ id: 'bisul', name: 'Bisul / furunkel (abses)', max: 8, score: Math.min(Math.max(0, sc), 8) * g, why });
  }

  /* 2.8 kudis / skabies — banyak titik kecil tersebar, tepi tidak rata */
  {
    let sc = 0; const why = [];
    if (F.blobCount >= 5) { sc += 2.5; why.push(F.blobCount + ' titik/garis kecil tersebar'); }
    else if (F.blobCount >= 3) { sc += 1.5; why.push(F.blobCount + ' titik kecil tersebar'); }
    if (F.redness > 6) { sc += 1.5; why.push('titik-titik kemerahan'); }
    if (F.irr > 0.45) { sc += 1.5; why.push('tepi area tidak rata (mirip terowongan/garukan)'); }
    if (F.blobCirc > 0 && F.blobCirc < 0.45) { sc += 1; why.push('bentuk bintil tidak membulat'); }
    if (F.edgeDensity > 0.12) { sc += 1; why.push('permukaan tampak kasar'); }
    C.push({ id: 'kudis', name: 'Kudis / skabies', max: 7.5, score: Math.min(sc, 7.5) * g, why });
  }

  /* 2.9 ruam gatal / biduran — area luas, bentol berbatas relatif halus */
  {
    let sc = 0; const why = [];
    if (F.areaFrac > 0.10) { sc += 2; why.push('ruam menutupi area cukup luas'); }
    else if (F.areaFrac > 0.05) { sc += 1; why.push('ruam menyebar di beberapa area'); }
    if (F.redness > 7 && F.redness < 20) { sc += 1.5; why.push('kemerahan sedang, bukan titik pekat'); }
    if (F.irr < 0.45) { sc += 1.5; why.push('batas bentol relatif halus'); }
    if (F.edgeDensity < 0.10 && F.hf < 22) { sc += 1; why.push('permukaan relatif rata (bukan bersisik)'); }
    if (F.blobCount >= 3) { sc += 1; why.push('beberapa bentol terpisah'); }
    C.push({ id: 'gatal', name: 'Ruam gatal / biduran (urtikaria)', max: 7, score: Math.min(sc, 7) * g, why });
  }

  C.forEach((c) => { c.ratio = c.score / c.max; });
  const sorted = C.slice().sort((a, b) => b.ratio - a.ratio);
  const melanoma = C.find((c) => c.id === 'melanoma');

  /* keselamatan: temuan melanoma yang cukup kuat tidak boleh kalah skor */
  let top = sorted[0];
  if (melanoma.ratio >= 0.6 && top.id !== 'melanoma') top = melanoma;

  /* ---- kesimpulan ---- */
  let level, headline, summary;
  if (top.id === 'melanoma') {
    level = 'mendesak';
    headline = 'Perlu segera diperiksa dokter kulit';
    summary = 'Pola citra menunjukkan ciri yang perlu diperiksa langsung oleh tenaga kesehatan: ' +
      (melanoma.why.slice(0, 2).join(', ') || 'perubahan warna dan bentuk') + '.';
  } else if (top.id === 'normal') {
    level = 'aman';
    headline = 'Tidak ada lesi mencolok';
    summary = 'Tidak ditemukan area yang menyimpang jauh dari warna kulit sekitarnya pada foto ini.';
  } else if (top.ratio >= 0.6) {
    /* bisul dan kudis biasanya perlu obat dari dokter: ditandai merah */
    level = (top.id === 'bisul' || top.id === 'kudis') ? 'rujuk' : 'perhatian';
    headline = top.name;
    summary = 'Ciri citra paling cocok dengan ' + top.name.toLowerCase() + '.';
  } else {
    level = 'aman';
    headline = 'Ciri tidak spesifik';
    summary = 'Tidak ada pola yang cukup kuat untuk mengarah ke satu kondisi. Coba foto ulang dengan pencahayaan lebih baik.';
  }

  /* ---- saran tindakan ---- */
  const ADVICE = {
    normal: [
      'Jaga kulit tetap bersih dan lembap; gunakan tabir surya saat beraktivitas di luar.',
      'Tetap pantau jika muncul bercak baru, gatal, atau perubahan warna.',
    ],
    acne: [
      'Cuci muka 2× sehari dengan pembersih lembut, hindari mengorek bintil.',
      'Hindari produk berminyak/komedogenik dan jangan berbagi handuk.',
      'Jika tidak membaik dalam 4–6 minggu atau bernanah, konsultasi ke dokter.',
    ],
    eczema: [
      'Hindari sabun keras, air panas, dan pemicu gatal (debu, bulu, deterjen).',
      'Gunakan pelembap tanpa pewangi sesering mungkin.',
      'Jika menyebar, berair, atau terasa sangat gatal, periksa ke dokter.',
    ],
    tinea: [
      'Jaga area tetap kering, hindari lembap dan panas berlebih.',
      'Jangan berbagi handuk atau pakaian; cuci pakaian dengan air panas.',
      'Obat antijamur biasanya diperlukan; konsultasi ke apoteker atau dokter.',
    ],
    melanoma: [
      'Segera periksakan lesi ke dokter kulit (idealnya dengan dermoskopi).',
      'Jangan digaruk, dipencet, atau diobati sendiri.',
      'Catat perubahan: kapan muncul, apakah membesar, berdarah, atau terasa gatal.',
    ],
    pigment: [
      'Bekas luka/pigmentasi umumnya memudar sendiri dalam beberapa bulan.',
      'Lindungi dari sinar matahari agar tidak makin gelap.',
      'Jika bercak makin lebar atau berubah warna, periksakan ke dokter.',
    ],
    bisul: [
      'Kompres hangat 10–15 menit beberapa kali sehari; jangan dipencet atau ditusuk sendiri.',
      'Jaga area tetap bersih dan kering, tutup dengan kasa bersih bila berair.',
      'Jika terasa sangat nyeri, makin membesar, disertai demam, atau muncul garis merah menjalar, segera ke dokter.',
    ],
    kudis: [
      'Gatal hebat yang memburuk malam hari disertai bintil kecil di sela jari, pergelangan, atau lipatan kulit perlu diperiksa dokter.',
      'Cuci pakaian, seprai, dan handuk dengan air panas; anggota keluarga serumah biasanya perlu diobati bersamaan.',
      'Jangan berbagi handuk atau pakaian, dan hindari menggaruk agar tidak infeksi.',
    ],
    gatal: [
      'Hindari pemicunya (debu, bulu, makanan tertentu, deterjen) dan jangan menggaruk.',
      'Kompres dingin dan pelembap tanpa pewangi bisa meredakan gatal.',
      'Jika bentol menetap lebih dari beberapa hari, disertai sesak napas atau bengkak wajah/bibir, segera ke dokter.',
    ],
  };

  /* ---- checklist ABCDE untuk lesi berpigmen ---- */
  const abcde = [
    {
      key: 'A', title: 'Asimetri', warn: F.asym > 0.25,
      text: 'Skor asimetri ' + pct(F.asym) + '/100 — ' +
        (F.asym > 0.25 ? 'bentuk tidak simetris.' : 'bentuk relatif simetris.'),
    },
    {
      key: 'B', title: 'Batas (border)', warn: F.irr > 0.45,
      text: 'Skor ketidakteraturan tepi ' + pct(F.irr) + '/100 — ' +
        (F.irr > 0.45 ? 'tepi tidak beraturan.' : 'tepi relatif rata.'),
    },
    {
      key: 'C', title: 'Warna', warn: F.colorCount >= 3,
      text: F.colorCount >= 3
        ? F.colorCount + ' kelompok warna berbeda dalam lesi.'
        : Math.max(1, F.colorCount) + ' kelompok warna dominan.',
    },
    {
      key: 'D', title: 'Diameter', warn: F.areaBig > 0.08,
      text: 'Lesi menempati ±' + pct(F.areaBig) + '% luas frame. Ukur ukuran nyata dengan penggaris; > 6 mm perlu diwaspadai.',
    },
    {
      key: 'E', title: 'Evolusi', warn: false,
      text: 'Perubahan ukuran, warna, atau bentuk dalam beberapa minggu — hanya bisa dinilai dari riwayat, bukan dari satu foto.',
    },
  ];

  return {
    mask, features: F, conditions: sorted, top, level, headline, summary,
    advice: ADVICE[top.id] || [], abcde, issues,
  };
}
