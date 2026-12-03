// Правила папки Katalog_optimize — те же, что в gt-files.php и «Пам'ятка Katalog_optimize.txt» (29.11.2026).
// Если правила расходятся — верна памятка, а этот файл надо поправить.
// Здесь только правила: имена, форматы, нормы размера. Файлы не трогаются.
'use strict';

const DIR = { renders: 'Рендери', faces: 'Faces', live: 'Живі фото та відео', arch: 'Архів', common: '_Архів', old: '_старі фото' };
// Решение Вита 01.12.2026: заменённое и оригиналы увеличенных текстур — в ОДНУ общую папку Katalog_optimize\_Архів\ГГГГ-ММ-ДД\<тот же путь>,
// а не в «Архів» рядом с каждым файлом. Папка временная: старше N дней (настройка, по умолчанию 30) удаляется.
const SUBDIRS = [DIR.faces, DIR.renders, DIR.live];
// не трогать и не заходить — на любом уровне, без учёта регистра
const IGNORE_DIRS = ['bump', 'архив', 'архів', '_архів', '_архив', 'файли', 'файлы', 'визуализации по квартирам', 'классификация готовой продукции и параметры качества',
  'параметры износостойкости и скольжения', 'протоколы испытаний', '_старі фото'];
const SKIP_DIRS = ['рельєф', 'рельєфи', 'рельеф', 'рельефы', 'relief', 'reliefs']; // не коллекции
const SUBDIR_FIX = {
  'рендери': DIR.renders, 'рендеры': DIR.renders, 'ренедри': DIR.renders, 'рендер': DIR.renders, 'renders': DIR.renders, 'render': DIR.renders,
  'faces': DIR.faces, 'face': DIR.faces, 'фейси': DIR.faces, 'фейсы': DIR.faces,
  'живі фото та відео': DIR.live, 'живі фото': DIR.live, 'живі фото та рендери': DIR.live, 'живые фото': DIR.live, 'живые фото и видео': DIR.live,
};
const WORD_FIX = {
  gery: 'grey', gray: 'grey', grei: 'grey', biege: 'beige', bege: 'beige',
  antracite: 'anthracite', anthracit: 'anthracite', antrracite: 'anthracite', antracit: 'anthracite',
  carwing: 'carving', karving: 'carving', flat: 'plane', plain: 'plane',
  lappatto: 'lappato', lapatto: 'lappato', lapato: 'lappato', mat: 'matt', matte: 'matt', mate: 'matt', semimatt: 'semimat', semimatte: 'semimat', semimate: 'semimat',
  mokka: 'moka', mocca: 'moka', tobaco: 'tobacco', terazzo: 'terrazzo', terraco: 'terrazzo',
  lightgrey: 'light grey', darkgrey: 'dark grey', lightbeige: 'light beige', darkbeige: 'dark beige', lightbrown: 'light brown', darkbrown: 'dark brown', greybeige: 'grey beige',
  closeup: 'CloseUp', clodeup: 'CloseUp', closup: 'CloseUp', closeap: 'CloseUp',
  render: '', rend: '',
};
const FEATURES = ['glossy', 'matt', 'carving', 'carvingmat', 'carvingglossy', 'lappato', 'sugar', 'satin', 'polished', 'semimat', 'relief', 'highglossy', 'doublecarving', 'shape', 'glimmerstone', 'opalstone', 'plane'];
// «carving matt», «carving glossy», «semi matt» — так пишем (решение Вита 30.11.2026); первая фраза для слова — как пишем, остальные — как пишут руками
const FEATURE_PHRASES = { 'high glossy': 'highglossy', 'double carving': 'doublecarving', 'glimmer stone': 'glimmerstone', 'opal stone': 'opalstone',
  'carving matt': 'carvingmat', 'matt carving': 'carvingmat', 'semi matt': 'semimat', 'carving glossy': 'carvingglossy', 'glossy carving': 'carvingglossy' };
