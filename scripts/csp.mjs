#!/usr/bin/env node
/* Content-Security-Policy: что странице сайта разрешено загружать и выполнять. Вторая линия обороны: если где-то забудут
   экранировать чужой текст, вписанный в страницу скрипт браузер не выполнит. Своих заголовков у GitHub Pages нет,
   поэтому политика — в <meta http-equiv>.

     node scripts/csp.mjs           обновить политику на страницах в корне сайта
     node scripts/csp.mjs --check   ничего не писать, только проверить
   Код выхода 1 — политика устарела (--check) или на странице есть то, что она запретит.

   Запускать после правки inline-скрипта на странице или адресов в config.js: хэши скриптов считаются из самих страниц,
   адреса сервера и посредника берутся из config.js. Ежедневная задача запускает его сама. Подборкам moskva/ и spb/
   политику ставит scripts/build-seo.mjs этой же функцией withCsp.

   Чего <meta> не умеет: запретить показ сайта в чужой рамке (frame-ancestors). В style-src есть 'unsafe-inline' —
   в разметке много style="…". */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

/* Адреса по назначению. Метрика и вход через Яндекс — всегда: пока номера и client_id в config.js пустые, к ним никто не обращается */
const YM = ['https://mc.yandex.ru', 'https://mc.yandex.com'];
/* Рамок Метрике не даём нарочно: в скрытую рамку mc.yandex.ru/metrika/match.html счётчик передаёт адрес страницы целиком, вместе с #…,
   а там имена и тексты приглашения или данные Telegram. Без рамки визиты, цели и Вебвизор работают (проверено с живым счётчиком 30.12.2026) */
const METRIKA = { script: YM.slice(0, 1), connect: [...YM, 'wss://mc.yandex.ru'], img: YM };
const YANDEX_ID = { connect: ['https://login.yandex.ru'], img: ['https://avatars.yandex.net'] };
const SHORT = { connect: ['https://clck.ru'] };
const TELEGRAM = { script: ['https://telegram.org/js/telegram-web-app.js'] };   // страницы, которые открываются внутри Telegram (assets/tgapp.js)
/* 'api' — свой сервер и посредник из config.js */
const PAGES = {
  'index.html': [METRIKA, SHORT, 'api', { media: ['blob:'] }],   // blob: — тихий звук для iPhone (app.js)
  'start.html': [METRIKA, YANDEX_ID, SHORT, 'api', TELEGRAM, { connect: ['https://api.open-meteo.com'] }],
  'create.html': [METRIKA, YANDEX_ID, SHORT, 'api', TELEGRAM, { frame: ["'self'"] }],
  'invites.html': [SHORT, 'api', TELEGRAM],
  'go.html': ['api'],
  'adult.html': [], 'key.html': [], 'partners.html': [], 'privacy.html': [], 'rules.html': [], '404.html': [],
};

/* Адреса из config.js. Apps Script отвечает переадресацией на googleusercontent.com — нужен и он */
function apiHosts(cfg) {
  const origin = u => { try { return new URL(u).origin; } catch { return ''; } };
  const api = origin((cfg.api || {}).url), relay = origin((cfg.telegram || {}).relayUrl);
  return [api, relay, relay === 'https://script.google.com' ? 'https://script.googleusercontent.com' : ''].filter(Boolean);
}

/* Inline-скрипты страницы, которые браузер будет выполнять: без src, не данные (JSON-LD) и не внутри комментария */
function inlineScripts(html) {
  return [...html.matchAll(/<!--[\s\S]*?-->|<script\b([^>]*)>([\s\S]*?)<\/script>/gi)].filter(m => {
    if (m[1] == null || /\ssrc\s*=/i.test(m[1])) return false;
    const type = (/\stype\s*=\s*["']?([^"'\s>]*)/i.exec(m[1]) || [])[1] || '';
    return !type || /^(module|(text|application)\/javascript)$/i.test(type);
  }).map(m => m[2]);
}
const sha = s => `'sha256-${crypto.createHash('sha256').update(s.replace(/\r\n?/g, '\n'), 'utf8').digest('base64')}'`;

export function policy(html, parts = [], cfg = {}) {
  const all = parts.map(p => (p === 'api' ? { connect: apiHosts(cfg) } : p));
  const get = k => all.flatMap(p => p[k] || []);
  const dir = (name, ...src) => [name, ...new Set(src.flat())].join(' ');
  return [
    dir('default-src', "'none'"),
    dir('script-src', "'self'", inlineScripts(html).map(sha), get('script')),
    dir('style-src', "'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'),
    dir('font-src', 'https://fonts.gstatic.com'),
    dir('img-src', "'self'", 'data:', get('img')),
    dir('connect-src', "'self'", get('connect')),
    ...['media', 'frame'].filter(k => get(k).length).map(k => dir(k + '-src', get(k))),
    dir('manifest-src', "'self'"),
    dir('worker-src', "'self'"),
    dir('base-uri', "'none'"),
    dir('form-action', "'self'"),
  ].join('; ');
}

/* Страница с политикой: сразу после charset, то есть раньше любого скрипта и стиля; прежняя политика заменяется */
export function withCsp(html, parts, cfg) {
  const bare = html.replace(/\n?[ \t]*<meta http-equiv="Content-Security-Policy"[^>]*>/, '');
  let put = false;
  const out = bare.replace(/([ \t]*)<meta charset="utf-8">/, (m, sp) => { put = true; return `${m}\n${sp}<meta http-equiv="Content-Security-Policy" content="${policy(bare, parts, cfg)}">`; });
  if (!put) throw new Error('нет <meta charset="utf-8"> — некуда поставить политику');
  return out;
}

/* То, что политика не даст выполнить: обработчики в атрибутах и ссылки javascript: */
export function forbidden(html) {
  const tags = html.replace(/<!--[\s\S]*?-->|<script\b[^>]*>[\s\S]*?<\/script>/gi, '').match(/<[a-z][^>]*>/gi) || [];
  return tags.filter(t => /\son[a-z]+\s*=/i.test(t.replace(/=\s*("[^"]*"|'[^']*')/g, '=')) || /=\s*["']?\s*javascript:/i.test(t));
}

// realpath: из папки за символической ссылкой (/tmp на Mac) проверка иначе молча не запускалась бы
if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), CHECK = process.argv.includes('--check');
  const sb = {}; sb.window = sb;
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'config.js'), 'utf8'), sb);
  let bad = 0;
  const fail = (f, text) => { console.error(`${f}: ${text}`); bad++; };
  for (const f of fs.readdirSync(ROOT).filter(x => x.endsWith('.html'))) {
    if (!PAGES[f]) { fail(f, 'новая страница — добавь её в PAGES в scripts/csp.mjs'); continue; }
    const file = path.join(ROOT, f), src = fs.readFileSync(file, 'utf8');
    for (const t of forbidden(src)) fail(f, `политика не даст это выполнить: ${t.slice(0, 160)}`);
    let out;
    try { out = withCsp(src, PAGES[f], sb.DATE_CONFIG || {}); } catch (e) { fail(f, e.message); continue; }
    if (out === src) continue;
    if (CHECK) fail(f, 'политика устарела — запусти node scripts/csp.mjs');
    else { fs.writeFileSync(file, out); console.log(`${f}: политика обновлена`); }
  }
  process.exit(bad ? 1 : 0);
}
