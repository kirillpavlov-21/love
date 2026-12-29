/* scripts/daily.mjs: что попадает в публичный Pull Request и порядок шагов. Репозиторий, «GitHub» и gh — временные и свои */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { readFileSync, existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as daily from '../../scripts/daily.mjs';
import { renderAutoJs } from '../lib/autojs.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const GIT = existsSync('/Library/Developer/CommandLineTools/usr/bin/git') ? '/Library/Developer/CommandLineTools/usr/bin/git' : 'git';
const TODAY = '2026-10-15';

/* Временный сайт с origin/main: настоящий daily.mjs, остальные скрипты — заглушки, которые пишут своё имя в steps.txt */
async function site(t, stubs = {}) {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'kuda-daily-')));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const repo = path.join(dir, 'site'), home = path.join(dir, 'home');
  const env = { PATH: process.env.PATH, HOME: home, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.org', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.org' };
  const git = (...a) => execFileSync(GIT, ['-C', repo, ...a], { env, encoding: 'utf8' }).trim();
  const put = async (f, s, mode) => { await fs.mkdir(path.dirname(f), { recursive: true }); await fs.writeFile(f, s, { mode }); };
  await put(path.join(home, '.local/bin/gh'), `#!/bin/sh\nfor a in "$@"; do printf '%s' "$a" > "${dir}/pr-body.txt"; done\necho https://example.org/pr/1\n`, 0o755);
  await put(path.join(repo, 'scripts/daily.mjs'), readFileSync(path.join(ROOT, 'scripts/daily.mjs'), 'utf8'));
  for (const s of ['occasions', 'csp', 'build-seo', 'photos-daily']) await put(path.join(repo, `scripts/${s}.mjs`), `import fs from 'node:fs'; fs.appendFileSync(${JSON.stringify(path.join(dir, 'steps.txt'))}, '${s} ' + /v=\\d+/.exec(fs.readFileSync('start.html', 'utf8'))[0] + '\\n');\n${stubs[s] || ''}`);
  await put(path.join(repo, 'start.html'), '<script src="assets/hub.js?v=5"></script>');
  await put(path.join(repo, 'sw.js'), "const VERSION = '2026-10-01.1';");
  await put(path.join(repo, 'assets/events.js'), 'window.KUDA_EVENTS = [\n  { id: "ev-old", start: "2026-10-01", end: "2026-10-01", url: "https://old.example/a" },\n];\n');
  await put(path.join(repo, 'assets/events-spb.js'), '');
  await put(path.join(repo, 'assets/collections.js'), '');
  await put(path.join(repo, 'assets/auto.js'), renderAutoJs({ closed: ['staroe-mesto'], places: {} }));
  await fs.mkdir(path.join(dir, 'origin.git'));
  execFileSync(GIT, ['init', '-q', '--bare', path.join(dir, 'origin.git')], { env });
  git('init', '-q', '-b', 'main');
  git('add', '-A'); git('commit', '-qm', 'начало');
  git('remote', 'add', 'origin', path.join(dir, 'origin.git'));
  git('push', '-q', 'origin', 'main'); git('fetch', '-q', 'origin');
  const run = (...args) => spawnSync(process.execPath, [path.join(repo, 'scripts/daily.mjs'), '--today', TODAY, ...args], { env, encoding: 'utf8', timeout: 60000 });
  return { dir, repo, home, git, put: (f, s) => put(path.join(repo, f), s), run, steps: () => readFileSync(path.join(dir, 'steps.txt'), 'utf8').trim().split('\n'), body: () => readFileSync(path.join(dir, 'pr-body.txt'), 'utf8') };
}

test('newContacts: только домены и телефоны, которых в данных ещё не было', () => {
  const old = '{"url":"https://kassa.example/a","note":"т. 8 (999) 000-00-00"}';
  const now = old + '{"url":"https://kassa.example/b","u2":"https://Evil-Kassa.example/pay?x=1","u3":"http://plain.example/","u4":"javascript:alert(1)","u5":"https://good.example@evil.example/"}'
    + ' звоните +7 999 123-45-67 или 89991234567, IMG_89990001122.jpg, https://kassa.example/89990001133, +7(999)000-00-00';
  assert.deepEqual(daily.newContacts(old, now), { hosts: ['evil-kassa.example', 'good.example@evil.example', 'http: plain.example', 'javascript: alert(1)'], tels: ['+79991234567'] });
  assert.deepEqual(daily.newContacts(now, now), { hosts: [], tels: [] });
});

