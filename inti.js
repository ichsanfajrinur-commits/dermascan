'use strict';

/* =============================================================
   DermaScan — pengolahan citra kulit (rule-based)
   Alur: foto -> kanvas 384 px -> ekstraksi fitur -> skor kondisi
   ============================================================= */

const MAX_DIM = 384;
const $ = (id) => document.getElementById(id);

const state = { imageData: null, mask: null, result: null, view: 'foto', hatch: 'sedang' };

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const pct = (v) => Math.round(v * 100);

/* ---------------- bootstrap ---------------- */

document.addEventListener('DOMContentLoaded', () => {
  const drop = $('drop');
  const file = $('file');

  drop.addEventListener('click', () => file.click());
  drop.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); file.click(); }
  });
  file.addEventListener('change', () => {
    const f = file.files && file.files[0];
    if (f) handleFile(f);
  });
  ['dragenter', 'dragover'].forEach((t) =>
    drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach((t) =>
    drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.remove('over'); }));
  drop.addEventListener('drop', (e) => {
    const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (f) handleFile(f);
  });

  $('showMask').addEventListener('change', drawPreview);

  /* mode tampilan: foto / ronsen / arsir */
  const tabs = Array.from(document.querySelectorAll('.vtab'));
  tabs.forEach((btn) => {
    btn.addEventListener('click', () => {
      state.view = btn.dataset.view || 'foto';
      tabs.forEach((b) => b.classList.toggle('active', b === btn));
      const ctl = $('hatchCtl');
      if (ctl) ctl.hidden = state.view !== 'arsir';
      drawPreview();
    });
  });

  /* kerapatan garis mode arsir: renggang / sedang / rapat / sangat rapat */
  const hatchSel = $('hatchDensity');
  if (hatchSel) {
    state.hatch = hatchSel.value || 'sedang';
    hatchSel.addEventListener('change', () => {
      state.hatch = hatchSel.value || 'sedang';
      drawPreview();
    });
  }

  $('openCam').addEventListener('click', () => safeOpenCamera());

  /* kamera bawaan HP: memakai aplikasi kamera sistem, tidak butuh izin situs */
  const nativeCam = $('nativeCam');
  if (nativeCam) {
    nativeCam.addEventListener('change', () => {
      const f = nativeCam.files && nativeCam.files[0];
      if (f) handleFile(f);
      nativeCam.value = '';
    });
  }
  $('closeCam').addEventListener('click', closeCamera);
  $('shoot').addEventListener('click', shootPhoto);
  $('switchCam').addEventListener('click', () => {
    safeOpenCamera(camFacing === 'user' ? 'environment' : 'user');
  });

  /* kembali dari aplikasi lain / layar terkunci: hidupkan ulang kamera */
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    const panel = $('camPanel');
    if (!panel || panel.hidden) return;
    const live = camStream && camStream.getTracks().some((t) => t.readyState === 'live');
    if (!live) safeOpenCamera();
  });

  window.addEventListener('pagehide', closeCamera);

  renderTracker();
});

/* ---------------- input foto ---------------- */

async function handleFile(f) {
  if (!f.type || !f.type.startsWith('image/')) return;
  let bmp = null;
  try {
    bmp = await createImageBitmap(f, { imageOrientation: 'from-image' });
  } catch (err) {
    bmp = await loadImageEl(f);
  }
  processSource(bmp, f.name || 'foto');
  if (bmp.close) bmp.close();
}

/* jalankan analisis untuk sumber gambar apa pun: file, kamera, atau kanvas */
function processSource(src, name) {
  const scale = Math.min(1, MAX_DIM / Math.max(src.width, src.height));
  const w = Math.max(1, Math.round(src.width * scale));
  const h = Math.max(1, Math.round(src.height * scale));

  const canvas = $('preview');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(src, 0, 0, w, h);
  const img = ctx.getImageData(0, 0, w, h);

  state.imageData = img;
  const res = analyze(img);
  state.mask = res.mask;
  state.result = res;

  $('filename').textContent = name;
  $('stage').hidden = false;
  $('showMask').checked = true;
  drawPreview();
  renderResult(res);
}

/* ---------------- kamera langsung ---------------- */

let camStream = null;
let camFacing = 'environment';

function setCamStatus(text) {
  const el = $('camStatus');
  if (el) el.textContent = text;
}

