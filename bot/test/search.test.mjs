/* Поиск словами: с кем идут, сколько их, точная сумма, занятие целым словом, честные подписи. Тот же код работает на сайте и в боте */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildCatalog } from '../catalog.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const NOW = Date.parse('2026-11-21T12:00:00+03:00');   // суббота, день: зоопарк, музеи и рестораны открыты
const C = await buildCatalog({ dir: ROOT, site: 'https://example.org/love/', clock: NOW });
const parse = t => C.I.parse(t, { city: 'msk', now: NOW });
const find = (t, limit = 30) => { const q = parse(t); return { q, ...C.P.sift(q, C.P.plans(q, { city: 'msk', mode: 'date', anyMode: !q.mode, now: NOW, limit })) }; };
const stops = r => C.K.planStops(r.plan);
const top = (t, n = 5) => find(t).list.slice(0, n);
const chips = t => parse(t).chips.map(c => c.t.replace(/ /g, ' '));

test('служебные слова не ищем в названиях', () => {
  for (const t of ['свидание если дождь', 'сначала музей, потом ужин', 'что-нибудь желательно недорого, но чтобы вкусно', 'мама приезжает на выходные, хочу показать ей красивое', 'Здравствуйте, подскажите пожалуйста, куда сходить']) {
    assert.deepEqual(parse(t).words, [], t);
  }
  assert.equal(parse('погулять, если не будет дождя').indoor, false, 'дождя не будет — под крышу не прячем');
  assert.deepEqual(parse('бабушка хочет в третьяковку').words, ['третьяковку'], 'название места остаётся');
});

test('с ребёнком: не свидание, без баров, клубов, бань и страшных квестов', () => {
  for (const t of ['с ребёнком 5 лет', 'сыну 9 лет', 'с дочкой', 'племянник 6 лет на весь день', 'дети 4 и 9 лет']) {
    const q = parse(t);
    assert.equal(q.kids, true, t); assert.equal(q.mode, null, t);
    const L = top(t);
    assert.ok(L.length >= 3, t);
    for (const r of L) for (const s of stops(r)) assert.doesNotMatch(s.kind, /(^|[ -])бар|паб|компьютерный|баня|караоке|хоррор|спа$/i, `${t}: ${r.plan.title} — ${s.name}`);
  }
  assert.equal(new Set(top('с ребёнком 5 лет', 3).map(r => r.good)).size, 3, 'три разных занятия, а не три катка');
  assert.equal(parse('сыну 25 лет').kids, false);
  assert.equal(parse('годовщина 3 года').kids, false, 'это не возраст');
  assert.equal(parse('ресторан без детей').kids, false);
  assert.ok(!C.P.places(parse('с ребёнком поесть'), { city: 'msk', now: NOW, limit: 20 }).some(x => /(^|[ -])бар|паб/i.test(x.place.kind)));
});

test('с мамой: не свидание, цена на человека', () => {
  const { q, list } = find('куда сходить с мамой');
  assert.equal(q.family, true); assert.equal(q.mode, null);
  assert.ok(list.slice(0, 5).every(r => r.one), 'цена на человека, а не «на двоих»');
  for (const r of list.slice(0, 5)) for (const s of stops(r)) assert.doesNotMatch(s.kind, /компьютерный|караоке|(^|[ -])бар/i, r.plan.title + ' — ' + s.name);
  assert.equal(parse('с сестрой в спа').family, false, 'сестра — почти подруга: бары и спа можно');
});

test('сколько нас и сколько денег', () => {
  assert.equal(parse('день рождения, 10 человек, до 2 000 с человека').n, 10);
  for (const [t, n] of [['компания из 8', 8], ['вдесятером в караоке', 10], ['нас человек 15', 15], ['ужин на 6 человек', 6], ['восемь друзей', 8], ['нас будет двенадцать', 12]]) { assert.equal(parse(t).n, n, t); assert.equal(parse(t).group, true, t); }
  assert.equal(parse('на 14 февраля').n, 0, 'дата, а не компания');
  for (const [t, rub] of [['до 2 000 с человека', 2000], ['по 1500р', 1500], ['не дороже 2,5 тыс', 2500], ['до 3к на двоих', 1500], ['бюджет 20 тысяч на всех, нас 10', 2000], ['по полторы тысячи', 1500]]) assert.equal(parse(t).rub, rub, t);
  for (const t of ['до 23:00', 'до 500 метров от метро', 'в 2027 году', 'дом 1905 года']) assert.equal(parse(t).rub, 0, t);
  assert.ok(chips('до 2 000 с человека').includes('до 2 000 ₽'), 'в подписи — названная сумма');
  assert.ok(chips('ужин до 3000 на двоих').includes('до 3 000 ₽ на двоих'));
  const r = top('ужин с друзьями до 1 000 ₽', 1)[0];
  assert.ok(Math.max(...stops(r).map(s => s.price || 1)) === 1);
});

