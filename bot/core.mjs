/* Бот «Куда идём?» для Telegram — то же, что главная сайта, только в чате.
   ─ Ответ — одна карточка, как в приложении: фото плана над текстом, «почему», факты, описание свёрнутой цитатой;
     ‹ › листают планы, «Другие варианты» меняют их — всё в том же сообщении. «Подробнее» в личке открывает сайт как Mini App.
   ─ Любая фраза в личке («свидание недорого под крышей», «нас пятеро в субботу, баня») → три плана с «почему» и события из афиши.
     Подбор — тот же, что на сайте: KudaIntent + KudaPick из assets/ (bot/catalog.mjs грузит их вместе с каталогом).
     Кнопки: «Голосование в чат», «Ещё варианты», «Позвать игрой» (конструктор сайта с этими планами), «Открыть на сайте».
   ─ /podobrat — квиз кнопками, /udivi — «Удиви меня» с фото, /afisha — что идёт сегодня, завтра и на выходных, /gorod — Москва или Петербург.
   ─ Голосование кнопками работает в любом чате, бота туда добавлять не нужно: «@бот что хотим» в поле ввода или кнопка
     «Голосование в чат» → карточка с вариантами; каждый жмёт свои (ещё раз — снять голос), карточка показывает, кто за что и кто лидирует.
   ─ Бот в группе: /opros [что хотим] — нативный опрос Telegram (открытый, можно несколько ответов), /kogda — опрос по дням недели;
     в группе бот отвечает только на команды, на «@бот …» и на ответы на свои сообщения.
   ─ Хранилище (bot/store.mjs): u:<id> — город и режим человека, q:<id> — запрос и показанные планы, v:<id> — голосование.
   Имена каналов и источников бот не пишет: тексты планов и событий — те же, что на сайте.
   createBot({ api, store, catalog, site, name, log, stat }) → { handle(update), COMMANDS } */

const TTL = { user: 365 * 86400, query: 2 * 86400, fresh: 3 * 3600, vote: 30 * 86400, wish: 45 * 86400 };
const dayNo = () => Math.floor((Date.now() + 3 * 3600e3) / 864e5);   // день по Москве — что показывали «вчера и раньше»
const MAX_POLL = 10;
import { createHash } from 'node:crypto';

const esc = s => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
// обрезка по длине не оставляет половину эмодзи: такой текст Telegram не принимает, а encodeURIComponent на нём падает
const clip = (s, n) => String(s || '').slice(0, n).replace(/[\uD800-\uDBFF]$/, '');
const cut = (s, n) => { s = String(s || '').trim(); return s.length <= n ? clip(s, n) : clip(s, n - 1).replace(/\s+\S*$/, '') + '…'; };
const ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
const rid = (n = 8) => Array.from(crypto.getRandomValues(new Uint8Array(n)), x => ALPHA[x % ALPHA.length]).join('');
/* Короткий номер плана для кнопок и ссылок t.me/<бот>?start=… (там до 64 знаков): FNV-1a от id → 6 знаков base36 */
const ref = id => { let h = 0x811c9dc5; for (const ch of String(id)) { h ^= ch.codePointAt(0); h = Math.imul(h, 0x01000193) >>> 0; } return h.toString(36).padStart(6, '0').slice(-6); };
const b64u = s => Buffer.from(s, 'utf8').toString('base64url');
const GREET = /^(привет|приветик|приветствую|хай|хей|здравствуй|здравствуйте|hello|hi|hey|ку|йо|салют|добр(ый|ое|ого) (день|вечер|утро|дня|вечера|утра)|ты кто|кто ты|что ты умеешь|что умеешь|помощь|help|start|старт|начать)[\s!.?)]*$/i;
const THANKS = /^(спасибо|спс|сяб|благодарю|thanks|thx|пасиб[оа]?|круто|класс|супер|ок|окей|понял|ясно)[\s!.)]*$/i;
const unb64u = s => { try { return Buffer.from(s, 'base64url').toString('utf8'); } catch (e) { return ''; } };
/* Фото плана для превью над текстом: тот же снимок Wikimedia Commons, что на сайте, но jpg 960 px с upload.wikimedia.org
   (webp с сайта Telegram показывает плохо). Путь превью Commons — md5 от имени файла: /thumb/a/ab/Имя/960px-Имя */
const commonsThumb = (file, w = 960) => {
  const name = String(file || '').replace(/ /g, '_');
  if (!/\.(jpe?g|png)$/i.test(name)) return '';
  const h = createHash('md5').update(name).digest('hex'), e = encodeURIComponent(name);
  return `https://upload.wikimedia.org/wikipedia/commons/thumb/${h[0]}/${h.slice(0, 2)}/${e}/${w}px-${e}`;
};
// «м. Арбатская»; МЦД и электрички — как есть («Переделкино (МЦД-4)»), «Мытищи (ж/д)» → «ж/д Мытищи» (как DateKit.metroText)
const metroText = m => (/\(ж\/д\)$/.test(m) ? 'ж/д ' + m.replace(/\s*\(ж\/д\)$/, '') : /\(МЦД[^)]*\)$/.test(m) ? m : 'м. ' + m);
// в рублях, как на сайте (фокус-группа: «недорого» у всех своё): свидание — на двоих, компания — на человека
const PRICE_W = { date: ['', '💸 до 3 000 ₽ на двоих', '💳 3–6 тыс. ₽ на двоих', '💎 от 6 000 ₽ на двоих'], one: ['', '💸 до 1 500 ₽ на человека', '💳 1 500–3 000 ₽ на человека', '💎 от 3 000 ₽ на человека'] };
const WHEN_W = { утро: '🌅 утром', день: '☀️ днём', вечер: '🌆 вечером', ночь: '🌙 ночью' };
const WD = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];
const MON = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
const MODE_WORD = { date: 'свидание', guys: 'с друзьями', girls: 'с подругами' };

export const COMMANDS = [
  { command: 'podobrat', description: 'Подобрать план за 10 секунд' },
  { command: 'top', description: 'Топ дня и недели' },
  { command: 'udivi', description: 'Удиви меня' },
  { command: 'afisha', description: 'Афиша: сегодня, завтра, выходные' },
  { command: 'opros', description: 'Опрос «куда идём» (в группе)' },
  { command: 'kogda', description: 'Опрос «когда всем удобно»' },
  { command: 'profil', description: 'Мой профиль: город, с кем, бюджет, вкусы' },
  { command: 'gorod', description: 'Москва или Петербург' },
  { command: 'help', description: 'Как пользоваться' },
];

/* Оформление бота при запуске: кнопка меню слева от поля ввода открывает сайт как Mini App (start.html?tg=1);
   описание («Что умеет бот») и короткое описание ставим, только если владелец не задал свои в @BotFather */
const DESCRIPTION = 'Подскажу, куда пойти в Москве и Петербурге: на свидание, с друзьями или с подругами. ' +
  'Напиши обычными словами, что хочется, — «свидание недорого, если дождь» — и получишь готовые планы с маршрутом. ' +
  'В любом чате набери моё имя и что хотите — соберу голосование «куда идём».';
const SHORT = 'Готовые планы на вечер в Москве и Петербурге и голосование «куда идём» в любом чате';
export async function setupBot(api, site, log = () => {}, name = '') {
  const url = String(site || 'https://kirillpavlov-21.github.io/love/').replace(/\/?$/, '/') + 'start.html?tg=1' + (name ? '&bot=' + encodeURIComponent(name) : '');
  await api('setChatMenuButton', { menu_button: { type: 'web_app', text: 'Куда идём?', web_app: { url } } }).catch(e => log('кнопка меню не поставилась:', e.message));
  const d = await api('getMyDescription').catch(() => null);
  if (d && !d.description) await api('setMyDescription', { description: DESCRIPTION }).catch(e => log('описание не поставилось:', e.message));
  const s = await api('getMyShortDescription').catch(() => null);
  if (s && !s.short_description) await api('setMyShortDescription', { short_description: SHORT }).catch(e => log('короткое описание не поставилось:', e.message));
}