/* tunggu sampai video benar-benar punya gambar — penyebab paling umum pratinjau hitam */
function waitForVideo(video) {
  return new Promise((resolve) => {
    let done = false;
    let timer = null;
    const finish = (ok) => {
      if (done) return;
      done = true;
      if (timer) clearTimeout(timer);
      video.removeEventListener('loadeddata', onData);
      video.removeEventListener('canplay', onData);
      resolve(ok);
    };
    const onData = () => finish(video.videoWidth > 0 && video.videoHeight > 0);

    if (video.readyState >= 2 && video.videoWidth > 0) { finish(true); return; }
    video.addEventListener('loadeddata', onData);
    video.addEventListener('canplay', onData);
    timer = setTimeout(() => finish(video.videoWidth > 0), 7000);

    const p = video.play();
    if (p && typeof p.catch === 'function') p.catch(() => finish(false));
  });
}

async function openCamera(facing) {
  if (facing === 'user' || facing === 'environment') camFacing = facing;

  /* halaman versi lama dari cache bisa kehilangan elemen kamera:
     beri penjelasan, jangan diam tanpa reaksi */
  const needed = ['camError', 'camPanel', 'camVideo', 'shoot', 'camStatus'];
  const missing = needed.filter((id) => !$(id));
  if (missing.length) {
    showCamError('Halaman ini tampaknya versi lama (bagian kamera tidak ditemukan). Muat ulang halaman: tarik ke bawah untuk refresh, atau tutup tab lalu buka tautannya lagi.');
    return;
  }

  const panel = $('camPanel');
  const video = $('camVideo');
  const errBox = $('camError');
  errBox.hidden = true;
  errBox.innerHTML = '';

  if (window.isSecureContext === false) {
    showCamError('Halaman ini dibuka lewat alamat http (tidak aman). Safari/Chrome di HP hanya mengizinkan kamera pada alamat https. Buka tautan https dari panel pratinjau, atau pakai tombol "Kamera bawaan HP".');
    return;
  }

  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    showCamError('Peramban ini tidak menyediakan akses kamera langsung (bisa karena browser di dalam aplikasi lain, mode hemat data, atau versi lama). Pakai tombol "Kamera bawaan HP", atau unggah file foto.');
    return;
  }

  releaseCamera();
  panel.hidden = false;
  setCamStatus('Menyiapkan kamera…');
  $('shoot').disabled = true;

  /* sebagian HP dan laptop menolak kombinasi resolusi/facingMode tertentu:
     coba bertahap, dari yang paling ideal sampai paling sederhana */
  const got = await openStream(camFacing);
  camStream = got.stream;

  if (!camStream) {
    panel.hidden = true;
    showCamError(camErrorMessage(got.err, got.cams), got.err);
    return;
  }

  const track = camStream.getVideoTracks()[0];
  if (track) {
    track.addEventListener('ended', onCameraEnded);
    const s = track.getSettings ? track.getSettings() : {};
    if (s.facingMode === 'user' || s.facingMode === 'environment') camFacing = s.facingMode;
  }

  /* kamera depan ditampilkan bercermin, seperti cermin biasa */
  video.style.transform = camFacing === 'user' ? 'scaleX(-1)' : 'none';
  video.srcObject = camStream;
  /* iOS kadang menahan pemutaran sampai ada ketukan */
  video.onclick = () => { video.play().catch(() => {}); };

  const ok = await waitForVideo(video);
  $('shoot').disabled = !ok;
  if (ok) {
    /* laptop biasanya tidak melaporkan facingMode: jangan tulis "kamera belakang" */
    const settings = (camStream.getVideoTracks()[0] || {}).getSettings ? camStream.getVideoTracks()[0].getSettings() : {};
    const side = settings.facingMode === 'user' ? 'Kamera depan'
      : settings.facingMode === 'environment' ? 'Kamera belakang'
      : 'Kamera';
    setCamStatus(side + ' aktif');
  } else {
    setCamStatus('Kamera terbuka, gambar belum muncul');
    showCamError('Kamera terbuka tetapi gambarnya belum muncul. Tekan "Nyalakan lagi"; kalau tetap begitu, tutup aplikasi lain yang sedang memakai kamera lalu coba lagi.');
  }
}

function onCameraEnded() {
  camStream = null;
  setCamStatus('Kamera berhenti');
  const shutter = $('shoot');
  if (shutter) shutter.disabled = true;
  showCamError('Kamera berhenti — biasanya karena layar terkunci, pindah aplikasi, atau kamera diambil aplikasi lain. Tekan "Nyalakan lagi" untuk melanjutkan.');
}

function releaseCamera() {
  if (camStream) {
    camStream.getTracks().forEach((t) => t.stop());
    camStream = null;
  }
}

/* daftar kamera yang dikenali peramban (label bisa kosong sebelum izin diberikan) */
async function listCameras() {
  try {
    if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return [];
    const list = await navigator.mediaDevices.enumerateDevices();
    return list.filter((d) => d.kind === 'videoinput');
  } catch (err) {
    return [];
  }
}

/* buka kamera bertahap: sesuai arah kamera, lalu per kamera yang terdeteksi,
   terakhir permintaan paling sederhana. Ini yang membuat laptop yang menolak
   facingMode tetap bisa membuka kameranya. */