test('занятие — целым словом и по смыслу', () => {
  const isGame = r => /настол|мафия|антикафе|шахмат/i.test(r.plan.title + ' ' + stops(r).map(s => s.kind + ' ' + s.name + ' ' + s.note).join(' '));
  const L = find('настолки вдвоём');
  assert.equal(L.soft, false); assert.ok(L.list.length && L.list.every(isGame));
  for (const r of top('тир')) assert.match(stops(r).map(s => s.kind + ' ' + s.name + ' ' + s.note).join(' ') + ' ' + r.plan.title, /(^|[^а-яё])тир([^а-яё]|а|е)/i);
  assert.equal(parse('настолки с друзьями').about, 'настолки', 'в сообщении — слово человека, а не корень');
  assert.equal(parse('поесть рамен').station, null, 'рамен — суп, а не станция «Раменки»');
  assert.ok(parse('у Раменок').station);
});

test('одному: цена на человека, без планов «для двоих» первыми', () => {
  const { q, list } = find('куда сходить одному');
  assert.equal(q.solo, true); assert.equal(q.mode, null);
  for (const r of list.slice(0, 5)) { assert.equal(r.one, true); assert.doesNotMatch(r.plan.title, /вдвоём|на двоих|свидан/i); assert.ok(r.why.every(w => !/на двоих/.test(w.t))); }
  assert.equal(parse('одна в кино').solo, true);
  assert.equal(parse('ещё один вечер с подругой').solo, false);
});

test('ничего точного нет — говорим, что именно не сошлось', () => {
  const dear = find('боулинг, нас 8, до 1000 с человека');
  assert.equal(dear.soft, true); assert.match(dear.note, /бюджет/);
  assert.ok(dear.list.every(r => /боулинг/i.test(stops(r).map(s => s.kind + s.name + s.note).join(' '))), 'дороже, но всё равно боулинг');
  const odd = find('свидание и аниме');
  assert.equal(odd.soft, true); assert.match(odd.note, /По слову «аниме» готовых планов нет/);
  assert.deepEqual(find('абракадабрус').list, [], 'на бессмыслицу — не случайные планы');
});

/* ---------- то, что нашла проверка 30.12.2026 ---------- */
test('суммы словами и диапазоны', () => {
  for (const [t, rub] of [['две тысячи', 2000], ['ресторан, до трёх тысяч с человека', 3000], ['до пяти тысяч на двоих', 2500], ['3 тыщи на человека', 3000], ['1-2 тысячи на человека', 2000], ['2,5-3 тыс', 3000],
    ['полутора тысяч с человека', 1500], ['пару тысяч', 2000], ['две с половиной тысячи', 2500], ['двадцать тысяч на всех, нас 10', 2000], ['несколько тысяч', 0], ['6000 на 4 человека', 1500], ['6000 рублей на троих', 2000], ['нас 4, 6000 на всех', 1500], ['1500 на 8 марта', 0]]) assert.equal(parse(t).rub, rub, t);
  assert.equal(parse('6000 на 4 человека').premium, false);
  assert.equal(parse('1500 на двоих').mode, 'date'); assert.equal(parse('до 3000 на двоих с друзьями').mode, 'guys');
});

test('название места находится, даже если похоже на глагол или прилагательное', () => {
  const lost = [];
  for (const p of Object.values(C.D.places).filter(p => /[a-zа-яё]{3}/i.test(p.name) && !/^Станция/.test(p.name))) {   // «2046», «КК», «Ба» словами не ищутся
    const q = C.I.parse(p.name, { city: C.K.cityOf(p), now: NOW });
    if (!q.words.length && !q.chips.length) lost.push(p.name);
  }
  assert.deepEqual(lost, []);
  assert.ok(C.P.places(C.I.parse('Teplo', { city: 'msk', now: NOW }), { city: 'msk', now: NOW, limit: 3 }).concat(C.P.places(C.I.parse('Teplo', { city: 'spb', now: NOW }), { city: 'spb', now: NOW, limit: 3 })).some(x => x.place.name === 'Teplo'), 'название латиницей');
  assert.deepEqual(parse('где тепло').words, []);
  const boat = find('теплоход').list.filter(r => stops(r).some(s => /теплоход/i.test(s.kind + s.name)));
  assert.ok(boat.length && find('теплоход').list[0] && boat[0].plan.id === find('теплоход').list[0].plan.id, 'сам теплоход — раньше упоминания в описании');
  assert.equal(parse('поесть рамена').station, null); assert.equal(parse('в Раменках').station.name, 'Раменки');
  assert.doesNotMatch(C.P.places(parse('рамен'), { city: 'msk', now: NOW, limit: 3 }).map(x => x.place.name).join(), /Раменки/);
  assert.ok(stops(top('в Большом театре', 1)[0]).some(s => s.name === 'Большой театр'));
  for (const t of ['хотели погулять', 'мы устали, куда пойти', 'куда бы вы пошли']) assert.deepEqual(parse(t).words, [], t);
});

