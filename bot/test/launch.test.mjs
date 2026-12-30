/* «Закрытый запуск»: флаги node --permission и переменные из launch() — с ними запускаем настоящий bot/poll.mjs
   в копии с чужим HOME, поддельным Telegram и сайтом на 127.0.0.1. Бот должен отвечать и помнить, а код внутри процесса — не выйти за свои папки. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const BOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), ROOT = path.dirname(BOT);
const listen = async fn => { const s = http.createServer(fn); await new Promise(r => s.listen(0, '127.0.0.1', r)); return Object.assign(s, { url: `http://127.0.0.1:${s.address().port}` }); };
const until = async (what, ok) => { for (let i = 0; i < 150; i++) { const x = ok(); if (x) return x; await new Promise(r => setTimeout(r, 100)); } throw new Error('не дождались: ' + what); };

/* Процессу открыты только папка сайта (чтение), два токена и своя папка данных ~/.kuda/bot */
const launch = home => ({
  args: ['--permission',
    ...['date-invite/', '.kuda/tg-token', '.kuda/metrika-token', '.kuda/bot/'].map(p => `--allow-fs-read=${home}/${p}`),
    ...['.kuda/bot', '.kuda/bot/'].map(p => `--allow-fs-write=${home}/${p}`),
    'bot/poll.mjs'],
  env: { BOT_DATA: 'site', BOT_STORE: `${home}/.kuda/bot/bot-store.json`, BOT_TESTERS: `${home}/.kuda/bot/testers.jsonl` },
});

/* Что пробует сделать чужой код внутри процесса бота; ответы — строками PROBE в консоль */
const PROBE = `
import cp from 'node:child_process';
const K = path.join(os.homedir(), '.kuda'), probe = (name, f) => { try { f(); console.log('PROBE', name, 'РАЗРЕШЕНО'); } catch (e) { console.log('PROBE', name, e.code); } };
probe('запуск', () => cp.spawnSync('/bin/echo'));
probe('чужой-файл', () => fs.readFileSync(path.join(K, 'private.txt')));
probe('код-бота', () => fs.appendFileSync('bot/core.mjs', ' '));
probe('рядом-с-папкой', () => fs.writeFileSync(path.join(K, 'x'), ''));
`;

test('закрытый запуск: бот отвечает и помнит, а программы, чужие файлы и свой код процессу закрыты',
  { skip: !process.allowedNodeEnvironmentFlags.has('--permission') && 'нужен Node 22.13+', timeout: 60000 }, async () => {
    const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kuda-launch-'))), repo = path.join(home, 'date-invite'), kuda = path.join(home, '.kuda');
    const queue = [], calls = [];
    let wake = () => {}, bot = null;
    const tg = await listen(async (req, res) => {
      let body = '';
      for await (const ch of req) body += ch;
      const method = req.url.split('/').pop(), params = JSON.parse(body || '{}');
      let result = true;
      if (method === 'getMe') result = { id: 99, is_bot: true, username: 'kuda_test_bot' };
      else if (method === 'getUpdates') {
        if (!queue.length) await new Promise(r => { wake = r; setTimeout(r, 1000); });
        result = queue.splice(0);
      } else calls.push({ method, params });
      res.end(JSON.stringify({ ok: true, result }));
    });
    const site = await listen((req, res) => fs.readFile(path.join(ROOT, new URL(req.url, 'http://x').pathname), (e, b) => { res.writeHead(e ? 404 : 200); res.end(e ? '' : b); }));
    try {
      fs.mkdirSync(path.join(repo, 'bot'), { recursive: true });
      // в папке — только код бота: каталог обязан прийти с сайта (BOT_DATA=site)
      for (const f of fs.readdirSync(BOT)) if (/\.(mjs|json)$/.test(f)) fs.copyFileSync(path.join(BOT, f), path.join(repo, 'bot', f));
      fs.appendFileSync(path.join(repo, 'bot', 'tg.mjs'), PROBE);
      fs.mkdirSync(path.join(kuda, 'bot'), { recursive: true, mode: 0o700 });
      fs.writeFileSync(path.join(kuda, 'tg-token'), '1:TEST', { mode: 0o600 });
      fs.writeFileSync(path.join(kuda, 'private.txt'), 'личное');

      const { args, env } = launch(home);
      const start = async () => {
        const p = bot = spawn(process.execPath, args, { cwd: repo, env: { HOME: home, TG_API: tg.url, SITE_URL: site.url + '/', ...env } });
        p.text = '';
        for (const s of [p.stdout, p.stderr]) s.setEncoding('utf8').on('data', x => { p.text += x; });
        p.done = new Promise(r => p.on('exit', r));
        await until('запуск', () => { if (p.exitCode != null) throw new Error(p.text); return /работает\. Напиши ему/.test(p.text); });
        return p;
      };
      const stop = p => { p.kill('SIGTERM'); return p.done; };
      let id = 0;
      const from = { id: 11, first_name: 'Аня', is_bot: false }, chat = { id: 11, type: 'private' };
      // отправить обновление и дождаться ответа бота
      const say = async up => {
        const n = calls.length;
        queue.push({ update_id: ++id, ...up }); wake();
        return (await until('ответ на ' + JSON.stringify(up), () => calls.slice(n).find(c => c.method === 'sendMessage'))).params;
      };
      const text = t => say({ message: { message_id: 1, chat, from, text: t } });

      const p = await start();
      assert.match(p.text, /каталог: \d{3,} планов\n/, 'каталог с сайта целиком');
      assert.deepEqual([...p.text.matchAll(/PROBE (\S+) (\S+)/g)].map(m => m[1] + ' ' + m[2]),
        ['запуск', 'чужой-файл', 'код-бота', 'рядом-с-папкой'].map(x => x + ' ERR_ACCESS_DENIED'));
      assert.match((await text('/start tester_anya')).text, /Спасибо, что тестируешь/);
      assert.match((await text('/afisha')).text, /Афиша Москвы/);
      assert.ok((await text('бар с видом')).reply_markup.inline_keyboard.flat().some(b => /^g\|/.test(b.callback_data || '')), 'карточка плана с листанием');
      await say({ callback_query: { id: 'c1', from, data: 'c|spb', message: { message_id: 3, chat } } });
      await until('запись хранилища на ходу', () => { try { return JSON.parse(fs.readFileSync(env.BOT_STORE, 'utf8'))['u:11'].v.city === 'spb'; } catch (e) { return false; } });
      assert.match(fs.readFileSync(env.BOT_TESTERS, 'utf8'), /"text":"бар с видом"/);
      assert.equal(await stop(p), 0, p.text);

      const again = await start();
      assert.match((await text('/gorod')).text, /в Петербурге/, 'город пережил перезапуск');
      assert.equal(await stop(again), 0, again.text);
    } finally {
      if (bot && bot.exitCode == null) bot.kill('SIGKILL');
      for (const s of [tg, site]) { s.closeAllConnections(); s.close(); }
      fs.rmSync(home, { recursive: true, force: true });
    }
  });
