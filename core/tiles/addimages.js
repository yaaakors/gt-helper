// Добавление картинок в Katalog_optimize по правилам 29.11.2026 (ПРАВИЛА-загрузки-изображений.md).
// Главное требование: после добавления gt-files.bat → 1 «Перевірити» по этой коллекции не находит ошибок.
// Сначала план «было → станет» с причиной для каждого файла; меняется только после «Выполнить».
// Чужие файлы не перезаписываются: заменяемое уходит в общий временный архив Katalog_optimize\_Архів\ГГГГ-ММ-ДД\<тот же путь>.
'use strict';
const fs = require('fs');
const path = require('path');
const K = require('./katalog');
const colorsEn = require('./colors-en');

const KIND_RU = { face: 'текстура', render: 'визуализация', live: 'живое фото', photo: 'фото товара' };
const SUB = { face: K.DIR.faces, render: K.DIR.renders, live: K.DIR.live, photo: '' };
const uid = () => Math.random().toString(36).slice(2, 10);
const fsp = fs.promises;
async function entries(dir) {
  try {
    return (await fsp.readdir(dir, { withFileTypes: true }))
      .filter((d) => !(d.isDirectory() && K.IGNORE_DIRS.includes(K.low(d.name.trim()))))
      .map((d) => ({ name: d.name, dir: d.isDirectory() }));
  } catch { return []; }
}

/** Что за картинки — по подписи (одно на все файлы) */
function kindFromText(text) {
  const t = K.low(text);
  if (/фото\s*(товар|плитк)|товарн|фото\s+артикул|product/.test(t)) return 'photo';
  if (/фейс|face|текстур|лиц/.test(t)) return 'face';
  if (/рендер|визуал|візуал|интерьер|інтер|render/.test(t)) return 'render';
  if (/жив|live/.test(t)) return 'live';
  return null;
}
/** Что за картинка — по имени файла, если подпись не сказала */
function kindFromName(file, model) {
  const st = K.stem(path.basename(file));
  if (/(?:^|[_\s])fr\s*0*\d{1,2}$/i.test(st)) return 'face';
  const m = /\s-\s*([^\s-]+)\s*$/.exec(st);
  if (m && findArt(model, m[1])) return 'photo';
  if (/_/.test(st) && K.findFmt(st) && !/\s/.test(st.trim())) return 'face';
  return null;
}
const isVideo = (f) => K.VIDEO.includes(K.ext(f));
/** Артикул из текста: как в таблице, латиницей вместо похожей кириллицы (GAА01 = GAA01) и с цифрой сорта на конце */
function findArt(model, w) {
  const a = String(w || '').trim().toLowerCase(); if (!a || !/\d/.test(a)) return null;
  const hit = model.byArticle.get(a) || model.byArticle.get(a.slice(0, -1)); if (hit) return hit;
  if (!model._latArt) { model._latArt = new Map(); for (const r of model.rows) model._latArt.set(K.lat(String(r.article)).toLowerCase(), r); }
  const l = K.lat(a); return model._latArt.get(l) || model._latArt.get(l.slice(0, -1)) || null;
}

