// Картинки для Katalog_optimize (правила 29.11.2026, раздел 6 и 7).
// Оптимизация JPG без потери качества: картинка не пересжимается, меняются только служебные блоки файла —
// убираются EXIF, XMP, данные Photoshop, миниатюры, комментарии и прочие APP-блоки;
// остаются цветовой профиль ICC, блок Adobe, таблицы. Плотность во ВСЕХ JPG — 72 dpi (решение Вита 01.12.2026),
// JFIF создаём и тогда, когда есть блок Adobe (Photoshop JFIF не пишет); не создаём только для CMYK (Adobe transform 0 / 2). EXIF с поворотом — файл не чистим (иначе фото ляжет боком).
// PNG, TIF, PSD — кладутся как есть. Исходный файл не трогаем.
'use strict';
const fs = require('fs');
const path = require('path');

let lib; let libError = '';
function sharp() {
  if (lib === undefined) { try { lib = require('sharp'); lib.cache(false); } catch (e) { lib = null; libError = String(e.message || e).split('\n')[0]; } }
  return lib;
}

/** Поворот из EXIF (1 — обычный) */
function exifOrientation(seg) {
  const t = seg.subarray(10); if (t.length < 8) return 1;
  const le = t.toString('latin1', 0, 2) === 'II';
  const u16 = (o) => (t.length >= o + 2 ? (le ? t.readUInt16LE(o) : t.readUInt16BE(o)) : 0);
  const u32 = (o) => (t.length >= o + 4 ? (le ? t.readUInt32LE(o) : t.readUInt32BE(o)) : 0);
  const ifd = u32(4); const n = u16(ifd);
  for (let i = 0; i < n && i < 200; i++) { const e = ifd + 2 + i * 12; if (u16(e) === 0x0112) return u16(e + 8) || 1; }
  return 1;
}

/**
 * Очистка JPEG без пережатия — тот же разбор, что jpegClean() в gt-files.php.
 * dpi > 0 — записать плотность (в JFIF; если его нет и нет блока Adobe — создать).
 * Возвращает { buf } или { why: 'rotated' | 'notjpeg' | 'broken' }.
 */
function jpegClean(d, dpi) {
  if (d.length < 4 || d[0] !== 0xff || d[1] !== 0xd8) return { why: 'notjpeg' };
  const segs = []; let p = 2; const n = d.length; let hasJfif = false; let adobeT = -1;
  for (;;) {
    if (p + 4 > n || d[p] !== 0xff) return { why: 'broken' };
    const mk = d[p + 1];
    if (mk === 0xff) { p++; continue; }
    if (mk === 0xda) break; // дальше — само изображение, копируем как есть
    if (mk === 0xd8 || (mk >= 0xd0 && mk <= 0xd7) || mk === 0x01) { p += 2; continue; }
    const len = d.readUInt16BE(p + 2);
    if (len < 2 || p + 2 + len > n) return { why: 'broken' };
    const seg = d.subarray(p, p + 2 + len); const id = d.toString('latin1', p + 4, p + 18);
    if (mk === 0xe0) {
      if (id.startsWith('JFIF\0') && len >= 16 && !hasJfif) {
        hasJfif = true;
        const j = Buffer.from(seg.subarray(0, 18));
        j.writeUInt16BE(0x10, 2); // без миниатюры
        if (dpi > 0) { j[11] = 1; j.writeUInt16BE(dpi, 12); j.writeUInt16BE(dpi, 14); }
        j[16] = 0; j[17] = 0;
        segs.push(j);
      }
    } else if (mk === 0xe1) {
      if (id.startsWith('Exif\0') && exifOrientation(seg) !== 1) return { why: 'rotated' };
    } else if (mk === 0xe2) {
      if (id.startsWith('ICC_PROFILE\0')) segs.push(seg);
    } else if (mk === 0xee) {
      if (id.startsWith('Adobe')) { adobeT = len >= 14 ? seg[15] : 1; segs.push(seg); }
    } else if (mk === 0xfe || (mk >= 0xe0 && mk <= 0xef)) {
      // комментарии и прочие APP — убираем
    } else segs.push(seg); // таблицы, размер, кодирование — оставляем
    p += len + 2;
  }
  if (!hasJfif && adobeT !== 0 && adobeT !== 2 && dpi > 0) segs.unshift(Buffer.from([0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x01, dpi >> 8, dpi & 255, dpi >> 8, dpi & 255, 0x00, 0x00]));
  return { buf: Buffer.concat([d.subarray(0, 2), ...segs, d.subarray(p)]) };
}

