// Подборка визуализаций коллекции (ЗАДАЧА-подборка-визуализаций.md, решение Вита 03.12.2026).
// Визуализация лежит один раз — в коллекции, которая в имени первая; другие коллекции указаны в скобках.
// По запросу собираем в отдельную папку (не в Katalog_optimize!): «Свої» — из Рендери коллекции,
// «З інших колекцій» — рендеры других коллекций, где эта коллекция есть в скобках. Исходные файлы не трогаем.
'use strict';
const fs = require('fs');
const path = require('path');
const K = require('./katalog');

const fsp = fs.promises;
const JPG = /\.(jpe?g)$/i;
const PRINT = /\.(tiff?|psd)$/i;
const VIDEO = /\.(mp4|mov|avi|mkv|wmv|m4v|webm)$/i;
const skipDir = (n) => K.IGNORE_DIRS.includes(K.low(n.trim())) || K.low(n.trim()) === '_архів' || K.low(n.trim()) === '_архив';

/** Все файлы папки (с подпапками, кроме «не трогать»): [{ file, rel }] */
async function walk(dir, rel = '') {
  let list; try { list = await fsp.readdir(dir, { withFileTypes: true }); } catch { return []; }
  const out = [];
  for (const e of list) {
    if (e.isDirectory()) { if (!skipDir(e.name)) out.push(...await walk(path.join(dir, e.name), path.join(rel, e.name))); } else out.push({ file: path.join(dir, e.name), rel: path.join(rel, e.name) });
  }
  return out;
}
/** Подпапка коллекции по виду (варианты названий: renders, Рендеры…) */
async function subDir(collDir, want) {
  let list; try { list = await fsp.readdir(collDir, { withFileTypes: true }); } catch { return null; }
  const e = list.find((x) => x.isDirectory() && K.SUBDIR_FIX[K.low(x.name.trim())] === want);
  return e ? path.join(collDir, e.name) : null;
}

/**
 * Пункты в скобках имени: «(Garda ivory 75x300 glossy, Lugano pink, green 75x300)» → ['Garda ivory 75x300 glossy', 'Lugano pink, green 75x300'].
 * Пункт с маленькой буквы — продолжение предыдущего (ещё один цвет той же коллекции).
 */
function parenItems(file) {
  const st = K.stem(path.basename(file)).replace(/(?:_\d+)?(?:\s+main)?$/i, '');
  const m = /\(([^()]*)\)[^()]*$/.exec(st); if (!m) return [];
  const out = [];
  for (const raw of m[1].split(',')) {
    const t = raw.trim(); if (!t) continue;
    if (out.length && /^[a-zа-яіїєґ0-9]/.test(t)) out[out.length - 1] += ', ' + t; else out.push(t);
  }
  return out;
}

/** Какой коллекции принадлежит пункт: самое длинное подходящее название; «Сантехніка - SVAB1683WH» — не коллекция */
function collOfItem(item, names) {
  if (/\s-\s*[A-Z0-9]/.test(item)) return null;
  let best = null;
  for (const n of names) if (K.startsColl(item.replace(/[-_]/g, ' '), n.replace(/[-_]/g, ' ')) && (!best || K.squash(n).length > K.squash(best).length)) best = n;
  return best;
}

/**
 * План подборки. ctx: { ix, model, coll (название из таблицы), root }.
 * Возвращает { own:[…], others:[…], byColl:{название: n}, target } — у каждого файла { file, name, kind: 'render'|'live', print:[файлы TIF/PSD], main }.
 */
