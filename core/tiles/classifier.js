// Файл «Классификатор ресурсов» (выгрузка по коду коллекции из учётной системы завода) → новые товары.
// Пример: ALPINA WOOD 1198_198_8. Шапка не в первой строке: «Код ресурса», «Код коллекции», «Наименование», «Масса», «ЕИ->ЕИ2»…
// Что берём из файла:
//   артикул — «Код коллекции» без последней цифры (это сорт; берём только первый сорт: «Сорт1», код на 0 или 1);
//   из «Наименование» — пол/стена, формат×толщина, поверхность, ректификат, коллекция, цвет, рельеф;
//   ТМ — ячейка с названием бренда (в выгрузке стоит в «Код ресур-1 "старый"»);
//   упаковка: «Масса» — вес 1 м²; 1 / «ЕИ->ЕИ2» — м² в упаковке; «ЕИ3->ЕИ» — м² на палете; штуки и упаковки на палете — расчётом.
// Чего в файле нет (EAN, PEI, R, PTV, дизайн, морозостойкость, помещения) — предлагаем у похожего товара той же коллекции
// и того же формата×толщины; то, что взято из файла, сверяем с похожим и показываем расхождения.
'use strict';
const sheet = require('./sheet');
const names = require('./names');
const { parseLocal } = require('./parse');
const K = require('./katalog');

const low = (v) => String(v === null || v === undefined ? '' : v).toLowerCase().replace(/\s+/g, ' ').trim();
const num = (v) => { const n = Number(String(v).replace(/\s/g, '').replace(',', '.')); return Number.isFinite(n) && String(v).trim() !== '' ? n : null; };
const r2 = (v, n) => Math.round(v * 10 ** n) / 10 ** n;

/** Строка шапки и номера нужных колонок, или null — значит это не классификатор */
function header(grid) {
  for (let i = 0; i < Math.min(grid.length, 10); i++) {
    const h = (grid[i] || []).map(low);
    const at = (re) => h.findIndex((x) => re.test(x));
    const code = at(/^код коллекции/); const name = at(/^наименование$/);
    if (code < 0 || name < 0 || at(/^код ресурса/) < 0) continue;
    return { row: i, code, name, mass: at(/^масса/), ei2: at(/^еи\s*->\s*еи2/), ei3: at(/^еи\s*->\s*еи3/), m2pal: at(/^еи3\s*->\s*еи/), doc: at(/^наим\.?\s*в документы/), state: at(/^действует/), added: at(/^дата\s*добавления/) };
  }
  return null;
}
const isClassifier = (grid) => !!header(grid);