/* audit(запись) — только для тестеров (/start tester_<код>): что они пишут и нажимают — для разбора, где бот путает (poll.mjs пишет в ~/.kuda/logs/testers.jsonl) */
/* stat(номер, действие, параметры) — счётчик Метрики (bot/metrika.mjs): только название действия и случайный номер, без текста и id из Telegram */
export function createBot({ api, store, catalog, site, name = '', log = () => {}, audit = null, stat = null }) {
  const SITE = (site || 'https://kirillpavlov-21.github.io/love/').replace(/\/?$/, '/');
  let botName = name;
  const REFS = new WeakMap();
  const planByRef = (C, r) => {
    if (!REFS.has(C)) REFS.set(C, new Map(C.D.scenarios.filter(s => s && s.id).map(s => [ref(s.id), s])));
    return REFS.get(C).get(r) || null;
  };

  /* ---------- люди и ссылки ---------- */
  const userOf = async id => Object.assign({ city: 'msk', mode: '' }, await store.get('u:' + id));
  const saveUser = (id, u) => store.set('u:' + id, Object.assign({ city: u.city, mode: u.mode }, u.tester ? { tester: u.tester } : null, u.taste ? { taste: u.taste } : null,
    u.shown && u.shown.length ? { shown: u.shown.slice(-40) } : null), TTL.user);
  /* Поменять запись человека: читаем и пишем в одной очереди. Записывать прочитанное до ожидания нельзя — пропадут ответы профиля, нажатые тем временем */
  const patchUser = (id, fn) => locked('u:' + id, async () => { const x = await userOf(id); fn(x); await saveUser(id, x); return x; });
  const cq = c => (c === 'spb' ? '&city=spb' : '');
  const SRC = '&src=bot';   // сайт отметит визит «из бота» (assets/track.js) и уберёт метку из адреса
  const U = {
    plan: (p, c) => SITE + 'start.html?plan=' + encodeURIComponent(p.id) + cq(c) + SRC,
    place: (p, c) => SITE + 'start.html?place=' + encodeURIComponent(p.id) + cq(c) + SRC,
    // сразу в Яндекс Карты, без остановки на странице сайта
    route: (C, p) => C.K.routeUrl(p) || SITE + 'go.html#r=' + encodeURIComponent(p.id),
    event: (e, c) => SITE + 'start.html?event=' + encodeURIComponent(e.id) + cq(c) + SRC,
    ask: (t, c, m) => SITE + 'start.html?m=' + (m || 'date') + cq(c) + (t ? '&q=' + encodeURIComponent(cut(t, 120)) : '') + SRC,
    // сайт как Mini App в Telegram (assets/tgapp.js): кнопки web_app в личке и меню чата
    // &bot=<ник> — чтобы «Голосование в чат» из приложения вставляло этого бота, а не того, чьё старое сообщение открыли
    inApp: url => url.replace('.html?', '.html?tg=1' + (botName ? '&bot=' + encodeURIComponent(botName) : '') + '&').replace(SRC, ''),
    app: (c, extra) => SITE + 'start.html?tg=1' + (botName ? '&bot=' + encodeURIComponent(botName) : '') + cq(c) + (extra ? '&' + extra : ''),
    home: (c, tab) => SITE + 'start.html?' + (c === 'spb' ? 'city=spb&' : '') + (tab ? 'tab=' + tab + '&' : '') + SRC.slice(1),
    invite: (C, ids, m, c, title) => {
      const v = C.encodeList(ids);
      return SITE + 'create.html?mode=' + (m || 'date') + cq(c) + (v ? '&list=' + v + '&t=' + encodeURIComponent(cut(title, 40)) : '') + SRC;
    },
    list: (C, ids, c, title) => {
      const v = C.encodeList(ids);
      return v ? SITE + 'start.html?list=' + v + cq(c) + '&t=' + encodeURIComponent(cut(title, 40)) + SRC : U.home(c);
    },
  };

  /* В личке кнопки открывают приложение внутри Telegram, а не сайт в браузере (тест 30.12: «слишком много кнопок ведущих на сайт»).
     В группах и в карточках из inline-режима Telegram такие кнопки не разрешает — там обычная ссылка */
  const btn = (text, url, priv) => (priv ? { text, web_app: { url: U.inApp(url) } } : { text, url });
  const link = (url, html, priv) => (priv ? html : `<a href="${esc(url)}">${html}</a>`);   // из текста приложение не открыть: в личке названия без ссылок, рядом — кнопки
  const rowsOf = (list, n) => list.reduce((out, x, i) => { if (i % n) out[out.length - 1].push(x); else out.push([x]); return out; }, []);

  /* ---------- счётчик ---------- */
  // случайный номер человека для Метрики — 15 цифр, из id Telegram не вычисляется; 'off' — человек отключил (/nostat)
  const newCid = () => { const [a, b] = crypto.getRandomValues(new Uint32Array(2)); return String(1e14 + (a * 2 ** 16 + (b & 0xffff))); };
  const BTN = { z: 'quiz', s: 'surprise', t: 'top', f: 'photos', w: 'wish', a: 'afisha', c: 'city', m: 'more', p: 'poll', g: 'flip', u: 'profile' };
  const CMDS = { podobrat: 'quiz', quiz: 'quiz', top: 'top', udivi: 'surprise', random: 'surprise', afisha: 'afisha', opros: 'poll', poll: 'poll', kogda: 'days', when: 'days', gorod: 'city', city: 'city', profil: 'profile', profile: 'profile', help: 'help' };
  /* Что сделал человек → [цель, параметры]. Набор текста в inline-режиме не считаем: запрос приходит на каждую букву */
  function actionOf(update) {
    const c = update.callback_query, m = update.message;
    if (c) {
      const [k, a] = String(c.data || '').split('|');
      return k === 'v' ? ['bot_vote'] : BTN[k] && !(k === 'z' && a) ? ['bot_button', { button: BTN[k] }] : null;   // шаги квиза — один подбор, а не три нажатия
    }
    const text = String((m && m.text) || '').trim();
    if (!text) return null;
    const cmd = CMD.exec(text);
    if (!cmd) return GREET.test(text) || THANKS.test(text) ? null : ['bot_ask'];
    const name = cmd[1].toLowerCase(), arg = (cmd[3] || '').trim();
    if (name === 'start') return ['bot_start', { from: (/^(plan|poll|tester|q|inline)(?=_|$)/.exec(arg) || ['', 'menu'])[1] }];
    return CMDS[name] ? ['bot_button', { button: CMDS[name] }] : null;
  }
  async function count(update, from) {
    const act = actionOf(update);
    if (!act) return;
    // по очереди: накопившиеся сообщения одного человека приходят пачкой — иначе у каждого был бы свой номер
    return locked('m:' + from.id, async () => {
      const key = 'm:' + from.id, cid = (await store.get(key)) || newCid();
      if (cid === 'off') return;
      // номер живёт год после последнего действия; продлеваем раз в день
      if (CID_DAY.get(key) !== dayNo()) { if (CID_DAY.size > 5000) CID_DAY.clear(); CID_DAY.set(key, dayNo()); await store.set(key, cid, TTL.user); }
      stat(cid, act[0], act[1]);
    });
  }
  const CID_DAY = new Map();

  /* ---------- отправка ---------- */
  const NOPREV = { is_disabled: true };
  const send = (chatId, text, kb, extra) => api('sendMessage', Object.assign({ chat_id: chatId, text, parse_mode: 'HTML', link_preview_options: NOPREV }, kb ? { reply_markup: kb } : null, extra));
  const answerCb = (c, text) => api('answerCallbackQuery', Object.assign({ callback_query_id: c.id }, text ? { text } : null)).catch(() => {});
  const editCb = (c, text, kb, preview) => api('editMessageText', Object.assign(
    c.inline_message_id ? { inline_message_id: c.inline_message_id } : { chat_id: c.message.chat.id, message_id: c.message.message_id },
    { text, parse_mode: 'HTML', link_preview_options: preview || NOPREV }, kb ? { reply_markup: kb } : null)).catch(e => { if (!/not modified/i.test(e.description || '')) throw e; });
  /* Голоса одного голосования меняем по очереди: два нажатия одновременно не должны потерять голос */
  const LOCKS = new Map();
  function locked(key, fn) {
    const prev = LOCKS.get(key) || Promise.resolve();
    const next = prev.then(fn, fn);
    const tail = next.catch(() => {});
    LOCKS.set(key, tail);
    tail.then(() => { if (LOCKS.get(key) === tail) LOCKS.delete(key); });   // последний в очереди — убираем запись
    return next;
  }
  /* Не больше 40 обращений в минуту и 1000 в сутки от одного человека: лишние молча пропускаем (бота нельзя «залить»).
     Суточный предел — потому что почти каждое обращение — запись в хранилище на 2–30 дней */
  const RATE = new Map(), DAY_MAX = 1000;
  function tooMany(uid) {
    if (!uid) return false;
    const t = Date.now(), d = dayNo(), r = RATE.get(uid) || [0, t, 0, d];
    if (t - r[1] > 60e3) { r[0] = 0; r[1] = t; }
    if (r[3] !== d) { r[2] = 0; r[3] = d; }
    r[0]++; r[2]++;
    if (RATE.size > 50000) RATE.clear();
    RATE.set(uid, r);
    return r[0] > 40 || r[2] > DAY_MAX;
  }

  /* ---------- подбор ---------- */
  async function pick(text, u, o = {}) {
    const C = await catalog();
    const q = C.I.parse(String(text || '').slice(0, 120), { city: u.city });
    const city = q.city || u.city || 'msk';
    // одному — без «свидания» по умолчанию; сохранённый «с кем» человека тоже держим (иначе «баня» у парня — женская баня)
    const mode = q.mode || u.mode || (q.solo ? 'guys' : o.mode) || 'date';
    const skip = new Set(o.skip || []), n = o.limit || 3;
    // показанное в прошлые дни — ниже: повторы делают каталог из 650 планов похожим на каталог из двадцати (фокус-группа)
    const seen = (u.shown || []).filter(x => x[1] < dayNo()).map(x => x[0]);
    // берём с запасом и только потом оставляем n: иначе подходящие планы терялись за лимитом до фильтра
    const own = q.solo || q.kids || q.family;
    // назвали что-то конкретное — ищем во всех режимах: свои, где есть всё, что просили, KudaPick ставит первыми, а «театр» — это театр, а не
    // музей для друзей. Нет точного — ближайшее с честной пометкой, а не пустой ответ (KudaPick.sift)
    const named = ['words', 'tags', 'cats', 'kinds', 'ev', 'hints'].some(k => (q[k] || []).length), all = !q.mode && (!u.mode || own || named);
    const mine = o.own == null ? !!u.mode : o.own;   // «с кем» человек выбрал сам, а не подставили мы
    // опрос для компании — не под вкус того, кто его собрал; «Неважно» в квизе — бюджет из профиля не нужен
    const taste = o.group || !u.taste ? null : o.anyBud ? Object.assign({}, u.taste, { bud: 0 }) : u.taste;
    const get = anyMode => C.P.sift(q, C.P.plans(q, { city, mode, anyMode, limit: 30, skip, seen, own: mine, taste }));
    let S = get(all);
    // своего режима не хватило — смотрим все, раз «с кем» не сказали
    if ((S.soft || S.list.length < n) && !all && !q.mode) { const any = get(true); if (any.list.length && !any.soft) S = any; }
    const soft = S.soft, plans = S.list.slice(0, n);
    const events = o.noEvents || q.unk ? [] : C.P.events(q, { city, mode: q.mode || null, limit: 2, taste });
    const places = q.words.length || q.kinds.length ? C.P.places(q, { city, limit: 3 }) : [];
    // с родными, с детьми и одному приглашение — не «свидание»
    return { C, q, city, base: mode, own: mine, mode: q.mode || (own ? 'guys' : plans[0] && plans[0].plan.mode) || mode, plans, events, places, soft, note: S.note, one: plans.map(r => !!r.one) };
  }
  const whyText = why => (why && why.length ? esc(why.map(w => w.e + ' ' + w.t).join(' · ')) : '');
  /* Карточка плана — одно сообщение, как в приложении: снимок над текстом (превью ссылки на фото Commons), название и остановки,
     «почему» и короткие факты, описание — свёрнутой цитатой, внизу автор и лицензия снимка (без них фото не показываем) */
  function planCard(C, p, why, city, o = {}) {
    const st = C.K.planStops(p), ph = C.K.planPhoto(p);
    const img = ph && ph.src !== 'Flickr' ? commonsThumb(ph.file) : '';
    const price = Math.max(0, ...st.map(x => +x.price || 0));
    const facts = [st[0] && st[0].metro ? '🚇 ' + esc(metroText(st[0].metro)) : '', PRICE_W[p.mode === 'date' && !o.one ? 'date' : 'one'][price] || '', WHEN_W[p.when] || ''].filter(Boolean).join(' · ');
    const w = whyText(why), out = [];
    if (o.top) out.push(o.top, '');
    out.push(`${esc(p.emoji || '📍')} <b>${esc(p.title)}</b>`, `<i>${esc(st.map(x => x.name).join(' → '))}</i>`);
    if (w || facts) out.push('', ...[w, facts].filter(Boolean));
    if (p.why) out.push('', `<blockquote expandable>${esc(p.why)}</blockquote>`);
    if (o.foot) out.push('', o.foot);
    if (img) out.push('', `<i>📷 ${esc(C.K.cleanAuthor(ph.a) || 'автор на Wikimedia Commons')}${ph.l ? ', ' + esc(ph.l) : ''} · Wikimedia Commons</i>`);
    return { text: out.join('\n'), preview: img ? { url: img, prefer_large_media: true, show_above_text: true } : NOPREV };
  }
  /* Все снимки плана с Commons (главные и галереи остановок, assets/gallery.js) — для альбома «📷 Фото»: выбирают глазами */
  const planPhotos = (C, p) => {
    const seen = new Set(), out = [];
    for (const x of C.K.planStops(p)) for (const ph of (x.ph ? [x.ph, ...(x.gal || [])] : [])) {
      if (!ph || !ph.file || ph.src === 'Flickr' || seen.has(ph.file)) continue;
      seen.add(ph.file); out.push({ ph, name: x.name });
    }
    return out;
  };
  /* Кнопки карточки: листать ‹ ›, «Подробнее» (в личке — сразу Mini App), маршрут, голосование и игра-приглашение, другие варианты */
  function cardKb(C, Q, qid, i, p, priv) {
    const n = Q.ids.length, rows = [];
    if (n > 1) rows.push([{ text: '‹', callback_data: `g|${qid}|${(i + n - 1) % n}` }, { text: `${i + 1} из ${n}`, callback_data: `g|${qid}|${(i + 1) % n}` }, { text: '›', callback_data: `g|${qid}|${(i + 1) % n}` }]);
    rows.push([btn('✨ Подробнее', U.plan(p, Q.city), priv), { text: '🗺 Маршрут', url: U.route(C, p) }]);
    const nph = planPhotos(C, p).length;
    if (nph >= 3) rows.push([{ text: `📷 Фото (${Math.min(nph, 10)})`, callback_data: 'f|' + p.id }]);
    const vote = n < 2 ? { text: '🗳️ Обсудить в чате', switch_inline_query: cut(p.title, 40) }
      : priv ? { text: '🗳️ Голосование в чат', switch_inline_query: 'опрос ' + qid } : { text: '🗳️ Опрос в чате', callback_data: 'p|' + qid };
    rows.push([vote, btn(Q.mode === 'date' ? '💌 Позвать игрой' : '🎮 Позвать игрой', U.invite(C, Q.ids, Q.mode, Q.city, Q.text || Q.title || 'Куда идём?'), priv)]);
    if (priv) rows.push(...moreRows(Q.more));
    if (!Q.fixed) rows.push([{ text: '🔄 Другие варианты', callback_data: 'm|' + qid }]);
    if (Q.soft && priv) rows.push([{ text: '🔔 Напиши, когда появится', callback_data: 'w|' + qid }]);
    return { inline_keyboard: rows };
  }
  function queryCard(C, Q, qid, i, priv) {
    const p = C.K.planById(Q.ids[i]);
    if (!p) return { text: 'Этот план убрали из каталога — посмотри другие варианты.', preview: NOPREV, kb: { inline_keyboard: [[{ text: '🔄 Другие варианты', callback_data: 'm|' + qid }]] } };
    const ny = nyNote(C, Q.day, p), card = planCard(C, p, (Q.why || [])[i], Q.city, { top: Q.top, foot: [ny, Q.foot].filter(Boolean).join('\n\n'), one: (Q.one || [])[i] });
    if (ny) card.text = card.text.replace(/🕐 открыто до /g, '🕐 обычно до ');   // подобрали 30-го, листают 31-го
    return Object.assign(card, { kb: cardKb(C, Q, qid, i, p, priv) });
  }
  const cardArgs = card => [card.text, card.kb, card.preview];
  const sendCard = (chatId, card) => send(chatId, card.text, card.kb, { link_preview_options: card.preview });
  const eventLine = (r, city, priv) => `${esc(r.ev.emoji || '🎫')} ${link(U.event(r.ev, city), `<b>${esc(r.ev.title)}</b>`, priv)}` +
    (r.why.length || r.ev.venue ? `\n<i>${[whyText(r.why), r.ev.venue ? esc(cut(r.ev.venue, 48)) : ''].filter(Boolean).join(' · ')}</i>` : '');
  const placeLine = (r, city, priv) => `📍 ${link(U.place(r.place, city), `<b>${esc(r.place.name)}</b>`, priv)}${r.place.kind ? ' — ' + esc(r.place.kind) : ''}${r.why.length ? '\n<i>' + whyText(r.why) + '</i>' : ''}`;
  const titleOf = q => {
    const day = q.chips.find(c => c.k === 'day');
    return 'Куда идём' + (day ? ' ' + day.t : '') + '?';
  };
  // шапка карточки: как поняли запрос («🔎 свидание · вечером»), над ней — заголовок квиза или «Ещё варианты»
  const topOf = (R, head) => [head ? `<b>${esc(head)}</b>` : '', R.q.chips.length ? '🔎 <i>' + esc(R.q.chips.map(c => c.e + ' ' + c.t).join(' · ')) + '</i>' : '',
    R.soft ? `🤔 <i>${esc(R.note)} — подобрал ближайшее</i>` : R.q.unk ? `🤔 <i>Не понял «${esc(cut(R.q.text, 40))}» — вот что подходит на сегодня. Попробуй «бар», «каток» или «театр»</i>` : ''].filter(Boolean).join('\n');
  /* Под Новый год — честная строка: праздничных часов мест мы не знаем. day — день встречи ('' — сегодня), p — план: набережной
     предупреждение не нужно. В карточку вписываем при показе, а не при подборе: кнопки живут двое суток, и «сегодня» меняется */
  const nyNote = (C, day, p) => { const d = C.P.nyDay(day || C.K.todayMsk()); return d && (!p || C.P.byHours(p)) ? `🎄 <b>${d} часы работы могут отличаться</b> — позвони или проверь на сайте места` : ''; };
  const dayOf = (C, q) => (q.day || q.kids ? C.P.day(q) : '');
  // места и события из текста — кнопками, по одной в ряд: [подпись, адрес на сайте]
  const moreOf = (R, places) => [...(places ? R.places.map(r => ['📍 ' + cut(r.place.name, 32), U.place(r.place, R.city)]) : []), ...R.events.map(r => [(r.ev.emoji || '🎫') + ' ' + cut(r.ev.title, 32), U.event(r.ev, R.city)])];
  const moreRows = list => (list || []).map(([t, url]) => [btn(t, url, true)]);
  const evFoot = (R, priv) => [R.places.length && R.soft ? '📍 <b>Нашлись места</b>\n' + R.places.map(r => placeLine(r, R.city, priv)).join('\n') : '',
    R.events.length ? '📅 <b>В афише</b>\n' + R.events.map(r => eventLine(r, R.city, priv)).join('\n') : ''].filter(Boolean).join('\n\n');
  const queryOf = (R, text, head, priv) => ({ text, city: R.city, mode: R.mode, base: R.base, own: R.own, head: head || '', title: titleOf(R.q), ids: R.plans.map(r => r.plan.id), why: R.plans.map(r => r.why), top: topOf(R, head), day: dayOf(R.C, R.q), foot: evFoot(R, priv), more: priv ? moreOf(R, R.soft) : [],
    soft: !!R.soft, one: R.one, ev: R.events.map(r => r.ev.id) });
  function emptyText(R, priv) {
    const out = [topOf(R, 'Планов под это не нашлось')];
    if (R.places.length) out.push('', '<b>Зато есть места</b>', R.places.map(r => placeLine(r, R.city, priv)).join('\n'), ...(nyNote(R.C, dayOf(R.C, R.q)) ? ['', nyNote(R.C, dayOf(R.C, R.q))] : []));
    if (R.events.length) out.push('', evFoot(R, priv));
    out.push('', '<i>Попробуй проще: «свидание вечером», «бар с видом», «компы до утра».</i>');
    return out.join('\n');
  }
  const emptyKb = (R, text, qid, priv) => ({ inline_keyboard: [
    ...(priv ? moreRows(moreOf(R, true)) : []),
    ...(qid ? [[{ text: '🔔 Напиши, когда появится', callback_data: 'w|' + qid }]] : []),
    [{ text: '🎯 Подобрать за 10 секунд', callback_data: 'z' }, { text: '🎲 Удиви меня', callback_data: 's' }],
    [btn(priv ? '✨ Поискать в приложении' : '🌐 Поискать на сайте', U.ask(text, R.city, R.mode), priv)],
  ] });
  async function answerQuery(chat, from, u, text, o = {}) {
    text = clip(text, 120);
    const priv = chat.type === 'private', R = await pick(text, u, Object.assign({ mode: priv ? 'date' : 'guys', group: !priv }, o));
    // город и «с кем» из запроса запоминаем — в следующий раз подберём там же
    if ((R.q.city && R.q.city !== u.city) || (R.q.mode && R.q.mode !== u.mode)) {
      u.city = R.q.city || u.city; u.mode = R.q.mode || u.mode;
      await patchUser(from.id, x => { x.city = R.q.city || x.city; x.mode = R.q.mode || x.mode; });
    }
    const qid = rid(), Q = Object.assign(queryOf(R, text, o.head, priv), o.anyBud ? { anyBud: true } : null);
    // честное «нет» на конкретный запрос — с подпиской «напишу, когда появится» (только в личке: пишем человеку, а не в группу)
    const specific = R.q.words.length || R.q.tags.length || R.q.kinds.length || R.q.ev.length;
    if (!R.plans.length) {
      if (priv && specific) await store.set('q:' + qid, Q, TTL.query);
      return send(chat.id, emptyText(R, priv), emptyKb(R, text, priv && specific ? qid : '', priv));
    }
    await store.set('q:' + qid, Q, TTL.query);
    if (priv) await patchUser(from.id, x => { x.shown = (x.shown || []).filter(y => !Q.ids.includes(y[0])).concat(Q.ids.map(id => [id, dayNo()])).slice(-40); });
    return sendCard(chat.id, queryCard(R.C, Q, qid, 0, priv));
  }

  /* ---------- голосование кнопками: работает в любом чате ---------- */
  const DRAFTS = 15;
  async function newVote(title, opts, link, uid) {
    const pid = rid();
    const V = { title, opts, link: link || '', votes: {}, at: Date.now() };
    await store.set('v:' + pid, V, TTL.fresh);   // не отправили — само исчезнет; первый голос продлит до 30 дней
    if (uid) {
      // inline-запрос приходит на каждое изменение текста: держим у человека не больше DRAFTS черновиков без голосов
      const key = 'd:' + uid, list = (await store.get(key)) || [];
      list.push(pid);
      while (list.length > DRAFTS) {
        const old = list.shift(), ov = await store.get('v:' + old);
        if (ov && !Object.keys(ov.votes || {}).some(k => (ov.votes[k] || []).length)) await store.del('v:' + old);
      }
      await store.set(key, list, TTL.fresh);
    }
    return { pid, V };
  }
  function voteText(V) {
    const tally = V.opts.map((o, i) => V.votes[i] || []);
    const max = Math.max(0, ...tally.map(t => t.length));
    const people = new Set(tally.flat().map(v => v[0])).size;
    const lead = max ? V.opts.filter((o, i) => tally[i].length === max) : [];
    // у каждого варианта — полоска доли голосов ▰▰▱▱ и кто за него; лидер — с короной
    const lines = V.opts.map((o, i) => {
      const vs = tally[i], names = vs.slice(0, 5).map(v => esc(v[1])).join(', ') + (vs.length > 5 ? ` +${vs.length - 5}` : '');
      const k = people ? Math.round(vs.length / people * 8) : 0;
      const crown = lead.length === 1 && vs.length === max ? ' 👑' : '';
      const bar = people ? `\n${'▰'.repeat(k)}${'▱'.repeat(8 - k)} ${vs.length ? `<b>${vs.length}</b> · ${names}` : '0'}` : '';
      return `<b>${i + 1}.</b> ${o.url ? `<a href="${esc(o.url)}">${esc(o.t)}</a>` : esc(o.t)}${crown}${bar}`;
    });
    const foot = !people ? '<i>Пока никто не голосовал — будь первым</i>'
      : lead.length === 1 ? `👑 Лидирует: <b>${esc(lead[0].t)}</b> · проголосовали: ${people}`
        : `🤝 Поровну: ${lead.map(o => esc(o.t)).join(' и ')} · проголосовали: ${people}`;
    return `🗳️ <b>${esc(V.title)}</b>\n<i>Жми на всё, что подходит — можно несколько. Нажмёшь ещё раз — голос снимется.</i>\n\n${lines.join('\n\n')}\n\n${foot}`;
  }
  function voteKb(pid, V) {
    const rows = V.opts.map((o, i) => [{ text: `${i + 1}. ${cut(o.t, 34)}${(V.votes[i] || []).length ? '  ·  ' + V.votes[i].length : ''}`, callback_data: `v|${pid}|${i}` }]);
    if (V.link) rows.push([{ text: '🌐 Все варианты на сайте', url: V.link }]);
    return { inline_keyboard: rows };
  }
  async function onVote(c, pid, i) {
    if (!/^[A-Za-z0-9]{8}$/.test(pid || '') || !(i >= 0)) return answerCb(c);
    return locked('v:' + pid, async () => {
      const V = await store.get('v:' + pid);
      if (!V || !V.opts[i]) return answerCb(c, 'Это голосование устарело — собери новое');
      const me = [c.from.id, cut(c.from.first_name || c.from.username || 'Гость', 24)];
      const list = V.votes[i] || [];
      const had = list.findIndex(v => v[0] === me[0]);
      if (had >= 0) list.splice(had, 1); else list.push(me);
      V.votes[i] = list;
      await store.set('v:' + pid, V, TTL.vote);
      await editCb(c, voteText(V), voteKb(pid, V));
      return answerCb(c, had >= 0 ? 'Голос снят' : 'Голос учтён ✓');
    });
  }
  /* Варианты для голосования: планы (с ссылкой на сайт) или дни недели */
  const planOpts = (C, plans, city) => plans.slice(0, MAX_POLL).map(p => ({ t: cut(p.title, 60), url: U.plan(p, city), id: p.id }));
  function dayOpts(C, n) {
    const out = [], today = C.K.todayMsk();
    for (let k = 0; k < (n || 7); k++) {
      const d = C.K.numDay(C.K.dayNum(today) + k), [y, m, dd] = d.split('-').map(Number), wd = new Date(Date.UTC(y, m - 1, dd)).getUTCDay();
      out.push({ t: (k === 0 ? 'Сегодня' : k === 1 ? 'Завтра' : WD[wd].replace(/^./, s => s.toUpperCase())) + `, ${dd} ${MON[m - 1]}` });
    }
    return out;
  }
  async function voteArticle(title, opts, link, desc, uid) {
    const { pid, V } = await newVote(title, opts, link, uid);
    return {
      type: 'article', id: 'v' + pid, title: '🗳️ ' + title, description: desc || clip(opts.map(o => o.t).join(' · '), 200),
      input_message_content: { message_text: voteText(V), parse_mode: 'HTML', link_preview_options: NOPREV },
      reply_markup: voteKb(pid, V),
    };
  }
  /* Нативный опрос Telegram: только там, где бот есть (группа или личка). Голоса считает сам Telegram */
  async function nativePoll(chatId, question, opts, after) {
    if (opts.length < 2) return send(chatId, 'Для опроса нужно хотя бы два варианта — уточни запрос, например: <code>/opros баня или бар в пятницу</code>');
    await api('sendPoll', { chat_id: chatId, question: cut(question, 300), options: opts.slice(0, 12).map(o => ({ text: cut(o.t, 100) })), is_anonymous: false, allows_multiple_answers: true });
    if (after) await send(chatId, after);
  }

  /* ---------- сценарии ---------- */
  const cityBtn = city => ({ text: `📍 ${city === 'spb' ? 'Петербург' : 'Москва'} · сменить город`, callback_data: 'c|' + (city === 'spb' ? 'msk' : 'spb') });
  const cityText = city => `Сейчас подбираю ${city === 'spb' ? 'в Петербурге' : 'в Москве'}. Сменить?`;
  const cityTicks = city => [['msk', 'Москва'], ['spb', 'Петербург']].map(([id, t]) => ({ text: (city === id ? '✓ ' : '') + t, callback_data: 'c|' + id }));
  async function welcome(chat, u, note = '') {
    const C = await catalog().catch(() => null);
    // город плана — по id (spb-… — Петербург), как DateKit.cityOf: без 650 вопросов песочнице
    const n = C ? C.D.scenarios.filter(s => (String(s.id).startsWith('spb-') ? 'spb' : 'msk') === u.city).length : 0;
    const cityName = u.city === 'spb' ? 'Петербурге' : 'Москве';
    const at = botName ? '@' + botName : 'меня';
    const text = `👋 <b>Привет! Я — «Куда идём?»</b>\nПодскажу, куда пойти в ${cityName}: на свидание, с друзьями или с подругами${n ? ` — у меня ${Math.floor(n / 10) * 10}+ готовых планов` : ''}.\n\n` +
      '<b>Напиши, что хочется, обычными словами</b>\n<blockquote>свидание недорого, если дождь\nнас пятеро в субботу, баня\nбар с видом у Чистых прудов</blockquote>\n\n' +
      `🗳️ В любом чате набери <code>${esc(at)}</code> и что хотите — соберу голосование «куда идём». Добавлять меня в чат не нужно.` + note;
    const rows = [];
    if (chat.type === 'private') rows.push([{ text: '✨ Открыть приложение', web_app: { url: U.app(u.city, u.tester ? 'tester=' + encodeURIComponent(u.tester) : '') } }]);
    rows.push(
      [{ text: '🎯 Подобрать за 10 секунд', callback_data: 'z' }, { text: '🎲 Удиви меня', callback_data: 's' }],
      [{ text: '🔥 Топ недели', callback_data: 't' }, { text: '📅 Афиша сегодня', callback_data: 'a|today' }],
      [{ text: '🗳️ Голосование в чат', switch_inline_query: '' }],
      [cityBtn(u.city)],
    );
    if (chat.type === 'private') rows.push([{ text: '👤 Мой профиль', callback_data: 'u' }]);
    // картинка сверху — обложка сайта (assets/og-hub.png), превью большой картинкой над текстом
    return send(chat.id, text, { inline_keyboard: rows }, { link_preview_options: { url: SITE + 'assets/og-hub.png', prefer_large_media: true, show_above_text: true } });
  }
  /* «Мой профиль»: город, с кем, бюджет, что любишь и чего не надо — подбираем с учётом этого (KudaPick, ctx.taste). Профиль приложения
     лежит в браузере человека, бот его не видит, поэтому здесь свой, короткий; ответы — те же, что в знакомстве на сайте (assets/hub.js).
     Кнопки: u — профиль, u|<вопрос> — варианты, u|<вопрос>|<ответ>, u|x — очистить */
  const PROFILE = {
    city: { t: 'Город', q: 'Где подбираем?', o: [['msk', 'Москва'], ['spb', 'Петербург']] },
    who: { t: 'С кем', q: 'С кем ты чаще ходишь куда-то?', o: [['date', 'На свидания'], ['guys', 'С друзьями'], ['girls', 'С подругами']] },
    bud: { t: 'Бюджет', q: 'Сколько обычно тратишь на себя?', o: [['1', 'До 1 500 ₽'], ['2', 'До 3 000 ₽'], ['3', 'Можно дороже']] },
    vibes: { t: 'Что люблю', q: 'Что нравится? Можно несколько.', many: true, o: [['culture', 'Музеи и выставки'], ['theatre', 'Театр'], ['concert', 'Концерты'], ['standup', 'Стендап'],
      ['walk', 'Прогулки и парки'], ['view', 'Красивые виды'], ['food', 'Вкусно поесть'], ['bar', 'Бары и вино'], ['coffee', 'Кофе и десерты'], ['active', 'Что-то активное'],
      ['banya', 'Баня и спа'], ['kino', 'Кино'], ['karaoke', 'Караоке'], ['quest', 'Квесты'], ['pc', 'Компы и игры'], ['books', 'Книжные']] },
    avoid: { t: 'Чего не надо', q: 'Чего точно не надо? Можно несколько.', many: true, o: [['sober', 'Без алкоголя'], ['loud', 'Без шума и толпы'], ['outdoor', 'Недолго на улице'], ['late', 'Не допоздна']] },
  };
  const profVal = (u, k) => (k === 'city' ? [u.city] : k === 'who' ? [u.mode] : [].concat((u.taste || {})[k] || [])).map(String);
  function profileView(u, page) {
    const P = PROFILE[page];
    if (P) return { text: `👤 <b>${P.t}</b>\n\n${P.q}`, kb: { inline_keyboard: [...rowsOf(P.o.map(([v, t]) => ({ text: (profVal(u, page).includes(v) ? '✓ ' : '') + t, callback_data: `u|${page}|${v}` })), P.many ? 2 : 1), [{ text: P.many ? 'Готово' : '‹ Назад', callback_data: 'u|' }]] } };
    const line = k => { const has = profVal(u, k), t = PROFILE[k].o.filter(([v]) => has.includes(v)).map(([, x]) => x); return `${PROFILE[k].t}: ${t.length ? `<b>${esc(t.join(', '))}</b>` : 'не выбрано'}`; };
    return { text: ['👤 <b>Мой профиль</b>', '', ...Object.keys(PROFILE).map(line), '', '<i>Учитываю это, когда подбираю планы. Станцию метро и имена для приглашений можно указать в приложении — там свой профиль, он хранится на твоём устройстве.</i>'].join('\n'),
      kb: { inline_keyboard: [...rowsOf(Object.keys(PROFILE).map(k => ({ text: PROFILE[k].t, callback_data: 'u|' + k })), 2), [{ text: '✨ Профиль в приложении', web_app: { url: U.app(u.city, 'profile=1') } }],
        ...(u.mode || u.taste ? [[{ text: 'Очистить профиль', callback_data: 'u|x' }]] : [])] } };
  }
  async function profile(chat, uid, c, k, v) {
    if (chat.type !== 'private') return send(chat.id, 'Профиль — в личном чате со мной: напиши мне /profil.');
    // нажатия подряд («люблю» — несколько галочек) — по очереди вместе с ответом: ни одно не потеряется, и на экране останется последнее
    return locked('u:' + uid, async () => {
      const x = await userOf(uid), P = PROFILE[k], known = !!P && P.o.some(o => o[0] === v);
      if (k === 'x') { delete x.taste; x.mode = ''; } else if (known) {
        const t = Object.assign({ vibes: [], avoid: [], bud: 0 }, x.taste);
        if (k === 'city') x.city = v; else if (k === 'who') x.mode = x.mode === v ? '' : v; else {
          if (k === 'bud') t.bud = t.bud === +v ? 0 : +v; else t[k] = t[k].includes(v) ? t[k].filter(y => y !== v) : t[k].concat(v);
          if (t.bud || t.vibes.length || t.avoid.length) x.taste = t; else delete x.taste;
        }
      }
      if (k === 'x' || known) await saveUser(uid, x);
      const V = profileView(x, v && !(P || {}).many ? '' : k);
      return c ? editCb(c, V.text, V.kb) : send(chat.id, V.text, V.kb);
    });
  }
  async function start(msg, u, arg) {
    const chat = msg.chat, priv = chat.type === 'private';
    let m;
    if ((m = /^plan_([a-z0-9]{6})$/i.exec(arg))) {
      const C = await catalog(), p = planByRef(C, m[1].toLowerCase());
      if (p) {
        const qid = rid(), Q = { text: '', city: C.K.cityOf(p), mode: p.mode, title: 'Куда идём?', ids: [p.id], why: [], top: '', foot: '', fixed: true };
        await store.set('q:' + qid, Q, TTL.query);
        return sendCard(chat.id, queryCard(C, Q, qid, 0, priv));
      }
    }
    // тест с живыми людьми: t.me/<бот>?start=tester_<код>; выйти — /stoptest
    if ((m = /^tester_([a-z0-9_-]{2,24})$/i.exec(arg)) && priv) {
      u.tester = m[1].toLowerCase();
      await patchUser(msg.from.id, x => { x.tester = u.tester; });
      await send(chat.id, `🧪 <b>Спасибо, что тестируешь!</b>\nКод теста: <code>${esc(u.tester)}</code>. Пользуйся ботом и приложением как обычно и пиши как есть — так, как написал бы другу.\n\n<i>Пока идёт тест, твои сообщения и нажатия в этом боте сохраняются у автора, чтобы понять, где бот ошибается. Выйти из теста — /stoptest.</i>`);
      return welcome(chat, u);
    }
    if ((m = /^q_([A-Za-z0-9_-]{2,60})$/.exec(arg))) { const t = unb64u(m[1]); if (t) return answerQuery(chat, msg.from, u, t); }
    // с сайта: «Голосование в Telegram» — t.me/<бот>?start=poll_<номер>_<номер>…
    if ((m = /^poll_((?:[a-z0-9]{6}_){1,9}[a-z0-9]{6})$/i.exec(arg))) {
      const C = await catalog(), plans = m[1].toLowerCase().split('_').map(r => planByRef(C, r)).filter(Boolean);
      if (plans.length > 1) {
        const qid = rid(), Q = { text: '', city: C.K.cityOf(plans[0]), mode: plans[0].mode, title: 'Куда идём?', ids: plans.map(p => p.id), why: [], foot: '', fixed: true,
          top: '🗳️ <b>Варианты для голосования</b>\n<i>Листай ‹ › и жми «Голосование в чат» — выбери чат компании, там появится карточка с кнопками</i>' };
        await store.set('q:' + qid, Q, TTL.query);
        return sendCard(chat.id, queryCard(C, Q, qid, 0, priv));
      }
    }
    return welcome(chat, u);
  }
  const help = (chat, u) => welcome(chat, u, stat ? '\n\n<i>Считаю нажатия без имён и текста сообщений. Отключить: /nostat</i>' : '');

  /* Квиз: с кем → бюджет → когда; ответы — в данных кнопок (z|date|1|eve), хранилище не нужно. Шаги — в одном сообщении */
  const QUIZ = {
    who: [['date', '💕 Свидание'], ['guys', '🍻 С друзьями'], ['girls', '💅 С подругами']],
    bud: [['1', `💸 До 1 500 ₽`], ['2', `💳 До 3 000 ₽`], ['0', '✨ Неважно']],
    when: [['eve', '🌆 Сегодня вечером'], ['tom', '📅 Завтра вечером'], ['wke', '☀️ На выходных'], ['late', '🌙 Поздно, после 22:00']],
  };
  const QUIZ_TEXT = { bud: { 1: 'недорого', 2: 'до 3000', 0: '' }, when: { eve: 'сегодня вечером', tom: 'завтра вечером', wke: 'на выходных', late: 'сегодня допоздна' } };
  const qzKb = (pre, list) => ({ inline_keyboard: list.map(([v, t]) => [{ text: t, callback_data: pre + '|' + v }]) });
  const qzHead = (n, q) => `🎯 <b>Подобрать за 10 секунд</b>\n<i>${'●'.repeat(n)}${'○'.repeat(3 - n)}  шаг ${n} из 3</i>\n\n${q}`;
  async function quiz(c, parts) {
    const chat = c.message.chat;
    const [, who, bud, when] = parts;
    if (!who) return quizStart(chat);   // с кнопки приветствия — новым сообщением, приветствие остаётся
    if (bud == null) return editCb(c, qzHead(2, 'Бюджет на человека?'), qzKb('z|' + who, QUIZ.bud));
    if (!when) return editCb(c, qzHead(3, 'Когда?'), qzKb('z|' + who + '|' + bud, QUIZ.when));
    const text = [MODE_WORD[who] || '', QUIZ_TEXT.bud[bud] || '', QUIZ_TEXT.when[when] || ''].filter(Boolean).join(' ');
    const u = await userOf(c.from.id);
    if (MODE_WORD[who]) { u.mode = who; await patchUser(c.from.id, x => { x.mode = who; }); }
    await editCb(c, `🎯 <b>Подобрать за 10 секунд</b> ✓\n<i>${esc(text)}</i>`);
    return answerQuery(chat, c.from, u, text, { head: 'Подобрал', anyBud: bud === '0' });
  }
  async function quizStart(chat) {
    return send(chat.id, qzHead(1, 'С кем идёшь?'), qzKb('z', QUIZ.who));
  }

  /* «Удиви меня»: карточка случайного плана; «Ещё раз» на самой карточке меняет её на месте */
  async function surprise(chat, u, c) {
    const C = await catalog(), city = u.city || 'msk', mode = u.mode || (chat.type === 'private' ? 'date' : 'guys');
    const priv = chat.type === 'private', r = C.P.plans(C.I.parse('удиви меня', { city }), { city, mode, limit: 1, taste: priv ? u.taste || null : null })[0];
    if (!r) return send(chat.id, 'Сейчас нечего предложить — попробуй позже.');
    const p = r.plan, card = planCard(C, p, r.why, city, { top: '🎲 <b>Удиви меня</b>', foot: nyNote(C, '', p) });
    const kb = { inline_keyboard: [
      [{ text: '🎲 Ещё раз', callback_data: 's|e' }, btn(p.mode === 'date' ? '💌 Позвать сюда' : '🎮 Позвать сюда', SITE + 'create.html?mode=' + p.mode + '&plan=' + encodeURIComponent(p.id) + cq(city) + SRC, priv)],
      [btn('✨ Подробнее', U.plan(p, city), priv), { text: '🗺 Маршрут', url: U.route(C, p) }],
    ] };
    return c ? editCb(c, card.text, kb, card.preview) : send(chat.id, card.text, kb, { link_preview_options: card.preview });
  }

  /* «Топ дня» и «Топ недели» — тот же отбор, что на главной (KudaPick.top): один главный вариант и семь на неделю */
  const DAY_W = ['воскресенье', 'понедельник', 'вторник', 'среда', 'четверг', 'пятница', 'суббота'];
  async function topList(chat, u, c) {
    const C = await catalog(), city = u.city || 'msk', mode = u.mode || (chat.type === 'private' ? 'date' : 'guys');
    const R = C.P.top({ city, mode });
    if (!R || !R.day) return send(chat.id, 'Сегодня топа нет — загляни в /afisha или напиши, что хочется.');
    const d = new Date(Date.now() + 3 * 3600e3), priv = chat.type === 'private';
    const urlOf = x => (x.kind === 'event' ? U.event(x.ev, city) : U.plan(x.plan, city));
    const name = x => (x.kind === 'event' ? x.ev.title : x.plan.title), emo = x => (x.kind === 'event' ? x.ev.emoji : x.plan.emoji) || '📍';
    const why = x => esc((x.why || []).slice(0, 2).map(w => w.e + ' ' + w.t).join(' · '));
    const day = R.day, ph = day.kind === 'plan' ? C.K.planPhoto(day.plan) : C.K.evPhoto ? C.K.evPhoto(day.ev) : null, img = ph && ph.src !== 'Flickr' ? commonsThumb(ph.file) : '';
    const text = [`🔥 <b>Топ дня</b> · ${DAY_W[d.getUTCDay()]}, ${d.getUTCDate()} ${MON[d.getUTCMonth()]}`, '',
      `${esc(emo(day))} ${link(urlOf(day), `<b>${esc(name(day))}</b>`, priv)}`, `<i>${why(day)}</i>`, '',
      '📅 <b>Топ недели</b>', ...R.week.map((x, i) => `<b>${i + 1}.</b> ${esc(emo(x))} ${link(urlOf(x), esc(name(x)), priv)}\n<i>${why(x)}</i>`), '',
      '<i>Выбор «Куда идём?»: что идёт, по какой цене и с учётом погоды — один на весь день.</i>', ...(nyNote(C) ? ['', nyNote(C)] : []),
      img ? `<i>📷 ${esc(C.K.cleanAuthor(ph.a) || 'автор на Wikimedia Commons')}${ph.l ? ', ' + esc(ph.l) : ''} · Wikimedia Commons</i>` : ''].filter(x => x !== null).join('\n').trim();
    // в личке «Топ недели» открывают кнопки с номерами
    const kb = { inline_keyboard: [[btn('✨ Топ дня подробнее', urlOf(day), priv)], ...(priv ? rowsOf(R.week.map((x, i) => btn(String(i + 1), urlOf(x), true)), 4) : []), [{ text: '🎯 Подобрать под себя', callback_data: 'z' }, { text: '🎲 Удиви меня', callback_data: 's' }]] };
    const preview = img ? { url: img, prefer_large_media: true, show_above_text: true } : NOPREV;
    return c ? editCb(c, text, kb, preview) : send(chat.id, text, kb, { link_preview_options: preview });
  }

  const AF = { today: 'сегодня', tomorrow: 'завтра', weekend: 'на выходных' };
  /* Афиша: события столбиком (эмодзи, название-ссылка, когда · сколько · где); переключатель дня меняет это же сообщение */
  async function afisha(chat, u, arg, c) {
    const C = await catalog(), city = u.city || 'msk', priv = chat.type === 'private';
    const when = /tomorrow|завтр/i.test(arg || '') ? 'tomorrow' : /weekend|выходн/i.test(arg || '') ? 'weekend' : 'today';
    const extra = String(arg || '').replace(/today|tomorrow|weekend|сегодня|завтра|на выходных|выходные/ig, '').trim();
    const q = C.I.parse(AF[when] + ' ' + extra, { city });
    const evs = C.P.events(q, { city, limit: 8 });
    const head = `📅 <b>Афиша ${city === 'spb' ? 'Петербурга' : 'Москвы'} · ${AF[when]}</b>`;
    const body = evs.length ? evs.map((r, i) => (priv ? `<b>${i + 1}.</b> ` : '') + eventLine(r, city, priv)).join('\n\n') : `<i>Пока ничего не нашлось — загляни во всю афишу${priv ? '' : ' на сайте'}.</i>`;
    const all = btn(priv ? '✨ Вся афиша в приложении' : '🌐 Вся афиша', U.home(city, 'events'), priv);
    const kb = { inline_keyboard: [
      Object.keys(AF).map(k => ({ text: (k === when ? '• ' : '') + AF[k].replace(/^./, s => s.toUpperCase()), callback_data: 'a|' + k + '|e' })),
      ...(priv ? rowsOf(evs.map((r, i) => btn(String(i + 1), U.event(r.ev, city), true)), 4) : []),
      [all],
    ] };
    return c ? editCb(c, head + '\n\n' + body, kb) : send(chat.id, head + '\n\n' + body, kb);
  }

  async function groupPoll(msg, u, arg) {
    const chat = msg.chat;
    if (chat.type === 'private') return answerQuery(chat, msg.from, u, arg || (u.mode === 'date' ? 'свидание' : 'с друзьями'), { limit: 4, head: 'Варианты для опроса' });
    const R = await pick(arg, u, { mode: 'guys', limit: 4, noEvents: true, group: true });
    const opts = planOpts(R.C, R.plans.map(r => r.plan), R.city), ny = nyNote(R.C, dayOf(R.C, R.q));
    const links = R.plans.map((r, i) => `<b>${i + 1}.</b> <a href="${esc(U.plan(r.plan, R.city))}">${esc(r.plan.title)}</a>${r.why.length ? '\n<i>' + whyText(r.why) + '</i>' : ''}`).join('\n\n');
    return nativePoll(chat.id, titleOf(R.q), opts, links ? '📋 <b>Подробнее о вариантах</b>\n\n' + links + (ny ? '\n\n' + ny : '') + '\n\n<i>Когда всем удобно — /kogda</i>' : '');
  }
  async function daysPoll(msg) {
    const chat = msg.chat, C = await catalog();
    if (chat.type === 'private') return send(chat.id, 'Выбери чат компании — там появится карточка с днями недели, каждый отметит свои.', { inline_keyboard: [[{ text: '📅 Голосование по дням в чат', switch_inline_query: 'когда' }]] });
    return nativePoll(chat.id, 'Когда всем удобно?', dayOpts(C, 7));
  }
  async function cityMenu(chat, u) {
    return send(chat.id, cityText(u.city), { inline_keyboard: [cityTicks(u.city)] });
  }

  /* ---------- входящие ---------- */
  const CMD = /^\/([a-z_]+)(?:@([A-Za-z0-9_]+))?(?:\s+([\s\S]*))?$/i;
  /* Нам ли сообщение. В группе — только команда, «@бот …» и ответ на сообщение бота; остальное там — чужая переписка:
     не отвечаем, не считаем в предел обращений и не пишем в журнал тестеров */
  function forUs(msg) {
    const text = String(msg.text || '').trim(), cmd = CMD.exec(text), me = botName.toLowerCase();
    if (cmd) return !cmd[2] || !me || cmd[2].toLowerCase() === me;   // «/opros@другой_бот» — не нам
    if (msg.chat.type === 'private') return true;
    const to = msg.reply_to_message && msg.reply_to_message.from;
    return !!me && (text.toLowerCase().includes('@' + me) || !!to && to.username === botName);
  }
  async function onMessage(msg) {
    const chat = msg.chat, text = String(msg.text || '').trim();
    if (!text || !msg.from || msg.from.is_bot) return;
    const priv = chat.type === 'private';
    const u = await userOf(msg.from.id);
    const cmd = CMD.exec(text);
    if (priv && /^(?:сменить|поменять|изменить|другой|выбрать) город[.!?]*$/i.test(text)) return cityMenu(chat, u);   // так подписана кнопка — пишут и текстом
    if (cmd) {
      const arg = (cmd[3] || '').trim();
      switch (cmd[1].toLowerCase()) {
        case 'start': return start(msg, u, arg);
        case 'podobrat': case 'quiz': return quizStart(chat);
        case 'top': return topList(chat, u);
        case 'udivi': case 'random': return surprise(chat, u);
        case 'afisha': return afisha(chat, u, arg);
        case 'opros': case 'poll': return groupPoll(msg, u, arg);
        case 'kogda': case 'when': return daysPoll(msg);
        case 'profil': case 'profile': return profile(chat, msg.from.id);
        case 'gorod': case 'city': return cityMenu(chat, u);
        case 'stoptest': await patchUser(msg.from.id, x => { delete x.tester; }); return send(chat.id, 'Готово: тест закончен, больше ничего не сохраняю. Спасибо! 🙌');
        case 'nostat': await locked('m:' + msg.from.id, () => store.set('m:' + msg.from.id, 'off'));   // в той же очереди, что и счёт: иначе соседнее сообщение затрёт отказ
          return send(chat.id, 'Готово: твои нажатия больше не считаю.');
        case 'stopwish': await store.del('w:' + msg.from.id); return send(chat.id, 'Хорошо, больше не жду — подписки на «напиши, когда появится» удалены.');
        default: return priv ? help(chat, u) : null;
      }
    }
    const q = botName ? text.replace(new RegExp('@' + botName, 'ig'), ' ').trim() : text;
    // «привет», «ты кто», «что умеешь» — приветствие с примерами; «спасибо» — короткий ответ, а не случайный план
    if (GREET.test(q)) return welcome(chat, u);
    // названия кнопок словами: «Сменить город» искали как запрос (тест 30.12)
    if (/^(?:(?:сменить|поменять|изменить|выбрать|другой) )?город$/i.test(q)) return cityMenu(chat, u);
    if (/^(?:мой )?профиль$/i.test(q)) return profile(chat, msg.from.id);
    if (THANKS.test(q)) return send(chat.id, 'Рад помочь 🙌 Если что — просто напиши, что хочется, или жми /podobrat.');
    return answerQuery(chat, msg.from, u, q);
  }

  async function onCallback(c) {
    const parts = String(c.data || '').split('|'), k = parts[0];
    if (k === 'v') return onVote(c, parts[1], +parts[2]);
    // остальные кнопки — только в сообщениях бота (у карточек из inline-режима нет чата)
    if (!c.message) return answerCb(c);
    const chat = c.message.chat, u = await userOf(c.from.id);
    if (k === 'z') { await answerCb(c); return quiz(c, parts); }
    if (k === 's') { await answerCb(c); return surprise(chat, u, parts[1] === 'e' ? c : null); }
    if (k === 't') { await answerCb(c); return topList(chat, u); }
    // с кнопки приветствия — новым сообщением, приветствие остаётся; внутри профиля — в том же
    if (k === 'u') { await answerCb(c, parts[1] === 'x' ? 'Профиль очищен' : ''); return profile(chat, c.from.id, parts.length > 1 ? c : null, parts[1], parts[2]); }
    // «📷 Фото»: альбом до 10 снимков плана, у каждого — место, автор и лицензия
    if (k === 'f') {
      const C = await catalog(), p = C.K.planById(String(parts[1] || '')), list = p ? planPhotos(C, p).slice(0, 10) : [];
      if (list.length < 2) return answerCb(c, 'Других фото пока нет');
      await answerCb(c);
      return api('sendMediaGroup', { chat_id: chat.id, media: list.map(({ ph, name }) => ({ type: 'photo', media: commonsThumb(ph.file),
        caption: cut(`${name} · 📷 ${C.K.cleanAuthor(ph.a) || 'автор на Commons'}${ph.l ? ', ' + ph.l : ''} · Wikimedia Commons`, 200) })) });
    }
    if (k === 'w') {
      const Q = /^[A-Za-z0-9]{8}$/.test(parts[1] || '') ? await store.get('q:' + parts[1]) : null;
      if (!Q || !Q.text || chat.type !== 'private') return answerCb(c, 'Запрос устарел — напиши его ещё раз');
      await addWish(c.from.id, chat.id, Q);
      await answerCb(c, '🔔 Запомнил');
      return send(chat.id, `🔔 Запомнил: «${esc(Q.text)}». Как только в каталоге или афише появится подходящее — напишу сюда. Передумал — /stopwish`);
    }
    if (k === 'a') { await answerCb(c); return afisha(chat, u, parts[1], parts[2] === 'e' ? c : null); }
    if (k === 'c') {
      u.city = parts[1] === 'spb' ? 'spb' : 'msk';
      await patchUser(c.from.id, x => { x.city = u.city; });
      await answerCb(c, u.city === 'spb' ? 'Теперь — Петербург' : 'Теперь — Москва');
      // на нажатой кнопке — уже новый город: со старым её жмут ещё и ещё (тест 30.12)
      const kb = c.message && c.message.reply_markup && c.message.reply_markup.inline_keyboard, isCity = b => /^c\|/.test(b.callback_data || '');
      // и «Открыть приложение» рядом — тоже в новом городе
      const inCity = b => (b.web_app ? Object.assign({}, b, { web_app: { url: b.web_app.url.replace(/&city=\w+/, '') + '&city=' + u.city } }) : b);
      if (chat.type === 'private' && kb) await (kb.length === 1 && kb[0].length > 1 ? editCb(c, cityText(u.city), { inline_keyboard: [cityTicks(u.city)] })
        : api('editMessageReplyMarkup', { chat_id: chat.id, message_id: c.message.message_id,
          reply_markup: { inline_keyboard: kb.map(row => (row.some(isCity) ? [cityBtn(u.city)] : row.map(inCity))) } })).catch(() => {});
      return send(chat.id, `📍 Подбираю ${u.city === 'spb' ? 'в Петербурге' : 'в Москве'}. Напиши, что хочется, или /podobrat.`);
    }
    if (k === 'm' || k === 'p' || k === 'g') {
      const Q = /^[A-Za-z0-9]{8}$/.test(parts[1] || '') ? await store.get('q:' + parts[1]) : null;
      if (!Q) return answerCb(c, 'Запрос устарел — напиши его ещё раз');
      const C = await catalog(), priv = chat.type === 'private';
      // ‹ › — та же карточка, другой план
      if (k === 'g') {
        await answerCb(c);
        return editCb(c, ...cardArgs(queryCard(C, Q, parts[1], Math.max(0, Math.min(Q.ids.length - 1, +parts[2] || 0)), priv)));
      }
      // «Другие варианты» — новые планы в этом же сообщении, показанные не повторяем
      if (k === 'm') {
        const seen = (Q.seen || Q.ids).slice(-30);
        const R = await pick(Q.text, Object.assign({}, u, { city: Q.city, mode: Q.base || Q.mode }), { skip: seen, mode: Q.base || Q.mode, own: Q.own, noEvents: true, group: !priv, anyBud: Q.anyBud });
        // точные кончились — так и говорим, а не подсовываем похожее под той же шапкой
        if (!R.plans.length || (R.soft && !Q.soft)) return answerCb(c, 'Больше вариантов под этот запрос нет — попробуй другие слова');
        await answerCb(c);
        Object.assign(Q, { ids: R.plans.map(r => r.plan.id), why: R.plans.map(r => r.why), one: R.one, soft: !!R.soft, mode: R.mode, day: dayOf(C, R.q), top: topOf(R, Q.head), seen: seen.concat(R.plans.map(r => r.plan.id)).slice(-30) });
        await store.set('q:' + parts[1], Q, TTL.query);
        return editCb(c, ...cardArgs(queryCard(C, Q, parts[1], 0, priv)));
      }
      await answerCb(c);
      const plans = Q.ids.map(id => C.K.planById(id)).filter(Boolean).slice(-MAX_POLL);
      return nativePoll(chat.id, titleOf(C.I.parse(Q.text, { city: Q.city })), planOpts(C, plans, Q.city));
    }
    return answerCb(c);
  }

  async function onInline(iq) {
    const text = clip(String(iq.query || '').trim(), 120);
    const u = await userOf(iq.from.id);
    const results = [];
    let m;
    if ((m = /^(?:опрос|голосование)\s+((?:[a-z0-9]{6}\s+){1,7}[a-z0-9]{6})$/i.exec(text))) {
      // из Mini App (assets/tgapp.js): номера планов прямо в запросе — хранилище не нужно
      const C = await catalog(), plans = m[1].toLowerCase().split(/\s+/).map(r => planByRef(C, r)).filter(Boolean);
      if (plans.length > 1) {
        const city = C.K.cityOf(plans[0]);
        results.push(await voteArticle('Куда идём?', planOpts(C, plans, city), U.list(C, plans.map(p => p.id), city, 'Куда идём'), '', iq.from.id));
      }
    } else if ((m = /^(?:опрос|голосование)\s+([A-Za-z0-9]{8})$/i.exec(text))) {

      const Q = await store.get('q:' + m[1]);
      const C = await catalog();
      const plans = Q ? Q.ids.map(id => C.K.planById(id)).filter(Boolean).slice(0, MAX_POLL) : [];
      if (plans.length > 1) results.push(await voteArticle(titleOf(C.I.parse(Q.text, { city: Q.city })), planOpts(C, plans, Q.city), U.list(C, plans.map(p => p.id), Q.city, Q.text || 'Куда идём'), '', iq.from.id));
    } else if (/^(когда|дни|дата|по дням)$/i.test(text)) {
      const C = await catalog();
      results.push(await voteArticle('Когда всем удобно?', dayOpts(C, 7), '', 'Ближайшие 7 дней — каждый отметит свои', iq.from.id));
    } else {
      const R = await pick(text, u, { limit: 5, mode: u.mode || 'guys', noEvents: true, group: true });   // уйдёт в чат: вкусы того, кто собрал, там ни к чему
      const plans = R.plans.map(r => r.plan), day = dayOf(R.C, R.q);
      if (plans.length > 1) results.push(await voteArticle(titleOf(R.q), planOpts(R.C, plans.slice(0, 4), R.city), U.list(R.C, plans.slice(0, 4).map(p => p.id), R.city, text || 'Куда идём'), 'Голосование: ' + plans.slice(0, 4).map(p => p.title).join(' · '), iq.from.id));
      R.plans.forEach(r => {
        const p = r.plan, ph = R.C.K.planPhoto(p), th = ph && ph.src !== 'Flickr' ? commonsThumb(ph.file, 330) : '', card = planCard(R.C, p, r.why, R.city, { one: r.one, foot: nyNote(R.C, day, p) });
        results.push(Object.assign({
          type: 'article', id: 'p' + ref(p.id), title: p.title,
          description: cut(R.C.K.planStops(p).map(x => x.name).join(' → ') + (r.why.length ? ' · ' + r.why.map(w => w.t).join(' · ') : ''), 200),
          input_message_content: { message_text: card.text, parse_mode: 'HTML', link_preview_options: card.preview },
          reply_markup: { inline_keyboard: [[{ text: '✨ Подробнее', url: U.plan(p, R.city) }, { text: '🗺 Маршрут', url: U.route(R.C, p) }]] },
        }, th ? { thumbnail_url: th } : null));
      });
    }
    return api('answerInlineQuery', { inline_query_id: iq.id, results: results.slice(0, 20), cache_time: 0, is_personal: true,
      button: { text: '💬 Подобрать в чате с ботом', start_parameter: 'inline' } });
  }

  async function handle(update) {
    if (update.message && !forUs(update.message)) return null;
    const from = (update.message || update.callback_query || update.inline_query || {}).from;
    if (tooMany(from && from.id)) return null;
    if (stat && from && !from.is_bot) count(update, from).catch(e => log('счётчик:', e.message));
    if (audit && from && !from.is_bot) {
      const u = await userOf(from.id), m = update.message, c = update.callback_query, q = update.inline_query;
      // /start tester_… — тоже в журнал: так видно, когда человек пришёл
      const start = m && /^\/start tester_([a-z0-9_-]{2,24})$/i.exec(String(m.text || '').trim());
      const code = u.tester || (start && start[1].toLowerCase());
      // в группе — только команды боту: «@бот …» и ответы на его карточку бывают частью разговора между людьми
      if (code && !(m && /^\/stoptest/i.test(m.text || '')) && (!m || m.chat.type === 'private' || /^\//.test(m.text || ''))) audit({ at: new Date().toISOString(), tester: code, chat: (m && m.chat.type) || (c && c.message && c.message.chat.type) || (q ? 'inline' : ''),
        kind: m ? 'message' : c ? 'button' : 'inline', text: m ? String(m.text || '').slice(0, 300) : q ? String(q.query || '').slice(0, 120) : '', data: c ? String(c.data || '') : '' });
    }
    try {
      if (update.message) return await onMessage(update.message);
      if (update.callback_query) return await onCallback(update.callback_query);
      if (update.inline_query) return await onInline(update.inline_query);
    } catch (e) {
      log('ошибка', e && e.message);
      const chatId = update.message ? update.message.chat.id : update.callback_query && update.callback_query.message ? update.callback_query.message.chat.id : null;
      if (update.callback_query) answerCb(update.callback_query, 'Что-то пошло не так — попробуй ещё раз');
      else if (chatId) send(chatId, 'Что-то пошло не так — попробуй ещё раз чуть позже.').catch(() => {});
    }
    return null;
  }
  /* «Напиши, когда появится»: до 5 запросов на человека, 45 дней. Индекс w:all — у кого есть подписки */
  async function addWish(uid, chatId, Q) {
    const list = ((await store.get('w:' + uid)) || []).filter(w => w.t !== Q.text);
    list.push({ t: Q.text, c: Q.city, m: Q.mode, chat: chatId, ev: Q.ev || [], at: Date.now() });
    await store.set('w:' + uid, list.slice(-5), TTL.wish);
    const idx = (await store.get('w:all')) || [];
    if (!idx.includes(uid)) { idx.push(uid); await store.set('w:all', idx.slice(-5000), TTL.user); }
  }
  // событие «про это»: слово запроса (по корню) в названии или площадке — и его не было в ответе, когда подписывались
  const stemW = w => w.slice(0, Math.max(4, Math.ceil(w.length * 0.7)));
  const evHits = (R, w) => R.events.filter(r => !(w.ev || []).includes(r.ev.id) &&
    R.q.words.some(x => x.length >= 4 && String(r.ev.title + ' ' + (r.ev.venue || '')).toLowerCase().replace(/ё/g, 'е').includes(stemW(x.toLowerCase().replace(/ё/g, 'е')))));
  /* проверить подписки: нашлось точное — пишем и подписку снимаем. Вызывает poll.mjs / webhook.mjs раз в несколько часов */
  async function checkWishes() {
    const idx = (await store.get('w:all')) || [], keep = [];
    let sent = 0;
    for (const uid of idx) {
      const left = [];
      for (const w of (await store.get('w:' + uid)) || []) {
        if (Date.now() - w.at > TTL.wish * 1000) continue;
        let R;
        try { R = await pick(w.t, { city: w.c, mode: w.m }, { mode: w.m }); } catch (e) { left.push(w); continue; }
        const head = `🔔 Появилось то, что ты искал: «${w.t}»`, ev = evHits(R, w);
        try {
          if (R.plans.length && !R.soft) {
            const qid = rid(), Q = queryOf(R, w.t, head, true);
            await store.set('q:' + qid, Q, TTL.query);
            await sendCard(w.chat, queryCard(R.C, Q, qid, 0, true));
          } else if (ev.length) await send(w.chat, esc(head) + '\n\n' + ev.slice(0, 3).map(r => eventLine(r, R.city, true)).join('\n'), { inline_keyboard: moreRows(moreOf({ events: ev.slice(0, 3), city: R.city })) });
          else { left.push(w); continue; }
          sent++;
        } catch (e) { if (log) log(`подписка ${uid}: ${e.message}`); left.push(w); }
      }
      if (left.length) { await store.set('w:' + uid, left, TTL.wish); keep.push(uid); } else await store.del('w:' + uid);
    }
    await store.set('w:all', keep, TTL.user);
    return sent;
  }

  return { handle, setName: n => { botName = n; }, ref, b64u, COMMANDS, checkWishes };
}
