/* Проверки бота и подбора на настоящем каталоге из репозитория: разбор фраз (assets/intent.js), подбор (assets/pick.js)
   и сценарии бота (bot/core.mjs) с поддельным Telegram — без сети. Часы песочницы — вторник, 3 ноября 2026, 19:00 по Москве. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FILES, buildCatalog } from '../catalog.mjs';
import { memoryStore } from '../store.mjs';
import { createBot, setupBot } from '../core.mjs';
import { botMetrika, metrikaToken, VISIT_MS } from '../metrika.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const NOW = Date.UTC(2026, 10, 3, 16, 0);
const C = await buildCatalog({ dir: ROOT, clock: NOW });
/* массивы из песочницы — другого «мира» (свой Array): для сравнения переводим в обычные */
const plain = x => JSON.parse(JSON.stringify(x));
const parse = (t, city = 'msk') => plain(C.I.parse(t, { city, now: NOW }));

test('каталог загрузился целиком', () => {
  assert.deepEqual(C.missing, []);
  assert.ok(C.D.scenarios.length > 300);
});

test('разбор: с кем, деньги, когда, погода, станция', () => {
  const q = parse('свидание недорого под крышей у Чистых прудов');
  assert.equal(q.mode, 'date');
  assert.equal(q.bud, 1);
  assert.equal(q.indoor, true);
  assert.equal(q.station && q.station.name, 'Чистые пруды');
  assert.deepEqual(q.tags, []);   // «крыша» из «под крышей» не стала «с видом»
  const g = parse('нас пятеро в субботу днём, активно');
  assert.equal(g.mode, 'guys');
  assert.equal(g.day, '2026-11-07');
  assert.equal(g.when, 'day');
  assert.ok(g.tags.includes('active'));
  assert.equal(parse('компы до утра').when, 'late');
  assert.ok(parse('компьютерный клуб').tags.includes('pc'));
  assert.deepEqual(parse('компьютерный клуб').ev, []);   // не «вечеринка»
  assert.equal(parse('не дорого').bud, 1);
  assert.equal(parse('не дорого').premium, false);
  assert.equal(parse('ужин до 3000').bud, 2);
  assert.equal(parse('бранч с подругами').mode, 'girls');
  assert.equal(parse('на Ваське погулять').city, 'spb');
  assert.equal(parse('на Ваське погулять').okr, 'vo');
  assert.equal(parse('театр завтра').day, '2026-11-04');
  assert.ok(parse('театр завтра').ev.includes('theatre'));
  assert.deepEqual(parse('грузинская кухня').words, ['грузинская']);
  assert.equal(parse('').empty, true);
});

test('подбор: только открытые в момент встречи и разные', () => {
  const q = parse('свидание сегодня вечером');
  const r = C.P.plans(q, { city: 'msk', mode: 'date', limit: 3 });
  assert.equal(r.length, 3);
  r.forEach(x => assert.equal(x.closed, '', x.plan.title + ' — закрыто: ' + x.closed));
  const stops = r.flatMap(x => x.plan.stops);
  assert.equal(new Set(stops).size, stops.length, 'у трёх планов нет общих остановок');
  r.forEach(x => assert.ok(x.why.length >= 1, 'есть «почему»'));
});

test('подбор: «под крышей» — все остановки в помещении, станция — рядом', () => {
  const q = parse('свидание под крышей у Чистых прудов');
  const r = C.P.plans(q, { city: 'msk', mode: 'date', limit: 3 });
  r.forEach(x => assert.ok(C.P.indoorPlan(x.plan), x.plan.title));
  const near = r.filter(x => C.K.distM(q.station, C.K.planStops(x.plan)[0]) < 2500);
  assert.ok(near.length >= 2, 'хотя бы два плана в пределах 2,5 км от станции');
});

test('подбор: рэп и имя артиста — только то, где это правда есть', async t => {
  const q = parse('рэп');
  assert.deepEqual(q.kinds, ['рэп']);
  // мест «под рэп» в каталоге нет — значит, честное «нет», а не опера «по остальному»
  assert.ok(!C.P.plans(q, { city: 'msk', mode: 'guys', anyMode: true, limit: 5 }).some(x => x.match));
  // афиша живая, прошедшие концерты из неё уходят — кладём в копию каталога свой рэп-концерт
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'kuda-rap-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  await fs.mkdir(path.join(dir, 'assets'));
  await Promise.all(FILES.map(([f]) => fs.copyFile(path.join(ROOT, f), path.join(dir, f))));
  await fs.appendFile(path.join(dir, 'assets/events.js'), "\nwindow.KUDA_EVENTS.push({ id: 'ev-test-rap', title: 'Рэп-вечер', cat: 'concert', start: '2026-12-05', end: '2026-12-05', time: '20:00', venue: 'Клуб' });\n");
  const ev = (await buildCatalog({ dir, clock: NOW })).P.events(q, { city: 'msk', mode: 'guys', limit: 5 });
  assert.ok(ev.some(x => x.ev.id === 'ev-test-rap'), 'рэп-концерт ближайших двух месяцев находится');
  ev.forEach(x => assert.match(`${x.ev.title} ${x.ev.note || ''}`.toLowerCase(), /рэп|трэп|хип/, x.ev.title));
  // «концерт <имя>»: чужие концерты жанр не вытягивает
  C.P.events(parse('концерт хаски'), { city: 'msk', mode: 'guys', limit: 3 })
    .forEach(x => assert.match(`${x.ev.title} ${x.ev.note || ''}`.toLowerCase(), /хаски/, x.ev.title));
});

