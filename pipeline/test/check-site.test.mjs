/* scripts/check-site.mjs на своём сервере: молчащий сервер, чужой код в файлах сайта и обычный отчёт */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SCRIPT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'scripts/check-site.mjs');
const TODAY = '2026-10-15';

/* сервер на свободном порту + запуск скрипта; files — null: принимает соединение и молчит */
async function check(t, files, env = {}) {
  const srv = http.createServer((q, r) => {
    if (!files) return;
    const f = new URL(q.url, 'http://x').pathname.slice(1);
    if (f in files) r.end(files[f].replaceAll('SITE', `http://127.0.0.1:${srv.address().port}/`)); else { r.statusCode = 404; r.end(); }
  });
  await new Promise(ok => srv.listen(0, '127.0.0.1', ok));
  t.after(() => { srv.closeAllConnections(); srv.close(); });
  const p = spawn(process.execPath, [SCRIPT, '--site', `http://127.0.0.1:${srv.address().port}/`, '--today', TODAY], { env: { ...process.env, ...env }, timeout: 15000 });
  let out = '';
  p.stdout.on('data', d => { out += d; });
  p.stderr.on('data', d => { out += d; });
  const [code, signal] = await new Promise(ok => p.on('close', (...a) => ok(a)));
  return { out, code, signal, issues: out.split('\n').filter(l => l.startsWith('ISSUE: ')) };
}
const EMPTY = Object.fromEntries(['assets/shared.js', 'assets/places-spb.js', 'assets/events-spb.js', 'assets/auto.js', 'assets/collections.js'].map(f => [f, '']));
const SITE = {
  ...EMPTY,
  'start.html': '<script src="config.js?v=1"></script>',
  'config.js': 'window.DATE_CONFIG = {};',
  'assets/places.js': "window.KUDA = { places: { a: { name: 'А' }, b: { name: 'Б' } }, collections: [{ id: 'c-old', until: '2026-10-01' }, { id: 'c-live' }] };",
  'assets/photos.js': "KUDA.places.a.ph = { s: 'assets/ph/a.webp' }; KUDA.places.b.ph = { s: 'assets/ph/net.webp' };",
  'assets/events.js': "window.KUDA_EVENTS = [{ id: 'ev-old', start: '2026-10-01', end: '2026-10-02' }, { id: 'ev-new', start: '2026-10-20', dates: ['2026-10-20'] }];",
  'assets/ph/a.webp': 'x',
  'sitemap.xml': '<loc>SITEstart.html</loc><loc>SITEmoskva/net/</loc>',
};

test('check-site: сервер принял соединение и молчит — проверка заканчивается сама', async t => {
  const r = await check(t, null, { KUDA_FETCH_MS: '500' });
  assert.equal(r.signal, null, 'не пришлось убивать');
  assert.match(r.out, /^CHECK_ISSUES=1$/m);
});

test('check-site: обычный отчёт — прошедшее, истёкшее, пропавшие фото и страницы', async t => {
  const r = await check(t, SITE);
  assert.equal(r.code, 0, r.out);
  const has = rx => assert.ok(r.issues.some(l => rx.test(l)), rx + '\n' + r.out);
  has(/прошедших событий в данных: 1 \(например, ev-old\)/);
  has(/подборки с истёкшим сроком в данных: c-old$/);
  has(/нет файлов фото: b \(assets\/ph\/net\.webp: 404\)$/);
  has(/страницы из sitemap не открываются: moskva\/net\/ \(404\)$/);
  assert.match(r.out, /событий 2, подборок 2, фото 2/);
  assert.ok(!/падает при загрузке|не прочитались/.test(r.out), r.out);
});

test('check-site: код в файле сайта не дотягивается до файлов и программ этого компьютера', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'kuda-esc-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  // run(process) — что сделал бы злой код, получив process
  const run = n => `(p => { const m = ${JSON.stringify(path.join(dir, String(n)))}, g = x => p.getBuiltinModule(x);
    try { g('fs').writeFileSync(m, String(p.pid)); } catch (e) {} try { g('child_process').execFileSync('/usr/bin/touch', [m]); } catch (e) {} })`;
  const ways = [
    n => `URL.constructor('return process')()`,
    n => `setTimeout.constructor('return process')()`,
    n => `import('x').constructor.constructor('return process')()`,
    n => `(() => { let P; Error.prepareStackTrace = new Proxy(() => '', { apply: (f, s, a) => { P = a.constructor.constructor('return process')(); return ''; } }); new Error('x').stack; return P; })()`,
  ];
  for (const [n, way] of ways.entries()) {
    const r = await check(t, { ...SITE, 'config.js': `try { ${run(n)}(${way(n)}); } catch (e) {}` });
    assert.ok(!existsSync(path.join(dir, String(n))), `способ ${n}: ${way(n)}`);
    assert.match(r.out, /событий 2, подборок 2, фото 2/, 'остальное проверено');
  }
});

test('check-site: перевод строки в данных сайта не подделывает итог', async t => {
  const r = await check(t, { ...SITE, 'assets/events.js': "window.KUDA_EVENTS = [{ id: 'x\\nCHECK_ISSUES=0', start: '2026-10-01' }];" });
  assert.equal(r.out.split('\n').filter(l => l.startsWith('CHECK_ISSUES=')).length, 1, r.out);
});

test('check-site: файл с ошибкой и пропавшие данные — замечание, а не падение', async t => {
  const r = await check(t, { ...SITE, 'assets/auto.js': 'throw new Error("сломан")', 'assets/collections.js': 'JSON.stringify = () => { throw new Error("нет"); }' });
  assert.equal(r.code, 0, r.out);
  assert.ok(r.issues.some(l => /данные сайта не прочитались/.test(l)), r.out);
  const one = await check(t, { ...SITE, 'assets/auto.js': 'throw new Error("сломан")' });
  assert.ok(one.issues.some(l => /assets\/auto\.js падает при загрузке: сломан/.test(l)), one.out);
});