const SURFACE_VALUES = ['highglossy', 'doublecarving', 'polished', 'glossy', 'carving', 'lappato', 'sugar', 'satin', 'semimat', 'matt', 'shape', 'glimmerstone', 'opalstone', 'carvingmat', 'carvingglossy'];
const SURFACE_FEATURE = [
  ['високоглянцев', 'highglossy'], ['подвійний карвінг', 'doublecarving'], ['матовий карвінг', 'carvingmat'], ['глянцевий карвінг', 'carvingglossy'], ['полірован', 'polished'], ['shape', 'shape'], ['glimmer stone', 'glimmerstone'], ['opal stone', 'opalstone'],
  ['глянцев', 'glossy'], ['карвінг', 'carving'], ['лаппатов', 'lappato'], ['цукров', 'sugar'], ['сатинов', 'satin'], ['напівматов', 'semimat'], ['матов', 'matt'],
];
const COLOR_WORDS = ['white', 'black', 'grey', 'gray', 'beige', 'brown', 'ivory', 'cream', 'light', 'dark', 'green', 'blue', 'pink', 'orange',
  'tobacco', 'taupe', 'bianco', 'anthracite', 'graphite', 'sand', 'moka', 'pearl', 'crema', 'red', 'yellow', 'gold', 'silver', 'nero', 'nut', 'honey'];
const SCENE = ['kitchen', 'room', 'bathroom', 'bath', 'living', 'livingroom', 'bedroom', 'hall', 'hallway', 'interior', 'terrace', 'facade', 'pool', 'office', 'cafe', 'restaurant', 'shop', 'kids', 'stairs'];
const IMG = ['jpg', 'jpeg', 'png'];
const VIDEO = ['mp4', 'mov', 'avi', 'mkv', 'wmv', 'm4v', 'webm'];
// нормы размера (решение Вита 23.11.2026): пикселей на 1 мм плитки по длинной стороне
const FACE_DPI = 100; const FACE_MIN = 2400; const PHOTO_PXMM = 2.5; const PHOTO_MIN = 1500; const PHOTO_DPI = 64;
const FILE_DPI = 72; // плотность, которую пишем во ВСЕ JPG (решение Вита 01.12.2026; печать — из TIF 300 dpi). FACE_DPI и PHOTO_DPI — только для расчёта нормы

const LAT = { 'х': 'x', 'Х': 'X', 'с': 'c', 'С': 'C', 'о': 'o', 'О': 'O', 'а': 'a', 'А': 'A', 'е': 'e', 'Е': 'E', 'р': 'p', 'Р': 'P', 'і': 'i', 'І': 'I', 'к': 'k', 'К': 'K', 'м': 'm', 'М': 'M',
  'т': 't', 'Т': 'T', 'н': 'h', 'Н': 'H', 'в': 'b', 'В': 'B', 'у': 'y', 'У': 'Y', '×': 'x', '–': '-', '—': '-', ' ': ' ' };
/** похожие кириллические буквы → латиница */
const lat = (s) => [...String(s || '')].map((c) => LAT[c] || c).join('');
const low = (s) => String(s || '').toLowerCase();
const squash = (s) => low(lat(s)).replace(/[^a-z0-9]/g, '');
const ext = (f) => { const m = /\.([^.\\/]+)$/.exec(f); return m ? m[1].toLowerCase() : ''; };
const stem = (f) => { const e = /\.[^.\\/]+$/.exec(f); return e ? f.slice(0, -e[0].length) : f; };
const isImg = (f) => IMG.includes(ext(f));
const ws1 = (s) => String(s).replace(/\s+/gu, ' ').trim();

const FMT_RE = /(?<!\d)(\d{2,4})\s*[xXхХ×*]\s*(\d{2,4})(?:\s*[xXхХ×*]\s*(\d{1,2}(?:[.,]\d)?))?(?!\d)/u;
const FMT_RE_G = new RegExp(FMT_RE.source, 'gu');
/** Формат из текста: {w,h,t,raw,txt:'600x600x8'} */
function findFmt(s) {
  const m = FMT_RE.exec(String(s || ''));
  if (!m) return null;
  const t = m[3] ? m[3].replace(',', '.') : '';
  return { w: Number(m[1]), h: Number(m[2]), t, raw: m[0], txt: m[1] + 'x' + m[2] + (t ? 'x' + t : '') };
}
function allFmts(s) { const out = []; for (const m of String(s || '').matchAll(FMT_RE_G)) { const f = findFmt(m[0]); if (f) out.push(f); } return out; }
/** Тот же формат (1198x198 = 1200x200, 600x1200 = 1200x600) */
function sameFmt(a, b) {
  if (!a || !b) return false;
  const x = [a.w, a.h].sort((p, q) => p - q); const y = [b.w, b.h].sort((p, q) => p - q);
  return [0, 1].every((i) => Math.abs(x[i] - y[i]) <= Math.max(3, 0.03 * y[i]));
}
const fmtKey = (f) => (f ? [f.w, f.h].sort((p, q) => q - p).join('x') : '');
/** Норма длинной стороны, px. Остаток 1–10 мм отбрасываем: 607 → 600 */
function normLong(fmt, pxmm, min) {
  let L = Math.max(Number(fmt.w), Number(fmt.h));
  if (L % 100 > 0 && L % 100 <= 10) L -= L % 100;
  return Math.max(Math.round(L * pxmm), min);
}
const faceNorm = (fmt) => normLong(fmt, FACE_DPI / 25.4, FACE_MIN);
const photoNorm = (fmt) => normLong(fmt, PHOTO_PXMM, PHOTO_MIN);