/** Разбор подписи: форматы, латинские слова, теги, другие коллекции в скобках, артикулы */
function readCaption(text, model, collName) {
  let t = String(text || '');
  const others = []; t = t.replace(/\(([^()]*)\)/g, (m, x) => { for (const it of x.split(/\s*,\s*/)) if (it.trim()) others.push(K.ws1 ? it.trim() : it.trim()); return ' '; });
  const fmts = K.allFmts(t);
  const low = K.low(t);
  const tags = { main: /\bmain\b|главн|головн/.test(low), ai: /\bai\b|\bии\b|\bші\b|нейросет|нейромереж/.test(low), closeUp: /close\s*up|крупн|великий план/.test(low) };
  const arts = [];
  let rest = t;
  for (const w of t.split(/[\s,;]+/)) { const r = findArt(model, w); if (r) { arts.push(r); rest = rest.replace(w, ' '); } } // артикул в цвет не попадает
  for (const f of fmts) rest = rest.replace(f.raw, ' ');
  const collW = new Set(String(collName || '').split(/\s+/).map(K.squash));
  const latin = K.words(rest.replace(/[а-яёіїєґ'’]+/gi, ' ')).filter((w) => !['main', 'ai', 'close', 'up', 'CloseUp', 'in', 'for', 'to'].includes(w) && !/^\d+$/.test(w) && !arts.some((r) => K.squash(r.article) === K.squash(w)) && !collW.has(K.squash(w)));
  return { fmts, tags, others, arts, latin };
}

class Planner {
  constructor(ctx) { Object.assign(this, ctx); this.items = []; this.renames = []; this.mkdirs = []; this.warnings = []; this.taken = new Set(); }

  async scan() {
    const dir = this.dir;
    // папку коллекции читаем строго: нет доступа (VPN отключился) — не делаем вид, что папка пустая
    try { await fsp.readdir(dir); } catch (e) { const err = new Error(`нет доступа к папке коллекции (${dir}) — похоже, пропала сеть или VPN`); err.net = true; throw err; }
    const all = await entries(dir);
    this.rootFiles = all.filter((e) => !e.dir).map((e) => e.name);
    this.sub = {}; // вид → фактическое имя папки (или null)
    for (const e of all.filter((x) => x.dir)) {
      const canon = K.SUBDIR_FIX[K.low(e.name.trim())];
      if (!canon) continue;
      const kind = Object.keys(SUB).find((k) => SUB[k] === canon);
      if (this.sub[kind] === undefined) this.sub[kind] = e.name;
    }
    // служебные папки: варианты названий — переименовать в правильные (через временное имя, если отличается только регистр)
    for (const kind of ['face', 'render', 'live']) {
      const have = this.sub[kind]; const want = SUB[kind];
      if (have && have !== want) this.renames.push({ from: path.join(dir, have), to: path.join(dir, want), why: `служебная папка называется «${want}»`, dir: true });
      if (!have) this.mkdirs.push(path.join(dir, want));
    }
    this.faceDirs = []; // [{name, fmt, words, feat, files[]}]
    const facesDir = path.join(dir, this.sub.face || SUB.face);
    for (const e of await entries(facesDir)) {
      if (!e.dir) continue;
      const fmt = K.findFmt(e.name); const rest = fmt ? e.name.replace(fmt.raw, ' ').replace(/^[\s_]+/, '') : e.name;
      const w = K.words(rest);
      this.faceDirs.push({ name: e.name, fmt, words: w.filter((x) => !K.FEATURES.includes(x)), feat: w.filter((x) => K.FEATURES.includes(x)), files: (await entries(path.join(facesDir, e.name))).filter((x) => !x.dir).map((x) => x.name) });
    }
    this.renderFiles = (await entries(path.join(dir, this.sub.render || SUB.render))).filter((e) => !e.dir).map((e) => e.name);
    this.liveFiles = (await entries(path.join(dir, this.sub.live || SUB.live))).filter((e) => !e.dir).map((e) => e.name);
    // товары коллекции: по названию (и второму названию в скобках), только своего бренда, если папка лежит в папке бренда
    const keys = new Set(K.collKeys(this.collName));
    const top = String(this.parent || '').split(/[\\/]/)[0];
    const brandFolder = ['Terragres', 'Primavera', 'BrickStyle', 'GoldenTile', 'Deseo'].find((b) => K.low(b) === K.low(top)) || '';
    this.brandFolder = brandFolder;
    const mine = (r) => K.collKeys(r.collection).some((k) => keys.has(k));
    this.goneList = this.model.rows.filter((r) => mine(r) && K.gone(r));
    this.products = this.model.rows.filter((r) => mine(r) && !K.gone(r) && (!brandFolder || !K.brandOf(r.tm) || K.brandOf(r.tm) === brandFolder));
    this.collFmts = this.products.map(K.productFmt).filter(Boolean);
    this.twins = K.twinsOf(this.products); // Sweet Home: рельефному «близнецу» — «relief» в имени
    // фото товаров в корне: артикул → слова цвета
    this.photos = new Map();
    for (const f of this.rootFiles.filter(K.isImg)) {
      const p = K.parseProductPhoto(f, this.collName); if (!p) continue;
      const key = K.lat(p.art).toUpperCase();
      const rec = this.products.find((r) => K.lat(r.article).toUpperCase() === key || K.lat(r.article).toUpperCase() === key.slice(0, -1));
      if (rec) this.photos.set(rec.article, { file: f, words: p.words, fmt: p.fmt });
    }
    this.vocab = new Set(); this.phrases = new Set();
    for (const r of this.products) { const c = this.colorOf(r); if (c) { this.phrases.add(c); for (const w of c.split(' ')) this.vocab.add(w); } }
  }

  /** Цвет товара по-английски: из имени его фото → из папки его текстур → выученный/словарь */
  colorOf(rec) {
    if (this.override && this.override[rec.article]) return this.override[rec.article];
    const ph = this.photos.get(rec.article); if (ph && ph.words.length) return ph.words.join(' ');
    const g = colorsEn.guess(rec.color); return g ? g.color : null;
  }
  /** Товары, которым подходит описание: формат, цвет (точно), особенности */
  match(fmt, color, feat) {
    return this.products.filter((r) => {
      const pf = K.productFmt(r); if (fmt && !K.sameFmt(fmt, pf)) return false;
      if (color) { const c = this.colorOf(r); if (!c || c.split(' ').sort().join(' ') !== color.split(' ').sort().join(' ')) return false; }
      if (feat && feat.length) { const pfeat = K.featuresOf(r).concat(K.reliefDecor(r) ? ['relief'] : []); if (K.normFeat(feat, [r]).some((f) => f !== 'plane' && !pfeat.includes(f))) return false; }
      return true;
    });
  }
  /** Выделить из слов цвета коллекции (длинные фразы первыми: light grey) */
  colorsIn(ws) {
    const phr = [...this.phrases].map((p) => p.split(' ')).sort((a, b) => b.length - a.length);
    const out = []; const rest = []; let i = 0;
    while (i < ws.length) {
      const hit = phr.find((p) => p.every((w, j) => ws[i + j] === w));
      if (hit) { out.push(hit.join(' ')); i += hit.length; continue; }
      if (K.COLOR_WORDS.includes(ws[i]) && ws[i] !== 'light' && ws[i] !== 'dark') { out.push(ws[i]); i++; continue; }
      rest.push(ws[i]); i++;
    }
    return { colors: [...new Set(out)], rest };
  }
  /** Свободное имя: если занято — _1, _2 перед « main» */
  free(dirAbs, name, existing) {
    const has = (n) => existing.some((x) => K.low(x) === K.low(n)) || this.taken.has(K.low(path.join(dirAbs, n)));
    if (!has(name)) { this.taken.add(K.low(path.join(dirAbs, name))); return { name, numbered: false }; }
    const e = K.ext(name); let st = K.stem(name); const main = / main$/.test(st); if (main) st = st.slice(0, -5);
    for (let i = 1; i < 100; i++) { const n = st + '_' + i + (main ? ' main' : '') + '.' + e; if (!has(n)) { this.taken.add(K.low(path.join(dirAbs, n))); return { name: n, numbered: true }; } }
    return { name, numbered: false, clash: true };
  }
  item(src, kind, o) {
    const it = Object.assign({ id: uid(), src, srcName: path.basename(src), kind, sub: SUB[kind], folder: '', name: '', why: [], warn: [], error: '', ask: '', action: 'copy' }, o);
    this.items.push(it); return it;
  }

  async build(files, text) {
    const images = require('./images');
    const kindAll = kindFromText(text);
    this.caption = text;
    this.update = /обнов|замен|замін|оновл|нов(?:ая|ую|а|у)\s+верс|переза/i.test(String(text || ''));
    const cap = readCaption(text, this.model, this.collName);
    // пары TIF/PSD + JPG с одинаковым именем — один и тот же рендер
    const byStem = new Map(); for (const f of files) { const s = K.low(K.stem(path.basename(f))); byStem.set(s, (byStem.get(s) || []).concat(f)); }
    const facePlanned = [];
    for (const f of files) {
      const base = path.basename(f); const e = K.ext(base);
      if (isVideo(f)) { this.item(f, 'live', { error: 'Видео в папки коллекции не кладём' }); continue; }
      const kind = kindAll || kindFromName(f, this.model);
      if (!kind) { this.item(f, 'render', { error: 'Не понял, что это: напишите «фейсы», «рендеры», «живые фото» или «фото товара»' }); continue; }
      if (['tif', 'tiff', 'psd'].includes(e) && kind !== 'render') { this.item(f, kind, { error: `${e.toUpperCase()} кладём только в «${K.DIR.renders}» (рядом с JPG)` }); continue; }
      if (!['jpg', 'jpeg', 'png', 'tif', 'tiff', 'psd'].includes(e)) { this.item(f, kind, { error: 'Это не картинка JPG/PNG' }); continue; }
      const size = ['jpg', 'jpeg', 'png', 'tif', 'tiff'].includes(e) ? await images.size(f) : null;
      const before = this.items.length;
      if (kind === 'face') facePlanned.push(await this.face(f, cap, size));
      else if (kind === 'photo') await this.photo(f, cap, size);
      else await this.scene(f, kind, cap, size, byStem.get(K.low(K.stem(base))) || [f]);
      // цвет не sRGB — в плане видно заранее (переводится при добавлении)
      if (['jpg', 'jpeg'].includes(e)) {
        let col = null; try { const fd = fs.openSync(f, 'r'); const head = Buffer.alloc(Math.min(fs.fstatSync(fd).size, 4 << 20)); fs.readSync(fd, head, 0, head.length, 0); fs.closeSync(fd); col = images.jpegColor(head); } catch { /* не прочитался */ }
        if (col && !col.srgb) for (const it of this.items.slice(before)) if (it.src === f && !it.error && !it.upscale) it.why.push(`цвет ${images.colorName(col)} — переведу в sRGB (качество 95, 4:4:4): сайт показывает sRGB`);
      }
    }
    this.dupes();
    await this.photosFromFaces(facePlanned.filter(Boolean));
    // главная визуализация — одна на коллекцию
    const mains = this.items.filter((i) => i.kind === 'render' && !i.error && K.hasMain(i.name) && /\.(jpe?g|png)$/i.test(i.name));
    if (mains.length > 1) for (const m of mains.slice(1)) { m.name = K.noMain(K.stem(m.name)) + '.' + K.ext(m.name); m.warn.push('«main» может быть только у одной визуализации — оставил у первой'); }
  }

  // ---------- текстура ----------
  async face(f, cap, size) {
    const base = path.basename(f); let st = K.stem(base);
    // номер: «_fr1», «fr 01», «F1», «frame1», «_1» (решение Вита 30.11.2026)
    const why = []; let n = null; const nm = /(?:^|[_\s])(?:fr|f|frame)?[\s_]*0*(\d{1,2})\s*$/i.exec(st); if (nm && /fr|f|frame|_/i.test(nm[0])) { n = Number(nm[1]); st = st.slice(0, -nm[0].length); }
    // карта карвинга (только для визуализаций): одна папка на формат, к товарам не привязываем, не увеличиваем
    if (/carving[\s_]*mask/i.test(st) || /карт\p{L}*\s+карв|carving[\s_]*mask|маск/iu.test(this.caption || '')) return this.mask(f, st, n, cap);
    st = st.replace(/(?<!\d)(\d{2,4})[_\s](\d{2,4})(?![\dxх×])/u, '$1x$2'); // «600_600» → «600x600»
    const cut = K.cutCollection(st.replace(/_/g, ' '), this.collName) || (this.alias || []).map((a) => K.cutCollection(st.replace(/_/g, ' '), a)).find(Boolean);
    let mid = cut ? cut[0] : '';
    let fmt = K.findFmt(K.cmToMm(mid, this.collFmts)); if (fmt) mid = K.cmToMm(mid, this.collFmts).replace(fmt.raw, ' ');
    let ws = K.words(mid).filter((w) => !/^\d+$/.test(w));
    // файл из архива: папка внутри архива («600x600_grey», «Kassel/1200x600 light grey») — подсказка формата и цвета
    const hint = (this.hints && this.hints[f]) || '';
    if (hint && (!fmt || !ws.length)) {
      let h = hint.split(/[\\/]/).pop().replace(/(?<!\d)(\d{2,4})[_\s](\d{2,4})(?![\dxх×])/u, '$1x$2');
      const hc = K.cutCollection(h.replace(/_/g, ' '), this.collName); if (hc) h = hc[0];
      const hf = K.findFmt(K.cmToMm(h, this.collFmts));
      if (!fmt && hf) { fmt = hf; why.push('формат — по папке в архиве «' + hint + '»'); }
      if (!ws.length) { const hw = K.words(hf ? K.cmToMm(h, this.collFmts).replace(hf.raw, ' ') : h).filter((w) => !/^\d+$/.test(w) && !/^fr\d*$/.test(w)); if (hw.length) { ws = hw; why.push('цвет — по папке в архиве «' + hint + '»'); } }
    }
    if (!fmt && cap.fmts.length === 1) fmt = cap.fmts[0];
    if (!ws.length) ws = cap.latin;
    const feat = ws.filter((w) => K.FEATURES.includes(w)); const cw = this.colorsIn(ws.filter((w) => !K.FEATURES.includes(w)));
    let color = cw.colors.join(' ');
    if (!fmt) { const fs1 = [...new Map(this.collFmts.map((x) => [K.fmtKey(x), x])).values()]; if (fs1.length === 1) { fmt = fs1[0]; why.push('формат — единственный в коллекции'); } }
    if (!fmt) return void this.item(f, 'face', { error: 'Не вижу формат (в имени или подписи), а в коллекции их несколько' });
    let hits = this.match(fmt, color || null, feat);
    if (!hits.length && color) {
      // у товара ещё нет фото и цвет по-английски неизвестен — если в этом формате такой товар один, берём цвет из имени текстуры
      const blind = this.match(fmt, null, feat).filter((r) => !this.colorOf(r));
      if (blind.length === 1) { this.override = Object.assign(this.override || {}, { [blind[0].article]: color }); hits = blind; why.push(`цвет «${color}» для ${blind[0].article} (${blind[0].color}) — по имени текстуры`); }
    }
    if (!color) { const byFmt = this.match(fmt, null, feat); const cs = [...new Set(byFmt.map((r) => this.colorOf(r)).filter(Boolean))]; if (cs.length === 1) { color = cs[0]; hits = this.match(fmt, color, feat); why.push('цвет — единственный в этом формате'); } }
    if (!color) return void this.item(f, 'face', { error: 'Не вижу цвет (по-английски, как в именах фото товаров: ' + ([...this.phrases].join(', ') || 'их ещё нет') + ')' });
    if (!hits.length) {
      const g = this.goneList.find((r) => K.sameFmt(fmt, K.productFmt(r)));
      return void this.item(f, 'face', { error: `Не подходит ни одному действующему товару коллекции (${K.fmtTxt(fmt)} ${color})` + (g ? ` — может, это выведенный ${g.article}? Его не добавляю` : '') });
    }
    if (hits.every(K.mono)) return void this.item(f, 'face', { error: 'Это моноколор — текстуры ему не нужны' });
    const pfeat = K.normFeat(feat.concat(K.featuresOf(hits.find((r) => !K.reliefDecor(r)) || hits[0])), hits).filter((x) => x !== 'plane' && x !== 'relief');
    const want = K.faceFolder(fmt, color, pfeat);
    // уже есть папка этого формата и цвета — кладём туда (если название неправильное — переименуем)
    const ex = this.faceDirs.find((d) => d.fmt && K.sameFmt(d.fmt, fmt) && d.words.slice().sort().join(' ') === color.split(' ').sort().join(' '));
    let folder = want;
    if (ex) {
      folder = ex.name;
      if (ex.name !== want && !this.renames.some((r) => r.from.endsWith(path.sep + ex.name))) {
        this.renames.push({ from: path.join(this.dir, SUB.face, ex.name), to: path.join(this.dir, SUB.face, want), why: 'папка текстур: «формат_колір[ особливість]»', dir: true });
      }
      folder = want;
    }
    const dirAbs = path.join(this.dir, SUB.face, folder);
    const existing = ex ? ex.files : [];
    const nums = new Set(existing.map((x) => (/(?:^|[_\s])(?:fr|f|frame)?[\s_]*0*(\d{1,2})\s*$/i.exec(K.stem(x)) || [])[1]).filter(Boolean).map(Number));
    for (const t of this.items) if (t.kind === 'face' && t.folder === folder) nums.add(t.num);
    if (!n || nums.has(n)) { const was = n; n = 1; while (nums.has(n)) n++; if (was) why.push(`номер fr${was} уже занят — взял fr${n}`); }
    const name = K.faceFile(this.collName, fmt, color, pfeat, n, 'jpg');
    const it = this.item(f, 'face', { folder, name, num: n, why, fmt, color, dpi: 72, exists: !!ex });
    if (K.ext(f) === 'png') it.name = K.stem(name) + '.png';
    if (K.ext(f) !== 'png' && K.ext(f) !== 'jpg' && K.ext(f) !== 'jpeg') { it.error = 'Текстура должна быть JPG'; return null; }
    if (size) {
      const need = K.faceNorm(fmt); const long = Math.max(size.w, size.h);
      it.size = `${size.w}×${size.h}`;
      const r1 = size.w / size.h; const r2 = fmt.w / fmt.h;
      if (Math.abs(r1 - r2) / r2 > 0.05 && Math.abs(r1 - 1 / r2) / r2 > 0.05) it.warn.push(`пропорции картинки (${size.w}×${size.h}) не как у формата ${K.fmtTxt(fmt)}`);
      if (long < need) {
        const k = need / long; it.upscale = { nw: Math.round(size.w * k), nh: Math.round(size.h * k), need };
        it.why.push(`меньше нормы ${need} px — увеличу до ${it.upscale.nw}×${it.upscale.nh} (модель SwinIR), оригинал положу в общий архив «${K.DIR.common}»`);
        if (k > 4) it.warn.push('текстура меньше нормы больше чем вчетверо — после увеличения проверьте на глаз');
      }
    }
    return { it, hits, fmt, color };
  }

  /** Карта карвинга: «Faces/600x600_carving_mask/Колекція_carving_mask_600x600_frN.jpg» (решение Вита 30.11.2026) */
  mask(f, st, n, cap) {
    let s2 = st.replace(/(?<!\d)(\d{2,4})[_\s](\d{2,4})(?![\dxх×])/u, '$1x$2');
    let fmt = K.findFmt(K.cmToMm(s2, this.collFmts)) || (cap.fmts.length === 1 ? cap.fmts[0] : null);
    const why = [];
    if (!fmt) { const fs1 = [...new Map(this.collFmts.map((x) => [K.fmtKey(x), x])).values()]; if (fs1.length === 1) { fmt = fs1[0]; why.push('формат — единственный в коллекции'); } }
    if (!fmt) return void this.item(f, 'face', { error: 'Карта карвинга: не вижу формат (в имени или подписи)' });
    fmt = this.collFmts.find((p) => K.sameFmt(p, fmt)) || fmt;
    const folder = K.maskFolder(fmt);
    const ex = this.faceDirs.find((d) => /carving[\s_]*mask/i.test(d.name) && d.fmt && K.sameFmt(d.fmt, fmt));
    if (ex && ex.name !== folder && !this.renames.some((r) => r.from.endsWith(path.sep + ex.name))) this.renames.push({ from: path.join(this.dir, SUB.face, ex.name), to: path.join(this.dir, SUB.face, folder), why: 'папка карт карвинга: «формат_carving_mask»', dir: true });
    const nums = new Set((ex ? ex.files : []).map((x) => (/(?:^|[_\s])(?:fr|f|frame)?[\s_]*0*(\d{1,2})\s*$/i.exec(K.stem(x)) || [])[1]).filter(Boolean).map(Number));
    for (const t of this.items) if (t.mask && t.folder === folder) nums.add(t.num);
    if (!n || nums.has(n)) { const was = n; n = 1; while (nums.has(n)) n++; if (was) why.push(`номер fr${was} уже занят — взял fr${n}`); }
    why.push('карта карвинга — только для визуализаций, к товарам не привязываю, не увеличиваю');
    const it = this.item(f, 'face', { folder, name: K.maskFile(this.collName, fmt, n, K.ext(f) === 'png' ? 'png' : 'jpg'), num: n, why, fmt, mask: true, dpi: 72 });
    if (!/\.(jpe?g|png)$/i.test(f)) it.error = 'Карта карвинга должна быть JPG';
    return null;
  }

  // ---------- фото товара ----------
  async photo(f, cap, size) {
    const base = path.basename(f);
    let rec = null; const m = /\s-\s*([^\s-]+)\s*$/.exec(K.stem(base));
    if (m) rec = findArt(this.model, m[1]);
    if (!rec && cap.arts.length === 1) rec = cap.arts[0];
    if (!rec) return void this.item(f, 'photo', { error: 'Не вижу артикул (в имени «… - АРТИКУЛ» или в подписи)' });
    if (K.gone(rec)) return void this.item(f, 'photo', { error: `Товар ${rec.article} выведен (${rec.status}) — фото не добавляю` });
    if (!K.collKeys(rec.collection).some((k) => K.collKeys(this.collName).includes(k))) return void this.item(f, 'photo', { error: `Артикул ${rec.article} из коллекции «${rec.collection}», а не ${this.collName}` });
    const pf = K.productFmt(rec);
    if (!pf || !pf.t) return void this.item(f, 'photo', { error: `У ${rec.article} в таблице нет формата или толщины — без них имя не составить` });
    const nf = K.findFmt(K.stem(base)); const why = [];
    if (nf && !K.sameFmt(nf, pf)) return void this.item(f, 'photo', { error: `В имени формат ${nf.txt}, а у товара ${pf.txt}` });
    let color = this.colorOf(rec);
    if (!color && cap.latin.length) color = this.colorsIn(cap.latin).colors.join(' ') || cap.latin.join(' ');
    if (!color) return void this.item(f, 'photo', { error: `Не знаю, как цвет «${rec.color}» написать по-английски. Напишите, например: «${rec.article} цвет light grey»`, needColor: rec.article });
    const name = K.productPhotoName(rec, color, { relief: this.twins.get(rec.article) === 'r' });
    if (this.twins.get(rec.article) === 'r') why.push('рельефный декор того же цвета и формата, что и базовая плитка, — пишу «relief»');
    const old = this.photos.get(rec.article);
    const it = this.item(f, 'photo', { name, why, article: rec.article, dpi: 64 });
    if (K.ext(f) === 'png') it.warn.push('фото товара лучше в JPG');
    if (old) {
      it.ask = `Фото ${rec.article} уже есть: «${old.file}». Заменить? Старое уйдёт в общий архив «${K.DIR.common}»`; it.replace = old.file;
      if (K.low(old.file) === K.low(name)) it.sameName = true;
    }
    if (size) {
      const need = K.photoNorm(pf); const long = Math.max(size.w, size.h); it.size = `${size.w}×${size.h}`;
      if (long < need * 0.6) { it.ask = (it.ask ? it.ask + '. ' : '') + `Фото очень маленькое: ${size.w}×${size.h}, норма ${need} px по длинной стороне. Всё равно добавить?`; }
      else if (long < need) it.warn.push(`меньше нормы: ${size.w}×${size.h}, норма ${need} px — фото товара не увеличиваю`);
      const brick = K.brandOf(rec.tm) === 'BrickStyle' || /brickstyle/i.test(this.parent || '');
      const r1 = size.w / size.h; const r2 = pf.w / pf.h;
      if (!brick && Math.abs(r1 - r2) / r2 > 0.05 && Math.abs(r1 - 1 / r2) / r2 > 0.05) it.warn.push(`пропорции фото (${size.w}×${size.h}) не как у плитки ${K.fmtTxt(pf)}`);
    }
    if (!this.photos.has(rec.article)) this.photos.set(rec.article, { file: name, words: color.split(' '), fmt: pf });
  }

  /** Другая коллекция в скобках: «Garda» → «Garda ivory 75x300 glossy» — цвет и формат, если они у неё одни, поверхность — если однозначна */
  fillOther(text) {
    const all = [...this.model.collections.values()].filter((c) => K.squash(K.collMain(c.name)) !== K.squash(this.collName));
    let coll = null; for (const c of all) { const m = K.collMain(c.name); if (K.startsColl(text, m) && (!coll || m.length > K.collMain(coll.name).length)) coll = c; }
    if (!coll) return text;
    const main = K.collMain(coll.name); const cut = K.cutCollection(text, main); if (!cut) return text;
    let r = cut[0]; const f = K.findFmt(r); if (f) r = r.replace(f.raw, ' ');
    const ws = K.words(r); const feat = ws.filter((w) => K.FEATURES.includes(w)); let col = ws.filter((w) => !K.FEATURES.includes(w)).join(' ');
    const recs = this.model.rows.filter((x) => K.collKeys(x.collection).some((k) => K.collKeys(coll.name).includes(k)) && !K.gone(x));
    if (!recs.length) return text;
    const en = (x) => { const g = colorsEn.guess(x.color); return g ? g.color : null; };
    const cols = [...new Set(recs.map(en))];
    if (!col && cols.length === 1 && cols[0]) col = cols[0];
    const fms = [...new Map(recs.map(K.productFmt).filter(Boolean).map((x) => [K.fmtKey(x), x])).values()];
    const fo = f || (fms.length === 1 ? fms[0] : null);
    let ft = K.normFeat(feat, recs);
    if (!ft.some((x) => K.SURFACE_VALUES.includes(x))) {
      const pick = recs.filter((x) => (!fo || K.sameFmt(fo, K.productFmt(x))) && (!col || en(x) === col));
      const sf = K.surfOf(pick); if (pick.length && sf.length) ft = sf.concat(ft);
    }
    return [main, col, fo ? K.fmtTxt(fo) : '', ft.length ? K.showFeat(ft.join(' ')) : ''].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
  }

  /** Описание рендера/живого фото по имени файла — без «main», номера _1 и регистра: «то же самое, как ни записано» */
  sceneKey(file) {
    let st = K.fixMixed(K.stem(path.basename(file))).replace(/(?<!\d)(\d{2,4})_(\d{2,4})(?![\dxх×])/u, '$1x$2');
    const others = []; st = st.replace(/\(([^()]*)\)/g, (m, x) => { for (const it of x.split(/\s*,\s*/)) if (it.trim()) others.push(K.squash(it)); return ' '; });
    const cut = K.cutCollection(st.replace(/_/g, ' '), this.collName) || (this.alias || []).map((a) => K.cutCollection(st.replace(/_/g, ' '), a)).find(Boolean);
    if (!cut) return null;
    let rest = K.cmToMm(cut[0], this.collFmts); const fmts = K.allFmts(rest); for (const x of fmts) rest = rest.replace(x.raw, ' ');
    const closeUp = /close\s*_?up|closeup|clodeup|closup|closeap/i.test(rest); const ai = /(?:^|[\s_])ai(?=[\s_]|$)/i.test(rest);
    const ws = K.words(rest).filter((w) => !['main', 'ai', 'CloseUp', 'close', 'up', 'копия', 'копія', 'copy'].includes(w) && !/^(?:fr)?\d{1,3}$/.test(w) && !K.SCENE.includes(w));
    return this.keyOf(this.colorsIn(ws.filter((w) => !K.FEATURES.includes(w))).colors, fmts, ws.filter((w) => K.FEATURES.includes(w)), closeUp, ai, others);
  }
  keyOf(colors, fmts, feat, closeUp, ai, others) {
    return [colors.map((c) => c.split(' ').sort().join(' ')).sort().join(','), [...new Set(fmts.map(K.fmtKey))].sort().join(','), [...new Set(feat)].sort().join(','), closeUp ? 'C' : '', ai ? 'A' : '', others.map(K.squash).sort().join(',')].join('|');
  }

  // ---------- рендер / живое фото ----------
  async scene(f, kind, cap, size, pair) {
    const base = path.basename(f); const e = K.ext(base); const live = kind === 'live';
    let st = K.fixMixed(K.stem(base)).replace(/(?<!\d)(\d{2,4})_(\d{2,4})(?![\dxх×])/u, '$1x$2'); const others = [...cap.others];
    // «main» внутри скобок — переносим в конец имени (решение Вита 30.11.2026)
    let mainIn = false;
    st = st.replace(/\(([^()]*)\)/g, (mm, x) => {
      const y = x.replace(/(?:^|(?<=[\s_,]))main(?=[\s_,]|$)/gi, () => { mainIn = true; return ' '; });
      for (const it of y.split(/\s*,\s*/)) if (it.replace(/_/g, ' ').trim()) others.push(it.replace(/_/g, ' ').replace(/\s+/g, ' ').trim());
      return ' ';
    });
    if (/\+/.test(st)) { const parts = st.split('+'); st = parts.shift(); for (const p of parts) others.push(p.replace(/_/g, ' ').trim()); }
    const cut = K.cutCollection(st, this.collName) || (this.alias || []).map((a) => K.cutCollection(st, a)).find(Boolean);
    let rest = cut ? cut[0] : '';
    rest = K.cmToMm(rest, this.collFmts);
    let fmts = K.allFmts(rest); for (const x of fmts) rest = rest.replace(x.raw, ' ');
    if (!fmts.length) fmts = cap.fmts.map((x) => K.findFmt(K.cmToMm(x.raw, this.collFmts)));
    const low = K.low(rest);
    const tags = { main: mainIn || /(?:^|[\s_])main(?=[\s_]|$)/i.test(rest) || cap.tags.main, ai: /(?:^|[\s_])ai(?=[\s_]|$)/i.test(rest) || cap.tags.ai, closeUp: /close\s*_?up|closeup|clodeup|closup|closeap/i.test(low) || cap.tags.closeUp };
    let ws = K.words(rest).filter((w) => !['main', 'ai', 'CloseUp', 'close', 'up', 'копия', 'копія', 'copy'].includes(w) && !/^(?:fr)?\d{1,3}$/.test(w) && !K.SCENE.includes(w));
    if (!ws.length) ws = cap.latin.filter((w) => !K.SCENE.includes(w));
    let feat = ws.filter((w) => K.FEATURES.includes(w));
    const cw = this.colorsIn(ws.filter((w) => !K.FEATURES.includes(w)));
    const why = []; const warn = [];
    const uniq = [...new Map(fmts.map((x) => [K.fmtKey(x), x])).values()];
    if (!uniq.length) { const all = [...new Map(this.collFmts.map((x) => [K.fmtKey(x), x])).values()]; if (all.length === 1) { uniq.push(all[0]); why.push('формат — единственный в коллекции'); } }
    if (!uniq.length) return void this.item(f, kind, { error: 'Не вижу формат (в имени или подписи), а в коллекции их несколько: ' + [...new Set(this.collFmts.map((x) => K.fmtTxt(x)))].join(', ') });
    for (const x of uniq) if (!this.collFmts.some((p) => K.sameFmt(p, x))) return void this.item(f, kind, { error: `Формата ${K.fmtTxt(x)} нет у товаров коллекции` });
    let colors = cw.colors.slice();
    // декор без цвета («Easy Mix terrazzo»): если такой декор в этих форматах одного цвета — дописываем цвет, если нескольких — спрашиваем (решение Вита 01.12.2026)
    if (cw.rest.length) {
      const cand = [...this.phrases].filter((ph) => cw.rest.every((w) => ph.split(' ').includes(w)) && uniq.some((x) => this.match(x, ph, []).length));
      if (cand.length === 1) { colors.push(cand[0]); why.push(`дописал цвет: «${cand[0]}» — «${cw.rest.join(' ')}» в этом формате только такого цвета`); }
      else if (cand.length > 1) return void this.item(f, kind, { error: `«${cw.rest.join(' ')}» есть в нескольких цветах: ${cand.join('; ')} — напишите в подписи, какой` });
      else warn.push('не понял слова «' + cw.rest.join(' ') + '» — в имя не пишу (в имени только коллекция, цвет, формат, особенность)');
    }
    // цвет не указан, а у коллекции он один — дописываем (решение Вита 30.11.2026)
    if (!colors.length && this.phrases.size === 1) { colors = [...this.phrases]; why.push(`дописал цвет «${colors[0]}» — он у коллекции один`); }
    for (const c of colors) if (!uniq.some((x) => this.match(x, c, []).length)) return void this.item(f, kind, { error: `Цвета «${c}» в формате ${uniq.map((x) => K.fmtTxt(x)).join(', ')} нет в действующем ассортименте` });
    // поверхность (кроме обычной матовой) — везде; не написана — по таблице, если у всех товаров картинки она одинаковая (решение Вита 01.12.2026)
    let hits = this.products.filter((r) => uniq.some((x) => K.sameFmt(x, K.productFmt(r))) && (!colors.length || colors.includes(this.colorOf(r))));
    // без «relief» — это базовая плитка, а не её рельефный «близнец»; с «relief» — рельефный (решение Вита 03.12.2026)
    if (!feat.includes('relief') && hits.some((r) => this.twins.get(r.article) === 'b')) hits = hits.filter((r) => this.twins.get(r.article) !== 'r');
    else if (feat.includes('relief') && hits.some((r) => this.twins.get(r.article) === 'r')) hits = hits.filter((r) => this.twins.get(r.article) !== 'b');
    feat = K.normFeat(feat, hits);
    if (hits.length && !feat.some((x) => K.SURFACE_VALUES.includes(x))) { const sf = K.surfOf(hits); if (sf.length) { feat = sf.concat(feat); why.push(`дописал поверхность «${K.showFeat(sf.join(' '))}» — по таблице`); } }
    // другие коллекции в скобках: один цвет / один формат / поверхность той коллекции — дописываем (решение Вита 30.11 и 01.12.2026)
    for (let i = 0; i < others.length; i++) { const o = this.fillOther(others[i]); if (o !== others[i]) { why.push(`в скобках: «${others[i]}» → «${o}»`); others[i] = o; } }
    // формат пишем, как у товара в таблице (600x1200 → как в таблице)
    const fmtOut = uniq.map((x) => this.collFmts.find((p) => K.sameFmt(p, x)) || x);
    const sub = SUB[kind]; const dirAbs = path.join(this.dir, sub);
    const existing = live ? this.liveFiles : this.renderFiles;
    const isPic = ['jpg', 'jpeg', 'png'].includes(e);
    // TIF/PSD: имя как у JPG-пары
    const jpgPair = pair.find((x) => ['jpg', 'jpeg'].includes(K.ext(x)));
    if (!isPic && jpgPair && jpgPair !== f) { this.pending = this.pending || []; this.pending.push({ f, jpg: jpgPair, kind }); return; }
    const name0 = K.sceneName({ collection: this.collName, colors, formats: fmtOut, feat, closeUp: tags.closeUp, ai: tags.ai, others: others.map((o) => o.replace(/\s+/g, ' ').trim()), main: tags.main && !live, live, ext: isPic ? e : 'jpg' });
    const fr = this.free(dirAbs, name0, existing.filter((x) => K.isImg(x) || ['tif', 'tiff', 'psd'].includes(K.ext(x))).map((x) => K.stem(x) + '.' + (isPic ? K.ext(name0) : 'jpg')));
    if (fr.numbered) why.push('такое имя уже есть — добавил номер');
    const it = this.item(f, kind, { name: fr.name, why, warn, dpi: 0 });
    // новая версия уже лежащей картинки: то же описание (как бы ни было записано имя) или очень похожая картинка
    if (isPic) {
      const images = require('./images');
      const key = this.keyOf(colors, fmtOut, feat, tags.closeUp, tags.ai, others);
      const pics = existing.filter((x) => /\.(jpe?g|png)$/i.test(x));
      const sameDesc = pics.filter((x) => this.sceneKey(x) === key);
      let old = null; let how = ''; let olds = [];
      // все версии этой картинки (X, X_1, X_2 — то же описание и похожи) — заменяются вместе; другие ракурсы с тем же описанием не похожи и остаются
      for (const x of sameDesc) if (!this.items.some((o) => (o.replaceAll || [o.replaceScene]).includes(x)) && await images.looksLike(f, path.join(dirAbs, x))) olds.push(x);
      if (olds.length) { old = olds[0]; how = 'то же описание и очень похожая картинка'; }
      let weak = false; // совпало только описание, картинка другая — галочку не ставим, решает человек
      if (!old && this.update) {
        // «обнови»: та же сцена с тем же описанием. Другие пропорции кадра (комната 4:3 и плита 16:9) — это другая визуализация, не версия
        const free = sameDesc.filter((x) => !this.items.some((o) => (o.replaceAll || [o.replaceScene]).includes(x)));
        if (free.length === 1 && await images.sameShape(f, path.join(dirAbs, free[0]))) { old = free[0]; how = 'то же описание, но картинка заметно отличается — проверьте, что это та же сцена'; weak = true; }
        else for (const x of pics) if (await images.looksLike(f, path.join(dirAbs, x))) { old = x; how = 'очень похожая картинка'; break; }
      }
      if (old && !this.items.some((o) => (o.replaceAll || [o.replaceScene]).includes(old))) {
        if (!olds.length) olds = [old];
        const wasMain = olds.some((x) => K.hasMain(x)) && !live;
        let canon = K.sceneName({ collection: this.collName, colors, formats: fmtOut, feat, closeUp: tags.closeUp, ai: tags.ai, others: others.map((o) => o.replace(/\s+/g, ' ').trim()), main: (tags.main || wasMain) && !live, live, ext: e });
        // имя занято другой картинкой (не той, что заменяем) — новая встаёт под именем старой
        if (existing.some((x) => K.low(x) === K.low(canon)) && !olds.some((x) => K.low(x) === K.low(canon))) canon = K.stem(old) + '.' + e;
        it.replaceScene = old; it.replaceAll = olds; it.replaceName = canon; it.askYes = !!this.update && !weak;
        it.ask = `Похоже, это новая версия ${olds.map((x) => '«' + x + '»').join(' и ')} (${how}). Заменить? ${olds.length > 1 ? 'Старые уйдут' : 'Старая уйдёт'} в общий архив «${K.DIR.common}», новая встанет на ${olds.length > 1 ? 'их' : 'её'} место: «${canon}»` + (wasMain && !tags.main ? ' — главной останется она' : '');
      }
    }
    if (!isPic) {
      if (e === 'psd') { it.error = 'PSD без JPG с тем же именем — сайт его не увидит. Приложите JPG вместе с PSD'; return; }
      it.action = 'tif'; it.tifName = K.stem(fr.name) + '.' + e; // TIF кладём как есть + делаем JPG с тем же именем
      if (size && size.pages > 1) it.warn.push('в TIF несколько слоёв/страниц — лучше сохранить без слоёв');
      it.why.push('сделаю рядом JPG с тем же именем (максимальное качество) — сайт берёт только JPG');
    }
    if (tags.main && !live && !it.replaceScene) {
      const curMain = this.renderFiles.filter((x) => K.hasMain(x));
      if (curMain.length) {
        it.ask = `Главная визуализация уже есть: «${curMain.join('», «')}». Сделать главной новую? Тогда у старой «main» уберу (переименую)`;
        it.mainSwap = curMain; it.mainAlt = K.noMain(K.stem(fr.name)) + '.' + K.ext(fr.name);
      }
    }
    for (const o of others) if (!/^[A-Z]/.test(o) || !this.model.collections.has(K.low(o.split(' ')[0])) && ![...this.model.collections.values()].some((c) => K.squash(o).startsWith(K.squash(K.collMain(c.name))))) it.warn.push(`в скобках «${o}» — не нашёл такой коллекции`);
    for (const p of it.name ? K.nameProblems(it.name) : []) it.warn.push('имя: ' + p);
  }

  /** Та же картинка уже лежит в папке (или прислана дважды) — не добавляем. Сравнивается само изображение, а не имя */
  dupes() {
    const images = require('./images');
    const list = (d) => { try { return fs.readdirSync(d, { withFileTypes: true }).filter((e) => e.isFile()).map((e) => path.join(d, e.name)); } catch { return []; } };
    const list0 = (d) => { try { return fs.readdirSync(d, { withFileTypes: true }).filter((e) => e.isDirectory() && /^\d{4}-\d{2}-\d{2}$/.test(e.name)).map((e) => e.name); } catch { return []; } };
    const cache = {};
    // та же папка в общем архиве (по всем датам) — например, оригиналы увеличенных текстур
    const common = this.root ? path.join(this.root, K.DIR.common) : null;
    const dates = common ? list0(common) : [];
    const inCommon = (d) => (common ? dates.flatMap((x) => list(path.join(common, x, path.relative(this.root, d)))) : []);
    const where = (kind) => {
      if (cache[kind]) return cache[kind];
      let files = [];
      if (kind === 'photo') files = this.rootFiles.filter(K.isImg).map((f) => path.join(this.dir, f));
      else if (kind === 'face') {
        const fd = path.join(this.dir, this.sub.face || SUB.face);
        for (const d of this.faceDirs) { files.push(...list(path.join(fd, d.name))); files.push(...list(path.join(fd, d.name, K.DIR.arch))); files.push(...inCommon(path.join(fd, d.name))); }
      } else { const d = path.join(this.dir, this.sub[kind] || SUB[kind]); files = list(d).concat(list(path.join(d, K.DIR.arch)), inCommon(d)); }
      return (cache[kind] = files.filter((f) => /\.(jpe?g|png|tiff?)$/i.test(f)));
    };
    const seen = [];
    for (const it of this.items) {
      if (it.error || it.action === 'fromFace' || !/\.(jpe?g|png|tiff?)$/i.test(it.src)) continue;
      const same = images.findSame(it.src, where(it.kind));
      if (same) {
        const shown = path.relative(this.dir, same).startsWith('..') ? path.relative(this.root, same) : path.relative(this.dir, same);
        it.error = `уже есть: «${shown}» — та же картинка, не добавляю`; it.soft = true; it.dupe = true; continue;
      }
      const twin = images.findSame(it.src, seen.filter((x) => x.kind === it.kind).map((x) => x.src));
      if (twin) { it.error = `та же картинка, что «${path.basename(twin)}» — добавляю один раз`; it.soft = true; it.dupe = true; continue; }
      seen.push(it);
    }
    // пара TIF к пропущенному JPG — тоже пропускаем
    for (const p of this.pending || []) { const j = this.items.find((i) => i.src === p.jpg); if (j && j.dupe) p.dupe = true; }
  }

  /** TIF/PSD рядом с JPG — то же имя, что у JPG */
  pairs() {
    for (const p of this.pending || []) {
      const j = this.items.find((i) => i.src === p.jpg);
      if (!j || j.error) { this.item(p.f, p.kind, { error: j && j.dupe ? 'пара к картинке, которая уже есть — не добавляю' : 'Пропущено вместе с JPG', soft: !!(j && j.dupe) }); continue; }
      this.item(p.f, p.kind, { name: K.stem(j.name) + '.' + K.ext(p.f), why: ['пара к ' + j.name], pairOf: j.id, dpi: 0, action: 'copy' });
    }
  }

  /** Раздел 7: фото товара из текстуры — для товаров, у которых текстура есть, а фото нет или оно меньше */
  async photosFromFaces(planned) {
    const images = require('./images');
    const groups = new Map(); // формат → [папка → товары] в порядке строк таблицы
    this.noPhoto = []; // почему фото товара не предложено — показать, если о нём просили
    for (const r of this.products) {
      const pl = planned.find((p) => p.hits.includes(r)); if (!pl) continue;
      // рельефный «близнец» базовой плитки (Sweet Home SMА06) берёт фото у базовой; просто рельефная плитка (Alpina Wood) — нет
      if (K.mono(r)) { this.noPhoto.push(`${r.article}: моноколор — фото из текстуры не делаю`); continue; }
      if (this.twins.get(r.article) === 'r') { this.noPhoto.push(`${r.article}: рельефный вариант базовой плитки — фото не делаю`); continue; }
      if (K.brandOf(r.tm) === 'BrickStyle' || /brickstyle/i.test(this.parent || '')) { this.noPhoto.push(`${r.article}: BrickStyle — фото из текстуры не делаю`); continue; }
      const c = this.colorOf(r); if (!c) { this.noPhoto.push(`${r.article}: не знаю цвет по-английски — напишите «${r.article} цвет grey»`); continue; }
      const pf = K.productFmt(r); if (!pf || !pf.t) { this.noPhoto.push(`${r.article}: в таблице нет формата или толщины`); continue; }
      const folder = pl.it.folder; const k = K.fmtKey(pf);
      if (!groups.has(k)) groups.set(k, new Map());
      const g = groups.get(k); if (!g.has(folder)) g.set(folder, []); g.get(folder).push(r);
    }
    for (const byFolder of groups.values()) {
      let i = 0;
      for (const [folder, recs] of byFolder) {
        // текстуры папки: что уже лежит + что добавляем сейчас
        const ex = (this.faceDirs.find((d) => d.name === folder) || { files: [] }).files.filter((x) => /\.jpe?g$/i.test(x)).map((x) => ({ n: Number((/fr0*(\d{1,2})\.\w+$/i.exec(x) || [])[1] || 99), file: path.join(this.dir, this.sub.face || SUB.face, folder, x), rel: x }));
        const add = this.items.filter((t) => t.kind === 'face' && t.folder === folder && !t.error && /\.jpe?g$/i.test(t.name)).map((t) => ({ n: t.num, file: t.src, item: t }));
        const frames = [...ex.filter((x) => !add.some((a) => a.n === x.n)), ...add].sort((a, b) => a.n - b.n);
        if (!frames.length) { for (const r of recs) this.noPhoto.push(`${r.article}: в папке ${folder} нет текстур JPG`); i++; continue; }
        const fr = frames[i % frames.length];
        for (const r of recs) {
          const old = this.photos.get(r.article);
          if (this.items.some((t) => t.kind === 'photo' && t.article === r.article)) { this.noPhoto.push(`${r.article}: фото товара прислали вместе с текстурами`); continue; }
          const pf = K.productFmt(r); const need = K.photoNorm(pf);
          if (fr.item && fr.item.upscale) { /* текстура будет увеличена — считаем по новому размеру */ }
          const fsz = fr.item ? (fr.item.upscale ? { w: fr.item.upscale.nw, h: fr.item.upscale.nh } : await images.size(fr.file)) : await images.size(fr.file);
          if (!fsz) { this.noPhoto.push(`${r.article}: не прочитал размер текстуры`); continue; }
          const osz = old ? await images.size(path.join(this.dir, old.file)) : null;
          const job = images.photoJob(fsz, { need, old: osz });
          const name = K.productPhotoName(r, this.colorOf(r), { relief: this.twins.get(r.article) === 'r' });
          const t = this.item(fr.file, 'photo', { action: 'fromFace', name, article: r.article, dpi: 64, job, faceItem: fr.item ? fr.item.id : null, faceRel: fr.rel ? [folder, fr.rel] : null, frame: fr.n, why: [`из текстуры ${folder}/fr${fr.n}: ${job.nw}×${job.nh}` + (job.rot ? ', повёрнута как старое фото' : '')] });
          t.srcName = `${SUB.face}/${folder}/…_fr${fr.n}`;
          if (job.skip) { t.error = job.skip; t.soft = true; continue; }
          if (old) { t.replace = old.file; t.why.push(`заменит «${old.file}» (${osz ? osz.w + '×' + osz.h : '?'}); старое — в общий архив «${K.DIR.common}»`); }
          t.optional = true;
        }
        i++;
      }
    }
  }
}

/** Построить план. ctx: { model, store, root, dir, parent, collName, alias[], override{} } */
async function plan(ctx, files, text) {
  // «81258 цвет light grey» — цвет по-английски для товара, у которого его ещё негде взять
  ctx.override = ctx.override || {};
  for (const m of String(text || '').matchAll(/([\p{L}\d]{4,})\s*[,:-]?\s*(?:цвет|колір|color)\s*[:-]?\s*([a-z][a-z ]*[a-z])/giu)) {
    const rec = findArt(ctx.model, m[1]);
    if (rec) ctx.override[rec.article] = K.colorText(m[2]);
  }
  const p = new Planner(ctx);
  await p.scan();
  await p.build(files, text);
  p.pairs();
  // просили «создай фото/изображение товара», а предложить нечего — сказать почему
  if (/(созда|сдела|зроб|ство)\S*.{0,30}(фото|изображ|зображ|картинк)\S*\s+товар/iu.test(String(text || '')) && !p.items.some((i) => i.action === 'fromFace' && !i.error)) {
    p.warnings.push('Фото товара не делаю: ' + ((p.noPhoto || []).length ? [...new Set(p.noPhoto)].join('; ') : 'в этих текстурах нет действующего товара с артикулом') + '.');
  }
  if (!p.products.length) p.warnings.push(`В таблице у ${ctx.collName} нет действующих товаров` + (p.brandFolder ? ` бренда ${p.brandFolder}` : '') + ' — проверьте коллекцию');
  if (p.goneList.length && p.items.some((i) => i.error && /выведен/.test(i.error))) p.warnings.push('Выведенные товары не добавляю; их файлы можно убрать в общий архив «_Архів»');
  return { items: p.items, renames: p.renames, mkdirs: p.mkdirs, warnings: p.warnings, dir: ctx.dir, collection: ctx.collName };
}

// ---------- выполнение ----------
/** Путь для журнала: всегда сетевой, \\192.168.2.230\Marketing\Katalog_optimize\… (как в журналах gt-files) */
function netPath(p, root, netRoot) {
  const rel = path.relative(root, p);
  return (netRoot || '\\\\192.168.2.230\\Marketing\\Katalog_optimize') + (rel ? '\\' + rel.split(/[\\/]/).join('\\') : '');
}
/** Переименовать, никогда не перезаписывая; если отличается только регистр — через временное имя */
function safeRename(from, to) {
  if (!fs.existsSync(from)) throw new Error('нет файла: ' + from);
  if (K.low(from) !== K.low(to) && fs.existsSync(to)) throw new Error('имя занято: ' + path.basename(to));
  if (K.low(from) === K.low(to)) { const tmp = to + '.~gt' + Math.floor(Math.random() * 9000 + 1000); fs.renameSync(from, tmp); fs.renameSync(tmp, to); } else fs.renameSync(from, to);
}
/** Сегодняшняя папка общего архива: Katalog_optimize\_Архів\ГГГГ-ММ-ДД */
function archDay(root) { const d = new Date(); const p2 = (n) => String(n).padStart(2, '0'); return path.join(root, K.DIR.common, `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`); }
/** Куда в общем архиве ляжет файл: тот же путь от корня каталога (имя занято — _1, _2) */
function archPath(file, root) {
  const rel = path.relative(root, file);
  let to = path.join(archDay(root), rel); let i = 1;
  while (fs.existsSync(to)) { to = path.join(archDay(root), path.dirname(rel), K.stem(path.basename(file)) + '_' + i + '.' + K.ext(file)); i++; }
  fs.mkdirSync(path.dirname(to), { recursive: true });
  return to;
}
/** Убрать файл в общий архив (перенос, не копия) */
function toArchive(file, root) { const to = archPath(file, root); fs.renameSync(file, to); return to; }
/** Удалить из общего архива папки дат старше days дней (0 — не удалять) */
function cleanArchive(root, days) {
  if (!days || days <= 0) return 0;
  const base = path.join(root, K.DIR.common); let n = 0;
  let list = []; try { list = fs.readdirSync(base); } catch { return 0; }
  const limit = Date.now() - days * 86400000;
  for (const d of list) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d); if (!m) continue;
    if (new Date(+m[1], +m[2] - 1, +m[3]).getTime() < limit) { try { fs.rmSync(path.join(base, d), { recursive: true, force: true }); n++; } catch { /* занято — в другой раз */ } }
  }
  return n;
}

/**
 * Выполнить план. opts.yes — id пунктов, на вопросы которых ответили «да»; opts.skip — id необязательных пунктов, с которых сняли галочку.
 * journal(fileName, entries) пишет журнал переименований. progress(text) — ход работы.
 */
async function run(planObj, opts, env) {
  const images = require('./images'); const upscale = require('./upscale');
  const yes = new Set((opts && opts.yes) || []); const skip = new Set((opts && opts.skip) || []);
  const res = { added: [], renamed: [], skipped: [], failed: [], archived: [], journal: [], made: [], notes: [] };
  const cleaned = cleanArchive(env.root, env.archiveDays === undefined ? 30 : Number(env.archiveDays));
  if (cleaned) res.notes.push(`Общий архив «${K.DIR.common}»: удалил папки старше ${env.archiveDays === undefined ? 30 : env.archiveDays} дней — ${cleaned}`);
  const J = (from, to, made) => res.journal.push({ from: netPath(from, env.root, env.netRoot), to: netPath(to, env.root, env.netRoot), made: (made || []).map((m) => netPath(m, env.root, env.netRoot)) });
  // папки создаём только внутри существующей папки коллекции: её нет — значит пропала сеть, а не «надо создать» (иначе можно создать каталог заново)
  const mk = (d) => { if (!fs.existsSync(planObj.dir)) { const e = new Error('нет папки коллекции — пропала сеть (VPN?)'); e.net = true; throw e; } const made = []; let cur = d; const chain = []; while (!fs.existsSync(cur)) { chain.unshift(cur); cur = path.dirname(cur); } for (const c of chain) { fs.mkdirSync(c); made.push(c); res.made.push(c); } return made; };
  // 1. служебные папки: правильные названия
  for (const r of planObj.renames.filter((x) => x.dir && !x.done)) {
    if (!fs.existsSync(r.from) && fs.existsSync(r.to)) { r.done = true; continue; }
    try { safeRename(r.from, r.to); r.done = true; J(r.from, r.to); res.renamed.push(`${path.basename(r.from)} → ${path.basename(r.to)}`); } catch (e) { res.failed.push(`${path.basename(r.from)}: ${e.message}`); }
  }
  for (const d of planObj.mkdirs) { try { mk(d); } catch (e) { res.failed.push(`папка ${path.basename(d)}: ${e.message}`); } }
  const byId = new Map(planObj.items.map((i) => [i.id, i]));
  const order = planObj.items.slice().sort((a, b) => (a.action === 'fromFace') - (b.action === 'fromFace')); // фото из текстур — после текстур
  let cur = null; // временный файл, который сейчас пишется
  for (const it of order) {
    if (it.done || it.error) continue;
    if (it.optional && skip.has(it.id)) { res.skipped.push(`${it.name}: не выбрано`); continue; }
    if (it.pairOf && !(byId.get(it.pairOf) || {}).done) { res.skipped.push(`${it.name}: пропущено вместе с JPG`); continue; }
    let name = it.name;
    if (it.pairOf) { const j = byId.get(it.pairOf); if (j && j.finalName) name = K.stem(j.finalName) + '.' + K.ext(it.name); }
    if (it.replaceScene && yes.has(it.id)) name = it.replaceName;
    if (it.ask && !yes.has(it.id) && it.replaceScene) { /* не заменять — добавить рядом под своим именем */ } else
    if (it.ask && !yes.has(it.id)) {
      if (it.mainSwap) name = it.mainAlt; // главной не делаем — добавляем без «main»
      else { res.skipped.push(`${it.srcName}: ${it.ask.split('?')[0]} — не подтверждено`); continue; }
    }
    const dir = path.join(planObj.dir, it.sub || '', it.folder || '');
    let dest = path.join(dir, name);
    try {
      if (env.progress) env.progress(`${KIND_RU[it.kind]}: ${name}`);
      const made = mk(dir);
      if (it.mainSwap && yes.has(it.id)) {
        for (const m of it.mainSwap) {
          const from = path.join(dir, m);
          // уже переименован: TIF ушёл вместе со своим JPG, или «main» сняли в прошлой попытке («Повторить»)
          if (!fs.existsSync(from)) continue;
          const st = K.noMain(K.stem(m)); let to = path.join(dir, st + '.' + K.ext(m)); let i = 1;
          while (fs.existsSync(to)) { to = path.join(dir, st + '_' + i + '.' + K.ext(m)); i++; }
          safeRename(from, to); J(from, to); res.renamed.push(`${m} → ${path.basename(to)} (снял «main»)`);
          // пара TIF/PSD — так же
          for (const sib of fs.readdirSync(dir)) if (sib !== m && K.stem(sib) === K.stem(m) && !K.isImg(sib)) { const f2 = path.join(dir, sib); const t2 = path.join(dir, K.stem(path.basename(to)) + '.' + K.ext(sib)); if (!fs.existsSync(t2)) { safeRename(f2, t2); J(f2, t2); } }
        }
      }
      // замена версии: какие старые файлы уходят. Имя занято чем-то другим — встаём под имя заменяемой (не затираем чужое)
      const repl = it.replaceScene && yes.has(it.id) ? (it.replaceAll || [it.replaceScene]).filter((x) => fs.existsSync(path.join(dir, x))) : [];
      const inRepl = (n) => repl.some((x) => K.low(x) === K.low(n));
      if (it.replaceScene && yes.has(it.id) && fs.existsSync(dest) && !inRepl(name)) {
        const alt = repl[0] ? K.stem(repl[0]) + '.' + K.ext(name) : null;
        if (!alt) throw new Error('файл с таким именем уже есть, а заменяемой старой версии в папке нет — не перезаписываю');
        name = alt; dest = path.join(dir, name);
      }
      // всегда пишем во временное имя и только целиком переименовываем: если сеть пропадёт посреди записи, недописанный файл не останется под настоящим именем
      const oldAbs = it.replace ? path.join(planObj.dir, it.replace) : null;
      const out = dest + '.~gtnew'; cur = out;
      try { fs.unlinkSync(out); } catch { /* хвоста от прошлой попытки нет */ }
      if (!(oldAbs && fs.existsSync(oldAbs)) && !inRepl(name) && fs.existsSync(dest)) throw new Error('файл с таким именем уже есть — не перезаписываю');
      if (it.action === 'fromFace') {
        const faceFile = it.faceItem ? (byId.get(it.faceItem) || {}).destPath : it.faceRel ? path.join(planObj.dir, K.DIR.faces, it.faceRel[0], it.faceRel[1]) : it.src;
        if (!faceFile || !fs.existsSync(faceFile)) throw new Error('текстура не добавилась — фото не делаю');
        await images.makePhoto(faceFile, out, it.job);
      } else if (it.action === 'tif') {
        fs.copyFileSync(it.src, path.join(dir, it.tifName), fs.constants.COPYFILE_EXCL);
        await images.jpgFromTif(it.src, out);
      } else if (it.upscale) {
        // текстура меньше нормы: оригинал (очищенный) — в общий архив, увеличенная — на место
        const keep = archPath(dest, env.root);
        await images.save(it.src, keep, 'face');
        try {
          // увеличиваем на своём компьютере (это долго), на сеть — только готовый файл: так меньше шансов попасть на обрыв VPN
          const tmp = path.join(require('os').tmpdir(), 'gt-upscale-' + Date.now().toString(36) + '.jpg');
          const u = await upscale.upscale(it.src, tmp, it.upscale.nw, it.upscale.nh, env.progress && ((f) => env.progress(`увеличиваю ${name}: ${Math.round(f * 100)}%`)));
          try { fs.copyFileSync(tmp, out); } finally { try { fs.unlinkSync(tmp); } catch { /* */ } }
          res.notes.push(`${name}: увеличена до ${it.upscale.nw}×${it.upscale.nh}` + (u.ep === 'dml' ? ' (на видеокарте)' : ''));
        } catch (e) {
          // не вышло увеличить — кладём как есть и пишем в список для Photoshop (как gt-files → 7)
          try { fs.unlinkSync(out); } catch { /* не создался */ }
          fs.renameSync(keep, out);
          if (env.photoshopList) env.photoshopList(dest, it.upscale.nw, it.upscale.nh);
          res.notes.push(`${name}: увеличить не смог (${String(e.message || e).split('\n')[0]}) — положил как есть и записал в список для Photoshop (gt-upscale.jsx)`);
        }
      } else {
        const r = await images.save(it.src, out, it.kind);
        if (r.warn) res.notes.push(`${name}: ${r.note}`);
      }
      if (oldAbs && fs.existsSync(oldAbs)) {
        toArchive(oldAbs, env.root); res.archived.push(`${it.replace} → ${K.DIR.common}`);
        if (K.low(it.replace) !== K.low(name)) J(oldAbs, dest);
      }
      // новая записана целиком — теперь старые версии (и их TIF/PSD) в общий архив; для InDesign — журнал старое имя → новое
      for (const x of repl) {
        const xAbs = path.join(dir, x);
        for (const sib of fs.readdirSync(dir)) if (K.low(sib) !== K.low(x) && K.low(K.stem(sib)) === K.low(K.stem(x)) && /\.(tiff?|psd)$/i.test(sib)) { toArchive(path.join(dir, sib), env.root); res.archived.push(`${sib} → ${K.DIR.common}`); }
        toArchive(xAbs, env.root); res.archived.push(`${x} → ${K.DIR.common} (заменён новой версией)`);
        if (K.low(x) !== K.low(name)) J(xAbs, dest);
      }
      if (fs.existsSync(dest)) { fs.unlinkSync(out); throw new Error('файл с таким именем уже есть — не перезаписываю'); }
      fs.renameSync(out, dest); cur = null;
      if (!fs.existsSync(dest) || !fs.statSync(dest).size) throw new Error('файл в папке не появился');
      it.done = true; it.destPath = dest; it.finalName = name; void made;
      res.added.push({ kind: it.kind, name, dir });
    } catch (e) {
      if (cur) { try { fs.unlinkSync(cur); } catch { /* сети нет — уберём при следующей попытке */ } cur = null; }
      // пропала сеть — дальше не идём: остальные файлы не трогаем, «Повторить» продолжит с этого места
      if (!(await require('./folders').reachable(planObj.dir, 6000))) { res.stopped = true; res.failed.push(`${name}: пропала сеть (VPN?) — остановился`); break; }
      res.failed.push(`${name}: ${String(e.message || e).split('\n')[0]}`);
    }
  }
  if (res.journal.length && env.journal) res.journalFile = env.journal(res.journal);
  return res;
}

module.exports = { cleanArchive, archPath, plan, run, kindFromText, kindFromName, readCaption, netPath, KIND_RU };
