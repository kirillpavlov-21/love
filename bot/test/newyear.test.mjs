/* Что нашли тестеры 30 декабря 2026: часы под Новый год, «поговорить» не для свидания, повтор в «Топе недели», кнопки без ответа.
   Часы песочницы — среда, 30 декабря 2026, 15:21 по Москве; в других проверках — свои. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FILES, buildCatalog } from '../catalog.mjs';
import { memoryStore } from '../store.mjs';
import { createBot } from '../core.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const CATS = new Map();
/* каталог в заданный момент по Москве */
const at = iso => { if (!CATS.has(iso)) CATS.set(iso, buildCatalog({ dir: ROOT, site: 'https://example.org/love/', clock: Date.parse(iso + ':00+03:00') })); return CATS.get(iso); };
const C = await at('2026-12-30T15:21');
const find = (X, t, mode, city = 'msk', limit = 30) => { const q = X.I.parse(t, { city }); return X.P.sift(q, X.P.plans(q, { city, mode, anyMode: !q.mode, limit })).list; };
const why = r => r.why.map(w => w.t).join(', ');
const NOTE = /часы работы могут отличаться/g;

/* бот с поддельным Telegram; now(X) — подменить каталог, то есть «сейчас» */
function chat(X) {
  let cat = X, n = 100;
  const sent = [], api = async (m, p) => { sent.push({ m, p }); return { message_id: ++n, chat: { id: 1 } }; };
  const bot = createBot({ api, store: memoryStore(), catalog: async () => cat, site: 'https://example.org/love/', name: 'kuda_test_bot' });
  const from = { id: 11, first_name: 'Аня', is_bot: false }, priv = { id: 1, type: 'private' };
  const card = () => sent.filter(x => /^(send|edit)Message(Text)?$/.test(x.m)).pop().p;
  return {
    sent, now: Y => { cat = Y; },
    say: async text => { await bot.handle({ message: { message_id: 1, chat: priv, from, text } }); return card(); },
    press: async (data, message) => { await bot.handle({ callback_query: { id: 'c', from, data, message: Object.assign({ message_id: 7, chat: priv }, message) } }); return card(); },
  };
}
const button = (card, rx) => card.reply_markup.inline_keyboard.flat().find(b => rx.test(b.text));

test('праздники: 31 декабря – 8 января предупреждаем про часы, в остальные дни — нет', () => {
  const day = t => C.P.nyDay(C.P.day(C.I.parse(t, { city: 'msk' })));
  assert.equal(day('завтра вечером'), '31 декабря');
  assert.equal(day('8 января'), '8 января');
  for (const t of ['сегодня вечером', '9 января', '']) assert.equal(day(t), '', t);
});

test('праздники: вместо «открыто до» — «обычно до», в том же дне, что и предупреждение, — и за полчаса до полуночи', async () => {
  for (const [iso, ny] of [['2026-12-30T19:15', false], ['2026-12-30T23:40', false], ['2026-12-31T19:15', true], ['2027-01-01T00:30', true], ['2027-01-08T23:40', true], ['2027-01-09T19:15', false]]) {
    const X = await at(iso), all = ['guys', 'girls', 'date'].flatMap(mode => X.P.plans({}, { city: 'msk', mode, limit: 60 })).map(why).join('\n');
    assert.match(all, ny ? /обычно до \d/ : /открыто до \d/, iso);
    assert.doesNotMatch(all, ny ? /открыто до \d/ : /обычно до \d/, iso);
    assert.equal(!!X.P.nyDay(X.P.day({})), ny, iso);
  }
});

test('новогодняя ночь: закат и дневные прогулки не становятся первыми, 1 января место с часами не считаем круглосуточным', async () => {
  const night = await at('2027-01-01T00:30'), noon = await at('2027-01-01T13:00');
  for (const city of ['msk', 'spb']) for (const mode of ['date', 'guys', 'girls'])
    for (const r of night.P.plans({}, { city, mode, limit: 3 })) assert.ok(!['закат', 'день', 'утро'].includes(r.plan.when), `${city}/${mode}: ${r.plan.title} (${r.plan.when})`);
  const [first] = noon.P.plans({}, { city: 'msk', mode: 'girls', limit: 1 });
  assert.notEqual(first.plan.title, 'Спа над Москвой');
});

