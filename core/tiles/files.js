// Файлы, брошенные в чат: чтение Excel (в том числе старого .xls), распознавание вида файла,
// проверка выпуска на новые артикулы, сверка упаковочных данных.
'use strict';
const path = require('path');

const EXCEL = ['.xls', '.xlsx', '.xlsm', '.csv'];
const IMAGE = ['.jpg', '.jpeg', '.png', '.webp', '.tif', '.tiff', '.bmp'];
const kindOf = (file) => { const e = path.extname(file).toLowerCase(); return EXCEL.includes(e) ? 'excel' : IMAGE.includes(e) ? 'image' : 'other'; };
const low = (v) => String(v === null || v === undefined ? '' : v).toLowerCase().replace(/\s+/g, ' ').trim();
const num = (v) => { const n = Number(String(v).replace(/\s/g, '').replace(',', '.')); return Number.isFinite(n) ? n : null; };
const round = (v, n) => Math.round(v * 10 ** n) / 10 ** n;

/** Первый непустой лист файла — сеткой значений */
function readGrid(file) {
  const XLSX = require('xlsx');
  const wb = XLSX.readFile(file, { cellDates: false });
  for (const name of wb.SheetNames) {
    const grid = XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, defval: '', raw: true });
    if (grid.some((r) => r.some((c) => c !== ''))) return { sheet: name, grid };
  }
  return { sheet: wb.SheetNames[0] || '', grid: [] };
}

/** Что это за таблица: упаковка, выпуск или незнакомая */
function detect(grid) {
  if (require('./classifier').isClassifier(grid)) return 'classifier'; // «Классификатор ресурсов»: новый товар из учётной системы
  const head = (grid[0] || []).map(low);
  if (head.some((h) => h.startsWith('код кол')) && head.some((h) => h.startsWith('штрих'))) return 'pack';
  // выпуск: во второй колонке коды из 6 знаков, в третьей — длинное название
  const codes = grid.slice(1).filter((r) => /^[\p{L}\d]{6}$/u.test(String(r[1] || '').trim()) && String(r[2] || '').length > 15);
  if (codes.length && codes.length >= (grid.length - 1) * 0.6) return 'release';
  if (require('./sheet').findHeaderRow(grid)) return 'sheet';
  return 'unknown';
}

/** Артикул характеристик из заводского кода: «L71580» → «L7158» (последний знак — сорт) */
function baseArticle(code, model) { const c = String(code).trim(); return c.length === model.articleLen + 1 ? c.slice(0, model.articleLen) : c; }
const firstGrade = (code) => /[01]$/.test(String(code).trim()); // в работу — только коды на 0 или 1
/** Последняя цифра кода — сорт. Первый сорт: у керамогранита 0, у керамической плитки 1.
 *  Если тип артикула известен — проверяем точно; не известен (новый артикул) — подходят 0 и 1. */
function gradeOk(code, rec) {
  const g = String(code).trim().slice(-1); const t = String(rec && rec.type || '');
  if (/граніт|гранит/i.test(t)) return g === '0';
  if (/кераміч|керамич/i.test(t)) return g === '1';
  return g === '0' || g === '1';
}

/** Выпуск: какие артикулы первого сорта ещё не заведены в характеристиках */
function releaseCheck(grid, model) {
  let collection = ''; let checked = 0; const fresh = new Map(); const first = new Map();
  for (const r of grid.slice(1)) {
    if (String(r[0] || '').trim()) collection = String(r[0]).trim();
    const code = String(r[1] || '').trim();
    if (!code || !firstGrade(code)) continue;
    checked++;
    const art = baseArticle(code, model);
    const rec = model.byArticle.get(art.toLowerCase());
    if (rec && !gradeOk(code, rec)) { checked--; continue; } // не первый сорт для этого типа плитки
    if (rec && !String(rec.year || '').trim()) first.set(art.toLowerCase(), { article: rec.article, collection: rec.collection });
    if (!model.byArticle.has(art.toLowerCase()) && !fresh.has(art.toLowerCase())) fresh.set(art.toLowerCase(), { article: art, code, collection, name: String(r[2] || '').trim() });
  }
  return { checked, fresh: [...fresh.values()], first: [...first.values()] };
}

