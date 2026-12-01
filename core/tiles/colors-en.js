// Цвет товара по-английски для имён файлов. В таблице характеристик цвет по-украински («світло-сірий»),
// а в именах файлов — по-английски («light grey»). Откуда берём, по порядку:
//   1) имя уже лежащего фото этого товара или папки его текстур;
//   2) как этот же украинский цвет уже назван в именах фото товаров по всему каталогу (выучено из папок);
//   3) небольшой словарь ниже.
// Не нашли — спрашиваем у человека, не выдумываем.
'use strict';
const fs = require('fs');
const path = require('path');
const K = require('./katalog');

const DICT = {
  'білий': 'white', 'чорний': 'black', 'сірий': 'grey', 'бежевий': 'beige', 'коричневий': 'brown', 'айворі': 'ivory', 'кремовий': 'cream',
  'світло-сірий': 'light grey', 'темно-сірий': 'dark grey', 'світло-бежевий': 'light beige', 'темно-бежевий': 'dark beige',
  'світло-коричневий': 'light brown', 'темно-коричневий': 'dark brown', 'зелений': 'green', 'синій': 'blue', 'блакитний': 'light blue',
  'рожевий': 'pink', 'помаранчевий': 'orange', 'червоний': 'red', 'жовтий': 'yellow', 'золотий': 'gold', 'срібний': 'silver',
  'графіт': 'graphite', 'графітовий': 'graphite', 'антрацит': 'anthracite', 'тауп': 'taupe', 'пісочний': 'sand', 'мока': 'moka', 'мокко': 'moka', 'мокка': 'moka',
  'перлина': 'pearl', 'горіх': 'nut', 'медовий': 'honey', "б'янко": 'bianco', 'бʼянко': 'bianco', 'неро': 'nero', 'тютюновий': 'tobacco', 'крема': 'crema',
};
const key = (s) => K.low(s).replace(/\s*\(.*\)\s*/g, '').replace(/[’ʼ`]/g, "'").replace(/\s+/g, ' ').trim();

let learned = null; let learning = null;
function loadCache(file) { try { const j = JSON.parse(fs.readFileSync(file, 'utf8')); return j && j.map ? j : null; } catch { return null; } }

/**
 * Выучить соответствия «украинский цвет → английский» по именам фото товаров во всём каталоге.
 * Работает в фоне, результат хранится в папке данных (colors-en.json), обновляется раз в сутки.
 */
function learn(store, ix, model, folders) {
  const file = store.file('colors-en.json');
  if (!learned) learned = loadCache(file);
  if (learning || !ix) return learning;
  if (learned && Date.now() - learned.at < 86400000) return null;
  learning = (async () => {
    const votes = {};
    const seen = new Set();
    for (const e of ix.map.values()) {
      const dir = path.join(ix.root, e.parent, e.name); if (seen.has(dir)) continue; seen.add(dir);
      for (const n of (await folders.images(dir)) || []) {
        const p = K.parseProductPhoto(n, e.name); if (!p || !p.words.length) continue;
        const rec = model.byArticle.get(String(p.art).toLowerCase()) || model.byArticle.get(String(p.art).slice(0, -1).toLowerCase());
        if (!rec || !rec.color) continue;
        const k = key(rec.color); const v = p.words.join(' ');
        (votes[k] = votes[k] || {})[v] = (votes[k][v] || 0) + 1;
      }
    }
    const map = {};
    for (const [k, vs] of Object.entries(votes)) { const best = Object.entries(vs).sort((a, b) => b[1] - a[1])[0]; if (best) map[k] = best[0]; }
    learned = { at: Date.now(), map };
    try { fs.writeFileSync(file, JSON.stringify(learned)); } catch { /* не страшно */ }
  })().catch(() => {}).finally(() => { learning = null; });
  return learning;
}

/** Цвет по-английски по украинскому значению из таблицы (или null) */
function guess(ukr) {
  const k = key(ukr); if (!k) return null;
  if (learned && learned.map[k]) return { color: learned.map[k], from: 'каталог' };
  if (DICT[k]) return { color: DICT[k], from: 'словарь' };
  // «світло-сірий матовий» и подобное — по частям
  const parts = k.split(/[\s,]+/).map((w) => DICT[w]).filter(Boolean);
  if (parts.length && parts.length === k.split(/[\s,]+/).length) return { color: parts.join(' '), from: 'словарь' };
  return null;
}

module.exports = { learn, guess, key };