test('праздники: бот предупреждает один раз на карточке, в обычный день и про набережную молчит', async () => {
  const B = chat(C);
  assert.equal((await B.say('с друзьями завтра вечером')).text.match(NOTE).length, 1);
  assert.doesNotMatch((await B.say('с друзьями сегодня вечером')).text, NOTE);
  const X = await at('2026-12-31T19:15'), walk = X.D.scenarios.find(p => !X.P.byHours(p)), bar = X.D.scenarios.find(p => X.K.planStops(p).some(s => s.oh === '24/7' && /бар/i.test(s.kind)));
  assert.ok(walk && bar);
  assert.equal(X.P.byHours(bar), true);
});

test('праздники: карточка живёт двое суток — предупреждение считаем при показе, а не при подборе', async () => {
  const eve = await at('2026-12-31T19:15'), after = await at('2027-01-09T19:15'), last = await at('2027-01-08T19:15');
  const B = chat(C), a = await B.say('бар с друзьями');
  assert.doesNotMatch(a.text, NOTE);
  B.now(eve);
  assert.match((await B.press(button(a, /›/).callback_data)).text, /31 декабря часы/);
  assert.match((await B.press(button(a, /Другие варианты/).callback_data)).text, /31 декабря часы/);
  const D = chat(last), b = await D.say('бар с друзьями');
  assert.match(b.text, /8 января часы/);
  D.now(after);
  assert.doesNotMatch((await D.press(button(b, /Другие варианты/).callback_data)).text, NOTE);
});

test('«поговорить»: выбранная компания — первой, у её планов есть где сесть и нет громких мест', () => {
  for (const [city, mode, n] of [['msk', 'guys', 3], ['msk', 'girls', 3], ['spb', 'guys', 1], ['spb', 'girls', 3]]) {
    const list = find(C, 'поговорить', mode, city);
    assert.deepEqual([...new Set(list.slice(0, n).map(r => r.plan.mode))], [mode], city + '/' + mode);
    // метку «можно поговорить», поставленную вручную, не перепроверяем
    for (const r of list.filter(x => x.plan.mode === mode && !(x.plan.tags || []).includes('talk'))) assert.ok(!C.K.planStops(r.plan).some(p => /фудмолл|фудхолл|караоке|клуб|паб/i.test(p.kind || '')) && !/матч/i.test(r.plan.why || ''), r.plan.title);
  }
  assert.equal(find(C, 'поговорить', 'date')[0].plan.mode, 'date');
});

test('своя компания не обгоняет сам запрос: «театр» — театр, «тихий бар» — где можно поговорить', async () => {
  const eve = await at('2026-12-30T19:15'), kinds = (X, r) => X.K.planStops(r.plan).map(s => s.kind + ' ' + s.name).join(' ');
  for (const city of ['msk', 'spb']) for (const mode of ['guys', 'girls'])
    for (const r of find(eve, 'театр сегодня вечером', mode, city).slice(0, 2)) assert.match(kinds(eve, r), /театр/i, city + '/' + mode + ': ' + r.plan.title);
  assert.match(why(find(C, 'тихий бар сегодня вечером', 'guys', 'spb')[0]), /можно поговорить/);
  assert.deepEqual([...new Set(find(C, 'бар', 'guys').slice(0, 5).map(r => r.plan.mode))], ['guys']);
  assert.equal(find(C, 'свидание в баре', 'guys')[0].plan.mode, 'date');
});

test('бот: у своей компании один подходящий план — добираем до трёх из других, свой первым', async () => {
  const B = chat(C);
  await B.press('c|spb');
  await B.say('с друзьями вечером');
  const card = await B.say('поговорить');
  assert.match(button(card, /из/).text, /^1 из 3$/);
});

test('«Топ недели»: одно название — один раз, даже если площадки и дни разные', () => {
  for (const city of ['msk', 'spb']) for (const mode of ['date', 'guys', 'girls']) {
    const R = C.P.top({ city, mode }), names = [R.day, ...R.week].filter(x => x && x.kind === 'event').map(x => x.ev.title.toLowerCase().replace(/[^a-zа-яё0-9]+/gi, ' ').trim());
    assert.equal(new Set(names).size, names.length, city + '/' + mode + ': ' + names.join(' | '));
  }
});