async function openStream(facing) {
  const cams = await listCameras();
  const size = { width: { ideal: 1280 }, height: { ideal: 960 } };
  const attempts = [
    { audio: false, video: { facingMode: { ideal: facing }, ...size } },
    { audio: false, video: { facingMode: facing } },
  ];
  cams.forEach((cam) => {
    if (cam.deviceId) attempts.push({ audio: false, video: { deviceId: { exact: cam.deviceId }, ...size } });
    if (cam.deviceId) attempts.push({ audio: false, video: { deviceId: { exact: cam.deviceId } } });
  });
  attempts.push({ audio: false, video: true });

  let lastErr = null;
  for (const constraints of attempts) {
    try {
      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      return { stream, err: null, cams };
    } catch (err) {
      lastErr = err;
      if (err && (err.name === 'NotAllowedError' || err.name === 'SecurityError')) break;
    }
  }
  return { stream: null, err: lastErr, cams };
}

function camErrorMessage(err, cams) {
  const name = (err && err.name) || '';
  const count = Array.isArray(cams) ? cams.length : 0;

  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return 'Izin kamera belum diberikan. Di laptop: ketuk ikon kamera (atau gembok) di ujung alamat situs, pilih "Izinkan", lalu muat ulang halaman. Di HP: izinkan kamera saat permintaannya muncul.';
  }
  if (name === 'NotReadableError' || name === 'AbortError' || name === 'TrackStartError') {
    return 'Kamera sedang dipakai program lain. Tutup aplikasi yang memakai kamera (Zoom, Teams, Google Meet, atau aplikasi kamera), lalu tekan "Nyalakan lagi".';
  }
  if (name === 'OverconstrainedError' || name === 'ConstraintNotSatisfiedError') {
    return 'Kamera menolak pengaturan gambar yang diminta. Tutup lalu buka lagi tombol kamera, atau pakai unggah foto dari galeri.';
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return count > 0
      ? 'Kamera terdeteksi (' + count + ' kamera) tetapi tidak bisa dibuka. Biasanya karena kamera dimatikan lewat tombol privasi/Fn di laptop, atau izinnya diblokir sistem (Windows: Privasi & keamanan → Kamera; macOS: Pengaturan Sistem → Privasi & Keamanan → Kamera). Setelah diizinkan, muat ulang halaman lalu coba lagi.'
      : 'Perangkat ini tidak mendeteksi kamera. Sebagian laptop punya tombol penutup kamera; pastikan kamera menyala. Atau pakai tombol "Kamera bawaan HP" / unggah foto dari galeri.';
  }
  if (name === 'TypeError') {
    return 'Peramban menolak permintaan kamera dari halaman ini. Pastikan halaman dibuka langsung di peramban (bukan di dalam aplikasi lain) lewat alamat https, lalu coba lagi.';
  }
  return 'Kamera tidak dapat dibuka' + (name ? ' (' + name + ')' : '') + '. Pastikan halaman diakses lewat https dan izin kamera sudah diberikan, atau pakai unggah foto.';
}

function closeCamera() {
  releaseCamera();
  const video = $('camVideo');
  if (video) video.srcObject = null;
  const panel = $('camPanel');
  if (panel) panel.hidden = true;
}

function shootPhoto() {
  const video = $('camVideo');
  if (!video || !video.videoWidth || !video.videoHeight) {
    showCamError('Gambar kamera belum siap. Tunggu sebentar lalu tekan tombol jepret lagi.');
    return;
  }

  const frame = document.createElement('canvas');
  frame.width = video.videoWidth;
  frame.height = video.videoHeight;
  const fctx = frame.getContext('2d');
  /* samakan dengan pratinjau: kamera depan dibalik seperti cermin */
  if (camFacing === 'user') {
    fctx.translate(frame.width, 0);
    fctx.scale(-1, 1);
  }
  fctx.drawImage(video, 0, 0, frame.width, frame.height);

  const stamp = new Date();
  const name = 'kamera-' + String(stamp.getHours()).padStart(2, '0') +
    String(stamp.getMinutes()).padStart(2, '0') + String(stamp.getSeconds()).padStart(2, '0') + '.png';

  closeCamera();
  $('camError').hidden = true;
  processSource(frame, name);
}

function showCamError(msg, err) {
  const box = $('camError');
  if (!box) { window.alert(String(msg).replace(/<[^>]+>/g, ' ')); return; }
  box.innerHTML = '<b>Kamera tidak aktif</b>' + msg +
    ' <button type="button" class="link-btn" id="camRetry">Nyalakan lagi</button>' +
    techNote(err);
  box.hidden = false;
  const retry = $('camRetry');
  if (retry) retry.addEventListener('click', () => safeOpenCamera());
}