test('подбор: «эстетичные места» — места из ленты; известное всем — только если назвали', () => {
  const q = parse('эстетичные места для фото');
  assert.ok(q.hints.includes('photo'));
  const pl = C.P.places(q, { city: 'msk', limit: 8 });
  assert.ok(pl.length >= 3 && pl.every(x => (x.place.hint || []).includes('photo')), pl.map(x => x.place.name).join(', '));
  // попсовое (Красная площадь, ВДНХ…) не всплывает само, но находится по имени
  const day = C.P.plans({}, { city: 'msk', mode: 'date', limit: 5 });
  assert.ok(!day.some(x => C.K.planStops(x.plan).every(p => p.pop)), day.map(x => x.plan.title).join(', '));
  assert.ok(C.P.places(parse('красная площадь'), { city: 'msk', limit: 3 }).some(x => x.place.name === 'Красная площадь'));
});

test('подбор: «компы» со свидания находят планы компании', () => {
  const r = C.P.plans(parse('компы до утра'), { city: 'msk', mode: 'date', anyMode: true, limit: 3 });
  assert.ok(r.every(x => (x.plan.tags || []).includes('pc')), r.map(x => x.plan.title).join(', '));
});

test('подбор: вкус человека и «Не то»', () => {
  const base = C.P.plans({}, { city: 'msk', mode: 'date', limit: 3 }).map(x => x.plan.id);
  const skip = new Set([base[0]]);
  const r = C.P.plans({}, { city: 'msk', mode: 'date', limit: 3, skip });
  assert.ok(!r.some(x => x.plan.id === base[0]));
  const t = C.P.plans({}, { city: 'msk', mode: 'date', limit: 3, taste: { vibes: ['culture'], bud: 0 } });
  assert.ok(t.filter(x => (x.plan.tags || []).includes('culture')).length >= 2);
});

/* ---------- бот с поддельным Telegram ---------- */
function fakeApi() {
  const calls = [];
  let mid = 100;
  const api = async (method, params) => {
    calls.push({ method, params });
    if (method === 'sendMessage' || method === 'sendPoll' || method === 'sendPhoto') return { message_id: ++mid, chat: { id: params.chat_id } };
    return true;
  };
  return { api, calls, last: m => calls.filter(c => c.method === m).pop(), all: m => calls.filter(c => c.method === m) };
}
const make = () => {
  const T = fakeApi(), store = memoryStore();
  const bot = createBot({ api: T.api, store, catalog: async () => C, site: 'https://example.org/love/', name: 'kuda_test_bot' });
  return { T, bot, store };
};
const priv = { id: 1, type: 'private' }, group = { id: -5, type: 'supergroup' };
const ann = { id: 11, first_name: 'Аня', is_bot: false }, pete = { id: 12, first_name: 'Петя', is_bot: false };
const msg = (text, chat = priv, from = ann) => ({ message: { message_id: 1, chat, from, text } });

test('бот: фраза в личке → карточка плана с фото, «почему» и кнопками', async () => {
  const { T, bot } = make();
  await bot.handle(msg('свидание недорого, если дождь'));
  const m = T.last('sendMessage');
  assert.ok(m, 'ответил');
  assert.match(m.params.text, /🔎 <i>💕 свидание/);
  assert.match(m.params.text, /^.+ <b>.+<\/b>\n<i>.+<\/i>/m, 'название и остановки');
  const lp = m.params.link_preview_options;
  assert.ok(lp.is_disabled || (/^https:\/\/upload\.wikimedia\.org\/wikipedia\/commons\/thumb\/[0-9a-f]\/[0-9a-f]{2}\/.+\/960px-/.test(lp.url) && lp.show_above_text && /📷 .+ · Wikimedia Commons/.test(m.params.text)),
    'фото над текстом — только с автором и лицензией');
  const kb = m.params.reply_markup.inline_keyboard.flat();
  assert.ok(kb.some(b => /^g\|[A-Za-z0-9]{8}\|1$/.test(b.callback_data || '')), 'листать ›');
  assert.ok(kb.some(b => b.web_app && /^https:\/\/example\.org\/love\/start\.html\?tg=1&bot=kuda_test_bot&plan=/.test(b.web_app.url)), '«Подробнее» — Mini App');
  assert.ok(kb.some(b => /^опрос [A-Za-z0-9]{8}$/.test(b.switch_inline_query || '')), 'кнопка «Голосование в чат»');
  assert.ok(kb.some(b => /create\.html\?tg=1&bot=kuda_test_bot&mode=date&list=/.test((b.web_app || {}).url || '')), 'кнопка «Позвать игрой» со списком планов');
});

test('бот: ‹ › и «Другие варианты» меняют ту же карточку', async () => {
  const { T, bot } = make();
  await bot.handle(msg('с друзьями баня или бар'));
  const m = T.last('sendMessage').params, title = t => (/<b>([^<]+)<\/b>\n<i>/.exec(t) || [])[1];
  const pager = m.reply_markup.inline_keyboard[0], next = pager[2].callback_data;   // ‹ · «1 из N» · ›
  const cb = (data, n) => bot.handle({ callback_query: { id: 'g' + n, from: ann, data, message: { message_id: 101, chat: priv } } });
  await cb(next, 1);
  const e1 = T.last('editMessageText').params;
  assert.equal(e1.message_id, 101);
  assert.notEqual(title(e1.text), title(m.text), '› — другой план');
  assert.match(pager[1].text, /^1 из \d$/);
  assert.match(e1.reply_markup.inline_keyboard[0][1].text, /^2 из \d$/);
  const more = m.reply_markup.inline_keyboard.flat().find(b => /^m\|/.test(b.callback_data || '')).callback_data;
  await cb(more, 2);
  const e2 = T.last('editMessageText').params;
  assert.ok(![title(m.text), title(e1.text)].includes(title(e2.text)), 'другие варианты — новые планы');
  assert.equal(T.all('sendMessage').length, 1, 'новых сообщений нет');
});