test('срок отношений — не возраст ребёнка, а возраст ребёнка рядом с «женой» — возраст', () => {
  for (const t of ['встречаемся 2 года, хочу сводить девушку в ресторан', 'мы с парнем 3 года', 'мы с женой 10 лет', 'свидание, нам по 17 лет', 'отмечаем трёхлетие отношений']) { assert.equal(parse(t).kids, false, t); assert.equal(parse(t).mode, 'date', t); }
  assert.equal(parse('живём в Москве 3 года').kids, false);
  assert.ok(parse('свидание, нам по 17 лет').tags.includes('sober'), 'несовершеннолетним — без алкоголя');
  for (const [t, age] of [['с женой и сыном 5 лет', 5], ['с мужем и детьми 3 и 7 лет', 3], ['дочке 5 лет, живём в Митино', 5]]) assert.equal(parse(t).age, age, t);
  for (const t of ['с двумя дочками на выходных', 'с сыновьями в субботу', 'с классом в планетарий']) assert.equal(parse(t).kids, true, t);
});

test('число людей не съедает дату и время', () => {
  for (const [t, n, day] of [['ресторан на 10 человек 8 марта', 10, '2027-03-08'], ['баня на 6 человек 9 января', 6, '2027-01-09'], ['нас 5 человек 20 декабря', 5, '2026-12-20'], ['нас 5, 20 декабря', 5, '2026-12-20'], ['человек 10-12', 12, null], ['с компанией в 20:00', 0, null]]) { const q = parse(t); assert.equal(q.n, n, t); assert.equal(q.day, day, t); }
  assert.equal(parse('столик на четверг').n, 0);
  assert.deepEqual(parse('ужин на 4 персоны').words, []);
});

test('«без баров» и «не квест» — убираем, а не ищем', () => {
  for (const [t, not] of [['свидание без баров', 'bar'], ['с ребёнком 5 лет без музеев', 'culture'], ['без кино', 'kino'], ['не квест', 'quest'], ['без баров и клубов', 'party']]) assert.ok(parse(t).not.includes(not), t);
  for (const r of top('свидание без баров')) for (const s of stops(r)) assert.doesNotMatch(s.kind, /(^|[ -])бар|паб/i, r.plan.title);
  assert.equal(parse('без компании').solo, true); assert.deepEqual(parse('ресторан без парковки').not, []);
  assert.deepEqual(parse('ужин без алкоголя').not, []);
});

test('Дед Мороз — не дедушка, «на улице дождь» — не прогулка', () => {
  const q = parse('сходить к Деду Морозу с девушкой');
  assert.equal(q.family, false); assert.equal(q.mode, 'date'); assert.ok(q.hints.includes('newyear')); assert.equal(q.indoor, false);
  assert.equal(parse('бар Бабушкинская').family, false); assert.equal(parse('с дедом').family, true);
  for (const t of ['один и на улице дождь', 'если на улице минус 20']) { assert.equal(parse(t).indoor, true, t); assert.equal(parse(t).outdoor, false, t); }
});

test('точные планы не теряются за разнообразием, детям — без «18+», но «1894 год» не мешает', async () => {
  const winter = Date.parse('2026-12-30T12:00:00+03:00'), W = await buildCatalog({ dir: ROOT, site: 'https://example.org/love/', clock: winter }), rink = W.I.parse('с ребёнком на каток', { city: 'msk', now: winter });
  assert.ok(W.P.sift(rink, W.P.plans(rink, { city: 'msk', mode: 'date', anyMode: true, now: winter, limit: 30 })).list.length >= 8, 'все катки, а не один');
  assert.match(top('Сказочный терем с ребёнком', 1)[0].plan.title, /терем/i);
  const L = find('квест с ребёнком 8 лет').list;
  assert.ok(L.length >= 2);
  for (const r of L) for (const s of stops(r)) assert.doesNotMatch(s.kind, /иммерсив|хоррор|ночн|(^|[ -])бар/i, r.plan.title);
  assert.match(find('рамен и боулинг').note, /^Плана, где всё это сразу, нет$/, 'рамен в каталоге есть — не пишем, что его нет');
});

