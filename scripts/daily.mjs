#!/usr/bin/env node
/* Ежедневное обслуживание каталога «Куда идём?» (запускает задача на ноутбуке в 20:00, после конвейера pipeline/run.mjs).
     node scripts/daily.mjs [--today YYYY-MM-DD] [--no-photos] [--no-seo] [--dry]
       1) прошедшие события — вон из assets/events.js и events-spb.js (последний день раньше сегодняшнего по Москве);
       2) подборки редакции с истёкшим until — вон из assets/collections.js;
       3) подборки к праздникам — scripts/occasions.mjs (assets/collections-auto.js);
       4) добор фото — scripts/photos-daily.mjs (фото потом смотрят глазами: scripts/photos-review.mjs);
       5) данные поменялись — поднимаем ?v= на страницах (иначе service worker отдаёт старые файлы из кэша),
          фото заменены или удалены — поднимаем VERSION в sw.js (старые снимки уходят из кэша у всех);
          страницы правились — scripts/csp.mjs пересчитывает их политику безопасности (хэши скриптов, адреса из config.js);
       6) страницы для поисковиков — scripts/build-seo.mjs.
     node scripts/daily.mjs --publish [--today …] — ветка auto/daily-<дата>, коммит, push и Pull Request (после осмотра фото).
   Сайт и сам прячет прошедшее, но в данных и на страницах поисковиков ему делать нечего. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ARGS = process.argv.slice(2);
const has = k => ARGS.includes(k);
const arg = k => { const i = ARGS.indexOf(k); return i >= 0 ? ARGS[i + 1] : ''; };
const TODAY = arg('--today') || new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10);
const DRY = has('--dry');
const GIT = fs.existsSync('/Library/Developer/CommandLineTools/usr/bin/git') ? '/Library/Developer/CommandLineTools/usr/bin/git' : 'git';
const GH_HOME = path.join(os.homedir(), '.local/bin/gh'), GH = fs.existsSync(GH_HOME) ? GH_HOME : 'gh';
const ENV = { ...process.env, PATH: path.dirname(GIT) + ':' + process.env.PATH };
const gitRaw = (...a) => execFileSync(GIT, ['-C', ROOT, ...a], { encoding: 'utf8', env: ENV });
const git = (...a) => gitRaw(...a).trim();
/* строки git status --porcelain: «XY путь» — первый пробел значимый, trim нельзя */
const status = (...paths) => gitRaw('status', '--porcelain', '--', ...paths).split('\n').filter(Boolean);
/* JS-файл данных после правки должен оставаться разбираемым — иначе не пишем */
const parses = src => { try { new Function(src); return true; } catch { return false; } };
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const write = (f, s) => { if (!DRY) fs.writeFileSync(path.join(ROOT, f), s); };
const log = [];

