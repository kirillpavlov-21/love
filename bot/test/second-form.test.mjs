/* Второй ответ тестеров, 30 декабря 2026: кнопки бота вели на сайт, профиля в боте не было, ответ терялся при обрыве связи,
   подросткам предлагали кукольный театр и динозавров. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildCatalog } from '../catalog.mjs';
import { memoryStore } from '../store.mjs';
import { createBot } from '../core.mjs';
import { telegram } from '../tg.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const C = await buildCatalog({ dir: ROOT, site: 'https://example.org/love/', clock: Date.parse('2026-12-30T17:03:00+03:00') });
const PRIV = { id: 1, type: 'private' }, GROUP = { id: -5, type: 'supergroup' };

function chat(where = PRIV) {
  let n = 100;
  const sent = [], store = memoryStore();
  const api = async (m, p) => { sent.push({ m, p }); return { message_id: ++n, chat: { id: where.id } }; };
  const bot = createBot({ api, store, catalog: async () => C, site: 'https://example.org/love/', name: 'kuda_test_bot' });
  const from = { id: 11, first_name: 'Аня', is_bot: false };
  const card = () => sent.filter(x => /^(send|edit)Message(Text)?$/.test(x.m)).pop().p;
  return { sent, store,
    say: async text => { await bot.handle({ message: { message_id: 1, chat: where, from, text } }); return card(); },
    press: async data => { await bot.handle({ callback_query: { id: 'c', from, data, message: { message_id: 7, chat: where } } }); return card(); } };
}
const flat = card => card.reply_markup.inline_keyboard.flat();
const button = (card, rx) => flat(card).find(b => rx.test(b.text));
const site = card => [...flat(card).filter(b => /example\.org/.test(b.url || '')).map(b => b.text), ...(/example\.org/.test(card.text) ? ['ссылка в тексте'] : [])];

test('в личке ни одна кнопка и ссылка не ведут на сайт: только приложение', async () => {
  const B = chat();
  for (const t of ['/start', '/top', '/afisha', '/udivi', '/help', 'свидание недорого', 'выставка с друзьями', 'концерт хаски', 'театр с мамой', 'йцукенгш']) {
    const card = await B.say(t);
    if (!card.reply_markup) continue;
    assert.deepEqual(site(card), [], t);
    for (const b of flat(card).filter(x => x.web_app)) assert.match(b.web_app.url, /^https:\/\/example\.org\/love\/(start|create)\.html\?tg=1&bot=kuda_test_bot(?:&|$)/, t + ': ' + b.text);
  }
});

test('в группе Telegram кнопки приложения не разрешает — там обычные ссылки', async () => {
  const B = chat(GROUP);
  for (const t of ['/top@kuda_test_bot', '/afisha@kuda_test_bot', '/udivi@kuda_test_bot', '/podobrat@kuda_test_bot бар с друзьями', '/start@kuda_test_bot']) {
    const card = await B.say(t);
    assert.ok(!(card.reply_markup ? flat(card) : []).some(b => b.web_app), t);
  }
});

test('топ и афиша: у каждого пункта списка своя кнопка с номером', async () => {
  const B = chat(), nums = card => flat(card).filter(b => /^\d+$/.test(b.text)).length;
  const top = await B.say('/top'), af = await B.say('/afisha');
  assert.equal(nums(top), (top.text.match(/<b>\d+\.<\/b>/g) || []).length);
  assert.ok(nums(top) >= 3);
  assert.equal(nums(af), (af.text.match(/<b>\d+\.<\/b>/g) || []).length);
});

test('«Маршрут» — сразу в Яндекс Карты, без страницы сайта', async () => {
  const card = await chat().say('свидание недорого'), b = button(card, /Маршрут/);
  assert.match(b.url, /^https:\/\/yandex\.ru\/maps\//);
});

test('профиль: ответы запоминаются, меняют подбор и стираются', async () => {
  const B = chat();
  assert.ok(button(await B.say('/start'), /Мой профиль/));
  let card = await B.press('u');
  assert.match(card.text, /Мой профиль/);
  assert.ok(button(card, /Профиль в приложении/).web_app.url.includes('profile=1'));
  assert.ok(!button(card, /Очистить/), 'пустой профиль нечего очищать');
  assert.ok(button(await B.press('u|vibes'), /^Музеи/));
  await Promise.all([B.press('u|vibes|culture'), B.press('u|vibes|theatre'), B.press('u|avoid|sober')]);   // нажатия подряд не теряются
  await B.press('u|bud|1'); await B.press('u|who|guys'); await B.press('u|city|spb');
  const u = await B.store.get('u:11');
  assert.deepEqual([u.city, u.mode, u.taste.bud, [...u.taste.vibes].sort(), u.taste.avoid], ['spb', 'guys', 1, ['culture', 'theatre'], ['sober']]);
  assert.ok(button(await B.press('u|vibes'), /^✓ Музеи/));
  assert.match((await B.say('/profil')).text, /Петербург[\s\S]*С друзьями[\s\S]*1 500[\s\S]*Музеи и выставки, Театр[\s\S]*Без алкоголя/);
  await B.say('куда пойти вечером');
  assert.ok((await B.store.get('u:11')).taste, 'обычный запрос профиль не стирает');
  await B.press('u|vibes|взлом'); await B.press('u|__proto__|1');
  assert.deepEqual([...(await B.store.get('u:11')).taste.vibes].sort(), ['culture', 'theatre'], 'чужие значения не записываются');
  await B.press('u|x');
  const v = await B.store.get('u:11');
  assert.ok(!v.taste && !v.mode && v.city === 'spb');
});

test('профиль: сказанное в запросе важнее, и ответы не теряются, пока бот думает', async () => {
  const pick = (t, city, taste) => { const q = C.I.parse(t, { city }); return C.P.plans(q, { city, mode: 'date', anyMode: true, limit: 3, taste }).map(r => r.plan.id); };
  for (const city of ['msk', 'spb']) {
    assert.deepEqual(pick('поздно ночью', city, { vibes: [], avoid: ['late'], bud: 0 }), pick('поздно ночью', city, null), city);
    assert.deepEqual(pick('дорогое свидание', city, { vibes: [], avoid: [], bud: 1 }), pick('дорогое свидание', city, null), city);
  }
  // Telegram отвечает не сразу: последний шаг квиза и галочка профиля пересеклись
  const sent = [], store = memoryStore(), slow = { on: true };
  const api = async (m, p) => { if (m === 'editMessageText' && slow.on) { slow.on = false; await new Promise(ok => setTimeout(ok, 60)); } sent.push({ m, p }); return { message_id: 9, chat: { id: 1 } }; };
  const bot = createBot({ api, store, catalog: async () => C, site: 'https://example.org/love/', name: 'kuda_test_bot' });
  const press = data => bot.handle({ callback_query: { id: 'c', from: { id: 11, first_name: 'Аня', is_bot: false }, data, message: { message_id: 7, chat: PRIV } } });
  const a = press('z|guys|0|eve'); await new Promise(ok => setTimeout(ok, 15)); await press('u|vibes|theatre'); await a;
  const u = await store.get('u:11');
  assert.deepEqual([u.mode, u.taste && u.taste.vibes], ['guys', ['theatre']]);
  slow.on = true;
  const b = press('u|vibes|culture'); await new Promise(ok => setTimeout(ok, 15)); await press('u|vibes|walk'); await b;
  const last = sent.filter(x => x.m === 'editMessageText').pop().p;
  assert.equal(flat(last).filter(x => /^✓/.test(x.text)).length, 3, 'на экране — последнее состояние');
});

test('карточки в чат (inline) — без вкусов того, кто их собрал', async () => {
  const store = memoryStore(), sent = [];
  await store.set('u:11', { city: 'msk', mode: 'guys', taste: { vibes: ['bar', 'banya', 'karaoke'], avoid: [], bud: 1 } });
  const bot = createBot({ api: async (m, p) => { sent.push({ m, p }); return true; }, store, catalog: async () => C, site: 'https://example.org/love/', name: 'kuda_test_bot' });
  await bot.handle({ inline_query: { id: 'i', from: { id: 11, first_name: 'Аня', is_bot: false }, query: 'куда пойти вечером', chat_type: 'supergroup', offset: '' } });
  const res = JSON.stringify(sent.pop().p.results);
  assert.ok(res.length > 500);
  assert.doesNotMatch(res, /вы любите|web_app/);
});

test('профиль — только в личке', async () => {
  const card = await chat(GROUP).say('/profil@kuda_test_bot');
  assert.match(card.text, /в личном чате/);
  assert.ok(!card.reply_markup);
});

test('«Сменить город» словами — меню города, а не поиск', async () => {
  assert.ok(button(await chat().say('Сменить город'), /Петербург/));
});

test('страницы приложения: класс html.tg не перекрывается стилями с тем же именем', () => {
  // в конструкторе .tg — переключатели: внутри Telegram вся страница сжималась до 46 пикселей
  for (const f of ['create.css', 'hub.css', 'afisha.css', 'reviews.css']) assert.doesNotMatch(fs.readFileSync(path.join(ROOT, 'assets', f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, ''), /(^|[\s,}])\.tg(?![\w-])/m, f);
});

test('подростки: движение и игры, а не кукольный театр', () => {
  for (const city of ['msk', 'spb']) for (const t of ['Куда сходить с семьёй вчетвером с детьми подростками', 'с подростком 14 лет', 'сыну 13 лет', 'дочке 12 лет в субботу']) {
    const q = C.I.parse(t, { city });
    assert.ok(q.kids && q.teen, t);
    assert.ok(q.chips.some(c => c.t === 'с подростками'), t);
    const top = C.P.plans(q, { city, mode: 'guys', anyMode: true, limit: 3 });
    assert.match(top[0].why.map(w => w.t).join(), /интересно подросткам/, t);
    for (const r of top) assert.doesNotMatch((r.plan.title + ' ' + C.K.planStops(r.plan).map(p => p.kind).join(' ')).toLowerCase(), /динозавр|кукол|театр зверей|детск|мультфильм|зоопарк/, city + ' ' + t);
  }
  const teen = t => !!C.I.parse(t, { city: 'msk' }).teen, age = t => C.I.parse(t, { city: 'msk' }).age;
  for (const t of ['сыну 15', 'племяннику 13', 'дети 12 и 14', 'внуку 13', 'сыну пятнадцать лет', 'пятнадцатилетняя дочь', 'младшему сыну 14 лет', 'с тинэйджером', 'старшеклассники']) assert.ok(teen(t), t);
  for (const t of ['сыну 15 лет, дочке 6', 'дочке 6 и сыну 15 лет', 'дети 7, 12 и 15 лет', 'сыну 5, подростку 14', 'шестилетний сын и подросток', 'с детьми и подростками', 'подросток и ребёнок', 'с младшим сыном и подростком']) assert.ok(!teen(t), t);
  assert.deepEqual(['дети 7, 12 и 15 лет', 'с сыном 15 января', 'с детьми 5 января', 'с детьми 12 и 13 января', 'с детьми 4 человека', 'с сыном 2 билета', 'с дочкой в 12 часов'].map(age), [7, 0, 0, 0, 0, 0, 0]);
  // время, дата, деньги, класс и число людей — не возраст
  for (const t of ['с детьми 12:00', 'с детьми 14:30', 'с детьми 14.00', 'с ребенком 10:30', 'с детьми 15 числа', 'с детьми 15-го', 'с детьми 12 и 13 числа', 'с детьми 3 или 4 января', 'с детьми 15.01', 'с дочкой 14.02',
    'с детьми 15 тысяч на всех', 'с ребенком 3 тысячи', 'дети 5 класс', 'с детьми 15 персон', 'дети 3 девочки', 'дети 2 мальчика', 'с детьми 2 семьи', 'с детьми, вместе двенадцать лет', '12 лет вместе, с детьми', 'годовщина 15 лет, идем с детьми']) assert.deepEqual([age(t) || 0, teen(t)], [0, false], t);
  for (const t of ['с детьми до 12 лет', 'дети от 3 до 12 лет', 'дети от 5 до 14 лет', 'детям до 14 лет', 'с детьми не старше 12 лет', 'с детьми 12 лет и младше', 'сыну 15 и двум младшим', 'дочке 13 и сыну годик', 'дочке 13 и малышу', 'дети 14 и малыш']) assert.ok(!teen(t), t);
  for (const t of ['дети от 12 до 16 лет', 'с подростками до 16 лет', 'сыну 15 18:00', 'сыну 14 до 2000', 'с женой и 13-летним сыном', 'мы 12 лет вместе, дочке 13']) assert.ok(teen(t), t);
  assert.deepEqual(['дочке 5 или 6', 'сыну 5 и малышу', 'дочке 13 и малышу', 'сыну 15 18:00'].map(age), [5, 5, 6, 15]);
  for (const city of ['msk', 'spb']) for (const t of ['караоке с подростками', 'караоке с дочкой 14 лет']) { const q = C.I.parse(t, { city });
    for (const r of C.P.sift(q, C.P.plans(q, { city, mode: 'guys', anyMode: true, limit: 30 })).list) assert.doesNotMatch(C.K.planStops(r.plan).map(p => p.kind).join(' ').toLowerCase(), /кальян|танцевальный бар/, r.plan.title); }
  for (const t of ['с ребёнком 5 лет', 'с детьми', 'дети 6 и 14 лет', 'с подростком и малышом', 'сыну 9 лет']) assert.ok(!C.I.parse(t, { city: 'msk' }).teen, t);
  assert.ok(C.P.plans(C.I.parse('с ребёнком 5 лет', { city: 'msk' }), { city: 'msk', mode: 'guys', anyMode: true, limit: 5 }).some(r => /Динозавры|Кукольный/.test(r.plan.title)), 'малышам — как раньше');
});

test('обрыв связи: повторяем и отвечаем; вышло время ожидания — не повторяем', async t => {
  let hits = 0, mode = 'drop2';
  const srv = http.createServer((req, res) => {
    hits++;
    if (mode === 'hang') return;
    if (mode === 'drop' || (mode === 'drop2' && hits <= 2)) { req.socket.destroy(); return; }
    res.setHeader('content-type', 'application/json'); res.end('{"ok":true,"result":{"message_id":1}}');
  });
  await new Promise(ok => srv.listen(0, '127.0.0.1', ok));
  t.after(() => { srv.closeAllConnections(); srv.close(); });
  const api = telegram('111:секрет', { base: 'http://127.0.0.1:' + srv.address().port, pause: 5, timeout: 300 });
  assert.equal((await api('sendMessage', { chat_id: 1, text: 'привет' })).message_id, 1);
  assert.equal(hits, 3);
  hits = 0; mode = 'drop';
  await assert.rejects(api('sendPoll', {})); assert.equal(hits, 1, 'второй опрос в чате хуже, чем ни одного');
  hits = 0;
  await assert.rejects(api('sendMessage', {}), e => /^sendMessage: /.test(e.message) && !/секрет/.test(e.message));
  assert.equal(hits, 3, 'не больше двух повторов');
  hits = 0; await assert.rejects(api('getUpdates', {})); assert.equal(hits, 1, 'getUpdates повторяет poll.mjs');
  hits = 0; mode = 'hang'; await assert.rejects(api('sendMessage', {})); assert.equal(hits, 1, 'могло дойти — второй раз не шлём');
  // медленная сеть без IPv6: Node сдаётся через четверть секунды, причина — AggregateError с ETIMEDOUT
  const real = globalThis.fetch; let n = 0;
  t.after(() => { globalThis.fetch = real; });
  const fail = cause => { n = 0; globalThis.fetch = async () => { if (++n < 2) throw Object.assign(new TypeError('fetch failed'), { cause }); return new Response('{"ok":true,"result":7}'); }; };
  fail(Object.assign(new AggregateError([Object.assign(new Error('x'), { code: 'ETIMEDOUT' })]), { code: 'ETIMEDOUT' }));
  assert.equal(await api('sendPoll', {}), 7, 'не соединились — повторяем и опрос');
  fail(Object.assign(new Error('read'), { code: 'ETIMEDOUT', syscall: 'read' }));
  await assert.rejects(api('sendMessage', {}));
});
