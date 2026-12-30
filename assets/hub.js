/* Главная «Куда идём?»: режимы, готовые планы, каталог мест, большая карта, карточки мест и планов.
   Карточка открывается в шторке K.sheet (shared.js): «Назад» в браузере, Esc, × и жест «смахнуть вниз» её закрывают.
   Модули страницы открывают свои карточки в той же шторке через openSheet(html, { onClose }) —
   снаружи она доступна как window.KudaHub.openSheet. Места 18+ — на отдельной странице adult.html.
   ─ Афиша (assets/afisha.js, KudaAfisha): вкладка «Афиша» с числом событий недели, лента «Ближайшие события»
     над планами, карточка события по ссылке ?event=<id>. Нет модуля или событий — вкладки нет.
   ─ Отзывы (assets/reviews.js, KudaReviews) — только со своим сервером (KudaAPI.on): звёзды на карточках,
     блок «Отзывы гостей» в карточке места, «По рейтингу» в каталоге. Без сервера ничего этого не видно.
   ─ «Подобрать за 10 секунд» (?quiz=1), бюджет на человека (?b=1|2), «Новое», погода от Open-Meteo.
   Тяжёлое (лента событий, вкладка афиши, погода) рисуем после первой отрисовки страницы.
   Места для модулей: #plansActions — кнопки рядом с «Удиви меня», .sheet-slot[data-slot="rating|reviews|events"]
   в карточках; событие document 'kuda-mode' — смена режима, 'kuda-city' — смена города; KudaHub.addOpener(param, fn) —
   свой параметр адреса, по которому сразу открывается карточка.
   ─ Города (K.CITIES в shared.js): переключатель «📍 Москва ▾» в шапке. Планы, места, промокоды, афиша, карта, погода,
     квиз и счётчики — только текущего города; карточка по ссылке из другого города сначала переключает город. */
