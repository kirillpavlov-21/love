/* Общий код игры и конструктора. Настройки — в config.js, здесь менять ничего не нужно. */
(function () {
  'use strict';

  /* Запасные значения, если в config.js чего-то не хватает */
  const BASE = {
    her: 'Солнышко', me: 'Я', catName: 'Мурчик', cat: 'line', theme: 'pink',
    greeting: 'Я {cat} — почтовый котик 🐾 {me} просит передать тебе кое-что очень важное… Но сначала пройди маленькую игру!',
    question: 'Пойдёшь со мной на свидание?',
    signature: '{me}',
    finale: 'Жду нашей встречи! 💕',
    levels: { hearts: true, letter: true, place: true, date: true, time: true, food: true },
    heartsGoal: 12,
    noButton: 'runaway',
    places: [], placeSurprise: true, placeCustom: true,
    dates: { mode: 'next', start: '', days: 14, skipWeekdays: [], list: [] },
    dateOther: true,
    time: { from: '12:00', to: '22:00', step: 30, def: '19:00' },
    food: [],
  };

  const isObj = v => v && typeof v === 'object' && !Array.isArray(v);
  /* Ключи, которые из чужой ссылки (JSON) могли бы подменить прототип объекта */
  const BAD_KEYS = ['__proto__', 'constructor', 'prototype'];
  function merge(base, over) {
    const out = Array.isArray(base) ? base.slice() : Object.assign({}, base);
    if (!isObj(over)) return out;
    for (const k of Object.keys(over)) {
      if (BAD_KEYS.includes(k)) continue;
      const v = over[k];
      if (v === undefined) continue;
      out[k] = isObj(v) && isObj(base[k]) ? merge(base[k], v) : v;
    }
    return out;
  }

  function defaults() {
    const cfg = window.DATE_CONFIG || {};
    return merge(BASE, cfg.invite || {});
  }

  /* ---------- ссылка ----------
     В ссылку кладём только то, что отличается от config.js (обычно лишь имена),
     и выбираем самый короткий вариант: как есть или сжатый.
     Формат: #<код>[&p=1][&s=N]. Старые ссылки вида #i=<код> тоже работают. */
  function canon(v) {
    if (Array.isArray(v)) return '[' + v.map(canon).join(',') + ']';
    if (isObj(v)) return '{' + Object.keys(v).sort().map(k => JSON.stringify(k) + ':' + canon(v[k])).join(',') + '}';
    return JSON.stringify(v);
  }
  function diffInvite(obj, base) {
    const out = {};
    for (const k of Object.keys(obj)) {
      const a = obj[k], b = base ? base[k] : undefined;
      if (isObj(a) && isObj(b)) {
        const d = diffInvite(a, b);
        if (Object.keys(d).length) out[k] = d;
      } else if (canon(a) !== canon(b)) out[k] = a;
    }
    return out;
  }
  function toB64url(bytes) {
    let s = '';
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function fromB64url(str) {
    str = str.replace(/-/g, '+').replace(/_/g, '/');
    while (str.length % 4) str += '=';
    const bin = atob(str);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  /* Приглашение и голоса целиком — единицы килобайт. Больше 256 КБ после распаковки бывает только у ссылки-бомбы: дальше не читаем */
  const MAX_BYTES = 256 * 1024;
  async function pipe(bytes, Stream, format) {
    const reader = new Blob([bytes]).stream().pipeThrough(new Stream(format)).getReader(), parts = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > MAX_BYTES) { reader.cancel().catch(() => {}); throw new Error('too big'); }
      parts.push(value);
    }
    const out = new Uint8Array(size);
    let at = 0;
    for (const p of parts) { out.set(p, at); at += p.length; }
    return out;
  }
  /* Короткие имена полей (только для ссылки) */
  const KEYS = ('her:a me:b catName:c cat:d theme:e greeting:f question:g signature:h finale:i levels:j heartsGoal:k ' +
    'noButton:l places:m placeSurprise:n placeCustom:o dates:p dateOther:q time:r food:s emoji:t title:u note:v mode:w ' +
    'start:x days:y skipWeekdays:z list:A from:B to:C step:D def:E hearts:F letter:G place:H date:I opts:J plan:K tg:L tgu:M ' +
    'event:N slots:O until:P').split(' ').map(x => x.split(':'));   // новые ключи — только в конец, старые буквы не переиспользуем
  const SHORT = Object.fromEntries(KEYS), LONG = Object.fromEntries(KEYS.map(([l, sh]) => [sh, l]));
  function rekey(v, map) {
    if (Array.isArray(v)) return v.map(x => rekey(x, map));
    if (isObj(v)) { const o = {}; for (const k of Object.keys(v)) o[map[k] || k] = rekey(v[k], map); return o; }
    return v;
  }
  /* Кириллица — 1 байт на букву вместо 2 (остальное как UTF-8 после байта 0xC2) */
  function packText(str) {
    const out = [], enc = new TextEncoder();
    for (const ch of str) {
      const c = ch.codePointAt(0);
      if (c < 0x80) out.push(c);
      else if (c >= 0x410 && c <= 0x44F) out.push(0x80 + c - 0x410);
      else if (c === 0x401) out.push(0xC0);
      else if (c === 0x451) out.push(0xC1);
      else { out.push(0xC2); enc.encode(ch).forEach(b => out.push(b)); }
    }
    return new Uint8Array(out);
  }
  function unpackText(bytes) {
    let s = '';
    const dec = new TextDecoder();
    for (let i = 0; i < bytes.length; i++) {
      const b = bytes[i];
      if (b < 0x80) s += String.fromCharCode(b);
      else if (b < 0xC0) s += String.fromCharCode(0x410 + b - 0x80);
      else if (b === 0xC0) s += 'Ё';
      else if (b === 0xC1) s += 'ё';
      else {
        const lead = bytes[i + 1], n = lead >= 0xF0 ? 4 : lead >= 0xE0 ? 3 : 2;
        s += dec.decode(bytes.subarray(i + 1, i + 1 + n));
        i += n;
      }
    }
    return s;
  }
  const FORMATS = { k: 'deflate-raw', r: 'deflate-raw', z: 'deflate' };
  async function encodeInvite(obj) {
    const bytes = packText(JSON.stringify(rekey(obj, SHORT)));
    let best = 'c' + toB64url(bytes);
    if (window.CompressionStream) {
      try {
        const c = 'k' + toB64url(await pipe(bytes, CompressionStream, 'deflate-raw'));
        if (c.length < best.length) best = c;
      } catch (e) { /* без сжатия */ }
    }
    return best;
  }
  async function decodeInvite(code) {
    const kind = code[0];
    let bytes = fromB64url(code.slice(1));
    if (FORMATS[kind]) bytes = await pipe(bytes, DecompressionStream, FORMATS[kind]);
    else if (!'jc'.includes(kind)) throw new Error('bad code');
    if (kind === 'c' || kind === 'k') return capInvite(rekey(JSON.parse(unpackText(bytes)), LONG));
    return capInvite(JSON.parse(new TextDecoder().decode(bytes)));
  }
  /* Списки и тексты из чужой ссылки — ограниченной длины: 100 000 одинаковых пунктов или имя на 200 000 букв сжимаются в короткую
     ссылку и подвешивают вкладку, а в конструкторе ещё и остаются в черновике. Имена короче остального: каждое {her} в тексте их повторяет.
     Полей черновика (_opts, _gsel…) и __proto__ в ссылках не бывает — убираем: через них лимит обходился бы */
  function cap(v) {
    if (typeof v === 'string') return v.slice(0, 500);
    if (Array.isArray(v)) return v.slice(0, 120).map(cap);
    if (!isObj(v)) return v;
    const o = {};
    for (const k of Object.keys(v)) if (k !== '__proto__') o[k] = cap(v[k]);
    return o;
  }
  function capInvite(src) {
    if (!isObj(src)) return src;
    const o = cap(src);
    for (const k of Object.keys(o)) if (/^_./.test(k)) delete o[k];
    // имя или текст списком прошли бы мимо лимита — вместо них стандартные
    for (const k of ['her', 'me', 'catName', 'title', 'greeting', 'question', 'signature', 'finale']) if (k in o && typeof o[k] !== 'string') delete o[k];
    for (const k of ['her', 'me', 'catName', 'title']) if (k in o) o[k] = o[k].slice(0, 60);
    for (const k of ['places', 'opts', 'food', 'slots']) if (k in o) o[k] = Array.isArray(o[k]) ? o[k].slice(0, 60) : [];
    if (isObj(o.dates)) for (const k of ['list', 'skipWeekdays']) if (k in o.dates && !Array.isArray(o.dates[k])) o.dates[k] = [];
    return o;
  }
  /* То же, но без коротких ключей — для голосов и ответов, где ключи и так короткие */
  async function encodeData(obj) {
    const bytes = packText(JSON.stringify(obj));
    let best = 'c' + toB64url(bytes);
    if (window.CompressionStream) {
      try {
        const c = 'k' + toB64url(await pipe(bytes, CompressionStream, 'deflate-raw'));
        if (c.length < best.length) best = c;
      } catch (e) { /* без сжатия */ }
    }
    return best;
  }
  async function decodeData(code) {
    const kind = code[0];
    let bytes = fromB64url(code.slice(1));
    if (kind === 'k') bytes = await pipe(bytes, DecompressionStream, 'deflate-raw');
    else if (kind !== 'c') throw new Error('bad code');
    return JSON.parse(unpackText(bytes));
  }
  function readHash(hash) {
    const parts = String(hash === undefined ? location.hash : hash).replace(/^#/, '').split('&');
    const p = {};
    let code = '';
    parts.forEach((part, i) => {
      if (!part) return;
      const eq = part.indexOf('=');
      if (eq < 0) { if (i === 0) code = part; return; }
      try { p[part.slice(0, eq)] = decodeURIComponent(part.slice(eq + 1)); } catch (e) { /* битый параметр */ }
    });
    return { code: code || p.i || '', preview: p.p === '1', start: parseInt(p.s, 10) || 0, votes: p.v || '', answer: p.a || '', results: p.r === '1' };
  }

  /* ---------- тексты ---------- */
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function fill(str, inv) {
    // за один проход: имя «{me}{me}…» или «$'$'…» иначе разворачивалось бы дальше — из 500 знаков выходили сотни миллионов
    const v = { her: inv.her, me: inv.me, cat: inv.catName, title: inv.title || '' };
    return String(str || '').replace(/\{(her|me|cat|title)\}/g, (m, k) => v[k]);
  }
  function hash(str) {
    let h = 5381;
    for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) | 0;
    return (h >>> 0).toString(36);
  }

  /* ---------- часы работы (поле oh, подмножество OSM opening_hours) ----------
     'Mo-Th 12:00-24:00; Fr,Sa 12:00-02:00; Su off', '24/7', перерыв — 'Mo-Su 11:00-15:00,16:00-20:00'.
     Дни, которых нет в строке, — выходные; правило ниже перекрывает правило выше; праздники (PH) не учитываем.
     ohDays(oh) → 7 списков интервалов [от, до] в минутах (0 — воскресенье; до > 1440 — через полночь) или null */
  const OH_D = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];
  const OH_CACHE = new Map();
  function ohDays(oh) {
    if (typeof oh !== 'string' || !oh.trim()) return null;
    if (OH_CACHE.has(oh)) return OH_CACHE.get(oh);
    let out = [[], [], [], [], [], [], []];
    try {
      if (oh.trim() === '24/7') out.forEach(d => d.push([0, 1440]));
      else for (const rule of oh.split(';').map(x => x.trim()).filter(Boolean)) {
        const m = /^([A-Za-z,-]+)\s+(.+)$/.exec(rule);
        if (!m) throw new Error('rule');
        const days = new Set();
        for (const part of m[1].split(',')) {
          const r = /^(Mo|Tu|We|Th|Fr|Sa|Su)(?:-(Mo|Tu|We|Th|Fr|Sa|Su))?$/.exec(part);
          if (!r) throw new Error('days');
          const a = OH_D.indexOf(r[1]), b = r[2] ? OH_D.indexOf(r[2]) : a;
          for (let i = a, k = 0; k < 7; i = (i + 1) % 7, k++) { days.add(i); if (i === b) break; }
        }
        const iv = [];
        if (m[2].trim() !== 'off') for (const t of m[2].split(',')) {
          const r = /^(\d\d):(\d\d)-(\d\d):(\d\d)$/.exec(t.trim());
          if (!r) throw new Error('time');
          const a = +r[1] * 60 + +r[2];
          let b = +r[3] * 60 + +r[4];
          if (a >= 1440 || b > 1440) throw new Error('range');
          if (b <= a) b += 1440;   // через полночь (12:00-02:00)
          iv.push([a, b]);
        }
        days.forEach(d => { out[d] = iv.slice(); });
      }
    } catch (e) { out = null; }
    OH_CACHE.set(oh, out);
    return out;
  }
  const hmOf = m => { m = ((m % 1440) + 1440) % 1440; return pad(Math.floor(m / 60)) + ':' + pad(m % 60); };
  /* 31 декабря – 8 января многие работают не по обычным часам, а праздничного расписания у нас нет: в эти дни часы
     показываем как обычные, а не точные. nyDay('2026-12-31') → '31 декабря', в остальные дни — '' */
  const nyDay = s => { const m = /^\d{4}-(?:12-(31)|01-0([1-8]))$/.exec(s || ''); return !m ? '' : m[1] ? '31 декабря' : m[2] + ' января'; };
  /* Открыто ли место в момент when (мс; по Москве): { open, until, opens, inDays, dayOff, allDay, ny, nyOpen } или null без часов.
     until — до скольки (при open), opens и inDays — когда откроется (0 — сегодня, 1 — завтра); ny — сейчас праздники, nyOpen — в праздники откроется */
  function openState(p, when) {
    const D = p && ohDays(p.oh);
    if (!D) return null;
    const d = new Date((when == null ? Date.now() : +when) + 3 * 3600e3);
    const wd = d.getUTCDay(), t = d.getUTCHours() * 60 + d.getUTCMinutes(), ny = k => !!nyDay(new Date(+d + k * 864e5).toISOString().slice(0, 10));
    if (D.every(x => x.length === 1 && x[0][0] === 0 && x[0][1] >= 1440)) return { open: true, allDay: true, until: '', dayOff: false, ny: ny(0) };
    const prev = D[(wd + 6) % 7].find(([, b]) => b > 1440 && t + 1440 < b);
    const cur = D[wd].find(([a, b]) => a <= t && t < b);
    if (prev || cur) return { open: true, until: hmOf((cur || prev)[1]), allDay: false, dayOff: false, ny: ny(0) };
    for (let k = 0; k <= 7; k++) {
      const next = D[(wd + k) % 7].filter(([a]) => k > 0 || a > t).sort((x, y) => x[0] - y[0])[0];
      if (next) return { open: false, opens: hmOf(next[0]), inDays: k, dayOff: !D[wd].length, ny: ny(0), nyOpen: ny(k) };
    }
    return { open: false, opens: '', inDays: -1, dayOff: true };
  }
  /* Выходной в этот день (ГГГГ-ММ-ДД): часы известны, а интервалов нет */
  function closedOn(p, ymdStr) {
    const D = p && ohDays(p.oh), dt = parseYmd(ymdStr);
    return !!(D && dt && !D[dt.getDay()].length);
  }
  /* «Открыто до 02:00» / «Закрыто, откроется в 11:00» / «Сегодня выходной, откроется завтра в 10:00»; без часов — ''.
     В праздники — «Обычно до 02:00» / «Обычно закрыто, откроется в 11:00»; накануне — «Закрыто, обычно откроется завтра в 11:00» */
  function openText(st) {
    if (!st) return '';
    if (st.open) return st.allDay ? 'Открыто круглосуточно' : `${st.ny ? 'Обычно' : 'Открыто'} до ${st.until}`;
    if (!st.opens) return 'Закрыто';
    const when = st.inDays === 0 ? `в ${st.opens}` : st.inDays === 1 ? `завтра в ${st.opens}` : `через ${st.inDays} дн. в ${st.opens}`;
    return (st.ny ? 'Обычно закрыто' : st.dayOff ? 'Сегодня выходной' : 'Закрыто') + (st.nyOpen && !st.ny ? ', обычно откроется ' : ', откроется ') + when;
  }

  /* ---------- бронь (A8) ---------- */
  /* Где бронировать в плане: первое место с едой или баром, у которого есть телефон или сайт; иначе первое с телефоном */
  function bookStop(stops) {
    const list = (stops || []).filter(Boolean);
    const eat = p => ['food', 'bar'].includes(catOf(p));
    return list.find(p => eat(p) && (p.tel || p.site)) || list.find(p => p.tel || p.site) || list.find(eat) || null;
  }
  /* Во сколько прийти на остановку плана: начало + время на предыдущих остановках и дорогу (как в «Успеть домой»), до 15 мин */
  function arriveMin(stops, stop, start) {
    const i = (stops || []).indexOf(stop);
    let t = toMin(start);
    for (let k = 0; k < i; k++) t += (STAY[catOf(stops[k])] || 90) + walkMin(stops[k], stops[k + 1]);
    return Math.round(t / 15) * 15;
  }
  function arriveAt(stops, stop, start) {
    if ((stops || []).indexOf(stop) <= 0 || !/^\d{1,2}:\d{2}$/.test(start || '')) return start || '';
    return hmOf(arriveMin(stops, stop, start));
  }
  /* То же с датой: после полуночи — следующий день. → { day: 'ГГГГ-ММ-ДД', time } */
  function arriveWhen(stops, stop, start, day) {
    if ((stops || []).indexOf(stop) <= 0 || !/^\d{1,2}:\d{2}$/.test(start || '')) return { day, time: start || '' };
    const t = arriveMin(stops, stop, start), d = parseYmd(day);
    return { day: d && t >= 1440 ? ymd(addDays(d, Math.floor(t / 1440))) : day, time: hmOf(t) };
  }
  /* «Здравствуйте! Хотим стол на 6 человек на пт, 24 октября, в 20:00. Имя — Аня» */
  function bookText(o) {
    o = o || {};
    const n = Math.max(0, Math.min(99, Math.round(+o.n) || 0));   // 0 — число не знаем, не выдумываем
    const d = parseYmd(o.day);
    const WD = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'], MON = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
    const when = d ? ` на ${WD[d.getDay()]}, ${d.getDate()} ${MON[d.getMonth()]}` : '';
    const ppl = !n ? '' : n === 2 ? ' на двоих' : ` на ${n} ${n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? 'человека' : 'человек'}`;
    return `Здравствуйте! Хотим забронировать стол${ppl}${when}${o.time ? ', в ' + o.time : ''}.${o.name ? ' Имя — ' + o.name + '.' : ''}`;
  }
  const telHref = t => (/^\+7\d{10}$/.test(t || '') ? 'tel:' + t : '');
  const telText = t => (/^\+7(\d{3})(\d{3})(\d{2})(\d{2})$/.test(t || '') ? t.replace(/^\+7(\d{3})(\d{3})(\d{2})(\d{2})$/, '+7 $1 $2-$3-$4') : '');

  /* Сколько осталось до срока: «45 мин», «2 ч 10 мин», «3 дн 4 ч» */
  function leftText(ms) {
    const min = Math.max(1, Math.ceil(ms / 60000)), h = Math.floor(min / 60), d = Math.floor(h / 24);
    if (d) return d + ' дн' + (h % 24 ? ' ' + (h % 24) + ' ч' : '');
    return [h ? h + ' ч' : '', min % 60 ? (min % 60) + ' мин' : ''].filter(Boolean).join(' ');
  }

  /* ---------- даты ---------- */
  const pad = n => String(n).padStart(2, '0');
  const ymd = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  function parseYmd(s) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || '');
    return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null;
  }
  const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
  function listDates(cfg) {
    cfg = cfg || {};
    // «сегодня» — по Москве: свидание в Москве, а телефон может жить в другом часовом поясе
    const today = parseYmd(todayMsk());
    const last = addDays(today, 366);   // дальше года календарь не строим: ссылка с 3026 годом подвешивала вкладку, с 9999 — ломала конструктор
    let out = [];
    if (cfg.mode === 'list') {
      out = (Array.isArray(cfg.list) ? cfg.list : []).slice(0, 120).map(parseYmd);
    } else {
      let start = parseYmd(cfg.start) || addDays(today, 1);
      if (start < today) start = today;
      const skip = (cfg.skipWeekdays || []).map(Number);
      const days = Math.max(1, Math.min(90, +cfg.days || 14));
      for (let i = 0; i < days; i++) {
        const d = addDays(start, i);
        if (!skip.includes(d.getDay())) out.push(d);
      }
    }
    const uniq = Array.from(new Set(out.filter(d => d && d >= today && d <= last).map(ymd)));
    return uniq.sort();
  }
  function fmtDay(s) {
    const d = parseYmd(s);
    if (!d) return s;
    const t = new Intl.DateTimeFormat('ru-RU', { weekday: 'long', day: 'numeric', month: 'long' }).format(d);
    return t.charAt(0).toUpperCase() + t.slice(1);
  }
  const DAY0 = Date.UTC(2020, 0, 1);
  const dayNum = s => { const d = parseYmd(s); return d ? Math.round((Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) - DAY0) / 864e5) : -1; };
  const numDay = n => { const d = new Date(DAY0 + n * 864e5); return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate()); };
  const toMin = t => { const [h, m] = String(t || '0:0').split(':').map(Number); return (h || 0) * 60 + (m || 0); };
  const fromMin = m => pad(Math.floor(m / 60) % 24) + ':' + pad(m % 60);

  /* ---------- отправка ответов ----------
     Токена на сайте нет: текст уходит посреднику (Google Apps Script),
     он пересылает его в Telegram. text/plain — чтобы браузер не делал preflight. */
  /* Ответ посредника как есть: { ok, error? }; error: 'net' — нет связи, 'rate' — слишком часто, 'key' — ключ не подошёл */
  async function relayCall(url, body) {
    if (!url) return { ok: false, error: 'off' };
    let r;
    try { r = await fetch(url, { method: 'POST', body: JSON.stringify(body) }); } catch (e) { return { ok: false, error: 'net' }; }
    try {
      const j = await r.json();
      return j && typeof j === 'object' ? j : { ok: false, error: 'busy' };
    } catch (e) {
      // вместо JSON — страница ошибки (лимит Apps Script, сбой): связь есть, сервер перегружен
      return { ok: false, error: 'busy' };
    }
  }
  /* id — хэш приглашения, c — отпечаток секрета создателя из ссылки: посредник пересылает ответ,
     только если приглашение зарегистрировал его создатель (знает секрет s, у которого этот отпечаток) */
  const relaySend = (url, text, id, c) => relayCall(url, { text, id: id || '', c: c || '' }).then(j => !!j.ok);
  /* Пустой ids — просто проверка ключа */
  const relayRegister = (url, key, ids, s) => relayCall(url, { action: 'register', key, s: s || '', ids });
  const relayTest = (url, key) => relayCall(url, { action: 'test', key });

  /* ---------- короткие ссылки ----------
     В чат не должны уходить километровые ссылки. По очереди пробуем:
     1) свой сервер (config.js → api.url, assets/api.js): ссылка вида …/go.html#s=Ab3cD9e — данные остаются у нас;
     2) свой сокращатель в посреднике (config.js → telegram.relayUrl, action 'short'): тоже …/go.html#s=…;
     3) clck.ru (сокращатель Яндекса), если он отвечает браузеру, — только для самих приглашений: ответы и голоса ему не отдаём;
     4) если ничего не вышло — исходная ссылка. Результат запоминается на время сессии.
     Каждый способ ждём ограниченное время и обрываем запрос, чтобы он не досылался в фоне. */
  const SHORT_CACHE = 'kuda-short';
  const sitePath = file => new URL(file, location.href).href.split('#')[0].split('?')[0];
  function timed(f, ms) {
    const ctl = typeof AbortController === 'function' ? new AbortController() : null;
    let t = 0;
    const stop = new Promise((_, rej) => { t = setTimeout(() => { if (ctl) ctl.abort(); rej(new Error('timeout')); }, ms); });
    return Promise.race([f(ctl ? ctl.signal : undefined), stop]).then(v => { clearTimeout(t); return v; }, e => { clearTimeout(t); throw e; });
  }
  async function shortLink(url) {
    if (!url || url.length < 60) return url;
    let cache = {};
    try { cache = JSON.parse(sessionStorage.getItem(SHORT_CACHE) || '{}'); } catch (e) { /* ок */ }
    if (cache[url]) return cache[url];
    const cfg = (window.DATE_CONFIG || {}).telegram || {};
    const api = window.KudaAPI;
    const tries = [];
    // сервер только что не ответил (например, страница сама спросила его секунду назад) — не ждём его второй раз
    if (api && api.on && typeof api.short === 'function' && !/^(net|timeout)$/.test(api.lastError || '')) tries.push([async () => {
      const code = await api.short(url);   // свой таймаут у api.js; ошибка — null
      if (typeof code !== 'string' || !/^[A-Za-z0-9]{4,16}$/.test(code)) throw new Error('api');
      return sitePath('go.html') + '#s=' + code;
    }, 6000]);
    // Apps Script просыпается долго — ждём его дольше
    if (cfg.relayUrl) tries.push([async signal => {
      const r = await fetch(cfg.relayUrl, { method: 'POST', body: JSON.stringify({ action: 'short', url }), signal });
      const j = await r.json();
      if (!j.ok || !/^[A-Za-z0-9_-]{1,16}$/.test(j.id || '')) throw new Error('relay');
      return sitePath('go.html') + '#s=' + j.id;
    }, 7000]);
    // ответ (&a=: имена, место, день, записка) и голоса компании (&v=: имена, дни, станции метро) чужому сокращателю не отдаём — уйдёт полная ссылка
    if (!/[#&][av]=/.test(url)) tries.push([async signal => {
      const r = await fetch('https://clck.ru/--?url=' + encodeURIComponent(url), { signal });
      const t = (await r.text()).trim();
      if (!/^https:\/\/clck\.ru\/[A-Za-z0-9_-]+$/.test(t)) throw new Error('clck');
      return t;
    }, 3500]);
    for (const [f, ms] of tries) {
      try {
        const short = await timed(f, ms);
        cache[url] = short;
        try { sessionStorage.setItem(SHORT_CACHE, JSON.stringify(cache)); } catch (e) { /* ок */ }
        return short;
      } catch (e) { /* следующий способ */ }
    }
    cache[url] = url;   // не получилось — не ждём сервисы повторно в этой сессии
    try { sessionStorage.setItem(SHORT_CACHE, JSON.stringify(cache)); } catch (e) { /* ок */ }
    return url;
  }
  /* Короткая ссылка на маршрут плана из подборки: go.html#r=<id плана> сама откроет Яндекс Карты */
  const goRoute = planId => sitePath('go.html') + '#r=' + encodeURIComponent(planId);

  /* ---------- режимы ---------- */
  const MODES = {
    date: { label: 'Свидание', emoji: '💕', theme: 'pink', acc: '', group: false },
    guys: {
      // в переключателе — «Друзья»: компания бывает любой, а не только «пацаны» (тексты по умолчанию — тоже про компанию: смешанные компании спотыкались о «собирает пацанов»)
      label: 'Друзья', emoji: '🍻', theme: 'sport', acc: 'shades', group: true,
      title: 'Пятница с друзьями',
      greeting: 'Йо! Я {cat}, и у меня срочное донесение: {me} собирает компанию — «{title}». Но сначала разминка!',
      question: 'Погнали? Ты с нами?', yes: 'Я в деле', no: 'Не смогу',
      catchTitle: 'Собери всё для вечера', good: ['🍕', '🎱', '🎳', '🏆', '🔥'], gold: '👑', bad: '🧦',
      done: 'Кидай ссылку в общий чат — пусть тоже отметятся.',
    },
    girls: {
      label: 'Подружки', emoji: '💅', theme: 'lavender', acc: 'bow', group: true,
      title: 'Девичник',
      greeting: 'Привет! Я {cat} 🎀 {me} собирает девочек — «{title}». Но сначала маленькая игра!',
      question: 'Девочки, собираемся? Ты с нами?', yes: 'Конечно!', no: 'Не смогу',
      catchTitle: 'Собери всё для девичника', good: ['💅', '🌸', '🧁', '🎀', '☕'], gold: '💎', bad: '🧹',
      done: 'Отправь ссылку девочкам в чат, чтобы все отметились.',
    },
  };
  // только свои ключи: mode из ссылки вроде 'constructor' или '__proto__' — это не режим
  const modeOf = inv => { const m = inv && inv.mode; return typeof m === 'string' && Object.prototype.hasOwnProperty.call(MODES, m) ? m : 'date'; };

  const kuda = () => window.KUDA || { places: {}, scenarios: [], adult: [] };
  /* Закрытые места (closed: true — ставит assets/auto.js) нигде не показываем.
     Только свои ключи: ?place=constructor не должен находить Object.prototype.constructor */
  const placeById = id => {
    const P = kuda().places;
    const p = typeof id === 'string' && P && Object.prototype.hasOwnProperty.call(P, id) ? P[id] : null;
    return p && typeof p === 'object' && !p.closed ? p : null;
  };
  /* Закрывшийся вариант в старом приглашении: название из каталога есть, а звать туда уже некуда */
  const closedOpt = id => {
    const { closedPlans: C = {}, places: P } = kuda();   // closedPlans складывает auto.js, когда убирает план с закрытым местом
    if (typeof id === 'string' && Object.prototype.hasOwnProperty.call(C, id)) return C[id];
    const k = typeof id === 'string' && id.startsWith('p-') ? id.slice(2) : '', p = k && Object.prototype.hasOwnProperty.call(P, k) ? P[k] : null;
    return p && p.closed && !p.adult ? { emoji: p.emoji, title: p.name } : null;
  };
  /* «бесплатно» — только парк, набережная, бульвар: в усадьбах, оранжереях и ботсадах вход платный.
     Исключения помечены у места: free: 1 — вход свободный, free: 0 — билет (обзорные площадки, дворцовые парки) */
  const PAID_WALK = /усадьб|огород|ботаническ|оранжере|дворец|музе[йя]|зоопарк|заповедн|станци|парадн/i;
  const freeWalk = p => (p.free != null ? !!p.free : catOf(p) === 'walk' && !(p.price > 1) && !PAID_WALK.test((p.kind || '') + ' ' + (p.name || '')));
  /* Готовый план из подборки или «план» из одного места каталога: p-<id места> */
  const planById = id => {
    const s = kuda().scenarios.find(x => x.id === id);
    if (s) return s.stops.some(x => (kuda().places[x] || {}).closed) ? null : s;
    const p = typeof id === 'string' && id.startsWith('p-') ? placeById(id.slice(2)) : null;
    return p && !p.adult ? { id, mode: '', emoji: p.emoji, title: p.name, stops: [id.slice(2)], when: '', why: p.note, single: true } : null;
  };
  const planStops = plan => (plan ? plan.stops.map(placeById).filter(Boolean) : []);

  /* ---------- города ----------
     У старых данных поля city нет — это Москва. Петербург: места spb-…, планы spb-d-/spb-g-/spb-w-…, события ev-spb-…;
     матчи из sport.js несут city сами. Город интерфейса: ?city= → localStorage 'kuda-city' → Москва. */
  const CITIES = {
    msk: { id: 'msk', name: 'Москва', full: 'Москва', in: 'в Москве', gen: 'Москвы', center: [55.751, 37.618], zoom: 11, maxKm: 70,
      ya: { id: 213, slug: 'moscow' }, addr: 'Москва', seo: 'moskva', all: 'Вся Москва',
      okrs: [['center', 'Центр'], ['north', 'Север'], ['ne', 'Северо-Восток'], ['east', 'Восток'], ['se', 'Юго-Восток'], ['south', 'Юг'],
        ['sw', 'Юго-Запад'], ['west', 'Запад'], ['nw', 'Северо-Запад'], ['khimki', 'Химки и Левобережный'], ['zel', 'Зеленоград'], ['new', 'Новая Москва'], ['mo', 'Подмосковье']] },
    spb: { id: 'spb', name: 'Петербург', full: 'Санкт-Петербург', in: 'в Петербурге', gen: 'Петербурга', center: [59.939167, 30.315833], zoom: 11, maxKm: 60,
      ya: { id: 2, slug: 'saint-petersburg' }, addr: 'Санкт-Петербург', seo: 'spb', all: 'Весь Петербург',
      okrs: [['center', 'Центр'], ['petrograd', 'Петроградка'], ['vo', 'Васильевский'], ['north', 'Север'], ['nw', 'Приморский'], ['south', 'Юг'],
        ['sw', 'Юго-Запад'], ['east', 'Правый берег'], ['out', 'Пригороды']] },
  };
  const CITY_KEY = 'kuda-city';
  const SPB_ID = /^(spb-|ev-spb-|p-spb-)/;
  const isCity = c => typeof c === 'string' && Object.prototype.hasOwnProperty.call(CITIES, c);
  function city() {
    try { const q = new URLSearchParams(location.search).get('city'); if (isCity(q)) return q; } catch (e) { /* нет location */ }
    try { const s = localStorage.getItem(CITY_KEY); if (isCity(s)) return s; } catch (e) { /* приватный режим */ }
    return 'msk';
  }
  function setCity(c) {
    if (!isCity(c)) return;
    try { localStorage.setItem(CITY_KEY, c); } catch (e) { /* приватный режим */ }
  }
  const cityConf = c => CITIES[isCity(c) ? c : city()];
  /* Город места, плана, события или id; у точки без id и города — по координатам */
  function cityOf(x) {
    if (x == null) return 'msk';
    if (typeof x === 'string') {
      if (SPB_ID.test(x)) return 'spb';
      const p = placeById(x); if (p) return cityOf(p);
      const s = kuda().scenarios.find(y => y.id === x); if (s) return cityOf(s);
      const e = eventById(x); if (e) return cityOf(e);
      return 'msk';
    }
    if (isCity(x.city)) return x.city;
    if (typeof x.id === 'string' && SPB_ID.test(x.id)) return 'spb';
    if (Array.isArray(x.stops) && x.stops.length) return cityOf(String(x.stops[0]));
    if (typeof x.place === 'string' && x.place) return cityOf(x.place);
    if (Number.isFinite(x.lat) && Number.isFinite(x.lon)) return cityByPoint(x.lat, x.lon) || 'msk';
    return 'msk';
  }
  const inCity = (x, c) => cityOf(x) === (isCity(c) ? c : city());
  /* Город по точке: в пределах maxKm от центра, иначе null */
  function cityByPoint(lat, lon) {
    for (const c of Object.values(CITIES)) if (distM({ lat, lon }, { lat: c.center[0], lon: c.center[1] }) <= c.maxKm * 1000) return c.id;
    return null;
  }
  /* Раздел каталога: поле cat, а у старых мест — по типу места */
  const CAT_BY_KIND = [
    ['pc', /компьютерн|кибер/i],
    ['books', /книж/i], ['spa', /бан|спа|хамам|аквапарк|терм/i], ['coffee', /коф|пекар|кондитер|булоч|чайн/i],
    ['fun', /тир|боулинг|картинг|vr|квест|скалодром|падел|стендап|бильярд|караоке|аттракц|развлеч|теплоход|студи|мастер|арт-вечер|танц|стадион|петанк/i],
    ['culture', /музе|театр|кино|галере|планетар|концерт|дом культуры|культурн|центр|искусств|лекторий|архитектур/i],
    ['walk', /парк|сад|набереж|усадьб|заповедник|смотров|квартал|дизайн-завод|креатив/i],
    ['bar', /бар|паб|лаунж|винотек|крафт/i],
  ];
  const catOf = p => (p && (p.cat || p.c)) || ((CAT_BY_KIND.find(([, rx]) => rx.test((p && p.kind) || '')) || ['food'])[0]);
  /* ---------- подсказки к местам и планам: «красиво осенью», «для первого свидания»… ----------
     Часть подсказок выводится из данных (тип места, цена, Michelin), часть задана руками в поле hint. */
  const HINTS = {
    halloween: ['🎃', 'Тематично на Хэллоуин', 'Хэллоуин'],
    autumn: ['🍂', 'Красиво осенью', 'Осень'],
    newyear: ['🎄', 'Новогоднее настроение', 'Новый год'],
    first:['💘', 'Для первого свидания', 'Первое свидание'],
    michelin: ['⭐', 'Гид Michelin 2021', 'Michelin'],
    view: ['🏙️', 'С видом', 'С видом'],
    scenic: ['🌅', 'Живописно', 'Живописно'],
    rain: ['☔', 'Если дождь', 'Если дождь'],
    company: ['👯', 'Для компании', 'Компанией'],
    night: ['🌙', 'Работает круглосуточно', '24/7'],
    budget: ['💸', 'Недорого', 'Недорого'],
    photo: ['📸', 'Красиво на фото', 'Для фото'],
  };
  const HINT_ORDER = Object.keys(HINTS);
  const HRX = {
    nature: /парк|сад|усадьб|лес|заповедник|заказник|ботаническ|дендр|пруд|бульвар|бор\b|пойм|овраг|холм|чаша|долин|роща/i,
    view: /панорам|смотров|этаж|на крыше|крыш|высот|с видом|вид на /i,
    indoor: /компьютерн|музе|театр|галере|кино|выстав|аквапарк|бан[ия]|спа\b|хамам|боулинг|квест|бильярд|планетар|цирк|библиотек|книжн|лекторий|концерт|караоке|тир|vr|скалодром|мастерск|студи|бункер|дворец|культурн|ужин-спектакль|ужин-шоу|оранжере|стендап/i,
    company: /караоке|бар\b|бар |паб|бильярд|квест|картинг|боулинг|тир|стендап|клуб|бани|баня|vr|раки|фудхолл|фудмолл|кластер|теплоход|гастробар/i,
    walk: /парк|сад|набереж|улица|бульвар|мост|площадь|квартал|пруд|усадьб|лес|заказник|заповедник|некрополь|ансамбль|монастыр|озеро|акведук|бор\b/i,
  };
  /* ---------- московское время и сезоны ----------
     Москва живёт по UTC+3 без перехода на летнее время, поэтому дату считаем сдвигом, без Intl:
     поля getUTC*() у mskDate() — московские. */
  const MSK_MS = 3 * 3600e3;
  const mskDate = d => new Date((d == null ? Date.now() : +d) + MSK_MS);
  /* Сегодня по Москве: 'YYYY-MM-DD' (d — необязательная дата, для проверок) */
  const todayMsk = d => { const x = mskDate(d); return x.getUTCFullYear() + '-' + pad(x.getUTCMonth() + 1) + '-' + pad(x.getUTCDate()); };
  const mskMD = d => { const x = mskDate(d); return [x.getUTCMonth() + 1, x.getUTCDate()]; };
  /* Сезон: зима — декабрь–февраль, весна — март–май, лето — июнь–август, осень — сентябрь–ноябрь */
  const SEASONS = ['winter', 'winter', 'spring', 'spring', 'spring', 'summer', 'summer', 'summer', 'autumn', 'autumn', 'autumn', 'winter'];
  const seasonNow = d => SEASONS[mskMD(d)[0] - 1];
  /* План (или место) с полем season: ['winter', …] показываем в каталоге только в свой сезон; без поля — круглый год.
     По прямой ссылке и в приглашениях такой план всё равно открывается. */
  const seasonOk = (x, d) => !x || !Array.isArray(x.season) || !x.season.length || x.season.includes(seasonNow(d));
  /* Сезонные подсказки живут только в свой срок (по Москве): 🎃 — с 1 октября по 1 ноября,
     🎄 — с 1 декабря по 10 января, 🍂 — с сентября по ноябрь. Вне срока их нет ни в фильтрах, ни на карточках. */
  const HINT_WHEN = {
    halloween: (m, day) => m === 10 || (m === 11 && day === 1),
    newyear: (m, day) => m === 12 || (m === 1 && day <= 10),
    autumn: m => m >= 9 && m <= 11,
  };
  const hintLive = (k, d) => !HINT_WHEN[k] || HINT_WHEN[k].apply(null, mskMD(d));
  const HINT_CACHE = new WeakMap();
  const placeHints = p => placeHintsAll(p).filter(k => hintLive(k));
  function placeHintsAll(p) {
    if (!p) return [];
    if (HINT_CACHE.has(p)) return HINT_CACHE.get(p);
    const h = new Set(p.hint || []);
    const txt = p.kind + ' ' + (p.note || '');
    if (p.mich) h.add('michelin');
    if (HRX.view.test(txt)) h.add('view');
    const walk = p.cat === 'walk' || HRX.walk.test(p.kind);
    if (walk) h.add('scenic');
    if (HRX.nature.test(p.kind) || (walk && HRX.nature.test(p.name))) h.add('autumn');
    if (!walk && HRX.indoor.test(p.kind)) h.add('rain');
    if (HRX.company.test(p.kind)) h.add('company');
    if ((p.price || 1) <= 1) h.add('budget');
    const out = HINT_ORDER.filter(k => h.has(k));
    HINT_CACHE.set(p, out);
    return out;
  }
  function planHints(plan) {
    if (!plan) return [];
    const st = planStops(plan);
    if (!st.length) return [];
    const per = st.map(placeHints), h = new Set();
    (plan.tags || []).concat(plan.hint || []).forEach(t => { if (HINTS[t]) h.add(t); });
    per.forEach(a => a.forEach(x => { if (['halloween', 'newyear', 'michelin', 'view', 'autumn', 'first', 'scenic', 'company', 'photo'].includes(x)) h.add(x); }));
    if (per.every(a => a.includes('rain'))) h.add('rain');
    const top = Math.max(...st.map(p => p.price || 1));
    if (top <= 1) h.add('budget');
    if (plan.mode && plan.mode !== 'date') h.delete('first');
    return HINT_ORDER.filter(k => h.has(k) && hintLive(k));
  }
  /* Сезонные подсказки, которые сейчас в сроке (их поднимаем наверх): 'halloween', 'newyear', 'autumn' */
  const seasonHints = d => Object.keys(HINT_WHEN).filter(k => hintLive(k, d));
  /* form: 'icon' — только эмодзи, 'short' — короткая подпись, по умолчанию — полная */
  /* Эмодзи в HINTS — для бота; на сайте подсказка — только слова (эмодзи не иконки) */

  /* ---------- афиша: события из assets/events.js и assets/auto.js (window.KUDA_EVENTS) ----------
     Даты — строки 'YYYY-MM-DD' по Москве. Прошедшие события (end раньше сегодняшнего дня) в списки не попадают,
     но eventById находит и их — чтобы старые приглашения на событие открывались. Находит и по прежнему id из поля aka
     (футбольные матчи переехали из events.js в sport.js с новыми id, у перенесённого матча меняется дата в id). */
  const RX_YMD = /^\d{4}-\d{2}-\d{2}$/;
  const evAll = () => (Array.isArray(window.KUDA_EVENTS) ? window.KUDA_EVENTS : []).filter(e => e && e.id && e.title && RX_YMD.test(e.start || ''));
  const evEnd = ev => (RX_YMD.test(ev.end || '') && ev.end >= ev.start ? ev.end : ev.start);
  const eventById = id => {
    if (!id) return null;
    const all = evAll();
    return all.find(e => e.id === id) || all.find(e => Array.isArray(e.aka) && e.aka.includes(id)) || null;
  };
  const EV_MAX_DAYS = 90;   // у долгих выставок — не больше 90 дней вперёд, как в listDates
  /* Дни события начиная с сегодняшнего (или from): явные dates либо каждый день от start до end */
  function eventDays(ev, from) {
    if (!ev || !RX_YMD.test(ev.start || '')) return [];
    const first = from && RX_YMD.test(from) && from > todayMsk() ? from : todayMsk(), end = evEnd(ev);
    if (Array.isArray(ev.dates) && ev.dates.length) {
      return Array.from(new Set(ev.dates.filter(d => RX_YMD.test(d) && d >= first && d >= ev.start && d <= end))).sort().slice(0, EV_MAX_DAYS);
    }
    const out = [];
    for (let n = Math.max(dayNum(ev.start), dayNum(first)), last = dayNum(end); n <= last && out.length < EV_MAX_DAYS; n++) out.push(numDay(n));
    return out;
  }
  /* Ближайшие события: { from, to: 'YYYY-MM-DD', mode: 'date'|'guys'|'girls' } → по ближайшей дате, затем по времени */
  function events(o) {
    o = o || {};
    const to = RX_YMD.test(o.to || '') ? o.to : '';
    const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
    return evAll().map(ev => {
      if (o.mode && Array.isArray(ev.fit) && ev.fit.length && !ev.fit.includes(o.mode)) return null;
      const day = eventDays(ev, o.from)[0];
      return day && (!to || day <= to) ? [ev, day] : null;
    }).filter(Boolean)
      .sort((a, b) => cmp(a[1], b[1]) || cmp(a[0].time || '99', b[0].time || '99') || String(a[0].title).localeCompare(String(b[0].title), 'ru'))
      .map(x => x[0]);
  }

  /* Фото места из assets/photos.js: { s: большое, t: превью, a: автор, l: лицензия, u: страница файла, src?: источник (без него — Wikimedia Commons) } */
  const photo = p => (p && p.ph) || null;
  /* все снимки места: главное фото и галерея (assets/gallery.js) */
  const photos = p => (p && p.ph ? [p.ph, ...(p.gal || [])] : []);
  const planPhoto = plan => planStops(plan).map(photo).find(Boolean) || null;
  /* фото события — снимок площадки: места из каталога или самой площадки (assets/photos.js, ключ «@площадка»); афиши — чужие, их не берём */
  const evPhoto = e => { const p = e && e.place ? placeById(e.place) : null; return (p && !p.closed && photo(p)) || (e && e.ph) || null; };
  /* Подпись автора без лишнего: ссылки на соцсети и каналы, просьбы «подписывайте так-то» и хвосты длиннее 60 знаков убираем */
  const SOC = '(?:telegram|телеграм|t\\.me|tg:|instagram|инстаграм|vk\\.com|вконтакте|youtube)';
  const RX_SOC_BOX = new RegExp('\\s*[([][^)\\]]*' + SOC + '[^)\\]]*[)\\]]', 'gi');   // «(Telegram: канал)» целиком
  const RX_SOC_TAIL = new RegExp('(^|\\s)' + SOC + '(?![A-Za-zА-Яа-яЁё0-9_]).*$', 'i');      // «Telegram: …» до конца строки
  function cleanAuthor(a) {
    const t = String(a || '').replace(/\s+/g, ' ').trim().replace(RX_SOC_BOX, '').replace(RX_SOC_TAIL, '')
      .replace(/\s*(?:Используя|Using|При использовании|Please credit|Credit:).*$/i, '').replace(/[\s,;:–—(-]+$/, '').trim();
    return t.length > 60 ? t.slice(0, 57).replace(/\s+\S*$/, '') + '…' : t;
  }
  /* Ссылка на страницу файла — только https (данные приходят и из автоматического каталога) */
  const photoCredit = ph => {
    if (!ph) return '';
    // источник: Commons (без src), Flickr или «сайт места» — тогда автор = домен сайта, ссылка — на сам сайт
    // ссылка уже ведёт на страницу файла или сайт места — словами источник не повторяем
    const src = esc(ph.src || 'Wikimedia Commons');
    const who = esc(cleanAuthor(ph.a) || 'автор на ' + (ph.src ? ph.src : 'Commons'));
    return `Фото${ph.b ? ' здания' : ''}: ${/^https:\/\//i.test(ph.u || '') ? `<a href="${esc(ph.u)}" target="_blank" rel="noopener">${who}</a>` : who}${ph.l ? `, <span style="white-space:nowrap">${esc(ph.l)}</span>` : ''}${/^https:/i.test(ph.u || '') && (!ph.src || ph.src === 'сайт места' || ph.src === ph.a) ? '' : ', ' + src}`;
  };
  function distM(a, b) {
    const R = 6371000, toR = x => x * Math.PI / 180;
    const dLat = toR(b.lat - a.lat), dLon = toR(b.lon - a.lon);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(toR(a.lat)) * Math.cos(toR(b.lat)) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  }
  const walkMin = (a, b) => Math.max(1, Math.round(distM(a, b) * 1.3 / 75));

  /* ---------- «Успеть домой»: последний вход в метро и разводка мостов Петербурга ----------
     Всё «около»: станции закрывают вход в разное время, мосты разводят по графику СПб ГБУ «Мостотрест» на 2026 год
     (навигация по Неве и Малой Неве — 10.04–30.11, по Большой Невке — 20.04–15.11; в ночи после 1 и 9 мая, 12 июня
     и 4 ноября мосты не разводят). Перед навигацией 2027 года сверить с официальным графиком. */
  const LAST_METRO = { msk: '01:00', spb: '00:00' };
  const BRIDGES = {
    season: { neva: ['04-10', '11-30'], nevka: ['04-20', '11-15'] },
    skip: ['05-01', '05-09', '06-12', '11-04'],   // вечер, после которого мосты не разводят
    list: [
      { name: 'Дворцовый', banks: ['center', 'vo'], water: 'neva', open: [['01:10', '02:50'], ['03:10', '04:55']] },
      { name: 'Благовещенский', banks: ['center', 'vo'], water: 'neva', open: [['01:25', '02:45'], ['03:10', '05:00']] },
      { name: 'Троицкий', banks: ['center', 'petrograd'], water: 'neva', open: [['01:20', '04:50']] },
      { name: 'Литейный', banks: ['center', 'north'], water: 'neva', open: [['01:40', '04:45']] },
      { name: 'Большеохтинский', banks: ['center', 'east'], water: 'neva', open: [['02:00', '05:00']] },
      { name: 'Володарский', banks: ['center', 'east'], water: 'neva', open: [['02:00', '03:45'], ['04:15', '05:45']] },
      { name: 'Александра Невского', banks: ['center', 'east'], water: 'neva', open: [['02:20', '05:10']] },
      { name: 'Биржевой', banks: ['vo', 'petrograd'], water: 'neva', open: [['02:00', '02:55'], ['03:35', '04:55']] },
      { name: 'Тучков', banks: ['vo', 'petrograd'], water: 'neva', open: [['02:00', '02:55'], ['03:35', '04:55']] },
      { name: 'Сампсониевский', banks: ['petrograd', 'north'], water: 'nevka', open: [['02:10', '02:45'], ['03:20', '04:25']] },
      { name: 'Гренадерский', banks: ['petrograd', 'north'], water: 'nevka', open: [['02:45', '03:45']] },
      { name: 'Кантемировский', banks: ['petrograd', 'north'], water: 'nevka', open: [['02:45', '03:45']] },
    ],
  };
  const BANK_NAME = { center: 'центр', vo: 'Васильевский', petrograd: 'Петроградку', north: 'Выборгскую сторону', east: 'правый берег' };
  const BANK_FROM = { center: 'из центра', vo: 'с Васильевского', petrograd: 'с Петроградки', north: 'с Выборгской стороны', east: 'с правого берега' };
  /* Берег по району места: Васильевский, Петроградка, север (Выборгская сторона и Приморский), правый берег, остальное — центр */
  const bankOf = p => !p || p.okr === 'out' ? null : p.okr === 'vo' ? 'vo' : p.okr === 'petrograd' ? 'petrograd'
    : p.okr === 'north' || p.okr === 'nw' ? 'north' : p.okr === 'east' ? 'east' : 'center';
  /* Минуты от полудня: 23:30 → 690, 01:10 → 790 — так ночь не перескакивает через ноль */
  const nightMin = t => { const m = toMin(t); return m < 12 * 60 ? m + 24 * 60 - 12 * 60 : m - 12 * 60; };
  const clock = m => { const x = ((m + 12 * 60) % (24 * 60) + 24 * 60) % (24 * 60); return Math.floor(x / 60) + ':' + pad(x % 60); };
  /* Сколько обычно длится остановка, минут */
  const STAY = { culture: 90, food: 90, bar: 120, walk: 60, coffee: 45, fun: 90, spa: 150, pc: 120, books: 40 };
  const START = { 'закат': '18:30', 'вечер': '19:00', 'ночь': '22:00' };
  /* Мосты, разведённые в эту ночь (по дате вечера 'YYYY-MM-DD'), — с учётом навигации и праздничных ночей */
  function bridgesTonight(day) {
    const md = String(day || todayMsk()).slice(5);
    if (BRIDGES.skip.includes(md)) return [];
    return BRIDGES.list.filter(b => { const [a, z] = BRIDGES.season[b.water]; return md >= a && md <= z; });
  }
  /* Путь по берегам: прямые мосты, а если их нет — через Петроградку или центр */
  function hops(a, b) {
    const direct = x => (y => bridgesTonight.cache.filter(r => r.banks.includes(x) && r.banks.includes(y)));
    const d = direct(a)(b);
    if (d.length) return [[a, b, d]];
    for (const via of ['petrograd', 'center']) {
      const h1 = direct(a)(via), h2 = direct(via)(b);
      if (via !== a && via !== b && h1.length && h2.length) return [[a, via, h1], [via, b, h2]];
    }
    return [];
  }
  /* Предупреждения «успеть домой» для плана: stops — места по порядку, start — 'HH:MM' (или по when), day — дата вечера.
     [{ kind: 'metro' | 'bridge', text }] — пусто, если до закрытия метро и разводки далеко */
  function homeRisk(stops, start, day, c, when) {
    stops = (stops || []).filter(Boolean);
    if (!stops.length) return [];
    c = isCity(c) ? c : cityOf(stops[0]);
    const t0 = start || START[when];
    if (!t0) return [];
    // когда освобождаемся с каждой остановки (минуты от полудня)
    let t = nightMin(t0);
    const ends = stops.map((p, i) => { if (i) t += walkMin(stops[i - 1], p); t += STAY[catOf(p)] || 90; return t; });
    const out = [];
    const last = nightMin(LAST_METRO[c] || '00:00');
    if (ends[ends.length - 1] >= last - 45) out.push({ kind: 'metro', text: `🚇 Вход в метро — примерно до ${LAST_METRO[c].replace(/^0/, '')}. План закончится около ${clock(ends[ends.length - 1])}` });
    if (c !== 'spb') return out;
    bridgesTonight.cache = bridgesTonight(day);
    if (!bridgesTonight.cache.length) return out;
    const firstRaise = list => list.map(b => ({ b, m: nightMin(b.open[0][0]) })).sort((x, y) => x.m - y.m);
    const warn = (from, to, at) => {
      for (const [a, b, list] of hops(from, to)) {
        const r = firstRaise(list);
        if (at >= r[0].m - 20) {
          const names = r.slice(0, 2).map((x, i) => (i ? x.b.name + ' — около ' : x.b.name + ' разводят около ') + x.b.open[0][0].replace(/^0/, '')).join(', ');
          out.push({ kind: 'bridge', text: `🌉 ${names}: ${BANK_FROM[a]} на ${BANK_NAME[b]} — до ${clock(r[0].m - 10)}` });
          return true;
        }
      }
      return false;
    };
    // переходы внутри плана
    for (let i = 1; i < stops.length; i++) {
      const a = bankOf(stops[i - 1]), b = bankOf(stops[i]);
      if (a && b && a !== b && warn(a, b, ends[i - 1])) return out;
    }
    // домой: если план закончится на острове или на другом берегу — подсказка про мосты в центр
    const b = bankOf(stops[stops.length - 1]);
    if (b && b !== 'center') warn(b, 'center', ends[ends.length - 1]);
    return out;
  }
  /* «Мосты сегодня: первым разводят Дворцовый — около 1:10» (null — мосты не разводят) */
  function bridgesToday(day) {
    const list = bridgesTonight(day).map(b => ({ b, m: nightMin(b.open[0][0]) })).sort((x, y) => x.m - y.m);
    return list.length ? { first: list[0].b.name, at: list[0].b.open[0][0].replace(/^0/, ''), n: list.length } : null;
  }
  // в рублях, а не «₽₽» (фокус-группа: «скажи честно, сколько»); на человека, как в places.js
  const PRICE_RUB = ['', 'до 1500 ₽', '1500–3000 ₽', 'от 3000 ₽'];
  const priceText = n => PRICE_RUB[Math.max(1, Math.min(3, n || 1))];
  /* Что значат ₽ — подсказка к значку цены (как в places.js) */
  const PRICE_HINT = ['', 'до ~1 500 ₽ на человека', '~1 500–3 000 ₽ на человека', 'от ~3 000 ₽ на человека'];
  const priceHint = n => PRICE_HINT[Math.max(1, Math.min(3, n || 1))];
  /* Подпись станции: «м. Арбатская»; у мест в Подмосковье, где метро далеко, — МЦД или электричка:
     «Переделкино (МЦД-4)», «Мытищи (ж/д)» → «ж/д Мытищи» */
  const isMetro = m => !!m && !/\((ж\/д|МЦД[^)]*)\)$/.test(m);
  const metroText = m => !m ? '' : /\(ж\/д\)$/.test(m) ? 'ж/д ' + m.replace(/\s*\(ж\/д\)$/, '') : isMetro(m) ? 'м. ' + m : m;
  /* Регион Яндекс Карт — по городу самого места (у приглашения своего «города интерфейса» нет) */
  const yaBase = c => { const y = CITIES[c].ya; return `https://yandex.ru/maps/${y.id}/${y.slug}/`; };
  const mapUrl = p => yaBase(cityOf(p)) + '?text=' + encodeURIComponent(p.name + ', ' + p.addr);
  /* Точка маршрута: адрес с номером дома — текстом (Яндекс находит тот же дом, что и ссылка на место),
     парки, набережные и адреса без номера — координатами */
  const MO_CITY = /^(Химки|Красногорск|Мытищи|Королёв|Балашиха|Люберцы|Реутов|Одинцово|Долгопрудный|Котельники|Видное|Лобня|Дзержинский|Лыткарино|Подольск|Щёлково|Пушкино|Ивантеевка|Фрязино|Домодедово|Жуковский|Раменское|Истра|Дмитров|Звенигород|Апрелевка|Наро-Фоминск|Сергиев Посад|Электросталь|Ногинск|Солнечногорск|Ступино|Чехов|Серпухов|Коломна|Клин|Голицыно|Нахабино|Мытищинский|Красногорский)(?=[,\s])/;
  function routePt(p) {
    const a = String(p.addr || '').replace(/\s*\([^)]*\)/g, '').trim();
    if (cityOf(p) === 'spb') {
      // пригороды пишем с городом в начале адреса («Пушкин, Садовая ул., 7») — им префикс Петербурга не мешает
      if (/\d/.test(a) && !/^(у|рядом|напротив)\s/i.test(a) && !/(^|, )Санкт-Петербург(,|$)/.test(a)) return encodeURIComponent('Санкт-Петербург, ' + a);
      return p.lat.toFixed(6) + ',' + p.lon.toFixed(6);
    }
    if (/\d/.test(a) && !/^(у|рядом|напротив)\s/i.test(a) && !/(^|, )Москва(,|$)/.test(a)) {
      // города области: иначе Яндекс найдёт одноимённую улицу в Москве (Комсомольский просп. в Люберцах и в Хамовниках)
      const city = /^Московская обл/.test(a) ? '' : MO_CITY.test(a) ? 'Московская область, ' : 'Москва, ';
      return encodeURIComponent(city + a);
    }
    return p.lat.toFixed(6) + ',' + p.lon.toFixed(6);
  }
  /* Маршрут: первая точка пустая — откуда ехать, человек укажет сам в Яндекс Картах,
     дальше — места плана по порядку. Общественный транспорт: короткие отрезки Яндекс сам проложит пешком */
  function routeUrl(stops) {
    return yaBase(cityOf(stops[0] || null)) + '?rtext=~' + stops.map(routePt).join('~') + '&rtt=mt';
  }

  /* ---------- Telegram-ник владельца и календарь ---------- */
  function tgUser(s) {
    const u = String(s || '').trim().replace(/^https?:\/\/(t|telegram)\.me\//i, '').replace(/^@/, '').split(/[/?#]/)[0];
    return /^[A-Za-z][A-Za-z0-9_]{3,31}$/.test(u) ? u : '';
  }
  const tgLink = (user, text) => 'https://t.me/' + user + (text ? '?text=' + encodeURIComponent(text) : '');
  /* ev: { title, day: 'YYYY-MM-DD', time?: 'HH:MM', minutes?, location?, details? }.
     Время — московское: UTC+3 без перехода на летнее время. */
  function calendarLinks(ev) {
    const stamp = ms => new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
    const [y, m, d] = ev.day.split('-').map(Number);
    let a, b, ia, ib;
    if (ev.time) {
      const t = toMin(ev.time), st = Date.UTC(y, m - 1, d, 0, t - 180);
      a = stamp(st); b = stamp(st + (ev.minutes || 180) * 60000);
      ia = 'DTSTART:' + a; ib = 'DTEND:' + b;
    } else {
      a = ev.day.replace(/-/g, ''); b = ymd(addDays(parseYmd(ev.day), 1)).replace(/-/g, '');
      ia = 'DTSTART;VALUE=DATE:' + a; ib = 'DTEND;VALUE=DATE:' + b;
    }
    const google = 'https://calendar.google.com/calendar/render?action=TEMPLATE&text=' + encodeURIComponent(ev.title) +
      '&dates=' + a + '/' + b + (ev.location ? '&location=' + encodeURIComponent(ev.location) : '') +
      (ev.details ? '&details=' + encodeURIComponent(ev.details) : '') + '&ctz=Europe/Moscow';
    const esc1 = t => String(t || '').replace(/\\/g, '\\\\').replace(/[,;]/g, x => '\\' + x).replace(/\n/g, '\\n');
    const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Kuda idem//RU', 'CALSCALE:GREGORIAN', 'BEGIN:VEVENT',
      'UID:' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8) + '@kuda-idem',
      'DTSTAMP:' + stamp(Date.now()), ia, ib, 'SUMMARY:' + esc1(ev.title)]
      .concat(ev.location ? ['LOCATION:' + esc1(ev.location)] : [], ev.details ? ['DESCRIPTION:' + esc1(ev.details)] : [],
        ['BEGIN:VALARM', 'TRIGGER:' + (Number.isInteger(ev.alarm) && ev.alarm >= 0 ? (ev.alarm ? '-PT' + ev.alarm + 'M' : 'PT0S') : '-PT2H'), 'ACTION:DISPLAY', 'DESCRIPTION:' + esc1(ev.title), 'END:VALARM', 'END:VEVENT', 'END:VCALENDAR']).join('\r\n');
    return { google, ics: URL.createObjectURL(new Blob([ics], { type: 'text/calendar;charset=utf-8' })) };
  }

  /* ---------- шторка: нижний лист поверх страницы ----------
     K.sheet(bg, box, opts) → { open(html, o) → { el, close }, close(then), isOpen() }
     ─ «Назад» в браузере и жест «назад» на телефоне закрывают шторку, а не уводят со страницы:
       при открытии — history.pushState, на popstate — закрыть;
     ─ кнопка × (aria-label «Закрыть»), Esc, нажатие на фон и жест «смахнуть вниз» тоже закрывают;
     ─ фокус уходит в шторку (на заголовок), Tab не выходит наружу, после закрытия фокус возвращается туда, откуда открыли.
     o.url — адрес открытой шторки в строке браузера (им можно поделиться), o.onClose(how) — вызов при закрытии
     ('close' | 'back') или когда содержимое заменили новым open ('replace'), o.label — подпись, если в html нет заголовка,
     o.adopt — не добавлять запись в историю, а занять текущую (она уже от шторки: «Вперёд» или перезагрузка с открытой карточкой).
     opts.onClose(how) — общий обработчик закрытия для страницы: вызывается, когда история уже вернулась назад.
     opts.onForward() — «Вперёд» (или «Назад») привёл на запись шторки, а шторка закрыта: страница может открыть её снова.
     Наши собственные шаги назад (закрытие крестиком, Esc, фоном) сюда не попадают.
     close(then): then вызовется тогда же — после этого можно прокручивать страницу и менять адрес
     (иначе браузер вернёт прокрутку, сохранённую в истории, а адрес достанется записи шторки). */
  function sheet(bg, box, opts) {
    opts = opts || {};
    const FOC = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';
    // skip — сколько наших history.back() ещё не вернулись; pend — шторку открыли, пока история возвращалась:
    // её запись добавим, когда возврат закончится (иначе она встанет не на своё место и «Назад» уведёт со страницы)
    let open = false, pushed = false, skip = 0, pend = null, back = null, own = null, waits = [], waitT = 0, drag = null, outT = 0;
    const html = document.documentElement;
    const isOurs = st => !!(st && st.kudaSheet);
    function push(url) {
      try {
        if (url) history.pushState({ kudaSheet: 1 }, '', url);
        else history.pushState({ kudaSheet: 1 }, '');
        pushed = true;
      } catch (e) { pushed = false; }
    }
    function flush() {
      clearTimeout(waitT);
      waitT = 0;
      const w = waits;
      waits = [];
      w.forEach(f => { try { f(); } catch (e) { /* ок */ } });
    }
    const call = (f, how) => { if (f) try { f(how); } catch (e) { /* ок */ } };
    const unslide = () => { clearTimeout(outT); box.style.transition = ''; box.style.transform = ''; };
    function show(content, o) {
      o = o || {};
      const prev = own;
      own = typeof o.onClose === 'function' ? o.onClose : null;
      if (open) call(prev, 'replace');
      drag = null;
      unslide();
      box.innerHTML = `<div class="sheet-bar"><span class="grab" aria-hidden="true"></span><button type="button" class="sheet-x" data-sheet-close aria-label="Закрыть">${icon('x')}</button></div>` + content;
      if (!open) {
        back = document.activeElement;
        open = true;
        pushed = false;
        pend = null;
        // сначала запись в истории (браузер запомнит прокрутку страницы), потом блокировка прокрутки
        if (skip) pend = { url: o.url || '' };
        else if (o.adopt && isOurs(history.state)) {
          try { if (o.url) history.replaceState(history.state, '', o.url); pushed = true; } catch (e) { pushed = false; }
        } else push(o.url);
        html.classList.add('sheet-lock');
        document.body.classList.add('sheet-open');
        bg.classList.remove('hidden');
      } else if (o.url) {
        if (pend) pend.url = o.url;
        else if (pushed) { try { history.replaceState({ kudaSheet: 1 }, '', o.url); } catch (e) { /* ок */ } }
      }
      box.scrollTop = 0;
      const h = box.querySelector('h1, h2, h3');
      if (h) {
        if (!h.id) h.id = (box.id || 'sheet') + '-title';
        box.setAttribute('aria-labelledby', h.id);
        box.removeAttribute('aria-label');
      } else {
        box.removeAttribute('aria-labelledby');
        box.setAttribute('aria-label', o.label || 'Карточка');
      }
      if (o.focus !== false) {
        const f = h || box.querySelector('[data-sheet-close]');
        if (f === h && !h.hasAttribute('tabindex')) h.setAttribute('tabindex', '-1');
        try { f.focus({ preventScroll: true }); } catch (e) { /* ок */ }
      }
      return { el: box, close: hide };
    }
    function finish(how) {
      if (!open) return;
      open = false;
      drag = null;
      bg.classList.add('hidden');
      unslide();
      html.classList.remove('sheet-lock');
      document.body.classList.remove('sheet-open');
      const cb = own;
      own = null;
      call(cb, how);
      // обработчик страницы — первым из ожидающих: когда история вернулась (или сразу, если записи не было)
      if (opts.onClose) waits.unshift(() => opts.onClose(how));
      const b = back;
      back = null;
      if (b && b !== document.body && b.isConnected && typeof b.focus === 'function') { try { b.focus({ preventScroll: true }); } catch (e) { /* ок */ } }
    }
    // браузер восстанавливает прокрутку записи уже после popstate: ждущих зовём следующей задачей,
    // иначе их прокрутку (к местам, к подборке, к афише) он тут же перебьёт
    const later = () => { clearTimeout(waitT); waitT = setTimeout(flush, 0); };
    // наши шаги назад закончились: шторке, открытой за это время, — своя запись; потом ждущие
    function settle() {
      skip = 0;
      if (pend && open) push(pend.url);
      pend = null;
      later();
    }
    function hide(then) {
      if (typeof then === 'function') waits.push(then);
      // шторку уже закрыли, а история ещё возвращается назад — then дождётся её вместе с остальными
      if (!open) { if (!skip) flush(); return; }
      const viaHistory = pushed && isOurs(history.state);
      pushed = false;
      pend = null;
      finish('close');
      if (viaHistory) {
        skip++;
        history.back();
        // popstate почти всегда приходит раньше; это страховка (и счётчик не залипает — иначе пропустим настоящий «Назад»)
        clearTimeout(waitT);
        waitT = setTimeout(settle, 700);
      } else if (!skip) flush();
      // иначе история ещё возвращается после прошлой шторки — ждущие дождутся её (settle)
    }
    addEventListener('popstate', () => {
      if (skip) { if (--skip === 0) settle(); return; }
      if (open) { pushed = false; pend = null; finish('back'); later(); return; }
      if (isOurs(history.state) && typeof opts.onForward === 'function') { try { opts.onForward(); } catch (e) { /* ок */ } }
    });
    bg.addEventListener('click', e => { if (e.target === bg) hide(); });
    box.addEventListener('click', e => { if (e.target.closest('[data-sheet-close]')) hide(); });
    document.addEventListener('keydown', e => {
      if (!open || e.defaultPrevented) return;
      // поверх шторки открыт другой диалог (например, фото) — он сам разбирается с клавишами
      const top = e.target && e.target.closest ? e.target.closest('[aria-modal="true"]') : null;
      if (top && top !== box) return;
      if (e.key === 'Escape' && opts.esc !== false) { e.preventDefault(); hide(); return; }
      if (e.key !== 'Tab') return;
      const f = Array.from(box.querySelectorAll(FOC)).filter(x => !x.closest('[hidden], .hidden') && x.getClientRects().length);
      if (!f.length) return;
      const a = document.activeElement, first = f[0], last = f[f.length - 1];
      if (!box.contains(a)) { e.preventDefault(); first.focus(); }
      else if (e.shiftKey && a === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && a === last) { e.preventDefault(); first.focus(); }
    });
    /* Смахнуть вниз: шторка прокручена к самому верху — тянем её пальцем; отпустили ниже порога или быстрым
       движением — закрываем, иначе она возвращается на место. Горизонтальные ленты и поля ввода не трогаем. */
    box.addEventListener('touchstart', e => {
      drag = null;
      if (!open || e.touches.length !== 1 || box.scrollTop > 0) return;
      if (e.target.closest && e.target.closest('input, textarea, select, [contenteditable="true"]')) return;
      // палец во внутреннем списке, который прокручен вниз (станции метро и т. п.), — тянем список, а не шторку
      for (let n = e.target; n && n !== box && n.nodeType === 1; n = n.parentNode) if (n.scrollTop > 0) return;
      const t = e.touches[0];
      drag = { x: t.clientX, y: t.clientY, dy: 0, t: Date.now(), on: false };
    }, { passive: true });
    box.addEventListener('touchmove', e => {
      if (!drag) return;
      const t = e.touches[0], dx = t.clientX - drag.x, dy = t.clientY - drag.y;
      if (!drag.on) {
        if (Math.abs(dx) < 4 && Math.abs(dy) < 4) return;
        if (dy <= 0 || Math.abs(dx) > dy || box.scrollTop > 0) { drag = null; return; }   // вверх или вбок — обычная прокрутка
        drag.on = true;
        box.style.transition = 'none';
      }
      drag.dy = Math.max(0, dy);
      box.style.transform = 'translateY(' + drag.dy + 'px)';
      if (e.cancelable) e.preventDefault();
    }, { passive: false });
    const endDrag = () => {
      const d = drag;
      drag = null;
      if (!d || !d.on || !open) return;
      const fast = d.dy > 40 && d.dy / Math.max(1, Date.now() - d.t) > 0.6;
      box.style.transition = 'transform .2s ease';
      if (fast || d.dy > Math.min(150, box.offsetHeight * 0.3)) {
        box.style.transform = 'translateY(100%)';
        outT = setTimeout(() => hide(), 170);
      } else {
        box.style.transform = '';
        outT = setTimeout(() => { box.style.transition = ''; }, 220);
      }
    };
    box.addEventListener('touchend', endDrag);
    box.addEventListener('touchcancel', endDrag);
    return { open: show, close: hide, isOpen: () => open, el: box };
  }

  /* ---------- котик ---------- */
  const CATS = {
    line:   { fur: '#1A1920', belly: '#1A1920', line: '#F4F1EA', inner: 'var(--accent)', stripe: 'transparent', eye: '#F4F1EA', hi: '#0F0E13', sh: '#F4F1EA' },
    ginger: { fur: '#ffb35c', belly: '#fff0dc', line: '#6b3a22', inner: '#ff9db3', stripe: '#ef8a34', eye: '#3b2230' },
    grey:   { fur: '#b8bfd3', belly: '#f4f5fb', line: '#434862', inner: '#ffadc1', stripe: '#959cb4', eye: '#2d2f45' },
    white:  { fur: '#fffaf4', belly: '#ffffff', line: '#6e5560', inner: '#ffb3c6', stripe: 'transparent', eye: '#3b2a33' },
    black:  { fur: '#433d52', belly: '#5d566e', line: '#1f1b28', inner: '#ff9db3', stripe: 'transparent', eye: '#ffd85e' },
  };
  function catVars(name) {
    const c = CATS[name] || CATS.ginger;
    return `--fur:${c.fur};--belly:${c.belly};--cat-line:${c.line};--inner:${c.inner};--stripe:${c.stripe};--eye:${c.eye};--hi:${c.hi || '#fff'};--sh:${c.sh || '#1c1b29'}`;
  }
  /* Линейные иконки интерфейса (24×24, цвет — currentColor) */
  const ICONS = {
    heart: '<path d="M12 20s-7-4.35-7-10a4 4 0 0 1 7-2.65A4 4 0 0 1 19 10c0 5.65-7 10-7 10z"/>',
    mug: '<path d="M6 5h10v13a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2z"/><path d="M16 9h2a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2h-2"/><path d="M6 9h10"/>',
    pin: '<path d="M12 21s-6-5.5-6-11a6 6 0 0 1 12 0c0 5.5-6 11-6 11z"/><circle cx="12" cy="10" r="2.2"/>',
    arrow: '<path d="M5 12h14"/><path d="M13 6l6 6-6 6"/>',
    ext: '<path d="M7 17L17 7"/><path d="M8 7h9v9"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    route: '<circle cx="6" cy="19" r="2"/><circle cx="18" cy="5" r="2"/><path d="M8 19h8.5a3.5 3.5 0 0 0 0-7h-9a3.5 3.5 0 0 1 0-7H16"/>',
    sound: '<path d="M11 5L6 9H3v6h3l5 4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M18.5 5.5a9 9 0 0 1 0 13"/>',
    mute: '<path d="M11 5L6 9H3v6h3l5 4z"/><path d="M22 9l-6 6"/><path d="M16 9l6 6"/>',
    check: '<path d="M5 12l5 5L20 7"/>',
    plus: '<path d="M12 5v14"/><path d="M5 12h14"/>',
    x: '<path d="M6 6l12 12"/><path d="M18 6L6 18"/>',
    chat: '<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.7A8 8 0 1 1 21 12z"/>',
    link: '<path d="M10 14a4 4 0 0 0 5.66 0l3-3a4 4 0 0 0-5.66-5.66l-1 1"/><path d="M14 10a4 4 0 0 0-5.66 0l-3 3a4 4 0 0 0 5.66 5.66l1-1"/>',
    calendar: '<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18"/><path d="M8 3v4"/><path d="M16 3v4"/>',
    wheel: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="2"/><path d="M12 3v7"/><path d="M12 14v7"/><path d="M3 12h7"/><path d="M14 12h7"/>',
    pen: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13 7l4 4"/>',
    redo: '<path d="M4 12a8 8 0 0 1 14-5.3L20 9"/><path d="M20 4v5h-5"/>',
    share: '<path d="M12 3v12"/><path d="M7 8l5-5 5 5"/><path d="M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6"/>',
    food: '<path d="M7 3v7a2 2 0 0 0 2 2v9"/><path d="M5 3v5"/><path d="M9 3v5"/><path d="M17 21V3c-2 1.5-3 4.5-3 7.5S15 15 17 15"/>',
    dice: '<rect x="4" y="4" width="16" height="16" rx="3.5"/><circle cx="9" cy="9" r="1.3" fill="currentColor" stroke="none"/><circle cx="15" cy="15" r="1.3" fill="currentColor" stroke="none"/><circle cx="15" cy="9" r="1.3" fill="currentColor" stroke="none"/><circle cx="9" cy="15" r="1.3" fill="currentColor" stroke="none"/>',
    eye: '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
    send: '<path d="M21 3L10 14"/><path d="M21 3l-7 18-4-7-7-4z"/>',
    copy: '<rect x="9" y="9" width="12" height="12" rx="2.5"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/>',
    bookmark: '<path d="M6 3h12v18l-6-4.5L6 21z"/>',
    gift: '<rect x="3" y="8" width="18" height="5" rx="1.5"/><path d="M5 13v7h14v-7"/><path d="M12 8v12"/><path d="M12 8C10.5 4.5 7 4.5 7 6.5S10 8 12 8z"/><path d="M12 8c1.5-3.5 5-3.5 5-1.5S14 8 12 8z"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
    map: '<path d="M9 4L3 6v14l6-2 6 2 6-2V4l-6 2z"/><path d="M9 4v14"/><path d="M15 6v14"/>',
    locate: '<circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2.5"/><path d="M12 2v3"/><path d="M12 19v3"/><path d="M2 12h3"/><path d="M19 12h3"/>',
    flag: '<path d="M5 21V4"/><path d="M5 4h11l-2 4 2 4H5"/>',
    photo: '<rect x="3" y="5" width="18" height="14" rx="3"/><circle cx="12" cy="12" r="3.5"/><path d="M8 5l1.5-2h5L16 5"/>',
    users: '<circle cx="9" cy="8" r="3.5"/><path d="M3 20a6 6 0 0 1 12 0"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7"/><path d="M21 20a6 6 0 0 0-4-5.6"/>',
    inbox: '<path d="M3 13l2.6-7.2A2 2 0 0 1 7.5 4.5h9a2 2 0 0 1 1.9 1.3L21 13"/><path d="M3 13v5a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-5h-5l-1.5 2.5h-5L8 13z"/>',
    wallet: '<path d="M4 7.5V7a3 3 0 0 1 3-3h10"/><rect x="3" y="7.5" width="18" height="12.5" rx="3"/><path d="M16 13.75h2"/>',
    bolt: '<path d="M13 2.5L4.5 13.5H11l-1 8 8.5-11H12z"/>',
    phone: '<path d="M6.5 3.5h3l1.5 4-2 1.5a12 12 0 0 0 6 6l1.5-2 4 1.5v3a2 2 0 0 1-2.2 2A17 17 0 0 1 4.5 5.7a2 2 0 0 1 2-2.2z"/>',
    globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3c2.8 2.6 4 5.6 4 9s-1.2 6.4-4 9c-2.8-2.6-4-5.6-4-9s1.2-6.4 4-9z"/>',
    vote: '<path d="M4 12h16v8H4z"/><path d="M7 12V4h10v8"/><path d="M10 7.5l1.6 1.6L14.5 6"/>',
    ticket: '<path d="M4 7h16v3.5a1.5 1.5 0 0 0 0 3V17H4v-3.5a1.5 1.5 0 0 0 0-3z"/><path d="M14 7v10"/>',
    /* разделы мест и жанры событий: плитка без фото — спокойный фон и одна такая иконка */
    tree: '<path d="M12 21v-6"/><path d="M12 3a5 5 0 0 0-4.6 7A3.8 3.8 0 0 0 8.5 15h7a3.8 3.8 0 0 0 1.1-5A5 5 0 0 0 12 3z"/>',
    museum: '<path d="M4 9.5L12 4l8 5.5"/><path d="M4 20h16"/><path d="M6.5 10v7"/><path d="M12 10v7"/><path d="M17.5 10v7"/>',
    cup: '<path d="M5 9h11v5a5 5 0 0 1-5 5h-1a5 5 0 0 1-5-5z"/><path d="M16 10h1.5a2.5 2.5 0 0 1 0 5H16"/><path d="M8.5 3v2.5"/><path d="M12.5 3v2.5"/>',
    glass: '<path d="M7 3h10l-.7 5.6a4.3 4.3 0 0 1-8.6 0z"/><path d="M12 13v7"/><path d="M8.5 20.5h7"/>',
    game: '<path d="M8 8h8a5 5 0 0 1 5 5.5 3 3 0 0 1-5.4 1.9L15 15H9l-.6.4A3 3 0 0 1 3 13.5 5 5 0 0 1 8 8z"/><path d="M8.5 10.5v3"/><path d="M7 12h3"/><path d="M15.5 12h.01"/>',
    drop: '<path d="M12 3.5c3.5 4 5.5 6.8 5.5 9.7a5.5 5.5 0 0 1-11 0c0-2.9 2-5.7 5.5-9.7z"/>',
    book: '<path d="M12 6.5C10 5 7 4.5 4 5v13c3-.5 6 0 8 1.5 2-1.5 5-2 8-1.5V5c-3-.5-6 0-8 1.5z"/><path d="M12 6.5v13"/>',
    mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0"/><path d="M12 18v3"/>',
    music: '<circle cx="7" cy="17.5" r="2.5"/><circle cx="17" cy="15.5" r="2.5"/><path d="M9.5 17.5V6l10-2v11.5"/>',
    mask: '<path d="M5 5c4.5 1.5 9.5 1.5 14 0v6.5c0 4.5-3 8-7 9-4-1-7-4.5-7-9z"/><path d="M8.5 10.5h2"/><path d="M13.5 10.5h2"/><path d="M9 14.5c1.8 1.5 4.2 1.5 6 0"/>',
    frame: '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M4 16l4.5-4.5 4 4 2.5-2.5 5 5"/><circle cx="15.5" cy="8.5" r="1.2"/>',
    tent: '<path d="M12 3v3"/><path d="M12 6c-2 3-5 4.5-8 5v9h16v-9c-3-.5-6-2-8-5z"/><path d="M9.5 20c.3-3 1.2-5 2.5-7 1.3 2 2.2 4 2.5 7"/>',
    ball: '<circle cx="12" cy="12" r="9"/><path d="M12 8l3.8 2.8-1.5 4.4H9.7l-1.5-4.4z"/><path d="M12 3v5"/><path d="M20.5 9.5l-4.7 1.3"/><path d="M17.3 19.3l-3-4.1"/><path d="M6.7 19.3l3-4.1"/><path d="M3.5 9.5l4.7 1.3"/>',
    disc: '<circle cx="12" cy="13" r="7.5"/><path d="M12 2.5v3"/><path d="M4.8 11h14.4"/><path d="M4.8 15h14.4"/><path d="M12 5.5c-2.5 4.8-2.5 10.2 0 15"/><path d="M12 5.5c2.5 4.8 2.5 10.2 0 15"/>',
    balloon: '<ellipse cx="12" cy="9" rx="5.5" ry="6.5"/><path d="M10.5 17.5l1.5-2 1.5 2z"/><path d="M12 17.5c0 2-1.5 2-1.5 4"/>',
  };
  /* Иконка раздела места (catOf) или жанра события (cat в events*.js) */
  const CAT_ICON = { walk: 'tree', culture: 'museum', food: 'food', coffee: 'cup', bar: 'glass', fun: 'dice', pc: 'game', spa: 'drop', books: 'book',
    concert: 'music', theatre: 'mask', exhibition: 'frame', standup: 'mic', festival: 'tent', sport: 'ball', football: 'ball', show: 'disc', party: 'disc', lecture: 'book', kids: 'balloon' };
  const catIcon = (cat, cls) => icon(CAT_ICON[cat] || 'pin', cls);
  const icon = (name, cls) => `<svg class="ic${cls ? ' ' + cls : ''}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ''}</svg>`;
  const MODE_ICON = { date: 'heart', guys: 'mug', girls: 'glass' };

  /* Значок режима: у пацанов вместо сердечек — звезда */
  const STAR_D = 'M12 2.4l2.95 6.2 6.8.85-5 4.7 1.3 6.75L12 17.6l-6.05 3.3 1.3-6.75-5-4.7 6.8-.85z';
  const markD = mode => (mode === 'guys' ? STAR_D : HEART_D);
  const HEART_D = 'M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z';

  function catSVG(mood, extra) {
    return `<svg class="cat ${extra || ''}" data-mood="${mood || 'normal'}" viewBox="0 0 200 200" aria-hidden="true">
  <g class="cat-bob">
    <g class="cat-tail">
      <path d="M138 176 C176 176 190 140 176 112" fill="none" stroke="var(--cat-line)" stroke-width="19" stroke-linecap="round"/>
      <path d="M138 176 C176 176 190 140 176 112" fill="none" stroke="var(--fur)" stroke-width="11" stroke-linecap="round"/>
    </g>
    <ellipse cx="100" cy="158" rx="48" ry="34" fill="var(--fur)" stroke="var(--cat-line)" stroke-width="4"/>
    <ellipse cx="100" cy="164" rx="27" ry="21" fill="var(--belly)"/>
    <ellipse cx="80" cy="189" rx="13" ry="8.5" fill="var(--fur)" stroke="var(--cat-line)" stroke-width="4"/>
    <ellipse cx="120" cy="189" rx="13" ry="8.5" fill="var(--fur)" stroke="var(--cat-line)" stroke-width="4"/>
    <g class="cat-wave"><ellipse cx="172" cy="122" rx="12" ry="14" fill="var(--fur)" stroke="var(--cat-line)" stroke-width="4"/>
      <path d="M166 116 v5 M172 114 v6 M178 116 v5" stroke="var(--cat-line)" stroke-width="2.5" stroke-linecap="round"/></g>
    <g class="cat-head">
      <g class="ear ear-l"><path d="M46 68 L50 18 L92 44 Z" fill="var(--fur)" stroke="var(--cat-line)" stroke-width="4" stroke-linejoin="round"/>
        <path d="M57 56 L59 32 L80 46 Z" fill="var(--inner)"/></g>
      <g class="ear ear-r"><path d="M154 68 L150 18 L108 44 Z" fill="var(--fur)" stroke="var(--cat-line)" stroke-width="4" stroke-linejoin="round"/>
        <path d="M143 56 L141 32 L120 46 Z" fill="var(--inner)"/></g>
      <ellipse cx="100" cy="92" rx="64" ry="54" fill="var(--fur)" stroke="var(--cat-line)" stroke-width="4"/>
      <g stroke="var(--stripe)" stroke-width="4.5" stroke-linecap="round"><path d="M100 41 v12"/><path d="M87 44 l3 10"/><path d="M113 44 l-3 10"/></g>
      <ellipse cx="60" cy="112" rx="12" ry="7.5" fill="var(--inner)" opacity=".7"/>
      <ellipse cx="140" cy="112" rx="12" ry="7.5" fill="var(--inner)" opacity=".7"/>
      <g class="m m-normal eyes-blink">
        <ellipse cx="76" cy="92" rx="7.5" ry="9.5" fill="var(--eye)"/><ellipse cx="124" cy="92" rx="7.5" ry="9.5" fill="var(--eye)"/>
        <circle cx="79" cy="88" r="3" fill="var(--hi, #fff)"/><circle cx="127" cy="88" r="3" fill="var(--hi, #fff)"/>
      </g>
      <g class="m m-wow">
        <circle cx="76" cy="91" r="12" fill="var(--eye)"/><circle cx="124" cy="91" r="12" fill="var(--eye)"/>
        <circle cx="80" cy="86" r="4.5" fill="var(--hi, #fff)"/><circle cx="128" cy="86" r="4.5" fill="var(--hi, #fff)"/>
        <circle cx="72" cy="96" r="2" fill="var(--hi, #fff)"/><circle cx="120" cy="96" r="2" fill="var(--hi, #fff)"/>
      </g>
      <g class="m m-happy" fill="none" stroke="var(--cat-line)" stroke-width="4.5" stroke-linecap="round">
        <path d="M67 95 Q76 82 85 95"/><path d="M115 95 Q124 82 133 95"/>
      </g>
      <g class="m m-love">
        <g transform="translate(63 79) scale(1.1)"><path class="love-eye" d="${HEART_D}" fill="#ff4d7e" stroke="var(--cat-line)" stroke-width="1.6"/></g>
        <g transform="translate(111 79) scale(1.1)"><path class="love-eye" d="${HEART_D}" fill="#ff4d7e" stroke="var(--cat-line)" stroke-width="1.6"/></g>
      </g>
      <g class="m m-sad">
        <ellipse cx="76" cy="95" rx="7" ry="8" fill="var(--eye)"/><ellipse cx="124" cy="95" rx="7" ry="8" fill="var(--eye)"/>
        <circle cx="78" cy="92" r="2.5" fill="var(--hi, #fff)"/><circle cx="126" cy="92" r="2.5" fill="var(--hi, #fff)"/>
        <path d="M64 80 L84 85 M136 80 L116 85" stroke="var(--cat-line)" stroke-width="4" stroke-linecap="round"/>
        <path class="tear" d="M70 106 q-4 7 0 10 q4 -3 0 -10z" fill="#7cc7ff"/>
      </g>
      <path d="M95 103 h10 l-5 6 z" fill="var(--inner)" stroke="var(--cat-line)" stroke-width="2.5" stroke-linejoin="round"/>
      <path class="m m-normal m-wow-no" d="M90 112 q5 6 10 0 q5 6 10 0" fill="none" stroke="var(--cat-line)" stroke-width="3.2" stroke-linecap="round"/>
      <g class="m m-happy m-love"><path d="M88 111 Q100 130 112 111 Z" fill="#b83a52" stroke="var(--cat-line)" stroke-width="3" stroke-linejoin="round"/>
        <path d="M94 120 Q100 116 106 120 Q100 127 94 120Z" fill="#ff8fa6"/></g>
      <path class="m m-sad" d="M91 119 Q100 111 109 119" fill="none" stroke="var(--cat-line)" stroke-width="3.2" stroke-linecap="round"/>
      <ellipse class="m m-wow" cx="100" cy="117" rx="5" ry="6" fill="#b83a52" stroke="var(--cat-line)" stroke-width="2.5"/>
      <g stroke="var(--cat-line)" stroke-width="2.4" stroke-linecap="round" opacity=".75">
        <path d="M30 100 l20 3"/><path d="M31 112 l19 -2"/><path d="M170 100 l-20 3"/><path d="M169 112 l-19 -2"/>
      </g>
      <g class="acc acc-shades">
        <path d="M56 82 h40 v9 q0 13 -14 13 h-12 q-14 0 -14 -13z" fill="#1c1b29" stroke="var(--sh, #1c1b29)" stroke-width="2.5" stroke-linejoin="round"/>
        <path d="M104 82 h40 v9 q0 13 -14 13 h-12 q-14 0 -14 -13z" fill="#1c1b29" stroke="var(--sh, #1c1b29)" stroke-width="2.5" stroke-linejoin="round"/>
        <path d="M96 86 h8" stroke="var(--sh, #1c1b29)" stroke-width="4"/>
        <path d="M63 87 l9 0 M111 87 l9 0" stroke="#fff" stroke-width="3" stroke-linecap="round" opacity=".55"/>
      </g>
      <g class="acc acc-bow" transform="translate(140 38) rotate(18)">
        <path d="M0 0 L-19 -12 Q-25 0 -19 12 Z" fill="#ff5c9a" stroke="var(--cat-line)" stroke-width="2.5" stroke-linejoin="round"/>
        <path d="M0 0 L19 -12 Q25 0 19 12 Z" fill="#ff5c9a" stroke="var(--cat-line)" stroke-width="2.5" stroke-linejoin="round"/>
        <circle r="5.5" fill="#ff8fbf" stroke="var(--cat-line)" stroke-width="2.5"/>
      </g>
    </g>
  </g>
</svg>`;
  }

  /* Выбор станции метро — как «Откуда искать?» на главной: поиск и чипы со значком линии (вместо длинного <select>).
     o.list — [{ name, line?, n? }] (n — сколько мест рядом: без запроса показываем самые нужные станции), o.value — выбранная или '',
     o.city — город (цвет значка), o.onPick(name) — выбор; повторный тап по выбранной снимает выбор (onPick('')) */
  function stationPicker(el, o) {
    const list = (o.list || []).filter(x => x && x.name);
    const norm = t => String(t || '').toLowerCase().replace(/ё/g, 'е');
    const top = list.slice().sort((a, b) => (b.n || 0) - (a.n || 0) || a.name.localeCompare(b.name, 'ru')).slice(0, 8);
    let value = list.some(x => x.name === o.value) ? o.value : '';
    el.classList.add('stp');
    el.dataset.city = o.city || 'msk';
    el.innerHTML = `<label class="stp-q"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg><input type="search" placeholder="${esc(o.placeholder || 'Найти станцию')}" autocomplete="off" enterkeyhint="done" aria-label="Найти станцию метро"></label>
      <div class="stp-list" role="listbox" aria-label="Станции метро"></div>`;
    const inp = el.querySelector('input'), box = el.querySelector('.stp-list');
    const chip = x => `<button type="button" class="stp-chip${x.name === value ? ' on' : ''}" role="option" aria-selected="${x.name === value}" data-st="${esc(x.name)}"><span class="stp-m${x.line ? ' l' + x.line : ''}" aria-hidden="true">М</span>${esc(x.name)}${x.name === value ? '<i aria-hidden="true">✓</i>' : ''}</button>`;
    const rows = () => {
      const q = norm(inp.value).trim();
      if (!q) {
        const cur = list.find(x => x.name === value);
        return (cur ? [cur] : []).concat(top.filter(x => x !== cur)).slice(0, 8);
      }
      // сначала станции, где запрос — начало слова («восст» → Площадь Восстания), потом — где он внутри
      const head = [], mid = [];
      list.forEach(x => { const n = norm(x.name); if (n.split(/[\s-]+/).some(w => w.startsWith(q)) || n.startsWith(q)) head.push(x); else if (n.includes(q)) mid.push(x); });
      return head.concat(mid).slice(0, 30);
    };
    const draw = () => { box.innerHTML = rows().map(chip).join('') || '<p class="stp-none">Такой станции нет — проверь название</p>'; };
    const pick = name => {
      value = value === name ? '' : name;
      inp.value = '';
      draw();
      if (o.onPick) o.onPick(value);
    };
    box.addEventListener('click', e => { const b = e.target.closest('[data-st]'); if (b) pick(b.dataset.st); });
    inp.addEventListener('input', draw);
    inp.addEventListener('keydown', e => {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      const b = box.querySelector('[data-st]');
      if (b && inp.value.trim()) { pick(b.dataset.st); inp.blur(); }
    });
    draw();
    return { get value() { return value; } };
  }

  window.DateKit = {
    BASE, merge, defaults, diffInvite, encodeInvite, decodeInvite, encodeData, decodeData, readHash, esc, fill, hash,
    leftText, bookStop, bookText, arriveAt, arriveWhen, telHref, telText, ohDays, nyDay, openState, closedOn, openText, ymd, parseYmd, addDays, listDates, fmtDay, dayNum, numDay, toMin, fromMin, relaySend, relayRegister, relayTest, shortLink, goRoute, sitePath, toB64url,
    CATS, catVars, catSVG, HEART_D, STAR_D, markD, ICONS, icon, catIcon, MODE_ICON, tgUser, tgLink, calendarLinks,
    MODES, modeOf, kuda, placeById, planById, closedOpt, freeWalk, planStops, catOf, photo, photos, planPhoto, evPhoto, photoCredit, cleanAuthor, HINTS, placeHints, planHints, seasonHints,
    todayMsk, seasonNow, seasonOk, eventById, events, eventDays, sheet, homeRisk, bridgesToday, BRIDGES, LAST_METRO,
    distM, walkMin, priceText, priceHint, isMetro, metroText, mapUrl, routeUrl, stationPicker,
    CITIES, city, setCity, cityOf, cityConf, inCity, cityByPoint,
    THEMES: ['pink', 'lavender', 'peach', 'mint', 'sport'],
  };

  /* Новогодняя тема (assets/newyear.css) — в те же дни, что подсказка newyear. В Node (бот, pipeline) страницы нет */
  const me = typeof document === 'undefined' ? null : document.currentScript;
  if (me && me.src && hintLive('newyear')) {
    const css = document.createElement('link');
    css.rel = 'stylesheet'; css.href = me.src.replace('shared.js', 'newyear.css');
    document.head.appendChild(css);
    document.documentElement.classList.add('ny', document.getElementById('app') ? 'ny-inv' : 'ny-page'); // #app — страница приглашения
  }
})();
