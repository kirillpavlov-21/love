/* Безопасность обработчика: журнал подозрительного, хэш пароля модерации, адрес формы входа, подсети IPv6 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { world, KEY, ADMIN, dev } from './helpers.mjs';
import { hashPassword } from '../lib/password.mjs';
import { hmacHex, ipBucket } from '../lib/util.mjs';

const sec = w => w.logs.filter(l => l.startsWith('[kuda-sec] '));

describe('безопасность', () => {
  it('подозрительное попадает в журнал: по адресу видно, что это один и тот же человек, но самого адреса и паролей нет', async () => {
    const w = await world('sqlite', { env: { ADMIN_TOKEN: hashPassword(ADMIN) }, limits: { invite: [1, 600] } });
    const ip = '203.0.113.77', from = { ip, password: 'guess-guess-guess-1' };
    for (let i = 0; i < 11; i++) await w.login(from);
    await w.get('ratings=1', { ip, origin: 'https://evil.example' });
    const inv = { action: 'invite', key: KEY, owner: 'o'.repeat(22), mode: 'date', title: 'Секретная встреча' };
    for (let i = 0; i < 2; i++) await w.post(inv, { ip });
    await w.post({ action: 'fix', text: 'x'.repeat(9000) }, { ip });
    await w.admin({ op: 'view', s: 'abc.' + '0'.repeat(40) }, { ip });
    await w.admin({ op: 'view' }, { ip, headers: { 'Sec-Fetch-Site': 'cross-site' } });
    const id = (await w.post({ action: 'review', place: 'krasota', stars: 5, text: 'Смотрите сайт kafe.ru', dev: dev(1) })).item.id;
    const { s } = await w.login({ ip: '203.0.113.5' });
    await w.admin({ s, op: 'approve', id });
    await w.admin({ s, op: 'delete', id });                    // не скрыт — не удалён, значит и в журнале удаления нет
    await w.admin({ s, op: 'hide', id });
    await w.admin({ s, op: 'delete', id });
    await w.cleanup();

    const who = sec(w)[0].match(/ip=([\w-]{8})/)[1];
    assert.deepEqual(sec(w).filter(l => l.includes('ip=' + who)).map(l => l.replace(/^\[kuda-sec\] /, '').replace(/ ip=\S+/, '')), [
      'login-fail n=1', 'login-fail n=10', 'login-blocked n=1', 'origin n=1', 'rate:invite n=1', 'big n=1', 'session-bad n=1', 'csrf n=1',
    ]);
    assert.deepEqual(sec(w).filter(l => !l.includes('ip=' + who)).map(l => l.replace(/ ip=[\w-]{8}/, '')), [
      '[kuda-sec] login-ok n=1', `[kuda-sec] admin approve ${id}`, `[kuda-sec] admin hide ${id}`, `[kuda-sec] admin delete ${id}`,
    ]);
    assert.doesNotMatch(w.logs.join('\n'), /203\.0\.113|guess-guess|test-admin|Секретная|kafe\.ru|KKKK/);
  });

  it('одинаковые события не заливают журнал: тысяча отказов — четыре строки', async () => {
    const w = await world('sqlite');
    for (let i = 0; i < 1000; i++) await w.raw('GET', '/', { origin: 'https://evil.example' });
    assert.deepEqual(sec(w).filter(l => l.includes('origin')).map(l => l.match(/n=\d+$/)[0]), ['n=1', 'n=10', 'n=100', 'n=1000']);
    await w.cleanup();
  });

  it('пароль модерации можно хранить хэшем scrypt; сам хэш паролем не служит, испорченный — тоже', async () => {
    const hash = hashPassword(ADMIN);
    assert.match(hash, /^scrypt:[0-9a-f]{32}:[0-9a-f]{64}$/);
    const w = await world('sqlite', { env: { ADMIN_TOKEN: hash } });
    assert.equal((await w.login()).r.status, 200);
    assert.equal((await w.login({ password: 'wrong-password-123' })).r.status, 401);
    assert.equal((await w.login({ password: hash })).r.status, 401);
    assert.ok(!w.logs.some(l => l.includes('открытым текстом')));
    await w.cleanup();
    const cut = hash.slice(0, -1);
    const x = await world('sqlite', { env: { ADMIN_TOKEN: cut } });
    assert.equal((await x.login({ password: cut })).r.status, 401);
    await x.cleanup();
  });

  it('ADMIN_TOKEN открытым текстом работает (локальный запуск), но при старте — предупреждение без самого пароля', async () => {
    const w = await world('sqlite');
    assert.equal((await w.login()).r.status, 200);
    const l = w.logs.filter(x => x.includes('открытым текстом'));
    assert.equal(l.length, 1);
    assert.ok(!l[0].includes(ADMIN));
    await w.cleanup();
  });

  it('по утёкшей сессии пароль не подобрать: её подпись зависит ещё и от соли', async () => {
    const macs = [];
    for (const HASH_SALT of ['salt-one-0123456789', 'salt-two-0123456789']) {
      const w = await world('sqlite', { env: { HASH_SALT } });
      const [exp, mac] = (await w.login()).s.split('.');
      assert.notEqual(mac, hmacHex(ADMIN, 'kuda-admin-session|' + parseInt(exp, 36)).slice(0, 40));
      macs.push(mac);
      await w.cleanup();
    }
    assert.notEqual(macs[0], macs[1]);
  });

  it('lib/password.mjs делает хэш из stdin и не принимает короткий пароль', () => {
    const run = input => spawnSync(process.execPath, [join(import.meta.dirname, '../lib/password.mjs')], { input, encoding: 'utf8' });
    assert.match(run(ADMIN).stdout, /^scrypt:[0-9a-f]{32}:[0-9a-f]{64}\n$/);
    assert.equal(run('short').status, 1);
  });

  it('форма входа всегда отправляется на свой же сайт', async () => {
    const w = await world('sqlite');
    const action = async path => (await w.raw('GET', path, { origin: null })).body.match(/action="([^"]*)"/)[1];
    assert.equal(await action('//x//evil.example/admin'), '/evil.example/admin');
    assert.equal(await action('/admin'), '/admin');
    assert.equal(await action('/api/admin/'), '/api/admin/');
    assert.equal(await action('/?admin=1'), '?admin=1');
    await w.cleanup();
  });

  it('ipBucket: IPv6 — подсеть /64, IPv4 — как есть', () => {
    for (const x of ['2001:db8:1:2::1', '2001:0DB8:0001:0002:aaaa:bbbb:cccc:dddd', '2001:db8:1:2:ffff::', '2001:db8:1:2::1%eth0']) assert.equal(ipBucket(x), '2001:db8:1:2::/64', x);
    assert.equal(ipBucket('2001:db8::1'), '2001:db8:0:0::/64');
    assert.equal(ipBucket('::ffff:203.0.113.7'), '203.0.113.7');
    assert.equal(ipBucket('203.0.113.7'), '203.0.113.7');
    assert.equal(ipBucket('203.0.113.7:5000'), '203.0.113.7:5000');
    assert.equal(ipBucket(''), '');
  });
});
