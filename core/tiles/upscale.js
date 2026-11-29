// Увеличение малых текстур без Photoshop (решение Вита 29.11.2026: из сравнения выбран вариант C — модель SwinIR).
// Модель увеличивает в 2 раза и не дорисовывает новых деталей; дальше картинка точно доводится до нормы.
// Работает на компьютере, без интернета: на видеокарте (DirectML) или, если не вышло, на процессоре.
// Картинка режется на кусочки 128×128 с нахлёстом, чтобы не было швов.
'use strict';
const fs = require('fs');
const path = require('path');

const TILE = 128; const OVER = 16; const SCALE = 2;
let session = null; let loading = null; let ortError = '';

/** Где лежит модель: рядом с программой (resources\models) или в исходниках (при запуске из исходников) */
function modelPath() {
  const cands = [];
  if (process.resourcesPath) cands.push(path.join(process.resourcesPath, 'models', 'swinir-x2.onnx'));
  cands.push(path.join(__dirname, '..', '..', 'models', 'swinir-x2.onnx'));
  return cands.find((p) => fs.existsSync(p)) || null;
}

async function open() {
  if (session) return session;
  if (loading) return loading;
  loading = (async () => {
    const file = modelPath(); if (!file) throw new Error('не найден файл модели увеличения (models\\swinir-x2.onnx)');
    const ort = require('onnxruntime-node');
    const tries = process.platform === 'win32' ? [['dml', 'cpu'], ['cpu']] : [['cpu']];
    let last;
    for (const ep of tries) {
      try { session = await ort.InferenceSession.create(file, { executionProviders: ep, graphOptimizationLevel: 'all' }); session.ep = ep[0]; session.ort = ort; return session; } catch (e) { last = e; }
    }
    throw last;
  })().catch((e) => { ortError = String(e.message || e).split('\n')[0]; loading = null; throw e; });
  return loading;
}

/** Вес для плавного сшивания: к краям кусочка (в нахлёсте) — меньше */
function ramp(i, n, lo, hi) {
  let w = 1;
  if (lo && i < OVER * SCALE) w = Math.min(w, (i + 0.5) / (OVER * SCALE));
  if (hi && i >= n - OVER * SCALE) w = Math.min(w, (n - i - 0.5) / (OVER * SCALE));
  return w;
}

/** Увеличить в 2 раза: rgb — Float32 HWC (0..1), возвращает Float32 HWC вдвое больше */
async function x2(rgb, W, H, onTile) {
  const s = await open(); const ort = s.ort;
  const OW = W * SCALE; const OH = H * SCALE;
  const acc = new Float32Array(OW * OH * 3); const wsum = new Float32Array(OW * OH);
  const step = TILE - OVER;
  const xs = []; for (let x = 0; ; x += step) { const x0 = Math.min(x, Math.max(0, W - TILE)); xs.push(x0); if (x0 + TILE >= W) break; }
  const ys = []; for (let y = 0; ; y += step) { const y0 = Math.min(y, Math.max(0, H - TILE)); ys.push(y0); if (y0 + TILE >= H) break; }
  const total = xs.length * ys.length; let done = 0;
  const inp = new Float32Array(3 * TILE * TILE);
  for (const y0 of ys) for (const x0 of xs) {
    // кусочек 128×128 (если картинка меньше — края отражаются)
    for (let ty = 0; ty < TILE; ty++) {
      let sy = y0 + ty; if (sy >= H) sy = Math.max(0, 2 * H - sy - 2);
      for (let tx = 0; tx < TILE; tx++) {
        let sx = x0 + tx; if (sx >= W) sx = Math.max(0, 2 * W - sx - 2);
        const si = (sy * W + sx) * 3; const ti = ty * TILE + tx;
        inp[ti] = rgb[si]; inp[TILE * TILE + ti] = rgb[si + 1]; inp[2 * TILE * TILE + ti] = rgb[si + 2];
      }
    }
    const res = await s.run({ [s.inputNames[0]]: new ort.Tensor('float32', inp, [1, 3, TILE, TILE]) });
    const out = res[s.outputNames[0]].data; const T2 = TILE * SCALE;
    const vw = Math.min(TILE, W - x0) * SCALE; const vh = Math.min(TILE, H - y0) * SCALE;
    for (let ty = 0; ty < vh; ty++) {
      const wy = ramp(ty, vh, y0 > 0, y0 + TILE < H);
      for (let tx = 0; tx < vw; tx++) {
        const w = wy * ramp(tx, vw, x0 > 0, x0 + TILE < W);
        const oi = (y0 * SCALE + ty) * OW + x0 * SCALE + tx; const ti = ty * T2 + tx;
        acc[oi * 3] += out[ti] * w; acc[oi * 3 + 1] += out[T2 * T2 + ti] * w; acc[oi * 3 + 2] += out[2 * T2 * T2 + ti] * w; wsum[oi] += w;
      }
    }
    done++; if (onTile) onTile(done, total);
  }
  for (let i = 0; i < wsum.length; i++) { const w = wsum[i] || 1; acc[i * 3] /= w; acc[i * 3 + 1] /= w; acc[i * 3 + 2] /= w; }
  return { rgb: acc, W: OW, H: OH };
}

/**
 * Увеличить текстуру src до nw×nh и записать JPG в dest (dest не должен существовать).
 * Цветовой профиль исходника сохраняется, плотность 100 dpi, служебные данные убраны.
 * onProgress(доля 0..1) — для показа хода работы.
 */
async function upscale(src, dest, nw, nh, onProgress) {
  const sharp = require('sharp'); const images = require('./images');
  const srcBuf = fs.readFileSync(src);
  const { data, info } = await sharp(srcBuf, { failOn: 'none' }).rotate().removeAlpha().toColourspace('srgb').raw().toBuffer({ resolveWithObject: true });
  let W = info.width; let H = info.height;
  let rgb = new Float32Array(W * H * 3); for (let i = 0; i < rgb.length; i++) rgb[i] = data[i] / 255;
  const passes = Math.max(1, Math.ceil(Math.log2(Math.max(nw / W, nh / H)) - 1e-9));
  for (let p = 0; p < passes; p++) {
    const r = await x2(rgb, W, H, onProgress && ((d, t) => onProgress((p + d / t) / passes)));
    rgb = r.rgb; W = r.W; H = r.H;
  }
  const u8 = Buffer.alloc(rgb.length); for (let i = 0; i < rgb.length; i++) u8[i] = Math.max(0, Math.min(255, Math.round(rgb[i] * 255)));
  // цвета уже переведены в sRGB; если у исходника был профиль — пишем профиль sRGB, чтобы цвета читались так же
  let out = sharp(u8, { raw: { width: W, height: H, channels: 3 } }).resize(nw, nh, { fit: 'fill', kernel: 'lanczos3' });
  if (images.jpegIcc(srcBuf).length) out = out.withIccProfile('srgb');
  const jpg = await out.jpeg({ quality: 95, chromaSubsampling: '4:4:4' }).toBuffer();
  const clean = images.jpegClean(jpg, 100);
  fs.writeFileSync(dest, clean.buf || jpg, { flag: 'wx' });
  return { passes, ep: session && session.ep };
}

module.exports = { upscale, available: () => !!modelPath(), modelPath, error: () => ortError };