/**
 * Дата выпуска по имени файла. Числа в имени — дни и месяцы: «Выпуск 12_11», «Выпуск 02_03_11» (2 и 3 ноября),
 * «Выпуск 30_31_10_01_11» (30–31 октября и 1 ноября). Берём последний день: предпоследнее число — день, последнее — месяц.
 * Год — только если в имени есть четыре цифры; иначе текущий (а «28_12» в январе — прошлый). Нет даты в имени — дата файла.
 */
function releaseDate(file) {
  const now = new Date(); const stem = path.basename(file, path.extname(file));
  const nums = (stem.match(/\d+/g) || []); const yearTok = nums.find((n) => n.length === 4);
  const dm = nums.filter((n) => n.length <= 2).map(Number);
  if (dm.length >= 2) {
    const month = dm[dm.length - 1]; const day = dm[dm.length - 2];
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      let year = yearTok ? Number(yearTok) : now.getFullYear();
      if (!yearTok && (month > now.getMonth() + 1 || (month === now.getMonth() + 1 && day > now.getDate()))) year--;
      return { year, month, day, from: 'name' };
    }
  }
  let d = now; try { d = require('fs').statSync(file).mtime; } catch { /* файла уже нет */ }
  return { year: d.getFullYear(), month: d.getMonth() + 1, day: d.getDate(), from: 'file' };
}

/** Все строки выпуска с количеством: код, артикул, сорт, коллекция, сколько и куда (по заголовкам колонок) */
function releaseRows(grid, model) {
  const head = (grid[0] || []).map((h) => String(h || '').trim());
  let collection = ''; const out = [];
  for (const r of grid.slice(1)) {
    if (String(r[0] || '').trim()) collection = String(r[0]).trim();
    const code = String(r[1] || '').trim(); if (!code) continue;
    const qty = {}; let total = 0;
    for (let c = 3; c < r.length; c++) { const v = Number(r[c]); if (Number.isFinite(v) && v > 0 && r[c] !== '') { let k = head[c] || `колонка ${c + 1}`; if (k in qty) k = `${k} (${c + 1})`; qty[k] = Math.round(v * 1000) / 1000; total += v; } }
    const art = baseArticle(code, model); const rec = model.byArticle.get(art.toLowerCase());
    out.push({ code, article: art, first: rec ? gradeOk(code, rec) : firstGrade(code), collection, qty, total: Math.round(total * 1000) / 1000 });
  }
  return out;
}