test('кнопки отвечают: «1 из 3» листает, после смены города на кнопке — новый город', async () => {
  const B = chat(C), a = await B.say('бар с друзьями');
  assert.equal(button(a, /^1 из/).callback_data, button(a, /›/).callback_data);
  const hi = await B.say('/start'), kb = hi.reply_markup;
  assert.match(button(hi, /сменить город/).text, /Москва/);
  await B.press('c|spb', { reply_markup: kb });
  const ed = B.sent.filter(x => x.m === 'editMessageReplyMarkup').pop().p.reply_markup.inline_keyboard;
  assert.match(ed.flat().find(b => /сменить город/.test(b.text)).text, /Петербург/);
  assert.equal(ed.length, kb.inline_keyboard.length);
});

test('каталог с сайта: новый pick.js и прежний shared.js — подбор работает', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kuda-old-'));
  try {
    for (const [f] of FILES) { fs.mkdirSync(path.dirname(path.join(tmp, f)), { recursive: true }); if (fs.existsSync(path.join(ROOT, f))) fs.copyFileSync(path.join(ROOT, f), path.join(tmp, f)); }
    const sh = path.join(tmp, 'assets/shared.js'), src = fs.readFileSync(sh, 'utf8');
    assert.match(src, /ohDays, nyDay, openState/);
    fs.writeFileSync(sh, src.replace('ohDays, nyDay, openState', 'ohDays, openState'));
    const X = await buildCatalog({ dir: tmp, clock: Date.parse('2026-12-31T19:15:00+03:00') });
    assert.ok(X.P.plans({}, { city: 'msk', mode: 'guys', limit: 3 }).length);
    assert.equal(X.P.nyDay('2026-12-31'), '');
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

/* ---------- вторая проверка и запросы словами от тестеров ---------- */
const parse = (t, X = C) => X.I.parse(t, { city: 'msk' });

test('слова тестеров: «бухнуть» — бар, «искупаться» — бассейн', async () => {
  for (const t of ['Бухнуть', 'Хочу бухнуть', 'Хочу выпить алкоголь']) { assert.deepEqual([...parse(t).cats], ['bar'], t); assert.equal(parse(t).words.length, 0, t); }
  assert.deepEqual([...parse('Где можно искупаться').kinds], ['бассейн']);
  assert.deepEqual([...parse('без алкоголя').cats], []);
  assert.deepEqual([...parse('покупать подарки').kinds], []);
});

test('не поняли — говорим об этом и не подсовываем афишу; на общие просьбы — просто подборка', async () => {
  for (const t of ['12345', '5', 'зюзюкнуть']) {
    const text = (await chat(C).say(t)).text;
    assert.match(text, /Не понял «/, t); assert.doesNotMatch(text, /В афише/, t);
  }
  for (const t of ['куда пойти', 'что делать', 'хочу развеяться', 'посмотреть что-нибудь', 'помоги выбрать', 'скучно', 'куда сходить вечером', 'детей нет, нам по 30', 'на каникулах', 'бар', ''])
    assert.ok(!parse(t).unk, t);
});

test('даты под Новый год: «31-го», «в новогоднюю ночь», «на каникулах» — с предупреждением про часы', async () => {
  for (const t of ['бар 31-го', 'бар 31 числа', 'бар 31-го декабря', 'новый год с друзьями', 'бар в новогоднюю ночь', 'где встретить новый год']) assert.equal(parse(t).day, '2026-12-31', t);
  assert.equal(parse('на новогодних каникулах с друзьями').day, '2027-01-02');
  assert.equal(parse('8-го марта в театр').day, '2027-03-08');
  for (const t of ['новогодняя ёлка', 'ученик 10-го класса', 'ночной бар']) assert.equal(parse(t).day, null, t);
  assert.equal(parse('бар в новогоднюю ночь', await at('2027-01-01T00:30')).day, '2027-01-01');
  assert.match((await chat(C).say('бар в новогоднюю ночь')).text, NOTE);
});

test('бот: сохранённая компания не мешает — «театр» даёт театры, одинаковых планов нет', async () => {
  const eve = await at('2026-12-30T19:15');
  for (const city of ['msk', 'spb']) {
    const B = chat(eve); await B.press('c|' + city); await B.say('с друзьями вечером');
    const a = await B.say('театр'), kinds = card => /Большой театр|театр/i.test(card.text);
    assert.ok(kinds(a), city + ': ' + a.text.slice(0, 200));
    assert.ok(kinds(await B.press(button(a, /›/).callback_data)), city);
  }
  for (const [mode, t] of [['girls', 'теплоход'], ['guys', 'гараж']]) {
    const names = find(eve, t, mode).slice(0, 5).map(r => r.plan.title);
    assert.equal(new Set(names).size, names.length, names.join(' | '));
  }
});

test('своя компания: не обгоняет отказ, время, «новое» и «шикарный»', async () => {
  for (const r of find(C, 'погулять, но не в бар', 'guys', 'spb').slice(0, 3)) assert.ok(!C.K.planStops(r.plan).some(s => /бар|паб|пив/i.test(s.kind || '')), r.plan.title);
  for (const r of find(C, 'погулять вечером', 'girls', 'spb').slice(0, 3)) assert.ok(!['день', 'утро'].includes(r.plan.when), r.plan.title);
  assert.match(why(find(C, 'новое место с кофе', 'guys')[0]), /новое/);
  assert.ok(Math.max(...C.K.planStops(find(C, 'шикарный ресторан', 'guys', 'spb')[0].plan).map(s => +s.price || 0)) >= 3);
  const eve = await at('2026-12-30T19:15');
  for (const t of ['погулять', 'кофе']) for (const r of find(eve, t, 'girls', 'spb').slice(0, 3)) assert.ok(!['день', 'утро'].includes(r.plan.when), t + ': ' + r.plan.title);
});

test('1 января: парк с билетом, шопинг и бары квартала — не «в любое время»', async () => {
  const X = await at('2027-01-01T13:00'), Y = await at('2026-12-31T19:15'), top = (Z, city, mode) => Z.P.plans({}, { city, mode, limit: 3 }).map(r => r.plan);
  for (const p of [...top(X, 'spb', 'girls'), ...top(X, 'spb', 'date'), ...top(X, 'msk', 'girls'), ...top(Y, 'msk', 'guys')]) assert.doesNotMatch(p.title, /Ораниенбаум|Павловск|Хлебозавод/, p.title);
  const park = X.D.scenarios.find(p => /Ораниенбаум/.test(p.title));
  assert.equal(X.P.byHours(park), true);
});

test('после полуночи «сегодня вечером» и «на выходных» — не «этой ночью»; с детьми в субботу вечером — воскресенье', async () => {
  const mo = (X, t) => { const q = parse(t, X); return X.P.day(q); };
  const night = await at('2027-01-02T00:40'), sat = await at('2027-01-02T19:15');
  assert.equal(mo(sat, 'с ребёнком на выходных'), '2027-01-03');
  const eve = night.P.plans(parse('сегодня вечером', night), { city: 'msk', mode: 'date', limit: 3 }).map(r => r.plan.when);
  assert.ok(!eve.includes('ночь'), eve.join());
});

test('долгая выставка — в афише один раз', () => {
  for (const t of ['третья природа', 'лахта центр']) {
    const ev = C.P.events(C.I.parse(t, { city: 'spb' }), { city: 'spb', limit: 2 }).map(r => r.ev.title);
    assert.equal(new Set(ev).size, ev.length, t);
  }
});

test('карточка от 30-го, открытая 31-го, — «обычно до»; город меняется и в «Открыть приложение», и в тексте /gorod', async () => {
  const eve = await at('2026-12-31T19:15'), B = chat(await at('2026-12-30T19:15')), a = await B.say('бар с друзьями');
  B.now(eve);
  for (let i = 0; i < 3; i++) assert.doesNotMatch((await B.press(button(a, /›/).callback_data.replace(/\d$/, i))).text, /открыто до/);
  const D = chat(C), hi = await D.say('/start');
  await D.press('c|spb', { reply_markup: hi.reply_markup });
  const app = D.sent.filter(x => x.m === 'editMessageReplyMarkup').pop().p.reply_markup.inline_keyboard.flat().find(b => b.web_app);
  assert.match(app.web_app.url, /&city=spb$/);
  const g = await D.say('/gorod');
  await D.press('c|msk', { reply_markup: g.reply_markup });
  const ed = D.sent.filter(x => x.m === 'editMessageText').pop().p;
  assert.match(ed.text, /в Москве/); assert.match(ed.reply_markup.inline_keyboard[0][0].text, /✓ Москва/);
});

/* ---------- третья проверка ---------- */
test('отказ от алкоголя — не бар; «побухать» — бар', () => {
  for (const t of ['я не пью алкоголь', 'никакого алкоголя', 'не хочу бухать', 'не хочу побухать', 'без бухла', 'алкоголь не пью', 'не хочу пить алкоголь', 'мы не выпиваем', 'где нет алкоголя', 'не бухать']) {
    const q = parse(t); assert.deepEqual([...q.cats], [], t); assert.ok([...q.tags].includes('sober'), t);
  }
  for (const t of ['побухать', 'хочу побухать с друзьями', 'не против бухнуть', 'не знаю где бухнуть', 'выпить']) assert.deepEqual([...parse(t).cats], ['bar'], t);
});

test('«го» — это «пошли», а не число; на воде — не в бассейне', async () => {
  for (const t of ['с друзьями в 8 го в бар', 'в 7 го в кино', 'в 19:30 го в кино', 'нам по 20 го в клуб', 'план для 2-го свидания', 'друзья с 1-го курса']) assert.equal(parse(t).day, null, t);
  for (const [t, d] of [['31 го с друзьями', '2026-12-31'], ['бар 5 числа', '2027-01-05'], ['с 10-го', '2027-01-10']]) assert.equal(parse(t).day, d, t);
  for (const t of ['поплавать на теплоходе', 'поплавать по Москве-реке', 'окунуться в историю', 'поплавать на яхте']) assert.ok(![...parse(t).kinds].includes('бассейн'), t);
  assert.deepEqual([...parse('поплавать').kinds], ['бассейн']);
});

test('«нг», «новогодние праздники», «отметить новый год»; со 2 января «новый год» — не через год', async () => {
  assert.equal(parse('встретить нг').day, '2026-12-31');
  assert.equal(parse('отметить новый год').when, 'late');
  for (const t of ['куда сходить в новогодние праздники', 'на новогодних праздниках с друзьями']) { assert.equal(parse(t).day, '2027-01-02', t); assert.ok(!parse(t).bday, t); }
  assert.ok(parse('отметить день рождения').bday);
  const later = await at('2027-01-02T12:00');
  for (const t of ['новый год с друзьями', 'что работает в новый год']) assert.equal(parse(t, later).day, null, t);
  for (const t of ['встретить нг', 'отпраздновать повышение', 'проветриться', 'весело', 'что работает', 'куда бы податься', 'встретиться']) assert.ok(!parse(t).unk, t);
  assert.ok(parse('зюзюкнуть').unk);
});

test('бот: сохранённое «свидание» остаётся свиданием, «Другие варианты» не возвращают двойника', async () => {
  const B = chat(await at('2026-12-30T15:21')); await B.press('c|spb'); await B.say('свидание вечером');
  for (const t of ['бар', 'пиво', 'выпить']) {
    const url = button(await B.say(t), /Позвать/); assert.match(url.url || (url.web_app || {}).url || '', /mode=date/, t);
  }
  const X = await at('2026-12-30T19:15'), first = find(X, 'гараж', 'date'), skip = new Set(first.map(r => r.plan.id)), names = new Set(first.map(r => r.plan.title));
  for (const r of X.P.plans(parse('гараж', X), { city: 'msk', mode: 'date', anyMode: true, limit: 30, skip })) assert.ok(!names.has(r.plan.title), r.plan.title);
});

test('1 января днём — не голые прогулки по морозу', async () => {
  const X = await at('2027-01-01T13:00');
  for (const mode of ['date', 'girls']) assert.doesNotMatch(X.P.plans({}, { city: 'msk', mode, limit: 3 }).map(r => r.plan.title).join(' | '), /Велопрогулка|Дом-кольцо|Китайский сад/);
});

test('«Сменить город» текстом — то же, что /gorod', async () => {
  const B = chat(C), a = await B.say('Сменить город');
  assert.match(a.text, /Сменить\?/); assert.ok(button(a, /Петербург/));
});
