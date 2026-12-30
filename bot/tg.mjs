/* Клиент Telegram Bot API без зависимостей: api(method, params) → result, ошибка — исключение с .code и .description.
   429 (слишком часто) — ждём retry_after и повторяем, не больше трёх раз. Токен — из окружения (TG_TOKEN) или файла ~/.kuda/tg-token, в репозитории его нет.
   Связь оборвалась (сеть моргнула, сервер закрыл соединение) — повторяем дважды: иначе человек не дождётся ответа на /start (30.12.2026).
   Вышло время ожидания — не повторяем: сообщение могло дойти. Опрос не повторяем и после обрыва посреди запроса: в чате было бы
   два одинаковых голосования. getUpdates повторяет poll.mjs.
   params._timeout — своё время ожидания ответа в мс (long polling getUpdates ждёт дольше обычного). */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// TG_TOKEN, иначе файл TG_TOKEN_FILE (по умолчанию ~/.kuda/tg-token, права только у владельца) — чтобы токен не жил в истории команд
export function botToken(env = process.env) {
  if (env.TG_TOKEN) return env.TG_TOKEN.trim();
  const file = env.TG_TOKEN_FILE || path.join(os.homedir(), '.kuda', 'tg-token');
  try {
    if (fs.statSync(file).mode & 0o077) fs.chmodSync(file, 0o600);
    return fs.readFileSync(file, 'utf8').trim();
  } catch { return ''; }
}

const NO_LINK = /^(?:ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ENETDOWN|ENETUNREACH|EHOSTUNREACH|UND_ERR_CONNECT_TIMEOUT)$/;   // не соединились — точно не дошло
const CUT = /^(?:ECONNRESET|EPIPE|UND_ERR_SOCKET)$/;   // соединение оборвалось — могло дойти
const causeOf = e => (e && e.cause) || {};
const codeOf = e => { const c = causeOf(e); return String(c.code || ((c.errors || [])[0] || {}).code || ''); };   // адресов несколько — причина внутри AggregateError
/* ETIMEDOUT при соединении: Node даёт каждому адресу четверть секунды, и медленная сеть без IPv6 — тоже «не соединились» */
function again(method, e) {
  const code = codeOf(e), c = causeOf(e);
  if (method === 'getUpdates') return false;
  return NO_LINK.test(code) || (code === 'ETIMEDOUT' && (!!c.errors || c.syscall === 'connect')) || (CUT.test(code) && !/^send(?:Poll|MediaGroup)$/.test(method));
}

export function telegram(token, opts = {}) {
  if (!token) throw new Error('нет токена бота: задай TG_TOKEN или положи его в ~/.kuda/tg-token');
  const base = (opts.base || 'https://api.telegram.org') + '/bot' + token + '/';
  return async function api(method, params = {}) {
    const { _timeout, ...body } = params;
    let lost = 0;
    for (let i = 0; ; i++) {
      let r;
      try { r = await fetch(base + method, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
        signal: AbortSignal.timeout(_timeout || opts.timeout || 30000),
      }); } catch (e) {
        const code = codeOf(e);
        if (lost < 2 && again(method, e)) { await new Promise(res => setTimeout(res, (opts.pause || 1000) * (lost++ * 2 + 1))); i--; continue; }
        throw new Error(method + ': ' + String(e && e.message).split(token).join('<токен>') + (code ? ' (' + code + ')' : ''));   // в тексте ошибки fetch бывает адрес с токеном
      }
      const j = await r.json().catch(() => ({ ok: false, error_code: r.status, description: 'HTTP ' + r.status }));
      if (j.ok) return j.result;
      if (j.error_code === 429 && i < 3) { await new Promise(res => setTimeout(res, Math.min(30, (j.parameters && j.parameters.retry_after) || 1) * 1000)); continue; }
      const e = new Error(method + ': ' + (j.description || 'ошибка Telegram'));
      e.code = j.error_code; e.description = j.description || '';
      throw e;
    }
  };
}