/** ICC-профиль из JPEG — готовыми блоками APP2 (чтобы цвета не изменились после пересохранения) */
function jpegIcc(d) {
  const out = []; let p = 2;
  while (p + 4 <= d.length && d[p] === 0xff) {
    const mk = d[p + 1]; if (mk === 0xda || mk === 0xd9) break;
    if (mk === 0xff) { p++; continue; }
    const len = d.readUInt16BE(p + 2);
    if (mk === 0xe2 && d.toString('latin1', p + 4, p + 16) === 'ICC_PROFILE\0') out.push(d.subarray(p, p + 2 + len));
    p += len + 2;
  }
  return Buffer.concat(out);
}
/** Убрать из JPEG все ICC-блоки (перед вставкой профиля исходника) */
function dropIcc(d) {
  const parts = [d.subarray(0, 2)]; let p = 2;
  while (p + 4 <= d.length && d[p] === 0xff) {
    const mk = d[p + 1]; if (mk === 0xda) break;
    if (mk === 0xff) { p++; continue; }
    const len = d.readUInt16BE(p + 2);
    if (!(mk === 0xe2 && d.toString('latin1', p + 4, p + 16) === 'ICC_PROFILE\0')) parts.push(d.subarray(p, p + 2 + len));
    p += len + 2;
  }
  parts.push(d.subarray(p));
  return Buffer.concat(parts);
}

/**
 * Цвет JPEG — как jpegColor() в gt-files.php: { space: 'RGB' | 'CMYK' | 'GRAY' | '' (профиля нет), desc: название профиля, comp: каналов, srgb: уже sRGB? }.
 * Не sRGB — CMYK (4 канала или профиль CMYK) и RGB с профилем не sRGB (Adobe RGB, Display P3, ProPhoto…). Без профиля — считаем sRGB.
 */
function jpegColor(d) {
  const out = { space: '', desc: '', comp: 3, srgb: true };
  if (d.length < 4 || d[0] !== 0xff || d[1] !== 0xd8) return out;
  let p = 2; const n = d.length; const icc = {};
  while (p + 4 <= n && d[p] === 0xff) {
    const mk = d[p + 1];
    if (mk === 0xff) { p++; continue; }
    if (mk === 0xda || mk === 0xd9) break;
    if (mk === 0xd8 || (mk >= 0xd0 && mk <= 0xd7) || mk === 0x01) { p += 2; continue; }
    const len = d.readUInt16BE(p + 2); if (len < 2) break;
    if (mk === 0xe2 && d.toString('latin1', p + 4, p + 16) === 'ICC_PROFILE\0') icc[d[p + 16]] = d.subarray(p + 18, p + 2 + len);
    if (mk >= 0xc0 && mk <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(mk)) out.comp = d[p + 9] || 3;
    p += len + 2;
  }
  const pr = Buffer.concat(Object.keys(icc).map(Number).sort((a, b) => a - b).map((k) => icc[k]));
  if (pr.length >= 132) {
    out.space = pr.toString('latin1', 16, 20).trim();
    const cnt = pr.readUInt32BE(128);
    for (let i = 0; i < cnt && i < 100; i++) {
      const o = 132 + i * 12; if (o + 12 > pr.length || pr.toString('latin1', o, o + 4) !== 'desc') continue;
      const off = pr.readUInt32BE(o + 4); const sz = pr.readUInt32BE(o + 8); const tag = pr.subarray(off, off + sz);
      if (tag.toString('latin1', 0, 4) === 'desc' && tag.length >= 12) out.desc = tag.toString('latin1', 12, 12 + Math.max(0, tag.readUInt32BE(8) - 1)).replace(/\0+$/, '');
      else if (tag.toString('latin1', 0, 4) === 'mluc' && tag.length >= 28) { const l = tag.readUInt32BE(20); const so = tag.readUInt32BE(24); const u = tag.subarray(so, so + l); const sw = Buffer.alloc(u.length); for (let j = 0; j + 1 < u.length; j += 2) { sw[j] = u[j + 1]; sw[j + 1] = u[j]; } out.desc = sw.toString('utf16le'); }
    }
  }
  if (out.comp === 4 || out.space === 'CMYK') out.srgb = false;
  else if (out.space === 'RGB' && !/srgb|iec\s*61966|^c2$/i.test(out.desc)) out.srgb = false;
  return out;
}
/** Как назвать цвет файла для человека: «Adobe RGB (1998)», «CMYK (…)» */
const colorName = (c) => ((c.comp === 4 || c.space === 'CMYK') ? 'CMYK' + (c.desc ? ` (${c.desc})` : '') : (c.desc || c.space));

/** Размер картинки: {w, h, orientation, pages, space} или null */
async function size(file) {
  const S = sharp(); if (!S) return null;
  try { const m = await S(file, { failOn: 'none' }).metadata(); return { w: m.width, h: m.height, orientation: m.orientation || 1, pages: m.pages || 1, space: m.space, depth: m.depth }; } catch { return null; }
}