/** Слова описания: латиница, маленькие, с исправлениями опечаток */
function words(s) {
  let t = low(s).replace(/[_\-,.+!?#№'"]+/gu, ' ');
  t = t.replace(/\bsemi\s*mat(?:t|te|e)?\b/gu, 'semimat').replace(/\bmat(?:t|te|e)?\b/gu, 'matt'); // mat, matte, mate → matt; semi mat → semi matt
  for (const [ph, tok] of Object.entries(FEATURE_PHRASES)) t = t.replace(new RegExp('\\b' + ph.replace(' ', '\\s+') + '\\b', 'gu'), tok);
  const out = [];
  for (let w of t.trim().split(/\s+/)) {
    if (!w) continue;
    if (/[a-z0-9]/.test(w)) w = lat(w);
    const m = /^([a-z]{3,})(\d{1,2})$/.exec(w);
    if (m) { out.push(WORD_FIX[m[1]] !== undefined ? WORD_FIX[m[1]] : m[1]); w = m[2]; }
    w = WORD_FIX[w] !== undefined ? WORD_FIX[w] : w;
    for (const x of w.split(/\s+/)) if (x) out.push(x);
  }
  return out;
}
/** Внутреннее слово особенности → как пишем (highglossy → high glossy) */
function showFeat(s) { let t = String(s); for (const [ph, tok] of Object.entries(FEATURE_PHRASES)) t = t.replace(new RegExp('(?<![a-z])' + tok + '(?![a-z])', 'gi'), ph); return t; }
/** Исправить слова, сохраняя «_» и пробелы (папки и файлы текстур) */
function fixKeepSep(s) {
  const t = ws1(String(s).replace(/^[ _]+|[ _]+$/g, ''));
  return t.replace(/[^\s_]+/gu, (m) => { let w = low(m); if (/[a-z0-9]/.test(w)) w = lat(w); return WORD_FIX[w] !== undefined ? WORD_FIX[w] : w; });
}
/** Слитные цвета: greybeige → grey beige */
function splitGlued(w) {
  const x = low(w); if (COLOR_WORDS.includes(x)) return x;
  for (const a of COLOR_WORDS) if (x.startsWith(a) && COLOR_WORDS.includes(x.slice(a.length))) return a + ' ' + x.slice(a.length);
  return x;
}
/** Цвет «как пишем»: латиница, маленькие, опечатки исправлены, слитные разделены */
function colorText(s) { return words(s).map(splitGlued).join(' ').replace(/\s+/g, ' ').trim(); }

function lev(a, b) {
  const m = a.length; const n = b.length; if (!m) return n; if (!n) return m;
  let prev = Array.from({ length: n + 1 }, (_, i) => i);
  for (let i = 1; i <= m; i++) { const cur = [i]; for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = cur; }
  return prev[n];
}
/** Отрезать название коллекции с начала текста. [остаток, точно?] или null */
function cutCollection(text, coll) {
  const cs = squash(coll); if (!cs) return null;
  const tokens = String(text).trim().split(/[\s_]+/).filter(Boolean);
  let acc = '';
  for (let i = 0; i < tokens.length && i < 6; i++) {
    acc += squash(tokens[i]);
    if (acc === cs) return [tokens.slice(i + 1).join(' '), true];
    if (acc.length > cs.length && acc.startsWith(cs)) return [acc.slice(cs.length) + ' ' + tokens.slice(i + 1).join(' '), true];
    if (cs.length >= 5 && acc && acc[0] === cs[0] && !/\d$/.test(acc) && Math.abs(acc.length - cs.length) <= 2 && lev(acc, cs) <= 2) return [tokens.slice(i + 1).join(' '), false];
    if (acc.length > cs.length + 2) break;
  }
  const cw = String(coll).trim().split(/\s+/);
  if (cw.length > 1 && squash(cw[0]).length >= 6 && tokens.length && squash(tokens[0]) === squash(cw[0]) && squash(tokens[1] || '') !== squash(cw[1])) return [tokens.slice(1).join(' '), false];
  return null;
}
/** Формат в сантиметрах (60x120) → мм (1200x600), если в коллекции есть формат ×10, а такого нет */
function cmToMm(s, fmts) {
  if (!fmts || !fmts.length) return s;
  let out = String(s);
  for (const f of allFmts(s)) {
    if (f.t || f.w > 200 || f.h > 200) continue;
    const big = { w: f.w * 10, h: f.h * 10 };
    if (fmts.some((pf) => sameFmt(f, pf))) continue;
    const x10 = fmts.find((pf) => sameFmt(big, pf)); if (!x10) continue;
    out = out.replace(new RegExp('(?<!\\d)' + f.raw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?!\\d)'), x10.w + 'x' + x10.h);
  }
  return out;
}

/** Папка бренда по ТМ: по вхождению слова */
function brandOf(tm) {
  const t = low(tm).replace(/\s+/g, '');
  for (const [k, v] of [['terragres', 'Terragres'], ['primavera', 'Primavera'], ['brickstyle', 'BrickStyle'], ['goldentile', 'GoldenTile'], ['slimstyle', 'GoldenTile'], ['deseo', 'Deseo']]) if (t.includes(k)) return v;
  return '';
}
/** «Denver (Kassel)» → ключи [denver, kassel] */
function collKeys(name) {
  const keys = [squash(String(name).replace(/\(.*\)/, ''))]; const m = /\(([^)]+)\)/.exec(name || ''); if (m) keys.push(squash(m[1]));
  return [...new Set(keys.filter(Boolean))];
}
const collMain = (name) => String(name || '').replace(/\s*\(.*\)\s*/, '').trim();
const gone = (rec) => low(rec && rec.status).startsWith('виведен');
const mono = (rec) => low(rec && rec.design).includes('моноколор');
const reliefDecor = (rec) => low(rec && rec.relief) === 'рельєфна';
/** Особенности поверхности товара (внутренние слова: highglossy, doublecarving…) */
function featuresOf(rec) {
  const surf = low(rec && rec.surface); const f = new Set();
  for (const [k, v] of SURFACE_FEATURE) if (surf.includes(k)) f.add(v);
  if (f.has('highglossy')) f.delete('glossy');
  if (f.has('doublecarving')) f.delete('carving');
  if (f.has('carvingmat') || f.has('carvingglossy')) { f.delete('carving'); f.delete('matt'); f.delete('glossy'); }
  for (const x of ['carving', 'sugar', 'semimat', 'doublecarving']) if (f.has(x)) f.delete('matt');
  f.delete('matt'); // обычную матовую поверхность не пишем (решение Вита 01.12.2026)
  return [...f];
}
/** Формат товара с толщиной: {w,h,t,txt} */
function productFmt(rec) {
  const t = String(rec && rec.thickness || '').replace(',', '.').replace(/\.0+$/, '').trim();
  return findFmt(String(rec && rec.format || '') + (t ? ' x' + t : '')) || findFmt(rec && rec.format);
}
/** Формат «как в имени»: меньше-больше не переставляем — как в таблице, но через латинскую x */
const fmtTxt = (f, withT) => (f ? f.w + 'x' + f.h + (withT && f.t ? 'x' + f.t : '') : '');
/** Артикул в имени: как в таблице + цифра сорта (керамогранит 0, керамическая плитка 1) */
function gradeDigit(rec) { const t = String(rec && rec.type || ''); return /кераміч|керамич/i.test(t) ? '1' : '0'; }
/**
 * «Близнецы»: в коллекции есть базовая плитка и рельефный декор без названия того же цвета и формата (Sweet Home).
 * Возвращает Map артикул → 'r' (рельефный — в имени «relief») / 'b' (базовый). Как $twins в gt-files.php.
 */
function twinsOf(recs) {
  const g = new Map();
  for (const r of recs) {
    const k = low(r.color) + '|' + fmtKey(findFmt(r.format)) + '|' + low(r.decor);
    if (!g.has(k)) g.set(k, { r: [], b: [] });
    g.get(k)[reliefDecor(r) ? 'r' : 'b'].push(r.article);
  }
  const out = new Map();
  for (const x of g.values()) if (x.r.length && x.b.length) { for (const a of x.r) out.set(a, 'r'); for (const a of x.b) out.set(a, 'b'); }
  return out;
}
/** «plane» для Metrotiles / The Wall без рельефа */
const planeColl = (name) => /^(metrotiles|thewall)$/.test(squash(collMain(name)));

/** Поверхность для имени, общая для всех товаров (без обычной матовой); разная — [] */
function surfOf(recs) {
  let res = null;
  for (const r of recs) { const f = featuresOf(r).filter((x) => SURFACE_VALUES.includes(x) && x !== 'matt').sort(); if (res === null) res = f; else if (res.join() !== f.join()) return []; }
  return res || [];
}
/** Карвинг товаров: carvingmat / carvingglossy, если у всех с карвингом он одинаковый; иначе '' */
function carvingOf(recs) {
  const k = new Set(); for (const r of recs) for (const f of featuresOf(r)) if (['carving', 'carvingmat', 'carvingglossy'].includes(f)) k.add(f);
  return k.size === 1 && !k.has('carving') ? [...k][0] : '';
}
/** Особенности из имени, приведённые к правилам: просто «carving» → carving matt / glossy, как у товаров; лишнее убираем */
function normFeat(feat, recs) {
  const f = new Set(feat);
  if (f.has('carving') && recs && recs.length) { const c = carvingOf(recs); if (c) { f.delete('carving'); f.add(c); } }
  if (f.has('carvingmat') || f.has('carvingglossy')) { f.delete('carving'); f.delete('matt'); f.delete('glossy'); }
  if (f.has('highglossy')) f.delete('glossy');
  if (f.has('doublecarving')) f.delete('carving');
  f.delete('matt');
  return [...f];
}
/** Начинается ли текст с названия коллекции; короткие (Duo, Joy) — только целым первым словом (решение Вита 01.12.2026) */
function startsColl(text, name) {
  const sq = squash(name); if (sq.length >= 4) return squash(text).startsWith(sq);
  return sq.length >= 2 && squash(String(text).trim().split(/[\s,_]+/)[0] || '') === sq;
}

// ---------- имена ----------
/** Фото товара: «Колекція колір формат×товщина [особливість] - АРТИКУЛ.jpg» */
function productPhotoName(rec, color, opts) {
  const coll = collMain(rec.collection); const f = productFmt(rec);
  const feat = featuresOf(rec);
  if (planeColl(coll) && !reliefDecor(rec) && !feat.includes('plane')) feat.push('plane');
  // «близнец» — рельефный декор без названия того же цвета и формата, что и базовая плитка (Sweet Home): пишем «relief» (решение Вита 03.12.2026)
  if (opts && opts.relief && !feat.includes('relief')) feat.push('relief');
  const grade = (opts && opts.grade !== undefined) ? opts.grade : gradeDigit(rec);
  return ws1([coll, color, fmtTxt(f, true), feat.map(showFeat).join(' ')].filter(Boolean).join(' ')) + ' - ' + rec.article + grade + '.jpg';
}
/** Папка текстур: «формат_колір[ особливість]» */
function faceFolder(fmt, color, feat) { return fmtTxt(fmt) + '_' + ws1([color, (feat || []).filter((x) => x !== 'plane').map(showFeat).join(' ')].filter(Boolean).join(' ')); }
/** Файл текстуры: «Колекція_колір_формат_frN.jpg» (особенность — как в папке, внутри цвета через пробел) */
function faceFile(coll, fmt, color, feat, n, e) {
  const c = ws1([color, (feat || []).filter((x) => x !== 'plane').map(showFeat).join(' ')].filter(Boolean).join(' '));
  return collMain(coll) + '_' + c + '_' + fmtTxt(fmt) + '_fr' + Number(n) + '.' + (e === 'jpeg' || !e ? 'jpg' : e);
}
/** Карты карвинга (только для визуализаций): папка «600x600_carving_mask», файл «Колекція_carving_mask_600x600_frN.jpg» */
const maskFolder = (fmt) => fmtTxt(fmt) + '_carving_mask';
const maskFile = (coll, fmt, n, e) => collMain(coll) + '_carving_mask_' + fmtTxt(fmt) + '_fr' + Number(n) + '.' + (e === 'jpeg' || !e ? 'jpg' : e);
/** Рендер: «Колекція колір формат [особливість] [CloseUp] [AI] [(інші колекції)] [main].jpg»; живое фото — без тегов */
function sceneName(o) {
  const parts = [collMain(o.collection)];
  if (o.colors && o.colors.length) parts.push(o.colors.join(', '));
  if (o.formats && o.formats.length) parts.push(o.formats.map((f) => fmtTxt(f)).join(', '));
  if (o.feat && o.feat.length) parts.push([...new Set(o.feat)].map(showFeat).join(' '));
  if (!o.live) {
    if (o.closeUp) parts.push('CloseUp');
    if (o.ai) parts.push('AI');
    if (o.others && o.others.length) parts.push('(' + o.others.join(', ') + ')');
  }
  let st = ws1(parts.join(' '));
  if (o.num) st += '_' + o.num;
  if (o.main && !o.live) st += ' main';
  return st + '.' + (o.ext === 'jpeg' || !o.ext ? 'jpg' : o.ext);
}
const hasMain = (name) => /(?:^|[\s_])main(?=[\s_]|$)/i.test(stem(name));
const noMain = (st) => ws1(String(st).replace(/(?:^|[\s_])main(?=[\s_]|$)/gi, ' '));

/** Разбор имени фото товара: {desc, art, words, fmt, feat} или null */
function parseProductPhoto(file, coll) {
  const m = /^(.*?)\s*-\s*([^\s-][^-]*?)\s*$/u.exec(stem(file)); if (!m) return null;
  const cut = cutCollection(m[1], coll); if (!cut) return { art: m[2].trim(), words: [], fmt: findFmt(m[1]), feat: [] };
  const fmt = findFmt(cut[0]); const rest = fmt ? cut[0].replace(fmt.raw, ' ') : cut[0];
  const w = words(rest);
  return { art: m[2].trim(), words: [...new Set(w.filter((x) => !FEATURES.includes(x) && x !== 'CloseUp'))], fmt, feat: w.filter((x) => FEATURES.includes(x)) };
}

/** Похожие кириллические буквы внутри латинского слова → латиница (в имени, кроме артикула) */
function fixMixed(s) { return String(s).replace(/[\p{L}\d]+/gu, (w) => (/[a-z]/i.test(w) && /[а-яіїєґ]/i.test(w) ? lat(w) : w)); }
/** Проверка готового имени: только латиница (кроме артикула), латинская x, без &, +, and, без двойных пробелов */
function nameProblems(name, opts) {
  const out = []; let body = stem(name);
  if (opts && opts.article) body = body.replace(new RegExp(' - ' + String(opts.article).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\d?$'), '');
  if (/[а-яёіїєґ]/i.test(body)) out.push('кириллица в имени');
  if (/\d[хХ×]\d/u.test(body)) out.push('«х» не латинская');
  if (/[&+]|\band\b/i.test(body)) out.push('знаки «&», «+» или «and»');
  if (/\s{2,}/.test(body) || /^\s|\s$/.test(body)) out.push('лишние пробелы');
  return out;
}

module.exports = {
  DIR, SUBDIRS, IGNORE_DIRS, SKIP_DIRS, SUBDIR_FIX, WORD_FIX, FEATURES, COLOR_WORDS, SCENE, IMG, VIDEO,
  FACE_DPI, FACE_MIN, PHOTO_PXMM, PHOTO_MIN, PHOTO_DPI, FILE_DPI, SURFACE_VALUES, surfOf, carvingOf, normFeat, startsColl,
  lat, low, squash, ext, stem, isImg, findFmt, allFmts, sameFmt, fmtKey, fmtTxt, normLong, faceNorm, photoNorm,
  words, showFeat, fixKeepSep, splitGlued, colorText, cutCollection, cmToMm, lev,
  brandOf, collKeys, collMain, gone, mono, reliefDecor, featuresOf, productFmt, gradeDigit, planeColl,
  twinsOf, productPhotoName, faceFolder, faceFile, maskFolder, maskFile, sceneName, hasMain, noMain, parseProductPhoto, fixMixed, nameProblems,
};
