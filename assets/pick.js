/* Подбор: одна оценка для поиска обычными словами, «Сейчас для тебя», квиза, «Удиви меня» и бота.
   KudaPick.plans(q, ctx)  → [{ plan, score, why: [{ e, t }] }] — лучшие планы под запрос q (KudaIntent.parse или {}) и момент;
   KudaPick.events(q, ctx) → [{ ev, day, score, why }];   KudaPick.places(q, ctx) → [{ place, score, why }] (только когда есть что искать);
   KudaPick.moment(q, now) → { when, ts, day, label } — на какое время подбираем, если человек не сказал: сейчас вечер — значит вечер.
   ctx: { city, mode — если в запросе нет, anyMode — планы всех режимов (свой — выше), skip — Set id, которые не показывать («Не то»),
          now, wetOn(день) — непогода в этот день по прогнозу (или wet — непогода сегодня), point — где человек ({ lat, lon }), nearAlways — считать расстояние от point без «рядом» в запросе,
          taste — явный вкус (KudaTrack.taste),
          learned(kind, id) — поправка модели «Для тебя» (−∞…+∞), rating(id места) — оценка гостей, seen — Set id (показанное — ниже),
          limit, diverse — без общих остановок, plans — свой список планов (иначе все планы города и режима) }
   Учитываем: с кем, время дня и день, часы работы (DateKit.openState) на момент встречи, погоду, бюджет, станцию, район,
   настроение (теги и подсказки), слова запроса по названиям и типам, сезон, фото, оценки, вкус. С детьми и с роднёй — без баров, ночных
   и взрослых мест; одному, компанией и с роднёй — цена на человека и без планов «для двоих» (r.one). why — причины для подписи «почему так». */