/** Плотность для вида файла: всем 72 dpi */
const DPI = { face: 72, photo: 72, render: 72, live: 72, mask: 72 }; // всем JPG — 72 dpi (решение Вита 01.12.2026)

/**
 * Положить картинку src в dest (dest не должен существовать).
 * kind: face | photo | render | live. Возвращает { before, after, mode: 'optimized' | 'kept' | 'copied', note, warn }.
 */
async function save(src, dest, kind) {
  const before = fs.statSync(src).size; const e = path.extname(src).toLowerCase();
  const plain = (mode, note, warn) => { fs.copyFileSync(src, dest, fs.constants.COPYFILE_EXCL); return { before, after: before, mode, note: note || '', warn: !!warn }; };
  if (!['.jpg', '.jpeg'].includes(e)) return plain('copied', ''); // PNG, TIF, PSD — как есть
  const d = fs.readFileSync(src);
  // не sRGB (Adobe RGB, CMYK, Display P3…) — переводим в sRGB: сайт показал бы блёкло или с чужими цветами (решение Вита 02.12.2026).
  // Единственный случай, когда картинка пересохраняется: качество 95, без прореживания цвета (4:4:4), профиль sRGB, 72 dpi.
  const col = jpegColor(d);
  if (!col.srgb) {
    const S = sharp(); if (!S) return plain('kept', `цвет ${colorName(col)}, а перевести в sRGB не могу (${libError}) — положил как есть`, true);
    const buf = await S(d, { failOn: 'none' }).rotate().withIccProfile('srgb').jpeg({ quality: 95, chromaSubsampling: '4:4:4' }).toBuffer();
    const r2 = jpegClean(buf, DPI[kind] || 72); const out = r2.buf || buf;
    fs.writeFileSync(dest, out, { flag: 'wx' });
    return { before, after: out.length, mode: 'srgb', note: `переведено в sRGB (было ${colorName(col)})` };
  }
  const r = jpegClean(d, DPI[kind] || 0);
  if (r.why === 'rotated') return plain('kept', 'в файле записан поворот (EXIF) — оставил как есть, не чистил, иначе фото ляжет боком. Лучше пересохранить его уже повёрнутым', true);
  if (!r.buf) return plain('kept', 'не смог разобрать JPEG — положил как есть', true);
  fs.writeFileSync(dest, r.buf, { flag: 'wx' });
  return { before, after: r.buf.length, mode: 'optimized', note: '' };
}

/** TIF → JPG с тем же именем (сайт берёт только JPG). Максимальное качество (как «12» в Photoshop), профиль ICC сохраняется. */
async function jpgFromTif(src, dest) {
  const S = sharp(); if (!S) throw new Error('обработка картинок недоступна: ' + libError);
  // JPG для сайта — всегда в sRGB (TIF бывает в Adobe RGB / CMYK для печати)
  const buf = await S(src, { failOn: 'none', pages: 1 }).rotate().flatten({ background: '#ffffff' }).withIccProfile('srgb').jpeg({ quality: 100, chromaSubsampling: '4:4:4' }).toBuffer();
  const r = jpegClean(buf, 72);
  fs.writeFileSync(dest, r.buf || buf, { flag: 'wx' });
  return (r.buf || buf).length;
}

/**
 * Фото товара из текстуры (раздел 7): повернуть как старое фото, уменьшить бикубически до нормы (не увеличивать),
 * JPG качество 92, ICC скопировать из текстуры, оптимизация, 72 dpi.
 * opts: { need, old: {w,h} | null }. Возвращает { w, h, rot } или { skip: 'причина' }.
 */
function photoJob(face, opts) {
  let { w, h } = face; const ps = opts.old;
  const rot = !!(ps && w !== h && ps.w !== ps.h && ((w > h) !== (ps.w > ps.h)));
  if (rot) [w, h] = [h, w];
  const k = Math.min(1, opts.need / Math.max(w, h));
  const nw = Math.round(w * k); const nh = Math.round(h * k);
  if (ps && Math.max(nw, nh) <= Math.max(ps.w, ps.h)) return { skip: 'текстура не больше нынешнего фото — оставляю фото как есть', nw, nh, rot };
  if (ps && ps.w !== ps.h && nw !== nh && Math.abs(nw / nh - ps.w / ps.h) > 0.05) return { skip: 'пропорции текстуры отличаются от фото больше чем на 5 % — проверьте вручную', nw, nh, rot };
  return { nw, nh, rot };
}
async function makePhoto(faceFile, dest, job) {
  const S = sharp(); if (!S) throw new Error('обработка картинок недоступна: ' + libError);
  const src = fs.readFileSync(faceFile);
  let p = S(src, { failOn: 'none' }).rotate(); // поворот из EXIF текстуры, если есть
  if (job.rot) p = p.rotate(90);
  let jpg = await p.resize(job.nw, job.nh, { fit: 'fill', kernel: 'cubic' }).jpeg({ quality: 92 }).toBuffer();
  const icc = jpegIcc(src);
  if (icc.length) jpg = Buffer.concat([jpg.subarray(0, 2), icc, dropIcc(jpg).subarray(2)]);
  const r = jpegClean(jpg, DPI.photo);
  const out = r.buf || jpg;
  fs.writeFileSync(dest, out, { flag: 'wx' });
  return out.length;
}