test('newClosed: места, которые закрыл этот прогон', () => {
  const auto = closed => renderAutoJs({ closed, places: { a: { name: 'А', note: 'x "closed": ["lozh"]' } } });
  assert.deepEqual(daily.newClosed(auto(['a-1']), auto(['a-1', 'patriki', 'spb-put'])), ['patriki', 'spb-put']);
  assert.deepEqual(daily.newClosed('', auto(['a-1'])), ['a-1']);
  assert.deepEqual(daily.newClosed(auto(['a-1']), auto([])), []);
});

test('--publish: в PR — новые домены, телефоны и закрытые места; имён посторонних файлов и путей компьютера нет', async t => {
  const s = await site(t);
  await s.put('assets/auto.js', renderAutoJs({ closed: ['staroe-mesto', 'patriki'], places: {}, events: [{ id: 'ev-x', title: 'Вечер', url: 'https://evil-kassa.example/t', note: 'т. 8 999 123-45-67' }] }));
  await s.put('lichnoe-pismo.txt', 'не для чужих глаз');
  const r = s.run('--publish');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /DAILY_PR=https:\/\/example\.org\/pr\/1/);
  const body = s.body(), commit = s.git('log', '-1', '--format=%B', `auto/daily-${TODAY}`);
  assert.match(body, /## Новые ссылки и телефоны[^\n]*\n\n- `evil-kassa\.example`\n- `\+79991234567`\n/);
  assert.match(body, /## Помечены закрытыми[^\n]*\n\n- `patriki`\n/);
  for (const [name, text] of [['PR', body], ['коммит', commit]]) {
    assert.ok(!text.includes('lichnoe'), name);
    assert.ok(!text.includes(s.home), name);
    assert.match(text, /посторонних файлов: 1/, name);
  }
  assert.match(r.stdout, /lichnoe-pismo\.txt/, 'имена — только в консоли');
  assert.ok(!s.git('show', '--name-only', '--format=', `auto/daily-${TODAY}`).includes('lichnoe'));
});

test('--publish: проверять нечего — в PR так и написано', async t => {
  const s = await site(t);
  await s.put('assets/events-spb.js', '// https://old.example/b\n');
  assert.equal(s.run('--publish').status, 0);
  assert.match(s.body(), /## Новые ссылки и телефоны[^\n]*\n\n- нет\n\n## Помечены закрытыми[^\n]*\n\n- нет\n/);
});

test('порядок: сначала номер версии на страницах, потом политика безопасности, потом страницы для поисковиков', async t => {
  const s = await site(t);
  const r = s.run('--no-photos');
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(s.steps(), ['occasions v=5', 'csp v=6', 'build-seo v=6']);
});

test('политика не сошлась со страницами — обслуживание останавливается; --dry её не трогает', async t => {
  const s = await site(t, { csp: `console.error('start.html: ' + ${JSON.stringify(os.tmpdir())}); process.exit(1);` });
  assert.equal(s.run('--no-photos').status, 1);
  assert.deepEqual(s.steps().map(l => l.split(' ')[0]), ['occasions', 'csp'], 'до страниц для поисковиков не дошло');
  assert.ok(!existsSync(path.join(s.repo, '.daily-report.md')));
  const d = await site(t);
  assert.equal(d.run('--dry').status, 0);
  assert.deepEqual(d.steps().map(l => l.split(' ')[0]), ['occasions']);
});

test('ошибка скрипта в отчёте для PR — без путей этого компьютера', async t => {
  const s = await site(t, { 'photos-daily': `console.error('нет файла ' + process.env.HOME + '/.kuda/x'); process.exit(1);` });
  assert.equal(s.run().status, 0);
  const report = readFileSync(path.join(s.repo, '.daily-report.md'), 'utf8');
  assert.match(report, /photos-daily\.mjs: ошибка.*нет файла/);
  assert.ok(!report.includes(s.home), report);
});
