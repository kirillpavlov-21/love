/* Пароль модерации. В ADMIN_TOKEN лежит не он сам, а хэш scrypt:<соль>:<хэш>: из .env или Lockbox пароль не прочитать.
   Сделать хэш: printf %s "$PW" | node lib/password.mjs   (через stdin — чтобы пароль не попал в список процессов) */
import { randomBytes, scrypt, scryptSync } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { safeEqual } from './util.mjs';

export const isHashed = stored => stored.startsWith('scrypt:');

export function hashPassword(pw) {
  const salt = randomBytes(16);
  return `scrypt:${salt.toString('hex')}:${scryptSync(pw, salt, 32).toString('hex')}`;
}

/* Пароль открытым текстом тоже подходит — для локального запуска. Испорченный хэш не подходит ни к чему */
export async function passwordOk(pw, stored) {
  if (!isHashed(stored)) return safeEqual(pw, stored);
  const m = /^scrypt:([0-9a-f]{32}):([0-9a-f]{64})$/.exec(stored);
  if (!m) return false;
  const h = await new Promise((res, rej) => scrypt(pw, Buffer.from(m[1], 'hex'), 32, (e, k) => (e ? rej(e) : res(k))));
  return safeEqual(h.toString('hex'), m[2]);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const pw = readFileSync(0, 'utf8').trim();
  if (pw.length < 16) { console.error('Пароль короче 16 символов'); process.exit(1); }
  console.log(hashPassword(pw));
}
