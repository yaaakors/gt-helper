// Разговор про плитку: понять сообщение -> уточнить -> показать план -> выполнить по кнопке -> проверить.
// ИИ только понимает текст. Файлы и папки меняют обычные функции, и только после «Выполнить».
'use strict';
const K = require('./katalog');
const sheet = require('./sheet');
const source = require('./source');
const folders = require('./folders');
const path = require('path');
const { understand, parseLocal, TM } = require('./parse');
const filesLib = require('./files');
const names = require('./names');
const ru = require('./ru');
const { Releases } = require('./releases');

const ORDER = ['article', 'tm', 'collection', 'decor', 'purpose', 'usage', 'type', 'format', 'thickness', 'rect', 'color', 'surface', 'relief', 'frost', 'design', 'pei', 'ptv', 'r', 'ean', 'pcs', 'm2pack', 'w1', 'wpack', 'packsPal', 'm2pal', 'wpal', 'status', 'year', 'month', 'comment', 'country'];
// Разделы карточки артикула
const GROUPS = [
  ['Назначение', ['purpose', 'usage']],
  ['Размер', ['format', 'thickness', 'rect']],
  ['Внешний вид', ['color', 'colorGroup', 'surface', 'relief', 'design', 'decor']],
  ['Технические', ['pei', 'r', 'ptv', 'frost']],
  ['Упаковка', ['ean', 'pcs', 'm2pack', 'w1', 'wpack', 'packsPal', 'm2pal', 'wpal', 'packNote']],
  ['Выпуск', ['status', 'year', 'country', 'comment']],
];
const CARD_LABELS = { purpose: 'Пол или стена', usage: 'Помещения' };
const WANTED = ['purpose', 'usage', 'type', 'format', 'thickness', 'color', 'surface', 'relief', 'design', 'pei', 'r', 'ean']; // что напомнить, если пусто
/** Цифра первого сорта в заводском коде: керамогранит — 0, керамическая плитка — 1 */
const firstGrade = (rec) => (/граніт|гранит/i.test(rec && rec.type || '') ? '0' : /кераміч|керамич/i.test(rec && rec.type || '') ? '1' : '');
const fileTime = (f) => { try { return require('fs').statSync(f).mtimeMs; } catch { return 0; } };
const dmy = (t) => { const d = new Date(t); return `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}.${d.getFullYear()}`; };
const safeName = (s) => String(s).replace(/[<>:"/\\|?*]/g, '').replace(/\s+/g, ' ').trim();
let seq = 0;
const uid = () => Date.now().toString(36) + (seq++).toString(36);

class TileChat {
  constructor({ store, journal, tasks, ai }) {
    this.store = store; this.journal = journal; this.tasks = tasks; this.ai = ai;
    this.draft = null; this.awaiting = null; this.plans = new Map(); this.lastArticles = [];
  }
  msg(text, extra) { return Object.assign({ id: uid(), from: 'bot', time: new Date().toISOString(), text }, extra || {}); }
  label(model, key) { return ru.label(key, model.labels[key]); }

  async handle(text, files) {
    text = String(text || '').trim();
    if (!text && !(files && files.length)) return [];
    try {
      if (files && files.length) { this.awaiting = null; this.draft = null; return await this.handleFiles(text, files); }
      if (this.held && Date.now() - this.held.time < (this.held.net ? 8 * 3600 * 1000 : 15 * 60 * 1000) && !/^(отмена|отмени|стоп|не надо)$/iu.test(text) && text.split(/\s+/).length <= 8) { const h = this.held; this.held = null; if (source.configured(this.store)) return await this.planImages(await source.load(this.store), (h.text ? h.text + ' ' : '') + text, h.files); }
      this.held = null;
      // кнопка «Добавить <артикул>» после проверки выпуска
      const pick = /^Добавить ([\p{L}\d]+)$/u.exec(text);
      if (pick && this.fresh && this.fresh.has(pick[1].toLowerCase())) return await this.addFromRelease(this.fresh.get(pick[1].toLowerCase()));
      if (/^(помощь|помоги|что ты умеешь\??|help|\?)$/iu.test(text)) return [this.msg(HELP)];
      if (!this.awaiting && /^(отмена|отмени|стоп|не надо)$/iu.test(text)) {
        let n = 0; for (const pl of this.plans.values()) if (pl.status === 'pending') { pl.status = 'cancelled'; n++; }
        this.draft = null; return [this.msg(n ? 'Отменил, ничего не менялось.' : 'Отменять нечего — ничего не было начато.')];
      }
      if (this.awaiting) {
        const used = this.applyAnswer(text);
        if (used) return await this.advance();
        if (/^(отмена|отмени|стоп|не надо)$/iu.test(text)) { this.awaiting = null; this.draft = null; return [this.msg('Отменил, ничего не менялось.')]; }
        if (this.awaiting.key === 'article' && text.split(/\s+/).length <= 3) return [this.msg('Это не похоже на артикул: он пишется без пробелов и с цифрами, например FJ2580. Напишите артикул или выберите «без артикула».', { options: this.awaiting.options || [] })];
        if (this.awaiting.quiet && text.split(/\s+/).length <= 3) return [this.msg(`Не понял бренд. Напишите один из: ${(this.awaiting.options || []).join(', ')} — или «отмена».`)];
        if (text.split(/\s+/).length <= 3) return [this.msg('Не нашёл такого варианта. Выберите кнопкой ниже или напишите «отмена».', { options: this.awaiting.options || [] })];
        this.awaiting = null; this.draft = null; // человек написал другое — начинаем заново
      }
      if (/^(привет\p{L}*|здравствуй\p{L}*|добр\p{L}+ (день|утро|вечер)|доброго дня|в[іи]таю|хай|hello|hi)[\s!.,)]*$/iu.test(text)) return [this.msg('Здравствуйте! Напишите, что сделать: добавить артикул или коллекцию, создать папки, дополнить данные, показать, что есть по артикулу, или записать задачу. Примеры — по слову «помощь».')];
      if (/^(спасибо|благодарю|дякую|спс|ок|окей|хорошо|понял|ясно|добре|зрозум[іи]ло)[\s!.,)]*$/iu.test(text)) return [this.msg('Пожалуйста. Если что-то нужно — пишите.')];
      if (!source.configured(this.store)) return [this.msg(source.kind(this.store) === 'db' ? 'В Настройках выбран источник «База», а она пока пустая. Переключите «Характеристики» обратно на Google Таблицу.' : 'Сначала укажите в Настройках, где лежат характеристики: Excel-файл или Google Таблица.', { kind: 'warn' })];
      const model = await source.load(this.store);
      // «подборка визуализаций Lugano», «собери рендеры Lugano с tif и живыми фото» (ЗАДАЧА-подборка-визуализаций.md)
      if (/подб[оі]рк|(?:собер|збер)\p{L}*\s+(?:все\s+|вс[іе]\s+)?(?:визуал|візуал|рендер)/iu.test(text)) return await this.planGather(model, text);
      // «заполни последний выпуск» — дозаполнить «Останній випуск» из накопленной истории
      if (/(заполн|обнов|запиш|онов|заповн)\p{L}*\s+(дат\p{L}*\s+)?(последн|останн)\p{L}*\s+випуск|(заполн|обнов|запиш|онов|заповн)\p{L}*\s+(дат\p{L}*\s+)?(последн|останн)\p{L}*\s+выпуск/iu.test(text)) {
        const m = this.lastReleasePlan(model, null);
        return [m || this.msg(model.cols.lastRelease ? 'Всё уже записано: в «Останній випуск» стоят самые поздние даты из истории выпусков.' : 'В характеристиках нет колонки «Останній випуск».')];
      }
      // «когда выпускался 97742», «история выпусков Kassel»
      if (/когда\s+(в\s+посл\S*\s+раз\s+)?выпуск|истори\S*\s+выпуск|посл\S*\s+выпуск|коли\s+випуск/iu.test(text)) {
        const rel = this.releases(); const tokens = text.split(/[\s,;]+/);
        let list = []; let title = '';
        const rec = tokens.map((t) => model.byArticle.get(t.toLowerCase())).find(Boolean);
        if (rec) { list = rel.of(rec.article); title = `${rec.article} · ${rec.collection}`; }
        else {
          const lab = names.labels([...model.collections.values()].map((c) => c.name)); let hit = null;
          for (const k of lab.keys()) if (k.length >= 3 && new RegExp('(^|[^\\p{L}])' + k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '($|[^\\p{L}])', 'iu').test(text) && (!hit || k.length > hit.length)) hit = k;
          hit = hit || names.find(text, [...lab.keys()]);
          if (hit) { const c = sheet.norm(lab.get(hit)); list = rel.all().filter((x) => x.first && model.byArticle.get(String(x.article).toLowerCase()) && sheet.norm(model.byArticle.get(String(x.article).toLowerCase()).collection) === c).sort((a, b) => b.date.localeCompare(a.date)); title = lab.get(hit); }
        }
        if (!title) return [this.msg('Напишите артикул или коллекцию: «когда выпускался 97742» или «история выпусков Kassel».')];
        if (!rel.all().length) return [this.msg('История выпусков пока пустая. Она набирается из файлов выпуска, которые вы перетаскиваете в чат, — с каждым файлом. Можно перетащить и старые файлы выпуска: даты возьму из названий.')];
        if (!list.length) return [this.msg(`${title}: в истории выпусков не встречался. История собрана из файлов выпуска, которые были в чате, начиная с ${Releases.dmy(rel.all().map((x) => x.date).sort()[0])}.`)];
        const qty = (x) => Object.entries(x.qty).map(([k, v]) => `${String(v).replace('.', ',')}${k && !/^колонка/.test(k) ? ' (' + k + ')' : ''}`).join(', ');
        const table = { cols: ['Дата', 'Артикул', 'Код', 'Сколько'], rows: list.slice(0, 100).map((x) => [Releases.dmy(x.date), x.article, x.code, qty(x)]) };
        return [this.msg(`${title}: последний выпуск — ${Releases.dmy(list[0].date)}, всего выпусков в истории — ${new Set(list.map((x) => x.date + x.article)).size}.`, { card: { title: 'История выпусков', table, rows: [], note: `История собрана из файлов выпуска, которые были в чате, начиная с ${Releases.dmy(rel.all().map((x) => x.date).sort()[0])}.`, folder: '', open: '' } })];
      }
      // «выгрузи для заполнения характеристик» (раньше — «для технолога»): напольные товары без PEI / PTV / R — отдельным файлом (доступ к главной таблице технологу не даём)
      if (/выгруз|вигруз|файл|скача|дай/iu.test(text) && (/технолог/iu.test(text) || (/заповн\S*|заполн\S*/iu.test(text) && /характеристик/iu.test(text))) && !/добав|обнов|задач/iu.test(text)) return await this.techExport(model, text);
      // «какие артикулы ещё не выпускались» — активные без даты выпуска
      if (/не\s+выпуска|не\s+выпущ|без\s+(даты\s+)?выпуска|ещ[её]\s+не\s+выш/iu.test(text) && !/добав|созда/iu.test(text)) {
        const list = model.rows.filter((r) => !String(r.year || '').trim() && !/^виведен/iu.test(r.status || ''));
        if (!list.length) return [this.msg('Таких нет: у всех действующих артикулов есть дата выпуска.')];
        const table = { cols: ['Артикул', 'Коллекция', 'Формат', 'Цвет', 'Бренд'], rows: list.slice(0, 80).map((r) => [r.article, r.collection, String(r.format || '').replace(/[xх]/gi, '×'), ru.value('color', r.color), r.tm]) };
        return [this.msg(`По документам есть, а в файлах выпуска ещё не встречались — артикулов: ${list.length}.`, { card: { title: 'Ещё не выпускались', table, rows: [], note: list.length > 80 ? `Показаны первые 80 из ${list.length}.` : 'Дата выпуска появится, когда артикул встретится в файле выпуска.', folder: '', open: '' } })];
      }
      // «покажи только актуальный ассортимент» сразу после карточки коллекции — та же коллекция с фильтром (журнал 21.12)
      if (this.lastColl && Date.now() - this.lastColl.time < 30 * 60000 && /актуальн|активн|в\s+ассортимент|в\s+наявн|выведен|виведен|снят[ыо]|архивн/iu.test(text)
        && text.trim().split(/\s+/).length <= 8 && !/добав|обнов|измен|постав|запиш|замен/iu.test(text) && !/[A-Za-zА-Яа-яІі]{0,3}\d{2,}/.test(text)
        && ![...model.collections.values()].some((c) => c.name.length > 2 && text.toLowerCase().includes(c.name.toLowerCase()))) return this.info(model, [{ collection: this.lastColl.name }], text);
      // «запиши в комментарий, что коллекция Core для Польши», «пометь, что Core — для Польши» → комментарий в таблице
      { const r = this.commentPlan(model, text); if (r) return r; }
      let u; let note = '';
      const ai = this.ai && this.ai.ready() ? (s, t) => this.ai.json(s, t) : null;
      try { u = await understand(text, model, ai); } catch (e) {
        this.journal.add('error', 'ИИ не ответил, сообщение разобрано скриптом', { text, error: String(e.message || e) });
        u = await understand(text, model, null); note = 'ИИ сейчас не ответил, разобрал сообщение скриптом. ';
      }
      // коллекция названа кириллицей или с опечаткой, а такая уже есть — берём существующую
      for (const p of u.products || []) {
        if (!p.collection || model.collections.has(sheet.norm(p.collection))) continue;
        const lab = names.labels([...model.collections.values()].map((c) => c.name));
        const hit = lab.get(names.resolve(p.collection, [...lab.keys()]) || names.partial(p.collection, [...lab.keys()]));
        if (hit) { if (names.main(hit).toLowerCase() !== p.collection.toLowerCase()) note += `«${p.collection}» понял как коллекцию ${hit}. `; p.collection = hit; }
      }
      // заводской код «FJ2580» → артикул характеристик «FJ258» (последний знак — сорт)
      for (const p of u.products || []) {
        if (!p.article || model.byArticle.has(p.article.toLowerCase()) || p.article.length !== model.articleLen + 1) continue;
        const short = p.article.slice(0, model.articleLen);
        note += `Артикул в характеристиках пишется без последнего знака (сорта): ${p.article} → ${short}. `;
        p.article = short;
      }
      if (u.intent === 'task') {
        const t = this.tasks.add(u.task || text);
        return [this.msg(`Записал в задачи: «${t.text}»`, { refresh: 'tasks' })];
      }
      // «ON099» или «что по ON099?» без новых значений — это вопрос, а не правка
      const bare = (p) => Object.keys(p).every((k) => k === 'article' || k === 'collection');
      if (u.intent === 'update' && u.products.length && u.products.every((p) => p.article && bare(p))) u.intent = 'info';
      if (u.intent === 'show' && u.products.length) { const r = await this.show(model, u.products, u.what || 'photo', text); if (note && r[0]) r[0].text = note + r[0].text; return r; }
      if (u.intent === 'info') { const r = await this.info(model, u.products, text); if (note && r[0]) r[0].text = note + r[0].text; return r; }
      if (u.intent === 'chat' && u.reply) return [this.msg(u.reply)];
      if (u.intent === 'add' || u.intent === 'update') {
        let products = u.products.length ? u.products : [{}];
        let mode = u.intent;
        // «PEI 4, R10» без артикула — это про последние добавленные
        if (mode === 'update' && products.every((p) => !p.article)) {
          if (!this.lastArticles.length) return this.unknown(text, 'Не понял, к какому артикулу это относится. Напишите артикул.');
          const f = products[0]; products = this.lastArticles.map((a) => Object.assign({}, f, { article: a }));
        }
        if (mode === 'add' && products.every((p) => p.article && model.byArticle.has(p.article.toLowerCase()))) mode = 'update';
        this.draft = { mode, products, source: text, note };
        return await this.advance();
      }
      return this.unknown(text);
    } catch (e) {
      this.draft = null; this.awaiting = null;
      this.journal.add('error', String(e.message || e), { text, stack: String(e.stack || '').split('\n').slice(0, 4) });
      return [this.msg('Не получилось: ' + (e.message || e) + '\nЗаписал в журнал разработчику.', { kind: 'bad' })];
    }
  }

  unknown(text, say) {
    this.journal.add('not_understood', text, { ai: !!(this.ai && this.ai.ready()) });
    return [this.msg((say || 'Эту команду я пока не умею выполнять.') + ' Записал в журнал разработчику — её добавят в обновлении.\n\nСейчас умею: добавить коллекцию или артикул, создать папки коллекции, дополнить данные артикула, показать данные и картинки по артикулу или коллекции, записать задачу. Напишите «помощь» для примеров.')];
  }

  /** Какой бренд предложить: по коллекции (какого больше) и по формату (у каких брендов такой формат) */
  brandGuess(model, p, known) {
    const base = (tm) => String(tm || '').replace(/\s*\(.*\)\s*$/, '').trim();
    const fk = (f) => String(f || '').toLowerCase().replace(/[^\d]+/g, 'x').replace(/^x|x$/g, '');
    const fmt = fk(p.format);
    const tally = (rows) => { const c = {}; for (const r of rows) { const b = base(r.tm); if (b) c[b] = (c[b] || 0) + 1; } return Object.entries(c).sort((a, b) => b[1] - a[1]); };
    const all = [...new Set((model.vocab.tm || []).map(base).filter(Boolean))];
    const or = (l) => (l.length > 1 ? l.slice(0, -1).join(', ') + ' или ' + l[l.length - 1] : l[0]);
    if (known) {
      const rows = model.rows.filter((r) => sheet.norm(r.collection) === sheet.norm(known.name));
      const same = fmt ? rows.filter((r) => fk(r.format) === fmt) : [];
      const t = tally(same.length ? same : rows); const list = t.map((x) => x[0]);
      if (tally(rows).length === 1) return { sure: true, list, all };
      const how = t.map((x) => `${x[0]} — ${x[1]}`).join(', ');
      if (list.length === 1) return { list, all, text: `В коллекции ${known.name} формат ${p.format} есть только у ${list[0]}. Это ${list[0]}?` };
      return { list, all, text: `В коллекции ${known.name} ${same.length ? 'с форматом ' + p.format : 'артикулов'}: ${how}. Это ${or(list)}?` };
    }
    const same = fmt ? model.rows.filter((r) => fk(r.format) === fmt) : [];
    const t = tally(same).filter((x) => x[1] >= same.length * 0.15).slice(0, 3); const list = t.map((x) => x[0]);
    if (!list.length) return { list, all, text: `Какой бренд у коллекции ${p.collection}? (${all.join(', ')})` };
    if (list.length === 1) return { list, all, text: `Коллекция ${p.collection} новая. По формату ${p.format} это скорее ${list[0]}. Это ${list[0]}?` };
    return { list, all, text: `Коллекция ${p.collection} новая. По формату ${p.format} это скорее ${or(list)}. Какой бренд?` };
  }
  applyAnswer(text) {
    const a = this.awaiting; const low = text.toLowerCase();
    let value = null;
    if (a.options && a.options.length) value = a.options.find((o) => o.toLowerCase() === low) || null;
    if (value === null && a.key === 'tm') {
      const sq = (x) => x.toLowerCase().replace(/[^\p{L}\d]/gu, '');
      if (a.yes && /^(да|ага|угу|верно|так|ок|ok|правильно|он|именно)[\s.!]*$/iu.test(low)) value = a.yes;
      else value = ((TM.find(([k]) => low.includes(k)) || [])[1]) || (a.options || []).find((o) => sq(o) === sq(low)) || (a.options || []).filter((o) => sq(low).includes(sq(o))).sort((x, y) => y.length - x.length)[0] || null;
    }
    if (a.key === 'article') {
      // «без артикула», «просто коллекцию», «нет» — значит нужны только папки
      if (value !== null || /^(без|нет|не надо|не нужен|пока нет|не знаю|только|просто|пропус)/iu.test(low)) { this.draft.foldersOnly = true; this.awaiting = null; return true; }
      // артикул — это код: буквы и цифры без пробелов, обязательно с цифрой
      if (!/^[\p{L}\d]{4,8}$/u.test(text) || !/\d/.test(text)) return false;
      value = text;
    }
    if (value === null && a.free && text.split(/\s+/).length <= 5 && !/добав|обнов|задач/iu.test(low)) value = text;
    if (value === null) return false;
    if (a.skip && value === a.skip) value = '';
    for (const p of this.draft.products) if (a.all ? (p === a.product || !p[a.key]) : p === a.product) { p[a.key] = value; if (value === '') (p._skipped = p._skipped || {})[a.key] = true; }
    this.awaiting = null;
    return true;
  }
  ask(text, key, product, opts) {
    this.awaiting = Object.assign({ key, product }, opts || {});
    return [this.msg((this.draft.note || '') + text, { options: this.awaiting.quiet ? [] : this.awaiting.options || [] })];
  }

  async advance() {
    const model = await source.load(this.store);
    const d = this.draft; const L = (k) => this.label(model, k);
    return d.mode === 'add' ? this.advanceAdd(model, d, L) : this.advanceUpdate(model, d, L);
  }

  /** Привести значения к виду файла и найти то, чего в справочниках нет */
  normalize(model, p) {
    const problems = [];
    if (p.format) p.format = String(p.format).replace(/\s/g, '').replace(/[xX×*]/g, 'х');
    if (p.thickness) p.thickness = String(p.thickness).replace(',', '.');
    for (const key of sheet.CLOSED) {
      if (!p[key] || (p._skipped && p._skipped[key])) continue;
      const list = key === 'color' && Object.keys(model.colors).length ? Object.keys(model.colors) : (model.vocab[key] || []);
      const hit = names.pick(p[key], list); // точное, без скобок («тауп») или на слух («бьянко»)
      if (hit) p[key] = hit; else problems.push({ key, value: p[key], list });
    }
    return problems;
  }

  async advanceAdd(model, d, L) {
    const many = d.products.length > 1;
    for (const p of d.products) {
      if (!p.article) {
        if (d.foldersOnly === undefined && /папк|пуст\p{L}*\s|без\s+артикул|(только|просто)\s+кол+е[кц]/iu.test(d.source + ' ')) d.foldersOnly = true;
        if (d.foldersOnly) return this.planFolders(model, d);
        let pre = '';
        const known = p.collection && model.collections.get(sheet.norm(p.collection));
        if (known) {
          const n = model.rows.filter((r) => sheet.norm(r.collection) === sheet.norm(p.collection)).length;
          const dir = await this.whereFolder(known.name);
          pre = `Коллекция ${known.name} уже есть в характеристиках (артикулов — ${n})` + (dir ? `, папка тоже есть: ${dir}` : '') + '. ';
          return this.ask(pre + 'Какой артикул добавить в неё?', 'article', p, { free: true, options: ['Без артикула — только папки'] });
        }
        return this.ask('Какой артикул? Если артикула пока нет — создам только папки коллекции.', 'article', p, { free: true, options: ['Без артикула — только папки'] });
      }
      if (model.byArticle.has(p.article.toLowerCase())) {
        const ex = model.byArticle.get(p.article.toLowerCase());
        this.draft = null;
        return [this.msg(`Артикул ${ex.article} уже есть в характеристиках (${ex.collection}, строка ${ex.row}). Если нужно изменить его данные — напишите, например: «для ${ex.article} цвет бежевый».`, { kind: 'warn' })];
      }
      if (!p.collection) return this.ask(`Как называется коллекция${many ? ' для ' + p.article : ''}?`, 'collection', p, { free: true, all: !many || d.products.every((x) => !x.collection) });
      const known = model.collections.get(sheet.norm(p.collection));
      if (known) p.collection = known.name;
      // бренд: один у коллекции — берём; иначе предлагаем по формату и по тому, какого бренда больше (текстом, без кнопок)
      if (!p.tm) {
        const g = this.brandGuess(model, p, known);
        if (g.sure) { p.tm = g.list[0]; (p._auto = p._auto || {}).tm = 'как у коллекции'; }
        else return this.ask(g.text, 'tm', p, { options: g.all, yes: g.list.length === 1 ? g.list[0] : null, quiet: true, all: true });
      }
      for (const pr of this.normalize(model, p)) {
        const first = String(pr.value).toLowerCase().slice(0, 3);
        const close = pr.list.filter((v) => v.toLowerCase().includes(first));
        const options = (close.length ? close : pr.list).slice(0, 14).concat(['пропустить']);
        return this.ask(`В характеристиках нет значения «${pr.value}» для поля «${L(pr.key)}». Выберите из существующих или пропустите — заполните позже.`, pr.key, p, { options, skip: 'пропустить', all: d.products.every((x) => x[pr.key] === pr.value) });
      }
      // правила: считаем сами
      p._auto = p._auto || {};
      if (!p.rect && p.format && p.type && model.rectRule[p.format + '|' + p.type]) { p.rect = model.rectRule[p.format + '|' + p.type]; p._auto.rect = 'по формату'; }
      if (!p.frost && p.type && model.frostRule[p.type]) { p.frost = model.frostRule[p.type]; p._auto.frost = 'по типу'; }
      if (!p.status) { p.status = (model.vocab.status || []).find((s) => /^актив/i.test(s)) || ''; if (p.status) p._auto.status = 'по умолчанию'; }
      // страна: как у коллекции (чаще всего), иначе у своих брендов — Україна
      if (model.cols.country && !p.country) {
        const c = {}; for (const r of model.rows) if (p.collection && sheet.norm(r.collection) === sheet.norm(p.collection) && r.country) c[r.country] = (c[r.country] || 0) + 1;
        const top = Object.entries(c).sort((a, b) => b[1] - a[1])[0];
        if (top) { p.country = top[0]; p._auto.country = 'как у коллекции'; }
        else if (/terragres|golden\s*tile|primavera|brickstyle|slimstyle|deseo/i.test(p.tm || '')) { p.country = 'Україна'; p._auto.country = 'свой бренд'; }
      }
      // дата выпуска — только по факту, из файла выпуска; при ручном добавлении остаётся пустой
      if (d.release && !p.year) { p.year = String(d.release.year); p._auto.year = 'из файла выпуска'; if (model.cols.month) { p.month = String(d.release.month); p._auto.month = 'из файла выпуска'; } }
      if (!model.cols.month) delete p.month;
    }
    // план
    const warnings = [];
    for (const p of d.products) {
      if (p.format && !(model.vocab.format || []).includes(p.format)) warnings.push(`Формат ${p.format} — новый, такого в характеристиках ещё нет.`);
      if (p.format && p.type && !p.rect) warnings.push(`Ректифікат для ${p.format} не знаю — таких ещё не было. Останется пустым.`);
    }
    if (d.products.some((p) => !p.year)) warnings.push('Дата выпуска пока пустая — поставлю её, когда артикул появится в файле выпуска.');
    if (d.products.some((p) => /підлог/i.test(p.purpose || '') && !(p.pei && p.ptv && p.r))) warnings.push('PEI, PTV и R не заполняю — их вносят на заводе. Когда наберётся, напишите «выгрузи для заполнения характеристик»: дам файл только с такими товарами.');
    for (const w of d.extraWarnings || []) warnings.push(w);
    // плитка другой коллекции под другим именем (другой рынок) — папку не создаём: картинки в папке той коллекции
    const own = d.products.filter((p) => !p._analogColl);
    for (const [c, a] of new Map(d.products.filter((p) => p._analogColl).map((p) => [p.collection, p._analogColl]))) warnings.push(`Папку для ${c} не создаю — это ${a} под другим именем, картинки берите из папки ${a}.`);
    const plan = {
      id: uid(), mode: 'add', status: 'pending', warnings: [...new Set(warnings)],
      products: d.products.map((p) => this.view(model, p)),
      raw: d.products.map((p) => { const c = {}; for (const k of ORDER) if (p[k]) c[k] = p[k]; return c; }),
      target: source.title(this.store),
      folders: own.length ? await this.folderPlan(own) : [],
    };
    this.plans.set(plan.id, plan); this.draft = null; this.awaiting = null;
    const n = plan.products.length;
    return [this.msg((d.note || '') + (n === 1 ? `Понял. Вот что сделаю для ${plan.raw[0].article}:` : `Понял, артикулов: ${n}. Вот что сделаю:`), { plan })];
  }

  /** Файлы, брошенные в чат: смотрим, что внутри, и делаем то, что умеем */
  async handleFiles(text, files) {
    if (!source.configured(this.store)) return [this.msg('Сначала укажите в Настройках, где лежат характеристики: Excel-файл или Google Таблица.', { kind: 'warn' })];
    const model = await source.load(this.store);
    const out = []; const releases = []; const packs = []; const other = []; const images = []; const specs = []; const classif = [];
    // архивы (ZIP, RAR): распаковать, картинки — дальше по общим правилам; папки внутри архива — подсказка (формат_цвет)
    const archives = require('./archives'); const hints = {}; const unpacked = [];
    for (const f of files.filter(archives.isArchive)) {
      try {
        const r = await archives.extract(f, this.store.file('tmp-archives'));
        for (const im of r.images) { images.push(im.path); hints[im.path] = path.dirname(im.rel) === '.' ? '' : path.dirname(im.rel); }
        unpacked.push(`«${path.basename(f)}»: картинок ${r.images.length}` + (r.video.length ? `, видео ${r.video.length} (не кладу)` : '') + (r.other.length ? `, других файлов ${r.other.length} (пропускаю)` : ''));
      } catch (e) { out.push(this.msg(`Архив «${path.basename(f)}»: ${e.message || e}`, { kind: 'bad' })); }
    }
    if (unpacked.length) out.push(this.msg('Распаковал ' + unpacked.join('; ') + '.'));
    this.hints = Object.assign(this.hints || {}, hints);
    files = files.filter((f) => !archives.isArchive(f));
    for (const f of files) {
      const name = path.basename(f);
      if (filesLib.kindOf(f) === 'image') { images.push(f); continue; }
      if (filesLib.kindOf(f) !== 'excel') { other.push(name); continue; }
      let grid;
      try { grid = filesLib.readGrid(f).grid; } catch (e) { out.push(this.msg(`Не смог прочитать «${name}»: ${e.message || e}`, { kind: 'bad' })); this.journal.add('failed', 'Чтение файла из чата', { name, error: String(e.message || e) }); continue; }
      const type = filesLib.detect(grid);
      if (type === 'classifier') classif.push({ name, grid }); else if (type === 'release') releases.push({ name, grid, date: filesLib.releaseDate(f) }); else if (type === 'pack') packs.push({ name, grid }); else if (type === 'sheet') specs.push({ name, grid, mtime: fileTime(f) }); else other.push(name);
    }
    if (classif.length) out.push(...await this.fromClassifier(model, classif, text));
    if (releases.length) {
      let checked = 0; const fresh = new Map(); const first = new Map();
      const earlier = (a, b) => a.year * 12 + a.month < b.year * 12 + b.month;
      for (const r of releases) {
        const res = filesLib.releaseCheck(r.grid, model); checked += res.checked;
        for (const x of res.fresh) if (!fresh.has(x.article.toLowerCase())) fresh.set(x.article.toLowerCase(), Object.assign(x, { release: r.date }));
        for (const x of res.first) { const k = x.article.toLowerCase(); if (!first.has(k) || earlier(r.date, first.get(k).release)) first.set(k, Object.assign(x, { release: r.date })); }
      }
      // история выпусков: когда и что выпускалось — пишем всегда, это не правка таблицы
      const hist = []; const rel = this.releases();
      for (const r of releases) { try { const h = rel.add(r.date, r.name, filesLib.releaseRows(r.grid, model)); hist.push(h); } catch (e) { this.journal.add('failed', 'Запись истории выпусков', { file: r.name, error: String(e.message || e) }); } }
      const histText = hist.length ? hist.slice().sort((a, b) => a.date.localeCompare(b.date)).map((h) => h.added ? `${Releases.dmy(h.date)} — строк ${h.added}, из них первого сорта ${h.first}` : `${Releases.dmy(h.date)} — уже было записано`).join('; ') : '';
      const head = `Проверил выпуск: файлов — ${releases.length}, строк первого сорта — ${checked}. `;
      this._first = first;
      const histRes = histText ? [{ ok: true, text: 'Записал в историю выпусков: ' + histText + '.' }] : [];
      if (!fresh.size) out.push(this.msg(head.trim(), { results: [{ ok: true, text: 'Новых артикулов нет — все уже есть в характеристиках.' }, ...histRes] }));
      else {
        this.fresh = fresh; const list = [...fresh.values()];
        out.push(this.msg(head + `Новых артикулов — ${list.length}:\n\n` + list.map((x) => `${x.collection} - ${x.article} - ${x.name}`).join('\n') + '\n\nМогу завести их в характеристики — нажмите кнопку, покажу план.', { options: list.slice(0, 12).map((x) => 'Добавить ' + x.article), results: histRes }));
      }
    }
    if (releases.length) {
      const lp = this.lastReleasePlan(model, this._first); this._first = null;
      if (lp && releases.some((r) => r.date.from === 'file')) lp.plan.warnings.push('В имени файла выпуска нет даты (жду вид «Выпуск 12_11») — взял дату самого файла. Проверьте дату.');
      if (lp) out.push(lp);
    }
    for (const pk of packs) {
      let d;
      try { d = filesLib.packDiff(pk.grid, model); } catch (e) { out.push(this.msg(`«${pk.name}»: ${e.message || e}`, { kind: 'bad' })); continue; }
      const tail = d.unknown ? ` Ещё ${d.unknown} кодов из файла в характеристиках нет — их не трогаю.` : '';
      if (!d.changes.length) { out.push(this.msg(`Сверил упаковку по файлу «${pk.name}»: артикулов — ${d.matched}, отличий нет — обновлять нечего.` + tail)); continue; }
      const view = d.changes.map((c) => ({ article: c.article, collection: c.collection, rows: Object.entries(c.fields).map(([k, v]) => ({ key: k, label: this.label(model, k), from: model.byArticle.get(c.article.toLowerCase())[k], value: v })) }));
      const plan = { id: uid(), mode: 'update', status: 'pending', warnings: [], changes: d.changes.map((c) => ({ article: c.article, fields: c.fields })), view, target: source.title(this.store) };
      this.plans.set(plan.id, plan);
      out.push(this.msg(`Сверил упаковку по файлу «${pk.name}»: артикулов — ${d.matched}, с отличиями — ${d.changes.length}.` + tail + ' Вот что изменю:', { plan }));
    }
    for (const sp of specs) {
      // файл характеристик: показать отличия от таблицы и предложить внести
      let d;
      try { d = filesLib.specsDiff(sp.grid, model); } catch (e) { out.push(this.msg(`«${sp.name}»: ${e.message || e}`, { kind: 'bad' })); continue; }
      const tail = [d.missing && d.matched > model.rows.length / 2 ? `В файле нет ${d.missing} артикулов, которые есть в таблице, — их не трогаю.` : '', d.onlyFile.length ? `Колонок ${d.onlyFile.map((x) => `«${x}»`).join(', ')} в таблице нет — их пропускаю.` : ''].filter(Boolean).join(' ');
      if (!d.changes.length && !d.fresh.length) { out.push(this.msg(`Сверил «${sp.name}» с таблицей: артикулов — ${d.matched}, отличий нет — обновлять нечего. ${tail}`.trim())); continue; }
      const age = sp.mtime ? ` Файл сохранён ${dmy(sp.mtime)}.` : '';
      if (d.brokenHead !== null) out.push(this.msg(`В файле «${sp.name}» заголовок первой колонки — «${d.brokenHead}» вместо «Артикул» (похоже, случайно затёрли). Считаю, что там артикулы; в файле поправьте.`, { kind: 'warn' }));
      const warn = 'Пустые ячейки файла значения в таблице не стирают. Если таблицу правили после того, как сохранили этот файл, эти правки откатятся — проверьте колонку «было».';
      if (d.changes.length) {
        const view = d.changes.map((c) => ({ article: c.article, collection: c.collection, rows: Object.entries(c.fields).map(([k, v]) => ({ key: k, label: this.label(model, k), from: model.byArticle.get(c.article.toLowerCase())[k], value: v })) }));
        const overwrites = d.changes.some((c) => Object.keys(c.fields).some((k) => String(model.byArticle.get(c.article.toLowerCase())[k] || '').trim()));
        const plan = { id: uid(), mode: 'update', status: 'pending', warnings: overwrites ? [warn] : [], changes: d.changes.map((c) => ({ article: c.article, fields: c.fields })), view, target: source.title(this.store) };
        this.plans.set(plan.id, plan);
        const nf = d.changes.reduce((n, c) => n + Object.keys(c.fields).length, 0);
        out.push(this.msg(`Сверил «${sp.name}» с таблицей: артикулов — ${d.matched}, с отличиями — ${d.changes.length} (значений — ${nf}).${age} ${tail} Вот что изменю:`.replace(/\s+/g, ' '), { plan }));
      }
      if (d.fresh.length) {
        const plan = { id: uid(), mode: 'add', status: 'pending', warnings: [], products: d.fresh.map((p) => this.view(model, p)), raw: d.fresh.map((p) => { const c = {}; for (const k of ORDER) if (p[k]) c[k] = p[k]; return c; }), target: source.title(this.store), folders: [] };
        this.plans.set(plan.id, plan);
        out.push(this.msg(`В файле есть новые артикулы, которых нет в таблице, — ${d.fresh.length}: ${d.fresh.slice(0, 15).map((p) => p.article).join(', ')}${d.fresh.length > 15 ? '…' : ''}. Добавлю их:`, { plan }));
      }
    }
    if (images.length) out.push(...await this.planImages(model, text, images));
    if (other.length) {
      this.journal.add('not_understood', text || '(файлы без подписи)', { files: other });
      out.push(this.msg(`${other.length === 1 ? 'Файл' : 'Файлы'} ${other.map((n) => `«${n}»`).join(', ')} принял, но работать с такими пока не умею. Сейчас понимаю файлы выпуска плитки, «Классификатор ресурсов» (новый товар), файл упаковочных данных, файл характеристик и картинки (раскладываю по папкам коллекции). Записал в журнал разработчику — добавят в обновлении.`));
    }
    return out;
  }

  /** Коллекция для картинок: точное название в подписи → начало имени файла → артикул → неточная догадка по подписи.
   *  Служебные слова («рендер», «фейсы», «добавь»…) коллекцией не считаются: «рендер» ≈ Tender — так ошибаться нельзя. */
  collFromImages(model, text, files) {
    const sq = (x) => sheet.norm(x).replace(/[^\p{L}\d]/gu, '');
    const SERVICE = /(?<![\p{L}])(добав\p{L}*|додай|додати|положи|поклади|рендер\p{L}*|визуал\p{L}*|візуал\p{L}*|фейс\p{L}*|face\p{L}*|текстур\p{L}*|жив\p{L}*|фото|товар\p{L}*|плитк\p{L}*|картин\p{L}*|коллекц\p{L}*|колекц\p{L}*|для|в|у|до|и|і|та|main|ai|closeup|главн\p{L}*|головн\p{L}*|крупн\p{L}*|план)(?![\p{L}])/giu;
    const clean = String(text || '').replace(SERVICE, ' ').replace(/\s+/g, ' ').trim();
    const low = clean.toLowerCase();
    const all = [...model.collections.values()];
    let coll = null;
    // 1. точное название в подписи
    for (const c of all) if (sq(c.name).length >= 3 && new RegExp('(?<![\\p{L}\\d])' + names.main(c.name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s*') + '(?![\\p{L}\\d])', 'iu').test(low) && (!coll || c.name.length > coll.name.length)) coll = c;
    if (coll) return coll;
    // 2. начало имени файла («Zeta black 1200x600_CloseUp.jpg», «Kassel_grey_600x600_fr1.jpg»)
    for (const f of files) {
      const st = path.basename(f, path.extname(f)).replace(/_/g, ' ');
      // короткие названия (Duo, Joy) — только целым первым словом, чтобы не спутать с началом других слов
      for (const c of all) { if (sq(names.main(c.name)).length >= 2 && K.startsColl(st, names.main(c.name)) && (!coll || c.name.length > coll.name.length)) coll = c; }
      if (coll) return coll;
    }
    // 3. артикул в подписи или в имени файла («… - 812580.jpg»)
    const words = String(text || '').split(/[\s,;]+/).concat(files.map((f) => (/\s-\s*([^\s-]+)\s*$/.exec(path.basename(f, path.extname(f))) || [])[1] || ''));
    for (const w of words) { const a = String(w).toLowerCase(); const rec = model.byArticle.get(a) || model.byArticle.get(a.slice(0, -1)); if (rec && rec.collection) return model.collections.get(sheet.norm(rec.collection)); }
    // 4. второе название (Denver = Kassel), в том числе выведенное
    for (const t of this.twins()) if (sq(low).includes(sq(t.name)) || files.some((f) => sq(path.basename(f)).startsWith(sq(t.name)))) return model.collections.get(sheet.norm(t.base)) || { name: t.base, tm: {} };
    // 5. неточно — только по тому, что осталось от подписи после служебных слов (кириллицей, с опечаткой)
    if (clean.length >= 4) { const lab = names.labels(all.map((c) => c.name)); const hit = names.find(clean, [...lab.keys()]); if (hit) return model.collections.get(sheet.norm(lab.get(hit))); }
    return null;
  }

  /**
   * Даты выпуска в таблицу (решение Вита 03.12.2026: все данные — в таблице).
   * «Рік/Місяць випуску» — первый выпуск: ставим, только если пусто. «Останній випуск» (ДД.ММ.ГГГГ) — самая поздняя дата
   * из истории выпусков (все файлы выпуска, что бросали в чат); меняем, если в истории дата позже. Один план на всё.
   */
  lastReleasePlan(model, first) {
    const rel = this.releases(); const latest = new Map();
    for (const x of rel.all()) { if (!x.first) continue; const k = String(x.article).toLowerCase(); if (!latest.has(k) || x.date > latest.get(k)) latest.set(k, x.date); }
    const dmy = (iso) => { const [y, m, d] = iso.split('-'); return `${d}.${m}.${y}`; };
    const iso = (v) => { const m = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(String(v || '').trim()); return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : ''; };
    const changes = new Map();
    const add = (article, k, v) => { const key = String(article).toLowerCase(); if (!changes.has(key)) changes.set(key, { article, fields: {} }); changes.get(key).fields[k] = v; };
    for (const x of (first ? first.values() : [])) { add(x.article, 'year', String(x.release.year)); if (model.cols.month) add(x.article, 'month', String(x.release.month)); }
    if (model.cols.lastRelease) {
      for (const [k, d] of latest) { const rec = model.byArticle.get(k); if (!rec) continue; const cur = iso(rec.lastRelease); if (!cur || d > cur) add(rec.article, 'lastRelease', dmy(d)); }
    }
    if (!changes.size) return null;
    const list = [...changes.values()];
    const view = list.map((c) => { const rec = model.byArticle.get(c.article.toLowerCase()); return { article: c.article, collection: rec ? rec.collection : '', rows: Object.entries(c.fields).map(([k, v]) => ({ key: k, label: this.label(model, k), from: k === 'lastRelease' && rec && rec.lastRelease ? rec.lastRelease : '', value: v })) }; });
    const plan = { id: uid(), mode: 'update', status: 'pending', warnings: [], changes: list, view, target: source.title(this.store) };
    if (!model.cols.month && first && first.size) plan.warnings.push('В характеристиках нет колонки «Місяць випуску» — запишу только год.');
    if (!model.cols.lastRelease) plan.warnings.push('В характеристиках нет колонки «Останній випуск» — добавьте её рядом с «Рік випуску SKU», и я буду писать дату последнего выпуска.');
    this.plans.set(plan.id, plan);
    const nFirst = list.filter((c) => c.fields.year).length; const nLast = list.filter((c) => c.fields.lastRelease).length;
    const parts = []; if (nFirst) parts.push(`первый выпуск (год и месяц) — ${nFirst}`); if (nLast) parts.push(`последний выпуск — ${nLast}`);
    return this.msg(`Даты выпуска в характеристики: ${parts.join(', ')}. Последний выпуск беру из истории всех файлов выпуска, что вы присылали:`, { plan });
  }

  /** Подборка визуализаций коллекции: свои + из других коллекций, где она в скобках. Копия в отдельную папку, не в каталог */
  async planGather(model, text) {
    const G = require('./gather');
    const clean = String(text).replace(/(?<![\p{L}])(подб[оі]рк\p{L}*|собер\p{L}*|збер\p{L}*|визуал\p{L}*|візуал\p{L}*|рендер\p{L}*|с|з|и|і|та|tif\p{L}*|psd|для|печат\p{L}*|друку|жив\p{L}*|фото|только|тільки|лише|главн\p{L}*|головн\p{L}*|main|цвет\p{L}*|колір|кольор\p{L}*|формат\p{L}*)(?![\p{L}])/giu, ' ');
    const coll = this.collFromImages(model, clean, []);
    if (!coll) return [this.msg('Для какой коллекции собрать визуализации? Например: «подборка визуализаций Lugano».')];
    const root = this.store.get('catalogRoot');
    if (!root) return [this.msg('В Настройках не указана папка каталога на сети.', { kind: 'warn' })];
    if (!(await folders.reachable(root))) return [this.msg(`Нет доступа к сетевой папке (${root}) — похоже, отключился VPN. Подключитесь и напишите команду ещё раз.`, { kind: 'warn' })];
    const ix = await folders.index(root);
    if (!ix) return [this.msg(`Сетевая папка сейчас недоступна (${root}).`, { kind: 'bad' })];
    const low = String(text).toLowerCase();
    const f = {
      print: /tif|psd|печат|друк/.test(low),
      live: /жив/.test(low),
      mainOnly: /(только|тільки|лише)\s+(main|главн|головн)/.test(low),
      words: [...(String(text).match(/(?:цвет\p{L}*|колір|кольор\p{L}*)\s+([a-z][a-z ]*[a-z])/iu) || [, ''])[1].split(/\s+/).filter(Boolean), ...K.allFmts(text).map((x) => x.w + 'x' + x.h)],
    };
    const name = names.main(coll.name);
    let p; try { p = await G.plan({ ix, model, coll: coll.name, root }); } catch (e) { this.journal.add('failed', 'Подборка визуализаций', { error: String(e.stack || e) }); return [this.msg('Не смог собрать список: ' + (e.message || e), { kind: 'bad' })]; }
    let desktop = path.join(require('os').homedir(), 'Desktop');
    try { desktop = require('electron').app.getPath('desktop'); } catch { /* запуск без Electron */ }
    const slim = (x) => ({ name: x.name, from: x.from, kind: x.kind, main: x.main, print: x.print.length, file: x.file });
    const plan = { id: uid(), mode: 'gather', status: 'pending', coll: name, root, f, dest: path.join(desktop, `${name} — візуалізації`),
      own: p.own.map(slim), others: p.others.map(slim), byColl: p.byColl, full: p };
    this.plans.set(plan.id, plan);
    if (!p.own.length && !p.others.length) { plan.status = 'cancelled'; return [this.msg(`Визуализаций ${name} не нашёл — ни в её папке «Рендери», ни в скобках у других коллекций.`, { kind: 'warn' })]; }
    const view = Object.assign({}, plan); delete view.full;
    return [this.msg(`Подборка визуализаций ${name}. Файлы в каталоге не трогаю — копирую в отдельную папку:`, { plan: view })];
  }

  async runGather(plan, opts) {
    const G = require('./gather');
    const f = Object.assign({}, plan.f, (opts && opts.gather) || {});
    const dest = (opts && opts.gather && opts.gather.dest) || plan.dest;
    if (!(await folders.reachable(plan.root))) return [this.msg('Нет доступа к сетевой папке — похоже, отключился VPN. Подключитесь и нажмите «Выполнить» ещё раз.', { kind: 'warn' })];
    let r;
    try { r = await G.run(plan.full, f, dest, plan.root); } catch (e) { return [this.msg('Не получилось: ' + (e.message || e), { kind: 'bad' })]; }
    const sel = G.select(plan.full, f);
    const results = [{ ok: true, text: `Скопировано файлов: ${r.copied} (${(r.bytes / 1048576).toFixed(1).replace('.', ',')} МБ) — своих ${sel.own.length}, из других коллекций ${sel.others.length}` + (r.same ? `; уже были такие же — ${r.same}` : ''), open: dest }];
    for (const x of r.failed) results.push({ ok: false, text: x });
    plan.status = r.failed.length ? 'failed' : 'done';
    return [this.msg(r.failed.length ? 'Скопировано не всё — причины ниже.' : `Готово. Подборка: ${dest}`, { results, kind: r.failed.length ? 'bad' : 'ok', planUpdate: { id: plan.id, status: plan.status } })];
  }

  /** Картинки из чата → план по правилам Katalog_optimize: имена, проверки, размеры (core/tiles/addimages.js) */
  async planImages(model, text, files, forceColl) {
    this.model = model;
    // картинки разных коллекций в одном сообщении («Denavar grey …», «Dark rock beige …») — отдельный план на каждую.
    // Коллекцию файла берём по началу его имени; файл без коллекции в имени идёт с коллекцией из подписи.
    if (!forceColl && files.length > 1) {
      const byFile = files.map((f) => this.collFromImages(model, '', [f]));
      const textColl = this.collFromImages(model, text, []);
      const known = [...new Set(byFile.filter(Boolean).map((c) => c.name))];
      if (known.length > 1 || (textColl && known.some((n) => sheet.norm(n) !== sheet.norm(textColl.name)))) {
        const groups = new Map(); const rest = [];
        files.forEach((f, i) => { const c = byFile[i] || textColl; if (!c) { rest.push(f); return; } if (!groups.has(c.name)) groups.set(c.name, { coll: c, files: [] }); groups.get(c.name).files.push(f); });
        const out = []; const parts = [];
        for (const g of groups.values()) {
          for (const m of await this.planImages(model, text, g.files, g.coll)) {
            if (m.plan && m.plan.mode === 'images' && m.plan.status === 'pending') parts.push(m.plan); else out.push(m);
          }
        }
        // все коллекции — одним планом с одной кнопкой «Выполнить» (просьба Вита 10.12)
        const COMMON = 'Пока программа добавляет файлы, с папкой коллекции никто не работает: ни gt-files, ни люди.';
        if (parts.length > 1) {
          for (const x of parts) { x.warnings = x.warnings.filter((w) => w !== COMMON); this.plans.delete(x.id); }
          const multi = { id: uid(), mode: 'multi', status: 'pending', parts, warnings: [COMMON.replace('с папкой коллекции', 'с папками этих коллекций')] };
          this.plans.set(multi.id, multi);
          out.unshift(this.msg(`Понял. Картинки для коллекций: ${parts.map((x) => x.collection).join(', ')} — сначала проверьте «было → станет»:`, { plan: multi }));
        } else if (parts.length) out.unshift(this.msg(`Понял. Вот что сделаю с картинками для ${parts[0].collection} — сначала проверьте «было → станет»:`, { plan: parts[0] }));
        if (rest.length) { out.push(this.msg(`Ещё ${rest.length} — по имени не понял, к какой коллекции: ${rest.map((f) => path.basename(f)).join(', ')}. Напишите коллекцию — заново прикладывать не нужно.`)); this.held = { files: rest, text, time: Date.now() }; }
        return out;
      }
    }
    const add = require('./addimages');
    const low = String(text || '').toLowerCase();
    // для картинок таблицу всегда читаем свежую; нет связи — берём последнюю и предупреждаем
    let stale = '';
    try { model = await source.load(this.store, true); this.model = model; } catch (e) { stale = 'Не смог прочитать свежую таблицу (' + String(e.message || e).split('\n')[0] + ') — проверяю по последней прочитанной.'; }
    const kind = add.kindFromText(text) || files.map((f) => add.kindFromName(f, model)).find(Boolean);
    const coll = forceColl || this.collFromImages(model, text, files);
    if (!kind || !coll) {
      this.held = { files, text, time: Date.now() };
      const what = !kind && !coll ? 'что это за картинки и для какой коллекции' : !kind ? 'что это за картинки: фейсы (текстуры), рендеры, живые фото или фото товара' : 'для какой коллекции (в подписи не нашёл названия из характеристик)';
      return [this.msg(`Картинок принял — ${files.length}. Напишите, ${what}. Например: «фейсы в Kassel» или «фото товара 81258». Заново прикладывать не нужно.`)];
    }
    this.held = null;
    const root = this.store.get('catalogRoot');
    if (!root) return [this.msg('В Настройках не указана папка каталога на сети — положить картинки некуда.', { kind: 'warn' })];
    // сеть проверяем каждый раз: список коллекций помнится, а VPN мог отключиться
    if (!(await folders.reachable(root))) {
      this.held = { files, text, time: Date.now(), net: true };
      return [this.msg(`Нет доступа к сетевой папке (${root}) — похоже, отключился VPN. Картинки держу: подключитесь и напишите «повтори» — заново прикладывать не нужно.`, { kind: 'warn' })];
    }
    const ix = await folders.index(root);
    if (!ix) return [this.msg(`Сетевая папка сейчас недоступна (${root}). Попробуйте позже — картинки приложите ещё раз.`, { kind: 'bad' })];
    // цвета по-английски: учимся по именам фото в каталоге (в фоне, раз в сутки)
    require('./colors-en').learn(this.store, ix, model, folders);
    let found = folders.find(ix, coll.name); let viaBase = '';
    if (!found && this.baseOf(coll.name)) { viaBase = this.baseOf(coll.name); found = folders.find(ix, viaBase); }
    // у коллекции папка у каждого бренда (Terragres\Nero E Bianco и GoldenTile\Nero E Bianco) — берём папку бренда того товара,
    // который на картинке главный: по формату из имени файла (до скобок)
    let brandPick = '';
    if (found) {
      const dirs = folders.findAll(ix, viaBase || coll.name);
      if (dirs.length > 1) {
        const K = require('./katalog');
        const rows = model.rows.filter((r) => sheet.norm(r.collection) === sheet.norm(coll.name));
        const brands = new Set();
        for (const f of files) {
          const fm = K.allFmts(path.basename(f).replace(/\(.*$/, ''))[0]; if (!fm) continue;
          for (const r of rows) { const rf = K.allFmts(r.format)[0]; if (rf && K.sameFmt(rf, fm)) brands.add(K.brandOf(r.tm)); }
        }
        if (brands.size === 1) {
          const b = K.squash([...brands][0]);
          const hit = dirs.find((d) => K.squash(String(d.parent).split(/[\\/]/)[0]) === b);
          if (hit) { found = hit; brandPick = [...brands][0]; }
        }
      }
    }
    if (!found) return [this.msg(`У коллекции ${coll.name} ещё нет папки на сети. Сначала напишите «создай папки для ${coll.name}», потом приложите картинки ещё раз.`, { kind: 'warn' })];
    // в имени файла — основное название коллекции (Kassel, а не Denver), как в таблице, без скобок
    const target = names.main(viaBase || coll.name);
    const alias = [...new Set([coll.name, names.main(coll.name), ...this.twins().filter((t) => sheet.norm(t.base) === sheet.norm(target)).map((t) => t.name)])].filter((n) => sheet.norm(n) !== sheet.norm(target));
    let p;
    try { p = await add.plan({ model, store: this.store, root, dir: found.dir, parent: found.parent, collName: target, alias, hints: this.hints || {} }, files, text); } catch (e) {
      if (e.net) { this.held = { files, text, time: Date.now(), net: true }; return [this.msg('Нет доступа к папке коллекции — похоже, отключился VPN. Картинки держу: подключитесь и напишите «повтори».', { kind: 'warn' })]; }
      this.journal.add('failed', 'План раскладки картинок', { error: String(e.stack || e) });
      return [this.msg('Не смог составить план: ' + (e.message || e), { kind: 'bad' })];
    }
    const plan = Object.assign({ id: uid(), mode: 'images', status: 'pending', root }, p);
    if (stale) plan.warnings.unshift(stale);
    if (viaBase) plan.warnings.push(`У ${coll.name} своей папки нет — это ${viaBase} под другим названием. Кладу в папку ${viaBase}.`);
    const brandsIn = Object.keys(coll.tm || {});
    if (brandsIn.length > 1) plan.warnings.push(brandPick ? `У коллекции несколько брендов. По формату на картинке это ${brandPick} — кладу в папку ${found.parent}.` : `У коллекции несколько брендов (${brandsIn.join(', ')}). Кладу в папку: ${found.parent}. Если нужна другая — скажите.`);
    plan.warnings.push('Пока программа добавляет файлы, с папкой коллекции никто не работает: ни gt-files, ни люди.');
    const good = plan.items.filter((i) => !i.error);
    if (plan.items.some((i) => i.needColor)) this.held = { files, text, time: Date.now() };
    if (!good.length) {
      plan.status = 'cancelled';
      if (plan.items.every((i) => i.dupe || i.soft)) return [this.msg('Эти картинки уже лежат в папке коллекции — добавлять нечего:', { plan })];
      return [this.msg('Ни одну картинку добавить не могу — вот почему:', { plan })];
    }
    this.plans.set(plan.id, plan);
    return [this.msg(`Понял. Вот что сделаю с картинками для ${target} — сначала проверьте «было → станет»:`, { plan })];
  }

  /** Выполнить план картинок: добавить, оптимизировать, журнал переименований, отчёт */
  async runImages(plan, opts) {
    const add = require('./addimages'); const fs = require('fs');
    if (!(await folders.reachable(plan.dir))) return [this.msg('Нет доступа к сетевой папке — похоже, отключился VPN. Ничего не делал. Подключитесь и нажмите «Выполнить» ещё раз — план сохранён.', { kind: 'warn' })];
    const tools = this.store.get('katalogTools') || 'C:\\OSPanel\\home\\gt.local\\tools\\katalog';
    const stamp = () => { const d = new Date(); const p2 = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}_${p2(d.getHours())}-${p2(d.getMinutes())}-${p2(d.getSeconds())}`; };
    const env = {
      root: plan.root,
      archiveDays: this.store.get('archiveDays'),
      netRoot: this.store.get('catalogNetRoot') || '\\\\192.168.2.230\\Marketing\\Katalog_optimize',
      // журнал для отката (gt-files → 3) и для GT_relink в InDesign — рядом с журналами gt-files
      journal: (entries) => {
        let dir = path.join(tools, 'звіти');
        try { fs.mkdirSync(dir, { recursive: true }); } catch { dir = this.store.file('звіти'); fs.mkdirSync(dir, { recursive: true }); }
        const file = path.join(dir, `журнал-gt-helper-${stamp()}.json`);
        fs.writeFileSync(file, JSON.stringify(entries, null, 2));
        return file;
      },
      // запасной путь, если увеличить не вышло: список для gt-upscale.jsx (как gt-files → 7)
      photoshopList: (file, w, h) => { try { const f = path.join(tools, 'текстури-для-photoshop.txt'); const head = fs.existsSync(f) ? '' : '\ufeff'; fs.appendFileSync(f, head + file.replace(/\\/g, '/') + '\t' + w + '\t' + h + '\t72\n'); } catch { /* не страшно */ } },
    };
    let r;
    try { r = await add.run(plan, opts || {}, env); } catch (e) {
      this.journal.add('failed', 'Добавление картинок', { error: String(e.stack || e) });
      return [this.msg('Ошибка: ' + (e.message || e), { kind: 'bad' })];
    }
    folders.reset();
    const results = [];
    const cnt = (k) => r.added.filter((a) => a.kind === k).length;
    const parts = [['face', 'текстур'], ['photo', 'фото товара'], ['render', 'визуализаций'], ['live', 'живых фото']].filter(([k]) => cnt(k)).map(([k, t]) => `${t} — ${cnt(k)}`);
    if (r.added.length) results.push({ ok: true, text: `Добавлено: ${parts.join(', ')}. Без пересжатия: служебные данные убраны, цветовой профиль оставлен, dpi записан.`, open: plan.dir });
    if (r.renamed.length) results.push({ ok: true, text: `Переименовано — ${r.renamed.length}: ${r.renamed.join('; ')}` });
    if (r.archived.length) results.push({ ok: null, text: `Убрано в общий архив «_Архів» (хранится ${this.store.get('archiveDays') || 30} дней) — ${r.archived.length}: ${r.archived.join('; ')}`, open: path.join(plan.root, '_Архів') });
    for (const n of r.notes) results.push({ ok: null, text: n });
    const bad = plan.items.filter((i) => i.error && !i.soft);
    if (bad.length) results.push({ ok: null, text: `Не добавлял — ${bad.length}: ` + bad.map((i) => `${i.srcName} (${i.error})`).join('; ') });
    if (r.skipped.length) results.push({ ok: null, text: `Пропущено — ${r.skipped.length}: ${r.skipped.join('; ')}` });
    for (const f of r.failed) results.push({ ok: false, text: f });
    if (r.journalFile) results.push({ ok: true, text: 'Журнал переименований: ' + r.journalFile, open: path.dirname(r.journalFile) });
    if (r.failed.length) this.journal.add('failed', 'Добавление картинок', { failed: r.failed, dir: plan.dir });
    plan.status = r.failed.length ? 'failed' : 'done';
    const tail = '\n\nЗапустите gt-files.bat → 1 для проверки.' + (r.journal.length ? ' Были переименования — откройте каталоги в InDesign и запустите GT_relink.' : '');
    if (r.stopped) return [this.msg(`Пропала сеть (VPN?) — остановился. Сделано: ${r.added.length}, остальное не трогал, недописанных файлов не оставил. Подключитесь и нажмите «Повторить» — сделанное не повторится.` + tail, { results, kind: 'warn', planUpdate: { id: plan.id, status: plan.status } })];
    return [this.msg((r.failed.length ? 'Сделано не всё — причины ниже. Исправьте и нажмите «Повторить»: уже сделанное не повторится.' : 'Готово.') + tail, { results, kind: r.failed.length ? 'bad' : 'ok', planUpdate: { id: plan.id, status: plan.status } })];
  }

  /** «Классификатор ресурсов» → план добавления новых товаров; недостающее — у похожего, расхождения — в предупреждения */
  async fromClassifier(model, files, text) {
    const cl = require('./classifier'); const out = []; const fresh = []; const lines = [];
    // «это плитка Oasis под другим именем» — коллекция-аналог, названная в подписи (кроме той, что в самом файле)
    let analog = null;
    for (const c of model.collections.values()) if (c.name.length > 2 && new RegExp('(^|[^\\p{L}])' + c.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '($|[^\\p{L}])', 'iu').test(String(text || ''))) { if (!analog || c.name.length > analog.length) analog = c.name; }
    const L = (k) => this.label(model, k);
    for (const f of files) {
      const r = cl.read(f.grid, model);
      if (!r || !r.items.length) { out.push(this.msg(`«${f.name}»: строк первого сорта не нашёл` + (r && r.skipped.length ? ` (пропущены: ${r.skipped.join(', ')})` : '') + '.', { kind: 'warn' })); continue; }
      for (const it of r.items) {
        const ex = model.byArticle.get(it.article.toLowerCase());
        if (ex) {
          const d = Object.keys(it.from).filter((k) => ex[k] && it.p[k] && ['w1', 'm2pack', 'pcs', 'packsPal', 'm2pal'].includes(k) && Math.abs(Number(String(ex[k]).replace(',', '.')) - Number(it.p[k])) > 0.011 * Number(it.p[k]));
          lines.push(`${it.article} — уже есть в характеристиках (${ex.collection}, строка ${ex.row})` + (d.length ? '; отличается от файла: ' + d.map((k) => `${L(k)} ${ex[k]} → в файле ${it.p[k]}`).join(', ') : ''));
          continue;
        }
        fresh.push(Object.assign(it, { file: f.name, skipped: r.skipped }));
      }
      if (r.skipped.length) lines.push(`«${f.name}»: другие сорта пропустил (${r.skipped.join(', ')})`);
    }
    if (lines.length) out.push(this.msg(lines.join('\n')));
    if (!fresh.length) return out;
    const warnings = []; const notes = [];
    const products = fresh.map((it) => {
      const p = Object.assign({ article: it.article }, it.p);
      const c = cl.compare(model, p, it.from, L, analog && sheet.norm(analog) !== sheet.norm(p.collection || '') ? analog : null);
      if (c.sim) {
        notes.push(`${it.article}: похожий — ${c.sim.article} (${c.sim.collection}, ${c.sim.color}, ${c.sim.format}×${c.sim.thickness}; ${c.tierText})` + (c.others && c.others.length ? `, ещё похожие: ${c.others.join(', ')}` : '') + (c.filled.length ? `. У него взял: ${c.filled.map(L).join(', ')}` : ''));
        for (const d of c.diffs) warnings.push(`${it.article} отличается от похожего — ${d}. Проверьте.`);
      } else warnings.push(analog ? `${it.article}: в коллекции ${analog} подходящего товара не нашёл — недостающее заполните сами.` : `${it.article}: похожего товара в коллекции ${p.collection || '?'} не нашёл — недостающее заполните сами.`);
      return p;
    });
    warnings.push('Штрихкода EAN в файле нет — у каждого товара он свой, у похожего не беру. Внесите, когда появится.');
    this.draft = { mode: 'add', products, source: fresh.map((x) => x.name).join('; '), extraWarnings: warnings,
      note: `Взял из файла «${fresh[0].file}»: ${fresh.map((x) => x.code + ' → артикул ' + x.article).join(', ')} (первый сорт). ` + (notes.length ? notes.join('. ') + '. ' : '') };
    out.push(...await this.advance());
    return out;
  }

  /** Новый артикул из файла выпуска → обычный план добавления (данные берём из заводского названия) */
  async addFromRelease(x) {
    const model = await source.load(this.store);
    const f = (parseLocal(x.name, model).products[0]) || {};
    delete f.article;
    const known = model.collections.get(sheet.norm(x.collection));
    const title = (t) => t.toLowerCase().replace(/(^|[\s-])(\p{L})/gu, (m, a, b) => a + b.toUpperCase());
    const p = Object.assign(f, { article: x.article, collection: known ? known.name : (f.collection && sheet.norm(f.collection).startsWith(sheet.norm(x.collection)) ? f.collection : title(x.collection)) });
    this.draft = { mode: 'add', products: [p], source: x.name, release: x.release, note: `Данные взял из названия в файле выпуска: «${x.name}». Проверьте их в плане. ` };
    return await this.advance();
  }

  /** Вторые названия коллекций для других рынков: Denver = Kassel (Польша). Список — twins.json в папке данных */
  releases() { if (!this._rel) this._rel = new Releases(this.store); return this._rel; }

  twins() {
    const file = this.store.read('twins.json', TWINS); const out = [];
    // из характеристик: коллекция записана как «Denver (Kassel)» — значит Denver это второе название Kassel
    for (const c of (this.model ? this.model.collections.values() : [])) {
      const m = /^(.+?)\s*\((.+)\)\s*$/.exec(c.name); if (!m) continue;
      const known = file.find((x) => sheet.norm(x.name) === sheet.norm(m[1]));
      out.push({ name: m[1].trim(), full: c.name, base: m[2].trim(), market: known ? known.market : '', old: known ? known.old : false });
    }
    for (const x of file) if (!out.some((o) => sheet.norm(o.name) === sheet.norm(x.name))) out.push(x);
    return out;
  }
  /** Основная коллекция для второго названия (или null) */
  baseOf(collection) { const k = sheet.norm(names.main(collection)); const t = this.twins().find((x) => sheet.norm(x.name) === k); return t ? t.base : null; }
  /** Строка для карточки: «Другое название: …» */
  twinLine(collection) {
    const k = sheet.norm(names.main(collection)); const all = this.twins();
    const up = all.find((x) => sheet.norm(x.name) === k);
    if (up) return `Это коллекция ${up.base} под другим названием${up.market ? ' — для рынка: ' + up.market : ''}.` + (up.old ? ' Название выведено.' : '');
    const down = all.filter((x) => sheet.norm(x.base) === k);
    const tag = (x) => [x.market, x.old ? 'выведено' : ''].filter(Boolean).join(', ');
    return down.length ? 'Другие названия: ' + down.map((x) => x.name + (tag(x) ? ` (${tag(x)})` : '')).join(', ') + '.' : '';
  }

  /** Где лежит папка коллекции (если каталог доступен). У второго названия своей папки может не быть — тогда папка основной */
  async whereFolder(collection) {
    const ix = await folders.index(this.store.get('catalogRoot'));
    if (!ix) return null;
    let e = folders.find(ix, safeName(collection));
    if (!e && this.baseOf(collection)) e = folders.find(ix, safeName(this.baseOf(collection)));
    return e ? e.dir : '';
  }

  /** Ответ на вопрос: что есть по артикулу или коллекции. Ничего не меняет. */
  async info(model, products, text) {
    const out = [];
    for (const p of products) {
      if (p.article) {
        const rec = model.byArticle.get(p.article.toLowerCase());
        if (!rec) { out.push(this.msg(this.noArticle(model, p.article))); continue; }
        const sections = []; const empty = [];
        for (const [title, keys] of GROUPS) {
          const rows = [];
          for (const k of keys) {
            if (!model.cols[k]) continue;
            if (k === 'colorGroup' && sheet.norm(rec.colorGroup) === sheet.norm(rec.color)) continue; // группа = цвет — не повторяем
            if (k === 'year') { const rl = this.releases().of(rec.article); if (rl.length) rows.push({ label: 'Последний выпуск', value: Releases.dmy(rl[0].date) + (rl.length > 1 ? ` (выпусков в истории: ${new Set(rl.map((x) => x.date)).size})` : '') }); }
            if (k === 'lastRelease') { if (rec.lastRelease) rows.push({ label: 'Последний выпуск', value: rec.lastRelease }); continue; }
            if (k === 'year') { if (rec.year) rows.push({ label: 'Первый выпуск', value: [ru.value('month', rec.month), rec.year].filter(Boolean).join(' ') }); else if (!/^виведен/iu.test(rec.status || '')) rows.push({ label: 'Первый выпуск', value: 'ещё не выпускалась', dim: true }); continue; }
            if (rec[k]) rows.push({ label: CARD_LABELS[k] || ru.label(k), value: ru.value(k, rec[k]) }); else if (WANTED.includes(k)) empty.push(ru.label(k).toLowerCase());
          }
          if (rows.length) sections.push({ title, rows });
        }
        const dir = rec.collection ? await this.whereFolder(rec.collection) : null;
        const photo = dir ? (await folders.productPhotos(dir, rec.article, firstGrade(rec)))[0] : '';
        const notes = [rec.collection && this.twinLine(rec.collection), empty.length ? 'Не заполнено: ' + empty.join(', ') + '.' : ''].filter(Boolean);
        out.push(this.msg(`Вот что есть по ${rec.article}:`, { card: {
          kind: 'article', article: rec.article,
          title: [rec.collection, rec.tm].filter(Boolean).join(' · '),
          subtitle: [ru.value('type', rec.type), ru.value('format', rec.format), ru.value('color', rec.color), ru.value('surface', rec.surface)].filter(Boolean).join(' · '),
          badge: rec.status && !/^актив/i.test(rec.status) ? ru.value('status', rec.status) : '',
          sections, rows: [], photo: photo ? path.join(dir, photo) : '',
          nophoto: dir === null ? 'папка каталога недоступна' : !dir ? 'нет папки коллекции' : photo ? '' : `в папке коллекции нет файла «… - ${rec.article}.jpg» или «… - ${rec.article}${firstGrade(rec) || '0'}.jpg»`,
          note: notes.join(' '), folder: dir || '', open: dir || '' } }));
      } else if (p.collection) {
        const key = sheet.norm(p.collection);
        const list = model.rows.filter((r) => sheet.norm(r.collection) === key);
        const dir = await this.whereFolder(p.collection);
        if (!list.length) { out.push(this.msg(`Коллекции ${p.collection} в характеристиках нет.` + (dir ? ` Но папка в каталоге есть: ${dir}` : ''), dir ? { card: { title: p.collection, rows: [], note: '', folder: dir, open: dir } } : {})); continue; }
        this.lastColl = { name: list[0].collection, time: Date.now() };
        // фильтр из вопроса: «только актуальный / действующий ассортимент» или «выведенные»
        const all = list.length;
        const onlyOut = /выведен|виведен|снят[ыо]|архивн/iu.test(text || ''); const onlyLive = !onlyOut && /актуальн|активн|действующ|в\s+ассортимент|в\s+наявн/iu.test(text || '');
        if (onlyOut || onlyLive) {
          const keep = list.filter((r) => /^виведен/iu.test(r.status || '') === onlyOut);
          if (!keep.length) { out.push(this.msg(onlyOut ? `В коллекции ${list[0].collection} выведенных артикулов нет — все ${all} в ассортименте.` : `В коллекции ${list[0].collection} действующих артикулов нет — все ${all} выведены.`)); continue; }
          list.splice(0, list.length, ...keep);
        }
        // уточнение в вопросе: цвет («серая»), размер («1200» — 1198 тоже подходит), толщина («8 мм»)
        const want = this.cardFilter(model, text, p);
        if (want.any) {
          let keep = list.filter((r) => want.ok(r));
          // «серая» — сначала точный цвет (сірий), а не вся группа (сірий + світло-сірий)
          if (want.color) { const exact = keep.filter((r) => sheet.norm(r.color) === want.color); if (exact.length) keep = exact; }
          // по умолчанию — действующие; выведенные только если о них спросили или других нет
          if (!onlyOut && !onlyLive) { const live = keep.filter((r) => !/^виведен/iu.test(r.status || '')); if (live.length && live.length < keep.length) { want.hidden = keep.length - live.length; keep = live; } }
          if (keep.length) list.splice(0, list.length, ...keep);
          else { out.push(this.msg(`В коллекции ${list[0].collection} нет артикула ${want.text}. Вот все:`)); }
        }
        const fk = (f, t) => String(f || '').replace(/[xх×]/gi, '×') + (t ? '×' + String(t).replace('.', ',') : '');
        const sorted = list.slice().sort((a, b) => fk(a.format).localeCompare(fk(b.format), 'ru', { numeric: true }) || String(a.color).localeCompare(String(b.color)));
        const rel = this.releases(); const hasRel = list.some((r) => rel.last(r.article));
        const table = { cols: ['Артикул', 'Формат', 'Цвет', 'Поверхность', 'Статус', ...(hasRel ? ['Последний выпуск'] : [])], rows: sorted.slice(0, 80).map((r) => [r.article, fk(r.format, r.thickness), ru.value('color', r.color), ru.value('surface', r.surface) + (r.decor ? ' · ' + r.decor : ''), ru.value('status', r.status), ...(hasRel ? [rel.last(r.article) ? Releases.dmy(rel.last(r.article)) : '—'] : [])]) };
        const brands = [...new Set(list.map((r) => String(r.tm || '').replace(/\s*\(.*\)\s*$/, '')).filter(Boolean))];
        const formats = [...new Set(sorted.map((r) => fk(r.format, r.thickness)).filter(Boolean))];
        const active = list.filter((r) => !/^виведен/iu.test(r.status || '')).length;
        const hid = want.hidden ? ` Есть ещё выведенные — ${want.hidden} (напишите «выведенные», чтобы увидеть).` : '';
        if (want.any && list.length === 1 && want.ok(list[0])) { const r = list[0]; out.push(this.msg(`${list[0].collection} ${want.text}: артикул ${r.article} (${fk(r.format, r.thickness)} мм, ${ru.value('color', r.color)}, ${ru.value('status', r.status)}).${hid}`)); continue; }
        else if (want.any && list.every((r) => want.ok(r)) && list.length <= 6) { out.push(this.msg(`${list[0].collection} ${want.text}: подходят ${list.length} — ${list.map((r) => `${r.article} (${fk(r.format, r.thickness)} мм, ${ru.value('color', r.color)}, ${ru.value('status', r.status)})`).join(', ')}.${hid}`)); continue; }
        out.push(this.msg(onlyLive ? `Коллекция ${list[0].collection}: в ассортименте ${list.length} из ${all}.` : onlyOut ? `Коллекция ${list[0].collection}: выведено ${list.length} из ${all}.` : `Коллекция ${list[0].collection}: артикулов — ${list.length}.`, { card: { kind: 'collection', article: list[0].collection, title: brands.join(', '),
          subtitle: [ru.value('type', list[0].type), formats.length <= 4 ? formats.join(', ') : `форматов — ${formats.length}`, active < list.length ? `в ассортименте ${active} из ${list.length}` : ''].filter(Boolean).join(' · '),
          table, rows: [], note: [this.twinLine(list[0].collection), list.length > 80 ? `Показаны первые 80 из ${list.length}.` : ''].filter(Boolean).join(' '), folder: dir || '', open: dir || '' } }));
      }
    }
    return out.length ? out : this.unknown(text, 'Не понял, про какой артикул или коллекцию вопрос.');
  }
  /** Комментарий в таблицу: коллекции (всем её артикулам) или артикулам. null — если это не про комментарий */
  commentPlan(model, text) {
    const t = String(text || '').trim();
    const verb = /(?:^|\s)(запиши|запиш|напиши|добавь|внеси|пометь|помiть|поміть|отметь|відміть|укажи|вкажи)\S*/iu; // глагол где угодно: «для коллекции Denver запиши в комментарий…»
    const asksComment = /комментар|коментар|примечан|примітк/iu.test(t);
    if (!verb.test(t) || (!asksComment && !/\s(что|що)\s/iu.test(' ' + t + ' '))) return null;
    if (!model.cols.comment) return null;
    // кому: артикулы из текста или коллекция
    // артикул после «аналог» — это текст комментария, а не кому писать
    const anaArts = [...t.matchAll(/аналог\S*\s+([\p{L}\d]{4,8})(?![\p{L}\d])/giu)].map((x) => x[1]).filter((x) => model.byArticle.has(x.toLowerCase()));
    const arts = [...t.matchAll(/(?<![\p{L}\d])[\p{L}\d]{4,8}(?![\p{L}\d])/gu)].map((x) => x[0]).filter((x) => /\d/.test(x) && model.byArticle.has(x.toLowerCase()) && !anaArts.includes(x));
    let coll = null;
    if (!arts.length) {
      // коллекция: сразу после слова «коллекция», иначе — первая названная (в «Denver … аналог Kassel» это Denver)
      const lab = names.labels([...model.collections.values()].map((c) => c.name)); let hit = null; let at = Infinity;
      for (const k of lab.keys()) {
        if (k.length < 3) continue;
        const m = new RegExp('(^|[^\\p{L}])(' + k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')($|[^\\p{L}])', 'iu').exec(t); if (!m) continue;
        let pos = m.index + m[1].length; if (/(коллекци|колекці)\S*\s*$/iu.test(t.slice(0, pos))) pos -= 10000;
        if (pos < at || (pos === at && k.length > hit.length)) { hit = k; at = pos; }
      }
      hit = hit || names.find(t, [...lab.keys()]) || names.partial(t, [...lab.keys()]);
      if (hit) coll = lab.get(hit);
    }
    if (!arts.length && !coll) return asksComment ? [this.msg('Напишите, к какому артикулу или коллекции этот комментарий. Например: «запиши в комментарий, что коллекция Core для Польши».')] : null;
    // что писать: после «комментарий:» или после «что», без названия коллекции и служебных слов
    let what = (/(?:комментар\S*|коментар\S*|примечан\S*|примітк\S*)\s*[:—-]\s*(.+)$/iu.exec(t) || [])[1] || (/(?:^|\s)(?:что|що)\s+(.+)$/iu.exec(t) || [])[1] || '';
    if (!what) what = t.replace(verb, '').replace(/(?:в|у)\s+(?:комментар\S*|коментар\S*|примечан\S*|примітк\S*)/iu, '');
    const drop = [coll, ...arts].filter(Boolean).map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+'));
    for (const d of drop) what = what.replace(new RegExp('(?:(?:для|у|по|в)\\s+)?(?:коллекци\\S*|колекці\\S*|артикул\\S*)?\\s*' + d, 'iu'), ' ');
    what = what.replace(/^(?:[\s,.:;—-]|(?:и|та|і|это|є|це)(?=\s))+/iu, '').replace(/\s+/g, ' ').replace(/[\s.]+$/, '').trim();
    // «аналог 812П3» → «аналог 812П3 (Kassel)»
    for (const x of anaArts) { const rec = model.byArticle.get(x.toLowerCase()); if (rec && rec.collection && !what.includes('(' + names.main(rec.collection))) what = what.replace(new RegExp('(аналог\\S*\\s+)' + x, 'iu'), `$1${x} (${names.main(rec.collection)})`); }
    if (!what) return [this.msg('Не понял, что написать в комментарий. Например: «запиши в комментарий, что коллекция Core для Польши».')];
    what = what[0].toUpperCase() + what.slice(1);
    const recs = arts.length ? arts.map((a) => model.byArticle.get(a.toLowerCase())) : model.rows.filter((r) => sheet.norm(r.collection) === sheet.norm(coll));
    // «аналог Kassel» → у каждого артикула свой аналог: «Аналог 81258 (Kassel)» — тот же цвет и формат в той коллекции
    let anaColl = null; let anaWord = '';
    { const lab = names.labels([...model.collections.values()].map((c) => c.name));
      for (const k of lab.keys()) { const m = new RegExp('(аналог\\S*)\\s+(' + k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')(?![\\p{L}])', 'iu').exec(what); if (m && (!anaColl || k.length > anaWord.length)) { anaColl = lab.get(k); anaWord = m[0]; } } }
    const noAna = [];
    const changes = []; const view = [];
    for (const r of recs) {
      const cur = String(r.comment || '').trim();
      let text1 = what;
      if (anaColl) {
        // только тот же цвет, формат и толщина; если отличается одна толщина — подсказать, но не писать
        const a = require('./classifier').analogOf(model, r, anaColl); const other = a.list.filter((x) => sheet.norm(x.collection) !== sheet.norm(r.collection));
        const hit = a.tier >= 0 && a.tier <= 1 ? other[0] : null;
        if (hit) text1 = what.replace(anaWord, `${anaWord.split(/\s+/)[0]} ${hit.article} (${names.main(hit.collection)})`);
        else noAna.push(a.tier === 2 && other[0] ? `${r.article} (похож ${other[0].article}, но толщина ${String(other[0].thickness).replace('.', ',')} мм, а не ${String(r.thickness).replace('.', ',')})` : r.article);
      }
      if (cur && cur.toLowerCase().includes(text1.toLowerCase())) continue; // уже написано
      // уже было «Аналог Kassel …» без артикула — заменяем его на вариант с артикулом, а не дописываем второй раз
      const i0 = text1 !== what ? cur.toLowerCase().indexOf(what.toLowerCase()) : -1;
      const val = i0 >= 0 ? cur.slice(0, i0) + text1 + cur.slice(i0 + what.length) : cur ? `${cur}; ${text1}` : text1;
      changes.push({ article: r.article, fields: { comment: val } });
      view.push({ article: r.article, collection: r.collection, rows: [{ key: 'comment', label: this.label(model, 'comment'), from: cur, value: val }] });
    }
    const who = coll ? `коллекции ${coll} (артикулов — ${recs.length})` : recs.map((r) => r.article).join(', ');
    if (!changes.length) return [this.msg(`У ${who} в комментарии уже есть «${what}» — менять нечего.`)];
    if (noAna.length) var anaWarn = `В коллекции ${names.main(anaColl)} нет плитки того же цвета, формата и толщины для: ${noAna.join('; ')} — там артикул аналога не пишу, только «${anaWord}». Если аналог всё же есть — напишите, например, «для DN296 запиши в комментарий аналог 812П3».`;
    const plan = { id: uid(), mode: 'update', status: 'pending', warnings: [], changes, view, target: source.title(this.store) };
    if (changes.some((c) => view.find((v) => v.article === c.article).rows[0].from)) plan.warnings.push('Где комментарий уже был — допишу через «;», старый текст не стираю.');
    if (noAna.length) plan.warnings.push(anaWarn);
    this.plans.set(plan.id, plan);
    return [this.msg(`Запишу в комментарий ${who}: «${what}».`, { plan })];
  }

  /** Файл для заполнения характеристик: только напольные действующие товары, у которых не заполнены PEI, PTV или R */
  async techExport(model, text) {
    const need = ['pei', 'ptv', 'r'].filter((k) => model.cols[k]);
    if (need.length < 3) return [this.msg('В таблице не нашёл колонок PEI, PTV и R — нечего выгружать.', { kind: 'warn' })];
    // свои бренды (импорт технолог завода не меряет); по умолчанию — где нет PEI или R (у многих старых нет только PTV);
    // «… и PTV» / «все» — ещё и те, где пустой только PTV
    const withPtv = /ptv|птв|вс[её]\b/iu.test(String(text || ''));
    const empty = (r, k) => !String(r[k] || '').trim();
    const list = model.rows.filter((r) => /підлог/i.test(r.purpose || '') && !/^виведен/iu.test(r.status || '') && K.brandOf(r.tm)
      && (empty(r, 'pei') || empty(r, 'r') || (withPtv && empty(r, 'ptv'))));
    const ptvOnly = withPtv ? 0 : model.rows.filter((r) => /підлог/i.test(r.purpose || '') && !/^виведен/iu.test(r.status || '') && K.brandOf(r.tm) && !empty(r, 'pei') && !empty(r, 'r') && empty(r, 'ptv')).length;
    if (!list.length) return [this.msg('У всех действующих напольных товаров своих брендов PEI и R заполнены — заполнять нечего.' + (ptvOnly ? ` Без PTV — ${ptvOnly}; чтобы выгрузить и их, напишите «выгрузи для заполнения характеристик и PTV».` : ''))];
    const keys = ['article', 'tm', 'collection', 'decor', 'purpose', 'type', 'format', 'thickness', 'color', 'surface', 'relief', 'design', 'pei', 'ptv', 'r'].filter((k) => model.cols[k]);
    const ExcelJS = require('exceljs'); const fs = require('fs');
    const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet('Заполнение характеристик');
    ws.addRow(keys.map((k) => model.labels[k] || k));
    const head = ws.getRow(1); head.font = { bold: true }; head.alignment = { wrapText: true, vertical: 'top' }; head.height = 45;
    for (const r of list) {
      const row = ws.addRow(keys.map((k) => { const v = String(r[k] || '').trim(); return /^\d+([.,]\d+)?$/.test(v) && !['article'].includes(k) ? Number(v.replace(',', '.')) : v; }));
      keys.forEach((k, i) => { if (need.includes(k) && !String(r[k] || '').trim()) row.getCell(i + 1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFF2A8' } }; });
    }
    keys.forEach((k, i) => { ws.getColumn(i + 1).width = need.includes(k) ? 16 : k === 'article' ? 10 : 14; });
    ws.getColumn(1).numFmt = '@'; ws.views = [{ state: 'frozen', ySplit: 1, xSplit: 1 }];
    ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: keys.length } };
    let desktop = path.join(require('os').homedir(), 'Desktop');
    try { desktop = require('electron').app.getPath('desktop'); } catch { /* запуск без Electron */ }
    const d = new Date(); const day = `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}.${d.getFullYear()}`;
    let file = path.join(desktop, `Для заполнения характеристик ${day}.xlsx`); let n = 2;
    while (fs.existsSync(file)) file = path.join(desktop, `Для заполнения характеристик ${day} (${n++}).xlsx`);
    await wb.xlsx.writeFile(file);
    const cols = [...new Set(list.map((r) => r.collection))];
    return [this.msg(`Файл для заполнения характеристик: напольных товаров без ${withPtv ? 'PEI, PTV или R' : 'PEI или R'} — ${list.length}: ${list.slice(0, 12).map((r) => `${r.article} (${r.collection})`).join(', ')}${list.length > 12 ? '…' : ''}. Пустые ячейки выделены жёлтым. Когда файл заполнят — перетащите его сюда, покажу «было → станет» и внесу в таблицу.` + (ptvOnly ? ` Без одного PTV ещё — ${ptvOnly}, их в файл не брал; нужны — напишите «выгрузи для заполнения характеристик и PTV».` : ''),
      { results: [{ ok: true, text: file, open: file, openText: 'Открыть файл' }] })];
  }

  /** Уточнение в вопросе о коллекции: цвет, размер (±2 %), толщина. Возвращает { any, ok(rec), text } */
  cardFilter(model, text, p) {
    const t = String(text || ''); let pc = p && p.color;
    if (!pc) { try { pc = (parseLocal(t, model).products[0] || {}).color; } catch { /* нет цвета */ } }
    const color = pc ? sheet.norm(pc) : '';
    const th = (/(\d+(?:[.,]\d+)?)\s*мм/iu.exec(t) || [])[1];
    const sizes = (t.replace(/(\d+(?:[.,]\d+)?)\s*мм/giu, ' ').match(/\b\d{3,4}\b/g) || []).map(Number).filter((n) => n >= 100 && n <= 3200);
    const dims = (r) => String(r.format || '').split(/[xх×*]/i).map((x) => Number(String(x).replace(',', '.'))).filter((x) => x > 0);
    const near = (a, b) => Math.abs(a - b) <= Math.max(3, b * 0.02);
    const ok = (r) => (!color || sheet.norm(r.color) === color || sheet.norm(r.colorGroup) === color)
      && sizes.every((n) => dims(r).some((d) => near(d, n)))
      && (!th || Math.abs(Number(String(r.thickness || '').replace(',', '.')) - Number(th.replace(',', '.'))) < 0.01);
    const parts = [color && ru.value('color', pc), sizes.length && sizes.join('×'), th && th + ' мм'].filter(Boolean);
    return { any: !!(color || sizes.length || th), ok, color, text: parts.join(', ') };
  }

  noArticle(model, article) {
    const head = article.toLowerCase().slice(0, 3);
    const near = model.rows.filter((r) => r.article.toLowerCase().startsWith(head)).slice(0, 8).map((r) => r.article);
    return `Артикула ${article} в характеристиках нет.` + (near.length ? ` Похожие: ${near.join(', ')}.` : '');
  }

  /** Показать картинки: фото плитки по артикулу или визуализации коллекции. Берём из папки коллекции в каталоге. */
  async show(model, products, what, text) {
    const out = [];
    for (const p of products) {
      let collection = p.collection; let rec = null;
      if (p.article) { rec = model.byArticle.get(p.article.toLowerCase()); if (!rec) { out.push(this.msg(this.noArticle(model, p.article))); continue; } collection = rec.collection; }
      if (!collection) continue;
      const known = model.collections.get(sheet.norm(collection)); const name = known ? known.name : collection;
      const dir = await this.whereFolder(name);
      if (dir === null) { out.push(this.msg('Папка каталога на сети сейчас недоступна (или не указана в Настройках) — показать картинки не могу.', { kind: 'warn' })); continue; }
      if (!dir) { out.push(this.msg(`Папки коллекции ${name} в каталоге нет — картинок показать не могу.`)); continue; }
      let files; let title; let none;
      if (what === 'renders') {
        files = await folders.renders(dir); title = `Визуализации · ${name}`; none = `В папке «Рендери» коллекции ${name} картинок нет.`;
        if (rec) { // если спросили про артикул — сначала те, где он упомянут по цвету и формату
          const words = [rec.format && rec.format.replace(/[хx]/gi, 'x')].filter(Boolean);
          const mine = files.filter((f) => words.every((w) => path.basename(f).toLowerCase().replace(/[хx×]/g, 'x').includes(w.toLowerCase())));
          if (mine.length) files = mine;
        }
      } else {
        files = (await folders.productPhotos(dir, rec ? rec.article : '', firstGrade(rec))).map((n) => path.join(dir, n));
        title = rec ? `Фото плитки · ${rec.article} · ${name}` : `Фото плиток · ${name}`;
        none = rec ? `Фото артикула ${rec.article} в папке коллекции не нашёл. Оно должно лежать в ${dir} и называться «… - ${rec.article}.jpg» или с кодом сорта «… - ${rec.article}${firstGrade(rec) || '0'}.jpg».` : `В папке коллекции ${name} фото плиток нет.`;
      }
      if (!files.length) { out.push(this.msg(none, { card: { title: name, rows: [], note: '', folder: dir, open: dir } })); continue; }
      out.push(this.msg(files.length === 1 ? 'Вот:' : `Нашёл картинок: ${files.length}.` + (files.length > 8 ? ' Показываю первые 8, остальные — в папке.' : ''),
        { gallery: { title, items: files.slice(0, 8).map((f) => ({ path: f, name: path.basename(f) })), total: files.length, folder: what === 'renders' ? path.join(dir, folders.SUBDIRS[1]) : dir } }));
    }
    return out.length ? out : this.unknown(text, 'Не понял, по какому артикулу или коллекции показать картинки.');
  }

  /** Только папки коллекции, без строки в характеристиках */
  async planFolders(model, d) {
    const p = d.products.find((x) => x.collection) || d.products[0];
    if (!p.collection) return this.ask('Как называется коллекция?', 'collection', p, { free: true, all: true });
    const known = model.collections.get(sheet.norm(p.collection));
    if (known) {
      p.collection = known.name;
      if (!p.tm) {
        const g = this.brandGuess(model, p, known);
        if (g.sure) p.tm = g.list[0];
        else return this.ask(g.text, 'tm', p, { options: g.all, yes: g.list.length === 1 ? g.list[0] : null, quiet: true, all: true });
      }
    }
    const fp = await this.folderPlan([p]);
    // папка уже есть и в ней всё на месте — создавать нечего, так и говорим
    if (fp.length && fp.every((f) => f.exists && !f.missing.length)) {
      this.draft = null; this.awaiting = null;
      const dir = path.join(fp[0].root, fp[0].parent, fp[0].collection);
      return [this.msg(`Папка коллекции ${fp[0].collection} уже существует, все три подпапки на месте — создавать нечего.`, { card: { title: fp[0].collection, rows: [], note: '', folder: dir, open: dir } })];
    }
    const some = fp.some((f) => f.exists);
    const plan = { id: uid(), mode: 'folders', status: 'pending', warnings: [], products: [], raw: [], target: source.title(this.store), folders: fp };
    this.plans.set(plan.id, plan); this.draft = null; this.awaiting = null;
    return [this.msg(some ? `Папка коллекции ${p.collection} уже существует, но в ней не хватает подпапок. Досоздам недостающие:` : `Понял. Создам только папки коллекции ${p.collection} — в характеристики ничего не добавляю:`, { plan })];
  }

  view(model, p) {
    const rows = []; const empty = [];
    for (const k of ORDER) {
      if (p[k]) rows.push({ key: k, label: this.label(model, k), value: String(p[k]), auto: (p._auto && p._auto[k]) || '' });
      else if (WANTED.includes(k) && model.cols[k]) empty.push(this.label(model, k));
    }
    if (p.color && model.colors[p.color]) rows.splice(rows.findIndex((r) => r.key === 'color') + 1, 0, { key: 'colorGroup', label: this.label(model, 'colorGroup') || 'Група кольору', value: model.colors[p.color], auto: 'по цвету' });
    return { article: p.article, rows, empty };
  }

  async folderPlan(products) {
    const root = this.store.get('catalogRoot');
    const groups = new Map();
    for (const p of products) groups.set(p.tm + '|' + p.collection, { tm: p.tm, status: p.status, collection: safeName(p.collection) });
    const ix = await folders.index(root);
    const out = [];
    for (const g of groups.values()) {
      const f = { tm: g.tm, collection: g.collection, root, subs: folders.SUBDIRS, state: 'ready', parent: null, parents: ix ? ix.tops : [], why: '' };
      if (!root) f.state = 'no_root';
      else if (!ix) f.state = 'unreachable';
      else {
        const ex = folders.find(ix, g.collection);
        if (ex) { f.parent = ex.parent; f.collection = ex.name; f.why = 'папка коллекции уже есть'; f.exists = true; f.missing = folders.missingSubs(root, ex.parent, ex.name); } else {
          const d = folders.defaultParent(ix.tops, g, new Date().getFullYear());
          if (d) { f.parent = d.parent; f.why = d.why; } else f.state = 'need_parent';
        }
      }
      out.push(f);
    }
    return out;
  }

  async advanceUpdate(model, d, L) {
    const changes = []; const view = [];
    for (const p of d.products) {
      if (!p.article) return this.ask('К какому артикулу это относится?', 'article', p, { free: true });
      const ex = model.byArticle.get(p.article.toLowerCase());
      if (!ex) { this.draft = null; return [this.msg(`Артикула ${p.article} в характеристиках нет. Чтобы добавить его, напишите: «добавь ${p.article}, коллекция …».`, { kind: 'warn' })]; }
      for (const pr of this.normalize(model, p)) {
        const first = String(pr.value).toLowerCase().slice(0, 3);
        const close = pr.list.filter((v) => v.toLowerCase().includes(first));
        return this.ask(`В характеристиках нет значения «${pr.value}» для поля «${L(pr.key)}». Выберите из существующих или пропустите.`, pr.key, p, { options: (close.length ? close : pr.list).slice(0, 14).concat(['пропустить']), skip: 'пропустить', all: d.products.every((x) => x[pr.key] === pr.value) });
      }
      const fields = {}; const rows = [];
      for (const k of ORDER) {
        if (k === 'article' || !p[k] || !model.cols[k]) continue;
        if (k === 'collection' && sheet.norm(p[k]) === sheet.norm(ex.collection)) continue;
        if (String(p[k]) === ex[k]) continue;
        fields[k] = p[k]; rows.push({ key: k, label: L(k), from: ex[k], value: String(p[k]) });
      }
      if (Object.keys(fields).length) { changes.push({ article: ex.article, fields }); view.push({ article: ex.article, collection: ex.collection, rows }); }
    }
    this.draft = null; this.awaiting = null;
    if (!changes.length) return [this.msg('Менять нечего: такие значения уже стоят.')];
    const plan = { id: uid(), mode: 'update', status: 'pending', warnings: [], changes, view, target: source.title(this.store) };
    // перенос артикулов в другую коллекцию — редкая правка, чаще недопонимание: предупредить заметно
    const moved = changes.filter((c) => c.fields.collection);
    if (moved.length) plan.warnings.push(`Внимание: у ${moved.length} артикулов поменяю коллекцию на «${moved[0].fields.collection}». Если вы этого не просили — нажмите «Отмена».`);
    this.plans.set(plan.id, plan);
    return [this.msg((d.note || '') + 'Понял. Вот что изменю:', { plan })];
  }

  cancel(planId) {
    const plan = this.plans.get(planId);
    if (plan && plan.status === 'pending') plan.status = 'cancelled';
    return [this.msg('Отменил, ничего не менялось.', { planUpdate: { id: planId, status: 'cancelled' } })];
  }

  /** Выполнить план. opts.brands: {«ТМ|Колекція»: папка бренда} — выбор человека */
  async execute(planId, opts) {
    const plan = this.plans.get(planId);
    if (!plan || !['pending', 'failed'].includes(plan.status)) return [this.msg('Этот план уже не действует. Напишите команду заново.')];
    const results = []; const backupDir = this.store.file('backups');
    if (plan.mode === 'images') return await this.runImages(plan, opts);
    if (plan.mode === 'multi') {
      // по очереди, коллекция за коллекцией; выполненное при «Повторить» не повторяется
      const results = []; let stopped = false; let journalNote = false;
      for (const part of plan.parts) {
        if (part.status === 'done') continue;
        const msgs = await this.runImages(part, opts);
        const m = msgs[msgs.length - 1] || {};
        if (part.status !== 'done' && part.status !== 'failed') part.status = 'failed';
        results.push({ ok: part.status === 'done' ? true : false, text: `${part.collection}: ${part.status === 'done' ? 'готово' : String(m.text || '').split('\n')[0]}` });
        for (const r of m.results || []) results.push(Object.assign({}, r, { text: `${part.collection} · ${r.text}` }));
        if (/GT_relink/.test(m.text || '')) journalNote = true;
        if (/Пропала сеть|Нет доступа/.test(m.text || '')) { stopped = true; break; }
      }
      plan.status = plan.parts.every((x) => x.status === 'done') ? 'done' : 'failed';
      const tail = '\n\nЗапустите gt-files.bat → 1 для проверки.' + (journalNote ? ' Были переименования — откройте каталоги в InDesign и запустите GT_relink.' : '');
      const head = plan.status === 'done' ? 'Готово.' : stopped ? 'Пропала сеть (VPN?) — остановился. Подключитесь и нажмите «Повторить» — сделанное не повторится.' : 'Сделано не всё — причины ниже. Исправьте и нажмите «Повторить»: уже сделанное не повторится.';
      return [this.msg(head + tail, { results, kind: plan.status === 'done' ? 'ok' : stopped ? 'warn' : 'bad', planUpdate: { id: plan.id, status: plan.status } })];
    }
    if (plan.mode === 'gather') return await this.runGather(plan, opts);
    if (plan.mode === 'files') {
      const fs = require('fs');
      try { fs.mkdirSync(plan.dir, { recursive: true }); } catch (e) { /* ниже будет понятная ошибка по каждому файлу */ }
      const imagesLib = require('./images');
      let done = 0; let skipped = 0; let before = 0; let after = 0; let optimized = 0; const notes = new Map();
      for (const it of plan.items) {
        if (it.done) continue;
        const dest = path.join(plan.dir, it.folder || '', it.name);
        try {
          fs.mkdirSync(path.dirname(dest), { recursive: true });
          if (fs.existsSync(dest)) { skipped++; it.done = true; continue; }
          const r = await imagesLib.save(it.src, dest);
          if (!fs.existsSync(dest) || !fs.statSync(dest).size) throw new Error('файл в папке не появился');
          it.done = true; done++; before += r.before; after += r.after; if (r.mode === 'optimized') optimized++;
          if (r.note) notes.set(r.note, (notes.get(r.note) || []).concat(it.name));
        } catch (e) {
          results.push({ ok: false, text: `${it.name}: ${e.message || e}` });
          this.journal.add('failed', 'Копирование картинки в папку коллекции', { file: it.name, dir: plan.dir, error: String(e.message || e) });
        }
      }
      const where = [...new Set(plan.items.map((i) => path.join(plan.dir, i.folder || '')))];
      if (done) { results.unshift({ ok: true, text: `Сохранено файлов — ${done}: ${where.join(', ')}`, open: where[0] }); folders.reset(); }
      if (optimized) results.push({ ok: true, text: `Оптимизировано — ${optimized}: было ${imagesLib.sizeText(before)}, стало ${imagesLib.sizeText(after)}. Качество, размер в пикселях и плотность не менялись.` });
      for (const [note, list] of notes) results.push({ ok: null, text: `${list.length > 3 ? list.slice(0, 3).join(', ') + ` и ещё ${list.length - 3}` : list.join(', ')}: ${note}.` });
      if ([...notes.keys()].some((n) => /недоступна|не смог|не прошла/.test(n))) this.journal.add('failed', 'Оптимизация картинок', { notes: [...notes.entries()] });
      if (skipped) results.push({ ok: null, text: `Пропущено — ${skipped}: файлы с такими именами там уже лежат, не заменял.` });
      const bad = results.some((r) => r.ok === false);
      plan.status = bad ? 'failed' : 'done';
      return [this.msg(bad ? 'Скопировал не всё. Исправьте причину и нажмите «Повторить» — уже скопированное не повторится.' : 'Готово. Исходные файлы остались на месте.', { results, kind: bad ? 'bad' : 'ok', planUpdate: { id: planId, status: plan.status } })];
    }
    let sheetOk = plan.sheetDone === true || plan.mode === 'folders';
    if (!sheetOk) {
      try {
        if (plan.mode === 'add') {
          const r = await source.addRows(this.store, plan.raw, backupDir);
          results.push(r.backup ? { ok: true, text: `${plan.target}: добавлено строк — ${r.rows.length} (строки ${r.rows.join(', ')}). Проверено повторным чтением.`, note: 'Копия до изменения: ' + r.backup } : { ok: true, text: `${plan.target}: добавлено артикулов — ${r.rows.length} (${r.rows.join(', ')}). Изменение записано в историю.` });
        } else {
          const r = await source.updateRows(this.store, plan.changes, backupDir);
          results.push(r.backup ? { ok: true, text: `${plan.target}: изменено артикулов — ${plan.changes.length}. Проверено повторным чтением.`, note: 'Копия до изменения: ' + r.backup } : { ok: true, text: `${plan.target}: изменено артикулов — ${plan.changes.length}. Было и стало записано в историю.` });
        }
        sheetOk = plan.sheetDone = true;
      } catch (e) {
        results.push({ ok: false, text: plan.target + ': ' + (e.message || e) });
        this.journal.add('failed', 'Запись характеристик', { error: String(e.message || e), plan: plan.raw || plan.changes });
      }
    }
    if (sheetOk && plan.mode !== 'update') {
      for (const f of plan.folders) {
        if (f.done) continue;
        const chosen = (opts && opts.parents && opts.parents[f.tm + '|' + f.collection]) || f.parent;
        if (f.state === 'no_root') { results.push({ ok: null, text: 'Папки не создавал: в Настройках не указана папка каталога на сети.' }); continue; }
        if (f.state === 'unreachable') {
          results.push({ ok: false, text: `Папки не создал: сетевая папка недоступна (${f.root}).` });
          this.journal.add('failed', 'Сетевая папка недоступна', { root: f.root }); plan.foldersFailed = true; continue;
        }
        if (!chosen) { results.push({ ok: null, text: `Папки для ${f.collection} не создавал: не выбрано, в какую папку класть.` }); continue; }
        try {
          const r = folders.ensureCollection(f.root, chosen, f.collection);
          folders.reset(); // появились новые папки — указатель перечитается
          f.done = true;
          results.push({ ok: true, text: r.created.length ? `Папки: создано ${r.created.length} — ${r.base}` + (r.existed.length ? ` (уже было: ${r.existed.length})` : '') : `Папки уже были: ${r.base}`, open: r.base });
        } catch (e) {
          results.push({ ok: false, text: 'Папки: ' + (e.message || e) }); plan.foldersFailed = true;
          this.journal.add('failed', 'Создание папок', { error: String(e.message || e), folder: f });
        }
      }
    }
    const failed = results.some((r) => r.ok === false);
    plan.status = failed ? 'failed' : 'done';
    let tail = '';
    if (sheetOk) {
      if (plan.mode !== 'folders') this.lastArticles = plan.mode === 'add' ? plan.raw.map((p) => p.article) : plan.changes.map((c) => c.article);
      if (plan.mode === 'add') {
        const empty = [...new Set(plan.products.flatMap((p) => p.empty))];
        if (empty.length) tail = `\n\nЕщё не заполнено: ${empty.join(', ')}. Когда будут данные — просто напишите их, например «PEI 4, R10», я внесу в ${this.lastArticles.join(', ')}.`;
      }
    }
    const head = failed ? 'Сделано не всё. Что не получилось — записал в журнал разработчику. Исправьте причину и нажмите «Повторить» — уже сделанное не повторится.' : 'Готово.';
    return [this.msg(head + tail, { results, kind: failed ? 'bad' : 'ok', planUpdate: { id: planId, status: plan.status } })];
  }
}

const TWINS = [
  { name: 'Denver', base: 'Kassel', market: 'Польша' },
  { name: 'Lyon', base: 'Kronewald', market: 'Польша' },
  { name: 'Domingo', base: 'Kassel', market: 'Польша', old: true },
];

const HELP = [
  'Что я умею сейчас:',
  '• Создать только папки коллекции (без артикула):\n  «создай папку коллекции Fjord Rock»',
  '• Добавить коллекцию или артикул:\n  «Добавь коллекцию Fjord Rock, матовый рельефный керамогранит 600х600, толщина 8 мм, цвет серый, артикул FJ2580»',
  '• Дополнить или изменить данные:\n  «для FJ2580 PEI 4, R10» или сразу после добавления просто «PEI 4, R10, для пола»',
  '• Показать: «что есть по 89192», «покажи картинку 89192», «покажи визуализации по Alpina Wood»',
  '• Файлы: перетащите в чат файл выпуска плитки — проверю, нет ли новых артикулов; файл упаковочных данных — сверю и обновлю упаковку. К файлу можно дописать, что сделать.',
  '• Файл характеристик: перетащите Excel в том же виде, что таблица (например, от технолога), — покажу, чем отличается, и внесу после «Выполнить». Пустые ячейки файла ничего не стирают',
  '• Даты выпуска: файлы выпуска пишут в таблицу первый выпуск (если пусто) и «Останній випуск»; «заполни последний выпуск» — дозаполнить из истории',
  '• Подборка визуализаций: «подборка визуализаций Lugano» — свои рендеры и рендеры других коллекций, где Lugano в скобках, копией в папку на рабочем столе (можно «с tif», «и живые фото», «только main»)',
  '• Картинки (можно архивом ZIP или RAR): перетащите в чат и подпишите «фейсы в Kassel», «рендеры в Kassel 600x600 main», «живые фото в Kassel» или «фото товара 81258» — назову по правилам Katalog_optimize, проверю по таблице и размеру, покажу «было → станет». Малые текстуры увеличу сам (модель SwinIR, без Photoshop). Цвет по-английски можно подсказать: «81258 цвет light grey»',
  '• История выпусков: «когда выпускался 97742», «история выпусков Kassel» — собирается из файлов выпуска, которые вы перетаскиваете в чат',
  '• Для заполнения характеристик: «выгрузи для заполнения характеристик» — файл с напольными товарами без PEI, PTV, R; заполненный файл перетащите обратно — внесу',
  '• Записать задачу:\n  «задача: отправить файл технологу #плитка»',
  'Перед любым изменением я показываю план. Без кнопки «Выполнить» ничего не меняется. Всё, что не понял или не смог, попадает в журнал разработчику.',
].join('\n\n');

module.exports = { TileChat, HELP };