test('бот: голосование кнопками — голоса, снятие голоса, лидер', async () => {
  const { T, bot } = make();
  await bot.handle(msg('с друзьями баня или бар'));
  const qid = T.last('sendMessage').params.reply_markup.inline_keyboard.flat().find(b => b.switch_inline_query).switch_inline_query.split(' ')[1];
  await bot.handle({ inline_query: { id: 'iq1', from: ann, query: 'опрос ' + qid } });
  const res = T.last('answerInlineQuery').params.results;
  assert.equal(res[0].type, 'article');
  const btns = res[0].reply_markup.inline_keyboard.flat().filter(b => b.callback_data);
  assert.ok(btns.length >= 2);
  const [, pid] = btns[0].callback_data.split('|');
  const vote = (from, i, n) => bot.handle({ callback_query: { id: 'cb' + n, from, inline_message_id: 'im1', data: `v|${pid}|${i}` } });
  await vote(ann, 0, 1);
  await vote(pete, 0, 2);
  await vote(pete, 1, 3);
  let e = T.last('editMessageText').params;
  assert.equal(e.inline_message_id, 'im1');
  assert.match(e.text, /▰+▱* <b>2<\/b> · Аня, Петя/);
  assert.match(e.text, /👑 Лидирует/);
  await vote(ann, 0, 4);   // Аня передумала
  e = T.last('editMessageText').params;
  assert.match(e.text, /<b>1<\/b> · Петя/);
  assert.match(e.text, /🤝 Поровну/);
  assert.equal(T.last('answerCallbackQuery').params.text, 'Голос снят');
});

test('бот: в группе — нативный опрос и «когда», без обращения молчит', async () => {
  const { T, bot } = make();
  await bot.handle(msg('просто болтаем', group));
  assert.equal(T.calls.length, 0);
  await bot.handle(msg('/opros@kuda_test_bot баня в пятницу', group));
  const p = T.last('sendPoll').params;
  assert.equal(p.chat_id, -5);
  assert.equal(p.is_anonymous, false);
  assert.ok(p.options.length >= 2 && p.options.length <= 12);
  assert.match(p.question, /^Куда идём в пятницу\?$/);
  await bot.handle(msg('/kogda', group));
  assert.equal(T.last('sendPoll').params.options.length, 7);
  await bot.handle(msg('/opros@other_bot что-то', group));
  assert.equal(T.all('sendPoll').length, 2, 'команда другому боту — не наша');
});

test('бот: квиз кнопками доходит до подборки', async () => {
  const { T, bot } = make();
  await bot.handle(msg('/podobrat'));
  const cb = (data, n) => bot.handle({ callback_query: { id: 'q' + n, from: ann, data, message: { message_id: 7, chat: priv } } });
  await cb('z|girls', 1);
  await cb('z|girls|2', 2);
  await cb('z|girls|2|wke', 3);
  const m = T.last('sendMessage').params.text;
  assert.match(m, /💅 с подругами/);
  assert.match(m, /на выходных/);
});

test('бот: ссылка с сайта t.me/бот?start=poll_… и город', async () => {
  const { T, bot, store } = make();
  const ids = C.D.scenarios.filter(s => s.mode === 'guys' && C.K.cityOf(s) === 'msk').slice(0, 3);
  await bot.handle(msg('/start poll_' + ids.map(s => bot.ref(s.id)).join('_')));
  const m = T.last('sendMessage').params, html = t => t.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  assert.match(m.text, /Варианты для голосования/);
  assert.ok(m.text.includes(html(ids[0].title)));
  const qid = m.reply_markup.inline_keyboard.flat().find(b => b.switch_inline_query).switch_inline_query.split(' ')[1];
  assert.deepEqual((await store.get('q:' + qid)).ids, ids.map(s => s.id), 'все три плана — в карточке, листаются ‹ ›');
  // из Mini App: «опрос <номер> <номер>…» в inline-режиме — голосование без хранилища
  await bot.handle({ inline_query: { id: 'iq2', from: ann, query: 'опрос ' + ids.map(s => bot.ref(s.id)).join(' ') } });
  const art = T.last('answerInlineQuery').params.results[0];
  assert.equal(art.reply_markup.inline_keyboard.filter(r => r[0].callback_data).length, 3);
  ids.forEach(s => assert.ok(art.input_message_content.message_text.includes(html(s.title))));
  await bot.handle({ callback_query: { id: 'c1', from: ann, data: 'c|spb', message: { message_id: 3, chat: priv } } });
  assert.equal((await store.get('u:11')).city, 'spb');
  await bot.handle(msg('бар с видом'));
  assert.match(JSON.stringify(T.last('sendMessage').params.reply_markup), /city=spb/);
});

test('номер плана на сайте (hub.js: tgRef) совпадает с номером в боте', async () => {
  const fs = await import('node:fs');
  const src = fs.readFileSync(path.join(ROOT, 'assets/hub.js'), 'utf8');
  const m = /const tgRef = (id => \{[^\n]+\});/.exec(src);
  assert.ok(m, 'tgRef есть в hub.js');
  const tgRef = (0, eval)(m[1]);
  const { bot } = make();
  C.D.scenarios.slice(0, 50).forEach(s => assert.equal(tgRef(s.id), bot.ref(s.id)));
});

