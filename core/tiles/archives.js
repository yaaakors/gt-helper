// Архивы в чате (ZIP, RAR): распаковать во временную папку программы и отдать картинки дальше —
// раскладка идёт по тем же правилам, что и для отдельных картинок. Сам архив не трогаем.
// Временные папки старше суток удаляются при следующей распаковке.
'use strict';
const fs = require('fs');
const path = require('path');

const ARCH = ['.zip', '.rar'];
const isArchive = (f) => ARCH.includes(path.extname(f).toLowerCase());
const IMG = /\.(jpe?g|png|tiff?|psd|webp|bmp)$/i;
const VIDEO = /\.(mp4|mov|avi|mkv|wmv|m4v|webm)$/i;
// служебный мусор архиваторов и систем
const junk = (rel) => rel.split(/[\\/]/).some((p) => p === '__MACOSX' || p.startsWith('.') || /^thumbs\.db$|^desktop\.ini$/i.test(p));
/** Имя внутри архива — без выхода за пределы папки («../») */
const safe = (rel) => { const n = path.normalize(rel).replace(/^([\\/]|\.\.[\\/])+/, ''); return n && !n.split(/[\\/]/).includes('..') ? n : null; };

function cleanup(base) {
  try {
    for (const d of fs.readdirSync(base)) {
      const p = path.join(base, d);
      try { if (Date.now() - fs.statSync(p).mtimeMs > 86400000) fs.rmSync(p, { recursive: true, force: true }); } catch { /* занято — в другой раз */ }
    }
  } catch { /* папки ещё нет */ }
}

async function unzip(file, dest) {
  const AdmZip = require('adm-zip');
  const zip = new AdmZip(file); const out = [];
  for (const e of zip.getEntries()) {
    if (e.isDirectory) continue;
    // имена в старых ZIP из Windows бывают в кодировке 866 — adm-zip сам читает флаг UTF-8; если нет — берём как есть
    const rel = safe(e.entryName); if (!rel || junk(rel)) continue;
    const to = path.join(dest, rel); fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.writeFileSync(to, e.getData()); out.push({ path: to, rel });
  }
  return out;
}

async function unrar(file, dest) {
  const { createExtractorFromData } = require('node-unrar-js');
  const extractor = await createExtractorFromData({ data: Uint8Array.from(fs.readFileSync(file)).buffer });
  const { files } = extractor.extract();
  const out = [];
  for (const f of files) {
    if (f.fileHeader.flags.directory || !f.extraction) continue;
    const rel = safe(f.fileHeader.name); if (!rel || junk(rel)) continue;
    const to = path.join(dest, rel); fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.writeFileSync(to, Buffer.from(f.extraction)); out.push({ path: to, rel });
  }
  return out;
}

/**
 * Распаковать архив. tmpBase — папка программы для временных файлов.
 * Возвращает { images: [{path, rel}], other: [имена], video: [имена] } или бросает понятную ошибку.
 */
async function extract(file, tmpBase) {
  cleanup(tmpBase);
  const dest = path.join(tmpBase, Date.now().toString(36) + '-' + path.basename(file, path.extname(file)).replace(/[^\p{L}\d _-]/gu, '_').slice(0, 40));
  fs.mkdirSync(dest, { recursive: true });
  let all;
  try { all = path.extname(file).toLowerCase() === '.zip' ? await unzip(file, dest) : await unrar(file, dest); } catch (e) {
    const msg = String(e.message || e);
    if (/password|encrypt|пароль/i.test(msg)) throw new Error('архив под паролем — распакуйте его сами');
    throw new Error('не смог распаковать: ' + msg.split('\n')[0]);
  }
  // архив в архиве — распаковываем ещё один уровень
  const inner = all.filter((x) => isArchive(x.path));
  for (const a of inner) { try { const r = await extract(a.path, path.join(dest, '_вложенный')); all.push(...r.images); } catch { /* пропустим, покажем в «другое» */ } }
  return {
    images: all.filter((x) => IMG.test(x.path)),
    video: all.filter((x) => VIDEO.test(x.path)).map((x) => x.rel),
    other: all.filter((x) => !IMG.test(x.path) && !VIDEO.test(x.path) && !isArchive(x.path)).map((x) => x.rel),
  };
}

module.exports = { isArchive, extract };