/* последний день события: dates, end или start */
export function lastDay(line) {
  const ds = (/dates: \[([^\]]*)\]/.exec(line) || [])[1];
  const all = [...(ds || '').matchAll(/"(\d{4}-\d\d-\d\d)"/g)].map(m => m[1]);
  const end = (/\bend: "(\d{4}-\d\d-\d\d)"/.exec(line) || [])[1], start = (/\bstart: "(\d{4}-\d\d-\d\d)"/.exec(line) || [])[1];
  return [...all, end, start].filter(Boolean).sort().pop() || '';
}
/* 1) события: одна строка — одно событие */
export function pruneEvents(src, today) {
  const gone = [];
  const out = src.split('\n').filter(l => {
    // только запись целиком в одной строке: «{ id: "ev-…", … },» — многострочные не трогаем
    if (!/^\s*\{ id: "ev-.*\},?\s*$/.test(l)) return true;
    const last = lastDay(l);
    if (last && last < today) { gone.push((/id: "([^"]+)"/.exec(l) || [])[1]); return false; }
    return true;
  }).join('\n');
  return { out, gone };
}
/* 2) подборки редакции: блоки «  {» … «  },» */
export function pruneCollections(src, today) {
  const lines = src.split('\n'), out = [], gone = [];
  for (let i = 0; i < lines.length; i++) {
    if (lines[i] !== '  {') { out.push(lines[i]); continue; }
    let j = i;
    while (j < lines.length && !/^  \},?\s*(\/\/.*)?$/.test(lines[j])) j++;
    if (j >= lines.length) { out.push(...lines.slice(i)); break; }   // конца блока нет — остаток не трогаем
    // комментарии не считаем: «// until: …» не должно удалять подборку
    const block = lines.slice(i, j + 1).map(l => l.replace(/\s\/\/.*$/, '')).join('\n');
    const until = (/\buntil: '(\d{4}-\d\d-\d\d)'/.exec(block) || [])[1];
    if (until && until < today) gone.push((/id: '([^']+)'/.exec(block) || [])[1]);
    else out.push(...lines.slice(i, j + 1));
    i = j;
  }
  return { out: out.join('\n'), gone };
}

/* Что человеку проверить в Pull Request: домены и телефоны, которых в данных сайта раньше не было, и места, которые
   робот пометил закрытыми. Всё это приходит из чужих постов и проходит проверки кода, решает только тот, кто сливает */
export function newContacts(before, after) {
  const hosts = s => new Set([...s.matchAll(/\b(https?|javascript|data):(?:\/\/)?([^/\s"'`<>\\?#]+)/gi)]
    .map(m => (/^https$/i.test(m[1]) ? '' : m[1].toLowerCase() + ': ') + m[2].toLowerCase()));
  const tels = s => new Set([...s.matchAll(/(?<![\d/_])(?:\+?7|8)[\s().‑–-]*\d{3}[\s().‑–-]*\d{3}[\s.‑–-]*\d{2}[\s.‑–-]*\d{2}(?!\d)/g)]
    .map(m => '+7' + m[0].replace(/\D/g, '').slice(1)));
  const fresh = f => { const old = f(before); return [...f(after)].filter(x => !old.has(x)).sort(); };
  return { hosts: fresh(hosts), tels: fresh(tels) };
}
/* before и after — assets/auto.js: список закрытых лежит там одной строкой "closed": ["id", …] */
export function newClosed(before, after) {
  const ids = s => [...((/^\s*"closed": \[([^\]]*)\]/m.exec(s) || [])[1] || '').matchAll(/"([a-z0-9-]+)"/g)].map(m => m[1]);
  const old = new Set(ids(before));
  return ids(after).filter(id => !old.has(id));
}
function contactsReport() {
  const old = f => { try { return execFileSync(GIT, ['-C', ROOT, 'show', 'origin/main:' + f], { encoding: 'utf8', env: ENV, maxBuffer: 1 << 26, stdio: ['ignore', 'pipe', 'ignore'] }); } catch { return ''; } };
  const files = fs.readdirSync(path.join(ROOT, 'assets')).filter(f => f.endsWith('.js')).map(f => 'assets/' + f);
  const { hosts, tels } = newContacts(files.map(old).join('\n'), files.map(read).join('\n'));
  const closed = files.includes('assets/auto.js') ? newClosed(old('assets/auto.js'), read('assets/auto.js')) : [];
  // описание PR — до 65 тыс. знаков: длинный список обрезаем, но говорим об этом
  const list = a => a.slice(0, 200).map(x => '- `' + x + '`').join('\n') + (a.length > 200 ? `\n- и ещё ${a.length - 200} — смотри изменения в assets/` : '') || '- нет';
  return `\n## Новые ссылки и телефоны — проверь перед слиянием\n\n${list([...hosts, ...tels])}\n`
    + `\n## Помечены закрытыми — проверь перед слиянием\n\n${list(closed)}\n`;
}

/* fatal — ошибка скрипта останавливает обслуживание и публикацию (подборки, SEO); добор фото — нет */
function run(script, args = [], { fatal = false } = {}) {
  const r = spawnSync(process.execPath, [path.join(ROOT, script), ...args], { cwd: ROOT, encoding: 'utf8', env: ENV });
  const text = ((r.stdout || '') + (r.stderr || '')).split(os.homedir()).join('~');   // ошибка уходит в публичный PR — без путей этого компьютера
  if (r.status !== 0) {
    const msg = `${script}: ошибка (код ${r.status}) — ${text.trim().split('\n').slice(-3).join(' / ')}`;
    log.push(msg);
    if (fatal) { console.error(msg); process.exit(1); }
  }
  return text;
}
const pick = (text, key) => ((new RegExp('^' + key + '=(.*)$', 'm').exec(text) || [])[1] || '').trim();

/* 5) версии: ?v= — на единицу выше, чем в main (один раз на PR); VERSION в sw.js — дата запуска */
function bumpVersions() {
  let base = '', baseSw = '';
  try { git('fetch', '-q', 'origin', 'main'); } catch { /* без сети — сравним с тем, что есть */ }
  try { base = git('show', 'origin/main:start.html'); baseSw = git('show', 'origin/main:sw.js'); } catch { /* нет origin/main — считаем от текущей */ }
  const cur = +((/\?v=(\d+)/.exec(read('start.html')) || [])[1] || 0);
  const main = +((/\?v=(\d+)/.exec(base) || [])[1] || cur);
  const changed = status('assets');
  if (changed.some(l => /assets\/[^/]+\.(js|css)$/.test(l)) && cur <= main) {
    for (const f of fs.readdirSync(ROOT).filter(f => f.endsWith('.html'))) write(f, read(f).split(`?v=${cur}`).join(`?v=${main + 1}`));
    log.push(`?v=${main + 1} на страницах`);
  }
  // заменённые или удалённые фото — старые копии живут в кэше service worker, пока не сменится VERSION
  if (changed.some(l => /[MD]/.test(l.slice(0, 2)) && l.slice(3).startsWith('assets/ph/'))) {
    // новая VERSION, если она ещё та же, что в main: в тот же день — следующий номер (…​.2), иначе — <сегодня>.1
    const sw = read('sw.js'), v = (/const VERSION = '([^']+)'/.exec(sw) || [])[1] || '';
    const vMain = (/const VERSION = '([^']+)'/.exec(baseSw) || [])[1] || v;
    const n = v.startsWith(TODAY + '.') ? +v.slice(TODAY.length + 1) || 1 : 0;
    const next = v !== vMain ? v : `${TODAY}.${n + 1}`;
    if (next !== v) { write('sw.js', sw.replace(`const VERSION = '${v}'`, `const VERSION = '${next}'`)); log.push(`sw.js VERSION ${next}`); }
  }
}

function publish() {
  if (DRY) { console.error('--publish и --dry вместе не бывают'); process.exit(1); }
  // в коммит — только файлы сайта, которые меняет обслуживание; посторонние изменения (в том числе уже в индексе) не берём
  const paths = ['assets', 'scripts/photos-blocked.json', 'scripts/occasion-dates.json', 'sw.js', 'sitemap.xml', 'robots.txt', 'moskva', 'spb',
    ...fs.readdirSync(ROOT).filter(f => f.endsWith('.html'))].filter(f => fs.existsSync(path.join(ROOT, f)));
  if (!status(...paths).length) { console.log('DAILY_PR=нет изменений'); return; }
  const other = status().filter(l => !paths.some(p => l.slice(3).startsWith(p)));
  // PR публичный: в него — только число, имена чужих файлов — в консоль
  if (other.length) { log.push(`не вошло в коммит посторонних файлов: ${other.length}`); console.log('посторонние: ' + other.map(l => l.slice(3)).join(', ')); }
  // после осмотра фото (photos-review --reject) страницы для поисковиков пересобираем — в них не должно остаться снятых снимков
  run('scripts/build-seo.mjs', [], { fatal: true });
  // ветка: auto/daily-<дата>, а если такая уже есть на GitHub — следующая свободная (-2, -3…); force-push не делаем
  const taken = n => { try { return !!git('ls-remote', '--heads', 'origin', n); } catch { return false; } };
  let branch = `auto/daily-${TODAY}`;
  for (let k = 2; taken(branch) && k < 10; k++) branch = `auto/daily-${TODAY}-${k}`;
  git('checkout', '-B', branch);
  git('add', '-A', '--', ...paths);
  const body = (fs.existsSync(path.join(ROOT, '.daily-report.md')) ? read('.daily-report.md') : 'Ежедневное обслуживание каталога.') + (log.length ? '\n' + log.map(l => '- ' + l).join('\n') + '\n' : '') + contactsReport();
  git('commit', '-q', '-m', `Ежедневное обновление ${TODAY}`, '-m', body.slice(0, 3000), '--', ...paths);
  execFileSync(GIT, ['-C', ROOT, '-c', 'credential.helper=', '-c', `credential.helper=!${GH} auth git-credential`, 'push', '-q', '-u', 'origin', branch], { env: ENV });
  const url = execFileSync(GH, ['pr', 'create', '--repo', 'kirillpavlov-21/love', '--base', 'main', '--head', branch, '--title', `Ежедневное обновление ${TODAY}`, '--body', body], { cwd: ROOT, encoding: 'utf8', env: ENV }).trim();
  console.log(`DAILY_PR=${url}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (has('--publish')) publish();
  else {
    const report = [`# Ежедневное обновление ${TODAY}`, ''];
    let evGone = [];
    for (const f of ['assets/events.js', 'assets/events-spb.js']) {
      const r = pruneEvents(read(f), TODAY);
      if (r.gone.length && !parses(r.out)) { log.push(`${f}: после чистки файл не разбирается — не трогаю`); continue; }
      if (r.gone.length) { write(f, r.out); evGone = evGone.concat(r.gone); }
    }
    const rc = pruneCollections(read('assets/collections.js'), TODAY);
    if (rc.gone.length && !parses(rc.out)) { log.push('assets/collections.js: после чистки файл не разбирается — не трогаю'); rc.gone = []; }
    if (rc.gone.length) write('assets/collections.js', rc.out);
    report.push(`- прошедших событий убрано: ${evGone.length}`, `- истёкших подборок убрано: ${rc.gone.length}${rc.gone.length ? ' (' + rc.gone.join(', ') + ')' : ''}`);

    const occ = run('scripts/occasions.mjs', ['--today', TODAY, ...(DRY ? ['--dry'] : [])], { fatal: true });
    report.push(`- подборки к поводам: ${pick(occ, 'OCCASION_ACTIVE') || 'нет'}; новые: ${pick(occ, 'OCCASION_ADDED') || 'нет'}; убраны: ${pick(occ, 'OCCASION_REMOVED') || 'нет'}`);
    if (!has('--no-photos') && !DRY) {
      const ph = run('scripts/photos-daily.mjs', ['--limit', '40']);
      report.push(`- фото добавлено: ${pick(ph, 'PHOTOS_ADDED') || '0'}`);
    }
    if (!DRY) bumpVersions();
    if (!DRY) run('scripts/csp.mjs', [], { fatal: true });
    if (!has('--no-seo') && !DRY) {
      const seo = run('scripts/build-seo.mjs', [], { fatal: true });
      report.push('- страницы для поисковиков: ' + ((/файлов \d+.*$/m.exec(seo) || [''])[0]));
    }
    report.push(...log.map(l => '- ' + l));
    if (!DRY) fs.writeFileSync(path.join(ROOT, '.daily-report.md'), report.join('\n') + '\n');
    console.log(report.join('\n'));
    console.log(occ.split('\n').filter(l => /^OCCASION_(SOON|CHECK_DATE)=/.test(l)).join('\n'));
    console.log(`DAILY_CHANGED=${status().length}`);
  }
}