(function () {
  'use strict';

  const K = window.DateKit;
  const D = K.kuda();
  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
  const esc = K.esc;
  const I = K.icon;
  const CFG = window.DATE_CONFIG || {};
  const T = window.KudaTrack, G = window.KudaGeo, AU = window.KudaAuth;
  /* Свой сервер (assets/api.js): живые голоса, «Мои приглашения», сообщения об ошибках. Нет модуля или пустой api.url — работаем без него */
  const API = window.KudaAPI || null;
  const LIVE = !!(API && API.on);
  /* Афиша и отзывы — отдельные модули: их может не быть на странице (или в старой копии из кэша) */
  const A = window.KudaAfisha && typeof window.KudaAfisha.mount === 'function' ? window.KudaAfisha : null;
  const RV = window.KudaReviews && typeof window.KudaReviews.badge === 'function' && LIVE ? window.KudaReviews : null;
  const todayYmd = K.todayMsk();
  const plural = (n, one, few, many) => {
    const a = Math.abs(n) % 100, b = a % 10;
    return a > 10 && a < 20 ? many : b === 1 ? one : b >= 2 && b <= 4 ? few : many;
  };
  /* Вызов модуля, который не должен ломать страницу: ошибка внутри — значит, этой части просто нет */
  const safe = (fn, d) => { try { const v = fn(); return v == null ? d : v; } catch (e) { return d; } };
  /* После первой отрисовки: кадр + задача; в фоновой вкладке кадров нет — тогда по таймеру */
  function afterPaint(fn) {
    let done = false;
    const run = () => { if (!done) { done = true; fn(); } };
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => setTimeout(run, 0));
    setTimeout(run, 250);
  }

  /* Действующие промокоды заведений (assets/promos.js). Раздел и вкладка «Промокоды» — когда партнёров PROMO_MIN и больше,
     а значок 🎁 у места и сам код в его карточке — всегда.
     Промокод — реклама: без erid из ОРД и рекламодателя не показываем вовсе, а рядом с самим промокодом пишем
     «Реклама · рекламодатель · erid: …» (adLine) */
  const PROMO_MIN = 5;
  const str = v => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '');
  /* PROMOS_ALL — все действующие (значок 🎁 по id места), PROMOS — текущего города: раздел, вкладка, чип и легенда карты;
     PROMO_MIN считаем по городу. Город промокода — город его места */
  const PROMOS_ALL = (Array.isArray(window.KUDA_PROMOS) ? window.KUDA_PROMOS : []).filter(x => {
    const p = x && typeof x.place === 'string' && K.placeById(x.place);
    return p && !p.adult && (!x.until || x.until >= todayYmd) && str(x.title) && str(x.erid) && str(x.advertiser);
  });
  let PROMOS = [];
  const promoOf = id => PROMOS_ALL.find(x => x.place === id) || null;
  /* «Реклама · ООО «Ромашка», ИНН 7700000000 · erid: 2SDnje…» */
  const adText = x => {
    const inn = str(x.inn).replace(/\s+/g, '');
    return ['Реклама', str(x.advertiser) + (/^\d{10}(\d{2})?$/.test(inn) ? ', ИНН ' + inn : ''), 'erid: ' + str(x.erid)].join(' · ');
  };
  const adLine = x => `<small class="ad-mark">${esc(adText(x))}</small>`;
  const planPromo = plan => plan.stops.some(promoOf);
  /* Название сайта из config.js (site.name) — чтобы переименование было в одном месте */
  if (CFG.site && CFG.site.name) { const lg = $('.top .logo'); if (lg && lg.lastChild) lg.lastChild.textContent = CFG.site.name; }

  const ORDER = ['date', 'guys', 'girls'];
  /* Блок приглашения по режимам: что получится и кнопка */
  const HERO = {
    date: { hook: 'Приглашение с выбором', text: 'Отправь ссылку: место, день и время человек выберет сам из твоих вариантов.', cta: 'Создать приглашение', call: 'Позвать на свидание' },
    guys: { hook: 'Проголосуйте, куда идти', text: 'Кинь ссылку в чат: каждый отметит, куда и когда может.', cta: 'Собрать компанию', call: 'Позвать друзей' },
    girls: { hook: 'Проголосуйте, куда идти', text: 'Кинь ссылку в чат: каждая отметит, куда и когда может.', cta: 'Собрать подружек', call: 'Позвать подружек' },
  };

  let mode = new URLSearchParams(location.search).get('m');
  if (!ORDER.includes(mode)) {
    try { mode = localStorage.getItem('kuda-mode'); } catch (e) { /* приватный режим */ }
  }
  if (!ORDER.includes(mode)) mode = 'date';

  /* ---------- город: Москва или Петербург ----------
     Город: карточка из ссылки (?plan=, ?place=, ?event= — город самой карточки) → ?city= → localStorage 'kuda-city' → Москва.
     В адресе — ?city=spb, у Москвы параметра нет. Явный город из ссылки запоминаем — как выбор в переключателе */
  const CITY_IDS = Object.keys(K.CITIES);
  const isCity = c => typeof c === 'string' && CITY_IDS.includes(c);
  /* Тексты страницы, которых нет в K.CITIES: «по Москве», подпись каталога, округа или районы, сезонные плашки */
  const CITY_TXT = {
    msk: { po: 'по Москве', acc: 'Москву', okrs: 'Округа', okr: 'округ' },
    spb: { po: 'по Петербургу', acc: 'Петербург', okrs: 'Районы', okr: 'район' },
  };
  const QS0 = new URLSearchParams(location.search);
  /* Город карточки из адреса — в том же порядке, что OPENERS ниже (первый найденный параметр); нет карточки — '' */
  function linkCity(q) {
    for (const k of ['plan', 'place', 'quiz', 'event']) {
      const v = q.get(k);
      if (!v) continue;
      const x = k === 'plan' ? K.planById(v) : k === 'place' ? K.placeById(v) : k === 'event' && A ? K.eventById(v) : null;
      const c = x ? K.cityOf(k === 'place' ? Object.assign({ id: v }, x) : x) : '';
      return isCity(c) ? c : '';
    }
    return '';
  }
  const LINK_CITY = linkCity(QS0);
  let city = LINK_CITY || K.city();
  if (!isCity(city)) city = 'msk';
  // на странице каталог одного города (start.html → KUDA_BOOT): он и есть город страницы, даже если карточки из ссылки уже нет
  const BOOT_CITIES = window.KUDA_BOOT && Array.isArray(window.KUDA_BOOT.cities) ? window.KUDA_BOOT.cities.filter(isCity) : [];
  if (BOOT_CITIES.length === 1 && city !== BOOT_CITIES[0]) city = BOOT_CITIES[0];
  if (LINK_CITY || isCity(QS0.get('city'))) K.setCity(city);
  const cityConf = () => K.cityConf(city);
  const ctxt = k => (CITY_TXT[city] || CITY_TXT.msk)[k];
  /* «Переключить на Москву» / «на Петербург» */
  const toCity = c => 'Переключить на ' + ((CITY_TXT[c] || {}).acc || K.cityConf(c).name);
  /* Нужен ли ?city= в адресе: у Москвы — нет, если и хранилище говорит «Москва» (иначе K.city() вернул бы чужой город) */
  function cityParam() {
    if (city !== 'msk') return true;
    try { const s = localStorage.getItem('kuda-city'); return isCity(s) && s !== 'msk'; } catch (e) { return false; }
  }
  /* Город в текущем адресе — сразу, не дожидаясь syncUrl (он молчит, пока открыта карточка): афиша и другие модули
     читают город через K.city(), а он смотрит в адрес первым. Остальной адрес и запись истории не трогаем */
  function cityToUrl() {
    try {
      const q = new URLSearchParams(location.search);
      if (cityParam()) q.set('city', city); else q.delete('city');
      const qs = q.toString();
      if ((qs ? '?' + qs : '') !== location.search) history.replaceState(history.state, '', (qs ? '?' + qs : location.pathname) + location.hash);
    } catch (e) { /* file:// и песочницы */ }
  }
  cityToUrl();

  function toast(t) {
    const el = $('#toast');
    el.textContent = t;
    el.classList.remove('hidden');
    clearTimeout(el._t);
    el._t = setTimeout(() => el.classList.add('hidden'), 2400);
  }

  /* ---------- каталог: какие планы и места показываем ---------- */
  /* План в каталоге: все остановки на месте (не закрыты), сейчас его сезон (поле season) и он из текущего города.
     PLAN_OK, PLACES, PROMOS, OKRS — по городу: пересчитывает cityData() (при загрузке и при смене города) */
  let PLAN_OK = new Set();
  const modePlans = m => D.scenarios.filter(s => s.mode === (m || mode) && PLAN_OK.has(s.id));
  /* Тип места после названия: «ансамбль XVII века», «кафе в ГУМе» — строчной только первая буква, аббревиатуры («VR-арена») не трогаем */
  const kindLow = s => { const t = String(s || '').split(' · ')[0];
    return /^[A-ZА-ЯЁ]{2}/.test(t) ? t : t.charAt(0).toLowerCase() + t.slice(1); };
  const kindUp = s => String(s || '').split(' · ')[0];
  const hasTag = (p, t) => (p.tags || []).includes(t);
  function planMeta(plan) {
    const st = K.planStops(plan);
    const legs = [];
    for (let i = 1; i < st.length; i++) legs.push(K.walkMin(st[i - 1], st[i]));
    const price = st.length ? Math.max(...st.map(p => p.price || 1)) : 1;
    return { st, legs, price };
  }
  /* Цена плана — по самому дорогому месту (1–3), с кэшем: нужна фильтрам, квизу и «Удиви меня» */
  const PRICE = new Map();
  const planPrice = p => { if (!PRICE.has(p.id)) PRICE.set(p.id, planMeta(p).price); return PRICE.get(p.id); };

  /* ---------- бюджет на человека: 1 — до 1 500 ₽, 2 — до 3 000 ₽, 0 — любой (цена места 1–3, как в places.js) ---------- */
  const NB = ' ';
  const BUDGETS = [[1, `до 1${NB}500${NB}₽`], [2, `до 3${NB}000${NB}₽`], [0, 'любой']];
  let bud = 0;
  const budOk = (price, b) => { b = b == null ? bud : b; return !b || (price || 1) <= b; };
  /* Ориентир для карточки: на двоих (свидание) или на человека (компания) */
  const EST_PAIR = ['', `до 3${NB}000${NB}₽`, `3–6${NB}тыс.${NB}₽`, `от 6${NB}000${NB}₽`];
  const EST_ONE = ['', `до 1${NB}500${NB}₽`, `1${NB}500–3${NB}000${NB}₽`, `от 3${NB}000${NB}₽`];
  // «до 3 000 ₽ на двоих» / «бесплатно» — для карточек планов вместо «₽₽» (прогулки по паркам ничего не стоят)
  const freeWalk = K.freeWalk;
  const estText = (price, free, m = mode) => { const n = Math.max(1, Math.min(3, price || 1)); return free ? 'бесплатно' : m === 'date' ? EST_PAIR[n] + ' на двоих' : EST_ONE[n] + ' на человека'; };
  /* Строка фактов под названием: каждый факт — отдельный элемент, разделяет их отступ, а не точка */
  const facts = (list, cls) => { const xs = list.filter(Boolean); return xs.length ? `<span class="facts${cls ? ' ' + cls : ''}">${xs.map(x => `<span>${x}</span>`).join('')}</span>` : ''; };

  /* ---------- «Новое»: места и подборки, которые добавили за последние 30 дней (поле added) ---------- */
  const NEW_DAYS = 30;
  const isNew = x => { const a = x && x.added;
    return !!a && /^\d{4}-\d{2}-\d{2}$/.test(a) && a <= todayYmd && K.dayNum(todayYmd) - K.dayNum(a) <= NEW_DAYS; };
  /* новее — раньше; в один день — то, что дописано в каталог позже */
  const byNewest = list => list.map((x, i) => [x, i]).sort((a, b) => (a[0].added < b[0].added ? 1 : a[0].added > b[0].added ? -1 : b[1] - a[1])).map(x => x[0]);

  /* ---------- «Под крышей»: все остановки — в помещении (еда, кофе, бары, культура, развлечения, бани, книжные, компы),
     кроме парков, усадеб, катков и прочего под открытым небом ---------- */
  const INDOOR_CATS = ['food', 'coffee', 'bar', 'culture', 'fun', 'spa', 'books', 'pc'];
  // и петербургское под открытым небом: крыши, кораблики и катера, разводка мостов, форты, залив, пляжи, острова, фонтаны
  const OUT_KIND = /парк|сад|усадьб|набережн|бульвар|заповедник|заказник|смотров|каток|теплоход|канатн|открытым небом|монастыр|обител|некропол|стадион|квартал|автоквест|пейнтбол|конноспорт|петанк|архитектур|дизайн-завод|крыш|кораблик|катер|водн(ая|ые) прогулк|развод|форт|залив|пляж|остров|фонтан/i;
  function indoorPlace(p) {
    const c = K.catOf(p);
    if (!INDOOR_CATS.includes(c)) return false;
    if (c !== 'culture' && c !== 'fun') return true;   // ресторан «в парке» — всё равно под крышей
    const k = String(p.kind || '');
    return !OUT_KIND.test(k) || /аквапарк|крыт/i.test(k);
  }
  const INDOOR = new Map();
  const indoorPlan = p => { if (!INDOOR.has(p.id)) { const st = K.planStops(p); INDOOR.set(p.id, st.length > 0 && st.every(indoorPlace)); } return INDOOR.get(p.id); };

  /* Отрезок между остановками: пешком, а если план на транспорте (тег drive) или идти дольше получаса — «на транспорте» */
  /* «Успеть домой»: у вечерних и ночных планов — до скольки вход в метро, в Петербурге в навигацию — разводка мостов */
  function homeRiskHtml(plan, st) {
    if (!['закат', 'вечер', 'ночь'].includes(plan.when)) return '';
    const r = K.homeRisk(st, null, K.todayMsk(), K.cityOf(plan), plan.when);
    return r.length ? `<div class="home-risk">${r.map(x => `<p class="hr-${x.kind}">${esc(x.text)}</p>`).join('')}</div>` : '';
  }
  /* Главная Петербурга вечером в навигацию: «Мосты сегодня: первым разводят Дворцовый — около 1:10» */
  function renderBridges() {
    const box = $('#bridges');
    if (!box) return;
    const h = new Date(Date.now() + 3 * 3600e3).getUTCHours();
    const b = K.city() === 'spb' && h >= 20 ? K.bridgesToday(K.todayMsk()) : null;
    box.classList.toggle('hidden', !b);
    box.textContent = b ? `Мосты сегодня: первым разводят ${b.first} — около ${b.at}. Планируй, как вернуться домой` : '';
  }
  const legText = (min, plan) => hasTag(plan, 'drive') || min > 30 ? 'на транспорте' : `${min} мин пешком`;
  const priceTag = (n, free) => `<span class="price" title="${esc(free ? 'вход свободный' : K.priceHint(n))}">${free ? 'бесплатно' : K.priceText(n)}</span>`;

  /* Подсказки к планам и местам («Красиво осенью», «Для первого свидания»…) — в shared.js.
     Сезонные shared.js сам прячет вне срока; здесь — только фильтры и плашки на текущий сезон */
  const SEASON = K.seasonHints();
  const SEASON_LABEL = { halloween: 'Хэллоуин', newyear: 'Новый год', autumn: 'Осень' };
  const hasHint = (p, h) => K.planHints(p).includes(h);
  /* «Недорого» теперь — бюджет на человека (отдельный переключатель); старые ссылки ?f=cheap → ?b=1 */
  const FILTERS = [
    ['all', 'Все', () => true],
    ['saved', 'Сохранённые', p => T.isFav('plan:' + p.id)],
    ...SEASON.filter(h => SEASON_LABEL[h]).map(h => [h, SEASON_LABEL[h], p => hasHint(p, h)]),
    ['pc', 'Компы', p => hasTag(p, 'pc')],
    ['first', 'Первое свидание', p => hasHint(p, 'first')],
    ['rain', 'Под крышей', indoorPlan],
    ['day', 'Днём', p => ['утро', 'день'].includes(p.when)],
    ['eve', 'Вечером', p => ['закат', 'вечер', 'ночь'].includes(p.when)],
    ['active', 'Активно', p => hasTag(p, 'active')],
    ['culture', 'Культура', p => hasTag(p, 'culture')],
    ['view', 'С видом', p => hasTag(p, 'view')],
    ['new', 'Новое', isNew],
  ];
  let flt = 'all';

  /* ---------- каталог «Все места» ---------- */
  const PCATS = [['all', 'Все'], ['open', 'Открыто сейчас'], ['saved', 'Сохранённые'], ['new', 'Новое'], ['promo', 'С промокодом'], ['pc', 'Компы'],
    ...SEASON.filter(h => SEASON_LABEL[h]).map(h => [h, SEASON_LABEL[h]]),
    ['first', 'Для первого свидания'], ['photo', 'Для фото'], ['walk', 'Прогулки'], ['culture', 'Культура'], ['food', 'Рестораны'], ['michelin', 'Michelin'],
    ['coffee', 'Кофе'], ['bar', 'Бары'], ['fun', 'Развлечения'], ['spa', 'Бани и спа'], ['books', 'Книжные']];
  /* Округа Москвы или районы Петербурга (поле okr у места) — из K.CITIES[город].okrs, первым — «Вся Москва» / «Весь Петербург» */
  let OKRS = [], OKR_NAME = {};
  const MICH = { 2: 'Две звезды Michelin 2021', 1: 'Звезда Michelin 2021', bib: 'Bib Gourmand Michelin 2021', rec: 'В гиде Michelin 2021' };
  // места 18+ — на adult.html; закрытые (closed: true ставит assets/auto.js) — ни в каталоге, ни на карте, ни в «похожих»
  const placeOk = p => p && !p.adult && !p.closed && K.seasonOk(p);
  const PLACES_ALL = Object.entries(D.places).filter(([, p]) => placeOk(p)).map(([id, p]) => Object.assign({ id, c: K.catOf(p) }, p))
    .sort((a, b) => (!!b.ph - !!a.ph) || a.name.replace(/^[^A-Za-zА-Яа-яЁё0-9]+/, '').localeCompare(b.name.replace(/^[^A-Za-zА-Яа-яЁё0-9]+/, ''), 'ru'));
  PLACES_ALL.forEach(p => { p.city = K.cityOf(p); });
  let PLACES = [];
  /* Место в разделе каталога (чипы «Все места»): 'saved', 'new', 'promo', 'michelin', подсказка (🎃, 🍂, 💘…) или раздел (cat) */
  const inPcat = (id, p) => id === 'all' || (id === 'open' ? !!(safe(() => K.openState(p), null) || {}).open : id === 'michelin' ? !!p.mich : id === 'saved' ? T.isFav('place:' + p.id) : id === 'new' ? isNew(p)
    : id === 'promo' ? !!promoOf(p.id) : K.HINTS[id] ? K.placeHints(p).includes(id) : p.c === id);
  /* Разделы, где в городе есть хоть одно место (у Петербурга нет Michelin — нет и чипа) */
  let PCAT_HAS = new Set();
  /* Линия метро у станции (Петербург: цвет значка «М»); у Москвы линий в таблице нет — значок обычный */
  let LINE = new Map();
  /* Округа для «Где удобнее?» в квизе: у Москвы — девять округов без дальних (Химки, Зеленоград, Новая Москва, область),
     у Петербурга — все районы; только те, где есть места */
  const QZ_SKIP = ['khimki', 'zel', 'new', 'mo'];
  let QZ_OKRS = [];
  function cityData() {
    const conf = cityConf();
    PLAN_OK = new Set(D.scenarios.filter(s => s && Array.isArray(s.stops) && s.stops.length &&
      s.stops.every(id => K.placeById(id)) && K.seasonOk(s) && K.cityOf(s) === city).map(s => s.id));
    PLACES = PLACES_ALL.filter(p => p.city === city);
    PROMOS = PROMOS_ALL.filter(x => K.inCity(x.place, city));
    OKRS = [['all', conf.all]].concat(conf.okrs);
    OKR_NAME = Object.fromEntries(OKRS);
    const has = new Set(PLACES.map(p => p.okr));
    QZ_OKRS = conf.okrs.map(o => o[0]).filter(o => !QZ_SKIP.includes(o) && has.has(o));
    PCAT_HAS = new Set(PCATS.map(c => c[0]).filter(id => !['all', 'saved', 'new', 'promo'].includes(id) && PLACES.some(p => inPcat(id, p))));
    // «Открыто сейчас» — только если часы известны хотя бы у пятой части мест города (иначе фильтр почти пустой)
    if (PLACES.filter(p => p.oh).length < PLACES.length / 5) PCAT_HAS.delete('open');
    LINE = new Map(safe(() => G.stations(city), []).filter(x => x && x.line).map(x => [x.name, x.line]));
  }
  // сначала 6 мест, дальше — по 12 кнопкой «Показать ещё»: длинный список с порога пугает, а не помогает выбрать
  const PSTEP = 6, PMORE = 12;
  /* psort: '' — как обычно (с фото — выше), 'rating' — по сглаженной оценке гостей (только со своим сервером) */
  let pcat = 'all', pokr = 'all', pq = '', plimit = PSTEP, psort = '';
  /* «Рядом со мной»: координаты берём из браузера только по нажатию и никуда не отправляем. Точка — своя у каждого города (geo.js) */
  let near = null;
  const distText = m => m < 950 ? `${Math.max(100, Math.round(m / 50) * 50)} м` : `${(m / 1000).toFixed(m < 9950 ? 1 : 0).replace('.', ',')} км`;
  const norm = t => String(t || '').toLowerCase().replace(/ё/g, 'е');

  /* ---------- обложки: фото, а без фото — ровная плитка с линейной иконкой раздела (.cover в hub.css) ---------- */
  const noPh = (cls, cat) => `<span class="${cls} cover" aria-hidden="true">${K.catIcon(cat)}</span>`;
  const placeCat = p => (p ? p.c || K.catOf(p) : '');
  // план без фото — иконка первого места, которое не «поесть»: по нему план и узнают
  const planCat = st => placeCat(st.find(x => placeCat(x) !== 'food') || st[0]);
  /* Оценка гостей поверх фото: появляется, когда пришли рейтинги, и не сдвигает карточку */
  const planRate = plan => RV ? `<span class="card-rate" data-rate-plan="${esc(plan.id)}">${safe(() => RV.planBadge(plan), '')}</span>` : '';
  function planVisual(plan, st) {
    const ph = st.map(K.photo).filter((x, i, a) => x && a.findIndex(y => y && y.u === x.u) === i).slice(0, 3);
    if (ph.length) return `<span class="card-ph n${ph.length}">${ph.map(x => `<img src="${esc(ph.length < 3 ? x.s : x.t)}" alt="" loading="lazy" decoding="async">`).join('')}${planRate(plan)}${phBadge(st, 4)}</span>`;
    return noPh('card-ph', planCat(st)) + planRate(plan);
  }
  /* Значок оценки места в строке списка (короткий: «★ 4,6») */
  const placeRate = id => RV ? `<span class="pl-rate" data-rate-place="${esc(id)}">${safe(() => RV.badge(id, { short: true }), '')}</span>` : '';
  const emoTile = p => { const ph = K.photo(p);
    return ph ? `<span class="pl-emo ph" aria-hidden="true"><img src="${esc(ph.t)}" alt="" loading="lazy" decoding="async"></span>`
      : noPh('pl-emo', placeCat(p)); };
  /* Галерея места: главное фото и ещё несколько (assets/gallery.js). Листается пальцем, у каждого снимка своя подпись автора,
     сверху «2 / 5» и точки, на компьютере — стрелки; нажатие — во весь экран (showPhotos) */
  const GALS = new Map();
  let galN = 0;
  function galleryHtml(list, alt, cls) {
    const gid = 'g' + (++galN), one = list.length < 2;
    GALS.set(gid, list);
    if (GALS.size > 60) GALS.delete(GALS.keys().next().value);
    return `<div class="gal ${cls}${one ? ' one' : ''}" data-gal="${gid}">
      <div class="gal-track"${one ? '' : ` tabindex="0" role="group" aria-roledescription="галерея" aria-label="${esc(alt)}: ${list.length} фото, листай вбок"`}>${list.map((x, i) =>
        `<figure class="gal-it"><button type="button" class="gal-zoom" data-zoom="${i}" aria-label="${one ? 'Фото' : `Фото ${i + 1} из ${list.length}`} крупно"><img src="${esc(x.s)}" alt="${i ? '' : esc(alt)}"${i ? ' loading="lazy"' : ''} decoding="async"></button><figcaption>${K.photoCredit(x)}</figcaption></figure>`).join('')}</div>
      ${one ? '' : `<div class="gal-ui" aria-hidden="true"><span class="gal-n">1 / ${list.length}</span><span class="gal-dots">${list.map((_, i) => `<i${i ? '' : ' class="on"'}></i>`).join('')}</span></div>
      <button type="button" class="gal-nav prev" data-gal-go="-1" aria-label="Предыдущее фото" hidden>${I('arrow')}</button><button type="button" class="gal-nav next" data-gal-go="1" aria-label="Следующее фото">${I('arrow')}</button>`}
    </div>`;
  }
  const placePhotos = p => (K.photos ? K.photos(p) : [K.photo(p)].filter(Boolean));
  /* сколько фото внутри плана (главные и галереи остановок, без повторов) — значок «📷 N» на карточке: выбирают глазами */
  const phCount = st => new Set(st.flatMap(x => placePhotos(x)).map(x => x && x.u).filter(Boolean)).size;
  const phBadge = (st, min = 3) => { const n = phCount(st); return n >= min ? `<span class="ph-cnt" aria-label="${n} фото внутри">${I('photo')}${n}</span>` : ''; };
  const heroPh = (p, alt) => galleryHtml(placePhotos(p), alt, 'hero-ph');
  // какой снимок сейчас на экране — ближайший к левому краю ленты
  const galIdx = tr => { let best = 0, d = 1e9; [...tr.children].forEach((k, i) => { const x = Math.abs(k.offsetLeft - tr.scrollLeft); if (x < d) { d = x; best = i; } }); return best; };
  function galSync(g) {
    const tr = $('.gal-track', g);
    if (!tr) return;
    const n = tr.children.length, i = galIdx(tr), c = $('.gal-n', g), pv = $('.gal-nav.prev', g), nx = $('.gal-nav.next', g);
    if (c) c.textContent = `${i + 1} / ${n}`;
    $$('.gal-dots i', g).forEach((d, k) => d.classList.toggle('on', k === i));
    if (pv) pv.hidden = i === 0;
    if (nx) nx.hidden = i === n - 1;
  }
  // scroll не всплывает — ловим на погружении, пересчёт — раз в кадр
  document.addEventListener('scroll', e => {
    const t = e.target;
    if (!t || !t.classList || !t.classList.contains('gal-track')) return;
    cancelAnimationFrame(t._gr); t._gr = requestAnimationFrame(() => galSync(t.parentElement));
  }, true);
  document.addEventListener('click', e => {
    const go = e.target.closest('[data-gal-go]');
    if (go) {
      // шаг — расстояние между соседними снимками; scrollBy складывается и с ещё идущей прокруткой (быстрые клики не теряются)
      const tr = $('.gal-track', go.closest('.gal')), kids = tr ? [...tr.children] : [];
      const step = kids.length > 1 ? kids[1].offsetLeft - kids[0].offsetLeft : (tr ? tr.clientWidth : 0);
      if (step) tr.scrollBy({ left: step * +go.dataset.galGo, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
      return;
    }
    const z = e.target.closest('[data-zoom]'), g = z && z.closest('.gal');
    if (g && GALS.has(g.dataset.gal)) showPhotos(GALS.get(g.dataset.gal), +z.dataset.zoom, z);
  });

  // город — и в конструктор: его выбор мест откроется на том же городе (без ?city= — Москва или город из хранилища)
  const createUrlQ = (q, m = mode) => `create.html?mode=${m}&${q}` + (cityParam() ? '&city=' + city : '');
  const createUrl = (m, planId) => `create.html?mode=${m}` + (planId ? `&plan=${encodeURIComponent(planId)}` : '') + (cityParam() ? '&city=' + city : '');
  /* Демо-приглашение для каждого режима и города: открывается как превью — ничего не отправляется.
     Ссылки собираем заранее, при загрузке: пока ссылки нет, кнопка неактивна (раньше ранний тап открывал копию главной) */
  const DEMO_URL = {}, DEMO_P = {};
  function demoUrl(m) {
    const key = city + ':' + m;
    if (!DEMO_P[key]) {
      const inv = m === 'date' ? {} : { mode: m, theme: K.MODES[m].theme, opts: modePlans(m).slice(0, 3).map(s => ({ plan: s.id })) };
      DEMO_P[key] = K.encodeInvite(inv).then(code => (DEMO_URL[key] = 'index.html#' + code + '&p=1')).catch(() => '');
    }
    return DEMO_P[key];
  }

  /* ---------- адрес страницы: режим и фильтры в строке браузера, чтобы ссылку можно было переслать ---------- */
  const OWN_PARAMS = ['m', 'city', 'f', 'b', 'cat', 'okr', 'tab', 'place', 'plan', 'event', 'quiz', 'col', 'list', 't', 'q', 'profile'];
  function baseQuery() {
    const q = new URLSearchParams();
    q.set('m', mode);
    if (cityParam()) q.set('city', city);   // округ без города не имеет смысла: okr — после city
    if (flt !== 'all' && flt !== 'saved') q.set('f', flt);
    if (bud) q.set('b', String(bud));
    if (pcat !== 'all' && pcat !== 'saved') q.set('cat', pcat);
    if (pokr !== 'all') q.set('okr', pokr);
    // чужие параметры (utm_*, from, event…) не теряем
    new URLSearchParams(location.search).forEach((v, k) => { if (!OWN_PARAMS.includes(k) && !q.has(k)) q.set(k, v); });
    return q.toString();
  }
  /* Пока открыта карточка, текущая запись истории — её; адрес страницы обновится после закрытия.
     clean — запись больше не считается записью карточки (её карточку открыть не удалось) */
  function syncUrl(clean) {
    if (SH.isOpen()) return;
    // якорь #reviews нужен только при открытии (карточка места сразу на отзывах) — в адресе страницы его не оставляем
    const h = location.hash === '#reviews' ? '' : location.hash;
    try { history.replaceState(clean ? null : history.state, '', '?' + baseQuery() + h); } catch (e) { /* file:// и песочницы */ }
  }
  // данные Telegram после # оставляем, пока их не прочла его библиотека: без них она решит, что открыта в браузере. Убирает их tgapp.js
  const sheetUrl = q => '?' + baseQuery() + '&' + q + (/tgWebApp/.test(location.hash) ? location.hash : '');
  /* Ссылка на место или план: start.html?m=guys&place=roku — открывается сразу с карточкой (и в городе карточки) */
  const shareUrl = q => location.origin + location.pathname + '?m=' + mode + (city !== 'msk' ? '&city=' + city : '') + '&' + q;

  /* ---------- шторка ---------- */
  const SH = K.sheet($('#sheetBg'), $('#sheet'), {
    // вызывается, когда история уже вернулась назад: «Для тебя» учится на открытиях и сохранениях — обновляем;
    // адрес страницы — снова режим и фильтры; отложенная плашка про аналитику — теперь
    onClose: () => {
      $$('.lightbox').forEach(x => x.remove());   // фото крупно открывали из карточки — закрылась карточка, закрываем и его
      renderForYou(); syncUrl(); if (!T.consent() && consentDue) showConsent();
    },
    // «Вперёд» после «Назад» на запись карточки: шторка закрыта — открываем ту же карточку на этой же записи
    onForward: () => { if (!openFromQuery(new URLSearchParams(location.search), { adopt: true })) syncUrl(true); },
  });
  /* openSheet(html, { onClose, kind, id, url, label, adopt }) → { el, close } */
  function openSheet(html, o) {
    o = o || {};
    const r = SH.open(html, o);
    const ds = $('#sheet').dataset;
    ds.kind = o.kind || '';
    ds.id = o.id || '';
    return r;
  }
  const closeSheet = then => SH.close(then);

  /* ---------- режимы и герой ---------- */
  function renderHero() {
    const h = HERO[mode], url = DEMO_URL[city + ':' + mode], m = mode, c = city;
    $('#heroMode').innerHTML = `
      <p class="hero-hook"><b>${esc(h.hook)}</b>${esc(h.text)}</p>
      <div class="hero-actions">
        <a class="btn primary" href="${createUrl(mode)}">${h.cta}</a>
        <a class="btn ghost demo" ${url ? `href="${esc(url)}"` : 'aria-disabled="true"'} target="_blank" rel="noopener">Пример</a>
      </div>`;
    if (!url) demoUrl(m).then(u => {
      const a = $('#heroMode .demo');
      if (!u || m !== mode || c !== city || !a) return;
      a.href = u;
      a.removeAttribute('aria-disabled');
    });
  }
  /* Числа в тексте страницы — из каталога, чтобы не устаревали */
  const MONTH_IN = ['январе', 'феврале', 'марте', 'апреле', 'мае', 'июне', 'июле', 'августе', 'сентябре', 'октябре', 'ноябре', 'декабре'];
  /* Текст в элемент, если он есть на странице (старая копия start.html из кэша не должна ломать скрипт) */
  const setText = (sel, t) => { const el = $(sel); if (el) el.textContent = t; };
  const setHtml = (sel, h) => { const el = $(sel); if (el) el.innerHTML = h; };
  /* «960+» — с округлением вниз до десятков, когда мест 20 и больше */
  const roundN = n => (n >= 20 ? Math.floor(n / 10) * 10 : n);
  function renderCounts() {
    // планов — с округлением, как мест («450+»): тогда текст совпадает с start.html и строки героя не перескакивают
    const np = PLAN_OK.size, rp = roundN(np);
    setText('#planCount', `${np >= 20 ? rp + '+' : np} ${plural(rp, 'готовый план', 'готовых плана', 'готовых планов')}`);
    const n = PLACES.length, round = roundN(n), txt = n >= 20 ? round + '+' : String(n);
    // в ответе «В каких городах?» — все города вместе
    // только когда на странице оба каталога (start.html грузит свой город) — иначе остаётся число из start.html
    const na = PLACES_ALL.length;
    if (!window.KUDA_BOOT || (window.KUDA_BOOT.cities || []).length > 1) setText('#faqPlaces', na >= 20 ? roundN(na) + '+' : String(na));
  }
  /* В start.html — честные тексты для сайта без своего сервера: голоса живут в ссылках.
     Со своим сервером меняем их на обещания общего итога и хранения на сервере */
  function applyLiveCopy() {
    const tg = !!(CFG.telegram && CFG.telegram.relayUrl);
    const tgLine = tg ? ' По желанию можно включить уведомления в Telegram — это необязательно.' : '';
    if (!LIVE) {
      const fa = $('#faqAnswer');
      if (fa && tg) fa.insertAdjacentText('beforeend', tgLine);
      return;
    }
    setText('#heroSubEnd', 'Кинь ссылку в чат — все проголосуют, итог увидит каждый.');
    setHtml('#faqAnswer', 'Ответ появится в <a href="invites.html">«Моих приглашениях»</a> (значок в шапке), как только человек нажмёт «Отправить»: там видно, открыли ли приглашение, кто проголосовал и что ответили. ' +
      'Включи там уведомления — браузер сообщит о новом ответе, пока страница открыта.' + tgLine);
    setText('#faqGroup', 'Выбери «Друзья» или «Подружки», отметь подходящие планы и кинь ссылку в общий чат. Каждый отметит, куда и в какие дни может, — ' +
      'итог у всех одинаковый и обновляется сам. При ничьей поможет колесо.');
    setHtml('#faqStore', 'Голоса и ответы на приглашения хранятся на нашем сервере в России и удаляются через 90 дней. Отзывы о местах тоже хранятся там и видны на сайте. ' +
      'Всё остальное — имена, места и даты — живёт в самой ссылке и в твоём браузере. Аккаунт не нужен. Подробнее — в <a href="privacy.html">политике конфиденциальности</a>.');
  }

  /* ---------- готовые планы ---------- */
  /* Сезонные подборки на полке: Хэллоуин, Новый год, осень — только в свой срок */
  const SEASON_TILES = { halloween: 'Хэллоуин', newyear: 'Новогоднее настроение', autumn: 'Куда пойти осенью', pc: 'Компы с друзьями' };
  /* Постоянная плашка: компы — только у пацанов, и первой */
  const PROMO_TILE = { guys: ['pc'] };
  function renderSeason(all) {
    const fnOf = id => (FILTERS.find(f => f[0] === id) || [])[2] || (p => hasHint(p, id));
    const promo = PROMO_TILE[mode] || [];
    const cols = colShelf();
    const covered = new Set(cols.map(x => x.col.filter).filter(Boolean));
    const ids = promo.concat(SEASON.filter(h => SEASON_TILES[h] && !promo.includes(h))).filter(h => !covered.has(h));
    const tiles = ids.map(h => [h, all.filter(fnOf(h))]).filter(x => x[1].length);
    const used = new Set();
    $('#season').innerHTML = tiles.map(([h, list]) => { const ph = freshPh(list.map(K.planPhoto), used);
      return `<button type="button" class="fy-card${flt === h ? ' on' : ''}" data-f="${h}" aria-pressed="${flt === h}">${ph ? `<span class="fy-ph"><img src="${esc(ph.t)}" alt="" loading="lazy" decoding="async"></span>` : noPh('fy-ph', planCat(K.planStops(list[0])))}<b>${SEASON_TILES[h]}</b><small>${list.length} ${plural(list.length, 'план', 'плана', 'планов')}</small></button>`; }).join('') + cols.map(x => colTile(x, used)).join('');
    $('#season').classList.toggle('hidden', !tiles.length && !cols.length);
  }

  /* ---------- картинка для чата и сторис (assets/share-card.js): план или подборка ---------- */
  const SC = window.KudaShareCard || null;
  const cardBtns = (kind, id) => (SC ? `<div class="card-row"><button type="button" class="link" data-card="${kind}" data-card-id="${esc(id)}" data-size="story">Картинка для сторис</button><button type="button" class="link" data-card="${kind}" data-card-id="${esc(id)}" data-size="square">Картинка для чата</button></div>` : '');
  const stopOf = p => ({ emoji: p.emoji, name: p.name, meta: [kindLow(p.kind), K.metroText(p.metro)].filter(Boolean).join(', '), lat: p.lat, lon: p.lon });
  async function shareCard(kind, id, size, btn) {
    if (!SC) return;
    let o = null;
    if (kind === 'plan') {
      const plan = K.planById(id);
      if (!plan) return;
      o = { title: plan.title, sub: [K.MODES[plan.mode] ? K.MODES[plan.mode].label : '', plan.when].filter(Boolean).join(', '), stops: K.planStops(plan).map(stopOf), url: shareUrl('plan=' + encodeURIComponent(id)), fileName: id };
    } else if (kind === 'col' && CO) {
      const col = CO.find(id);
      if (!col) return;
      const rows = CO.items(col, { city, mode });
      o = { title: col.emoji + ' ' + col.title, sub: CO.summary(rows), stops: rows.slice(0, 4).map(r => (r.kind === 'place' ? stopOf(r.x) : r.kind === 'plan' ? { emoji: r.x.emoji, name: r.x.title, meta: K.planStops(r.x).map(p => p.name).join(' → ') } : { emoji: r.x.emoji || '📅', name: r.x.title, meta: r.x.venue || '' })),
        url: shareUrl('col=' + encodeURIComponent(id)), fileName: id };
    }
    if (!o) return;
    Object.assign(o, { mode, size, city: cityConf().name, from: btn });
    if (btn) btn.disabled = true;
    const r = await SC.share(o);
    if (btn) btn.disabled = false;
    if (r === 'saved') toast('Картинка сохранена — отправь её в чат');
    else if (r === 'error') toast('Не получилось нарисовать картинку');
    T.ev('share_card', { kind, id, mode });
  }

  /* ---------- подборки (assets/collections.js + cols.js): полка над планами, шторка ?col= и свой список ?list= ---------- */
  const CO = window.KudaCols || null;
  const colShelf = () => (CO ? safe(() => CO.shelf({ city, mode, wet: !!wxHint(WX) }), []) : []).slice(0, 10);
  const itemPh = r => (r.kind === 'place' ? K.photo(r.x) : r.kind === 'plan' ? K.planPhoto(r.x) : K.evPhoto ? K.evPhoto(r.x) : null);
  const itemCat = r => (r.kind === 'place' ? placeCat(r.x) : r.kind === 'plan' ? planCat(K.planStops(r.x)) : r.x.cat);
  const freshPh = (list, used) => { const ph = list.find(p => p && !p.b && !used.has(p.u)) || list.find(p => p && !p.b); if (ph) used.add(ph.u); return ph; };
  const colTile = (x, used) => { const ph = freshPh(x.items.map(itemPh), used);
    return `<button type="button" class="fy-card" data-col="${esc(x.col.id)}">${ph ? `<span class="fy-ph"><img src="${esc(ph.t)}" alt="" loading="lazy" decoding="async"></span>` : noPh('fy-ph', itemCat(x.items[0]))}<b>${esc(x.col.title)}</b><small>${esc(CO.summary(x.items))}</small></button>`; };
  /* Пункт подборки в шторке — открывает свою карточку; слева — фото, если есть, иначе иконка раздела */
  const colIco = r => { const ph = itemPh(r); return ph ? `<span class="ce ph" aria-hidden="true"><img src="${esc(ph.t)}" alt="" loading="lazy" decoding="async"></span>` : noPh('ce', itemCat(r)); };
  function colRow(r) {
    const x = r.x;
    if (r.kind === 'place') return `<button type="button" class="col-it" data-open-place="${esc(r.id)}">${colIco(r)}<span><b>${esc(x.name)}</b>${facts([esc(kindUp(x.kind)), metroFact(x), freeWalk(x) ? 'бесплатно' : esc(K.priceText(x.price))])}</span></button>`;
    if (r.kind === 'plan') return `<button type="button" class="col-it" data-open-plan="${esc(r.id)}">${colIco(r)}<span><b>${esc(x.title)}</b><small>${esc(K.planStops(x).map(p => p.name).join(' → '))}</small></span></button>`;
    return `<button type="button" class="col-it" data-open-event="${esc(r.id)}">${colIco(r)}<span><b>${esc(x.title)}</b>${facts([esc(evWhen(x)), esc(x.venue || '')])}</span></button>`;
  }
  /* Шторка подборки: вступление, пункты (у 'trip' — по разделам), «Позвать по подборке» и «Поделиться» */
  function colSheet(o) {
    const { col, rows, call, share: sq, kind, id, url } = o;
    const live = new Set(rows.map(r => r.kind + ':' + r.id));
    const secs = col.sections && col.sections.length ? col.sections.map(sc => [sc.t, CO.items({ id: '', items: sc.items, city: CO.cityOf(col) || city }, { city, mode }).filter(r => live.has(r.kind + ':' + r.id))]).filter(x => x[1].length) : [];
    const body = secs.length ? secs.map(([t, rs]) => `<p class="k">${esc(t)}</p><div class="col-list">${rs.map(colRow).join('')}</div>`).join('')
      : `<div class="col-list">${rows.map(colRow).join('')}</div>`;
    openSheet(`
      <div class="ttl-row"><h3${kind === 'list' ? ' class="ym-hide-content"' : ''}>${esc(col.title)}</h3></div>
      ${col.lead ? `<p class="why">${esc(col.lead)}</p>` : ''}
      ${body}
      <div class="sheet-actions">
        <a class="btn primary wide" data-act="create" href="${esc(call)}">${o.callText || 'Позвать по подборке'}</a>
        <button type="button" class="btn ghost wide" data-share="${esc(sq)}"${kind === 'list' ? '' : ` data-title="${esc(col.title)}"`}>${I('share')}Поделиться</button>
        ${kind === 'col' ? cardBtns('col', id) : ''}
      </div>`, Object.assign({ kind, id, url }, o.so));
  }
  /* start.html?col=<id>: подборка этого города (иначе — её город); живых пунктов меньше 4 — подборки нет */
  function openCol(id, so) {
    if (!CO) return false;
    const col = CO.find(id);
    if (!col) return false;
    const c = CO.cityOf(col);
    if (c) ensureCity(c);
    const rows = CO.items(col, { city, mode });
    if (rows.length < CO.MIN) { toast('Эта подборка сейчас пустая — загляни позже'); return false; }
    colSheet({ col, rows, kind: 'col', id, url: sheetUrl('col=' + encodeURIComponent(id)), share: 'col=' + encodeURIComponent(id),
      call: createUrlQ('col=' + encodeURIComponent(id)), so });
    T.ev('open_col', { id, mode });
    return true;
  }
  /* start.html?list=<base64url id>&t=название — свой список из «Сохранённых»; без сервера */
  let listT = '';
  function openList(v, so) {
    if (!CO) return false;
    const ids = CO.decodeList(v);
    const c = CO.listCity(ids);
    if (!c) return false;
    ensureCity(c);
    // название — из адреса, с которым открыли страницу (syncUrl к этому моменту уже убрал t из строки)
    const t = CO.cleanTitle((so && so.t) || QS.get('t') || new URLSearchParams(location.search).get('t')) || 'Список мест';
    const rows = CO.items({ id: 'list', items: ids, city: c }, { city: c, mode });
    if (!rows.length) return false;
    // название списка бывает запросом из бота: в разметку (её у тестера записывает Вебвизор) не кладём — подставляем при нажатии
    listT = t;
    const q = 'list=' + v;
    colSheet({ col: { id: 'list', title: t, emoji: '🔖', lead: '' }, rows, kind: 'list', id: 'list', url: sheetUrl(q + '&t=' + encodeURIComponent(t)), share: q,
      call: createUrlQ(q), callText: mode === 'date' ? 'Позвать на свидание по списку' : 'Голосовать за эти места', so });
    return true;
  }
  /* «Поделиться списком» в «Сохранённых»: места этого города, до LIST_MAX */
  function shareSaved() {
    if (!CO) return;
    const ids = safe(() => T.favs(), []).map(String).filter(k => k.startsWith('place:')).map(k => k.slice(6)).filter(id => { const p = K.placeById(id); return p && placeOk(p) && K.cityOf(Object.assign({ id }, p)) === city; });
    const v = CO.encodeList(ids);
    if (!v) { toast('Сохрани хотя бы одно место этого города'); return; }
    share('Мои места', shareUrl('list=' + v + '&t=' + encodeURIComponent('Мои места')));
    T.ev('share', { kind: 'list', id: String(ids.length), mode });
  }
  function renderFilters(all, fe) {
    renderSeason(all);
    // «🔖 Сохранённые» — и когда сохранённые планы есть только в другом городе: в фильтре будет подсказка переключиться
    const avail = FILTERS.filter(([id, , fn]) => !(id === 'pc' && mode === 'date' && flt !== 'pc') && !(id === 'first' && mode !== 'date')).filter(([id, , fn]) => id === 'all' || all.some(fn) || (id === 'saved' && fe));
    if (!avail.some(([id]) => id === flt)) flt = 'all';
    $('#filters').innerHTML = avail.map(([id, label]) =>
      `<button type="button" data-f="${id}" class="${id === flt ? 'on' : ''}" aria-pressed="${id === flt}">${label}</button>`).join('');
    renderBudget('#budget', 'plans');
  }
  /* Бюджет на человека — один на планы и места: «до 1 500 ₽ · до 3 000 ₽ · любой» */
  function budgetSeg(where) {
    return `<span class="tools-l" id="bl-${where}">На человека</span><div class="seg" role="group" aria-labelledby="bl-${where}">${BUDGETS.map(([b, t]) =>
      `<button type="button" data-bud="${b}" data-bud-in="${where}" class="${b === bud ? 'on' : ''}" aria-pressed="${b === bud}">${t}</button>`).join('')}</div>`;
  }
  function renderBudget(sel, where, extra) {
    const box = $(sel);
    if (box) box.innerHTML = `<div class="tools-b">${budgetSeg(where)}</div>${extra || ''}`;
  }
  function setBudget(b, where) {
    b = [0, 1, 2].includes(+b) ? +b : 0;
    if (b === bud) return;
    bud = b; climit = CSTEP; plimit = PSTEP;
    renderCards();
    renderPlaces();
    syncUrl();
    T.ev('budget', { v: String(b), kind: where });
  }
  // планы — так же: 6 с порога, дальше по 12
  const CSTEP = 6, CMORE = 12;
  let climit = CSTEP;
  /* Лента «Новые планы» — среди карточек после NEW_AT-й, когда фильтр «Все» */
  const NEW_AT = 4, RAIL_N = 12;
  function newPlansRail(all) {
    const fresh = byNewest(all.filter(p => isNew(p) && budOk(planPrice(p))));
    if (fresh.length < 3) return '';
    return `<section class="feed-rail" aria-labelledby="npTitle">
      <div class="feed-head"><h3 id="npTitle">Новые планы</h3><button type="button" class="mini" data-f-new>Все новые</button></div>
      <div class="rail">${fresh.slice(0, RAIL_N).map(p => { const { st } = planMeta(p); const ph = K.planPhoto(p);
        return `<button type="button" class="fy-card" data-plan="${esc(p.id)}">
          ${ph ? `<span class="fy-ph"><img src="${esc(ph.t)}" alt="" loading="lazy" decoding="async"></span>` : noPh('fy-ph', planCat(st))}
          <b>${esc(p.title)}</b><small>${esc(st.map(x => x.name).join(' → '))}</small></button>`; }).join('')}</div>
    </section>`;
  }
  /* Значок «М» у станции: у Петербурга — цвет линии (LINE), у Москвы — обычный красный */
  const metroBadge = name => `<span class="metro${LINE.get(name) ? ' l' + LINE.get(name) : ''}" aria-hidden="true">М</span>`;
  const metroFact = p => (!p ? '' : K.isMetro(p.metro) ? metroBadge(p.metro) + esc(p.metro) : esc(K.metroText(p.metro)));
  function renderCards() {
    const all = modePlans(), fe = favElsewhere('plan');
    renderFilters(all, fe);
    const fn = (FILTERS.find(f => f[0] === flt) || FILTERS[0])[2];
    // в сезон — подборки про Хэллоуин, Новый год и осень, потом планы с фото, порядок внутри групп — как в подборке
    const inSeason = p => (p.tags || []).some(t => SEASON.includes(t));
    let plans = all.filter(p => fn(p) && budOk(planPrice(p))).map((p, i) => [p, i]).sort((a, b) => (inSeason(b[0]) - inSeason(a[0])) || (!!K.planPhoto(b[0]) - !!K.planPhoto(a[0])) || a[1] - b[1]).map(x => x[0]);
    if (PK && plans.length > 1) {
      // одинаково для всех в этот момент: без вкуса и модели «Для тебя» (так обещает rules.html)
      const sc = new Map(safe(() => PK.plans({}, pickCtx({ plans, limit: plans.length, diverse: false, anyMode: false, taste: null, learned: null })), []).map((r, i) => [r.plan.id, i]));
      if (sc.size === plans.length) plans = plans.slice().sort((a, b) => sc.get(a.id) - sc.get(b.id));
    }
    const rest = plans.length - Math.min(climit, plans.length);
    $('#cmore').classList.toggle('hidden', rest <= 0);
    $('#cmore').textContent = `Показать ещё ${Math.min(rest, CMORE)} из ${rest}`;
    const rail = flt === 'all' && plans.length > NEW_AT ? newPlansRail(all) : '';
    const html = plans.slice(0, climit).map((p, i) => {
      const { st, price } = planMeta(p);
      return `<button type="button" class="card" data-plan="${esc(p.id)}">
        ${planVisual(p, st)}
        <span class="ttl">${esc(p.title)}</span>
        <span class="card-l">${esc(st.length > 1 ? st.map(x => x.name).join(' → ') : kindLow(st[0].kind))}</span>
        ${facts([esc(estText(price, st.every(freeWalk))), metroFact(st[0]), p.when === 'вечер' ? '' : esc(p.when), planPromo(p) && '<span class="promo-tag">промокод</span>'])}
      </button>` + (i === NEW_AT - 1 ? rail : '');
    });
    const hint = flt === 'saved' ? favHint('plan', fe) : '';
    $('#cards').innerHTML = (html.join('') || (hint && !plans.length ? '' : `<p class="pl-empty">${bud ? 'В этом бюджете таких планов нет — попробуй «любой» или другой фильтр.' : 'Таких планов пока нет — попробуй другой фильтр.'}</p>`)) + hint;
    watchCards();
    renderBridges();
  }

  /* ---------- список мест: только список — карты на сайте нет (убрали по решению автора) ----------
     «Рядом со мной» работает по геопозиции и станциям метро; «Как добраться» и «Яндекс Карты» у мест — внешние ссылки. */
  let PLIST = [];
  /* старые ссылки ?tab=map открывают список мест */
  function setView() { syncTabs(); }

  /* ---------- список мест ---------- */
  /* Часы работы (поле oh): строка в карточке и короткий бейдж в списке; без часов — пусто, как раньше */
  const ohBadge = p => { const st = safe(() => K.openState(p), null); return !st ? '' : st.open ? `<span class="oh on">${st.allDay ? 'круглосуточно' : (st.ny ? 'обычно до ' : 'до ') + esc(st.until)}</span>` : `<span class="oh off">${st.ny ? 'обычно закрыто' : 'закрыто'}</span>`; };
  /* В плане у закрытого места важно, когда оно откроется */
  const ohFact = p => { const st = safe(() => K.openState(p), null), t = st && !st.open ? K.openText(st) : ''; return t ? `<span class="oh off">${esc(t.charAt(0).toLowerCase() + t.slice(1))}</span>` : ohBadge(p); };
  const isoWk = ms => { const d = new Date(ms + 3 * 3600e3); const wd = d.getUTCDay() || 7; d.setUTCDate(d.getUTCDate() + 4 - wd); const y = d.getUTCFullYear(); return y + '-W' + String(Math.ceil(((d - Date.UTC(y, 0, 1)) / 864e5 + 1) / 7)).padStart(2, '0'); };
  const buzzOn = p => !!p && typeof p.buzz === 'string' && [isoWk(Date.now()), isoWk(Date.now() - 7 * 864e5)].includes(p.buzz);
  const favBtn = key => { const on = T.isFav(key);
    return `<button type="button" class="fav${on ? ' on' : ''}" data-fav="${esc(key)}" aria-pressed="${on}" title="${on ? 'Убрать из сохранённых' : 'Сохранить'}">${I('bookmark')}<span>${on ? 'Сохранено' : 'Сохранить'}</span></button>`; };
  /* «до 31 декабря» (год — только если не текущий) */
  const untilText = ymd => { const d = K.parseYmd(ymd); if (!d) return ymd;
    return new Intl.DateTimeFormat('ru-RU', ymd.slice(0, 4) === todayYmd.slice(0, 4) ? { day: 'numeric', month: 'long' } : { day: 'numeric', month: 'long', year: 'numeric' }).format(d); };
  const promoBox = x => x ? `<div class="promo-box"><span class="pb-ic" aria-hidden="true">${I('gift')}</span><div><b>${esc(x.title)}</b>
      ${x.code ? `<button type="button" class="pb-code" data-code="${esc(x.code)}" aria-label="Скопировать промокод ${esc(x.code)}">${esc(x.code)} ${I('copy')}</button>` : ''}
      ${x.terms ? `<small>${esc(x.terms)}</small>` : ''}${x.until ? `<small>Действует до ${esc(untilText(x.until))}</small>` : ''}${adLine(x)}</div></div>` : '';
  /* Место в Яндекс Картах: там фото, часы и отзывы. Текст ссылки — «Яндекс Карты» или сам адрес */
  const yaLink = (p, t) => `<a class="ya-link" data-act="yandex" href="${K.mapUrl(p)}" target="_blank" rel="noopener">${esc(t)}${I('ext')}<span class="vh"> — ${t === p.addr ? 'открыть в Яндекс Картах' : 'фото, часы и отзывы, откроется в новой вкладке'}</span></a>`;
  /* «Место закрылось или есть ошибка?»: со своим сервером — форма прямо в карточке, без него — почта или чат поддержки из config.js */
  const REPORT = { place: 'Место закрылось или есть ошибка? Сообщи нам', plan: 'План устарел или есть ошибка? Сообщи нам' };
  function reportBox(kind, id, title) {
    const text = REPORT[kind] || REPORT.place;
    if (LIVE && typeof API.fix === 'function') {
      return `<details class="report-box"><summary>${I('flag')}${text}</summary>
        <form data-fix="${esc(id)}" data-fix-kind="${kind}" data-fix-title="${esc(title)}">
          <textarea name="text" maxlength="900" required aria-label="Что не так" aria-describedby="fixErr" placeholder="${kind === 'plan' ? 'Что не так? Например: одно из мест закрылось' : 'Что не так? Например: закрылось, переехало, другие часы'}"></textarea>
          <p class="fix-err" id="fixErr" data-fix-err role="alert"></p>
          <button type="submit" class="btn ghost wide">${I('send')}Отправить</button>
          <p class="muted">Без имени и контактов — уйдёт только этот текст.</p>
        </form></details>`;
    }
    // почта — первой: Telegram в России работает с перебоями
    const sup = CFG.support || {};
    if (sup.email) return `<a class="report" href="mailto:${esc(sup.email)}?subject=${encodeURIComponent('Ошибка: ' + id)}">${I('flag')}${text}</a>`;
    if (sup.telegram) return `<a class="report" href="https://t.me/${encodeURIComponent(sup.telegram)}?start=fix_${encodeURIComponent(id).slice(0, 56)}" target="_blank" rel="noopener">${I('flag')}${text}</a>`;
    return '';
  }
  /* Сортировка «По рейтингу» — когда хоть у одного места есть оценки гостей */
  const hasRatings = () => !!RV && PLACES.some(p => safe(() => RV.rating(p.id), null));
  /* Лента «Новые места» — в списке после NEWP_AT-го места, пока человек просто листает каталог */
  const NEWP_AT = 6;
  function newPlacesRail(pool) {
    const fresh = byNewest(pool.filter(isNew));
    if (fresh.length < 3) return '';
    return `<section class="feed-rail" aria-labelledby="nplTitle">
      <div class="feed-head"><h3 id="nplTitle">Новые места</h3><button type="button" class="mini" data-pc-new>Все новые</button></div>
      <div class="rail">${fresh.slice(0, RAIL_N).map(p => { const ph = K.photo(p);
        return `<button type="button" class="fy-card" data-pid="${esc(p.id)}">
          ${ph ? `<span class="fy-ph"><img src="${esc(ph.t)}" alt="" loading="lazy" decoding="async"></span>` : noPh('fy-ph', placeCat(p))}
          <b>${esc(p.name)}</b><small>${esc(kindUp(p.kind))}</small></button>`; }).join('')}</div>
    </section>`;
  }
  /* Под фильтрами мест: бюджет на человека и «По рейтингу» */
  function renderPTools(rated) {
    if (rated === undefined) rated = hasRatings();
    renderBudget('#ptools', 'places', rated ? `<button type="button" class="mini sort${psort === 'rating' ? ' on' : ''}" data-psort aria-pressed="${psort === 'rating'}"><span class="rv-st" aria-hidden="true">★</span>По рейтингу</button>` : '');
  }
  /* Сохранённое (🔖) в другом городе: { c, n } — город, где его больше, и сколько; нет — null.
     kind: 'place' | 'plan' (планы — только текущего режима: их и покажет «Сохранённые» после переключения) */
  function favElsewhere(kind) {
    const by = {};
    safe(() => T.favs(), []).forEach(key => {
      const i = String(key).indexOf(':');
      if (i < 0 || key.slice(0, i) !== kind) return;
      const id = key.slice(i + 1), x = kind === 'place' ? K.placeById(id) : K.planById(id);
      if (!x || (kind === 'place' ? !placeOk(x) : x.single || x.mode !== mode)) return;
      const c = K.cityOf(kind === 'place' ? Object.assign({ id }, x) : x);
      if (c !== city && isCity(c)) by[c] = (by[c] || 0) + 1;
    });
    const c = Object.keys(by).sort((a, b) => by[b] - by[a])[0];
    return c ? { c, n: by[c] } : null;
  }
  /* «Ещё 3 сохранённых места в Петербурге · Переключить» — сохранённое из другого города не прячем молча */
  function favHint(kind, fe) {
    if (!fe) return '';
    const cf = K.cityConf(fe.c), n = fe.n;
    const what = kind === 'place' ? plural(n, 'сохранённое место', 'сохранённых места', 'сохранённых мест') : plural(n, 'сохранённый план', 'сохранённых плана', 'сохранённых планов');
    return `<p class="city-hint">Ещё ${n} ${what} ${esc(cf.in)} <button type="button" class="link" data-city-go="${fe.c}" data-city-for="${kind}">${esc(toCity(fe.c))}</button></p>`;
  }
  function renderPlaces() {
    const q = norm(pq).trim();
    const inCat = p => inPcat(pcat, p);
    // компьютерные клубы в «Все» и «Новое» — только у пацанов (иначе «рядом со мной» на окраине — сплошь компы); в поиске и в «🎮 Компы» — всегда
    const pcHidden = (pcat === 'all' || pcat === 'new') && mode !== 'guys' && !q;
    const inQ = p => !q || norm(p.name + ' ' + p.kind + ' ' + p.metro + ' ' + p.addr + ' ' + (OKR_NAME[p.okr] || '')).includes(q);
    const base = PLACES.filter(p => inCat(p) && inQ(p) && !(pcHidden && p.c === 'pc') && budOk(p.price));
    let list = base.filter(p => pokr === 'all' || p.okr === pokr);
    if (near) list = list.map(p => [p, K.distM(near, p)]).sort((a, b) => a[1] - b[1]).map(([p, d]) => Object.assign({}, p, { dist: d }));
    const rated = hasRatings();
    if (psort === 'rating' && !rated) psort = '';
    // по рейтингу: сглаженная оценка (у мест без отзывов — средняя), при равенстве — прежний порядок (с фото или ближе)
    if (psort === 'rating') list = list.map((p, i) => [p, safe(() => +RV.score(p.id), 0) || 0, i]).sort((a, b) => (b[1] - a[1]) || a[2] - b[2]).map(x => x[0]);
    // в обычном порядке закрытые сейчас — после открытых: первым на глаза не должен попадаться «закрыто»
    else if (!near) { const shut = p => { const o = K.openState(p); return !!o && !o.open; }; list = list.filter(p => !shut(p)).concat(list.filter(shut)); }
    const hasSaved = PLACES.some(p => T.isFav('place:' + p.id));
    const hasNew = PLACES.some(isNew);
    // сохранённые в другом городе: чип «🔖 Сохранённые» есть, а в нём — подсказка переключиться
    const fe = favElsewhere('place');
    // разделы без мест в этом городе не показываем (у Петербурга нет Michelin)
    $('#pfilters').innerHTML = PCATS.filter(([id]) => id === pcat || id === 'all' || (id === 'saved' ? hasSaved || !!fe : id === 'new' ? hasNew : id === 'promo' ? PROMOS.length
      : id === 'first' ? mode === 'date' && PCAT_HAS.has(id) : PCAT_HAS.has(id))).map(([id, label]) =>
      `<button type="button" data-pc="${id}" class="${id === pcat ? 'on' : ''}" aria-pressed="${id === pcat}">${label}</button>`).join('');
    renderPTools(rated);
    const cnt = {};
    base.forEach(p => { cnt[p.okr] = (cnt[p.okr] || 0) + 1; });
    const nl = near ? esc(near.label || 'Рядом') : '';
    $('#pokrs').setAttribute('aria-label', ctxt('okrs'));
    $('#pokrs').innerHTML = (near ? `<button type="button" data-near class="near on" aria-pressed="true" aria-label="Рядом: ${nl}. Нажми, чтобы сбросить">${nl} <span aria-hidden="true">✕</span></button>`
      : '<button type="button" data-near class="near" aria-pressed="false">Рядом со мной</button>') + OKRS.filter(([id]) => id === 'all' || cnt[id] || id === pokr).map(([id, label]) =>
      `<button type="button" data-po="${id}" class="${id === pokr ? 'on' : ''}" aria-pressed="${id === pokr}">${label}<span class="n">${id === 'all' ? base.length : (cnt[id] || 0)}</span></button>`).join('');
    PLIST = list;
    // название обрезается многоточием, а значки Michelin и промокода стоят отдельно и не съедают его;
    // в подписи метро — первым: его чаще всего ищут глазами, и на узком экране оно не должно обрезаться
    // «Новые места» — только когда человек просто листает весь каталог
    const rail = pcat === 'all' && !q && !near && pokr === 'all' && !psort && list.length > NEWP_AT ? newPlacesRail(base) : '';
    $('#plist').innerHTML = list.length ? list.slice(0, plimit).map((p, i) => `
      <button type="button" class="pl-item${promoOf(p.id) ? ' has-promo' : ''}" data-pid="${esc(p.id)}">
        ${emoTile(p)}
        <span class="pl-main"><span class="pl-name"><span class="nm">${esc(p.name)}</span>${p.mich ? '<span class="mich" title="' + MICH[p.mich] + '">M</span>' : ''}${promoOf(p.id) ? '<span class="promo-tag" title="Есть промокод">промокод</span>' : ''}${placeRate(p.id)}</span>
          <span class="pl-sub">${esc(kindUp(p.kind))}</span>
          ${facts([p.dist != null ? `<b class="dist">${distText(p.dist)}</b>` : metroFact(p), priceTag(p.price, freeWalk(p)), ohBadge(p)])}</span>
      </button>` + (i === NEWP_AT - 1 ? rail : '')).join('') + (pcat === 'saved' ? favHint('place', fe) + (CO ? '<button type="button" class="mini share-list" data-share-list>Поделиться списком</button>' : '') : '')
      : pcat === 'saved' ? (fe ? favHint('place', fe) : '<p class="pl-empty">Здесь появятся места, которые ты сохранишь в карточке.</p>')
      : bud ? '<p class="pl-empty">В этом бюджете ничего не нашлось — попробуй «любой» или другую категорию.</p>'
      : '<p class="pl-empty">Ничего не нашлось. Попробуй другое слово или категорию.</p>';
    const rest = list.length - Math.min(plimit, list.length);
    $('#pmore').classList.toggle('hidden', rest <= 0);
    $('#pmore').textContent = `Показать ещё ${Math.min(rest, PMORE)} из ${rest}`;
  }
  /* «Похожие рядом»: та же категория в пределах ~3 км, близкие признаки и то, что нравится человеку */
  function similarPlaces(id, n) {
    const p = PLACES.find(x => x.id === id);
    if (!p) return [];
    const fa = new Set(T.featsOf('place', id));
    return PLACES.filter(x => x.id !== id && x.c === p.c).map(x => {
      const d = K.distM(p, x);
      if (d > 3000) return null;
      const fb = T.featsOf('place', x.id), inter = fb.filter(f => fa.has(f)).length;
      return [x, inter / (fa.size + fb.length - inter || 1) + 0.15 * T.score('place', x.id) - d / 6000];
    }).filter(Boolean).sort((a, b) => b[1] - a[1]).slice(0, n).map(x => x[0]);
  }

  /* Низ карточки места и плана: сколько стоит и одно действие — закреплены, видны на любой глубине */
  const sheetCta = (price, href, m) => { const [, sum, per] = /^(.*?)(?: (на (?:двоих|человека)))?$/.exec(price);
    return `<div class="sheet-cta"><span><b>${esc(sum)}</b>${per ? ` <small>${esc(per)}</small>` : ''}</span><a class="btn primary" data-act="create" href="${href}">${(HERO[m] || HERO[mode]).call}</a></div>`; };

  /* ---------- карточка места ----------
     .sheet-slot — места для блоков, которые добавляются отдельно: data-slot="rating" (оценка под заголовком),
     "reviews" (отзывы), "events" (события в этом месте). Пустые слоты не видны. */
  /* so — параметры шторки (adopt: занять текущую запись истории) */
  /* Планы и подборки с этим местом — одной группой */
  const placeIn = (id, plans) => { const cols = CO ? safe(() => CO.ofPlace(id, { city, mode }), []).slice(0, 2) : [], head = plans.length ? (cols.length ? 'Планы и подборки' : 'Готовые планы') : 'Подборки';
    return plans.length + cols.length ? `<div class="in-plans"><p class="k">${head}</p>${plans.map(s => `<button type="button" class="chip" data-open-plan="${esc(s.id)}">${esc(s.title)}</button>`).join('')}${cols.map(c =>
      `<button type="button" class="chip" data-open-col="${esc(c.id)}">${esc(c.title)}</button>`).join('')}</div>` : ''; };
  /* Факты места парами «подпись — значение»: глаз находит часы или адрес, не читая остальное */
  const specs = p => { const st = safe(() => K.openState(p), null);
    const rows = [st ? ['Часы', `<span class="${st.open ? 'on' : 'off'}">${esc(K.openText(st))}</span>${st.ny || st.nyOpen ? '<span class="muted">В праздники может быть иначе</span>' : ''}`] : null,
      p.metro ? [K.isMetro(p.metro) ? 'Метро' : 'Станция', K.isMetro(p.metro) ? metroFact(p) : esc(p.metro.replace(/\s*\((?:ж\/д|МЦД[^)]*)\)$/, ''))] : null,
      p.addr ? ['Адрес', esc(p.addr)] : null, ['Отзывы', yaLink(p, 'Яндекс Карты')]].filter(Boolean);
    return `<dl class="specs">${rows.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>`; };
  function openPlace(id, so) {
    const p = K.placeById(id);
    if (!p || p.adult) return false;
    // место другого города (по ссылке) — сначала его город: «Похожие рядом», планы и округ — оттуда
    ensureCity(K.cityOf(Object.assign({ id }, p)));
    const similar = similarPlaces(id, 4);
    // планы только текущего режима: у чужих — другие кнопки и другой конструктор
    const inPlans = modePlans().filter(s => s.stops.includes(id));
    const ph = K.photo(p);
    openSheet(`
      ${ph ? heroPh(p, p.name) : ''}
      <div class="ttl-row"><h3>${esc(p.name)}</h3>${favBtn('place:' + id)}<p class="ttl-sub">${esc(kindUp(p.kind))}</p></div>
      ${p.mich ? `<p class="mich-line"><span class="mich">M</span>${MICH[p.mich]}</p>` : ''}
      ${buzzOn(p) ? '<p class="buzz-line">Обсуждают на этой неделе</p>' : ''}
      <div class="sheet-slot" data-slot="rating">${ratingLine('place', id)}</div>
      <p class="why">${esc(p.note)}</p>
      ${promoBox(promoOf(id))}
      ${specs(p)}
      <div class="sheet-slot" data-slot="events">${placeEvents(id)}</div>
      ${placeIn(id, inPlans)}
      ${similar.length ? `<div class="in-plans"><p class="k">Похожие рядом</p>${similar.map(x =>
        `<button type="button" class="chip" data-open-place="${esc(x.id)}">${esc(x.name)}</button>`).join('')}</div>` : ''}
      <div class="sheet-actions">
        <div class="row two">
          <a class="btn ghost" data-act="route" href="${K.routeUrl([p])}" target="_blank" rel="noopener">${I('route')}Как добраться</a>
          <button type="button" class="btn ghost" data-share="place=${encodeURIComponent(id)}" data-title="${esc(p.name)}">${I('share')}Поделиться</button>
        </div>
        ${p.tel || p.site ? `<div class="row two">${p.tel ? `<a class="btn ghost" data-act="call" href="${esc(K.telHref(p.tel))}">${I('phone')}Позвонить</a>` : ''}${p.site ? `<a class="btn ghost" data-act="site" href="${esc(p.site)}" target="_blank" rel="noopener nofollow">${I('globe')}Сайт</a>` : ''}</div>` : ''}
      </div>
      <div class="sheet-slot" data-slot="reviews"></div>
      ${reportBox('place', id, p.name)}
      ${sheetCta(estText(p.price, freeWalk(p)), createUrl(mode, 'p-' + id))}`, Object.assign({ kind: 'place', id, url: sheetUrl('place=' + encodeURIComponent(id)) }, so));
    T.ev('open_place', { kind: 'place', id, mode });
    mountReviews(id, p, so && so.reviews);
    return true;
  }
  /* «Отзывы гостей» в карточке места (assets/reviews.js) — со своим сервером; без него слот пустой и не виден.
     toReviews — карточку открыли кнопкой «Отзывы» из плана (плавно прокручиваем к отзывам)
     или 'land' — по ссылке start.html?place=…#reviews («Оцени место» из игры): сразу и держим, пока догружаются фото */
  function mountReviews(id, p, toReviews) {
    const slot = $('#sheet .sheet-slot[data-slot="reviews"]');
    if (!RV || !slot || typeof RV.mount !== 'function') return;
    if (!safe(() => RV.mount(slot, id, { placeName: p.name, mode }), false)) return;
    const h = $('.rv-h', slot);
    if (h) h.textContent = 'Отзывы гостей';
    if (toReviews) goReviews(toReviews === 'land' ? id : '');
  }
  function goReviews(landId) {
    const slot = $('#sheet .sheet-slot[data-slot="reviews"]');
    if (!slot || !slot.firstChild) return;
    if (landId) pinTo(() => $('#sheet .sheet-slot[data-slot="reviews"]'), () => SH.isOpen() && $('#sheet').dataset.id === landId);
    else slot.scrollIntoView({ behavior: 'smooth', block: 'start' });
    const h = $('.rv-h', slot);
    if (h) { if (!h.hasAttribute('tabindex')) h.setAttribute('tabindex', '-1'); h.focus({ preventScroll: true }); }
  }
  /* Строка оценки под заголовком: у места — «★ 4,6 · 12 отзывов гостей» (ведёт к отзывам), у плана — средняя по местам */
  function ratingLine(kind, id) {
    if (!RV) return '';
    if (kind === 'place') {
      const r = safe(() => RV.rating(id), null), b = safe(() => RV.badge(id, { short: true }), '');
      if (!r || !b) return '';
      return `<button type="button" class="rate-line" data-goto-rv>${b}<span>${r.count} ${plural(r.count, 'отзыв', 'отзыва', 'отзывов')} гостей</span></button>`;
    }
    const plan = K.planById(id), b = plan ? safe(() => RV.planBadge(plan), '') : '';
    return b ? `<p class="rate-line">${b}<span>оценка мест плана по отзывам гостей</span></p>` : '';
  }
  /* «Скоро здесь»: ближайшие события в этом месте (афиша) */
  function placeEvents(id) {
    if (!A || typeof A.upcoming !== 'function') return '';
    const evs = safe(() => A.upcoming({ city: K.cityOf(id) }), []).filter(e => e.place === id).slice(0, 3);
    return evs.length ? `<div class="in-plans"><p class="k">Скоро здесь</p>${evs.map(e =>
      `<button type="button" class="chip ev-row" data-open-event="${esc(e.id)}"><span><b>${esc(e.title)}</b> <small>${esc(evWhen(e))}</small></span></button>`).join('')}</div>` : '';
  }
  /* Фото крупно — отдельный диалог поверх карточки: листается вбок (и стрелками ← →), Esc, × и нажатие закрывают,
     фокус возвращается к превью */
  function showPhotos(list, start, from) {
    const ov = document.createElement('div');
    ov.className = 'lightbox';
    ov.setAttribute('role', 'dialog');
    ov.setAttribute('aria-modal', 'true');
    ov.setAttribute('aria-label', 'Фото');
    ov.innerHTML = `<div class="lb-track">${list.map(x => `<figure><img src="${esc(x.s)}" alt="" decoding="async"><figcaption>${K.photoCredit(x)}</figcaption></figure>`).join('')}</div>`
      + (list.length > 1 ? `<span class="lb-n" aria-live="polite">${start + 1} / ${list.length}</span>` : '')
      + `<button type="button" class="lb-x" aria-label="Закрыть фото">${I('x')}</button>`;
    const tr = $('.lb-track', ov), n = $('.lb-n', ov);
    const go = d => { const i = Math.round(tr.scrollLeft / Math.max(1, tr.clientWidth)) + d; tr.scrollTo({ left: Math.max(0, Math.min(list.length - 1, i)) * tr.clientWidth }); };
    tr.addEventListener('scroll', () => { if (n) n.textContent = `${Math.round(tr.scrollLeft / Math.max(1, tr.clientWidth)) + 1} / ${list.length}`; }, { passive: true });
    const close = () => { ov.remove(); if (from && from.isConnected) from.focus({ preventScroll: true }); };
    ov.addEventListener('click', e => { if (!e.target.closest('figcaption a')) close(); });
    ov.addEventListener('keydown', e => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return; }
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); go(e.key === 'ArrowRight' ? 1 : -1); return; }
      if (e.key !== 'Tab') return;
      const f = $$('a[href], button', ov), i = f.indexOf(document.activeElement);
      e.preventDefault();
      f[(i + (e.shiftKey ? f.length - 1 : 1)) % f.length].focus();
    });
    document.body.appendChild(ov);
    if (start) tr.scrollLeft = start * tr.clientWidth;
    $('.lb-x', ov).focus();
  }

  /* ---------- «Для тебя»: планы, которые модель (assets/track.js) считает самыми подходящими ---------- */
  function renderForYou() {
    // вкусы человека учитывает «Куда пойти сегодня» (renderNow): отдельная полка нужна, только если модулей подбора нет
    if (IN && PK) { $('#foryouBlock').classList.add('hidden'); return; }
    const picks = T.forYou(modePlans(), 8);
    $('#foryouBlock').classList.toggle('hidden', picks.length < 3);
    if (picks.length < 3) return;
    const likes = T.topLikes(2);
    $('#fyNote').textContent = likes.length ? `Подобрали по тому, что ты открываешь и сохраняешь: ты любишь ${likes.join(' и ')}.` : 'Подобрали по тому, что ты открываешь и сохраняешь.';
    $('#foryou').innerHTML = picks.map(p => { const { st } = planMeta(p); const ph = K.planPhoto(p);
      return `<button type="button" class="fy-card" data-plan="${esc(p.id)}">
        ${ph ? `<span class="fy-ph"><img src="${esc(ph.t)}" alt="" loading="lazy" decoding="async"></span>` : noPh('fy-ph', planCat(st))}
        <b>${esc(p.title)}</b><small>${esc(st.map(x => x.name).join(' → '))}</small></button>`; }).join('');
  }
  /* Показы карточек: увидел ≥ 1,5 с и не открыл — модель учтёт это слабым «не интересно» */
  const seen = new Map();
  let cardIO = null;
  function watchCards() {
    if (!('IntersectionObserver' in window)) return;
    if (!cardIO) cardIO = new IntersectionObserver(es => es.forEach(e => {
      const id = e.target.dataset.plan;
      if (e.isIntersecting) { if (!seen.has(id)) seen.set(id, setTimeout(() => seen.set(id, true), 1500)); }
      else if (seen.get(id) !== true) { clearTimeout(seen.get(id)); seen.delete(id); }
    }), { threshold: 0.6 });
    $$('#cards .card').forEach(c => cardIO.observe(c));
  }
  const opened = new Set();
  addEventListener('pagehide', () => {
    let n = 0;
    seen.forEach((v, id) => { if (v === true && !opened.has(id) && n < 12) { T.skipped('plan', id); n++; } });
  });

  /* ---------- карточка плана ---------- */
  function openPlan(id, so) {
    const plan = K.planById(id);
    if (!plan) return false;
    // «план» из одного места каталога (p-<id>) — это просто карточка места
    if (plan.single) return openPlace(plan.stops[0], so);
    opened.add(plan.id);
    // план другого города — в его городе, другого режима (например, по ссылке из чужого режима) — в его режиме, чтобы кнопки совпадали;
    // открыли из ленты — «с кем» не трогаем: иначе у «Друзей» после чужого плана лента перестроится под «Вдвоём»
    ensureCity(K.cityOf(plan));
    if (!(so && so.src === 'now') && plan.mode && plan.mode !== mode && ORDER.includes(plan.mode)) setMode(plan.mode, panel.who === 'solo');
    const { st, legs, price } = planMeta(plan);
    if (!st.length) return false;
    const shown = new Set();
    // у каждой остановки — своя галерея; снимок, уже показанный у другой остановки (общее здание), не повторяем
    const stopPh = p => { const list = placePhotos(p).filter(x => x && !shown.has(x.u)); if (!list.length) return ''; list.forEach(x => shown.add(x.u));
      return galleryHtml(list, p.name, 'stop-ph'); };
    // у мест из planStops нет id — берём его из плана, иначе промокоды остановок не находятся
    const ids = plan.stops.filter(x => K.placeById(x));
    const parts = st.map((p, i) => { const pr = promoOf(ids[i]); return (i ? `<span class="dash"></span><span class="walk">${legText(legs[i - 1], plan)}</span>` : '') + `
      <span class="dot${i ? ' o' : ''}"></span>
      <div class="stop${pr ? ' has-promo' : ''}">
        ${stopPh(p)}
        <b>${esc(p.name)}${pr ? ' <span class="promo-tag">промокод</span>' : ''}</b>
        <span class="stop-kind">${esc(kindUp(p.kind))}</span>
        ${facts([metroFact(p), freeWalk(p) ? 'бесплатно' : esc(K.priceText(p.price)), ohFact(p)])}
        ${RV ? `<span class="stop-rate"><span data-rate-place="${esc(ids[i])}">${safe(() => RV.badge(ids[i]), '')}</span><button type="button" class="stop-rv" data-open-place="${esc(ids[i])}" data-rv>Отзывы<span class="vh"> о месте «${esc(p.name)}»</span></button></span>` : ''}
        <p>${esc(p.note)}</p>
        ${promoBox(pr)}
        ${yaLink(p, p.addr)}
      </div>`; }).join('');
    openSheet(`
      <div class="ttl-row"><h3>${esc(plan.title)}</h3>${favBtn('plan:' + plan.id)}</div>
      <div class="sheet-slot" data-slot="rating">${ratingLine('plan', plan.id)}</div>
      <p class="why">${esc(plan.why)}</p>
      ${nyHtml(nyDay(todayYmd) ? todayYmd : (so && so.day) || nowMoment().day, [plan])}
      ${homeRiskHtml(plan, st)}
      <div class="itin">${parts}</div>
      <div class="sheet-actions">
        <div class="row two">
          <a class="btn ghost" data-act="route" href="${K.routeUrl(st)}" target="_blank" rel="noopener">${I('route')}${st.length > 1 ? 'Маршрут' : 'Как добраться'}</a>
          <button type="button" class="btn ghost" data-share="plan=${encodeURIComponent(plan.id)}" data-title="${esc(plan.title)}">${I('share')}Поделиться</button>
        </div>
        ${cardBtns('plan', plan.id)}
      </div>
      ${reportBox('plan', plan.id, plan.title)}
      ${sheetCta(estText(price, st.every(freeWalk), plan.mode), createUrl(mode, plan.id), plan.mode)}`, Object.assign({ kind: 'plan', id: plan.id, url: sheetUrl('plan=' + encodeURIComponent(plan.id)) }, so));
    T.ev('open_plan', { kind: 'plan', id: plan.id, mode, src: (so && so.src) || undefined });
    return true;
  }

  function renderMain() {
    document.documentElement.dataset.mode = mode;
    document.documentElement.dataset.acc = K.MODES[mode].acc || '';
    renderHero(); renderAsk(); renderForYou(); renderCards();
    renderAfTab(); renderAfisha();
    $('#adultLink').href = 'adult.html?m=' + mode + (cityParam() ? '&city=' + city : '');
  }
  function apply() {
    renderMain();
    // модули страницы (афиша и др.) подстраиваются под режим по этому событию
    try { document.dispatchEvent(new CustomEvent('kuda-mode', { detail: { mode } })); } catch (e) { /* старый браузер */ }
  }
  /* solo — «Один» в панели остаётся: открыли карточку плана другого повода, а подбираем по-прежнему одному */
  function setMode(m, solo) {
    if (!ORDER.includes(m) || m === mode) return;
    mode = panel.mode = m;
    if (!solo) panel.who = m;
    flt = 'all'; climit = CSTEP;
    try { localStorage.setItem('kuda-mode', mode); } catch (err) { /* ок */ }
    if (pcat === 'first' && mode !== 'date') pcat = 'all';
    // подборка из квиза — для другого повода: прячем
    if (quizRes && quizRes.q.who !== mode) { quizRes = null; renderQuizRes(); }
    apply();
    renderPlaces();
    syncUrl();
  }

  /* ---------- город: переключатель в шапке, смена города, «Похоже, ты в Петербурге» ---------- */
  /* Смена города — как перезагрузка с ?city=: всё на странице заново для нового города. Сбрасываем округ, точку «Рядом»
     (у города своя, geo.js), квиз и подборку из него; раздел каталога — если в новом городе в нём пусто.
     Режим, фильтр планов, бюджет и поиск остаются. Возвращает true, если город сменился */
  function setCity(c) {
    if (!isCity(c) || c === city) return false;
    // start.html грузит каталог только своего города (KUDA_BOOT в <head>): другого города на странице нет — открываем главную в нём
    const boot = window.KUDA_BOOT;
    if (boot && Array.isArray(boot.cities) && !boot.cities.includes(c)) {
      K.setCity(c);
      const qs = new URLSearchParams(baseQuery());
      ['okr', 'plan', 'place', 'event', 'col', 'list', 't', 'tab', 'quiz'].forEach(k => qs.delete(k));
      if (c === 'msk') qs.delete('city'); else qs.set('city', c);
      if (askQ.trim()) qs.set('q', askQ.trim().slice(0, ASK_MAX));   // запрос «в Питере …» — открыть подборку уже там
      location.assign('start.html?' + qs.toString());
      return false;
    }
    city = c;
    K.setCity(c);
    cityToUrl();
    pokr = 'all'; plimit = PSTEP; climit = CSTEP;
    near = safe(() => G.saved(city), null);
    locating++;   // ответ геолокации для прежнего города уже не нужен
    Q = null;
    if (quizRes) { quizRes = null; renderQuizRes(); }
    hideCityAsk();
    cityData();
    if (!['all', 'saved'].includes(pcat) && !PLACES.some(p => inPcat(pcat, p))) pcat = 'all';
    WX = wxCached();
    renderCityUi();
    renderCounts();
    renderMain();
    renderPlaces();
    renderPromo();
    syncUrl();
    if (!WX) loadWx();
    try { document.dispatchEvent(new CustomEvent('kuda-city', { detail: { city } })); } catch (e) { /* старый браузер */ }
    return true;
  }
  /* Карточка из другого города (по ссылке, из истории «Вперёд») — сначала её город */
  const ensureCity = c => { if (isCity(c) && c !== city) setCity(c); };

  const CHEV = '<svg class="ic chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>';
  const CITY_SHORT = { msk: 'МСК', spb: 'СПб' };
  /* Шапка «📍 Москва ▾» с меню городов и всё, что в тексте страницы зависит от города */
  function renderCityUi() {
    const conf = cityConf();
    document.documentElement.dataset.city = city;
    let sw = $('#citySw');
    if (!sw) {   // старая копия start.html из кэша — на месте статичной подписи «Москва»
      const host = $('.top .top-r'), old = $('.top .city');
      if (host) {
        sw = document.createElement('div');
        sw.className = 'city-sw';
        sw.id = 'citySw';
        if (old) old.replaceWith(sw); else host.insertBefore(sw, host.firstChild);
      }
    }
    if (sw) sw.innerHTML = `<button type="button" class="city" id="cityBtn" aria-haspopup="menu" aria-expanded="false" aria-controls="cityMenu" aria-label="Город: ${esc(conf.name)}. Сменить город" title="Сменить город">` +
      `<span class="l-long">${esc(conf.name)}</span><span class="l-short">${esc(CITY_SHORT[city] || conf.name)}</span>${CHEV}</button>` +
      `<div class="city-menu" id="cityMenu" role="menu" aria-label="Город" hidden>${CITY_IDS.map(c => { const x = K.cityConf(c);
        return `<button type="button" role="menuitemradio" aria-checked="${c === city}" data-city="${c}" tabindex="-1"><span>${esc(x.name)}</span>${c === city ? I('check') : ''}</button>`; }).join('')}</div>`;
    setText('#heroCity', conf.in);
    const seo = $('#seoLink');
    if (seo) { seo.href = conf.seo + '/'; seo.textContent = 'Подборки ' + ctxt('po'); }
    // заголовок вкладки и описание — под город; поисковикам без JavaScript — общий текст про оба города из start.html
    const tail = document.title.split(' | ').slice(1).join(' | ') || 'Куда идём?';
    document.title = `Куда сходить ${conf.in}: готовые планы на вечер, свидание, с друзьями | ${tail}`;
    const md = $('meta[name="description"]');
    if (md) md.setAttribute('content', `Готовые планы на вечер ${conf.in}: место, ужин рядом и маршрут. Для свидания, друзей и девичника. Скинь ссылку — решите голосованием за пару минут.`);
  }
  /* Меню городов: открыть (фокус — на текущий город) или закрыть */
  function cityMenu(open, last) {
    const btn = $('#cityBtn'), menu = $('#cityMenu');
    if (!btn || !menu) return;
    menu.hidden = !open;
    btn.setAttribute('aria-expanded', String(!!open));
    if (!open) return;
    const items = $$('[data-city]', menu);
    const it = last ? items[items.length - 1] : items.find(x => x.getAttribute('aria-checked') === 'true') || items[0];
    if (it) it.focus();
  }
  function chooseCity(c) {
    cityMenu(false);
    const changed = setCity(c);
    // город выбран в переключателе сам — плашку «Похоже, ты в …» про другой город не показываем (как после ×)
    hideCityAsk();
    CITY_IDS.forEach(x => { if (x !== c) rememberAsk(x); });
    const b = $('#cityBtn');
    if (b) b.focus({ preventScroll: true });
    if (changed) { toast('Город: ' + K.cityConf(c).name); T.ev('city', { v: c }); }
  }
  const topBar = $('.top');
  if (topBar) {
    topBar.addEventListener('click', e => {
      if (e.target.closest('#cityBtn')) { const m = $('#cityMenu'); cityMenu(!!(m && m.hidden)); return; }
      const it = e.target.closest('#cityMenu [data-city]');
      if (it) chooseCity(it.dataset.city);
    });
    topBar.addEventListener('keydown', e => {
      const menu = $('#cityMenu');
      if (!menu) return;
      if (e.target.closest('#cityBtn')) {
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); cityMenu(true, e.key === 'ArrowUp'); }
        else if (e.key === 'Escape' && !menu.hidden) { e.preventDefault(); cityMenu(false); }
        return;
      }
      if (!e.target.closest('#cityMenu')) return;
      const items = $$('[data-city]', menu), i = items.indexOf(document.activeElement);
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); items[(i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length].focus(); }
      else if (e.key === 'Home' || e.key === 'End') { e.preventDefault(); items[e.key === 'Home' ? 0 : items.length - 1].focus(); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cityMenu(false); const b = $('#cityBtn'); if (b) b.focus(); }
      else if (e.key === 'Tab') cityMenu(false);
    });
  }
  // нажали мимо меню — закрываем
  document.addEventListener('click', e => {
    const m = $('#cityMenu');
    if (m && !m.hidden && !e.target.closest('#citySw')) cityMenu(false);
  });
  /* «Переключить на Петербург»: из подсказки про сохранённое в другом городе и из плашки «Похоже, ты в Петербурге» */
  document.addEventListener('click', e => {
    const b = e.target.closest('[data-city-go]');
    if (!b) return;
    const c = b.dataset.cityGo, kind = b.dataset.cityFor;
    if (!setCity(c)) return;
    toast('Город: ' + K.cityConf(c).name);
    T.ev('city', { v: c });
    // фокус — туда, откуда пришли: «Сохранённые» мест или планов, иначе на переключатель
    const f = kind === 'place' ? $('#pfilters [data-pc="saved"]') : kind === 'plan' ? $('#filters [data-f="saved"]') : $('#cityBtn');
    if (f) f.focus({ preventScroll: true });
  });

  /* Плашка «Похоже, ты в Петербурге — переключить?»: только если доступ к геопозиции УЖЕ разрешён (geo.js → peek(),
     разрешения ради этого не спрашиваем), человек в другом городе из K.CITIES и не отказался от этого города за последние 30 дней.
     По ссылке с городом или карточкой — не спрашиваем: человек пришёл именно туда */
  const ASK_KEY = 'kuda-city-ask', ASK_DAYS = 30;
  function askedRecently(c) {
    try { const v = JSON.parse(localStorage.getItem(ASK_KEY) || 'null'); return !!v && v.c === c && Date.now() - v.at < ASK_DAYS * 864e5; } catch (e) { return false; }
  }
  function rememberAsk(c) { try { localStorage.setItem(ASK_KEY, JSON.stringify({ c, at: Date.now() })); } catch (e) { /* приватный режим */ } }
  function hideCityAsk() { const b = $('#cityAsk'); if (b) b.remove(); }
  function showCityAsk(c) {
    hideCityAsk();
    const top = $('.top');
    if (!top) return;
    const conf = K.cityConf(c), el = document.createElement('div');
    el.className = 'city-ask';
    el.id = 'cityAsk';
    el.setAttribute('role', 'status');
    el.innerHTML = `<span class="ca-t">Похоже, ты ${esc(conf.in)} — переключить?</span>` +
      `<button type="button" class="mini accent" data-city-go="${c}" data-city-for="ask">Переключить</button>` +
      `<button type="button" class="ca-x" data-ask-x="${c}" aria-label="Не переключать, остаться: ${esc(cityConf().name)}">${I('x')}</button>`;
    top.insertAdjacentElement('afterend', el);
    el.querySelector('[data-ask-x]').addEventListener('click', () => { rememberAsk(c); hideCityAsk(); const b = $('#cityBtn'); if (b) b.focus({ preventScroll: true }); });
  }
  function cityAsk() {
    if (LINK_CITY || isCity(QS0.get('city')) || !G || typeof G.peek !== 'function') return;
    const was = city;
    G.peek().then(p => {
      if (!p || city !== was) return;
      const c = K.cityByPoint(p.lat, p.lon);
      if (isCity(c) && c !== city && !askedRecently(c)) showCityAsk(c);
    }, () => { /* нет геопозиции — нет и плашки */ });
  }
  $('#pfilters').addEventListener('click', e => {
    const b = e.target.closest('button[data-pc]');
    if (!b || b.dataset.pc === pcat) return;
    pcat = b.dataset.pc; plimit = PSTEP;
    renderPlaces();
    syncUrl();
  });
  let pqTimer = 0;
  $('#psearch').addEventListener('input', e => {
    clearTimeout(pqTimer);
    pqTimer = setTimeout(() => { pq = e.target.value; plimit = PSTEP; renderPlaces(); }, 150);
  });
  $('#pmore').onclick = () => { plimit += PMORE; renderPlaces(); };
  $('#cmore').onclick = () => { climit += CMORE; renderCards(); };
  $('#pokrs').addEventListener('click', e => {
    if (e.target.closest('button[data-near]')) { toggleNear(); return; }
    const b = e.target.closest('button[data-po]');
    if (!b || b.dataset.po === pokr) return;
    pokr = b.dataset.po; plimit = PSTEP;
    renderPlaces();
    syncUrl();
  });

  /* ---------- «Рядом со мной» ---------- */
  function setNear(p) {
    near = p;
    G.save(p, city);
    pokr = 'all'; plimit = PSTEP;
    // прокручиваем, когда шторка закрылась и история вернулась назад — иначе браузер вернёт старую прокрутку
    closeSheet(() => {
      renderPlaces();
      syncUrl();
      $('#placesBlock').scrollIntoView({ behavior: 'smooth', block: 'start' });
      if (p) { toast('Сначала — ближайшие места'); T.ev('near', { v: p.src }); }
    });
  }
  /* Окно выбора открывается сразу; геолокация идёт параллельно и сама подставит точку, если успеет */
  let locating = 0, farPt = null;
  function toggleNear() {
    if (near) { near = null; G.save(null, city); renderPlaces(); return; }
    openNearPicker('Определяем, где ты… Можно не ждать — выбери станцию метро.', true);
    const run = ++locating;
    G.locate(city).then(p => {
      if (run !== locating || $('#sheet').dataset.kind !== 'near' || !SH.isOpen()) return;
      setNear(p);
    }).catch(e => {
      if (run !== locating) return;
      const m = $('#nearMsg');
      if (!m) return;
      m.classList.remove('busy');
      // человек в другом городе из каталога — предлагаем переключиться (и сразу искать рядом с ним)
      const other = e && e.code === 'far' && e.point && isCity(e.city) && e.city !== city ? e.city : '';
      if (other) {
        farPt = e.point;
        const oc = K.cityConf(other);
        m.innerHTML = `Похоже, ты ${esc(oc.in)}, а сейчас город — ${esc(cityConf().name)}. <button type="button" class="link" data-near-city="${other}">${esc(toCity(other))}</button> или выбери станцию метро.`;
      } else m.textContent = (e && e.code === 'far' && typeof G.farMsg === 'function' ? G.farMsg(city) : G.MSG[e && e.code]) || G.MSG.unavailable;
    });
  }
  /* Запасной путь: станция метро или точка на карте */
  function openNearPicker(msg, busy) {
    const st = safe(() => G.stations(city), []);
    openSheet(`
      <h3>Откуда искать?</h3>
      <p class="muted${busy ? ' busy' : ''}" id="nearMsg" role="status">${esc(msg)}</p>
      <label class="psearch"><svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg><input id="mq" type="search" placeholder="Станция метро" aria-label="Станция метро" autocomplete="off"></label>
      <div class="metro-list" id="mlist"></div>
      <div class="sheet-actions">
        <button type="button" class="btn ghost wide" id="pickRetry">${I('locate')}Попробовать определить ещё раз</button>
      </div>`, { kind: 'near' });
    const draw = q => {
      const nq = norm(q).trim();
      const list = st.filter(x => !nq || norm(x.name).includes(nq)).slice(0, nq ? 40 : 24);
      $('#mlist').innerHTML = list.map(x => `<button type="button" class="chip" data-metro="${esc(x.name)}"><span class="metro${x.line ? ' l' + x.line : ''}" aria-hidden="true">М</span>${esc(x.name)}</button>`).join('') || '<p class="muted">Такой станции нет в каталоге — попробуй соседнюю.</p>';
    };
    draw('');
    $('#mq').addEventListener('input', e => draw(e.target.value));
    $('#mlist').addEventListener('click', e => {
      const b = e.target.closest('[data-metro]');
      if (!b) return;
      const x = st.find(y => y.name === b.dataset.metro);
      if (x) setNear({ lat: x.lat, lon: x.lon, label: 'м. ' + x.name, src: 'metro' });
    });
    // шторку не закрываем: окно выбора просто открывается заново с новым поиском
    $('#pickRetry').onclick = () => { near = null; toggleNear(); };
  }

  async function share(title, url) {
    if (window.KudaTg) { window.KudaTg.share(url, title); return; }   // внутри Telegram — сразу выбор чата
    try {
      if (navigator.share) { await navigator.share({ title, url }); return; }
    } catch (e) { if (e && e.name === 'AbortError') return; }
    try { await navigator.clipboard.writeText(url); toast('Ссылка скопирована'); }
    catch (e) { prompt('Скопируй ссылку', url); }
  }
  $('#plist').addEventListener('click', e => {
    if (e.target.closest('[data-share-list]')) { shareSaved(); return; }
    if (e.target.closest('[data-pc-new]')) { pcat = 'new'; plimit = PSTEP; renderPlaces(); syncUrl(); $('#pfilters').scrollIntoView({ behavior: 'smooth', block: 'start' }); return; }
    const b = e.target.closest('[data-pid]');
    if (b) openPlace(b.dataset.pid);
  });
  /* Бюджет на человека (в планах и в местах) и «По рейтингу» */
  function onTools(e) {
    const b = e.target.closest('button[data-bud]');
    if (b) {
      const host = e.currentTarget, v = b.dataset.bud;
      setBudget(+v, b.dataset.budIn);
      const nb = host && $(`[data-bud="${v}"]`, host);
      if (nb) nb.focus({ preventScroll: true });
      return;
    }
    if (e.target.closest('[data-psort]')) {
      psort = psort === 'rating' ? '' : 'rating'; plimit = PSTEP;
      renderPlaces();
      const nb = $('#ptools [data-psort]');
      if (nb) nb.focus({ preventScroll: true });
      if (psort) T.ev('sort', { v: 'rating' });
    }
  }
  ['#budget', '#ptools'].forEach(sel => { const el = $(sel); if (el) el.addEventListener('click', onTools); });
  $('#sheet').addEventListener('click', e => {
    const sh = e.target.closest('[data-share]');
    const sk = $('#sheet').dataset;
    if (sh) { const own = sk.kind === 'list'; share(own ? listT : sh.dataset.title, shareUrl(sh.dataset.share + (own ? '&t=' + encodeURIComponent(listT) : ''))); T.ev('share', { kind: sk.kind, id: sk.id, mode }); return; }
    const fv = e.target.closest('[data-fav]');
    if (fv) {
      const on = T.toggleFav(fv.dataset.fav);
      fv.outerHTML = favBtn(fv.dataset.fav);
      const nb = $$('#sheet [data-fav]').find(x => x.dataset.fav === fv.dataset.fav);
      if (nb) nb.focus({ preventScroll: true });
      toast(on ? 'Сохранено — ищи в «Сохранённых»' : 'Убрано из сохранённых');
      if (sk.kind === 'place') renderPlaces(); else renderCards();
      return;
    }
    const pc = e.target.closest('[data-code]');
    if (pc) { if (navigator.clipboard) navigator.clipboard.writeText(pc.dataset.code).then(() => toast('Промокод скопирован'), () => {}); T.ev('promo_copy', { kind: 'place', id: sk.id }); return; }
    const act = e.target.closest('[data-act]');
    if (act && (sk.kind === 'place' || sk.kind === 'plan')) T.ev(act.dataset.act, { kind: sk.kind, id: sk.id, mode });
    if (e.target.closest('[data-goto-rv]')) { goReviews(); return; }
    // «Отзывы» у остановки плана — карточка места сразу на отзывах
    const op = e.target.closest('[data-open-place]');
    if (op) { openPlace(op.dataset.openPlace, op.hasAttribute('data-rv') ? { reviews: true } : null); return; }
    const oe = e.target.closest('[data-open-event]');
    if (oe) { openEvent(oe.dataset.openEvent); return; }
    const oc = e.target.closest('[data-open-col]');
    if (oc) { openCol(oc.dataset.openCol); return; }
    if (e.target.closest('[data-close-sheet]')) { closeSheet(); return; }
    if (e.target.closest('[data-mid-go]')) { midwayGo(); return; }
    const cd = e.target.closest('[data-card]');
    if (cd) { shareCard(cd.dataset.card, cd.dataset.cardId, cd.dataset.size, cd); return; }
    const b = e.target.closest('[data-open-plan]');
    if (b) { openPlan(b.dataset.openPlan); return; }
    const qz = e.target.closest('[data-qz]');
    if (qz) { quizAnswer(qz.dataset.qz, qz.dataset.v); return; }
    // «Рядом со мной» из другого города: переключаем город и ищем рядом с найденной точкой
    const nc = e.target.closest('[data-near-city]');
    if (nc) {
      const pt = farPt;
      farPt = null;
      if (pt && setCity(nc.dataset.nearCity)) { toast('Город: ' + cityConf().name); setNear(Object.assign({}, pt, { label: 'Ты здесь', src: 'gps' })); }
    }
  });
  /* Сообщение об ошибке в месте или плане — модератору на свой сервер.
     Ошибку в форме пишем текстом (role="alert") и отмечаем поле; после отправки фокус — на «Спасибо», а не в пустоту */
  function fixErr(f, msg) {
    const ta = $('textarea', f), el = $('[data-fix-err]', f);
    if (el) el.textContent = msg;
    if (ta) { if (msg) ta.setAttribute('aria-invalid', 'true'); else ta.removeAttribute('aria-invalid'); }
  }
  $('#sheet').addEventListener('input', e => {
    const f = e.target.closest('form[data-fix]');
    if (f && e.target.matches('textarea[aria-invalid]')) fixErr(f, '');
  });
  $('#sheet').addEventListener('submit', async e => {
    const f = e.target.closest('form[data-fix]');
    if (!f) return;
    e.preventDefault();
    const ta = $('textarea', f), btn = $('button[type="submit"]', f);
    const text = ta.value.trim();
    // как на сервере: не меньше трёх символов (эмодзи — один символ)
    if (Array.from(text).length < 3) { fixErr(f, 'Опиши проблему хотя бы парой слов.'); ta.focus(); return; }
    fixErr(f, '');
    btn.disabled = true;
    const body = f.dataset.fixKind === 'plan' ? `План «${f.dataset.fixTitle}»: ${text}` : text;
    let ok = false;
    try { ok = await API.fix(f.dataset.fix, body); } catch (er) { ok = false; }
    if (!f.isConnected) return;
    btn.disabled = false;
    if (ok) {
      const box = f.closest('details'), done = document.createElement('p');
      done.className = 'report';
      done.setAttribute('role', 'status');
      done.tabIndex = -1;
      done.innerHTML = `${I('check')}Спасибо! Проверим и поправим.`;
      box.replaceWith(done);
      done.focus({ preventScroll: true });
      T.ev('fix', { v: f.dataset.fixKind });
    } else toast(API.lastError === 'rate' ? 'Слишком часто — попробуй чуть позже' : 'Не получилось отправить — проверь интернет и попробуй ещё раз');
  });
  $('#filters').addEventListener('click', e => {
    const b = e.target.closest('button[data-f]');
    if (!b || b.dataset.f === flt) return;
    flt = b.dataset.f; climit = CSTEP;
    renderCards();
    syncUrl();
  });
  $('#season').addEventListener('click', e => {
    const ct = e.target.closest('button[data-col]');
    if (ct) { openCol(ct.dataset.col); return; }
    const b = e.target.closest('button[data-f]');
    if (!b) return;
    flt = b.dataset.f === flt ? 'all' : b.dataset.f; climit = CSTEP;
    renderCards();
    syncUrl();
  });
  /* «Удиви меня»: случайный, но хороший план под текущий фильтр и бюджет — из лучшей части списка
     (по сезону, фото, оценкам гостей и тому, что человеку нравится), не тот же, что в прошлый раз */
  $('#random').onclick = () => {
    const fn = (FILTERS.find(f => f[0] === flt) || FILTERS[0])[2];
    let plans = modePlans().filter(p => fn(p) && budOk(planPrice(p)));
    if (!plans.length) plans = modePlans();
    if (!plans.length) return;
    const top = Math.max(8, Math.ceil(plans.length * (PK ? 0.25 : 0.4)));
    const ranked = PK ? safe(() => PK.plans({}, pickCtx({ plans, limit: top, diverse: false, anyMode: false })).map(r => r.plan), [])
      : plans.map(p => [p, planQuality(p)]).sort((a, b) => b[1] - a[1]).map(x => x[0]);
    const pool = (ranked.length ? ranked : plans).slice(0, top);
    const prev = $('#random')._last;
    let p;
    do { p = pool[(Math.random() * pool.length) | 0]; } while (pool.length > 1 && p.id === prev);
    $('#random')._last = p.id;
    T.ev('surprise', { mode });
    openPlan(p.id, { src: 'surprise' });
  };
  $('#foryou').addEventListener('click', e => {
    const c = e.target.closest('[data-plan]');
    if (c) openPlan(c.dataset.plan);
  });
  $('#fyReset').onclick = () => { T.reset(); renderForYou(); renderPlaces(); toast('Забыли твои предпочтения'); };
  $('#cards').addEventListener('click', e => {
    if (e.target.closest('[data-f-new]')) { flt = 'new'; climit = CSTEP; renderCards(); syncUrl(); $('#filters').scrollIntoView({ behavior: 'smooth', block: 'start' }); return; }
    const c = e.target.closest('[data-plan]');
    if (c) openPlan(c.dataset.plan);
  });
  // Esc в режиме «точка на карте» — отмена (шторку закрывает сама шторка)
  addEventListener('keydown', e => {
  });

  /* ---------- оценки гостей (assets/reviews.js): пришли рейтинги — дописываем значки на месте, без перерисовки карточек ---------- */
  const PRIOR = 4.2;   // у мест без отзывов reviews.js отдаёт score = 4,2 — «как в среднем»
  const avgScore = ids => {
    if (!RV) return 0;
    const v = (ids || []).map(id => +safe(() => RV.score(id), 0)).filter(x => x > 0);
    return v.length ? v.reduce((a, b) => a + b, 0) / v.length : 0;
  };
  function paintRatings() {
    if (!RV) return;
    $$('[data-rate-plan]').forEach(el => {
      const p = K.planById(el.dataset.ratePlan), h = p ? safe(() => RV.planBadge(p), '') : '';
      if (el.innerHTML !== h) el.innerHTML = h;
    });
    $$('[data-rate-place]').forEach(el => {
      const h = safe(() => RV.badge(el.dataset.ratePlace, el.closest('.stop-rate') ? null : { short: true }), '');
      if (el.innerHTML !== h) el.innerHTML = h;
    });
    const ds = $('#sheet').dataset, slot = $('#sheet .sheet-slot[data-slot="rating"]');
    if (SH.isOpen() && slot && (ds.kind === 'place' || ds.kind === 'plan')) slot.innerHTML = ratingLine(ds.kind, ds.id);
    // «По рейтингу» появляется, когда есть оценки; если список уже так отсортирован — порядок мог измениться
    if (psort === 'rating') renderPlaces();
    else if (!!$('#ptools [data-psort]') !== hasRatings()) renderPTools();
  }
  if (RV) {
    document.addEventListener('kuda-ratings', paintRatings);
    if (RV.ready && typeof RV.ready.then === 'function') RV.ready.then(paintRatings, () => { /* без оценок */ });
  }

  /* Насколько план хорош «вообще» — для «Удиви меня» и квиза: сезон, фото, оценки гостей, вкусы человека («Для тебя»)
     и погода (bad — непогода в нужный день; не задано — сегодняшняя) */
  function planQuality(p, bad) {
    let q = 0;
    if (K.planHints(p).some(h => SEASON.includes(h))) q += 0.8;
    if (K.planPhoto(p)) q += 0.4;
    const s = avgScore(p.stops);
    if (s) q += 2 * (s - PRIOR);
    if (T.ready()) q += 2 * (1 / (1 + Math.exp(-T.score('plan', p.id))) - 0.5);
    if (bad === undefined) bad = !!wxHint(WX);
    if (bad) q += indoorPlan(p) ? 0.6 : -0.6;
    return q;
  }

  /* ---------- погода (Open-Meteo, без ключа): дождь, снег или мороз — плашка «вот планы под крышей» ----------
     В запросе только координаты центра города (K.CITIES: center) — ничего о человеке; ответ живёт час в sessionStorage
     ('kuda-wx:msk', 'kuda-wx:spb'). Не ответил — плашки нет. Часовой пояс у обоих городов — московский */
  const wxUrl = c => { const [la, lo] = K.cityConf(c).center;
    return `https://api.open-meteo.com/v1/forecast?latitude=${la.toFixed(2)}&longitude=${lo.toFixed(2)}&current=temperature_2m,precipitation,weather_code` +
      '&daily=weather_code,temperature_2m_max,precipitation_probability_max,precipitation_sum&timezone=Europe%2FMoscow&forecast_days=7'; };
  const wxKey = c => 'kuda-wx:' + c, WX_TTL = 3600e3;
  let WX = null;
  function wxCached(c) {
    try {
      const x = JSON.parse(sessionStorage.getItem(wxKey(c || city)) || 'null'), age = x ? Date.now() - x.at : -1;
      if (x && x.d && x.d.day === todayYmd && age >= 0 && age < WX_TTL) return x.d;
    } catch (e) { /* хранилище недоступно */ }
    return null;
  }
  function wxParse(j) {
    const c = j && j.current, dl = j && j.daily;
    if (!c || !dl || !Array.isArray(dl.time)) return null;
    const num = v => (v == null || v === '' || !isFinite(+v) ? null : +v);
    const col = k => (Array.isArray(dl[k]) ? dl[k] : []);
    const days = {};
    dl.time.forEach((d, i) => { days[d] = { code: num(col('weather_code')[i]), pp: num(col('precipitation_probability_max')[i]), ps: num(col('precipitation_sum')[i]), t: num(col('temperature_2m_max')[i]) }; });
    return { day: todayYmd, t: num(c.temperature_2m), code: num(c.weather_code), days };
  }
  async function wxLoad(c) {
    if (typeof fetch !== 'function') return null;
    const ctl = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = setTimeout(() => { if (ctl) ctl.abort(); }, 5000);
    try {
      const r = await fetch(wxUrl(c), { signal: ctl ? ctl.signal : undefined, credentials: 'omit', referrerPolicy: 'no-referrer' });
      if (!r.ok) return null;
      const d = wxParse(await r.json());
      if (d) { try { sessionStorage.setItem(wxKey(c), JSON.stringify({ at: Date.now(), d })); } catch (e) { /* ок */ } }
      return d;
    } catch (e) { return null; } finally { clearTimeout(timer); }
  }
  /* Погода текущего города; пока грузилась, город сменили — ответ не нужен */
  function loadWx() { const c = city; wxLoad(c).then(d => { if (d && c === city) { WX = d; renderBridges(); renderNow(); } }); }
  /* Коды WMO: 51–57 морось, 61–67 дождь, 71–77 снег, 80–82 ливень, 85–86 снегопад, 95–99 гроза → [что, обещают что] */
  function wxWord(c) {
    if (c == null) return null;
    if (c >= 95 && c <= 99) return ['гроза', 'грозу'];
    if (c === 56 || c === 57 || c === 66 || c === 67) return ['ледяной дождь', 'ледяной дождь'];
    if ((c >= 71 && c <= 77) || c === 85 || c === 86) return ['снег', 'снег'];
    if (c >= 51 && c <= 55) return ['морось', 'морось'];
    if ((c >= 61 && c <= 65) || (c >= 80 && c <= 82)) return ['дождь', 'дождь'];
    return null;
  }
  /* Осадки в этот день: обещают с вероятностью от 60 % или от 2 мм */
  const wxWetDay = d => !!d && !!wxWord(d.code) && ((d.pp != null && d.pp >= 60) || (d.ps != null && d.ps >= 2));
  // знак — по округлённому значению: −0,4° — это «0°», а не «−0°»
  const tempText = t => { if (t == null) return ''; const r = Math.round(t); return (r > 0 ? '+' : r < 0 ? '−' : '') + Math.abs(r) + '°'; };
  /* Сегодня: { text } или null — идёт дождь или снег, их обещают или мороз от −10° */
  function wxHint(w) {
    if (!w || w.day !== todayYmd) return null;
    const t = tempText(w.t), now = wxWord(w.code), day = w.days && w.days[todayYmd];
    if (now) return { text: `Сегодня ${t ? t + ' и ' : ''}${now[0]}` };
    if (wxWetDay(day)) { const f = wxWord(day.code); return { text: `Сегодня ${t ? t + ', ' : ''}обещают ${f[1]}` }; }
    if (w.t != null && w.t <= -10) return { text: `Сегодня ${t}` };
    return null;
  }
  /* Ближайшие выходные (в субботу — сб и вс, в воскресенье — только оно) */
  function weekendDays() {
    const n = K.dayNum(todayYmd), wd = new Date(Date.UTC(+todayYmd.slice(0, 4), +todayYmd.slice(5, 7) - 1, +todayYmd.slice(8))).getUTCDay();
    if (wd === 0) return [todayYmd];
    const sat = n + (6 - wd);
    return [K.numDay(sat), K.numDay(sat + 1)];
  }
  /* ---------- афиша (assets/afisha.js) ---------- */
  const WD_S = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];
  const MON_S = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
  const MON_G = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
  /* «сегодня, 19:00», «сб, 17 окт, 20:00», у выставок — «до 12 января» (cap — с большой буквы) */
  function evWhen(e, cap) {
    let t;
    if (e.long) t = e.end === todayYmd ? 'последний день — сегодня' : `до ${+e.end.slice(8)} ${MON_G[+e.end.slice(5, 7) - 1]}`;
    else {
      const d = e.next || K.eventDays(e)[0] || e.start, [y, m, dd] = d.split('-').map(Number);
      t = d === todayYmd ? 'сегодня' : d === K.numDay(K.dayNum(todayYmd) + 1) ? 'завтра'
        : `${WD_S[new Date(Date.UTC(y, m - 1, dd)).getUTCDay()]}, ${dd} ${MON_S[m - 1]}`;
      if (e.time) t += ', ' + e.time;
    }
    return cap ? t.charAt(0).toUpperCase() + t.slice(1) : t;
  }
  /* Параметры для афиши: карточка события — в шторке главной с адресом ?event=<id> («Назад» её закрывает);
     «Вся афиша» и «Готовые планы» — прокрутка, когда шторка закрылась; место рядом с событием — карточка места */
  function afOpts(id, so) {
    return {
      mode, city, col: QS.get('col') || '',   // ?col=football: к этому моменту адрес уже очищен
      openSheet: (html, o) => {
        const eid = (o && o.id) || id;
        return openSheet(html, Object.assign({}, o, { url: eid ? sheetUrl('event=' + encodeURIComponent(eid)) : undefined }, so && so.adopt ? { adopt: true } : null));
      },
      onAll: () => closeSheet(() => goTab('events')),
      onPlans: () => closeSheet(() => goTab('plans')),
      onPlace: pid => { T.ev('event_plan', { kind: 'event', id: $('#sheet').dataset.id || '', v: pid, mode }); openPlace(pid); },
    };
  }
  /* Открыть событие (по ссылке — через handleDeepLink). Прошедшее — афиша сама покажет «уже прошло» с подсказками */
  function openEvent(id, so) {
    if (!A || !id) return false;
    // событие другого города — сначала его город (афиша показывает события города интерфейса)
    const ev = K.eventById(id);
    if (ev) ensureCity(K.cityOf(ev));
    const o = afOpts(id, so);
    if (so && so.deep && typeof A.handleDeepLink === 'function') safe(() => A.handleDeepLink(new URLSearchParams('event=' + encodeURIComponent(id)), o));
    else safe(() => A.open(id, o));
    return SH.isOpen() && $('#sheet').dataset.kind === 'event';
  }
  /* Афиша сама берёт события города интерфейса (K.city()); списки ещё раз сверяем с городом страницы — на всякий случай */
  const here = list => (Array.isArray(list) ? list : []).filter(e => e && K.inCity(e, city));
  const afCount = (m, when) => safe(() => (when ? here(A.upcoming({ mode: m, when, city })).length : A.count({ mode: m, city })), 0);
  /* Вкладка «Афиша» — когда есть хоть одно событие */
  function renderAfTab() {
    const tab = $('#tabEvents'), blk = $('#eventsBlock');
    if (!A || !tab || !blk) return;
    const any = afCount('') > 0;
    tab.classList.toggle('hidden', !any);
    blk.classList.toggle('hidden', !any);
  }
  /* Афиша — после первой отрисовки (afReady), дальше — при смене повода */
  let afReady = false;
  function renderAfisha() {
    if (!A || !afReady) return;
    const blk = $('#eventsBlock'), host = $('#afisha');
    if (host && blk && !blk.classList.contains('hidden')) safe(() => A.mount(host, afOpts()));
  }
  function bootAfisha() { if (A && !afReady) { afReady = true; renderAfisha(); } }
  document.addEventListener('kuda-afisha', renderAfTab);   // вкладка висела открытой: прошедшее афиша убрала сама

  /* ---------- «Подобрать за 10 секунд»: с кем, бюджет, когда (+ где) → три лучших плана и два события ---------- */
  const QZ = [
    { k: 'who', q: 'С кем идёшь?', o: [['date', 'На свидание'], ['guys', 'С друзьями'], ['girls', 'С подругами']] },
    { k: 'bud', q: 'Бюджет на человека', o: [['1', `до 1${NB}500${NB}₽`], ['2', `до 3${NB}000${NB}₽`], ['0', 'Неважно']] },
    { k: 'when', q: 'Когда?', o: [['eve', 'Сегодня вечером'], ['tom', 'Завтра вечером'], ['day', 'На выходных днём'], ['late', 'Поздно, после 22:00']] },
    { k: 'where', q: 'Где удобнее?', o: [['any', 'Неважно'], ['near', 'Рядом со мной']] },
  ];
  const WHEN_SUM = { eve: 'сегодня вечером', tom: 'завтра вечером', day: 'на выходных днём', late: 'поздно вечером' };
  /* Время дня плана под ответ «когда» */
  const WHEN_W = {
    eve: { 'вечер': 3, 'закат': 3, 'ночь': 1, 'день': -1.5, 'утро': -2.5 },
    day: { 'день': 3, 'утро': 2.5, 'закат': 1, 'вечер': -1.5, 'ночь': -3 },
    late: { 'ночь': 3, 'вечер': 0.5, 'закат': -0.5, 'день': -3, 'утро': -3 },
  };
  WHEN_W.tom = WHEN_W.eve;   // «Завтра вечером» — как вечер (запасной подбор квиза, если нет assets/pick.js)
  let Q = null, quizRes = null;
  function quizHtml(msg) {
    const s = QZ[Q.step];
    return `<div class="qz-prog" role="img" aria-label="Вопрос ${Q.step + 1} из ${QZ.length}">${QZ.map((x, i) => `<i${i <= Q.step ? ' class="on"' : ''}></i>`).join('')}</div>
      <h3 id="qzQ" tabindex="-1">${s.q}</h3>
      <div class="qz-opts" role="group" aria-labelledby="qzQ">${s.o.map(([v, t]) =>
        `<button type="button" class="qz-opt" data-qz="${s.k}" data-v="${v}">${t}</button>`).join('')}</div>
      ${s.k === 'where' && QZ_OKRS.length ? `<div class="qz-okrs" role="group" aria-label="Или ${ctxt('okr')}">${QZ_OKRS.map(o =>
        `<button type="button" class="chip" data-qz="where" data-v="${o}">${OKR_NAME[o]}</button>`).join('')}</div>` : ''}
      <p class="muted qz-msg${Q.busy ? ' busy' : ''}" role="status">${esc(msg || '')}</p>
      ${Q.step ? `<button type="button" class="link qz-back" data-qz="back">${I('arrow')}Назад</button>` : ''}`;
  }
  function quizStep(msg) {
    const box = $('#qz');
    if (!box || !Q) return;
    box.innerHTML = quizHtml(msg);
    const h = $('#qzQ');
    if (h) h.focus({ preventScroll: true });
  }
  function openQuiz(so) {
    Q = { step: 0, who: mode, bud: 0, when: 'eve', where: 'any', near: null, busy: false, loc: 0 };
    openSheet(`<div class="qz" id="qz">${quizHtml()}</div>`, Object.assign({ kind: 'quiz', label: 'Подобрать за 10 секунд', url: sheetUrl('quiz=1') }, so));
    return true;
  }
  function quizAnswer(k, v) {
    if (!Q || $('#sheet').dataset.kind !== 'quiz') return;
    Q.loc++; Q.busy = false;   // ответили, пока искали геолокацию, — её ответ больше не нужен
    if (k === 'back') { if (Q.step > 0) { Q.step--; quizStep(); } return; }
    if (k !== QZ[Q.step].k) return;
    if (k === 'who' && ORDER.includes(v)) Q.who = v;
    else if (k === 'bud') Q.bud = [1, 2].includes(+v) ? +v : 0;
    else if (k === 'when' && WHEN_SUM[v]) Q.when = v;
    else if (k === 'where') {
      if (v === 'near') { quizNear(); return; }
      Q.where = QZ_OKRS.includes(v) ? v : 'any';
      Q.near = null;
    } else return;
    if (k === 'where') { quizFinish(); return; }
    Q.step++;
    quizStep();
  }
  /* «Рядом со мной»: точка уже выбрана в каталоге — сразу; иначе спрашиваем браузер, а пока можно выбрать округ */
  function quizNear() {
    if (near) { Q.where = 'near'; Q.near = near; quizFinish(); return; }
    const okr = QZ_OKRS.length ? ctxt('okr') + ' или ' : '';
    if (!G || typeof G.locate !== 'function') { quizStep(`Не получилось узнать, где ты. Выбери ${okr}«Неважно».`); return; }
    const run = ++Q.loc;
    Q.busy = true;
    quizStep(`Определяем, где ты… Можно не ждать — выбери ${okr}«Неважно».`);
    G.locate(city).then(p => {
      if (!Q || Q.loc !== run || !SH.isOpen() || $('#sheet').dataset.kind !== 'quiz') return;
      Q.where = 'near'; Q.near = p;
      quizFinish();
    }).catch(err => {
      if (!Q || Q.loc !== run || !SH.isOpen() || $('#sheet').dataset.kind !== 'quiz') return;
      Q.busy = false;
      // подсказки geo.js зовут выбрать метро или точку на карте — в квизе их нет, тут свои
      quizStep((QZ_GEO[err && err.code] || QZ_GEO.unavailable) + ` Выбери ${okr}«Неважно».`);
    });
  }
  const QZ_GEO = {
    denied: 'Доступ к геопозиции запрещён для этого сайта.',
    unavailable: 'Браузер не смог определить, где ты.',
    timeout: 'Браузер слишком долго определял место.',
    unsupported: 'Этот браузер не умеет определять место.',
    get far() { return 'Похоже, ты не ' + cityConf().in + ' (или включён VPN).'; },
  };
  /* Лучшие планы: время дня, бюджет, где, сезон, погода, оценки гостей и «Для тебя»; три разных — без общих мест */
  const quizIntent = q => ({ mode: q.who, bud: q.bud, when: q.when === 'tom' ? 'eve' : q.when, day: q.when === 'tom' ? K.numDay(K.dayNum(todayYmd) + 1) : q.when === 'day' ? 'weekend' : null,
    okr: q.where !== 'any' && q.where !== 'near' ? q.where : null, near: q.where === 'near', tags: [], hints: [], cats: [], ev: [], kinds: [], words: [] });
  function quizPick(q) {
    if (PK) {
      const rs = safe(() => PK.plans(quizIntent(q), pickCtx({ mode: q.who, anyMode: false, point: q.near, limit: 3 })), []);
      const timeF = (FILTERS.find(f => f[0] === (q.when === 'day' ? 'day' : 'eve')) || FILTERS[0])[2];
      if (rs.length) return { q, plans: rs.map(r => r.plan), why: new Map(rs.map(r => [r.plan.id, r.why])), events: quizEvents(q),
        total: modePlans(q.who).filter(p => timeF(p) && budOk(planPrice(p), q.bud)).length };
    }
    const all = modePlans(q.who);
    const bad = q.when === 'day' ? weekendDays().some(d => wxWetDay(WX && WX.day === todayYmd && WX.days[d])) : !!wxHint(WX);
    const timeFn = (FILTERS.find(f => f[0] === (q.when === 'day' ? 'day' : 'eve')) || FILTERS[0])[2];
    const score = p => {
      const st = K.planStops(p), price = planPrice(p);
      let s = (WHEN_W[q.when][p.when] || 0) + planQuality(p, bad);
      if (q.when === 'late') { if (hasTag(p, 'late')) s += 2.5; if (st.some(x => K.placeHints(x).includes('night'))) s += 1; }
      if (q.bud && price > q.bud) s -= 4 * (price - q.bud);
      if (q.where === 'near' && q.near && st[0]) s += 2.5 - K.distM(q.near, st[0]) / 1500;
      else if (q.where !== 'any' && q.where !== 'near') s += st[0] && st[0].okr === q.where ? 3 : st.some(x => x.okr === q.where) ? 2 : -2;
      return s;
    };
    const ranked = all.map((p, i) => [p, score(p), i]).sort((a, b) => (b[1] - a[1]) || a[2] - b[2]).map(x => x[0]);
    const plans = [], used = new Set();
    ranked.forEach(p => { if (plans.length < 3 && !p.stops.some(id => used.has(id))) { plans.push(p); p.stops.forEach(id => used.add(id)); } });
    ranked.forEach(p => { if (plans.length < 3 && !plans.includes(p)) plans.push(p); });
    const total = all.filter(p => timeFn(p) && budOk(planPrice(p), q.bud)).length;
    return { q, plans, events: quizEvents(q), total };
  }
  /* Два события под ответы: в нужное время (вечер — 17:00–21:30, поздно — с 21:00 или вечеринка, днём — до 18:00),
     в бюджете (если цена известна) и ближе к человеку */
  function quizEvents(q) {
    if (!A || typeof A.upcoming !== 'function') return [];
    let list = here(safe(() => A.upcoming({ mode: q.who, when: q.when === 'day' ? 'weekend' : q.when === 'tom' ? 'tomorrow' : 'today', city }), []));
    if (list.length < 2 && q.when !== 'day' && q.when !== 'tom') list = list.concat(here(safe(() => A.upcoming({ mode: q.who, when: 'week', city }), [])).filter(e => !list.some(x => x.id === e.id)));
    const maxRub = q.bud === 1 ? 1500 : q.bud === 2 ? 3000 : Infinity;
    const fit = e => { const t = e.time || '';
      if (q.when === 'day') return e.long || !t || t < '18:00';
      if (q.when === 'late') return t >= '21:00' || e.cat === 'party';
      if (q.when === 'tom') return !t || (t >= '17:00' && t <= '21:30');
      return !t || (t >= '17:00' && t <= '21:30'); };
    const sc = e => {
      let s = e.next === todayYmd && q.when !== 'day' ? 1 : 0;
      if (e.long) s -= q.when === 'day' ? 0 : 1;
      if (e.price && e.price[0] > maxRub) s -= 3;
      if (q.near && e.lat != null) s += 1.5 - K.distM(q.near, e) / 3000;
      return s;
    };
    return list.filter(fit).map((e, i) => [e, sc(e), i]).sort((a, b) => (b[1] - a[1]) || a[2] - b[2]).slice(0, 2).map(x => x[0]);
  }
  function quizFinish() {
    const q = Object.assign({}, Q);
    Q.loc++; Q.busy = false;
    const res = quizPick(q);
    T.ev('quiz_done', { mode: q.who, v: [q.bud || 'any', q.when, q.where].join('|') });
    // результат — на странице, над готовыми планами: карточки открываются и закрываются, а подборка остаётся
    closeSheet(() => {
      if (q.who !== panel.who) setPanel({ who: q.who });
      quizRes = res;
      renderQuizRes();
      const box = $('#quizRes'), h = $('#qrTitle');
      if (box) box.scrollIntoView({ behavior: 'smooth', block: 'start' });
      if (h) h.focus({ preventScroll: true });
    });
  }
  const qrPlan = p => { const { st, price } = planMeta(p), ph = K.planPhoto(p), free = st.every(freeWalk);
    return `<button type="button" class="qr-it" data-plan="${esc(p.id)}">
      ${ph ? `<span class="qr-ph"><img src="${esc(ph.t)}" alt="" loading="lazy" decoding="async"></span>` : noPh('qr-ph', planCat(st))}
      <span class="qr-main"><b>${esc(p.title)}</b><small>${esc(st.map(x => x.name).join(' → '))}</small>
        <span class="qr-meta">${esc(estText(price, free))}${RV ? ` <span data-rate-plan="${esc(p.id)}">${safe(() => RV.planBadge(p), '')}</span>` : ''}</span>${quizRes && quizRes.why && quizRes.why.get(p.id) ? whyHtml(quizRes.why.get(p.id)) : ''}</span>
    </button>`; };
  /* значок события: фото площадки (K.evPhoto), иначе иконка жанра */
  const evTile = (e, cls) => { const ph = K.evPhoto ? K.evPhoto(e) : null;
    return ph ? `<span class="${cls} evp" aria-hidden="true"><img src="${esc(ph.t)}" alt="" loading="lazy" decoding="async"></span>` : noPh(cls, e.cat); };
  const qrEvent = e => `<button type="button" class="qr-it" data-open-event="${esc(e.id)}">
      ${evTile(e, 'qr-ph')}
      <span class="qr-main"><b>${esc(e.title)}</b>${facts([esc(evWhen(e, true)), esc(e.venue || '')])}</span>
    </button>`;
  function renderQuizRes() {
    const box = $('#quizRes');
    if (!box) return;
    box.classList.toggle('hidden', !quizRes);
    if (!quizRes) { box.innerHTML = ''; return; }
    const { q, plans, events, total } = quizRes;
    const sum = [K.MODES[q.who].label, q.bud ? BUDGETS.find(b => b[0] === q.bud)[1] + ' на человека' : 'любой бюджет', WHEN_SUM[q.when],
      q.where === 'near' ? 'рядом с тобой' : OKR_NAME[q.where] || ''].filter(Boolean).join(', ');
    const evHead = q.when === 'day' ? 'В афише на выходных' : !events.every(e => e.next === todayYmd) ? 'Ближайшие события'
      : events.some(e => e.long) ? 'Сегодня в афише' : q.when === 'late' ? 'В афише сегодня ночью' : 'В афише сегодня вечером';
    box.innerHTML = `
      <div class="qr-head"><h3 id="qrTitle" tabindex="-1">Подобрали для тебя</h3>
        <button type="button" class="qr-x" data-q-close aria-label="Скрыть подборку">${I('x')}</button></div>
      <p class="qr-sum">${esc(sum)}</p>
      ${PK ? nyHtml(PK.moment(quizIntent(q)).day, plans) : ''}
      ${plans.length ? `<div class="qr-list">${plans.map(qrPlan).join('')}</div>` : '<p class="pl-empty">Под такие ответы планов не нашлось — попробуй другой бюджет или время.</p>'}
      ${events.length ? `<h3 class="qr-k">${evHead}</h3><div class="qr-list">${events.map(qrEvent).join('')}</div>` : ''}
      <div class="qr-foot">${total > plans.length ? `<button type="button" class="btn ghost" data-q-all>Все подходящие</button>` : ''}<button type="button" class="btn ghost" data-q-again>${I('redo')}Заново</button></div>`;
  }
  /* «Все подходящие планы»: бюджет и время дня из ответов — в фильтры каталога */
  function quizApply() {
    const q = quizRes && quizRes.q;
    if (!q) return;
    bud = q.bud; flt = q.when === 'day' ? 'day' : 'eve'; climit = CSTEP; plimit = PSTEP;
    renderCards();
    renderPlaces();
    syncUrl();
    $('#filters').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  const qrBox = $('#quizRes');
  if (qrBox) qrBox.addEventListener('click', e => {
    const t = e.target;
    if (t.closest('[data-q-close]')) { quizRes = null; renderQuizRes(); const b = $('#quiz'); if (b) b.focus({ preventScroll: true }); return; }
    if (t.closest('[data-q-again]')) { openQuiz(); return; }
    if (t.closest('[data-q-all]')) { quizApply(); return; }
    const ev = t.closest('[data-open-event]');
    if (ev) { openEvent(ev.dataset.openEvent); return; }
    const p = t.closest('[data-plan]');
    if (p) openPlan(p.dataset.plan, PK && quizRes ? { day: PK.moment(quizIntent(quizRes.q)).day } : null);
  });
  const qzBtn = $('#quiz');
  if (qzBtn) qzBtn.onclick = () => openQuiz();

  /* ---------- «Что хочется?» и «Куда пойти сегодня» (assets/intent.js, assets/pick.js) ----------
     Пустой запрос — подбор на ближайшее время (день, вечер, ночь) с погодой, часами работы мест и вкусом человека;
     запрос обычными словами — KudaIntent.parse → те же оценки KudaPick: три разных плана, до двух событий и места,
     если назвали что-то словами. Под каждым планом — «почему»: открыто до…, под крышей, сколько идти от метро, «ты любишь…».
     Чипы под полем дописывают и убирают слова запроса. ?q=… в ссылке (из бота) — сразу этот запрос; в адресе страницы он не остаётся,
     чтобы текст запроса не уходил в Метрику и историю браузера.
     «Не то» — 30 дней не показываем этот план здесь (KudaTrack.notThis). Вкус «это или то» — KudaTrack.taste */
  const IN = window.KudaIntent && typeof window.KudaIntent.parse === 'function' ? window.KudaIntent : null;
  const PK = window.KudaPick && typeof window.KudaPick.plans === 'function' && typeof window.KudaPick.sift === 'function' ? window.KudaPick : null;
  const ASK_WHEN = ['сейчас', 'сегодня вечером', 'завтра', 'на выходных'];
  const ASK_MAX = 120, NOW_MAX = 9;
  /* В поле — целый пример запроса: видно, что понимаем фразу, а не одно слово */
  const ASK_EG = { date: 'Ужин на двоих вечером', guys: 'Баня в субботу', girls: 'Бранч в субботу' };
  let askQ = '', askN = 3, askLoc = 0;
  const askHas = (text, tok) => IN.norm(text).includes(IN.norm(tok));
  /* Убрать слово запроса — без учёта регистра и «ё» */
  function askCut(text, tok) {
    const body = tok.replace(/[её]/gi, '[её]').replace(/ /g, '\\s+');
    return text.replace(new RegExp('(^|[\\s,.;])' + body + '(?=$|[\\s,.;!?])', 'i'), '$1')
      .replace(/\s*,(\s*,)+/g, ',').replace(/^[\s,.;]+|[\s,.;]+$/g, '').replace(/\s{2,}/g, ' ');
  }
  /* Убрать распознанное условие: ищем самый короткий кусок запроса, без которого этот чип пропадает, а остальные остаются */
  function askWithout(text, label) {
    if (!IN) return '';
    const parse = t => { const q = IN.parse(t, { city }); return { chips: q.chips.map(c => c.t), words: q.words }; };
    const was = parse(text), rest = was.chips.filter(t => t !== label);
    const tidy = t => t.replace(/\s+/g, ' ').replace(/^[\s,.;]+|[\s,.;]+$/g, '').replace(/\s+(?:в|во|на|с|со|у|к|и|от|до|не)$/i, '');
    const fits = (t, strict, may) => { const got = t ? parse(t) : { chips: [], words: [] }; if (/₽/.test(label) && got.chips.some(x => /₽/.test(x))) return false; return !got.chips.includes(label) && rest.every(x => x === may || got.chips.includes(x)) && (!strict || got.words.every(x => was.words.includes(x))); };
    // деньги — вместе с числом: без «до» в запросе остались бы голые «1500»
    const noSum = tidy(text.replace(/(^|[\s,])(?:до|по|не дороже|не больше|максимум|в пределах|бюджет(?:\s+до)?|(?=\d[\d\s]*(?:[.,]\d)?\s*(?:к|т|р|₽|тыс|руб)))\s*\d[\d\s]*(?:[.,]\d)?\s*(?:к|т|р|₽|тыс[а-яё]*|руб[а-яё]*)?(?:\s+(?:с|на|за)\s+(?:человека|чел|каждого|двоих|всех|одного|нос))?(?=[\s,.;]|$)/i, '$1'));
    if (/₽/.test(label) && noSum !== tidy(text) && fits(noSum)) return noSum;
    const w = text.split(/\s+/), PREP = /^(?:в|во|на|с|со|у|к|и|от|до|для|без)$/i,
      ADJ = /^(?:жив|больш|небольш|маленьк|красив|хорош|крут|классн|уютн|интересн|вкусн|отличн|прикольн)[а-яё]{2,3}$/i;
    // вырезаем слова вместе с предлогом перед ними: «концерт в субботу недорого» → «концерт недорого»
    // с определением перед ними — если остальные условия целы: «бар с живой музыкой» → «бар», а не «бар с живой»
    const cut = (i, n, adj) => { let a = i; if (adj) while (a > 0 && ADJ.test(w[a - 1])) a--; while (a > 0 && PREP.test(w[a - 1])) a--; return tidy(w.slice(0, a).concat(w.slice(i + n)).join(' ')); };
    // сначала — без обрывков («день рождения» целиком, а не «рождения»), потом — как получится
    for (const strict of [true, false]) for (let n = 1; n <= Math.min(5, w.length); n++) for (let i = 0; i + n <= w.length; i++) {
      const t = cut(i, n), a = cut(i, n, true);
      if (a !== t && fits(a, strict, 'красиво')) return a;   // «кафе с красивым видом» → «кафе»: «красиво» уходит вместе с видом
      if (fits(t, strict)) return t;
    }
    // «музей бесплатно» без «культура»: слово дало сразу два условия — убираем оба, остальное оставляем
    for (const strict of [true, false]) for (let n = 1; n < w.length; n++) for (let i = 0; i + n <= w.length; i++) {
      const t = cut(i, n), got = t && parse(t);
      if (got && got.chips.length && !got.chips.includes(label) && (!strict || got.words.every(x => was.words.includes(x)))) return t;
    }
    return '';
  }
  /* Подходящие планы под запрос: названо что-то конкретное — только те, где это есть */
  const askSkip = () => new Set((T.noList ? T.noList('plan') : []).concat(T.beenList ? T.beenList('plan') : []));
  function askCount(text) {
    const q = withPanel(IN.parse(text, { city })), got = PK.sift(q, safe(() => PK.plans(q, pickCtx({ limit: 60, skip: askSkip(), anyMode: !q.mode })), []));
    return got.soft ? 0 : got.list.length;
  }
  /* Ничего не нашлось: какое одно условие убрать, чтобы нашлось, — до двух кнопок «Без «до 1 500 ₽»: 7 планов» */
  function relaxHtml(q) {
    if (!asksMany(q)) return '';
    const ways = q.chips.filter(c => c.k !== 'who').map(c => [c.t, askWithout(askQ, c.t)]).filter(x => x[1]).map(([t, text]) => [t, askCount(text)]).filter(x => x[1]).sort((a, b) => b[1] - a[1]).slice(0, 2);
    return ways.length ? `<div class="now-relax">${ways.map(([t, n]) => `<button type="button" class="btn ghost" data-chip-x="${esc(t)}">Без «${esc(t)}»: ${n < 60 ? n : '60+'} ${plural(n, 'план', 'плана', 'планов')}</button>`).join('')}</div>` : '';
  }
  const asksMany = q => q.chips.length > 1;
  function askToggle(tok) {
    if (askHas(askQ, tok)) askQ = askCut(askQ, tok);
    else {
      // «когда» — одно: «завтра» заменяет «сегодня вечером»
      if (ASK_WHEN.includes(tok)) ASK_WHEN.forEach(w => { if (askHas(askQ, w)) askQ = askCut(askQ, w); });
      askQ = (askQ.trim() ? askQ.trim().replace(/[,.;]+$/, '') + ', ' : '') + tok;
    }
    askQ = askQ.slice(0, ASK_MAX);
    askN = 3;
    const inp = $('#askQ');
    if (inp) inp.value = askQ;
    renderAsk();
    syncUrl();
  }
  function renderAsk() {
    safe(() => sessionStorage.setItem('kuda-ask', askQ));   // текст запроса — только в этой вкладке: переживает обновление, в адрес не попадает
    const inp = $('#askQ');
    if (inp) inp.placeholder = ASK_EG[mode];
    $$('#askChips [data-tok]').forEach(b => { const on = !!IN && askHas(askQ, b.dataset.tok); b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); });
    renderNow();
  }
  /* «С кем» и «когда» — кнопки панели «Куда пойдём?» (deck.js). Лента под ней подбирает на то же: иначе выбрано «Вечером»,
     а ниже — «Куда пойти сегодня днём». Колода хранит выбор в этой вкладке; по умолчанию до пяти — вечер, позже — «сейчас» */
  // пока сайт обновляется, вместе с новым hub.js может прийти прежний shared.js или pick.js
  const nyDay = d => (K.nyDay ? K.nyDay(d) : '');
  const PANEL_WHEN = { now: 'сейчас', eve: 'сегодня вечером', tom: 'завтра вечером', wknd: 'на выходных' };
  const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const panel = Object.assign({ who: mode, when: '' }, safe(() => JSON.parse(sessionStorage.getItem('kuda-deck-intent')), null));
  if (!panel.set || !has(PANEL_WHEN, panel.when)) { const h = new Date(Date.now() + 3 * 3600e3).getUTCHours(); panel.when = h >= 5 && h < 17 ? 'eve' : 'now'; }
  if (panel.who !== 'solo' || panel.mode !== mode) panel.who = mode;   // «Один» помним, пока не пришли по ссылке с другим поводом (?m=girls)
  function setPanel(it) {
    Object.assign(panel, it, { mode });
    if (ORDER.includes(panel.who) && panel.who !== mode) { setMode(panel.who); return; }
    renderNow();
    try { document.dispatchEvent(new CustomEvent('kuda-panel')); } catch (e) { /* старый браузер */ }   // кнопки панели рисует deck.js
  }
  /* Чего не сказали словами, берём с панели. На запрос словами — только нажатую кнопку (panel.set): «музей» в полдень не должен
     искать закрытое вечером лишь потому, что «Вечером» стоит по умолчанию. «Бар вечером» при нажатом «Завтра» — завтра вечером,
     «музей сегодня» при «Вечером» — сегодня вечером. С детьми — днём: сегодня или завтра, решает KudaPick.moment */
  function withPanel(q) {
    const w = IN.parse(PANEL_WHEN[panel.when], { city }), td = K.todayMsk(), today = w.day === td,   // не todayYmd: вкладку могли открыть вчера
      out = Object.assign({}, q);
    if (panel.who === 'solo' && !(q.mode || q.kids || q.family || q.group)) out.solo = true;
    if (q.text.trim() && !panel.set) return out;
    if (!q.day && !(q.kids && today)) out.day = w.day;
    if (!q.when && !q.kids && (!q.day || (today && q.day === td))) out.when = w.when;
    return out;
  }
  /* На какое время сейчас подбирает лента */
  const nowMoment = () => (IN && PK ? PK.moment(withPanel(IN.parse(askQ, { city }))) : { day: todayYmd });
  /* Непогода в день встречи: сегодня — по сейчас и прогнозу на день, другие дни — по прогнозу Open-Meteo (WX.days) */
  const wetOn = ymd => !!WX && WX.day === todayYmd && (ymd === todayYmd ? !!wxHint(WX) : wxWetDay(WX.days && WX.days[ymd]));
  /* Контекст подбора: город, режим, погода, точка «рядом», вкус, модель «Для тебя», оценки гостей */
  /* Повторы делают каталог маленьким (фокус-группа): что показывали в «Лучшее сейчас» в прошлые дни, в следующий раз — ниже.
     Внутри одного дня список не перетасовываем. Хранится только у человека (kuda-shown: id плана → день), 10 дней */
  const SHOWN_KEY = 'kuda-shown', SHOWN_DAYS = 10;
  const shownMap = () => { try { return JSON.parse(localStorage.getItem(SHOWN_KEY) || '{}') || {}; } catch (e) { return {}; } };
  function noteShown(ids) {
    const m = shownMap(), d = K.dayNum(K.todayMsk());
    ids.forEach(id => { m[id] = d; });
    Object.keys(m).forEach(id => { if (!(d - m[id] <= SHOWN_DAYS)) delete m[id]; });
    try { localStorage.setItem(SHOWN_KEY, JSON.stringify(m)); } catch (e) { /* приватный режим — без памяти */ }
  }
  const seenBefore = () => { const m = shownMap(), d = K.dayNum(K.todayMsk()); return new Set(Object.keys(m).filter(id => m[id] < d)); };
  function pickCtx(o) {
    return Object.assign({
      city, mode, anyMode: true, wetOn, point: near, taste: T.taste ? T.taste() : null, interest: T.interestOf || null, seen: seenBefore(),
      learned: T.ready() ? (kind, id) => T.score(kind, id) : null,
      rating: RV ? id => safe(() => RV.score(id), 0) : null,
    }, o);
  }
  /* «Куда пойти сегодня вечером», «… завтра днём», «… этой ночью» */
  function nowTitle(mo) {
    const td = K.todayMsk(), tm = K.numDay(K.dayNum(td) + 1);
    const h = new Date(Date.now() + 3 * 3600e3).getUTCHours();
    if (mo.day === td && mo.when === 'late') return h < 5 ? 'Куда пойти этой ночью' : 'Куда пойти сегодня поздно';
    const w = { day: 'днём', eve: 'вечером', late: 'поздно' }[mo.when] || '';
    const d = mo.day === td ? 'сегодня' : mo.day === tm ? 'завтра' : IN.dayText(mo.day);
    return `Куда пойти ${d} ${w}`.trim();
  }
  function nowSub(mo) {
    const w = mo.day === todayYmd ? wxHint(WX) : null;
    return w ? w.text : '';
  }
  /* Под Новый год — одна честная строка на всю подборку: праздничных часов мы не знаем (DateKit.nyDay). list — планы и места */
  const nyHtml = (day, list) => { const d = nyDay(day); return d && list.some(x => !PK || !PK.byHours || PK.byHours(x)) ? `<p class="now-sub">${d} часы работы могут отличаться, проверь перед выходом</p>` : ''; };
  const whyHtml = why => why.length ? `<span class="now-why">${why.map(w => `<span>${esc(w.t.replace(/^≈\s*/, ''))}</span>`).join('')}</span>` : '';
  function nowPlanHtml(r, i) {
    const p = r.plan, { st, price } = planMeta(p), ph = K.planPhoto(p);
    // нажали «Не то» — спрашиваем почему: от ответа зависит, что поменять (бюджет, расстояние, формат или «уже были»)
    if (noAsk === p.id) return `<div class="now-it now-noask" role="group" aria-label="Почему не подходит «${esc(p.title)}»">
      <p><b>Почему не то?</b><small>${esc(p.title)}</small></p>
      <div class="rate-row"><button type="button" data-no-why="price">Дорого</button><button type="button" data-no-why="far">Далеко</button><button type="button" data-no-why="format">Не наш формат</button><button type="button" data-no-why="been">Уже были</button><button type="button" class="link" data-no-why="cancel">Отмена</button></div></div>`;
    // «(с друзьями)» — только когда план из чужого режима, а с кем идут, не сказали; одному и с родными «(свидание)» ни к чему
    const other = !r.said && p.mode && p.mode !== mode && K.MODES[p.mode] ? ` (${K.MODES[p.mode].label.toLowerCase()})` : '';
    return `<div class="now-it">
      <button type="button" class="qr-it now-main" data-plan="${esc(p.id)}">
        ${ph ? `<span class="qr-ph"><img src="${esc(i === 0 ? ph.s : ph.t)}" alt="" loading="lazy" decoding="async">${i === 0 ? phBadge(st) : ''}</span>` : noPh('qr-ph', planCat(st))}
        <span class="qr-main"><b>${esc(p.title)}</b><small>${esc(st.map(x => x.name).join(' → ') + other)}</small>${facts([esc(estText(price, st.every(freeWalk), r.one ? 'guys' : p.mode)), metroFact(st[0]), ...r.why.map(w => w.t).filter(t => !/₽|бесплатно/.test(t)).slice(0, 2).map(esc)])}</span>
      </button>
      <button type="button" class="now-no" data-no="${esc(p.id)}" aria-label="Не то: ${esc(p.title)} — показать другое" title="Не то — показать другое">${I('x')}</button>
    </div>`;
  }
  const nowEventHtml = r => `<button type="button" class="qr-it" data-open-event="${esc(r.ev.id)}">
      ${evTile(r.ev, 'qr-ph')}
      <span class="qr-main"><b>${esc(r.ev.title)}</b>${r.ev.venue ? `<small>${esc(r.ev.venue)}</small>` : ''}${whyHtml(r.why)}</span></button>`;
  const nowPlaceHtml = r => { const p = r.place, ph = K.photo(p);
    return `<button type="button" class="qr-it" data-place="${esc(p.id)}">
      ${ph ? `<span class="qr-ph"><img src="${esc(ph.t)}" alt="" loading="lazy" decoding="async"></span>` : noPh('qr-ph', placeCat(p))}
      <span class="qr-main"><b>${esc(p.name)}</b>${facts([esc(kindUp(p.kind)), metroFact(p)])}${whyHtml(r.why)}</span></button>`; };
  /* «Рядом со мной» в запросе, а точки ещё нет — спрашиваем браузер один раз */
  function askLocate() {
    if (askLoc || !G || typeof G.locate !== 'function') return;
    askLoc = 1;
    G.locate(city).then(p => { askLoc = 0; near = p; safe(() => G.save(p, city)); renderNow(); renderPlaces(); }, () => { askLoc = 2; renderNow(); });
  }
  /* Позвать по найденному: свидание — пусть выберет из этих, компания — голосуем за эти (create.html?list=…, assets/cols.js) */
  function nowInviteUrl(ids, title, m = mode) {
    if (!CO || !ids.length) return '';
    const v = CO.encodeList(ids);
    return v ? createUrlQ('list=' + v + (title ? '&t=' + encodeURIComponent(title.slice(0, 40)) : ''), m) : '';
  }
  /* Текст запроса — в приглашение, но не в разметку страницы (у тестера её записывает Вебвизор): дописываем к ссылке при нажатии */
  let inviteT = '';
  const addTitle = e => {
    if (e.type === 'auxclick' && e.button !== 1) return;
    const a = e.target.closest('a[data-now-invite], #heroMode a.primary, #sheet a[data-act="create"]');
    const t = a && (a.dataset.act ? listT : inviteT);
    if (!t || !/[?&]list=/.test(a.href)) return;
    e.preventDefault();
    const u = a.href + '&t=' + encodeURIComponent(t.slice(0, 40));
    // средняя кнопка, Cmd, Ctrl и Shift — в новой вкладке, как у обычной ссылки
    if (e.type === 'auxclick' || e.metaKey || e.ctrlKey || e.shiftKey) window.open(u, '_blank', 'noopener'); else location.href = u;
  };
  document.addEventListener('click', addTitle);
  document.addEventListener('auxclick', addTitle);
  /* «Голосование в Telegram»: бот-помощник (config.js → telegram.app) по ссылке t.me/<бот>?start=poll_<номер>_…
     покажет эти планы и кнопку «Голосование в чат». Номер плана — FNV-1a от id, 6 знаков base36, как ref() в bot/core.mjs;
     в start-параметре до 64 знаков — значит, не больше восьми планов */
  const TG_APP = /^[A-Za-z0-9_]{5,32}$/.test(String((CFG.telegram || {}).app || '')) ? CFG.telegram.app : '';
  const tgRef = id => { let h = 0x811c9dc5; for (const ch of String(id)) { h ^= ch.codePointAt(0); h = Math.imul(h, 0x01000193) >>> 0; } return h.toString(36).padStart(6, '0').slice(-6); };
  const tgPollUrl = ids => (TG_APP && ids.length > 1 ? `https://t.me/${TG_APP}?start=poll_${ids.slice(0, 8).map(tgRef).join('_')}` : '');
  /* ---------- «Выбор недели» (KudaPick.top): одна лента — выбор дня первой карточкой, за ним неделя — вместо длинных списков ----------
     Отбор общий на день (жанр, цена, погода, часы работы), свои интересы из афиши и вкус его подстраивают. Считаем заново,
     только когда меняются город, режим, день, погода или интересы */
  let topSig = '', topKey = '', topR = null, topHide = [];
  function topCover(x) {
    if (x.kind === 'event') {
      const ph = K.evPhoto ? K.evPhoto(x.ev) : null;
      return ph ? `<span class="fy-ph evp"><img src="${esc(ph.t)}" alt="" loading="lazy" decoding="async"></span>` : noPh('fy-ph', x.ev.cat);
    }
    const { st } = planMeta(x.plan), ph = K.planPhoto(x.plan);
    return ph ? `<span class="fy-ph"><img src="${esc(ph.t)}" alt="" loading="lazy" decoding="async"></span>` : noPh('fy-ph', planCat(st));
  }
  const topAttr = x => (x.kind === 'event' ? `data-open-event="${esc(x.ev.id)}"` : `data-plan="${esc(x.plan.id)}"`);
  const topTitle = x => (x.kind === 'event' ? x.ev.title : x.plan.title);
  const topSub = x => (x.kind === 'event' ? x.ev.venue || '' : planMeta(x.plan).st.map(s => s.name).join(' → '));
  function renderTop() {
    const box = $('#top'), blk = $('#topBlock');
    if (!box || !blk) return;
    if (!PK || typeof PK.top !== 'function') { blk.classList.add('hidden'); return; }
    const ints = T.interests ? T.interests().slice(0, 5).map(x => x.key).join(',') : '';
    const pool = [city, mode, todayYmd, WX ? WX.day + (wxHint(WX) ? 'w' : '') : '', ints].join('|');
    // планы над «Выбором недели» меняются и кнопками «когда»; на запрос словами ленту не дёргаем
    if (!askQ.trim() || pool !== topKey) topHide = $$('#now .now-main').map(b => b.dataset.plan);
    const hide = [...topHide, noAsk, ...askSkip()], sig = pool + '|' + hide.join();   // и то, что отметили «не то» или «уже были»
    if (sig === topSig) return;
    topSig = sig;
    if (pool !== topKey) { topKey = pool; topR = safe(() => PK.top(pickCtx({ interest: T.interestOf || null })), null); }
    const R = topR;
    if (!R || !R.day) { blk.classList.add('hidden'); return; }
    // то, что уже стоит главным вариантом выше, здесь не повторяем
    const x = R.day, shownNow = new Set(hide);
    const key = y => topAttr(y), list = [x].concat(R.week.filter(y => key(y) !== key(x))).filter(y => y.kind === 'event' || !shownNow.has(y.plan.id)).slice(0, 7);
    const fact = y => (y.kind === 'event' ? evWhen(y.ev) || topSub(y) : topSub(y));
    box.innerHTML = `
      <div class="block-head"><h2 id="topTitle">Выбор недели</h2><a class="quiet" href="rules.html#top">Как выбираем</a></div>
      <div class="rail top-rail">${list.map(y => `<button type="button" class="fy-card" ${topAttr(y)}>
        ${topCover(y)}<b>${esc(topTitle(y))}</b><small>${esc(fact(y))}</small></button>`).join('')}</div>`;
    blk.classList.remove('hidden');
  }
  const TASTE_SKIP = 'kuda-taste-skip';
  // вернулся (рассказал о себе или сайт уже знает его вкус) — вступление на главной свёрнуто: сразу поиск и подборка (hub.css → html.back)
  if ((T.taste && T.taste()) || T.ready()) document.documentElement.classList.add('back');
  const tasteSkipped = () => { try { return localStorage.getItem(TASTE_SKIP) === '1'; } catch (e) { return true; } };
  function renderNow() {
    const box = $('#now');
    if (!box) return;
    const blk = $('#nowBlock');
    if (!IN || !PK) { if (blk) blk.classList.add('hidden'); return; }
    const raw = IN.parse(askQ, { city }), q = withPanel(raw);
    // назвали другой город — переключаемся; подборка перерисуется уже там
    if (q.city && q.city !== city && isCity(q.city)) { setCity(q.city); return; }
    if (q.near && !near) askLocate();
    const asked = !!askQ.trim();
    const skip = askSkip();
    // без запроса — только свой режим; спросили «компы» на вкладке «Свидание» — смотрим планы всех режимов
    // с запасом: сначала фильтр «что назвали», потом askN — иначе подходящие планы терялись за лимитом
    const found = safe(() => PK.plans(q, pickCtx({ limit: Math.max(30, askN), skip, anyMode: (asked && !q.mode) || q.solo })), []);
    // назвали что-то конкретное — планы, где это есть; нет таких — ближайшее с честной пометкой (KudaPick.sift, то же правило у бота)
    const { list: pool, soft, note } = PK.sift(q, found), said = !!(q.mode || q.solo || q.kids || q.family || q.group);
    pool.forEach(r => { r.said = said; });
    // один главный и один запасной: с двумя вариантами выбирают чаще, чем с тремя и больше; остальные — «Ещё варианты»
    const lim = asked ? askN : askN - 1;
    const plans = pool.slice(0, lim);
    // выбирают глазами: крупная карточка «Лучшее сейчас» без фото проигрывает — если среди первых трёх есть план с фото
    // почти той же оценки (разница до 1,5), он встаёт первым
    if (plans.length > 1 && !K.planPhoto(plans[0].plan)) {
      const j = plans.slice(1, 3).findIndex(r => K.planPhoto(r.plan) && r.mine === plans[0].mine && r.score >= plans[0].score - 1.5) + 1;
      if (j > 0) plans.unshift(plans.splice(j, 1)[0]);
    }
    noteShown(plans.map(r => r.plan.id));
    // афиша — только на день из запроса: кнопка «Вечером» не должна прятать концерт, который завтра
    // «Завтра» и «Выходные» — на тот день, а чего на него нет (назвали артиста) — на ближайший после
    const later = panel.set && !raw.day && ['tom', 'wknd'].includes(panel.when), evq = asked && !raw.unk;
    let evs = evq ? safe(() => PK.events(later ? Object.assign({}, raw, { day: q.day }) : raw, pickCtx({ limit: 2 })), []) : [];
    if (evq && later && !evs.length) evs = safe(() => PK.events(raw, pickCtx({ limit: 24 })), []).filter(r => r.day >= PK.moment(q).day).slice(0, 2);
    const pls = safe(() => PK.places(q, pickCtx({ limit: 4 })), []);
    const mo = PK.moment(q);
    // слова запроса нашлись в местах, а в планах — нет: места показываем первыми
    const placesFirst = (q.words.length || q.kinds.length) && pls.length && (soft || !plans.length);
    const got = asked && q.chips.length ? `<div class="now-got" role="group" aria-label="Условия запроса">${q.chips.map(c => `<button type="button" data-chip-x="${esc(c.t)}" aria-label="Убрать условие: ${esc(c.t)}">${esc(c.t)}${I('x')}</button>`).join('')}</div>` : '';
    const locMsg = q.near && !near ? `<p class="muted now-msg" role="status">${askLoc === 2 ? 'Не получилось узнать, где ты, — напиши станцию метро, например «у Чистых прудов».' : 'Определяем, где ты…'}</p>` : '';
    const prof = T.taste ? T.taste() : null;
    const taste = asked ? '' : prof ? profileLine(prof)
      : !tasteSkipped() ? `<div class="now-taste"><p><b>Для кого подбираем?</b></p>
          <div class="tq-quick" role="group" aria-label="С кем идёшь">${QUICK_WHO.map(([v, t]) => `<button type="button" data-quick-who="${v}">${t}</button>`).join('')}</div>
          <button type="button" class="link" data-taste-skip>Не сейчас</button></div>` : '';
    const rate = asked ? '' : rateCard();
    const planBlock = plans.length ? `<div class="qr-list">${plans.map(nowPlanHtml).join('')}</div>`
      : `<p class="pl-empty">${pls.length || evs.length ? 'Готовых планов под это нет' + (placesFirst ? '' : ' — ниже ' + [pls.length && 'места', evs.length && 'события'].filter(Boolean).join(' и ')) + '.' : 'Под такой запрос ничего не нашлось.'}</p>${relaxHtml(q)}`;
    const placeBlock = pls.length ? `<h3 class="qr-k">Места</h3><div class="qr-list">${pls.map(nowPlaceHtml).join('')}</div>` : '';
    // в приглашение — до шести подходящих планов, а не только три на экране: у того, кого зовут, должен быть выбор
    // точных мало — добираем лучшими из той же выдачи (found уже отсортирован по запросу, часам и вкусу)
    const ids = [...new Set(plans.concat(pool, found).map(r => r.plan.id))].slice(0, Math.max(plans.length, 6));
    // «с мамой», «одному» на вкладке «Свидание» — приглашение не на свидание (в боте так же)
    const im = q.mode || (q.solo || q.kids || q.family || q.group ? 'guys' : mode), group = im !== 'date';
    inviteT = asked ? askQ : '';
    const inv = nowInviteUrl(ids, asked ? '' : nowTitle(mo).replace(/^Куда пойти /, 'Куда идём '), im);
    const cta = $('#heroMode .btn.primary');   // «Создать приглашение» — сразу с этими планами, а не с «Кофейня / Кино»
    if (cta) cta.href = inv || createUrl(im);
    const learned = (T.taste && T.taste()) || T.ready();
    box.innerHTML = `
      <div class="now-head"><h2 id="nowTitle">${esc(asked ? 'Что нашлось' : nowTitle(mo))}</h2>${asked ? `<button type="button" class="mini" data-now-clear>${I('x')}Очистить</button>` : ''}</div>
      ${asked ? got : nowSub(mo) ? `<p class="now-sub">${esc(nowSub(mo))}</p>` : ''}${nyHtml(mo.day, plans.map(r => r.plan).concat(pls.map(r => r.place)))}${locMsg}${rate}${prof ? taste : ''}
      ${q.unk ? `<p class="now-soft ym-hide-content" role="status"><b>Не поняли «${esc(askQ.trim().slice(0, 60))}»</b>Ниже — обычная подборка. Попробуй «бар», «каток» или «театр».</p>` : ''}${placesFirst ? placeBlock : ''}${soft ? `<p class="now-soft ym-hide-content" role="status"><b>${esc(note)}</b>Ниже — самое близкое.</p>${relaxHtml(q)}` : ''}${planBlock}
      <div class="qr-foot">
        ${pool.length > lim && askN < NOW_MAX ? `<button type="button" class="btn ghost" data-now-more>Ещё варианты</button>` : ''}
        ${inv && plans.length > 1 ? `<a class="btn ghost" href="${esc(inv)}" data-now-invite>${group ? 'Голосовать' : 'Пусть выберет'}</a>` : ''}
      </div>
      ${prof ? '' : taste /* знакомство — под планами: первым экраном фото «Лучшего сейчас», а не анкета */}
      ${evs.length ? `<h3 class="qr-k">В афише</h3><div class="qr-list">${evs.map(nowEventHtml).join('')}</div>` : ''}
      ${placesFirst ? '' : placeBlock}
      <p class="now-foot">${tgPollUrl(ids) ? `<a href="${esc(tgPollUrl(ids))}" target="_blank" rel="noopener" data-now-tg>${document.documentElement.classList.contains('tg') ? 'Голосование в чат' : 'Голосование в Telegram'}</a>` : ''}<button type="button" class="link" data-remind>Напоминать о ${mode === 'date' ? 'свиданиях' : 'встречах'}</button><a href="rules.html">Как работают рекомендации</a>${learned ? '<button type="button" class="link" data-now-reset>Забыть мои вкусы</button>' : ''}</p>`;
    renderTop();
  }

  /* ---------- «Давай познакомимся»: опрос → KudaTrack.setTaste (только в этом браузере) ----------
     С кем чаще ходишь (и первые ли свидания или давно вместе), что вам нравится, какое настроение, бюджет, чего не надо,
     откуда обычно едешь и — для свиданий — имена для приглашений. Каждый шаг можно пропустить; «Мой профиль» — пройти заново
     с прежними ответами. Сам опрос не открывается: при первом входе в подборке — один вопрос «С кем сегодня?» (сначала польза,
     потом вопросы), после ответа — «Ещё 3 вопроса — подберу точнее» */
  const LIKES = [['culture', 'Музеи и выставки'], ['theatre', 'Театр'], ['concert', 'Концерты'], ['standup', 'Стендап'],
    ['walk', 'Прогулки и парки'], ['view', 'Красивые виды'], ['food', 'Вкусно поесть'], ['bar', 'Бары и вино'],
    ['coffee', 'Кофе и десерты'], ['active', 'Что-то активное'], ['banya', 'Баня и спа'], ['kino', 'Кино'],
    ['karaoke', 'Караоке'], ['quest', 'Квесты'], ['pc', 'Компы и игры'], ['books', 'Книжные']];
  const MOODS = [['talk', 'Тихо, чтобы поговорить'], ['party', 'Весело и шумно'], ['romantic', 'Романтично, красиво'], ['fresh', 'Новое, где ещё не были']];
  const AVOID = [['sober', 'Без алкоголя'], ['loud', 'Без шума и толпы'], ['outdoor', 'Недолго на улице'], ['late', 'Не допоздна'], ['far', 'Недалеко от дома']];
  const LABEL = Object.fromEntries(LIKES.concat(MOODS, AVOID));
  const TQ_STEPS = ['hi', 'who', 'stage', 'likes', 'mood', 'bud', 'avoid', 'station', 'names'];
  let TQ = null;
  const tqSkip = id => (id === 'stage' && (TQ.who !== 'date' || TQ.stage === 'first')) || (id === 'names' && TQ.who !== 'date') || (id === 'hi' && TQ.edit);
  const tqVisible = () => TQ_STEPS.filter(id => !tqSkip(id));
  function tasteHtml() {
    const steps = tqVisible(), id = TQ_STEPS[TQ.step], n = steps.length, i = steps.indexOf(id), pair = TQ.who === 'date' || (!TQ.who && mode === 'date');
    const head = id === 'hi' ? '' : `<div class="qz-prog" aria-hidden="true">${steps.filter(x => x !== 'hi').map((x, k) => `<i${k < i + (steps[0] === 'hi' ? 0 : 1) ? ' class="on"' : ''}></i>`).join('')}</div>`;
    const one = (opts, key) => `<div class="qz-opts" role="group" aria-labelledby="tqQ">${opts.map(([v, t]) => `<button type="button" class="qz-opt${String(TQ[key]) === String(v) ? ' on' : ''}" data-tq-one="${key}" data-v="${v}">${esc(t)}</button>`).join('')}</div>`;
    const many = (opts, key) => `<div class="tq-chips" role="group" aria-labelledby="tqQ">${opts.map(([v, t]) => { const on = TQ[key].has(v); return `<button type="button" class="tq-chip${on ? ' on' : ''}" aria-pressed="${on}" data-tq-many="${key}" data-v="${v}">${esc(t)}</button>`; }).join('')}</div>`;
    const nav = (next, skip) => `<div class="row two tq-nav"><button type="button" class="btn ghost" data-tq-back${TQ.step ? '' : ' disabled'}>${I('arrow')}Назад</button><button type="button" class="btn primary" data-tq-next>${next || 'Дальше'}</button></div>${skip ? `<button type="button" class="link qz-back" data-tq-next>${skip}</button>` : ''}`;
    if (id === 'hi') return `<div class="tq-hi"><h3 id="tqQ" tabindex="-1">Расскажи о себе</h3>
      <p class="muted">Несколько коротких вопросов, и подборка будет под вас. Ответы остаются в этом браузере.</p>
      <div class="row two"><button type="button" class="btn ghost" data-tq-later>Позже</button><button type="button" class="btn primary" data-tq-next>Начать</button></div></div>`;
    if (id === 'who') return `${head}<h3 id="tqQ" tabindex="-1">С кем ты чаще ходишь куда-то?</h3>${one([['date', 'Со второй половинкой'], ['first', 'Хожу на первые свидания'], ['guys', 'С друзьями'], ['girls', 'С подругами']], 'whoKey')}${nav('', 'Пропустить')}`;
    if (id === 'stage') return `${head}<h3 id="tqQ" tabindex="-1">Вы вместе…</h3>${one([['new', 'Недавно — всё только начинается'], ['long', 'Давно — хочется нового и необычного']], 'stage')}${nav('', 'Пропустить')}`;
    if (id === 'likes') return `${head}<h3 id="tqQ" tabindex="-1">${pair ? 'Что нравится вам двоим?' : 'Что любит ваша компания?'}</h3><p class="muted">${pair ? 'Подумай и о том, куда хочется сводить вторую половинку.' : 'Отметь всё, что заходит.'} Можно несколько.</p>${many(LIKES, 'likes')}${nav()}`;
    if (id === 'mood') return `${head}<h3 id="tqQ" tabindex="-1">Какое настроение вам ближе?</h3>${many(MOODS, 'mood')}${nav()}`;
    if (id === 'bud') return `${head}<h3 id="tqQ" tabindex="-1">Сколько обычно тратите?</h3>${one(pair
      ? [['1', `До 3${NB}000${NB}₽ на двоих`], ['2', `3–6${NB}тыс.${NB}₽ на двоих`], ['3', 'Можно и дороже'], ['0', 'По-разному']]
      : [['1', `До 1${NB}500${NB}₽ на человека`], ['2', `1${NB}500–3${NB}000${NB}₽ на человека`], ['3', 'Можно и дороже'], ['0', 'По-разному']], 'bud')}${nav('', 'Пропустить')}`;
    if (id === 'avoid') return `${head}<h3 id="tqQ" tabindex="-1">Чего точно не надо?</h3>${many(AVOID, 'avoid')}${nav('', TQ.avoid.size ? '' : 'Ничего такого')}`;
    if (id === 'station') {
      return `${head}<h3 id="tqQ" tabindex="-1">Откуда обычно едешь?</h3>
        <p class="muted">Станция метро у дома или работы — поднимем планы, до которых недалеко.</p>
        <div id="tqSt"></div>
        ${nav(tqVisible().includes('names') ? 'Дальше' : 'Готово', 'Пропустить')}`;
    }
    return `${head}<h3 id="tqQ" tabindex="-1">Как вас зовут?</h3><p class="muted">Подставим в приглашение: «Саша зовёт Машу на свидание». По желанию.</p>
      <label class="tq-f"><span>Твоё имя</span><input class="field" id="tqMe" maxlength="30" autocomplete="given-name" value="${esc(TQ.me)}"></label>
      <label class="tq-f"><span>Имя второй половинки</span><input class="field" id="tqPartner" maxlength="30" autocomplete="off" value="${esc(TQ.partner)}"></label>
      ${nav('Готово')}`;
  }
  /* «Мой профиль» — кнопка в шапке: что запомнили и «Изменить». Ничего не рассказывали — сразу вопросы */
  function openProfile() {
    const t = T.taste && T.taste(), names = a => (a || []).map(k => LABEL[k]).filter(Boolean).join(', ');
    if (!t) { openTaste(); return; }
    const who = t.stage === 'first' ? 'Первые свидания' : (QUICK_WHO.find(x => x[0] === t.who) || [])[1];
    const bud = ['', 'Недорого', 'Средний', 'Можно дороже'][t.bud || 0];
    const rows = [['С кем', who], ['Нравится', names(t.likes)], ['Настроение', names(t.mood)], ['Бюджет', bud], ['Не надо', names(t.avoid)], ['Откуда едешь', t.station && 'м. ' + t.station.name],
      ['Имена', [t.me, t.partner].filter(Boolean).join(' и ')]].filter(r => r[1]);
    openSheet(`<div class="pf ym-hide-content"><h3 tabindex="-1">Мой профиль</h3>
      ${rows.length ? `<dl>${rows.map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>` : ''}
      <p class="muted">Хранится только на этом устройстве.</p>
      <div class="row"><button type="button" class="btn primary" id="pfEdit">Изменить</button></div></div>`, { kind: 'profile', label: 'Мой профиль' });
    $('#pfEdit').onclick = () => openTaste({ edit: true });
    T.ev('taste_open', { mode, v: 'profile' });
  }
  function openTaste(o) {
    const t = (T.taste && T.taste()) || {};
    TQ = { step: 0, edit: !!(o && o.edit), whoKey: t.stage === 'first' ? 'first' : t.who || '', who: t.who || '', stage: t.stage || '',
      likes: new Set(t.likes || []), mood: new Set(t.mood || []), avoid: new Set(t.avoid || []), bud: t.bud == null ? '' : String(t.bud),
      station: (t.station && t.station.name) || '', me: t.me || '', partner: t.partner || '' };
    while (tqSkip(TQ_STEPS[TQ.step])) TQ.step++;
    openSheet(`<div class="qz tq" id="tq">${tasteHtml()}</div>`, { kind: 'taste', label: 'Знакомство' });
    tqMount();
    T.ev('taste_open', { mode, v: TQ.edit ? 'edit' : o && o.auto ? 'auto' : 'card' });
    return true;
  }
  // станция в знакомстве — тот же выбор, что «Откуда искать?»: поиск и чипы со значком линии
  function tqMount() {
    const box = $('#tqSt');
    if (box) K.stationPicker(box, { list: safe(() => G.stations(city), []), value: TQ.station, city, onPick: v => { TQ.station = v; } });
  }
  function tasteStep(dir) {
    const b = $('#tq');
    if (!b) return;
    // текст со страницы «Имена» держим, пока листаем (станцию выбор пишет в TQ сам)
    const me = $('#tqMe'), pa = $('#tqPartner');
    if (me) TQ.me = me.value; if (pa) TQ.partner = pa.value;
    do { TQ.step += dir; } while (TQ.step > 0 && TQ.step < TQ_STEPS.length && tqSkip(TQ_STEPS[TQ.step]));
    if (TQ.step < 0) TQ.step = 0;
    if (TQ.step >= TQ_STEPS.length) { tasteDone(); return; }
    b.innerHTML = tasteHtml();
    tqMount();
    const h = $('#tqQ');
    if (h) h.focus({ preventScroll: true });
  }
  function tasteDone() {
    const st = TQ.station ? safe(() => G.stations(city), []).find(x => x.name === TQ.station) : null;
    const t = T.setTaste({ who: TQ.who, stage: TQ.stage, likes: Array.from(TQ.likes), mood: Array.from(TQ.mood), avoid: Array.from(TQ.avoid),
      bud: TQ.bud === '' ? 0 : +TQ.bud, station: st ? { name: st.name, lat: st.lat, lon: st.lon } : null, me: TQ.me, partner: TQ.partner });
    T.ev('taste_done', { mode, v: [t.who || '-', t.likes.length, t.avoid.length].join('|') });
    try { localStorage.removeItem(TASTE_SKIP); } catch (e) { /* приватный режим */ }
    const who = t.who;
    TQ = null;
    closeSheet(() => {
      askN = 3;
      if (who && who !== mode) setPanel({ who }); else renderNow();
      toast('Запомнил — теперь подбираю под вас');
      const b = $('#nowBlock');
      if (b) b.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  }
  $('#sheet').addEventListener('click', e => {
    if (!TQ || $('#sheet').dataset.kind !== 'taste') return;
    const t = e.target;
    if (t.closest('[data-tq-later]')) { try { localStorage.setItem(TASTE_SKIP, '1'); } catch (err) { /* приватный режим */ } TQ = null; closeSheet(() => renderNow()); return; }
    if (t.closest('[data-tq-back]')) { tasteStep(-1); return; }
    if (t.closest('[data-tq-next]')) { tasteStep(1); return; }
    const o = t.closest('[data-tq-one]');
    if (o) {
      const k = o.dataset.tqOne, v = o.dataset.v;
      if (k === 'whoKey') { TQ.whoKey = v; TQ.who = v === 'first' ? 'date' : v; if (v === 'first') TQ.stage = 'first'; else if (TQ.stage === 'first') TQ.stage = ''; }
      else TQ[k] = v;
      tasteStep(1);
      return;
    }
    const m = t.closest('[data-tq-many]');
    if (m) {
      const set = TQ[m.dataset.tqMany], v = m.dataset.v;
      if (set.has(v)) set.delete(v); else set.add(v);
      const on = set.has(v);
      m.classList.toggle('on', on);
      m.setAttribute('aria-pressed', String(on));
      // «Ничего такого» превращается в «Дальше», когда что-то выбрали
      if (m.dataset.tqMany === 'avoid') { const b = $('#tq .qz-back[data-tq-next]'); if (b) b.classList.toggle('hidden', set.size > 0); }
    }
  });
  /* Строка «Под вас: …» под заголовком подборки — что запомнили, и «Изменить» */
  const QUICK_WHO = [['date', 'Вторая половинка'], ['first', 'Первое свидание'], ['guys', 'Друзья'], ['girls', 'Подруги']];
  function profileLine(t) {
    const low = k => LABEL[k] && LABEL[k].toLowerCase(), likes = t.likes || [], out = [];
    if (t.stage === 'first') out.push('первые свидания'); else if (t.stage === 'long') out.push('давно вместе');
    out.push(...likes.slice(0, 3).map(low));
    if (likes.length > 3) out.push('и ещё ' + (likes.length - 3));
    out.push(...(t.mood || []).slice(0, 1).map(low));
    if (t.bud) out.push(t.bud === 1 ? (mode === 'date' ? `до 3${NB}000${NB}₽ на двоих` : `до 1${NB}500${NB}₽`) : t.bud === 2 ? (mode === 'date' ? `до 6${NB}000${NB}₽ на двоих` : `до 3${NB}000${NB}₽`) : 'можно дороже');
    out.push(...(t.avoid || []).map(low));
    if (t.who && !out.length) out.push(((QUICK_WHO.find(x => x[0] === t.who) || [])[1] || '').toLowerCase());
    const list = out.filter(Boolean);
    if (!list.length) return '';
    const more = likes.length || (t.mood || []).length || (t.avoid || []).length ? 'Изменить' : 'Уточнить вкусы';
    return `<p class="now-got now-me">${list.map(x => `<span>${esc(x)}</span>`).join('')}<button type="button" class="link" data-taste-edit>${more}</button></p>`;
  }

  /* ---------- «Как прошло?»: после похода — один тап (KudaTrack.pendingVisit / rate) ----------
     Спрашиваем про последний план, куда звали, строили маршрут или звонили, — через 12 часов и до двух недель.
     «Отлично» — сильно поднимает похожее, «Не наше» — опускает; оба и «Нормально» — 180 дней не предлагаем этот план снова */
  function rateCard() {
    const v = T.pendingVisit ? T.pendingVisit() : null;
    const p = v && K.planById(v.id);
    if (!p || K.cityOf(p) !== city) return '';
    return `<div class="now-rate" data-rate-id="${esc(p.id)}"><p><b>Как прошло: «${esc(p.title)}»?</b><small>Ответ поможет подбирать точнее</small></p>
      <div class="rate-row"><button type="button" data-rate="great">Отлично</button><button type="button" data-rate="ok">Нормально</button><button type="button" data-rate="bad">Не наше</button><button type="button" data-rate="skip">Не ходили</button></div></div>`;
  }

  /* ---------- «Не то» с причиной: дорого, далеко, не наш формат, уже были ---------- */
  let noAsk = '';
  function noWhy(id, why) {
    const p = K.planById(id), t = T.taste ? T.taste() : null;
    noAsk = '';
    if (!p || why === 'cancel') { renderNow(); return; }
    if (why === 'been') { T.been('plan', id); toast('Отметил: уже были — такое больше не предложу'); }
    else {
      T.notThis('plan', id);
      if (why === 'price') { const pr = planPrice(p); if (pr > 1 && (!t || !t.bud || t.bud >= pr)) T.tweakTaste({ bud: pr - 1 }); toast('Понял — дальше подешевле'); }
      else if (why === 'far') {
        if (t && t.station) { T.tweakTaste({ avoid: Array.from(new Set((t.avoid || []).concat('far'))) }); toast('Понял — дальше поближе к дому'); }
        else toast('Подберу поближе, если в «Моём профиле» указать, откуда едешь');
      } else toast('Понял — такого будет меньше');
    }
    T.ev('not_this', { kind: 'plan', id, v: why });
    renderNow();
  }

  /* ---------- «Напоминать о свиданиях»: повторяющееся событие в своём календаре (без сервера) ---------- */
  const WD_ICS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
  let RM = null;
  function remindHtml() {
    const pair = mode === 'date';
    const pick = (k, opts) => `<div class="tq-chips" role="group">${opts.map(([v, t]) => `<button type="button" class="tq-chip${String(RM[k]) === String(v) ? ' on' : ''}" aria-pressed="${String(RM[k]) === String(v)}" data-rm="${k}" data-v="${v}">${esc(t)}</button>`).join('')}</div>`;
    const links = remindLinks();
    return `<h3 id="rmQ" tabindex="-1">${pair ? 'Как часто напоминать о свидании?' : 'Как часто собираться?'}</h3>
      ${pick('every', [[1, 'Каждую неделю'], [2, 'Раз в две недели'], [4, 'Раз в месяц']])}
      <p class="muted">В какой день?</p>${pick('wd', [[4, 'Четверг'], [5, 'Пятница'], [6, 'Суббота'], [0, 'Воскресенье']])}
      <p class="muted">Событие появится в твоём календаре и напомнит в 12:00 — со ссылкой на подборку. Удалить его можно там же, как обычное событие.</p>
      <div class="row two"><a class="btn ghost" href="${esc(links.google)}" target="_blank" rel="noopener" data-rm-go="google">Google Календарь</a><a class="btn primary" href="${esc(links.ics)}" download="kuda-napominanie.ics" data-rm-go="ics">Другой календарь</a></div>`;
  }
  function remindLinks() {
    const pair = mode === 'date', title = pair ? '💕 Пора на свидание — куда идём?' : '🍻 Пора собраться — куда идём?';
    const site = location.origin + location.pathname + '?m=' + mode + (city !== 'msk' ? '&city=' + city : '');
    const details = 'Подборка на сегодня: ' + site;
    // ближайший такой день недели (сегодня — тоже), 12:00 по Москве
    const d0 = new Date(Date.now() + 3 * 3600e3), add = (RM.wd - d0.getUTCDay() + 7) % 7;
    const start = Date.UTC(d0.getUTCFullYear(), d0.getUTCMonth(), d0.getUTCDate() + add, 12 - 3, 0);
    const stamp = ms => new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
    const rrule = `RRULE:FREQ=WEEKLY;INTERVAL=${RM.every};BYDAY=${WD_ICS[RM.wd]}`;
    const google = 'https://calendar.google.com/calendar/render?action=TEMPLATE&text=' + encodeURIComponent(title) + '&dates=' + stamp(start) + '/' + stamp(start + 30 * 60e3) +
      '&details=' + encodeURIComponent(details) + '&recur=' + encodeURIComponent(rrule) + '&ctz=Europe/Moscow';
    const e1 = t => String(t).replace(/\\/g, '\\\\').replace(/[,;]/g, x => '\\' + x).replace(/\n/g, '\\n');
    const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Kuda idem//RU', 'CALSCALE:GREGORIAN', 'BEGIN:VEVENT', 'UID:remind-' + Date.now().toString(36) + '@kuda-idem',
      'DTSTAMP:' + stamp(Date.now()), 'DTSTART:' + stamp(start), 'DTEND:' + stamp(start + 30 * 60e3), rrule, 'SUMMARY:' + e1(title), 'DESCRIPTION:' + e1(details), 'URL:' + site,
      'BEGIN:VALARM', 'TRIGGER:PT0S', 'ACTION:DISPLAY', 'DESCRIPTION:' + e1(title), 'END:VALARM', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
    if (RM.blob) URL.revokeObjectURL(RM.blob);
    RM.blob = URL.createObjectURL(new Blob([ics], { type: 'text/calendar;charset=utf-8' }));
    return { google, ics: RM.blob };
  }
  function openRemind() {
    RM = { every: mode === 'date' ? 2 : 4, wd: 5, blob: '' };
    openSheet(`<div class="qz rm" id="rm">${remindHtml()}</div>`, { kind: 'remind', label: 'Напоминание', onClose: () => { if (RM && RM.blob) URL.revokeObjectURL(RM.blob); RM = null; } });
    T.ev('remind_open', { mode });
  }
  $('#sheet').addEventListener('click', e => {
    if (!RM || $('#sheet').dataset.kind !== 'remind') return;
    const b = e.target.closest('[data-rm]');
    if (b) { RM[b.dataset.rm] = +b.dataset.v; const box = $('#rm'); if (box) box.innerHTML = remindHtml(); return; }
    const g = e.target.closest('[data-rm-go]');
    if (g) { T.ev('remind', { mode, v: g.dataset.rmGo + '|' + RM.every }); toast('Добавь событие в календаре — и он напомнит'); }
  });

  const askForm = $('#ask');
  if (askForm && IN && PK) {
    let tmr = 0;
    const take = () => { askQ = ($('#askQ').value || '').slice(0, ASK_MAX); askN = 3; renderAsk(); syncUrl(); };
    askForm.addEventListener('submit', e => {
      e.preventDefault();
      clearTimeout(tmr);
      take();
      const q = IN.parse(askQ, { city });
      T.ev('ask', { mode, v: q.chips.map(c => c.k).join('|') || (q.words.length ? 'words' : 'empty') });
      $('#askQ').blur();
      const b = $('#nowBlock');
      if (b) b.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
    $('#askQ').addEventListener('input', () => { clearTimeout(tmr); tmr = setTimeout(take, 450); });
    $('#askChips').addEventListener('click', e => { const b = e.target.closest('[data-tok]'); if (b) { askToggle(b.dataset.tok); T.ev('ask_chip', { mode, v: b.dataset.tok }); } });
  } else if (askForm) {
    // нет модулей подбора (старая копия из кэша) — прячем поле и блок, остальная главная работает как раньше
    askForm.classList.add('hidden');
    const ch = $('#askChips'), nb = $('#nowBlock');
    if (ch) ch.classList.add('hidden');
    if (nb) nb.classList.add('hidden');
  }
  // «Топ дня» и «Топ недели»: событие — карточка афиши, план — карточка плана
  if ($('.top [data-taste]')) $('.top [data-taste]').onclick = openProfile;
  const topBox = $('#top');
  if (topBox) topBox.addEventListener('click', e => {
    const ev = e.target.closest('[data-open-event]');
    if (ev) { T.ev('top_open', { kind: 'event', id: ev.dataset.openEvent, mode }); openEvent(ev.dataset.openEvent); return; }
    const p = e.target.closest('[data-plan]');
    if (p) openPlan(p.dataset.plan, { src: 'top' });
  });
  const nowBox = $('#nowBlock');
  if (nowBox) nowBox.addEventListener('click', e => {
    const t = e.target;
    const no = t.closest('[data-no]');
    if (no) { noAsk = no.dataset.no; renderNow(); const q = $('#now .now-noask button'); if (q) q.focus({ preventScroll: true }); return; }
    const nw = t.closest('[data-no-why]');
    if (nw) { noWhy(noAsk, nw.dataset.noWhy); return; }
    const rt = t.closest('[data-rate]'), rc = t.closest('[data-rate-id]');
    if (rt && rc) {
      const r = rt.dataset.rate;
      T.rate('plan', rc.dataset.rateId, r);
      toast(r === 'great' ? 'Здорово! Буду предлагать похожее' : r === 'bad' ? 'Понял — такого будет меньше' : r === 'ok' ? 'Спасибо! Дальше — что-то новое' : 'Хорошо, не спрашиваю');
      renderNow();
      return;
    }
    if (t.closest('[data-taste-edit]')) { openTaste({ edit: true }); return; }
    if (t.closest('[data-remind]')) { openRemind(); return; }
    if (t.closest('[data-now-more]')) { askN = Math.min(NOW_MAX, askN + 3); renderNow(); return; }
    const cx = t.closest('[data-chip-x]');
    if (cx) { askQ = askWithout(askQ, cx.dataset.chipX); $('#askQ').value = askQ; askN = 3; renderAsk(); syncUrl(); T.ev('ask_chip', { v: 'off', mode }); return; }
    if (t.closest('[data-now-clear]')) { askQ = ''; $('#askQ').value = ''; askN = 3; renderAsk(); syncUrl(); $('#askQ').focus(); return; }
    const qw = t.closest('[data-quick-who]');
    if (qw) {
      const v = qw.dataset.quickWho, who = v === 'first' ? 'date' : v;
      T.setTaste(Object.assign({}, (T.taste && T.taste()) || {}, { who, stage: v === 'first' ? 'first' : '' }));
      T.ev('taste_quick', { mode, v });
      askN = 3;
      setPanel({ who });
      return;
    }
    if (t.closest('[data-taste-skip]')) { try { localStorage.setItem(TASTE_SKIP, '1'); } catch (err) { /* приватный режим */ } renderNow(); return; }
    if (t.closest('[data-now-reset]')) { T.reset(); renderNow(); toast('Забыли твои вкусы'); return; }
    if (t.closest('[data-now-invite]')) { T.ev('now_invite', { mode }); return; }
    if (t.closest('[data-now-tg]')) { T.ev('now_tg', { mode }); return; }
    const ev = t.closest('[data-open-event]');
    if (ev) { openEvent(ev.dataset.openEvent); return; }
    const pl = t.closest('[data-place]');
    if (pl) { openPlace(pl.dataset.place); return; }
    const p = t.closest('[data-plan]');
    if (p) openPlan(p.dataset.plan, { src: 'now' });
  });

  /* ---------- «Нас несколько: откуда едем?» (A11): 2–6 станций → 5 планов с наименьшим «дольше всех» ---------- */
  const MW = window.KudaMetro || null;
  function midwayHtml() {
    const names = MW ? MW.names(city) : [];
    const sel = i => `<select class="field mid-st" aria-label="Станция ${i + 1}"><option value="">${i < 2 ? 'станция' : 'ещё станция'}</option>${names.map(n => `<option>${esc(n)}</option>`).join('')}</select>`;
    return `<h3>Откуда едете?</h3>
      <p class="why">Подберём планы, куда всем ехать недолго.</p>
      <div class="mid-grid">${[0, 1, 2, 3, 4, 5].map(sel).join('')}</div>
      <div class="sheet-actions"><button type="button" class="btn primary wide" data-mid-go>Подобрать планы</button></div>
      <div class="mid-res" aria-live="polite"></div>`;
  }
  function midwayGo() {
    const st = Array.from(new Set($$('#sheet .mid-st').map(x => x.value).filter(Boolean)));
    const box = $('#sheet .mid-res');
    if (st.length < 2) { box.innerHTML = '<p class="pl-empty">Выбери хотя бы две станции.</p>'; return; }
    const rows = modePlans().map(pl => {
      const p = K.planStops(pl)[0];
      const t = p ? st.map(s => MW.minutes(city, s, p)) : [];
      if (!t.length || t.some(x => x == null)) return null;
      const max = Math.max(...t), i = t.indexOf(max);
      return { pl, max, avg: Math.round(t.reduce((a, b) => a + b, 0) / t.length), far: st[i] };
    }).filter(Boolean).sort((a, b) => a.max - b.max || a.avg - b.avg).slice(0, 5);
    box.innerHTML = rows.length ? `<div class="col-list">${rows.map(r => `<button type="button" class="col-it" data-open-plan="${esc(r.pl.id)}">${colIco({ kind: 'plan', x: r.pl })}<span><b>${esc(r.pl.title)}</b><small>${r.avg} мин в среднем, дольше всех ехать от «${esc(r.far)}»: ${r.max} мин</small></span></button>`).join('')}</div>`
      : '<p class="pl-empty">Не нашли подходящих планов — попробуй другой повод.</p>';
    T.ev('midway', { n: String(st.length), mode });
  }
  const mwBtn = $('#midway');
  if (mwBtn && MW) { mwBtn.classList.remove('hidden'); mwBtn.onclick = () => openSheet(midwayHtml(), { kind: 'midway', label: 'Откуда едем?' }); }

  /* ---------- промокоды: раздел — когда партнёров в городе PROMO_MIN и больше ---------- */
  function renderPromo() {
    const on = PROMOS.length >= PROMO_MIN;
    $('#promoBlock').classList.toggle('hidden', !on);
    $('#tabPromo').classList.toggle('hidden', !on);
    if (!on) return;
    const sup = CFG.support || {};
    const contact = sup.email ? `mailto:${sup.email}?subject=${encodeURIComponent('Промокод для гостей')}` : 'partners.html';
    $('#promoList').innerHTML = `<div class="plist">${PROMOS.map(x => { const p = K.placeById(x.place);
      return `<button type="button" class="pl-item has-promo" data-pid="${esc(x.place)}">${emoTile(p)}
        <span class="pl-main"><span class="pl-name"><span class="nm">${esc(p.name)}</span></span><span class="pl-sub">${esc(x.title)}${x.until ? ', до ' + esc(untilText(x.until)) : ''}</span>${adLine(x)}</span>
        ${priceTag(p.price)}</button>`; }).join('')}</div>
      <p class="promo-biz">Вы заведение? <a href="${esc(contact)}">Разместить промокод</a></p>`;
  }
  $('#promoList').addEventListener('click', e => { const b = e.target.closest('.pl-item[data-pid]'); if (b) openPlace(b.dataset.pid); });

  /* ---------- вкладки-якоря: подсвечиваем раздел, который сейчас на экране ---------- */
  let curSec = '';
  function syncTabs() {
    const tab = curSec === 'placesBlock' ? 'places' : { plansBlock: 'plans', eventsBlock: 'events', promoBlock: 'promo' }[curSec] || '';
    $$('#tabs a[data-tab]').forEach(a => {
      const on = a.dataset.tab === tab;
      a.classList.toggle('on', on);
      if (on) a.setAttribute('aria-current', 'true'); else a.removeAttribute('aria-current');
    });
  }
  /* land — открыли по ссылке (?tab=…): прокручиваем сразу и держим раздел на месте, пока страница догружается */
  function goTab(tab, land) {
    if (!/^[a-z]+$/.test(String(tab || ''))) return false;
    if (tab === 'map') tab = 'places';   // карты больше нет — старые ссылки ведут к списку мест
    if (tab === 'events') renderAfTab();   // вкладка «Афиша» прячется, пока не посчитаны события, — считаем сейчас
    const a = $(`#tabs a[data-tab="${tab}"]`);
    if (!a || a.classList.contains('hidden')) return false;
    if (tab === 'events') bootAfisha();   // афиша ещё не нарисована — рисуем сразу, иначе прокрутим к пустому месту
    const sec = $(a.getAttribute('href'));
    if (!sec || sec.classList.contains('hidden')) return false;
    if (land) pinTo(() => sec);
    else {
      sec.scrollIntoView({ behavior: 'smooth', block: 'start' });
      // как у обычного якоря: фокус — в раздел (на заголовок), чтобы следующий Tab шёл по разделу, а не по вкладкам
      const h = $('h2', sec);
      if (h) { if (!h.hasAttribute('tabindex')) h.tabIndex = -1; h.focus({ preventScroll: true }); }
    }
    return true;
  }
  /* Прокрутка при открытии по ссылке. Выше цели ещё догружаются шрифты, фото, лента событий, погода, галерея —
     раздел уезжает вниз, а плавная прокрутка обрывается. Поэтому прокручиваем сразу и ещё несколько секунд
     возвращаем цель на место, пока человек сам не тронул страницу. find() → элемент; alive() — цель ещё нужна */
  function pinTo(find, alive) {
    const USER_EV = ['wheel', 'touchstart', 'pointerdown', 'keydown'];   // человек сам листает или нажимает — не мешаем
    let off = false, ro = null;
    const timers = [];
    const stop = () => {
      if (off) return;
      off = true;
      timers.forEach(clearTimeout);
      if (ro) ro.disconnect();
      USER_EV.forEach(t => removeEventListener(t, stop, true));
    };
    const go = () => {
      if (off) return;
      const el = find();
      if (!el || !el.isConnected || (alive && !alive())) { stop(); return; }
      el.scrollIntoView({ block: 'start' });
    };
    USER_EV.forEach(t => addEventListener(t, stop, { capture: true, passive: true }));
    go();
    [120, 350, 700, 1200, 2000, 3000, 4500].forEach(ms => timers.push(setTimeout(go, ms)));
    timers.push(setTimeout(stop, 5000));
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(go, () => { /* ок */ });
    if (document.readyState !== 'complete') addEventListener('load', go, { once: true });
    // что-то выше цели поменяло высоту (фото, галерея, погода) — тут же возвращаем цель на место
    if (typeof ResizeObserver === 'function') {
      const el = find(), box = el && el.closest('.psheet');
      ro = new ResizeObserver(() => go());
      if (box) Array.from(box.children).forEach(c => ro.observe(c));
      else ro.observe(document.body);
    }
    return stop;
  }
  $('#tabs').addEventListener('click', e => {
    const a = e.target.closest('a[data-tab]');
    if (!a) return;
    e.preventDefault();
    goTab(a.dataset.tab);
    T.ev('tab', { v: a.dataset.tab });
  });
  if ('IntersectionObserver' in window) {
    const spy = new IntersectionObserver(es => {
      es.forEach(e => { if (e.isIntersecting) curSec = e.target.id; else if (curSec === e.target.id) curSec = ''; });
      syncTabs();
    }, { rootMargin: '-35% 0px -60% 0px' });
    ['plansBlock', 'eventsBlock', 'placesBlock', 'promoBlock'].forEach(id => { const s = $('#' + id); if (s) spy.observe(s); });
  }

  /* ---------- вход через Яндекс: кнопка — только когда вход настроен (config.js → auth.yandexClientId) ---------- */
  function renderLogin() {
    const u = AU.user(), b = $('#login');
    b.classList.toggle('hidden', !AU.enabled() && !u);
    b.innerHTML = u ? (u.avatar ? `<img src="${esc(u.avatar)}" alt="">` : I('user')) + `<span>${esc(u.name)}</span>` : `${I('user')}<span>Войти</span>`;
    b.title = u ? 'Выйти из аккаунта' : 'Войти через Яндекс';
  }
  $('#login').onclick = () => {
    if (AU.user()) {
      if (confirm('Выйти из аккаунта Яндекса на этом устройстве?')) { AU.logout(); renderLogin(); }
      return;
    }
    AU.login();
  };
  document.addEventListener('kuda-auth', () => { renderLogin(); const u = AU.user(); if (u) toast(`Привет, ${u.name}!`); });
  AU.handleReturn().then(r => { if (r && r.error) toast('Не получилось войти через Яндекс. Попробуй ещё раз.'); });

  /* ---------- согласие на аналитику и обратная связь ---------- */
  /* Плашка не появляется поверх открытой карточки (иначе закрывает её кнопки) — ждёт, пока карточку закроют */
  let consentDue = false;
  function showConsent(force) {
    if (!force && document.body.classList.contains('sheet-open')) { consentDue = true; return; }
    consentDue = false;
    $('#consent').classList.remove('hidden');
  }
  const hideConsent = v => { consentDue = false; T.setConsent(v); $('#consent').classList.add('hidden'); toast(v === 'all' ? 'Спасибо! Аналитика включена' : 'Хорошо, без Метрики'); };
  $('#consentYes').onclick = () => hideConsent('all');
  $('#consentNo').onclick = () => hideConsent('basic');
  /* Счётчик Метрики не задан (config.js → analytics.metrikaId) — спрашивать не о чем: ни плашки, ни «Настроек аналитики» в подвале
     (privacy.html в этом случае пишет «Сейчас счётчик не подключён»). Появится номер — плашка покажется всем, кто ещё не отвечал */
  if (String((CFG.analytics || {}).metrikaId || '').trim()) {
    $('#consentOpen').onclick = () => showConsent(true);
    // у тестера — своя плашка (track.js), две сразу не показываем
    if (!T.consent()) setTimeout(() => { if (!T.consent() && !document.getElementById('kudaTester')) showConsent(); }, 1200);
  } else $('#consentOpen').remove();
  (() => {
    const sup = CFG.support || {}, fb = $('#feedback');
    if (!fb) return;
    if (sup.email) fb.href = 'mailto:' + sup.email;
    else if (sup.telegram) { fb.href = 'https://t.me/' + encodeURIComponent(sup.telegram); fb.target = '_blank'; fb.rel = 'noopener'; }
    else fb.remove();
  })();

  /* ---------- карточка из адреса: ?plan=…, ?place=… (модули добавляют свои параметры через KudaHub.addOpener) ---------- */
  /* start.html?place=<id>#reviews («Оцени место» из игры) — карточка места сразу на «Отзывах гостей» */
  const OPENERS = [['plan', openPlan], ['place', (v, so) => openPlace(v, so && so.rv ? Object.assign({ reviews: 'land' }, so) : so)], ['quiz', (v, so) => openQuiz(so)]];
  if (A) OPENERS.push(['event', (v, so) => openEvent(v, Object.assign({ deep: true }, so))]);
  if (CO) OPENERS.push(['col', openCol], ['list', openList]);
  const addOpener = (param, fn) => { if (typeof fn === 'function' && !OPENERS.some(o => o[0] === param)) { OPENERS.push([param, fn]); OWN_PARAMS.push(param); } };
  function openFromQuery(q, so) {
    for (const [param, fn] of OPENERS) {
      const v = q.get(param);
      if (v) return !!fn(v, so);
    }
    return false;
  }

  /* Пришли по приглашению (?from=invite): полоска «своё — за 30 секунд», пока человек не создал своё или не закрыл её.
     Метка ref (8 знаков хэша исходного приглашения) живёт в sessionStorage — конструктор возьмёт её с любой кнопки */
  function guestStrip() {
    const q = new URLSearchParams(location.search);
    const ref = q.get('ref');
    if (/^[a-z0-9]{8}$/.test(ref || '')) safe(() => sessionStorage.setItem('kuda-ref', ref));
    if (q.get('from') !== 'invite') return;
    const hist = safe(() => JSON.parse(localStorage.getItem('date-constructor-history') || '[]'), []);
    if ((Array.isArray(hist) && hist.length) || safe(() => localStorage.getItem('kuda-guest-off'), null)) return;
    const top = $('.top');
    if (!top || $('#guestStrip')) return;
    top.insertAdjacentHTML('afterend', `<div class="guest-strip" id="guestStrip" role="note"><p>Тебя позвали через «${esc((CFG.site && CFG.site.name) || 'Куда идём?')}». Своё приглашение — за 30 секунд</p>
      <a class="btn primary sm" href="${createUrl(mode)}">Сделать</a><button type="button" class="icon-btn" aria-label="Скрыть">${I('x')}</button></div>`);
    $('#guestStrip button').onclick = () => { safe(() => localStorage.setItem('kuda-guest-off', '1')); $('#guestStrip').remove(); };
    T.ev('guest_cta', { mode });
  }

  /* «Установить приложение» (assets/pwa.js подключается после этого файла): кнопка в подвале видна, только когда установка возможна */
  function mountPwa() {
    const P = window.KudaPWA;
    const slot = $('#pwaSlot');
    if (!P || typeof P.installButton !== 'function' || !slot || slot.firstChild) return;
    const name = (CFG.site && CFG.site.name) || 'Куда идём?';
    P.installButton('#pwaSlot', { label: 'Установить приложение', className: 'mini',
      onResult: r => { if (r === 'accepted') toast(`Готово — «${name}» теперь среди приложений`); } });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mountPwa); else setTimeout(mountPwa, 0);

  /* Для модулей страницы и проверок: та же шторка, режим, уведомление */
  window.KudaHub = { openSheet, closeSheet, mode: () => mode, city: () => city, setCity, toast, openPlace, openPlan, openEvent, openQuiz, openCol, addOpener, setMode, panel: () => Object.assign({}, panel), setPanel, inviteUrl: nowInviteUrl };

  /* Параметры ссылки: m — режим, city — город (spb; у Москвы нет), f — фильтр планов (f=cheap из старых ссылок — то же, что b=1),
     b — бюджет на человека (1 | 2), cat/okr — раздел каталога (okr — округ или район этого города), tab — вкладка
     (plans | events | places | map | promo), plan/place/event — сразу открыть карточку (и в её городе; place=…#reviews — сразу на отзывах),
     quiz=1 — «Подобрать за 10 секунд» */
  const QS = new URLSearchParams(location.search);
  cityData();
  near = safe(() => G.saved(city), null);
  if (FILTERS.some(f => f[0] === QS.get('f'))) flt = QS.get('f');
  if (['1', '2'].includes(QS.get('b'))) bud = +QS.get('b');
  else if (QS.get('f') === 'cheap') bud = 1;   // старый фильтр «Недорого»
  WX = wxCached(city);                         // погода из кэша — сразу, без сдвига страницы
  if (PCATS.some(c => c[0] === QS.get('cat'))) pcat = QS.get('cat');
  // раздел, где в этом городе пусто (?cat=michelin у Петербурга), — не держим; округ — только из списка этого города
  if (!['all', 'saved'].includes(pcat) && !PLACES.some(p => inPcat(pcat, p))) pcat = 'all';
  if (OKRS.some(o => o[0] === QS.get('okr'))) pokr = QS.get('okr');
  askQ = String(QS.get('q') || safe(() => sessionStorage.getItem('kuda-ask')) || '').slice(0, ASK_MAX);
  if ($('#askQ')) $('#askQ').value = askQ;
  renderCityUi();
  renderCounts();
  applyLiveCopy();
  apply();
  renderPlaces();
  renderPromo();
  renderLogin();
  ORDER.forEach(m => { demoUrl(m); });   // ссылки «Посмотреть пример» готовим заранее (для текущего города)
  // перезагрузка с открытой карточкой: эта запись истории — уже её, новую не добавляем (иначе «Назад» придётся жать дважды)
  const restoring = !!(history.state && history.state.kudaSheet);
  const toRv = location.hash === '#reviews';   // читаем до syncUrl: он уберёт якорь из адреса
  // раздел по ссылке: ?tab=events|map|places|plans|promo или якорь раздела (#placesBlock — из подборок moskva/)
  const SEC_TAB = { plansBlock: 'plans', eventsBlock: 'events', placesBlock: 'places', promoBlock: 'promo' };
  const hashSec = location.hash.slice(1);
  const landTab = QS.get('tab') || (Object.prototype.hasOwnProperty.call(SEC_TAB, hashSec) ? SEC_TAB[hashSec] : '');
  if (!restoring) syncUrl();             // в адресе остаются режим и фильтры, без plan/place/tab
  if (landTab) goTab(landTab, true);
  if (!openFromQuery(QS, { adopt: restoring, rv: toRv }) && restoring) syncUrl(true);
  if (QS.get('profile') && !restoring) openProfile();   // кнопка бота «Профиль в приложении»
  guestStrip();
  afterPaint(() => {
    bootAfisha();
    if (!WX) loadWx();
    cityAsk();
  });
})();