async function plan(ctx) {
  const { ix, model, coll } = ctx;
  const keys = new Set(K.collKeys(coll));
  // все известные названия коллекций: из таблицы (оба — «Denver (Kassel)») и папок каталога
  const all = new Set();
  for (const c of model.collections.values()) { all.add(K.collMain(c.name)); const m = /\(([^)]+)\)/.exec(c.name); if (m) all.add(m[1].trim()); }
  for (const e of ix.map.values()) all.add(e.name);
  const names = [...all].filter((n) => K.squash(n).length >= 2);
  const isMine = (n) => !!n && keys.has(K.squash(n));
  // папки коллекций (без повторов)
  const dirs = new Map();
  for (const e of ix.map.values()) { const d = path.join(ix.root, e.parent, e.name); if (!dirs.has(K.low(d))) dirs.set(K.low(d), { dir: d, name: e.name }); }
  const own = []; const others = []; const byColl = {};
  const collect = async (collDir, sub, kind) => {
    const d = await subDir(collDir, sub); if (!d) return [];
    const files = await walk(d);
    const pics = files.filter((x) => JPG.test(x.file));
    return pics.map((p) => ({
      file: p.file, name: path.basename(p.file), rel: p.rel, kind, main: K.hasMain(p.file),
      print: files.filter((x) => PRINT.test(x.file) && K.low(K.stem(x.file)) === K.low(K.stem(p.file)) && path.dirname(x.file) === path.dirname(p.file)).map((x) => x.file),
    }));
  };
  for (const { dir, name } of dirs.values()) {
    const mine = isMine(name);
    for (const [sub, kind] of [[K.DIR.renders, 'render'], [K.DIR.live, 'live']]) {
      const items = await collect(dir, sub, kind);
      if (mine) { own.push(...items.map((x) => Object.assign(x, { from: name }))); continue; }
      for (const it of items) {
        const hit = parenItems(it.name).map((p) => collOfItem(p, names)).some(isMine);
        if (hit) { others.push(Object.assign(it, { from: name })); if (kind === 'render') byColl[name] = (byColl[name] || 0) + 1; }
      }
    }
  }
  return { own, others, byColl, target: coll };
}

/** Подходит ли файл под фильтры: только main; слова (цвет, формат) — все должны быть в имени */
function pass(it, f) {
  if (f.mainOnly && !it.main) return false;
  if (f.words && f.words.length) { const n = K.squash(it.name); if (!f.words.every((w) => n.includes(K.squash(w)))) return false; }
  return true;
}

/** Что войдёт в подборку при этих галочках */
function select(p, f) {
  const take = (list) => list.filter((x) => (x.kind === 'render' || f.live) && pass(x, f));
  return { own: take(p.own), others: take(p.others) };
}

/**
 * Скопировать. dest — папка подборки; в ней «Свої» и «З інших колекцій». Никогда — внутрь каталога.
 * Тот же файл (размер и дата) — пропускаем; другой — заменяем: подборка всегда свежая.
 */
async function run(p, f, dest, root) {
  const res = { copied: 0, same: 0, failed: [], bytes: 0 };
  const inside = (a, b) => { const r = path.relative(path.resolve(b), path.resolve(a)); return !r.startsWith('..') && !path.isAbsolute(r); };
  if (root && inside(dest, root)) throw new Error('подборку нельзя класть внутрь Katalog_optimize — выберите другую папку');
  const sel = select(p, f);
  const put = async (it, sub) => {
    const files = [it.file].concat(f.print ? it.print : []);
    for (const src of files) {
      const to = path.join(dest, sub, it.kind === 'live' ? 'Живі фото' : '', path.basename(src));
      try {
        const s = await fsp.stat(src);
        try { const t = await fsp.stat(to); if (t.size === s.size && Math.abs(t.mtimeMs - s.mtimeMs) < 2000) { res.same++; continue; } } catch { /* нет — копируем */ }
        await fsp.mkdir(path.dirname(to), { recursive: true });
        await fsp.copyFile(src, to);
        await fsp.utimes(to, s.atime, s.mtime);
        res.copied++; res.bytes += s.size;
      } catch (e) {
        try { await fsp.unlink(to); } catch { /* */ }
        if (!(await require('./folders').reachable(path.dirname(src), 6000))) { res.failed.push('пропала сеть (VPN?) — остановился; нажмите «Повторить», уже скопированное повторно не копируется'); res.stopped = true; return; }
        res.failed.push(`${path.basename(src)}: ${String(e.message || e).split('\n')[0]}`);
      }
    }
  };
  for (const it of sel.own) { if (res.stopped) break; await put(it, 'Свої'); }
  for (const it of sel.others) { if (res.stopped) break; await put(it, 'З інших колекцій'); }
  return res;
}

module.exports = { plan, select, run, parenItems, collOfItem };