const PACK_COLS = { code: 'код кол', ean: 'штрих', w1: 'вага 1м2', m2pal: 'м2 на палеті', m2pack: 'ємність пачки', packsPal: 'пачок на палеті', wpal: 'вага пакет-піддону при відвантаженні авто' };
/** Упаковка: чем файл отличается от характеристик. Возвращает правки по артикулам. */
function packDiff(grid, model) {
  const head = (grid[0] || []).map(low); const col = {};
  for (const [k, start] of Object.entries(PACK_COLS)) { col[k] = head.findIndex((h) => h.startsWith(start)); if (col[k] < 0) throw new Error(`В файле упаковки нет колонки «${start}…»`); }
  const changes = []; const seen = new Set(); let matched = 0; let unknown = 0;
  for (const r of grid.slice(1)) {
    const code = String(r[col.code] || '').trim();
    if (!code || !firstGrade(code)) continue;
    const rec = model.byArticle.get(baseArticle(code, model).toLowerCase());
    if (!rec) { unknown++; continue; }
    if (!gradeOk(code, rec)) continue; // первый сорт: керамогранит — 0, керамическая плитка — 1
    if (seen.has(rec.article)) continue;
    seen.add(rec.article); matched++;
    const m2 = num(r[col.m2pack]); const w1 = num(r[col.w1]); const want = {};
    const ean = String(r[col.ean] || '').trim(); if (/^\d{8,14}$/.test(ean)) want.ean = ean;
    if (m2) want.m2pack = m2;
    if (w1) want.w1 = w1;
    if (m2 && w1) want.wpack = round(m2 * w1, 2);
    if (num(r[col.packsPal])) want.packsPal = num(r[col.packsPal]);
    if (num(r[col.m2pal])) want.m2pal = num(r[col.m2pal]);
    if (num(r[col.wpal])) want.wpal = round(num(r[col.wpal]), 1);
    const fm = /(\d+)\D+(\d+)/.exec(rec.format || '');           // штук в упаковке = площадь упаковки / площадь плитки
    if (m2 && fm) { const pcs = m2 / (fm[1] * fm[2] / 1e6); if (Math.abs(pcs - Math.round(pcs)) < 0.15) want.pcs = Math.round(pcs); }
    const fields = {};
    for (const [k, v] of Object.entries(want)) {
      if (!model.cols[k]) continue;
      const have = rec[k];
      const same = k === 'ean' ? have === v : (have !== '' && num(have) !== null && Math.abs(num(have) - v) < 0.011);
      if (!same) fields[k] = String(v);
    }
    if (Object.keys(fields).length) changes.push({ article: rec.article, collection: rec.collection, fields });
  }
  return { matched, unknown, changes };
}

/**
 * Файл характеристик (Excel в том же виде, что таблица) → чем он отличается от источника.
 * Пустая ячейка в файле не стирает значение в таблице. Артикулы, которых нет в файле, не трогаем.
 */
function specsDiff(grid, model) {
  const sheet = require('./sheet');
  const fileModel = sheet.modelFromGrid(grid, [], {});
  const keys = Object.keys(fileModel.cols).filter((k) => k !== 'article' && model.cols[k]);
  const same = (k, a, b) => {
    const x = sheet.cellText(a).replace(/\s+/g, ' ').trim(); const y = sheet.cellText(b).replace(/\s+/g, ' ').trim();
    if (x.toLowerCase() === y.toLowerCase()) return true;
    const nx = Number(x.replace(',', '.')); const ny = Number(y.replace(',', '.'));
    return x !== '' && y !== '' && Number.isFinite(nx) && Number.isFinite(ny) && Math.abs(nx - ny) < 1e-6;
  };
  const changes = []; const fresh = []; let matched = 0;
  for (const r of fileModel.rows) {
    if (!r.article) continue;
    const rec = model.byArticle.get(String(r.article).toLowerCase());
    if (!rec) { const c = {}; for (const k of Object.keys(fileModel.cols)) { const v = sheet.cellText(r[k]).trim(); if (v) c[k] = v; } fresh.push(c); continue; }
    matched++;
    const fields = {};
    for (const k of keys) { const v = sheet.cellText(r[k]).trim(); if (v && !same(k, v, rec[k])) fields[k] = v; }
    if (Object.keys(fields).length) changes.push({ article: rec.article, collection: rec.collection, fields });
  }
  const inFile = new Set(fileModel.rows.map((r) => String(r.article || '').toLowerCase()));
  const missing = model.rows.filter((r) => !inFile.has(String(r.article).toLowerCase())).length;
  const onlyFile = Object.keys(fileModel.cols).filter((k) => !model.cols[k]).map((k) => fileModel.labels[k] || k);
  const hr = sheet.findHeaderRow(grid); const a1 = sheet.cellText((grid[hr - 1] || [])[0]).trim();
  const brokenHead = sheet.norm(a1) !== 'артикул' ? a1 : null;
  return { matched, changes, fresh, missing, onlyFile, brokenHead };
}

module.exports = { specsDiff, releaseDate, releaseRows, gradeOk, kindOf, readGrid, detect, releaseCheck, packDiff, baseArticle, firstGrade };
