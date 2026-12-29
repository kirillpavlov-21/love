/* Ссылки сайта (assets/shared.js): что приходит в чужой ссылке и что уходит чужому сокращателю. Без сети и без браузера.
   Лежит рядом с тестами бота: у страниц сайта своей папки тестов нет, а shared.js нужен и боту. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SRC = fs.readFileSync(path.join(ROOT, 'assets/shared.js'), 'utf8');
const plain = x => JSON.parse(JSON.stringify(x));

/* Свой мир на каждый тест: shortLink помнит результат на время сессии. sent — куда страница обращалась */
function site() {
  const sent = [], mem = new Map();
  const ctx = {
    console, setTimeout, clearTimeout, URL, AbortController, Blob, Response, TextEncoder, TextDecoder,
    CompressionStream, DecompressionStream, atob, btoa, navigator: {},
    location: { search: '', href: 'https://example.test/love/index.html' },
    sessionStorage: { getItem: k => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => { mem.set(k, String(v)); } },
    fetch: async url => { sent.push(String(url)); return { ok: true, text: async () => 'https://clck.ru/3AbCdE' }; },
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(SRC, ctx);
  return { K: ctx.DateKit, sent };
}
const many = (n, x) => Array.from({ length: n }, () => x);

test('чужая ссылка: длинные списки обрезаются, у обоих видов кода', async () => {
  const { K } = site();
  const evil = {
    her: 'Аня', places: many(1500, { title: 'x' }), opts: many(1500, { title: 'x' }), food: many(1500, { title: 'x' }), slots: many(1500, { t: '19:00' }),
    dates: { mode: 'list', list: many(1500, '2027-01-10') },
  };
  const old = 'j' + Buffer.from(JSON.stringify(evil)).toString('base64url');
  for (const code of [await K.encodeInvite(evil), old]) {
    const inv = await K.decodeInvite(code);
    for (const k of ['places', 'opts', 'food', 'slots']) assert.ok(inv[k].length <= 60, `${code[0]}: ${k} — ${inv[k].length}`);
    assert.ok(inv.dates.list.length <= 120, `${code[0]}: дней ${inv.dates.list.length}`);
    assert.equal(inv.her, 'Аня');
  }
});

test('чужая ссылка: не списки вместо списков и поля черновика до страниц не доходят', async () => {
  const { K } = site();
  const inv = await K.decodeInvite(await K.encodeInvite({ places: true, food: 'x', dates: { list: 'x' }, _opts: many(300, { title: 'x' }), _gsel: many(300, 'p') }));
  assert.deepEqual(plain(inv), { places: [], food: [], dates: { list: [] } });
});

test('чужая ссылка: длинные тексты обрезаются, имена — короче, __proto__ отбрасывается', async () => {
  const { K } = site();
  const inv = await K.decodeInvite(await K.encodeInvite({ her: 'А'.repeat(90000), greeting: '{her}'.repeat(8000), places: [{ title: 'x'.repeat(9000) }], dates: { skipWeekdays: 'x' } }));
  assert.equal(inv.her.length, 60);
  assert.equal(inv.greeting.length, 500);
  assert.equal(inv.places[0].title.length, 500);
  assert.deepEqual(plain(inv.dates), { skipWeekdays: [] });
  assert.ok(K.fill(inv.greeting, inv).length < 10000);
  const evil = '{"her":"Аня","__proto__":{"_opts":{"guys":[1]},"places":[1]}}';
  const old = await K.decodeInvite('j' + Buffer.from(evil).toString('base64url'));
  const packed = 'c' + Buffer.from('{"__proto__":{"_opts":{"guys":[1]},"places":[1]}}').toString('base64url');
  for (const o of [old, await K.decodeInvite(packed)]) { assert.equal(o._opts, undefined); assert.equal(o.places, undefined); }
});

test('чужая ссылка: подстановки в именах не раздувают текст', async () => {
  const { K } = site();
  // имя подставляет имя, которое подставляет название… — и «$'», то есть «вставь остаток строки»
  for (const evil of [
    { her: '{me}'.repeat(15), me: '{cat}'.repeat(12), catName: '{title}'.repeat(8), title: 'ab '.repeat(20), greeting: '{her}'.repeat(100) },
    { her: "$'".repeat(30), me: "$'$'", greeting: '{her}'.repeat(10) + '{me}' },
  ]) {
    const inv = await K.decodeInvite(await K.encodeInvite(evil)), n = K.fill(inv.greeting, inv).length;
    assert.ok(n <= 6000, 'получилось знаков: ' + n);
  }
  const inv = { her: 'Аня', me: 'Лев', catName: 'Мурчик', title: 'Пятница' };
  assert.equal(K.fill('{her}, это {cat} от {me}: {title}! {her}? {x}', inv), 'Аня, это Мурчик от Лев: Пятница! Аня? {x}');
  assert.equal(K.fill('{title}|', { her: 'a', me: 'b', catName: 'c' }), '|');
});

test('чужая ссылка: имя или текст списком не проходят мимо лимита', async () => {
  const { K } = site();
  const evil = { places: [{ title: 'Парк' }] };
  for (const k of ['her', 'me', 'catName', 'title', 'greeting', 'question', 'signature', 'finale']) evil[k] = many(40, 'x'.repeat(500));
  assert.deepEqual(plain(await K.decodeInvite(await K.encodeInvite(evil))), { places: [{ title: 'Парк' }] });
});

test('чужая ссылка: распаковка больше 256 КБ — ошибка, а не зависание', async () => {
  const { K } = site();
  const { deflateRawSync } = await import('node:zlib');
  const bomb = 'k' + deflateRawSync(Buffer.from('{"her":"' + 'A'.repeat(20e6) + '"}')).toString('base64url');
  assert.ok(bomb.length < 40000);
  await assert.rejects(K.decodeInvite(bomb), /too big/);
  await assert.rejects(K.decodeData(bomb), /too big/);
});

test('обычное приглашение читается как раньше, случайная часть (_) остаётся', async () => {
  const { K } = site();
  const own = {
    her: 'Аня', me: 'Лев', _: 'AbCd_-012345', places: Array.from({ length: 12 }, (_, i) => ({ title: 'Место ' + i, emoji: '🍕' })),
    food: [{ title: 'Пицца', emoji: '🍕' }], dates: { mode: 'list', list: ['2027-01-10', '2027-01-11'] },
  };
  assert.deepEqual(plain(await K.decodeInvite(await K.encodeInvite(own))), own);
});

test('дни на выбор: дальше года и прошедшие не показываем', () => {
  const { K } = site();
  const now = new Date(), soon = K.ymd(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 5));
  const out = plain(K.listDates({ mode: 'list', list: ['2020-01-01', soon, '3026-05-01', '9999-12-31'] }));
  assert.deepEqual(out, [soon]);
  assert.deepEqual(plain(K.listDates({ mode: 'list', list: 'x' })), []);
  // 9999 год давал дату 10000-01-01, которую нечем прочитать: конструктор ломался и оставался сломанным из-за черновика
  for (const start of ['9999-12-20', '3026-01-01']) assert.deepEqual(plain(K.listDates({ mode: 'next', start, days: 60 })), []);
  assert.equal(K.listDates({ mode: 'next', start: soon, days: 3 }).length, 3);
});

test('сокращатель clck.ru: приглашение — да, ответ и голоса — нет', async () => {
  const { K, sent } = site();
  const base = 'https://example.test/love/index.html#c' + 'A'.repeat(80);
  assert.equal(await K.shortLink(base), 'https://clck.ru/3AbCdE');
  assert.equal(sent.length, 1);
  for (const url of [base + '&a=cSecretAnswer', base + '&v=cSecretVotes', base + '&w=1&v=cSecretVotes', base + '&v=cVotes&r=1']) assert.equal(await K.shortLink(url), url);
  assert.deepEqual(sent.filter(u => /Secret|Votes/.test(u)), []);
  assert.equal(sent.length, 1);
});
