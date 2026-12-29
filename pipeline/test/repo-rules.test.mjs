/* Правила, которые легко потерять при правке: закреплённые действия GitHub, установка без install-скриптов, lock-файл, пути */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = f => readFileSync(path.join(ROOT, f), 'utf8');
const YML = readdirSync(path.join(ROOT, 'pipeline/github-workflow')).filter(f => f.endsWith('.yml')).map(f => 'pipeline/github-workflow/' + f);

test('GitHub Actions: чужие действия — по номеру коммита, npm — без install-скриптов', () => {
  assert.equal(YML.length, 2);
  for (const f of YML) {
    const uses = [...read(f).matchAll(/^\s*-?\s*uses:\s*(\S+)/gm)].map(m => m[1]);
    assert.ok(uses.length >= 2, f);
    for (const u of uses) assert.match(u, /^[\w.-]+\/[\w./-]+@[0-9a-f]{40}$/, f);
    for (const [line] of read(f).matchAll(/^.*\bnpm (?:ci|i|install)\b.*$/gm)) assert.match(line, /--ignore-scripts/, f);
  }
});

test('package-lock.json — от этого же package.json', () => {
  const pkg = JSON.parse(read('pipeline/package.json')), root = JSON.parse(read('pipeline/package-lock.json')).packages[''];
  assert.deepEqual(root.dependencies, pkg.dependencies);
  assert.deepEqual(root.engines, pkg.engines);
});

test('зависимости: нет install-скриптов, и версии не ниже исправленных', () => {
  const { packages } = JSON.parse(read('pipeline/package-lock.json'));
  assert.deepEqual(Object.keys(packages).filter(k => packages[k].hasInstallScript), []);
  const v = n => packages['node_modules/' + n].version.split(/[.-]/).slice(0, 3).map(Number);
  const ge = (a, b) => (a[0] - b[0] || a[1] - b[1] || a[2] - b[2]) >= 0;
  // границы — из npm audit: дырявы sharp до 0.35.5-rc.1 и node-html-parser до 9.0.19 включительно
  assert.ok(ge(v('sharp'), [0, 35, 5]), 'sharp');
  assert.ok(ge(v('node-html-parser'), [9, 0, 20]), 'node-html-parser');
});

test('скрипты: домашняя папка — os.homedir(), а не путь одного компьютера', () => {
  const dirs = ['scripts', 'pipeline', 'pipeline/lib', 'pipeline/lib/sources'];
  for (const d of dirs) for (const f of readdirSync(path.join(ROOT, d)).filter(x => x.endsWith('.mjs'))) assert.doesNotMatch(read(`${d}/${f}`), /\/(?:Users|home)\/[a-z]/, `${d}/${f}`);
});
