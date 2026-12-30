/* Content-Security-Policy (scripts/csp.mjs): политика на каждой странице, свежая и ничего нужного не запрещает.
   Упал первый тест — после правки inline-скрипта или config.js запусти node scripts/csp.mjs. Сеть не трогаем. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const PAGES = fs.readdirSync(ROOT).filter(f => f.endsWith('.html'));
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const csp = (root, ...args) => spawnSync(process.execPath, [path.join(root, 'scripts/csp.mjs'), ...args], { encoding: 'utf8' });

/* Политика страницы: { 'script-src': [...], … } */
function policyOf(html) {
  const m = /<meta http-equiv="Content-Security-Policy" content="([^"]*)">/.exec(html);
  return m && Object.fromEntries(m[1].split('; ').map(d => { const [k, ...v] = d.split(' '); return [k, v]; }));
}
const sha = s => `'sha256-${crypto.createHash('sha256').update(s, 'utf8').digest('base64')}'`;
/* Ожидания считаем своим кодом, а не функциями csp.mjs */
function checkPage(f, html) {
  const p = policyOf(html);
  assert.ok(p, `${f}: нет политики`);
  assert.deepEqual(p['default-src'], ["'none'"], f);
  assert.deepEqual(p['base-uri'], ["'none'"], f);
  assert.ok(!p['script-src'].some(s => /unsafe|^\*$|^https?:$|^data:$|^blob:$/.test(s)), `${f}: ${p['script-src']}`);
  const live = html.replace(/<!--[\s\S]*?-->/g, '');
  assert.ok(html.indexOf('Content-Security-Policy') < html.search(/<(script|link|style)\b/), `${f}: политика ниже первого скрипта или стиля`);
  for (const m of live.matchAll(/<script>([\s\S]*?)<\/script>/g)) assert.ok(p['script-src'].includes(sha(m[1])), `${f}: нет хэша скрипта ${m[1].slice(0, 60)}`);
  const tags = live.replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, '').match(/<[a-z][^>]*>/gi);
  assert.deepEqual(tags.filter(t => /\son[a-z]+=["']/i.test(t)), [], `${f}: обработчик в атрибуте`);
}

/* Копия корня сайта: страницы, config.js и сам csp.mjs */
function copy(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kuda-csp-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, 'scripts'));
  for (const f of [...PAGES, 'config.js', 'scripts/csp.mjs']) fs.copyFileSync(path.join(ROOT, f), path.join(dir, f));
  return dir;
}

test('страницы в корне: политика свежая, хэши всех inline-скриптов на месте', () => {
  for (const f of PAGES) checkPage(f, read(f));
  const r = csp(ROOT, '--check');
  assert.equal(r.status, 0, r.stderr);
});

test('--check ловит правку скрипта, а запуск без него обновляет политику', t => {
  const dir = copy(t), file = path.join(dir, 'index.html');
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('<script>', '<script>/* правка */'));
  const before = fs.readFileSync(file, 'utf8');
  const bad = csp(dir, '--check');
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /index\.html: политика устарела/);
  assert.equal(fs.readFileSync(file, 'utf8'), before, '--check ничего не пишет');
  assert.equal(csp(dir).status, 0);
  checkPage('index.html', fs.readFileSync(file, 'utf8'));
  assert.equal(csp(dir, '--check').status, 0);
});

test('обработчик в атрибуте и новая страница без списка адресов — ошибка', t => {
  const dir = copy(t), file = path.join(dir, 'rules.html');
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('</body>', '<button onclick="go()">x</button>\n</body>'));
  fs.writeFileSync(path.join(dir, 'new.html'), '<!doctype html><meta charset="utf-8">');
  const r = csp(dir);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /rules\.html: политика не даст это выполнить: <button onclick/);
  assert.match(r.stderr, /new\.html: новая страница/);
});

test('сервер и посредник из config.js попадают в политику, Метрика и вход через Яндекс разрешены заранее', t => {
  const dir = copy(t);
  fs.appendFileSync(path.join(dir, 'config.js'), `
;window.DATE_CONFIG.api = { url: 'https://api.example.test/v1/' };
window.DATE_CONFIG.telegram.relayUrl = 'https://script.google.com/macros/s/x/exec';\n`);
  assert.equal(csp(dir, '--check').status, 1, 'новый адрес в config.js — политика устарела');
  assert.equal(csp(dir).status, 0);
  const p = f => policyOf(fs.readFileSync(path.join(dir, f), 'utf8'));
  for (const f of ['index.html', 'start.html', 'create.html', 'invites.html', 'go.html']) {
    for (const h of ['https://api.example.test', 'https://script.google.com', 'https://script.googleusercontent.com']) assert.ok(p(f)['connect-src'].includes(h), `${f}: ${h}`);
  }
  assert.deepEqual(p('rules.html')['connect-src'], ["'self'"]);
  for (const f of ['index.html', 'start.html', 'create.html']) {
    assert.ok(p(f)['script-src'].includes('https://mc.yandex.ru'), f);
    assert.ok(p(f)['connect-src'].includes('https://mc.yandex.ru'), f);
    assert.ok(p(f)['img-src'].includes('https://mc.yandex.ru'), f);
    assert.ok(!(p(f)['frame-src'] || []).some(x => /yandex/.test(x)), f + ': рамке Метрики счётчик отдал бы адрес вместе с # (имена, данные Telegram)');
  }
  for (const f of ['start.html', 'create.html']) {
    assert.ok(p(f)['connect-src'].includes('https://login.yandex.ru'), f);
    assert.ok(p(f)['img-src'].includes('https://avatars.yandex.net'), f);
  }
});

test('подборки moskva/ и spb/ собираются с политикой', t => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'kuda-seo-'));
  t.after(() => fs.rmSync(out, { recursive: true, force: true }));
  const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts/build-seo.mjs'), '--out=' + out], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const pages = fs.readdirSync(out, { recursive: true }).filter(f => f.endsWith('.html'));
  assert.ok(pages.length > 500, `страниц ${pages.length}`);
  for (const f of pages) checkPage(f, fs.readFileSync(path.join(out, f), 'utf8'));
});