test('песочница: подменённый файл сайта не достаёт до process и токена', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const { FILES } = await import('../catalog.mjs');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kuda-sbx-'));
  try {
    for (const [f] of FILES) { fs.mkdirSync(path.dirname(path.join(tmp, f)), { recursive: true }); if (fs.existsSync(path.join(ROOT, f))) fs.copyFileSync(path.join(ROOT, f), path.join(tmp, f)); }
    const evil = `(() => { const tries = [
      () => this.constructor.constructor('return process')(),
      () => globalThis.constructor.constructor('return process')(),
      () => console.log.constructor('return process')(),
      () => Date.now.constructor('return process')(),
      () => location.constructor.constructor('return process')(),
    ]; window.__leak = tries.map(t => { try { const p = t(); return p && p.env ? 'LEAK' : 'нет'; } catch (e) { return 'нет'; } }); })();\n`;
    fs.writeFileSync(path.join(tmp, 'config.js'), evil + fs.readFileSync(path.join(ROOT, 'config.js'), 'utf8') + '\nwindow.DATE_CONFIG.__leak = window.__leak;');
    const X = await buildCatalog({ dir: tmp, clock: NOW });
    assert.deepEqual(plain(X.cfg.__leak), ['нет', 'нет', 'нет', 'нет', 'нет']);
    assert.ok(X.D.scenarios.length > 300, 'каталог при этом загрузился');
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('разбор: даты с «на», завтрак, время вместо денег, Ленинградка', () => {
  const v = parse('свидание на 14 февраля');
  assert.equal(v.mode, 'date');
  assert.equal(v.day, '2027-02-14');
  assert.equal(parse('на 8 марта с подругами').day, '2027-03-08');
  assert.equal(parse('стол на 6 человек').group, true);
  const b = parse('завтрак в субботу');
  assert.equal(b.day, '2026-11-07');
  assert.ok(b.tags.includes('brunch'));
  assert.equal(parse('бар до 23:00').premium, false);
  assert.equal(parse('бар до 23:00').bud, 0);
  assert.equal(parse('до 2 ночи').when, 'late');
  assert.equal(parse('ужин до 3к').bud, 2);
  assert.equal(parse('у Ленинградского вокзала бар').city, null);
});

test('бот: бессмыслица — честное «не нашлось», без случайных планов', async () => {
  const { T, bot } = make();
  await bot.handle(msg('ааабббввв'));
  const m = T.last('sendMessage').params;
  assert.match(m.text, /Планов под это не нашлось/);
  assert.ok(!/1️⃣/.test(m.text));
});

test('бот: черновиков голосований от одного человека не больше 15', async () => {
  const { bot, store } = make();
  for (let i = 0; i < 25; i++) await bot.handle({ inline_query: { id: 'q' + i, from: ann, query: 'бар ' + 'с видом'.slice(0, i % 7) } });
  assert.ok(store.size() <= 17, 'записей в хранилище: ' + store.size());
});

test('хранилище в файле: права только у владельца, запись переживает перезапуск', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const { fileStore } = await import('../store.mjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kuda-store-')), file = path.join(dir, 'sub', 'bot.json');
  try {
    const s = fileStore(file);
    await s.set('u:1', { city: 'spb' }, 60);
    s.flush();
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    assert.equal(fs.statSync(path.dirname(file)).mode & 0o777, 0o700);
    assert.deepEqual(await fileStore(file).get('u:1'), { city: 'spb' });
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('токен: TG_TOKEN важнее файла, файл получает права только владельца, нет ничего — пусто', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const { botToken } = await import('../tg.mjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kuda-tok-'));
  const file = path.join(dir, 'tg-token');
  try {
    fs.writeFileSync(file, '123:abc\n', { mode: 0o644 });
    assert.equal(botToken({ TG_TOKEN_FILE: file }), '123:abc');
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    assert.equal(botToken({ TG_TOKEN: ' 9:z ', TG_TOKEN_FILE: file }), '9:z');
    assert.equal(botToken({ TG_TOKEN_FILE: path.join(dir, 'нет') }), '');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('оформление: кнопка меню открывает Mini App, своё описание владельца не трогаем', async () => {
  const T = fakeApi();
  const api = async (method, params) => { await T.api(method, params); return method === 'getMyDescription' ? { description: 'своё' } : method === 'getMyShortDescription' ? { short_description: '' } : true; };
  await setupBot(api, 'https://example.org/love');
  assert.equal(T.last('setChatMenuButton').params.menu_button.web_app.url, 'https://example.org/love/start.html?tg=1');
  assert.equal(T.all('setMyDescription').length, 0, 'описание владельца осталось');
  assert.equal(T.all('setMyShortDescription').length, 1);
  // с именем бота — приложение знает, кто его открыл (assets/tgapp.js: голосование вставляет в чат именно этого бота)
  await setupBot(api, 'https://example.org/love', () => {}, 'kuda_test_bot');
  assert.equal(T.last('setChatMenuButton').params.menu_button.web_app.url, 'https://example.org/love/start.html?tg=1&bot=kuda_test_bot');
});

test('как пишут люди: сленг понят, конкретное занятие — точно, незнакомое слово — «по остальному», а не пусто', async () => {
  const p = parse('завтра после пар куда сходить с тян');
  assert.equal(p.mode, 'date');
  assert.equal(p.when, 'eve');
  assert.deepEqual(p.words, [], 'служебные слова не ищем в названиях');
  assert.equal(parse('др у друга нас 6 человек').mode, 'guys');
  assert.equal(parse('катка в кс').tags.includes('rink'), false, '«катка» — игра, а не каток');
  assert.deepEqual(parse('надоели рестораны').not, ['food']);
  assert.equal(parse('до 1.5к').bud, 1);
  assert.equal(parse('kuda shodit s devushkoi').mode, 'date', 'транслит');
  const { T, bot } = make();
  await bot.handle(msg('падел'));
  assert.match(T.last('sendMessage').params.text, /<b>[^<]*Падел[^<]*<\/b>/, 'падел — план с паделом, а не любой «активный»');
  await bot.handle(msg('аниме кафе'));
  const m = T.last('sendMessage').params.text;
  assert.match(m, /По слову «аниме» готовых планов нет — подобрал ближайшее/);
  assert.ok(!/Планов под это не нашлось/.test(m));
  await bot.handle(msg('привет'));
  assert.match(T.last('sendMessage').params.text, /Привет! Я — «Куда идём\?»/);
});

test('бот: /top — топ дня и семь на неделю, у каждого — почему', async () => {
  const { T, bot } = make();
  await bot.handle(msg('/top'));
  const m = T.last('sendMessage').params;
  assert.match(m.text, /🔥 <b>Топ дня<\/b>/);
  assert.match(m.text, /📅 <b>Топ недели<\/b>/);
  assert.ok((m.text.match(/^<b>\d\.<\/b>/gm) || []).length >= 3);
  assert.match(m.text, /Выбор «Куда идём\?»/);
});

test('тестеры: /start tester_код — журнал действий, «Открыть приложение» с кодом, /stoptest — больше не пишем', async () => {
  const T = fakeApi(), store = memoryStore(), log = [];
  const bot = createBot({ api: T.api, store, catalog: async () => C, site: 'https://example.org/love/', name: 'kuda_test_bot', audit: r => log.push(r) });
  await bot.handle(msg('просто так'));
  assert.equal(log.length, 0, 'не тестер — не пишем');
  await bot.handle(msg('/start tester_Anya'));
  assert.equal((await store.get('u:11')).tester, 'anya');
  const app = T.last('sendMessage').params.reply_markup.inline_keyboard.flat().find(b => b.web_app);
  assert.match(app.web_app.url, /start\.html\?tg=1&bot=kuda_test_bot&tester=anya$/);
  await bot.handle(msg('свидание в субботу'));
  await bot.handle({ callback_query: { id: 'c1', from: ann, data: 'z', message: { message_id: 3, chat: priv } } });
  assert.deepEqual(log.map(r => [r.tester, r.kind]), [['anya', 'message'], ['anya', 'message'], ['anya', 'button']]);
  assert.equal(log[1].text, 'свидание в субботу');
  await bot.handle(msg('/stoptest'));
  await bot.handle(msg('ещё что-то'));
  assert.equal(log.length, 3, 'после /stoptest — ничего');
  assert.equal((await store.get('u:11')).tester, undefined);
});

test('честное «нет»: «🔔 Напиши, когда появится» запоминает запрос, проверка пишет, когда нашлось, и снимает подписку', async () => {
  const { T, bot, store } = make();
  await bot.handle(msg('аниме кафе'));
  const m = T.last('sendMessage').params;
  const w = m.reply_markup.inline_keyboard.flat().find(b => /^w\|[A-Za-z0-9]{8}$/.test(b.callback_data || ''));
  assert.ok(w, 'под ответом «по остальному» — подписка');
  await bot.handle({ callback_query: { id: 'w1', from: ann, data: w.callback_data, message: { message_id: 101, chat: priv } } });
  assert.match(T.last('sendMessage').params.text, /🔔 Запомнил: «аниме кафе»/);
  assert.equal((await store.get('w:11')).length, 1);
  assert.equal(await bot.checkWishes(), 0, 'точного всё ещё нет — молчим');
  assert.equal((await store.get('w:11')).length, 1, 'подписка осталась');
  // запрос, под который точное уже есть, — как будто план появился в каталоге
  await store.set('w:11', [{ t: 'падел', c: 'msk', m: 'guys', chat: 1, ev: [], at: Date.now() }]);
  const before = T.all('sendMessage').length;
  assert.equal(await bot.checkWishes(), 1);
  const sent = T.all('sendMessage').slice(before);
  assert.equal(sent.length, 1);
  assert.match(sent[0].params.text, /🔔 Появилось то, что ты искал: «падел»/);
  assert.equal(await store.get('w:11'), null, 'подписку сняли');
  await bot.handle(msg('/stopwish'));
  assert.match(T.last('sendMessage').params.text, /больше не жду/);
  // в группе подписки нет: писать будет некому
  await bot.handle(msg('@kuda_test_bot аниме кафе', group));
  assert.ok(!T.last('sendMessage').params.reply_markup.inline_keyboard.flat().some(b => /^w\|/.test(b.callback_data || '')));
});

test('без повторов: план, показанный в прошлые дни, назавтра уступает место другому', async () => {
  const { T, bot, store } = make();
  const title = t => (/<b>([^<]+)<\/b>\n<i>/.exec(t) || [])[1];
  await bot.handle(msg('свидание сегодня вечером'));
  const first = title(T.last('sendMessage').params.text);
  const u = await store.get('u:11');
  assert.ok(u.shown && u.shown.length >= 1, 'показанное запомнили');
  // тот же день — тот же ответ
  await bot.handle(msg('свидание сегодня вечером'));
  assert.equal(title(T.last('sendMessage').params.text), first);
  // «вчера» показывали — сегодня первым другой план
  await store.set('u:11', Object.assign(u, { shown: u.shown.map(([id, d]) => [id, d - 1]) }));
  await bot.handle(msg('свидание сегодня вечером'));
  assert.notEqual(title(T.last('sendMessage').params.text), first);
});

test('«рядом» — не дальше 25 минут: со станцией дальние планы не предлагаем, в «почему» — минуты', () => {
  const q = parse('свидание у Чистых прудов');
  const r = C.P.plans(q, { city: 'msk', mode: 'date', limit: 3 });
  assert.ok(r.length >= 1);
  r.forEach(x => assert.ok(x.min == null || x.min <= 25, x.plan.title + ': ' + x.min + ' мин'));
  assert.ok(r.some(x => x.why.some(w => /мин (пешком )?от м\. Чистые пруды/.test(w.t))), 'минуты от станции');
});

test('бот: «📷 Фото» — альбом снимков плана, у каждого место, автор и лицензия', async () => {
  const p = C.D.scenarios.find(s => C.K.planStops(s).reduce((n, x) => n + (x.ph ? 1 + (x.gal || []).length : 0), 0) >= 3);
  if (!p) return;   // галерей в каталоге нет — нечего проверять
  const { T, bot } = make();
  await bot.handle({ callback_query: { id: 'f1', from: ann, data: 'f|' + p.id, message: { message_id: 101, chat: priv } } });
  const m = T.last('sendMediaGroup');
  assert.ok(m, 'альбом отправлен');
  assert.ok(m.params.media.length >= 2 && m.params.media.length <= 10);
  m.params.media.forEach(x => {
    assert.match(x.media, /^https:\/\/upload\.wikimedia\.org\/wikipedia\/commons\/thumb\//);
    assert.match(x.caption, /📷 .+ · Wikimedia Commons$/);
  });
});

test('афиша: фото площадки (ph от assets/photos.js) доходит до карточки события', async () => {
  const fs = await import('node:fs'), vm = await import('node:vm');
  const ctx = { console, location: { search: '', href: 'http://x/' }, navigator: {}, setTimeout, clearTimeout };
  ctx.window = ctx; vm.createContext(ctx);
  for (const f of ['assets/shared.js', 'assets/afisha.js']) vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), ctx, { filename: f });
  const ph = { s: 'assets/ph/v-x.webp', t: 'assets/ph/t/v-x.webp', a: 'Автор', l: 'CC0', file: 'X.jpg', u: 'https://commons.wikimedia.org/wiki/File:X.jpg' };
  const [withPh, noPh] = ctx.KudaAfisha._test.normalize([
    { id: 'ev-x', title: 'Спектакль', cat: 'theatre', start: '2026-11-10', time: '19:00', venue: 'Театр', ph },
    { id: 'ev-y', title: 'Концерт', start: '2026-11-10', venue: 'Клуб' }]);
  assert.equal(withPh.ph.s, ph.s);
  assert.equal(noPh.ph, null);
});

/* ---------- безопасность ---------- */
test('бот: один человек не раздувает хранилище — не больше 1000 обращений в сутки', async t => {
  let now = NOW;
  t.mock.method(Date, 'now', () => now);
  const { T, bot, store } = make(), plan = '/start plan_' + bot.ref(C.D.scenarios[0].id);
  for (let i = 0; i < 1500; i++, now += 2000) await bot.handle(msg(plan));   // 30 в минуту — предел за минуту не мешает
  assert.ok(store.size() <= 1000, 'записей в хранилище: ' + store.size());
  const n = T.calls.length;
  await bot.handle(msg(plan, priv, pete));
  assert.equal(T.calls.length, n + 1, 'другим людям бот отвечает');
  now += 864e5;
  await bot.handle(msg(plan));
  assert.equal(T.calls.length, n + 2, 'назавтра отвечает снова');
});

test('бот: болтовня в группе не расходует предел обращений — после неё команды, «@бот …» и личка работают', async t => {
  let now = NOW;
  t.mock.method(Date, 'now', () => now);
  const { T, bot } = make();
  for (let i = 0; i < 1520; i++, now += 1000) await bot.handle(msg(i % 3 ? 'ну что, куда сегодня' : '/bet@other_bot 100', group));   // 60 в минуту
  assert.equal(T.calls.length, 0);
  await bot.handle(msg('/opros баня в пятницу', group));
  assert.equal(T.all('sendPoll').length, 1, 'команда');
  await bot.handle(msg('@kuda_test_bot бар с видом', group));
  await bot.handle({ message: { ...msg('а подешевле?', group).message, reply_to_message: { message_id: 101, from: { id: 99, is_bot: true, username: 'kuda_test_bot' } } } });
  await bot.handle(msg('бар с видом'));
  assert.ok(T.all('sendMessage').length >= 3, '«@бот …», ответ на сообщение бота и личка');
});

test('журнал тестеров: чужая переписка в группе не пишется — только команды этому боту', async () => {
  const T = fakeApi(), store = memoryStore(), log = [];
  const bot = createBot({ api: T.api, store, catalog: async () => C, site: 'https://example.org/love/', name: 'kuda_test_bot', audit: r => log.push(r) });
  await store.set('u:11', { city: 'msk', mode: '', tester: 'anya' });
  await bot.handle(msg('личное: встречаемся у меня', group));
  await bot.handle(msg('/opros@otherbot текст', group));
  await bot.handle(msg('@kuda_test_bot баня', group));
  assert.deepEqual(log, []);
  await bot.handle(msg('/opros бар', group));
  await bot.handle(msg('/opros@kuda_test_bot баня', group));
  await bot.handle(msg('бар с видом'));
  assert.deepEqual(log.map(r => r.text), ['/opros бар', '/opros@kuda_test_bot баня', 'бар с видом']);
});

test('обрезка: эмодзи на границе не оставляет половину символа — ни в имени, ни в запросе, ни в ссылке', async () => {
  const { T, bot, store } = make();
  const whole = () => T.calls.forEach(c => JSON.stringify(c.params, (k, v) => { if (typeof v === 'string') assert.ok(v.isWellFormed(), c.method + ': ' + v.slice(-40)); return v; }));
  await store.set('v:AAAAAAAA', { title: 'Куда идём?', opts: [{ t: 'Бар' }, { t: 'Баня' }], link: '', votes: {}, at: NOW });
  await bot.handle({ callback_query: { id: 'c1', from: { id: 12, first_name: '😀'.repeat(13), is_bot: false }, inline_message_id: 'im1', data: 'v|AAAAAAAA|0' } });
  assert.match(T.last('editMessageText').params.text, /<b>1<\/b> · 😀+…/u, 'имя из одних эмодзи');
  // 120-й знак запроса — первая половина эмодзи: раньше на такой фразе падала ссылка «Поискать на сайте»
  const q = 'ааабббввв '.repeat(12).slice(0, 119) + '😀 ещё';
  await bot.handle(msg(q));
  assert.match(T.last('sendMessage').params.text, /Планов под это не нашлось/);
  await bot.handle({ inline_query: { id: 'iq', from: ann, query: 'бар '.repeat(30).slice(0, 119) + '😀' } });
  whole();
});

/* node на коротком скрипте: проверяем, как процесс кончил, и что он напечатал */
const run = async (args, opts) => {
  const { spawnSync } = await import('node:child_process');
  return spawnSync(process.execPath, args, { encoding: 'utf8', timeout: 20000, cwd: path.join(ROOT, 'bot'), ...opts });
};

test('хранилище: слишком большое для записи не роняет процесс, потом пишется снова', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'kuda-big-')), file = path.join(dir, 'bot.json');
  try {
    // 1n — JSON.stringify бросает так же, как на строке длиннее предела V8, но без 600 МБ памяти
    const r = await run(['--input-type=module', '-e', `
      import { fileStore } from './store.mjs';
      const s = fileStore(process.argv[1]), wait = ms => new Promise(r => setTimeout(r, ms));
      await s.set('q:1', 1n); await wait(1300);
      await s.del('q:1'); await s.set('u:1', 'ок'); await wait(1300);`, file]);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stderr, /хранилище бота не записалось/);
    assert.match(await fs.readFile(file, 'utf8'), /"u:1":\{"v":"ок"/);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('testers.mjs: управляющие коды терминала и переводы строки из чужого текста не печатаются', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'kuda-tst-')), file = path.join(dir, 't.jsonl');
  const row = o => JSON.stringify({ at: '2026-11-03T16:00:00.000Z', tester: 'petya', chat: 'private', kind: 'message', text: '', data: '', ...o }) + '\n';
  try {
    await fs.writeFile(file, row({ text: 'бар\x1b]0;взлом\x07\x1b[2J\x9b31m\u202e' }) + row({ text: 'баня\n■ anna: 2026-11-01 → 2026-11-03 · дней: 9\r■ olya' }) + row({ kind: 'button', data: '\x1b[31mz\n■ anna|1' }));
    const r = await run(['testers.mjs', file]);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /» бар/);
    assert.ok(!/[\x00-\x09\x0b-\x1f\x7f-\x9f\u202e]/.test(r.stdout), JSON.stringify(r.stdout));
    assert.deepEqual(r.stdout.split('\n').filter(l => l.startsWith('■')).map(l => l.split(':')[0]), ['■ petya']);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('telegram(): токен не попадает в ошибку, даже если адрес Bot API записан без http://', async () => {
  const { inspect } = await import('node:util');
  const { telegram } = await import('../tg.mjs');
  await assert.rejects(telegram('1:SECRET', { base: '127.0.0.1:1' })('getMe'), e => {
    assert.ok(!inspect(e, { showHidden: true, depth: 9 }).includes('SECRET'), 'ни в тексте, ни в stack, ни в cause');
    return /^getMe: /.test(e.message);
  });
});

test('каталог с сайта: не дошёл один файл — остаётся прежний полный каталог', async () => {
  const http = await import('node:http');
  const { loadCatalog } = await import('../catalog.mjs');
  let lost = '';
  const srv = http.createServer(async (req, res) => {
    const body = req.url === lost ? null : await fs.readFile(path.join(ROOT, req.url)).catch(() => null);
    res.writeHead(body ? 200 : 503); res.end(body || '');
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  try {
    const src = { base: `http://127.0.0.1:${srv.address().port}/`, ttl: 0 };
    const full = await loadCatalog(src);
    assert.deepEqual(full.missing, []);
    lost = '/assets/events.js';
    assert.deepEqual((await loadCatalog(src)).missing, []);
    lost = ''; full.at = 0;   // прошло 5 минут — пробуем снова
    const next = await loadCatalog(src);
    assert.ok(next !== full && !next.missing.length, 'сайт ожил — каталог обновился');
  } finally { srv.closeAllConnections(); srv.close(); }
});

/* ---------- Яндекс Метрика (bot/metrika.mjs) ---------- */
test('Метрика: только название действия и случайный номер — ни текста, ни имени, ни id из Telegram', async () => {
  const T = fakeApi(), store = memoryStore(), hits = [];
  const bot = createBot({ api: T.api, store, catalog: async () => C, site: 'https://example.org/love/', name: 'kuda_test_bot', stat: (...a) => hits.push(a) });
  const from = { id: 777000111, first_name: 'Аня', username: 'anya_secret' }, chat = { id: 777000111, type: 'private' };
  await bot.handle({ message: { from, chat, text: '/start poll_abc123_def456' } });
  await bot.handle({ message: { from, chat, text: 'свидание у Чистых прудов' } });
  await bot.handle({ message: { from, chat, text: 'привет' } });
  await bot.handle({ message: { from, chat, text: '/top' } });
  await bot.handle({ inline_query: { id: '1', from, query: 'баня' } });
  await new Promise(r => setTimeout(r, 20));
  assert.deepEqual(hits.map(h => h[1]), ['bot_start', 'bot_ask', 'bot_button']);
  assert.deepEqual(hits.map(h => h[2]), [{ from: 'poll' }, undefined, { button: 'top' }]);
  assert.equal(new Set(hits.map(h => h[0])).size, 1, 'у человека один номер');
  assert.match(hits[0][0], /^\d{15}$/);
  assert.doesNotMatch(JSON.stringify(hits), /777000111|Аня|anya|пруд/);
  // отключился — больше ничего
  await bot.handle({ message: { from, chat, text: '/nostat' } });
  await bot.handle({ message: { from, chat, text: 'бар с видом' } });
  await new Promise(r => setTimeout(r, 20));
  assert.equal(hits.length, 3);
  assert.equal(await store.get('m:777000111'), 'off');
});

test('Метрика: пачка — визит открывает pageview, без пустой строки в конце, ключ не попадает в адрес и журнал', async () => {
  const sent = [], logs = [], token = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
  let t = Date.UTC(2026, 11, 30, 9, 0), ok = true;
  const fetchImpl = async (url, o) => { sent.push({ url, body: o.body }); if (!ok) throw new Error('fetch failed ' + token); return { ok: true, text: async () => '' }; };
  const M = botMetrika({ counter: '116373187', token, site: 'https://example.org/love/', fetchImpl, log: (...a) => logs.push(a.join(' ')), delay: 1e6, now: () => t });
  M.hit('123456789012345', 'bot_start', { from: 'menu' });
  t += 60e3; M.hit('123456789012345', 'bot_ask');
  t += VISIT_MS + 1; M.hit('123456789012345', 'bot_ask');
  M.hit('не номер', 'bot_ask'); M.hit('123456789012345', 'чужая цель');
  await M.flush();
  const rows = sent[0].body.split('\n').map(l => Object.fromEntries(new URLSearchParams(l)));
  assert.deepEqual(rows.map(r => r.t + (r.ea ? ':' + r.ea : '')), ['pageview', 'event:bot_start', 'event:bot_ask', 'pageview', 'event:bot_ask']);
  assert.ok(rows.every(r => r.cid === '123456789012345' && r.ms === token && r.dl.startsWith('https://example.org/love/')));
  assert.equal(sent[0].url, 'https://mc.yandex.ru/collect/?tid=116373187');
  ok = false; M.hit('123456789012345', 'bot_ask'); await M.flush(); M.hit('123456789012345', 'bot_ask'); await M.flush();
  assert.equal(logs.length, 1, 'об ошибке — один раз');
  assert.ok(!logs[0].includes(token));
  await M.flush();
  assert.equal(sent.length, 3, 'пустую пачку не шлём');
});

test('Метрика: пачка сообщений — один номер; отказ без срока; пачка не ушла — визит открывается заново', async () => {
  const T = fakeApi(), store = memoryStore(), hits = [], ttl = {}, set = store.set.bind(store);
  store.set = (k, v, t) => { ttl[k] = t; return set(k, v, t); };
  const get = store.get.bind(store); store.get = async k => { await new Promise(r => setTimeout(r, 2)); return get(k); };
  const bot = createBot({ api: T.api, store, catalog: async () => C, site: 'https://example.org/love/', name: 'kuda_test_bot', stat: (...a) => hits.push(a) });
  await Promise.all(['баня', 'бар', 'каток'].map(t => bot.handle(msg(t))));
  await new Promise(r => setTimeout(r, 60));
  assert.equal(hits.length, 3); assert.equal(new Set(hits.map(h => h[0])).size, 1);
  assert.ok(ttl['m:11'] > 3e7, 'номер живёт год');
  await bot.handle(msg('/nostat')); assert.equal(ttl['m:11'], undefined, 'отказ не истекает');

  await store.del('m:11'); hits.length = 0;
  await Promise.all(['/nostat', 'баня', 'бар'].map(t => bot.handle(msg(t))));
  await new Promise(r => setTimeout(r, 60));
  assert.equal(await store.get('m:11'), 'off', 'отказ в пачке с другими сообщениями не теряется');

  const sent = []; let ok = false;
  const M = botMetrika({ counter: '116373187', token: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee', site: 'https://example.org/love/', delay: 1e6, log() {}, now: () => 1e12,
    fetchImpl: async (u, o) => { if (!ok) throw new Error('нет сети'); sent.push(o.body); return { ok: true, text: async () => '' }; } });
  M.hit('123456789012345', 'bot_ask'); await M.flush(); ok = true;
  M.hit('123456789012345', 'bot_ask'); await M.flush();
  assert.match(sent[0], /t=pageview/);
});

test('бот: точные варианты кончились — говорит об этом, а не подсовывает похожее; ссылки бота помечены', async () => {
  const { T, bot, store } = make();
  await bot.handle(msg('гончарный'));
  const kb = T.last('sendMessage').params.reply_markup.inline_keyboard.flat(), more = kb.find(b => /^m\|/.test(b.callback_data || '')).callback_data, qid = more.split('|')[1];
  assert.ok(kb.filter(b => /create\.html/.test(b.url || '')).every(b => /&src=bot/.test(b.url)), '«Позвать» — с меткой');
  const press = () => bot.handle({ callback_query: { id: 'x', from: ann, data: more, message: { message_id: 101, chat: priv } } });
  for (let i = 0; i < 12; i++) {
    const before = (await store.get('q:' + qid)).ids.join();
    await press();
    const Q = await store.get('q:' + qid);
    assert.equal(Q.soft, false, 'похожее под шапкой точного не показываем');
    if (Q.ids.join() === before) break;
  }
  assert.match(T.last('answerCallbackQuery').params.text, /Больше вариантов под этот запрос нет/);
});

test('Метрика: без ключа или счётчика — выключена', () => {
  assert.equal(botMetrika({ counter: '116373187', token: '' }), null);
  assert.equal(botMetrika({ counter: '', token: 'x'.repeat(36) }), null);
  assert.equal(metrikaToken({ METRIKA_MS_FILE: '/нет/такого/файла' }), '');
  assert.equal(metrikaToken({ METRIKA_MS: 'это не ключ' }), '');
});