/**
 * «Отпечаток» картинки для поиска одинаковых: у JPEG — само изображение (после служебных блоков),
 * поэтому файл после оптимизации (без EXIF, с другим dpi) узнаётся как тот же; у PNG/TIF — весь файл.
 * Сначала читаем только начало файла — узнать, где начинается изображение и сколько оно весит.
 */
function scanInfo(file) {
  const st = fs.statSync(file); const fd = fs.openSync(file, 'r');
  try {
    const head = Buffer.alloc(Math.min(st.size, 1 << 20)); fs.readSync(fd, head, 0, head.length, 0);
    if (head[0] !== 0xff || head[1] !== 0xd8) return { off: 0, len: st.size, size: st.size };
    let p = 2;
    while (p + 4 <= head.length && head[p] === 0xff) {
      const mk = head[p + 1]; if (mk === 0xff) { p++; continue; }
      if (mk === 0xda) return { off: p, len: st.size - p, size: st.size };
      p += 2 + head.readUInt16BE(p + 2);
    }
    return { off: 0, len: st.size, size: st.size };
  } finally { fs.closeSync(fd); }
}
function fingerprint(file, info) {
  const i = info || scanInfo(file);
  const h = require('crypto').createHash('sha1'); const fd = fs.openSync(file, 'r'); const buf = Buffer.alloc(1 << 20);
  try { let pos = i.off; for (;;) { const n = fs.readSync(fd, buf, 0, buf.length, pos); if (!n) break; h.update(buf.subarray(0, n)); pos += n; } } finally { fs.closeSync(fd); }
  return h.digest('hex');
}
/** Найти среди files ту же картинку, что src (или null). Целиком читаются только файлы с тем же размером изображения */
function findSame(src, files) {
  let a; try { a = scanInfo(src); } catch { return null; }
  let fa = null;
  for (const f of files) {
    let b; try { b = scanInfo(f); } catch { continue; }
    if (b.len !== a.len) continue;
    try { if (!fa) fa = fingerprint(src, a); if (fingerprint(f, b) === fa) return f; } catch { /* не прочитался — пропустим */ }
  }
  return null;
}

/**
 * Похожи ли картинки на глаз: те же пропорции и почти та же уменьшенная копия (новая версия того же рендера —
 * другой свет, другая раскладка — даёт разницу около 8 из 255; разные сцены — обычно больше 25).
 */
const thumbs = new Map();
async function thumb(file) {
  // ключ — путь + время изменения + размер: тот же путь с другим содержимым (новая версия в «Загрузках») не возьмёт старую миниатюру
  let k = file; try { const st = fs.statSync(file); k = `${file}|${st.mtimeMs}|${st.size}`; } catch { /* нет файла — дальше вернётся null */ }
  if (thumbs.has(k)) return thumbs.get(k);
  const S = sharp(); if (!S) return null;
  let t = null;
  try { const m = await S(file, { failOn: 'none' }).metadata(); const px = await S(file, { failOn: 'none' }).rotate().resize(64, 48, { fit: 'fill' }).greyscale().raw().toBuffer(); t = { ratio: m.width / m.height, px }; } catch { t = null; }
  thumbs.set(k, t); return t;
}
/** Одинаковые пропорции кадра (±2 %): 4:3 и 16:9 — заведомо разные визуализации */
async function sameShape(a, b) { const x = await thumb(a); const y = await thumb(b); return !!(x && y && Math.abs(x.ratio - y.ratio) / y.ratio <= 0.02); }
async function looksLike(a, b, limit) {
  const x = await thumb(a); const y = await thumb(b); if (!x || !y) return false;
  if (Math.abs(x.ratio - y.ratio) / y.ratio > 0.02) return false;
  let d = 0; for (let i = 0; i < x.px.length; i++) d += Math.abs(x.px[i] - y.px[i]);
  return d / x.px.length <= (limit || 14);
}

const sizeText = (n) => (n >= 1048576 ? (n / 1048576).toFixed(1).replace('.', ',') + ' МБ' : Math.max(1, Math.round(n / 1024)) + ' КБ');

module.exports = { jpegColor, colorName, looksLike, sameShape, findSame, scanInfo, save, size, jpegClean, jpegIcc, jpgFromTif, photoJob, makePhoto, sizeText, DPI, available: () => !!sharp(), error: () => libError };