test('вторая проверка: возраст и время — не число людей, «к восьми» — не тысячи', () => {
  for (const t of ['мне 20, девушке 19', 'завтра в 8 девушку веду в ресторан']) { const q = parse(t); assert.equal(q.n, 0, t); assert.equal(q.mode, 'date', t); }
  assert.equal(parse('мне 22, подруге 21').n, 0); assert.equal(parse('с 5 подругами').n, 5);
  for (const [t, n] of [['нас 5, к 8 вечера', 5], ['нас 4, к 7 вечера бар', 4], ['столик на 6 к 19:00', 0]]) { assert.equal(parse(t).rub, 0, t); if (n) assert.equal(parse(t).n, n, t); }
  for (const [t, rub] of [['700-900 рублей на человека', 900], ['свидание 500-800 рублей', 800], ['бюджет 500-700', 700], ['2000–3000 ₽', 3000], ['ужин 3000₽', 3000], ['пятьдесят тысяч на всех, нас 10', 5000], ['двадцать пять тысяч на всех, нас 10', 2500], ['корпоратив на 20 человек, бюджет сто тысяч на всех', 5000], ['новый год 2027 на двоих', 0], ['до тысячи', 1000]]) assert.equal(parse(t).rub, rub, t);
  assert.equal(parse('новый год 2027 на двоих').mode, 'date');
  assert.ok(find('устал от людей').list.length, 'не пустой ответ');
  for (const t of ['отдохнуть с детьми', 'дочке 3 годика, чтобы не устала', 'расслабиться с сыном 6 лет']) assert.ok(!top(t).some(r => stops(r).some(s => /бан[яи]|хаммам|термы|спа/i.test(s.kind))), t);
  assert.ok(parse('хочу расслабиться').tags.includes('spa')); assert.ok(!parse('устали после работы, бар').tags.includes('spa')); assert.deepEqual(parse('завтра в 8 девушку веду в ресторан').words, []);
});

test('вторая проверка: «без мужа» — не свидание, дети дома — не «с детьми»', () => {
  for (const [t, m] of [['девичник без мужа', 'girls'], ['муж уехал, куда сходить с подругой', 'girls'], ['жена уехала, хочу с друзьями в бар', 'guys'], ['муж и жена, 10 лет вместе', 'date'], ['с мужем в театр', 'date']]) assert.equal(parse(t).mode, m, t);
  for (const t of ['мама сидит с ребенком, мы с мужем вдвоем', 'отдохнуть от детей с мужем', 'дети с бабушкой, мы с мужем в бар', 'оставили сына с бабушкой, хотим на свидание', 'свидание с малышкой']) { assert.equal(parse(t).kids, false, t); assert.equal(parse(t).mode, 'date', t); }
  for (const t of ['детей нет, нам по 30', '5 л пива с друзьями', '5 лет не был в театре', 'вернулся в москву через 5 лет', 'внуково боулинг']) assert.equal(parse(t).kids, false, t);
  for (const t of ['с внуком', 'для внуков', 'сын 5л', 'дети с бабушкой в музей', 'завтра с сыном у бабушки', 'с малышкой 3 года в зоопарк', 'с женой и детьми']) assert.equal(parse(t).kids, true, t);
});

test('вторая проверка: где уже были и что надоело — не показываем, закрытое — не первым', async () => {
  for (const [t, name] of [['уже были в большом театре', 'Большой театр'], ['надоел парк горького', 'Парк Горького'], ['уже были на красной площади', 'Красная площадь']]) {
    assert.ok(!top(t).some(r => stops(r).some(s => s.name === name)), t);
    assert.ok(!C.P.places(parse(t), { city: 'msk', now: NOW, limit: 10 }).some(x => x.place.name === name), t);
  }
  assert.ok(parse('с другом, но не в бар').not.includes('bar'));
  const late = Date.parse('2026-11-21T22:30:00+03:00'), q = C.I.parse('где поесть хачапури сейчас', { city: 'msk', now: late }), L = C.P.sift(q, C.P.plans(q, { city: 'msk', mode: 'date', anyMode: true, now: late, limit: 30 })).list;
  assert.ok(!L[0].closed || L.every(r => r.closed), 'открытое — раньше закрытого');
});