/** Товары из файла: [{ code, article, name, fields:{…}, from:{поле: 'из файла'} }], а также пропущенные сорта */
function read(grid, model) {
  const H = header(grid); if (!H) return null;
  const tms = (model.vocab.tm || []).slice().sort((a, b) => b.length - a.length);
  const out = []; const skipped = [];
  for (const r of grid.slice(H.row + 1)) {
    const code = String(r[H.code] || '').trim(); const name = String(r[H.name] || '').trim();
    if (!code || !name) continue;
    if (H.state >= 0 && /отмен/i.test(String(r[H.state] || ''))) { skipped.push(`${code} — отменён`); continue; }
    const grade1 = /сорт\s*1/i.test(name) || (!/сорт|будів|строит/i.test(name) && /[01]$/.test(code));
    if (!grade1 || !/[01]$/.test(code)) { skipped.push(`${code} — не первый сорт`); continue; }
    const article = code.length === model.articleLen + 1 ? code.slice(0, -1) : code;
    const p = Object.assign({}, (parseLocal(name, model).products[0]) || {}); delete p.article;
    const from = {};
    for (const k of Object.keys(p)) from[k] = 'из файла';
    // тип по названию: «ПЛИТКА ДЛЯ ПІДЛОГИ» в выгрузке керамограниту, «ПЛИТКА ДЛЯ СТІН» — кераміка; точнее — по похожему, ниже
    if (/рект[иі]ф[иі]кат|(?<![\p{L}])рект(?![\p{L}])/iu.test(name)) { p.rect = (model.vocab.rect || []).find((v) => /^ректиф/i.test(v)) || 'ректифікат'; from.rect = 'из файла'; }
    // ТМ — ячейка, где написан бренд
    for (const c of r) { const v = String(c || '').trim(); const hit = v && tms.find((t) => low(t) === low(v)); if (hit) { p.tm = hit; from.tm = 'из файла'; break; } }
    // упаковка
    const w1 = H.mass >= 0 ? num(r[H.mass]) : null;
    const per = H.ei2 >= 0 ? num(r[H.ei2]) : null; // упаковок на 1 м²
    const m2pal = H.m2pal >= 0 ? num(r[H.m2pal]) : null;
    const f = K.findFmt(p.format);
    if (w1) { p.w1 = String(r2(w1, 2)); from.w1 = 'из файла (масса)'; }
    if (per) {
      const m2pack = r2(1 / per, 3); p.m2pack = String(m2pack); from.m2pack = 'из файла: 1 / ЕИ→ЕИ2';
      if (f) { const pcs = Math.round(m2pack / (f.w * f.h / 1e6)); if (pcs > 0 && Math.abs(pcs * f.w * f.h / 1e6 - m2pack) / m2pack < 0.03) { p.pcs = String(pcs); from.pcs = 'расчёт: м² в упаковке / площадь плитки'; } }
      if (w1) { p.wpack = String(r2(w1 * m2pack, 2)); from.wpack = 'расчёт: вес 1 м² × м² в упаковке'; }
      if (m2pal) { p.m2pal = String(r2(m2pal, 3)); from.m2pal = 'из файла (ЕИ3→ЕИ)'; const n = Math.round(m2pal / m2pack); if (n > 0 && Math.abs(n * m2pack - m2pal) / m2pal < 0.02) { p.packsPal = String(n); from.packsPal = 'расчёт: м² на палете / м² в упаковке'; } }
    }
    if (!p.collection) { const m = /(?:рект\p{L}*|матова|глянц\p{L}*|лаппат\p{L}*|полір\p{L}*)\.?\s+([A-Z][A-Z0-9 '’&.-]+?)\s+[А-ЯІЇЄҐ][а-яіїєґ']/u.exec(name); if (m) { p.collection = m[1].trim().toLowerCase().replace(/(^|\s)\p{L}/gu, (x) => x.toUpperCase()); from.collection = 'из файла'; } }
    out.push({ code, article, name, p, from });
  }
  return { items: out, skipped };
}

// поля, которые берём у похожего товара, если в файле их нет (EAN — никогда: он у каждого товара свой)
// PEI, PTV, R у похожего НЕ берём: их вносит технолог (решение Вита 29.12)
const FROM_SIMILAR = ['type', 'purpose', 'usage', 'rect', 'relief', 'frost', 'design', 'decor'];
const CHECK = { w1: 0.02, m2pack: 0.01, pcs: 0, packsPal: 0, m2pal: 0.01, wpack: 0.03, thickness: 0, surface: null, rect: null, purpose: null, relief: null, tm: null };

/** Похожий товар: та же коллекция, тот же формат и толщина (действующий — лучше); иначе та же коллекция и формат; иначе коллекция */
function similar(model, p, analogColl) {
  if (analogColl) return analogOf(model, p, analogColl);
  const keys = new Set(K.collKeys(p.collection || ''));
  const mine = model.rows.filter((r) => K.collKeys(r.collection).some((k) => keys.has(k)) && r.article !== p.article);
  const f = K.findFmt(p.format); const t = String(p.thickness || '');
  const live = (r) => !K.gone(r);
  const tiers = [
    (r) => f && K.sameFmt(f, K.findFmt(r.format)) && String(r.thickness).replace(/\.0+$/, '') === t && live(r),
    (r) => f && K.sameFmt(f, K.findFmt(r.format)) && String(r.thickness).replace(/\.0+$/, '') === t,
    (r) => f && K.sameFmt(f, K.findFmt(r.format)) && live(r),
    (r) => live(r),
  ];
  for (const [i, test] of tiers.entries()) { const hit = mine.filter(test); if (hit.length) return { list: hit, tier: i }; }
  return { list: [], tier: -1 };
}

/** «Это плитка Oasis под другим именем»: аналог в названной коллекции — тот же цвет, формат и толщина в первую очередь */
function analogOf(model, p, coll) {
  const keys = new Set(K.collKeys(coll));
  const mine = model.rows.filter((r) => K.collKeys(r.collection).some((k) => keys.has(k)) && r.article !== p.article);
  const f = K.findFmt(p.format); const t = String(p.thickness || ''); const c = low(p.color);
  const fmt = (r) => f && K.sameFmt(f, K.findFmt(r.format)); const th = (r) => String(r.thickness).replace(/\.0+$/, '') === t; const col = (r) => c && low(r.color) === c;
  const tiers = [(r) => col(r) && fmt(r) && th(r) && !K.gone(r), (r) => col(r) && fmt(r) && th(r), (r) => col(r) && fmt(r), (r) => fmt(r) && th(r), (r) => fmt(r), (r) => col(r), () => true];
  for (const [i, test] of tiers.entries()) { const hit = mine.filter(test); if (hit.length) return { list: hit, tier: i, analog: true }; }
  return { list: [], tier: -1, analog: true };
}

/**
 * Дополнить товар данными похожего и найти расхождения.
 * Возвращает { sim, tierText, diffs:[текст], filled:[поле] }.
 */
function compare(model, p, from, label, analogColl) {
  const s = similar(model, p, analogColl); const sim = s.list[0];
  if (!sim) return { sim: null, diffs: [], filled: [] };
  const filled = []; const diffs = [];
  p._auto = p._auto || {};
  for (const k of Object.keys(from)) p._auto[k] = from[k];
  for (const k of FROM_SIMILAR) {
    if (p[k] || !sim[k]) continue;
    // значение одинаковое у всех похожих — уверенно; разное — берём первого и говорим
    const vals = [...new Set(s.list.map((r) => String(r[k] || '')).filter(Boolean))];
    p[k] = sim[k]; p._auto[k] = `как у ${sim.article}` + (vals.length > 1 ? ` (у похожих по-разному: ${vals.join(' / ')})` : ''); filled.push(k);
  }
  if (!p.tm && sim.tm) { p.tm = sim.tm; p._auto.tm = `как у ${sim.article}`; filled.push('tm'); }
  if (!p.wpal && sim.wpal && sim.w1 && sim.m2pal && p.w1 && p.m2pal && String(sim.packsPal) === String(p.packsPal)) {
    // вес палеты: товар + тара; тару берём как у похожего
    const tare = Number(sim.wpal) - Number(sim.w1) * Number(sim.m2pal);
    if (tare > 0 && tare < 60) { p.wpal = String(r2(Number(p.w1) * Number(p.m2pal) + tare, 1)); p._auto.wpal = `расчёт: товар + поддон и тара как у ${sim.article}`; }
  }
  for (const [k, tol] of Object.entries(CHECK)) {
    if (!p[k] || !sim[k] || !from[k]) continue;
    if (s.analog && k === 'tm') continue; // аналог для другого рынка — бренд другой, это нормально
    const a = num(p[k]); const b = num(sim[k]);
    const same = tol === null || a === null || b === null ? low(p[k]) === low(sim[k]) : Math.abs(a - b) <= Math.abs(b) * tol + 1e-9;
    if (!same) diffs.push(`${label(k)}: в файле ${p[k]}, у ${sim.article} — ${sim[k]}`);
  }
  // аналог из другой коллекции: связь записываем в комментарий, чтобы её было видно в таблице
  if (s.analog) p._analogColl = sim.collection;
  if (s.analog && !p.comment) { p.comment = `Аналог ${sim.article} (${sim.collection})`; p._auto.comment = 'вы сказали, что это та же плитка под другим именем'; filled.push('comment'); }
  const tierText = s.analog ? ['тот же цвет, формат и толщина', 'тот же цвет, формат и толщина (но выведен)', 'тот же цвет и формат, другая толщина', 'тот же формат и толщина, цвет другой', 'тот же формат, цвет другой', 'тот же цвет, формат другой', 'цвет и формат другие'][s.tier].replace(/^/, `аналог в ${analogColl}: `) : ['та же коллекция, формат и толщина', 'та же коллекция, формат и толщина (но выведен)', 'та же коллекция и формат, другая толщина', 'та же коллекция, другой формат'][s.tier];
  return { sim, others: s.list.slice(1, 4).map((r) => r.article), tierText, diffs, filled };
}

module.exports = { isClassifier, read, similar, compare, analogOf, FROM_SIMILAR };