/* ringkasan teknis singkat agar penyebab mudah dikenali */
function techNote(err) {
  const ua = navigator.userAgent || '';
  const device = /iPhone|iPad|iPod/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : 'Desktop';
  const md = navigator.mediaDevices && navigator.mediaDevices.getUserMedia ? 'ada' : 'tidak ada';
  const name = err && err.name ? err.name : '';
  return '<span class="tech">Diagnosa: ' + device +
    ' · protokol ' + location.protocol.replace(':', '') +
    ' · aman=' + (window.isSecureContext ? 'ya' : 'tidak') +
    ' · akses kamera=' + md +
    (name ? ' · galat=' + name : '') + '</span>';
}

/* pembungkus: kesalahan apa pun tetap tampil sebagai pesan, bukan tombol diam */
function safeOpenCamera(facing) {
  try {
    const p = openCamera(facing);
    if (p && typeof p.catch === 'function') {
      p.catch((err) => showCamError('Terjadi kesalahan saat membuka kamera: ' +
        ((err && err.message) || err) + '.', err));
    }
  } catch (err) {
    showCamError('Terjadi kesalahan saat membuka kamera: ' + ((err && err.message) || err) + '.', err);
  }
}

function loadImageEl(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = reject;
    img.src = url;
  });
}

function drawPreview() {
  if (!state.imageData) return;
  const canvas = $('preview');
  const ctx = canvas.getContext('2d');
  const w = canvas.width, h = canvas.height;

  /* mode tampilan hanya mengubah cara gambar ditampilkan;
     perhitungan skor selalu memakai foto asli */
  const mode = state.view || 'foto';
  const px = mode === 'foto'
    ? new Uint8ClampedArray(state.imageData.data)
    : renderMode(state.imageData, mode, state.hatch);

  if ($('showMask').checked && state.mask) {
    for (let i = 0; i < w * h; i++) {
      if (!state.mask[i]) continue;
      const o = i * 4;
      px[o]     = px[o] * 0.35;
      px[o + 1] = px[o + 1] * 0.55 + 95;
      px[o + 2] = px[o + 2] * 0.35 + 180;
    }
  }

  ctx.putImageData(new ImageData(px, w, h), 0, 0);
}

/* ---------------- mode tampilan hitam-putih ----------------
   ronsen : grayscale kontras tinggi + posterisasi (seperti foto rontgen)
   arsir  : hitam-putih dengan garis arsiran; makin gelap makin rapat
   ------------------------------------------------------------ */
/* pengali jarak antar garis arsir: makin kecil, makin rapat */
const HATCH_SCALE = { renggang: 1.8, sedang: 1, rapat: 0.65, 'sangat-rapat': 0.45 };

function renderMode(img, mode, hatch) {
  const w = img.width, h = img.height, src = img.data, n = w * h;
  const k = HATCH_SCALE[hatch] || 1;
  const L = new Float32Array(n);
  const hist = new Uint32Array(256);

  for (let i = 0; i < n; i++) {
    const o = i << 2;
    const l = 0.299 * src[o] + 0.587 * src[o + 1] + 0.114 * src[o + 2];
    L[i] = l;
    hist[l | 0]++;
  }

  /* rentang kontras 2%-98% agar gambar tidak terlihat rata */
  let acc = 0, lo = 0, hi = 255;
  for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= n * 0.02) { lo = v; break; } }
  acc = 0;
  for (let v = 255; v >= 0; v--) { acc += hist[v]; if (acc >= n * 0.02) { hi = v; break; } }
  if (hi - lo < 12) { lo = Math.max(0, lo - 6); hi = Math.min(255, hi + 6); }
  const span = Math.max(1, hi - lo);

  const out = new Uint8ClampedArray(n * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const norm = clamp((L[i] - lo) / span, 0, 1);
      let v;

      if (mode === 'ronsen') {
        /* dibalik: bagian terang jadi gelap, lalu 5 tingkat abu */
        v = Math.round(Math.round((1 - norm) * 4) * 63.75);
      } else {
        const d = 1 - norm;             // 0 = terang, 1 = gelap
        if (d < 0.10) v = 255;          // area terang: putih bersih
        else if (d > 0.88) v = 10;      // area sangat gelap: hampir hitam penuh
        else {
          const s1 = Math.max(2, Math.round((2 + 9 * (1 - d)) * k));
          const line1 = (x + y) % s1 === 0;
          const s2 = s1 + 3;
          const line2 = (((x - y) % s2) + s2) % s2 === 0;
          v = line1 || (d > 0.55 && line2) ? 10 : 255;
        }
      }

      const o = i << 2;
      out[o] = v; out[o + 1] = v; out[o + 2] = v; out[o + 3] = 255;
    }
  }
  return out;
}
