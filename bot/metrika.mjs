/* Яндекс Метрика для бота: сколько людей пользуются ботом и какие кнопки жмут. Бот — не страница, поэтому события шлём сами
   (Measurement Protocol: https://yandex.ru/dev/metrika/ru/data-import/measurement-upload) в тот же счётчик, что у сайта (config.js → analytics.metrikaId).
   ─ Уходит только название действия (bot_ask, bot_vote…) и случайный номер человека. Текста сообщений, имён, ников и id из Telegram нет;
     номер придумывает core.mjs и хранит у себя (m:<id>), из Telegram он не вычисляется. Отключиться — /nostat.
   ─ Ключ протокола — METRIKA_MS или файл ~/.kuda/metrika-token (настройки счётчика → «Безопасность и использование данных» → Measurement Protocol).
     Нет ключа — ничего не шлём. В адрес запроса и в журнал он не попадает.
   ─ Первое действие после получаса тишины открывает визит (pageview), остальные идут целями в него же.
   botMetrika({ counter, token, site }) → { hit(cid, goal, params), flush() } или null */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const VISIT_MS = 30 * 60e3;   // столько же держит визит сама Метрика (таймаут по умолчанию)
const URL_MP = 'https://mc.yandex.ru/collect/';
const MAX_QUEUE = 500;

export function metrikaToken(env = process.env) {
  const t = env.METRIKA_MS || (() => {
    const file = env.METRIKA_MS_FILE || path.join(os.homedir(), '.kuda', 'metrika-token');
    try { if (fs.statSync(file).mode & 0o077) fs.chmodSync(file, 0o600); return fs.readFileSync(file, 'utf8'); } catch { return ''; }
  })();
  return /^[0-9a-f-]{20,64}$/i.test(String(t).trim()) ? String(t).trim() : '';
}

export function botMetrika({ counter, token, site, fetchImpl = globalThis.fetch, log = () => {}, delay = 5000, now = Date.now } = {}) {
  if (!/^\d{4,12}$/.test(String(counter || '')) || !token) return null;
  const page = String(site || '').replace(/\/?$/, '/') + 'bot?utm_source=telegram&utm_medium=messenger&utm_campaign=bot';
  const seen = new Map();   // cid → время последнего действия
  let queue = [], timer = null, failed = false;
  const line = o => Object.entries(o).filter(([, v]) => v != null && v !== '').map(([k, v]) => k + '=' + encodeURIComponent(v)).join('&');
  async function flush() {
    if (timer) clearTimeout(timer);
    timer = null;
    const batch = queue, body = batch.map(x => x.s).join('\n');   // без пустой строки в конце — иначе Метрика отклонит всю пачку
    queue = [];
    if (!body) return;
    try {
      const r = await fetchImpl(URL_MP + '?tid=' + counter, { method: 'POST', body, signal: AbortSignal.timeout(10000) });
      if (!r.ok) throw new Error('HTTP ' + r.status + ' ' + String(await r.text().catch(() => '')).split(token).join('<ключ>').replace(/[<>!-]+/g, ' ').trim().slice(0, 80));
      failed = false;
    } catch (e) {
      batch.forEach(x => seen.delete(x.cid));   // визит не открылся: следующее действие снова начнёт с pageview, иначе Метрика отбросит и его
      if (!failed) log('Метрика не приняла события:', String(e && e.message).split(token).join('<ключ>')); failed = true;   // пишем один раз, пока не заработает
    }
  }
  function hit(cid, goal, params) {
    if (!/^\d{1,19}$/.test(String(cid || '')) || !/^bot_[a-z_]{2,30}$/.test(goal)) return;
    const t = now(), et = Math.floor(t / 1000), base = { ms: token, cid, et, dl: page };
    if (t - (seen.get(cid) || 0) > VISIT_MS) queue.push({ cid, s: line({ ...base, t: 'pageview', dt: 'Бот «Куда идём?»' }) });
    seen.delete(cid); seen.set(cid, t);
    if (seen.size > 5000) seen.delete(seen.keys().next().value);
    queue.push({ cid, s: line({ ...base, t: 'event', ea: goal, params: params ? JSON.stringify({ bot: params }) : '' }) });
    if (queue.length > MAX_QUEUE) queue = queue.slice(-MAX_QUEUE);
    if (!timer) { timer = setTimeout(flush, delay); timer.unref?.(); }
  }
  return { hit, flush };
}