(function () {
  'use strict';

  const K = () => window.DateKit;
  const I = () => window.KudaIntent;
  const NB = ' ';
  const pad = n => String(n).padStart(2, '0');
  const sig = z => 1 / (1 + Math.exp(-z));
  const norm = t => (I() ? I().norm(t) : ' ' + String(t || '').toLowerCase().replace(/ё/g, 'е') + ' ');
  const stem = w => (I() ? I().stem(w) : w);

  /* ---------- момент: когда встречаемся ---------- */
  const MSK = 3 * 3600e3;
  const hourOf = ts => new Date(ts + MSK).getUTCHours() + new Date(ts + MSK).getUTCMinutes() / 60;
  const ymdOf = ts => { const d = new Date(ts + MSK); return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate()); };
  const atMsk = (ymd, h) => { const [y, m, d] = ymd.split('-').map(Number); return Date.UTC(y, m - 1, d) + h * 3600e3 - MSK; };
  const wdOf = ymd => { const [y, m, d] = ymd.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)).getUTCDay(); };
  /* Время по умолчанию: до 16 — день, до 21:30 — вечер, позже и до 5 утра — поздно */
  const whenAt = h => (h >= 5 && h < 16 ? 'day' : h >= 16 && h < 21.5 ? 'eve' : 'late');
  /* Во сколько проверяем «открыто ли»: днём — 14:00, вечером — 19:30, поздно — 23:00; сегодня и уже позже — через полчаса */
  const AT = { day: 14, eve: 19.5, late: 23 };
  /* Закат по месяцам, часы по Москве (середина месяца, без точности до минут): «на закате» в ноябре — это около 16:30 */
  const SUNSET = { msk: [16.3, 17.3, 18.2, 19.9, 20.7, 21.3, 21.1, 20.1, 18.9, 17.7, 16.4, 16.0], spb: [16.1, 17.4, 18.5, 20.4, 21.6, 22.4, 22.2, 20.9, 19.4, 17.9, 16.3, 15.6] };
  const sunsetAt = (c, ts) => (SUNSET[c] || SUNSET.msk)[new Date(ts + MSK).getUTCMonth()];
  function moment(q, now) {
    q = q || {};
    now = now == null ? Date.now() : +now;
    const today = ymdOf(now);
    let day = q.day && /^\d{4}-\d{2}-\d{2}$/.test(q.day) ? q.day : today;
    const wd = wdOf(today), deep = hourOf(now) < 5;
    if (q.day === 'weekend') {
      day = wd === 6 || wd === 0 ? today : I() ? I().plusDays(now, (6 - wd + 7) % 7) : today;
    }
    // с детьми и без времени — днём; если уже вечер — завтра днём: зоопарк и музеи закрываются рано
    const kidDay = q.kids && !q.when && (!q.day || q.day === today || (q.day === 'weekend' && wd === 6));
    if (kidDay && q.day !== today && hourOf(now) >= 16 && I()) day = I().plusDays(now, 1);
    let when = q.when === 'now' ? whenAt(hourOf(now)) : q.when || (day === today && !(q.day === 'weekend' && deep) ? whenAt(hourOf(now)) : q.day === 'weekend' || q.kids ? 'day' : 'eve');
    let ts = atMsk(day, AT[when]);
    if (day === today && (q.when === 'now' || ts < now + 30 * 60e3)) ts = now + 30 * 60e3;
    // глубокая ночь: «сегодня» уже наступило, а вечер прошёл — подбираем на «сейчас»; «сегодня вечером» и «на выходных» — на них
    if (day === today && deep && (!q.when || q.when === 'now' || q.when === 'late') && q.day !== 'weekend') { when = 'late'; ts = now + 30 * 60e3; }
    return { when, ts, day, now: q.when === 'now' || (day === today && Math.abs(ts - now) <= 3600e3) };
  }

  /* ---------- «под крышей»: все остановки в помещении ---------- */
  const INDOOR_CATS = ['food', 'coffee', 'bar', 'culture', 'fun', 'spa', 'books', 'pc'];
  const OUT_KIND = /парк|сад|усадьб|набережн|бульвар|заповедник|заказник|смотров|каток|теплоход|канатн|открытым небом|монастыр|обител|некропол|стадион|квартал|автоквест|пейнтбол|конноспорт|петанк|архитектур|дизайн-завод|крыш|кораблик|катер|водн(ая|ые) прогулк|развод|форт|залив|пляж|остров|фонтан/i;
  function indoorPlace(p) {
    const c = K().catOf(p);
    if (!INDOOR_CATS.includes(c)) return false;
    if (c !== 'culture' && c !== 'fun') return true;   // ресторан «в парке» — всё равно под крышей
    const k = String(p.kind || '');
    return !OUT_KIND.test(k) || /аквапарк|крыт/i.test(k);
  }
  const INDOOR = new Map();
  const indoorPlan = plan => {
    if (!INDOOR.has(plan.id)) { const st = K().planStops(plan); INDOOR.set(plan.id, st.length > 0 && st.every(indoorPlace)); }
    return INDOOR.get(plan.id);
  };

  /* ---------- словарь тегов: что показать в «почему» ---------- */
  const TAG_WHY = {
    talk: ['💬', 'можно поговорить'], active: ['⚡', 'активно'], culture: ['🏛️', 'культура'], view: ['🏙️', 'с видом'], pc: ['🎮', 'компы'],
    banya: ['🧖', 'баня'], spa: ['🧴', 'спа'], karaoke: ['🎤', 'караоке'], quest: ['🔐', 'квест'], rink: ['⛸️', 'каток'], brunch: ['🥞', 'бранч'],
    sober: ['🚫', 'без алкоголя'], dog: ['🐕', 'можно с собакой'], late: ['🌙', 'допоздна'], anniversary: ['🎉', 'для праздника'],
    first: ['💘', 'для первого свидания'], newyear: ['🎄', 'новогоднее'], budget: ['💸', 'недорого'],
  };
  /* Вкус «это или то» в подписи: «ты любишь культуру» */
  const LIKE = { talk: 'вы любите поговорить', active: 'вы любите подвигаться', culture: 'вы любите музеи и выставки', bar: 'вы любите бары',
    walk: 'вы любите гулять', rain: 'вы выбираете «под крышей»', view: 'вы любите красивые виды', food: 'вы любите вкусно поесть',
    coffee: 'вы любите кофейни', spa: 'вы любите спа', banya: 'вы любите баню', pc: 'вы любите компы', theatre: 'вы любите театр',
    concert: 'вы любите живую музыку', standup: 'вы любите стендап', kino: 'вы любите кино', karaoke: 'вы любите караоке', quest: 'вы любите квесты',
    books: 'вы любите книжные', party: 'вы любите повеселиться', romantic: 'вы любите, чтобы было красиво', fresh: 'вы любите новые места' };
  const CAT_WHY = { food: ['🍽️', 'с ужином'], coffee: ['☕', 'с кофе'], bar: ['🍷', 'с баром'], walk: ['🚶', 'с прогулкой'], books: ['📚', 'книжный'] };
  /* Жанр афиши → тип места в плане */
  const GENRE_KIND = {
    standup: [/стендап|комеди|юмор/i, '🎙️', 'стендап'], theatre: [/театр|спектакл|опер|балет/i, '🎭', 'театр'],
    concert: [/концерт|джаз|филармони|музык|клуб живой/i, '🎤', 'живая музыка'], exhibition: [/музе|галере|выстав|арт-|центр современного/i, '🖼️', 'выставка'],
    lecture: [/лекто|библиотек|просветит/i, '🧠', 'лекторий'], party: [/^(?!.*(компьютер|кибер|стендап|бильярд|шахмат|книжн)).*(клуб|бар|танц)/i, '🪩', 'вечеринка'], kids: [/детск|зоопарк|океанариум/i, '🧸', 'для детей'],
  };
  /* Время дня плана под «когда» — как в квизе главной */
  const WHEN_W = {
    day: { 'день': 3, 'утро': 2.5, 'закат': 1, 'вечер': -1.5, 'ночь': -3 },
    eve: { 'вечер': 3, 'закат': 3, 'ночь': 1, 'день': -1.5, 'утро': -2.5 },
    late: { 'ночь': 3, 'вечер': 0.5, 'закат': -0.5, 'день': -3, 'утро': -3 },
  };

  const hasTag = (p, t) => (p.tags || []).includes(t);
  // теги-занятия: если назвали, план без них не «подходит» (в отличие от общих «активно», «поговорить», «культура»)
  const SPEC_TAGS = new Set(['rink', 'banya', 'karaoke', 'quest', 'pc', 'spa', 'brunch', 'dog']);
  /* «Поговорить»: метка стоит только у нескольких свиданий, а друзьям и подругам подходят и обычные тихие планы —
     есть где сесть (кофейня, ресторан), остальное — прогулка, книжный или музей, без громких и зрелищных мест */
  const LOUD_RX = / (?:фуд[а-я]*|рынок|столов|бар|гастробар|паб|клуб|караоке|кальян|лаунж|театр|кино|кинотеатр|концерт|цирк|филармони|стендап|квест|иммерсивн|шоу|танц|игр)/;
  // «матча» — чай, если не «после матча»; «станция» — не «танцы»
  const LOUD_WHY = /матч(?![аеиу])|(?:до|после|под) матча|футбол|хоккей|стадион|забегал|жив(?:ая|ой|ую) музык|спектакл|шоу|(?:^|[^а-я])танц|вечеринк|диджей|\d{3} мест/i;
  const calm = (p, st) => { const c = x => K().catOf(x);
    return st.some(x => c(x) === 'coffee' || c(x) === 'food') && st.every(x => ['coffee', 'food', 'walk', 'books', 'culture'].includes(c(x)) && !LOUD_RX.test(kindOf(x)))
      && !LOUD_RX.test(norm(p.title)) && !LOUD_WHY.test([p.why].concat(st.map(x => x.note)).join(' ')) && !['active', 'late', 'party'].some(t => hasTag(p, t)); };
  const planPrice = st => (st.length ? Math.max(...st.map(p => p.price || 1)) : 1);
  /* Занятие, названное в запросе («тир», «настолки»): начало слова в типе, названии или описании места и в названии плана.
     Без границы слова «тир» находился в «квар-тир-е», а «насто» — в «настоящем» */
  const KIND_RX = {
    'настол': / (?:настольн|настолк|антикафе|игротек|мафия|мафию)/, 'тир': / тир(?:а|е|у|ом|ы)?(?= )/, 'кино': / (?:кинотеатр|кинозал|кино(?= )|киноклуб)/,
    'vr': / (?:vr|вр|виртуальн)/, 'рэп': / (?:рэп|трэп|хип хоп)/, 'мастер': / (?:мастерск|мастер класс|гончар|керамик|лепк|студия керамик|творческая студия)/, 'теннис': / (?:теннис|падел)/,
  };
  const kindHit = (txt, w) => (KIND_RX[w] || (KIND_RX[w] = new RegExp(' ' + w))).test(txt);
  const kindOf = p => norm((p.kind || '') + ' ' + p.name), noteOf = p => norm(p.note || '');
  /* С кем нельзя: с ребёнком и с роднёй — без баров, компьютерных клубов, караоке, вечеринок и страшных квестов (если их не назвали сами);
     с ребёнком — ещё без бань и спа. KID_GOOD — где детям интересно */
  const ADULT_RX = / (?:бар|паб|гастропаб|пив|рюмочн|винн|винотек|кальян|лаунж|караоке|хоррор|иммерсивн|ночн|вечеринк|танцевальн|стендап|некропол|клуб(?= ) (?:живой)?)| (?:квест (?:с актер|перформанс)|экшн квест|мафия клуб)/;
  const ADULT_ALWAYS = / (?:бар|паб|пив|рюмочн|винн|кальян|хоррор|иммерсивн|ночн)/;
  const KID_GOOD = / (зоопарк|океанариум|планетари|цирк|театр (?:зверей|кукол)|детск|аквапарк|батут|анимаци|динозавр|палеонтолог|парк развлечений|канатная дорога|музей аркада|космонавт|экспериментан)/;
  const KID_FUN = / (каток|ледовая|веревочн|боулинг|скалодром)/;
  /* Подросткам — движение, техника и игры; куклы, динозавры и уголок зверей — для младших (тест 30.12: «с детьми подростками» отвечали кукольным театром) */
  const TEEN_GOOD = / (батут|картинг|электрокартинг|скалодром|веревочн|боулинг|каток|ледовая|роллердром|лазертаг|эскейп|квест|vr|виртуальн|аквапарк|музей аркада|планетари|космонавт|парк развлечений|канатная дорога)/;
  const TEEN_LITTLE = / (?:детск|театр (?:зверей|кукол)|кукольн|мультфильм|динозавр|палеонтолог|сказк|зоопарк)/;
  const KID_SCARY = / (?:психбольниц|морг|маньяк|ужас|страшн|хоррор|бункер|поместье|мистик|мистическ|баб[а-я]* ночь)/;
  const PLUS18 = /18\s*\+/;   // по исходному тексту: norm съедает плюс, и «1894 год» становился «18+»
  const KID_OK = / (?:музей|парк|сад|кинотеатр|фудхолл|пекарн|кондитерск|пышечн|пиццери|усадьб|ботаническ|оранжере|театр|набережн|смотров|корабл)/;
  const TWO_RX = / (?:вдвоем|на двоих|для двоих|свидани|романт|влюблен|наедине|для пар|любим[а-я]* человек)/;
  const GROUP_RX = / (?:боулинг|караоке|бан[яи]|квест|лазертаг|картинг|бильярд|мафия|фудхолл|пивоварн|пейнтбол|батут|верев|грузинск|узбекск)/;
  /* Насколько план подходит тем, с кем идут: [поправка к оценке, годится ли вообще, интересно ли детям] */
  function forWho(q, p, st) {
    const k = K(), asks = t => (q.tags || []).includes(t) || (q.cats || []).includes(t), named = x => (q.kinds || []).some(w => kindHit(kindOf(x), w)) || (!q.kids && (q.words || []).some(w => hit(norm(x.name), w)));
    const title = norm(p.title), little = q.kids && q.age && q.age < 8;
    let s = 0, ok = true, good = '';
    const two = TWO_RX.test(norm(p.title + ' ' + (p.why || ''))) || hasTag(p, 'anniversary') || hasTag(p, 'first');
    if (q.kids || q.family) {
      const bad = x => !named(x) && ((k.catOf(x) === 'bar' && !(q.family && asks('bar'))) || (k.catOf(x) === 'pc' && !asks('pc')) || (ADULT_RX.test(kindOf(x)) && !(asks('karaoke') && !(q.kids && ADULT_ALWAYS.test(kindOf(x)))) && !(asks('quest') && !ADULT_ALWAYS.test(kindOf(x))) && !(q.ev || []).includes('standup'))
        || (q.kids && k.catOf(x) === 'spa' && !/ аквапарк/.test(kindOf(x)) && !asks('banya') && !asks('spa')));
      if (st.some(bad) || (p.when === 'ночь' && q.when !== 'late') || (/ (?:бар|бары|пиво|вино|коктейл)/.test(title) && !asks('bar'))) { s -= 12; ok = false; }
      if (q.kids && (KID_SCARY.test(title + kindOf(st[0]) + noteOf(st[0]) + norm(p.why)) || PLUS18.test([p.title, p.why, st[0].kind, st[0].note].join(' ')))) { s -= 12; ok = false; }
      if (hasTag(p, 'karaoke') && !asks('karaoke')) s -= 4;
      if (st.some(x => (x.price || 1) >= 3) && !q.premium) s -= q.kids ? 4 : 1.5;
      if (q.teen) {
        // названное в запросе («зоопарк с подростком») не опускаем
        const m = st.map(x => kindOf(x).match(TEEN_GOOD)).find(Boolean), low = TEEN_LITTLE.test(title + st.map(kindOf).join('')) && !st.some(named);
        good = m && !low ? m[1] : '';
        s += low ? -4 : m ? 5 : st.some(x => KID_OK.test(kindOf(x))) ? 1 : -1;
      } else if (q.kids) {
        const m = st.map(x => kindOf(x).match(KID_GOOD)).find(Boolean), f = st.map(x => kindOf(x).match(KID_FUN)).find(Boolean);
        good = m ? m[1] : f ? f[1] : st.some(x => / (?:детей|детям|детьми|детск[а-я]+ (?:комнат|меню|зон|площадк))/.test(noteOf(x))) ? 'детям' : '';
        s += m ? 6 : good ? 3.5 : st.some(x => KID_OK.test(kindOf(x))) ? 1 : -2;
        if (q.outdoor && st.some(x => / (?:парк|сад|усадьб|зоопарк)/.test(kindOf(x)))) s += 3;
        if (little && st.some(x => / (?:лазертаг|бильярд|картинг|скалодром|квест)/.test(kindOf(x)) && !named(x))) s -= 5;
      } else if (st.some(x => ['culture', 'walk'].includes(k.catOf(x)))) s += 1.5;
      if (q.family && !asks('active') && (hasTag(p, 'active') || hasTag(p, 'banya')) && !asks('banya') && !asks('spa')) s -= 3;
    }
    if (q.solo) {
      if (['karaoke', 'banya', 'quest', 'pc', 'active', 'spa'].some(t => hasTag(p, t) && !asks(t)) || (p.when === 'ночь' && q.when !== 'late')) { s -= 4; ok = false; }
      if (st.every(x => ['culture', 'walk', 'coffee', 'books', 'food'].includes(k.catOf(x)))) s += 1.5;
    }
    if (q.group && q.n > 4 && st.some(x => GROUP_RX.test(kindOf(x)))) s += 1;
    if ((q.solo || q.kids || q.family || q.group) && two) s -= 3;
    return { s, ok, good };
  }
  const priceWhy = (price, mode) => {
    const n = Math.max(1, Math.min(3, price || 1));
    return mode === 'date' ? ['💸', '≈' + NB + ['', `до 3${NB}000`, `3–6${NB}тыс.`, `от 6${NB}000`][n] + NB + '₽ на двоих']
      : ['💸', '≈' + NB + ['', `до 1${NB}500`, `1${NB}500–3${NB}000`, `от 3${NB}000`][n] + NB + '₽ на человека'];
  };
  const okrName = (c, id) => { try { return (K().CITIES[c].okrs.find(o => o[0] === id) || [])[1] || ''; } catch (e) { return ''; } };
  const minWalk = m => Math.max(1, Math.round(m * 1.3 / 75));
  const distWhy = (m, from) => (m < 2600 ? `${minWalk(m)}${NB}мин пешком ${from}` : `${(m / 1000).toFixed(m < 9950 ? 1 : 0).replace('.', ',')}${NB}км ${from}`);
  /* Сколько минут добираться до места p от точки pt: пешком, если близко; от станции — по графу метро (assets/metro.js);
     от точки на карте — грубо: 8 мин до метро и ожидание + 2,2 мин на км. «Рядом» люди понимают как 20–25 минут (фокус-группа) */
  const NEAR_MIN = 25;
  function travelMin(city, pt, p) {
    const d = K().distM(pt, p);
    if (d < 1800) return minWalk(d);
    const M = typeof window !== 'undefined' && window.KudaMetro;
    if (M && pt.name) { const m = safeMin(() => M.minutes(city, pt.name, p)); if (m != null) return Math.min(m, minWalk(d)); }
    return Math.round(8 + d / 1000 * 2.2);
  }
  const safeMin = f => { try { const v = f(); return Number.isFinite(v) ? v : null; } catch (e) { return null; } };
  const minWhy = (min, d, from) => (d < 1800 ? `${min}${NB}мин пешком ${from}` : `≈${NB}${min}${NB}мин ${from}`);
  /* Слово запроса в тексте: по корню («грузинскую» → «грузинск»). Корень короче, чем у станций метро: не меньше пяти букв и ~70 %
     слова («привет» не находит «приватный», «кальян» — «Игру в кальмара»), пятибуквенные — без последней («пиццу» → «пицц») */
  const WHOLE = new Set(['аниме']);   // не склоняется: «аним» нашёл бы музей анимации
  const stemQ = w => (w.length <= 4 || WHOLE.has(w) ? w : w.length === 5 ? w.slice(0, 4) : w.slice(0, Math.max(5, Math.ceil(w.length * 0.7))));
  const hit = (txt, w) => (/^рамен[а-ж]?$/.test(w) ? / рамен(?!к)/.test(txt) : txt.includes(' ' + stemQ(w)));   // «рамен» — суп, а не «Раменки»
  const isNew = (x, today) => { const a = x && x.added; return !!a && /^\d{4}-\d{2}-\d{2}$/.test(a) && a <= today && K().dayNum(today) - K().dayNum(a) <= 30; };
  /* Часы работы по ходу плана: к каждой остановке приходим после предыдущих (сколько там пробудем — как STAY в shared.js,
     плюс дорога пешком); место должно быть открыто ещё хотя бы MIN_OPEN минут. «Открыто до» — по той остановке, что закрывается раньше */
  const STAY = { culture: 90, food: 90, bar: 120, walk: 60, coffee: 45, fun: 90, spa: 150, pc: 120, books: 40 };
  const MIN_OPEN = 45;
  const mskMin = ts => { const d = new Date(ts + MSK); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
  const hmMin = t => { const [h, m] = String(t).split(':').map(Number); return h * 60 + (m || 0); };
  /* Сколько минут место ещё открыто в момент ts (null — часов нет или круглосуточно) */
  function leftOpen(o, ts) {
    if (!o || !o.open || o.allDay || !o.until) return null;
    let left = hmMin(o.until) - mskMin(ts);
    if (left <= 0) left += 1440;
    return left;
  }
  function openAt(st, ts) {
    let closed = null, until = '', known = 0, t = ts;
    st.forEach((p, i) => {
      if (i) { const w = K().walkMin(st[i - 1], p); t += ((STAY[K().catOf(st[i - 1])] || 90) + (isFinite(w) ? w : 15)) * 60e3; }
      const o = K().openState(p, t);
      if (!o) return;
      known++;
      const left = leftOpen(o, t);
      if (!o.open || (left != null && left < MIN_OPEN)) { if (!closed) closed = { p, o }; return; }
      if (left != null && (!until || cmpUntil(o.until, until) < 0)) until = o.until;
    });
    return { closed, until, known };
  }
  /* «Открыто до 23:00», а 31 декабря – 8 января — «обычно до 23:00»: праздничных часов мы не знаем. День — тот же, что у общей
     строки «часы могут отличаться». Без nyDay — shared.js прошлой версии: бот качает файлы сайта по одному */
  const tillWhy = (until, mo) => (K().nyDay && K().nyDay(mo.day) ? 'обычно до ' : 'открыто до ') + until;
  /* Новогодняя ночь и 1 января: кафе и музеи чаще всего закрыты или заняты под банкеты — надёжнее то, что от часов не зависит */
  const nyNight = mo => (/-12-31$/.test(mo.day) && mo.when !== 'day') || /-01-01$/.test(mo.day);
  // парк с билетом и дворец (freeWalk знает их) — по часам; «круглосуточно» у квартала — это про двор, а не про его бары и магазины
  const openWalk = x => K().catOf(x) === 'walk' && K().freeWalk(x);
  const anyHour = x => { const o = K().openState(x); return o ? !!o.allDay && !/квартал|дизайн-завод/i.test(x.kind || '') : openWalk(x); };
  /* Нужно ли предупреждение «часы могут отличаться»: набережной и двору без часов — нет, а круглосуточный бар на праздник тоже может закрыться */
  const byHours = p => !!p && (p.stops ? K().planStops(p) : [p]).some(x => !openWalk(x) || !!K().openState(x));
  /* «01:00» позже «23:00»: время после полуночи считаем как +24 часа */
  const cmpUntil = (a, b) => { const m = t => { const [h, mm] = t.split(':').map(Number); return (h < 6 ? h + 24 : h) * 60 + mm; }; return m(a) - m(b); };

  /* ---------- планы ---------- */
  // слова по корням — как root2 в intent.js: «в Большом театре» = «Большой театр»
  const roots = t => ' ' + norm(t).trim().split(' ').map(w => (w.length <= 4 ? w : w.slice(0, Math.max(4, w.length - 2)))).join(' ') + ' ';
  const wasAt = (q, x) => (q.been || []).some(w => hit(kindOf(x), w)) || ((q.beenNames || []).length > 0 && q.beenNames.includes(roots(x.name).trim()));
  function plans(q, ctx) {
    q = q || {}; ctx = ctx || {};
    const k = K(), city = q.city || ctx.city || k.city(), mode = q.mode || ctx.mode || 'date';
    const mo = moment(q, ctx.now), today = ymdOf(ctx.now == null ? Date.now() : +ctx.now);
    const D = k.kuda();
    /* С кем — не сказали, а ctx.anyMode: смотрим планы всех режимов, свой режим чуть выше («компы» найдутся и со вкладки «Свидание») */
    const any = !q.mode && !!ctx.anyMode;
    /* «Посидеть с подругами», «поболтать с другом» словами: свои планы — первыми, но тихое кафе из других режимов тоже годится */
    const wide = !!(q.text && q.mode && q.mode !== 'date');
    const crowd = !!(q.solo || q.kids || q.family || q.group);
    /* Компанию выбрали кнопкой («Друзья», «Подруги»), а в запросе не назвали: свои планы, где есть всё, что просили, — первыми,
       за ними остальные. Частичное совпадение своих не обгоняет: на «театр» — театр, а не музей с пивом */
    const chosen = any && !crowd && !!q.text && (mode !== 'date' || !!ctx.own);   // «Вдвоём» — ещё и режим по умолчанию: own — его выбрали сами
    // показанный план не возвращается под видом двойника из другого режима с тем же названием
    const skipT = new Set([...(ctx.skip || [])].map(id => k.planById(id)).filter(Boolean).map(p => norm(p.title)));
    const pool = (ctx.plans || D.scenarios.filter(s => s && (any || wide || s.mode === mode) && Array.isArray(s.stops) && s.stops.length &&
      s.stops.every(id => k.placeById(id)) && k.seasonOk(s) && k.cityOf(s) === city)).filter(s => !(ctx.skip && ctx.skip.has(s.id)) && !skipT.has(norm(s.title)));
    const genreRx = (q.ev || []).map(g => GENRE_KIND[g]).filter(Boolean);
    // непогода в день встречи: ctx.wetOn(день) — по прогнозу (главная), иначе ctx.wet — только на сегодня
    const wet = !!q.indoor || (typeof ctx.wetOn === 'function' ? !!ctx.wetOn(mo.day) : !!ctx.wet && mo.day === today);
    const from = q.station ? 'от м.' + NB + q.station.name : 'от тебя';
    const pt = q.station || (q.near || ctx.nearAlways ? ctx.point : null) || null;
    const taste = ctx.taste || null;
    const words = (q.words || []).map(w => w.toLowerCase());
    // назвали место целиком («в Большом театре») — планы с ним первыми, а не всё, где встретилось «большой»
    const askRoots = q.text ? roots(q.ask || q.text) : '';
    const named = x => { const n = roots(x.name); return n.length > 6 && askRoots.includes(n); };
    const scored = pool.map((p, idx) => {
      const st = k.planStops(p);
      if (!st.length) return null;
      const why = [], add = (e, t, w) => why.push({ e, t, w: w || 1 });
      // spec — конкретное занятие (падел, каток, баня, караоке, компы…): «подходит» только план, где оно есть, а не любой «активный»
      let want = 0, got = 0, matched = !words.length, strong = matched, specWant = 0, specGot = 0;
      const hints = k.planHints(p), price = planPrice(st), one = !!(q.solo || q.kids || q.family || q.group) || (q.mode || p.mode || mode) !== 'date', priceMode = one ? 'one' : p.mode || mode;
      const fit = WHEN_W[mo.when][p.when] || 0;
      let s = fit;
      if (fit > 0 && nyNight(mo) && st.every(anyHour) && !(mo.when === 'day' && st.every(openWalk))) s += 2;
      const who = forWho(q, p, st);
      s += who.s;
      if (who.good) add(q.teen ? '🛹' : '🧸', q.teen ? 'интересно подросткам' : 'интересно детям', 4);
      // «на закате» после заката — уже темно: снимаем бонус вечера и штрафуем (закат по месяцам, Москва и Петербург)
      const dusk = p.when === 'закат' && hourOf(mo.ts) > sunsetAt(city, mo.ts) + 0.25;
      if (dusk) s -= 3 + Math.max(0, s);
      if (any && p.mode === mode && !crowd) s += 2;
      if (wide && p.mode !== mode) { s -= 3; if (p.mode === 'date' && TWO_RX.test(norm(p.title + ' ' + (p.why || '')))) s -= 4; }
      // «с кем» и «чем заняться» не сказали — компьютерные клубы и бани не навязываем
      if (mode !== 'guys' && !crowd && ['pc', 'banya'].some(t => hasTag(p, t) && !(q.tags || []).includes(t))) s -= any && p.mode === mode ? 1 : 2.5;
      // жанр афиши в запросе («стендап», «театр») — планы с таким местом
      genreRx.forEach(([r, e, t]) => { want++; if (st.some(x => r.test(x.kind || '') || r.test(x.name || ''))) { got++; s += 3; add(e, t, 3); } });
      if (mo.when === 'late' && hasTag(p, 'late')) s += 2;
      // часы работы на момент встречи
      const oa = openAt(st, mo.ts);
      if (oa.closed) s -= 7;
      else if (oa.known) { s += 0.4 * oa.known / st.length; if (mo.now && oa.until) add('🕐', tillWhy(oa.until, mo), 5); }
      // погода
      if (wet) {
        if (indoorPlan(p)) { s += q.indoor ? 3 : 1.5; add('☔', 'всё под крышей', q.indoor ? 4 : 3); } else s -= q.indoor ? 5 : 2;
      }
      if (q.outdoor && st.some(x => k.catOf(x) === 'walk')) { s += 2; }
      // бюджет
      const bud = q.bud || 0;
      if (bud && price > bud) s -= 4 * (price - bud);
      else if (bud) add(...priceWhy(price, priceMode), 2);
      // бюджет не назвали и «пошикарнее» не просили — самое дорогое не первым
      if (q.text && !bud && !q.premium && !q.rub && price >= 3) s -= 1.5;
      // назвали точную сумму: «до 2 000 ₽» — места за 1 500–3 000 ₽ ниже тех, что точно укладываются
      if (q.rub && price === 2 && q.rub < 3000) s -= (3000 - q.rub) / 500;
      if (q.premium) { if (price >= 3) s += 1.5; if (st.some(x => x.mich)) { s += 1.5; add('⭐', 'гид Michelin', 3); } }
      // где
      let min = null;
      if (pt && st[0] && st[0].lat != null) {
        const d = k.distM(pt, st[0]);
        min = travelMin(city, pt, st[0]);
        s += min <= NEAR_MIN ? Math.max(0, 5 - min / 6) : -2 - Math.min(6, (min - NEAR_MIN) / 5);
        add(min <= NEAR_MIN ? '📍' : '🚇', minWhy(min, d, from), 4);
      } else if (q.okr) {
        const inOkr = st[0].okr === q.okr ? 3 : st.some(x => x.okr === q.okr) ? 2 : -2.5;
        s += inOkr;
        if (inOkr > 0) add('🗺️', okrName(city, q.okr), 3);
      }
      // настроение: теги и подсказки
      (q.tags || []).forEach(t => {
        want++;
        const tagged = hasTag(p, t) || hints.includes(t), ok = tagged || (t === 'late' && p.when === 'ночь') || (t === 'talk' && calm(p, st));
        if (ok) { got++; s += tagged || t !== 'talk' ? 3 : 2; if (TAG_WHY[t]) add(...TAG_WHY[t], 3); }
        if (SPEC_TAGS.has(t)) { specWant++; if (ok) { specGot++; s += 1; } }
      });
      (q.hints || []).forEach(h => { want++; if (hints.includes(h)) { got++; s += 3; if (TAG_WHY[h]) add(...TAG_WHY[h], 3); } });
      (q.cats || []).forEach(c => {
        want++;
        if (st.some(x => k.catOf(x) === c)) { got++; s += 2.5; if (CAT_WHY[c] && c !== 'walk') add(...CAT_WHY[c], 2); }
      });
      (q.kinds || []).forEach(w => { want++; specWant++; const strong = st.some(x => kindHit(kindOf(x), w)) || kindHit(norm(p.title), w); if (strong || (w !== 'кино' && st.some(x => kindHit(noteOf(x), w)))) { got++; specGot++; s += strong ? 6 : 2.5; } });
      if (want && !got) s -= 3;
      if (q.romantic && (hasTag(p, 'view') || hints.includes('view') || hints.includes('scenic'))) { s += 1.5; add('✨', 'красиво', 2); }
      const fresh = st.some(x => isNew(x, today)) || isNew(p, today);
      if (q.fresh) { if (fresh) { s += 3; add('✨', 'новое', 3); } else s -= 1; }
      if (q.free) s += st.every(k.freeWalk) ? 5 : -2.5;
      // «надоели рестораны», «не хочу в бар»: план с таким местом — ниже
      let barred = false;
      (q.not || []).forEach(c => {
        const has = c === 'kino' ? st.some(x => /кино/i.test(x.kind || '')) : c === 'party' ? st.some(x => GENRE_KIND.party[0].test(x.kind || '')) : c === 'pc' || c === 'quest' ? hasTag(p, c) : st.some(x => k.catOf(x) === c);
        if (has) { s -= 5; barred = true; }
      });
      // день рождения компанией: караоке, квест, баня, ночь — выше
      if (q.bday && p.mode !== 'date' && ['karaoke', 'quest', 'banya', 'late', 'active', 'pc'].some(t => hasTag(p, t))) { s += 1.5; add('🎂', 'для дня рождения', 2); }
      // слова — по названиям и типам мест
      if (words.length) {
        const name = norm(p.title + ' ' + st.map(x => x.name).join(' ')), kind = norm(st.map(x => x.kind || '').join(' ')), note = norm(st.map(x => x.note || '').join(' ') + ' ' + (p.why || ''));
        // как и названные занятия (kinds): само место — 6, упоминание в описании — 2.5
        words.forEach(w => { const main = hit(name, w) || hit(kind, w); if (main || hit(note, w)) { s += main ? 6 : 2.5; matched = true; if (main) strong = true; } });
        if (!matched) s -= 3;
      }
      if (askRoots && st.some(named)) { s += 6; matched = strong = true; }
      // известное всем (pop: Красная площадь, ВДНХ…) — ниже, если его не назвали; красивое на фото (hint 'photo') — чуть выше
      if (!words.length && st.some(x => x.pop)) s -= 2;
      if (hints.includes('photo')) s += 0.6;
      // качество и вкус
      if (k.seasonHints && hints.some(h => k.seasonHints().includes(h))) s += 0.8;
      if (k.planPhoto(p)) s += 0.4;
      if (ctx.rating) { const r = st.map(x => +ctx.rating(x.id) || 0).filter(Boolean); if (r.length) s += 2 * (r.reduce((a, b) => a + b, 0) / r.length - 4.2); }
      if (ctx.learned) { const z = +ctx.learned('plan', p.id) || 0; s += 2 * (sig(z) - 0.5); }
      if (taste) {
        // что нравится: тег, подсказка, раздел места, жанр (театр, стендап…), кино, «красиво», «новое»
        const likeHit = t => hasTag(p, t) || hints.includes(t) || st.some(x => k.catOf(x) === t)
          || (GENRE_KIND[t] && st.some(x => GENRE_KIND[t][0].test(x.kind || '') || GENRE_KIND[t][0].test(x.name || '')))
          || (t === 'kino' && st.some(x => /кино/i.test(x.kind || ''))) || (t === 'romantic' && (hasTag(p, 'view') || hints.includes('view') || hints.includes('scenic')))
          || (t === 'fresh' && (isNew(p, today) || st.some(x => isNew(x, today))));
        let liked = 0;
        (taste.vibes || []).forEach(t => {
          if (!likeHit(t)) return;
          liked++;
          s += liked <= 3 ? 1.2 : 0.4;   // много совпадений — не перевешивают время, часы работы и бюджет
          const w = TAG_WHY[t] || CAT_WHY[t];
          if (LIKE[t] && !(w && why.some(x => x.t === w[1]))) add('💛', LIKE[t], 1.5);
        });
        // чего не надо
        const avoid = taste.avoid || [];
        if (avoid.includes('sober') && !hasTag(p, 'sober') && st.some(x => k.catOf(x) === 'bar')) s -= 3;
        if (avoid.includes('loud') && (hasTag(p, 'karaoke') || hasTag(p, 'late') || st.some(x => /клуб|караоке|кальян|рейв/i.test(x.kind || '')))) s -= 2;
        if (avoid.includes('outdoor') && !indoorPlan(p)) s -= 1.5;
        // сказанное в запросе важнее профиля: «поздно ночью» и «дорогое свидание» — как просили
        if (avoid.includes('late') && q.when !== 'late' && (p.when === 'ночь' || hasTag(p, 'late'))) s -= 2.5;
        // где вы сейчас: первые свидания — «для первого свидания» выше, давно вместе — новое и праздничное
        if (taste.stage === 'first' && hints.includes('first')) { s += 2; add('💘', 'для первого свидания', 2); }
        if (taste.stage === 'long' && (isNew(p, today) || st.some(x => isNew(x, today)) || hasTag(p, 'anniversary'))) s += 1;
        if (!bud && !q.premium && taste.bud && price > taste.bud) s -= 1.5 * (price - taste.bud);
        if (!pt && taste.station && st[0].lat != null) {
          const d = k.distM(taste.station, st[0]), far = avoid.includes('far'), m = travelMin(city, taste.station, st[0]);
          s += far ? Math.max(-4, 2.5 - m / 10) : Math.max(-1.5, 1.5 - m / 20);
          if (m <= NEAR_MIN) add('🏠', minWhy(m, d, 'от м.' + NB + taste.station.name), 2);
        }
      }
      if (ctx.seen && ctx.seen.has(p.id)) s -= 1.5;
      if (st.some(x => wasAt(q, x))) { s -= 8; who.ok = false; }
      if (q.random) s += (Math.random() - 0.5) * 5;
      if (!why.length || (bud === 0 && why.length < 2)) add(...priceWhy(price, priceMode), 0.5);
      // rest — всё, кроме незнакомых слов, сошлось; topic — и слова тоже
      const rest = who.ok && (!want || got > 0) && (!specWant || specGot > 0), topic = rest && matched;
      // known — то, что назвали словом, в плане есть, даже если остальное не сошлось
      const mine = chosen && p.mode === mode && topic && strong && got >= want && specGot >= specWant && !oa.closed && !barred
        && !dusk && (fit > 0 || ((!q.when || q.when === 'now') && mo.when === 'day' && fit > -2)) && !(q.fresh && !fresh) && !(q.premium && price < 3)
        && !(q.okr && !st.some(x => x.okr === q.okr)) && !(q.indoor && !indoorPlan(p));
      return { plan: p, strong, mine, known: words.length ? matched : specGot > 0, score: s, why: tidy(why), closed: oa.closed ? oa.closed.p.name : '', one, good: who.good, fits: who.ok, topic, rest: rest && !(bud && price > bud), match: topic && !(bud && price > bud) && !(q.free && !st.every(k.freeWalk)), i: idx, min };
    }).filter(Boolean).sort((a, b) => (b.score - a.score) || a.i - b.i);
    const asked = !!(q.station || q.near);
    const close = asked ? scored.filter(x => x.min == null || x.min <= NEAR_MIN) : scored;
    const base = close.length ? close : scored, lim = ctx.limit || 3, keys = x => (x.good ? x.plan.stops.concat('kid:' + x.good) : x.plan.stops);
    if (!specific(q)) return pickTop(base, lim, ctx.diverse !== false, keys);
    // назвали что-то конкретное — сначала точные (само место, за ним — упоминание в описании), потом всё ближе и ближе (те же ступени, что в sift): лимит не отрежет подходящее,
    // а «без общих остановок» не выкинет десять катков ради одного
    const tier = x => (x.match ? (x.mine ? 0 : x.strong && !x.closed ? 1 : 2) : x.topic ? 3 : x.rest ? 4 : x.fits ? 5 : 6), out = [], known = scored.some(x => x.known);
    for (let n = 0; n < 7 && out.length < lim; n++) out.push(...pickTop(base.filter(x => tier(x) === n), lim - out.length, ctx.diverse !== false, keys));
    out.forEach(x => { x.known = known; });
    return out;
  }
  /* Что из найденного показать под запрос: точное; нет такого — то же занятие, но дороже; нет и его — ближайшее по остальным словам.
     → { list, soft, note } — note говорит честно, чего не нашлось. Одно правило для сайта и бота */
  const specific = q => !!((q.words || []).length || (q.tags || []).length || (q.cats || []).length || (q.kinds || []).length || (q.ev || []).length || (q.hints || []).length || q.free || q.kids || q.family);
  function sift(q, found) {
    // у свидания и у друзей бывает план с одним названием («Гараж и Нескучный сад») — показываем один
    found = uniq(found, r => norm(r.plan.title));
    const list = specific(q) ? found.filter(r => r.match) : found;
    if (list.length || !found.length) return { list, soft: false, note: '' };
    const near = found.filter(r => r.topic), about = q.about ? `По ${/ /.test(q.about) ? 'словам' : 'слову'} «${q.about}» ` : '';
    if (near.length && (q.bud || q.free)) return { list: near, soft: true, note: q.free ? 'Бесплатного под это нет, есть платное' : 'В этот бюджет не укладывается ни один план, есть дороже' };
    // на бессмыслицу — честное «не нашлось», а не случайные планы
    if (!(q.chips || []).length && !(q.kinds || []).length) return { list: [], soft: false, note: '' };
    const rest = found.filter(r => r.rest), ok = found.filter(r => r.fits);
    return { list: rest.length ? rest : ok.length ? ok : found, soft: true, note: found[0].known ? 'Плана, где всё это сразу, нет' : about ? about + 'готовых планов нет' : 'Точно под это готовых планов нет' };
  }
  /* Причины: важные — первыми, без повторов, не больше трёх */
  const tidy = why => why.sort((a, b) => b.w - a.w).filter((x, i, a) => a.findIndex(y => y.t === x.t) === i).slice(0, 3).map(({ e, t }) => ({ e, t }));
  /* Лучшие n без общих остановок (если хватает), иначе добираем по порядку */
  function pickTop(list, n, diverse, keys) {
    if (!diverse) return list.slice(0, n);
    const out = [], used = new Set();
    for (const x of list) { if (out.length >= n) break; const ks = keys(x) || []; if (ks.some(id => used.has(id))) continue; out.push(x); ks.forEach(id => used.add(id)); }
    for (const x of list) { if (out.length >= n) break; if (!out.includes(x)) out.push(x); }
    return out;
  }

  /* ---------- события ---------- */
  const EV_TIME = {
    day: e => e.long || !e.time || e.time < '18:00',
    eve: e => !e.time || (e.time >= '16:30' && e.time <= '21:30'),
    late: e => (e.time && e.time >= '21:00') || e.cat === 'party',
  };
  function events(q, ctx) {
    q = q || {}; ctx = ctx || {};
    const k = K(), city = q.city || ctx.city || k.city(), mode = q.mode || ctx.mode || null, now = ctx.now == null ? Date.now() : +ctx.now;
    const today = ymdOf(now), mo = moment(q, now);
    let fromD = today, toD = today;
    if (q.day === 'weekend') { fromD = mo.day; toD = wdOf(mo.day) === 6 ? I().plusDays(atMsk(mo.day, 12), 1) : mo.day; }
    else if (q.day === 'week') toD = I().plusDays(now, 6);
    else if (q.day) fromD = toD = q.day;
    else if (!q.when) toD = I().plusDays(now, 2);
    let list = (k.events({ from: fromD, to: toD, mode }) || []).filter(e => k.inCity(e, city));
    // на сегодня пусто — смотрим на три дня вперёд
    if (list.length < 2 && !q.day) list = list.concat((k.events({ from: today, to: I().plusDays(now, 3), mode }) || []).filter(e => k.inCity(e, city) && !list.includes(e)));
    // назвали исполнителя или жанр («хаски», «рэп») без дня, а в ближайшие дни такого нет — ищем на два месяца вперёд:
    // «Хаски 5 декабря» честнее, чем чужой концерт сегодня
    const named = (q.words || []).concat(q.kinds || []);
    const evTxt = e => norm(e.title + ' ' + (e.venue || '') + ' ' + (e.note || ''));
    if (!q.day && named.length && !list.some(e => named.some(w => hit(evTxt(e), w) || kindHit(evTxt(e), w)))) list = list.concat((k.events({ from: today, to: I().plusDays(now, 60), mode }) || []).filter(e => k.inCity(e, city) && !list.includes(e)));
    const maxRub = q.free ? 0 : q.rub ? q.rub : q.bud === 1 ? 1500 : q.bud === 2 ? 3000 : Infinity;
    const pt = q.station || (q.near ? ctx.point : null);
    const words = q.words || [];
    const scored = list.map((e, i) => {
      const day = (k.eventDays(e, fromD) || [])[0];
      if (!day) return null;
      e.long = e.long != null ? e.long : (e.end && e.end > e.start && !(Array.isArray(e.dates) && e.dates.length));
      const why = [], add = (em, t, w) => why.push({ e: em, t, w: w || 1 });
      let s = 0;
      if ((q.ev || []).length) { if (q.ev.includes(e.cat)) s += 4; else s -= 4; }
      if ((q.tags || []).includes('culture') && ['theatre', 'exhibition', 'concert', 'lecture'].includes(e.cat)) s += 1.5;
      // с детьми — по возрасту на афише; без пометки и «детское» в названии — можно, вечеринки и 16+ — нет
      if (q.kids || q.family) {
        const min = parseInt(e.age, 10), t = norm(e.title + ' ' + (e.note || ''));
        if (e.cat === 'party' || (q.kids && (e.cat === 'standup' || min > (q.age || (q.teen ? 12 : 6)) || (e.time && e.time >= '20:30')))) return null;
        if (q.teen) {
          // детское — по названию: в описании «детям до 13 бесплатно» пишут и про выставку для всех. 0+ на матче и выставке — тоже для всех.
          // без пометки на афише спектакль или концерт может быть взрослым — не предлагаем
          const ny = (q.hints || []).includes('newyear'), tale = !(min >= 6) && !ny && / (?:дет[иея]|детск|сказк|елк|мульт|кукол)/.test(norm(e.title));
          s += tale ? -2 : min >= 6 ? 3 : ['sport', 'exhibition', 'festival', 'show'].includes(e.cat) ? (min >= 0 ? 2 : 1) : -2;
          if (min >= 6) add('🛹', e.age, 3);
        }
        else if (q.kids) { const tale = / (?:дет[иея]|детск|сказк|щелкунчик|цирк|елк|мульт|кукол|семейн)/.test(t); s += tale ? 4 : min <= 6 ? 2 : -2; if (tale || min <= 6) add('🧸', min >= 0 ? e.age : 'для детей', 3); }
      }
      if (q.when && q.when !== 'now' && EV_TIME[q.when] && !EV_TIME[q.when](e)) s -= 3;
      if (day === today && e.time && !e.long && atMsk(day, +e.time.slice(0, 2) + +e.time.slice(3, 5) / 60) < now + 20 * 60e3) s -= 6;   // уже началось — не успеть
      const p0 = Array.isArray(e.price) ? +e.price[0] : null;
      if (q.free) { if (p0 === 0) { s += 3; add('🆓', 'бесплатно', 4); } else s -= 4; }
      else if (p0 != null && isFinite(maxRub) && p0 > maxRub) s -= 3;
      if (p0 === 0 && !q.free) add('🆓', 'бесплатно', 2);
      else if (p0 > 0) add('🎟️', `от ${String(p0).replace(/\B(?=(\d{3})+(?!\d))/g, NB)}${NB}₽`, 1.5);
      if (pt && e.lat != null) { const d = k.distM(pt, e); s += Math.max(-2, 2 - d / 2500); add('📍', distWhy(d, q.station ? 'от м.' + NB + q.station.name : 'от тебя'), 3); }
      if (words.length || (q.kinds || []).length) {
        const txt = norm(e.title + ' ' + (e.venue || '') + ' ' + (e.note || ''));
        const n = words.filter(w => hit(txt, w)).length;
        // жанр и имя («концерт макана», «стендап щербакова») — без этого имени событие не подходит, жанр его не вытягивает.
        // shortcut: описательное слово («спектакль для подростков») тоже считается именем — пусто вместо «любой спектакль»; если жалоб много — словарь таких слов в intent.js
        if (words.length) s += n ? 4 * n : (q.ev || []).length ? -8 : -3;
        // конкретное занятие или жанр («рэп», «квиз») — событие подходит, только если оно правда про это
        const kn = (q.kinds || []).filter(w => kindHit(txt, w)).length;
        if ((q.kinds || []).length) s += kn ? 5 * kn : -6;
      }
      if (e.long) s -= (q.ev || []).includes('exhibition') ? 0 : 1;
      if (day === today && !q.day) s += 0.5;
      const tl = ctx.taste ? ctx.taste.vibes || [] : [], tg = { theatre: 'theatre', concert: 'concert', standup: 'standup', culture: 'exhibition', party: 'party' };
      const lk = Object.keys(tg).find(t => tl.includes(t) && tg[t] === e.cat);
      if (lk) { s += 1.5; if (LIKE[lk]) add('💛', LIKE[lk], 2); }
      if (ctx.taste && (ctx.taste.avoid || []).includes('late') && q.when !== 'late' && e.time && e.time >= '22:00') s -= 2;
      // тот же исполнитель или спектакль, что человек уже смотрел в афише, — выше и с подписью «🔔 снова Макан»
      const it = ctx.interest ? ctx.interest(e) : null;
      if (it) { s += it.seen ? 1.5 : 3; add('🔔', it.seen ? 'из просмотренного' : 'снова ' + it.label, 4); }
      add('📅', dayLine(day, e, today), 5);
      return { ev: e, day, score: s, why: tidy(why), i };
    }).filter(Boolean).sort((a, b) => (b.score - a.score) || a.i - b.i);
    // спросили про жанр или назвали что-то словами — только то, что подходит; иначе — без явно неподходящего
    const strict = (q.ev || []).length || words.length || q.free || (q.tags || []).length || (q.cats || []).length || (q.kinds || []).length || q.kids;
    // один и тот же показ бывает в афише дважды (площадку назвали по-разному) — оставляем один
    return uniq(scored.filter(x => x.score > (strict ? 0 : -2)), x => [norm(x.ev.title), x.day, x.ev.long ? '' : x.ev.time || ''].join('|')).slice(0, ctx.limit || 2);
  }
  const uniq = (list, key) => { const was = new Set(); return list.filter(x => { const k = key(x); return !was.has(k) && was.add(k); }); };
  const dayLine = (day, e, today) => {
    const t = e.time && !e.long ? ' в ' + e.time : '';
    if (e.long && day === today) return 'идёт сейчас';
    return (I() ? I().dayText(day, atMsk(today, 12)) : day) + t;
  };

  /* ---------- «Топ дня» и «Топ недели»: вместо длинных списков — короткий выбор ----------
     Отбор одинаковый для всех в этот день, без выдуманной «популярности»: события недели с баллами за жанр (концерты, стендап,
     фестивали — выше), доступную цену и время; планы режима — как в подборке «Куда пойти» (погода, часы работы), с фото и новые — выше.
     Не больше двух событий одного жанра, один спектакль или концерт — один раз, даже если показов несколько. Интересы человека (ctx.interest — исполнители из просмотренной афиши) и вкус поднимают
     своё, но основа общая. Разброс внутри дня стабильный: тот же топ весь день у всех.
     → { day: элемент | null, week: [элементы] }, элемент — { kind: 'event', ev, day, why } или { kind: 'plan', plan, why } */
  const TOP_CAT = { concert: 3, standup: 2.5, festival: 3, party: 2.5, show: 2, exhibition: 2, theatre: 1.5, sport: 1.5, football: 1.5, lecture: 1 };
  const jitter = s => { let h = 2166136261; for (const ch of s) { h ^= ch.codePointAt(0); h = Math.imul(h, 16777619) >>> 0; } return h / 4294967296; };
  function top(ctx) {
    ctx = ctx || {};
    const k = K(), city = ctx.city || k.city(), now = ctx.now == null ? Date.now() : +ctx.now, today = ymdOf(now), wkEnd = I().plusDays(now, 6);
    const evs = (k.events({ from: today, to: wkEnd, mode: ctx.mode || null }) || []).filter(e => k.inCity(e, city)).map(e => {
      const day = (k.eventDays(e, today) || [])[0];
      if (!day) return null;
      if (day === today && e.time && !(e.long || (e.end && e.end > e.start && !(Array.isArray(e.dates) && e.dates.length))) && atMsk(day, +e.time.slice(0, 2) + +e.time.slice(3, 5) / 60) < now + 20 * 60e3) return null;
      const long = e.end && e.end > e.start && !(Array.isArray(e.dates) && e.dates.length);
      const p0 = Array.isArray(e.price) ? +e.price[0] : null, why = [], add = (em, t, w) => why.push({ e: em, t, w: w || 1 });
      let s = TOP_CAT[e.cat] || 1;
      if (p0 === 0) { s += 2; add('🆓', 'бесплатно', 3); }
      else if (p0 > 0) { s += p0 <= 1500 ? 1.5 : p0 <= 3000 ? 0.8 : p0 <= 6000 ? 0 : -2.5; add('🎟️', `от ${String(p0).replace(/\B(?=(\d{3})+(?!\d))/g, NB)}${NB}₽`, 1.5); }
      if (long) s -= 1.2;
      const it = ctx.interest ? ctx.interest(e) : null;
      if (it) { s += it.seen ? 1.5 : 3; add('🔔', it.seen ? 'из просмотренного' : 'снова ' + it.label, 4); }
      const tl = ctx.taste ? ctx.taste.vibes || [] : [], tg = { theatre: 'theatre', concert: 'concert', standup: 'standup', culture: 'exhibition', party: 'party' };
      const lk = Object.keys(tg).find(t => tl.includes(t) && tg[t] === e.cat);
      if (lk) { s += 1; if (LIKE[lk]) add('💛', LIKE[lk], 2); }
      add('📅', long && day === today ? 'идёт сейчас' : dayLine(day, e, today), 5);
      return { kind: 'event', ev: e, day, score: s + jitter(e.id + today) * 0.8, why: tidy(why) };
    }).filter(Boolean).sort((a, b) => b.score - a.score);
    const pls = plans({}, Object.assign({}, ctx, { now, city, limit: 10, diverse: true, anyMode: false })).map((r, i) => {
      const ph = k.planPhoto ? k.planPhoto(r.plan) : null;
      return { kind: 'plan', plan: r.plan, why: r.why, score: (10 - i) / 3 + (ph ? 1 : 0) + (isNew(r.plan, today) ? 1 : 0) + jitter(r.plan.id + today) * 0.8 };
    }).sort((a, b) => b.score - a.score);
    // топ дня — событие сегодня, если оно сильное, иначе лучший план на сейчас
    const ev0 = evs.find(x => x.day === today && x.score >= 3.5);
    const day = ev0 || pls[0] || evs[0] || null;
    const per = day && day.kind === 'event' ? { [day.ev.cat]: 1 } : {};
    const ew = uniq((day && day.kind === 'event' ? [day] : []).concat(evs), x => norm(x.ev.title)).filter(x => x !== day && (per[x.ev.cat] = (per[x.ev.cat] || 0) + 1) <= 2).slice(0, 4);
    const pw = pls.filter(x => x !== day).slice(0, 3), week = [];
    // вперемешку: событие, план, событие, событие, план…
    [ew[0], pw[0], ew[1], ew[2], pw[1], ew[3], pw[2]].forEach(x => { if (x) week.push(x); });
    return { day, week };
  }

  /* ---------- места: когда в запросе есть слова, раздел или тип ---------- */
  function places(q, ctx) {
    q = q || {}; ctx = ctx || {};
    const k = K(), city = q.city || ctx.city || k.city(), words = q.words || [];
    if (!words.length && !(q.cats || []).length && !(q.kinds || []).length && !q.station && !(q.hints || []).includes('photo')) return [];
    const mo = moment(q, ctx.now), D = k.kuda();
    const pt = q.station || (q.near ? ctx.point : null);
    const out = Object.entries(D.places).map(([id, raw], i) => {
      if (!raw || raw.adult || raw.closed || !k.seasonOk(raw)) return null;
      const p = Object.assign({ id }, raw);
      if (k.cityOf(p) !== city || wasAt(q, p)) return null;
      let s = 0, rel = 0, named = false;
      const why = [], add = (e, t, w) => why.push({ e, t, w: w || 1 });
      if (words.length) {
        const name = norm(p.name), kind = norm(p.kind), note = norm((p.note || '') + ' ' + (p.metro || ''));
        words.forEach(w => { if (hit(name, w)) { s += 5; rel++; named = true; } else if (hit(kind, w)) { s += 3; rel++; } else if (hit(note, w)) { s += 1.5; rel++; } });
      }
      (q.hints || []).forEach(h => { if (k.placeHints(p).includes(h)) { s += 3; rel++; } });
      if (p.pop && !named) s -= 1.5;
      (q.cats || []).forEach(c => { if (k.catOf(p) === c) { s += 3; rel++; } });
      (q.kinds || []).forEach(w => { if (kindHit(kindOf(p), w)) { s += 3; rel++; } else if (w !== 'кино' && kindHit(noteOf(p), w)) { s += 1.5; rel++; } });
      (q.tags || []).forEach(t => { if (k.placeHints(p).includes(t)) s += 1.5; });
      if (!rel && !(pt && !words.length && !(q.cats || []).length)) return null;
      if (pt && p.lat != null) { const d = k.distM(pt, p); s += Math.max(-5, 4 - d / 600); add('📍', distWhy(d, q.station ? 'от м.' + NB + q.station.name : 'от тебя'), 3); }
      const o = k.openState(p, mo.ts), left = leftOpen(o, mo.ts);
      if (o) { if (o.open && !(left != null && left < MIN_OPEN)) { s += 1; if (mo.now && o.until) add('🕐', tillWhy(o.until, mo), 4); } else s -= 2.5; }
      if (q.bud && (p.price || 1) > q.bud) s -= 2 * ((p.price || 1) - q.bud);
      if (!named && (q.kids || q.family) && !forWho(q, { title: '', tags: [] }, [p]).ok) return null;
      if (q.indoor && !indoorPlace(p)) s -= 2;
      if (p.ph) s += 0.3;
      return { place: p, score: s, why: tidy(why), i };
    }).filter(Boolean).sort((a, b) => (b.score - a.score) || a.i - b.i);
    return out.slice(0, ctx.limit || 4);
  }

  window.KudaPick = { plans, sift, specific, events, places, top, moment, indoorPlace, indoorPlan, byHours, whenAt, TAG_WHY };
})();
