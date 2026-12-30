#!/usr/bin/env node
/* Бот «Куда идём?» на ноутбуке или своём сервере: long polling — без вебхука, домена и открытых портов.
     TG_TOKEN=123456:AA… node bot/poll.mjs
   Переменные окружения:
     TG_TOKEN   — токен от @BotFather (в репозиторий не кладём); нет — берётся из файла ~/.kuda/tg-token (TG_TOKEN_FILE);
     SITE_URL   — адрес сайта (по умолчанию GitHub Pages) для ссылок в ответах;
     BOT_DATA   — site: брать каталог с сайта, а не из этой папки репозитория (по умолчанию — из папки);
     BOT_STORE  — файл хранилища (по умолчанию ~/.kuda/bot-store.json — вне репозитория);
     BOT_TESTERS — журнал тестеров (по умолчанию ~/.kuda/logs/testers.jsonl);
     TG_API     — адрес своего сервера Bot API, если он есть (по умолчанию https://api.telegram.org).
   При запуске бот снимает вебхук (иначе getUpdates не работает) и ставит список команд. Ctrl+C — остановить. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { telegram, botToken } from './tg.mjs';
import { fileStore } from './store.mjs';
import { loadCatalog, SITE } from './catalog.mjs';
import { createBot, setupBot, COMMANDS } from './core.mjs';
import { botMetrika, metrikaToken } from './metrika.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const site = process.env.SITE_URL || SITE;
// каталог — из этой папки (её обновляет ежедневная задача и git pull); BOT_DATA=site — прямо с сайта
const src = process.env.BOT_DATA === 'site' ? { base: site } : { dir: ROOT, site };
const log = (...a) => console.log(new Date().toISOString().slice(0, 19).replace('T', ' '), ...a);
const api = telegram(botToken(), { base: process.env.TG_API || undefined });   // TG_API — свой сервер Bot API (по умолчанию api.telegram.org)
const store = fileStore(process.env.BOT_STORE || path.join(os.homedir(), '.kuda', 'bot-store.json'));

const me = await api('getMe');
await api('deleteWebhook', { drop_pending_updates: false });
await api('setMyCommands', { commands: COMMANDS }).catch(e => log('команды не поставились:', e.message));
await setupBot(api, site, log, me.username);   // кнопка меню → Mini App, описание бота, если своего нет
const C = await loadCatalog(src);
log(`каталог: ${C.D.scenarios.length} планов${C.missing.length ? ' (не загрузились: ' + C.missing.join(', ') + ')' : ''}`);
// журнал тестеров (/start tester_<код>): одна строка JSON на действие, только у автора бота (сводка — node bot/testers.mjs)
const TESTERS = process.env.BOT_TESTERS || path.join(os.homedir(), '.kuda', 'logs', 'testers.jsonl');
const audit = rec => fs.promises.mkdir(path.dirname(TESTERS), { recursive: true, mode: 0o700 }).then(() => fs.promises.appendFile(TESTERS, JSON.stringify(rec) + '\n', { mode: 0o600 })).catch(e => log('журнал тестеров:', e.message));
// Яндекс Метрика: без ключа (~/.kuda/metrika-token) ничего не шлёт
const stats = botMetrika({ counter: ((C.cfg || {}).analytics || {}).metrikaId, token: metrikaToken(), site, log });
const bot = createBot({ api, store, catalog: () => loadCatalog(src), site, name: me.username, audit, log, stat: stats && stats.hit });
// «напиши, когда появится»: проверяем подписки раз в 6 часов (каталог и афиша обновляются раз в сутки)
const wishes = () => bot.checkWishes().then(n => { if (n) log(`подписки: отправил ${n}`); }).catch(e => log(`подписки: ${e.message}`));
setTimeout(wishes, 2 * 60e3).unref?.();
setInterval(wishes, 6 * 3600e3).unref?.();
log(`бот @${me.username} работает. Напиши ему в Telegram: https://t.me/${me.username}`);

let offset = 0;
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, async () => { /* хранилище — и до, и после Метрики: пока её ждём, голоса ещё приходят */ store.flush(); if (stats) await Promise.race([stats.flush(), new Promise(r => setTimeout(r, 1500))]); store.flush(); log('остановлен'); process.exit(0); });
for (;;) {
  let ups = [];
  try {
    ups = await api('getUpdates', { offset, timeout: 50, allowed_updates: ['message', 'callback_query', 'inline_query'], _timeout: 65000 });
  } catch (e) {
    log('нет связи с Telegram:', e.message, '— повторю через 5 секунд');
    await new Promise(r => setTimeout(r, 5000));
    continue;
  }
  // не ждём ответа на каждое: люди в разных чатах не ждут друг друга (голоса одного голосования идут по очереди — core.mjs)
  for (const u of ups) { offset = u.update_id + 1; bot.handle(u); }
}
