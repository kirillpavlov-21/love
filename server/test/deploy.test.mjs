/* Скрипты установки deploy/vps/*.sh и server/yc/deploy.sh: запускаем целиком во временной папке, а docker, ufw, yc,
   curl и rclone — заглушки, которые записывают вызовы. Настоящие Docker, Caddy и Yandex Cloud этим не проверены. */
import { describe, it, before, beforeEach, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, execFileSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, openSync, closeSync, readFileSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { world } from './helpers.mjs';

const ROOT = join(import.meta.dirname, '../..');
const read = p => readFileSync(p, 'utf8');
const mode = p => (statSync(p).mode & 0o777).toString(8);

let T, BIN, env;
const at = (...p) => join(T, ...p);
const calls = () => (existsSync(at('calls')) ? read(at('calls')) : '');
const tmp = name => realpathSync(mkdtempSync(join(tmpdir(), name)));
/* Заглушки создаём один раз на раздел: macOS долго проверяет каждый новый исполняемый файл */
function stubs(list) {
  before(() => {
    BIN = tmp('kuda-stubs-');
    for (const [name, body] of Object.entries(list)) {
      writeFileSync(join(BIN, name), `#!/bin/bash\nprintf '%s\\n' "${name} $*" >> "$T/calls"\n${body}\n`);
      chmodSync(join(BIN, name), 0o755);
    }
  });
  after(() => rmSync(BIN, { recursive: true, force: true }));
}
/* Скрипт как есть, только системные папки — внутри временной */
function run(file, args = [], extra = {}) {
  const text = read(file).replaceAll('/opt/kuda', at('opt/kuda')).replaceAll('/etc/', at('etc/')).replaceAll('/usr/local/sbin', at('sbin'));
  const r = spawnSync('bash', ['-s', '--', ...args], { input: text, env: { ...env, ...extra }, encoding: 'utf8' });
  return { status: r.status, out: r.stdout, err: r.stderr };
}
beforeEach(() => {
  T = tmp('kuda-deploy-');
  for (const d of ['sbin', 'etc/cron.d', 'opt', 'data']) mkdirSync(at(d), { recursive: true });
  env = {
    PATH: BIN + ':' + process.env.PATH, HOME: T, TMPDIR: T, T, NODE: process.execPath, LC_ALL: 'en_US.UTF-8', NODE_NO_WARNINGS: '1',
    GIT_CONFIG_GLOBAL: '/dev/null', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.invalid',
  };
});
afterEach(() => rmSync(T, { recursive: true, force: true }));

describe('deploy/vps/setup.sh', () => {
  const git = (...a) => execFileSync('git', ['-C', at('repo'), ...a], { env, encoding: 'utf8' });
  const commit = files => {
    for (const [f, s] of Object.entries(files)) { mkdirSync(join(at('repo', f), '..'), { recursive: true }); writeFileSync(at('repo', f), s); }
    git('add', '-A', '-f'); git('commit', '-qm', 'x');
  };
  const setup = (args = ['api.kuda.example', 'kuda.example'], extra = {}) => run(join(ROOT, 'deploy/vps/setup.sh'), args, { REPO: 'file://' + at('repo'), ...extra });
  const conf = () => Object.fromEntries(read(at('etc/kuda/.env')).trim().split('\n').map(l => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
  const passOf = r => (r.out.match(/Пароль модерации[^\n]*\n([0-9a-f]{48})\n/) || [])[1];
  const cron = () => read(at('etc/cron.d/kuda'));

  beforeEach(() => {
    mkdirSync(at('repo'));
    git('init', '-q', '-b', 'main');
    for (const p of ['deploy', 'server/lib', '.gitignore']) cpSync(join(ROOT, p), at('repo', p), { recursive: true });
    commit({ 'config.js': "window.DATE_CONFIG = {\n  auth: {\n    yandexClientId: 'abc123def456',\n  },\n};\n", 'start.html': 'v1' });
  });
  stubs({
    id: 'echo 0', ufw: '', curl: '',
    // docker run с папкой из -v — это настоящий node на том же файле
    docker: `case "$*" in *"$FAIL"*) [ -n "$FAIL" ] && exit 1 ;; esac
if [ "$1" = run ]; then
  while [ $# -gt 1 ]; do [ "$1" = -v ] && m="$2"; shift; done
  src="\${m%%:*}"; dst="\${m#*:}"; exec "$NODE" "$src\${1#"\${dst%%:*}"}"
fi`,
  });

  it('секреты: в файле только хэш пароля, пароль показан один раз и подходит; права 600', async () => {
    const r = setup();
    assert.equal(r.status, 0, r.err);
    const pw = passOf(r), e = conf();
    assert.match(e.ADMIN_TOKEN, /^scrypt:[0-9a-f]{32}:[0-9a-f]{64}$/);
    assert.match(e.HASH_SALT, /^[0-9a-f]{48}$/);
    assert.equal(e.YANDEX_CLIENT_ID, 'abc123def456');                  // из config.js сайта
    assert.match(e.ALLOWED_ORIGINS, / https:\/\/kuda\.example$/);
    assert.deepEqual([mode(at('etc/kuda')), mode(at('etc/kuda/.env'))], ['700', '600']);
    assert.ok(!read(at('etc/kuda/.env')).includes(pw) && !calls().includes(pw));   // и в параметрах docker его нет
    const w = await world('sqlite', { env: e });
    assert.equal((await w.login({ password: pw })).r.status, 200);
    await w.cleanup();
  });

  it('повторный запуск не меняет секреты и свои строки, обновляет адреса; пароль второй раз не показан', () => {
    setup();
    writeFileSync(at('etc/kuda/.env'), read(at('etc/kuda/.env')) + 'TZ=Europe/Moscow\n');
    const a = conf();
    const r = setup(['api.new.example', 'new.example']);
    assert.equal(r.status, 0, r.err);
    const b = conf();
    assert.deepEqual([b.ADMIN_TOKEN, b.HASH_SALT, b.TZ], [a.ADMIN_TOKEN, a.HASH_SALT, 'Europe/Moscow']);
    assert.match(b.SITE_ORIGINS, / https:\/\/new\.example\/$/);
    assert.equal(read(at('etc/kuda/.env')).match(/ALLOWED_ORIGINS=/g).length, 1);
    assert.equal(passOf(r), undefined);
    assert.match(read(at('etc/kuda/Caddyfile')), /^api\.new\.example \{$/m);
  });

  it('запросы не вытесняют из журнала подозрительное: построчная запись выключена, но включить её для отладки можно', () => {
    setup();
    assert.equal(conf().LOG_REQUESTS, '0');
    writeFileSync(at('etc/kuda/.env'), read(at('etc/kuda/.env')).replace('LOG_REQUESTS=0', 'LOG_REQUESTS=1'));
    setup();
    assert.equal(conf().LOG_REQUESTS, '1');
  });

  it('GitHub не ответил при обновлении — скрипт останавливается, а не пишет «Готово» на старом коде', () => {
    setup();
    renameSync(at('repo'), at('repo.off'));
    writeFileSync(at('calls'), '');
    const r = setup();
    assert.notEqual(r.status, 0);
    assert.doesNotMatch(r.out, /Готово/);
    assert.doesNotMatch(calls(), /docker/);
  });

  it('установка упала на полпути — пароль всё равно показан: в файле его уже не прочитать', () => {
    const r = setup(undefined, { FAIL: 'pull caddy' });
    assert.notEqual(r.status, 0);
    assert.match(passOf(r), /^[0-9a-f]{48}$/);
  });

  it('cron под root не запускает ничего из репозитория', () => {
    setup();
    assert.doesNotMatch(cron(), /docker|deploy\/vps/);
    assert.match(cron(), new RegExp(`^10 4 \\* \\* \\* root ${at('sbin/kuda-backup')} `, 'm'));
    assert.equal(mode(at('sbin/kuda-backup')), '700');
    assert.equal(read(at('sbin/kuda-backup')), read(join(ROOT, 'deploy/vps/backup.sh')));
    setup(['api.kuda.example']);
    assert.doesNotMatch(cron(), /git/);                                 // без зеркала сайта обновлять нечего
  });

  it('зеркало сайта обновляется, а секреты и Caddyfile чужой коммит не подменит и в папку сайта они не попадают', () => {
    setup();
    assert.equal(execFileSync('git', ['-C', at('opt/kuda'), 'status', '--porcelain', '--ignored'], { env, encoding: 'utf8' }), '');
    const before = [read(at('etc/kuda/.env')), read(at('etc/kuda/Caddyfile'))];
    symlinkSync('/data/caddy', at('repo/keys'));
    commit({ 'start.html': 'v2', 'deploy/vps/.env': 'ADMIN_TOKEN=attacker-known-value\n', 'deploy/vps/Caddyfile': 'evil\n', 'deploy/vps/backup.sh': 'evil\n' });
    writeFileSync(at('calls'), '');
    const line = cron().split('\n').find(l => l.startsWith('*/15 '));
    execFileSync('bash', ['-c', line.split(' ').slice(6).join(' ')], { env });
    assert.equal(read(at('opt/kuda/start.html')), 'v2');
    assert.ok(!lstatSync(at('opt/kuda/keys')).isSymbolicLink());         // иначе зеркало отдало бы файлы из контейнера Caddy
    assert.deepEqual([read(at('etc/kuda/.env')), read(at('etc/kuda/Caddyfile'))], before);
    assert.doesNotMatch(read(at('sbin/kuda-backup')), /evil/);
    assert.equal(calls(), '');
    const yml = read(join(ROOT, 'deploy/vps/docker-compose.yml'));
    assert.match(yml, /env_file: \/etc\/kuda\/\.env/);
    assert.match(yml, /- \/etc\/kuda\/Caddyfile:\/etc\/caddy\/Caddyfile:ro/);
  });

  it('базовые образы обновляются при каждом запуске, Caddy не закреплён на старой версии и перечитывает настройки', () => {
    setup();
    const c = calls().split('\n').filter(l => l.startsWith('docker compose'));
    assert.deepEqual(c, ['docker compose pull caddy', 'docker compose build --pull', 'docker compose up -d', 'docker compose restart caddy']);
    assert.match(read(join(ROOT, 'deploy/vps/docker-compose.yml')), /image: caddy:2\s/);
  });

  it('HTTPS закреплён (HSTS) и у API, и у зеркала; число подключений к SSH ограничено', () => {
    setup();
    const blocks = read(at('etc/kuda/Caddyfile')).split(/^(?=\S+ \{$)/m);
    assert.equal(blocks.length, 2);
    for (const b of blocks) assert.match(b, /^ {2}header Strict-Transport-Security "max-age=31536000"$/m);
    assert.match(calls(), /^ufw limit 22\/tcp$/m);
    assert.doesNotMatch(calls(), /ufw allow 22/);
  });

  it('журналы обоих контейнеров ограничены по размеру, у API нет лишних прав', () => {
    const [head, api, caddy] = read(join(ROOT, 'deploy/vps/docker-compose.yml')).split(/^ {2}(?=api:|caddy:)/m);
    assert.match(head, /x-logging: &logging[^\n]*\n {2}driver: json-file\n {2}options: \{ max-size: "\d+m", max-file: "\d+" \}/);
    for (const s of [api, caddy]) assert.match(s, /^ {4}logging: \*logging$/m);
    assert.match(api, /cap_drop: \[ALL\]\n {4}security_opt: \["no-new-privileges:true"\]/);
  });
});

describe('deploy/vps/backup.sh и восстановление', () => {
  const db = (file, sql) => { const d = new DatabaseSync(file); const r = d.prepare(sql).all().map(x => x.v); d.close(); return r; };
  beforeEach(() => {
    mkdirSync(at('opt/kuda/deploy/vps'), { recursive: true });
    mkdirSync(at('etc/kuda'));
    const d = new DatabaseSync(at('data/kuda.db'));
    d.exec("CREATE TABLE t (v TEXT); INSERT INTO t VALUES ('старое')");
    d.close();
  });
  stubs({
    rclone: '',
    // docker compose exec/cp: «контейнер» — папка data; при копировании запоминаем, кому видна папка с копиями
    docker: `case "$*" in
  "compose exec -T api node -e"*) js="\${!#}"; exec "$NODE" -e "\${js//\\/data\\//$T/data/}" ;;
  "compose cp api:/data/backup.db "*) ls -ld "\${4%/*}" | cut -c1-10 > "$T/dirmode"; [ -z "$FAIL" ] || exit 1; umask 022; cat "$T/data/backup.db" > "$4" ;;
  "compose exec -T api rm -f /data/backup.db") rm -f "$T/data/backup.db" ;;
esac`,
  });
  const backup = extra => run(join(ROOT, 'deploy/vps/backup.sh'), [], extra);

  it('копия закрыта от других с самого начала, в контейнере не остаётся, у другого провайдера живёт 14 дней', () => {
    writeFileSync(at('etc/kuda/backup.env'), 'RCLONE_REMOTE=kuda-crypt:\n');
    const r = backup();
    assert.equal(r.status, 0, r.err);
    const file = r.out.match(/^backup: (.+)$/m)[1];
    assert.equal(read(at('dirmode')).trim(), 'drwx------');
    assert.equal(mode(file), '600');
    assert.deepEqual(db(file, 'SELECT v FROM t'), ['старое']);
    assert.ok(!existsSync(at('data/backup.db')));
    assert.match(calls(), new RegExp(`^rclone copy ${file} kuda-crypt: --quiet$`, 'm'));
    assert.match(calls(), /^rclone delete kuda-crypt: --min-age 14d --include kuda-\*\.db --quiet$/m);
  });

  it('копирование не удалось — копия в контейнере всё равно удалена', () => {
    assert.notEqual(backup({ FAIL: '1' }).status, 0);
    assert.ok(!existsSync(at('data/backup.db')));
  });

  it('восстановление копии (rm журнала WAL + cat поверх базы) возвращает данные копии, даже если рядом остался журнал WAL', () => {
    const file = backup().out.match(/^backup: (.+)$/m)[1];
    // «живая» база: записи после копии ещё в WAL, соединение оборвалось без закрытия
    const live = new DatabaseSync(at('data/kuda.db'));
    live.exec("PRAGMA journal_mode = WAL; INSERT INTO t VALUES ('новое')");
    for (const s of ['', '-wal', '-shm']) cpSync(at('data/kuda.db' + s), at('crash.db' + s));
    live.close();
    for (const s of ['', '-wal', '-shm']) cpSync(at('crash.db' + s), at('data/kuda.db' + s));
    const cmd = 'rm -f /data/kuda.db-* && cat > /data/kuda.db';   // так же восстанавливают базу на сервере: docker compose run … api sh -c '…' < копия
    const fd = openSync(file, 'r');
    const r = spawnSync('sh', ['-c', cmd.replaceAll('/data/', at('data/'))], { stdio: [fd, 'pipe', 'pipe'], encoding: 'utf8' });
    closeSync(fd);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(db(at('data/kuda.db'), 'SELECT v FROM t'), ['старое']);
    assert.deepEqual(db(at('data/kuda.db'), 'PRAGMA integrity_check').length, 1);
  });
});

describe('server/yc/deploy.sh', { skip: spawnSync('jq', ['--version']).error ? 'нет jq' : false }, () => {
  const deploy = extra => run(at('repo/server/yc/deploy.sh'), [], { ALLOWED_ORIGINS: 'https://kuda.example', ...extra });
  const secret = () => Object.fromEntries(JSON.parse(read(at('payload'))).map(x => [x.key, x.text_value]));
  const passOf = r => (r.out.match(/Пароль модерации[^\n]*\n(\w{32})\n/) || [])[1];

  beforeEach(() => {
    // копия без node_modules: скрипт запускает npm ci
    for (const p of ['server/lib', 'server/yc', 'server/package.json']) cpSync(join(ROOT, p), at('repo', p), { recursive: true });
    writeFileSync(at('repo/config.js'), "  auth: {\n    yandexClientId: 'abc123def456',\n  },\n");
    // скрипт приходит в bash через stdin, поэтому папку сервера подставляем сами
    const f = at('repo/server/yc/deploy.sh');
    writeFileSync(f, read(f).replace(/^SERVER_DIR=.*$/m, `SERVER_DIR="${at('repo/server')}"`));
  });
  stubs({
    npm: '', zip: '',
    node: '[ "$1" = --input-type=module ] || exec "$NODE" "$@"',     // создание таблиц в YDB не проверяем
    curl: `case "$*" in *functions.yandexcloud.net*) printf %s "\${FN_CODE:-403}" ;; *) echo '{"ok":true}' ;; esac`,
    yc: `arg() { while [ $# -gt 1 ]; do [ "$1" = "$W" ] && { printf %s "$2"; return; }; shift; done; }
case "$*" in
  "config get folder-id") echo folder1 ;;
  "iam service-account get"*) echo '{"id":"sa1"}' ;;
  "iam access-key create"*) echo '{"access_key":{"key_id":"AK"},"secret":"SK"}' ;;
  "ydb database get"*) echo '{"id":"db1","status":"RUNNING","document_api_endpoint":"https://docapi.example/x"}' ;;
  "lockbox secret get"*) [ -f "$T/payload" ] && echo '{"id":"sec1","current_version":{"id":"v1"}}' ;;
  "lockbox secret create"*) W=--payload arg "$@" > "$T/payload"; echo '{"id":"sec1","current_version":{"id":"v1"}}' ;;
  "lockbox payload get"*) echo '{"entries":[]}' ;;
  "serverless function get"*) echo '{"id":"fn1"}' ;;
  "serverless api-gateway get"*) [ -f "$T/spec" ] && echo '{"id":"gw1"}' ;;
  "serverless api-gateway "*) cp "$(W=--spec arg "$@")" "$T/spec"; echo '{"id":"gw1","domain":"d5dtest.apigw.example"}' ;;
esac`,
  });

  it('функция закрыта, снаружи — только шлюз API Gateway с путями / и /admin', () => {
    const r = deploy();
    assert.equal(r.status, 0, r.err);
    assert.doesNotMatch(calls(), /allow-unauthenticated-invoke/);
    assert.match(calls(), /^yc serverless function deny-unauthenticated-invoke --id fn1$/m);
    const spec = read(at('spec'));
    for (const p of ['/', '/admin']) assert.ok(spec.includes(`  ${p}:\n    x-yc-apigateway-any-method: {x-yc-apigateway-integration: {type: cloud_functions, function_id: fn1, service_account_id: sa1}}\n`), p);
    assert.match(r.out, /config\.js → api\.url\): +https:\/\/d5dtest\.apigw\.example\n/);
    assert.match(r.out, /https:\/\/d5dtest\.apigw\.example\/admin\n/);
    // повторный запуск обновляет тот же шлюз
    assert.equal(deploy().status, 0);
    assert.match(calls(), /^yc serverless api-gateway update --id gw1 /m);
    assert.equal(calls().match(/^yc serverless api-gateway create/gm).length, 1);
  });

  it('репозиторий открыт через папку-ссылку — хэш пароля всё равно в Lockbox', () => {
    cpSync(join(ROOT, 'server/yc/deploy.sh'), at('repo/server/yc/deploy.sh'));
    symlinkSync(at('repo'), at('link'));
    const r = spawnSync('bash', [at('link/server/yc/deploy.sh')], { env: { ...env, ALLOWED_ORIGINS: 'https://kuda.example' }, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.match(secret().ADMIN_TOKEN, /^scrypt:/);
  });

  it('функция всё ещё отвечает напрямую — скрипт останавливается с ошибкой', () => {
    const r = deploy({ FN_CODE: '200' });
    assert.notEqual(r.status, 0);
    assert.match(r.err, /прямой вызов кодом 200/);
    assert.match(passOf(r), /^\w{32}$/);                                 // пароль при этом не потерян
  });

  it('в Lockbox — хэш пароля модерации; сам пароль показан один раз; id приложения Яндекса передан функции', async () => {
    const r = deploy();
    const pw = passOf(r);
    assert.match(secret().ADMIN_TOKEN, /^scrypt:/);
    assert.ok(!calls().includes(pw));
    assert.match(calls(), /^yc serverless function version create .* --environment YANDEX_CLIENT_ID=abc123def456 /m);
    const w = await world('sqlite', { env: secret() });
    assert.equal((await w.login({ password: pw })).r.status, 200);
    await w.cleanup();
    assert.equal(passOf(deploy()), undefined);
    // вход через Яндекс не настроен — пустую переменную не передаём
    writeFileSync(at('repo/config.js'), "    yandexClientId: '',\n");
    writeFileSync(at('calls'), '');
    assert.equal(deploy().status, 0);
    assert.doesNotMatch(calls(), /YANDEX_CLIENT_ID/);
  });
});

describe('репозиторий', () => {
  it('секреты и настройки сервера не попали в git', t => {
    const r = spawnSync('git', ['-C', ROOT, 'ls-files', '--', 'deploy/vps/.env', 'deploy/vps/Caddyfile', '*.env', '*.db'], { encoding: 'utf8' });
    if (r.status !== 0) return t.skip('не git-репозиторий');
    assert.equal(r.stdout, '');
  });
});
