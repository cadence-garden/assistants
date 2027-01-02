'use strict';
// The update check as a garden runs it: Gardener stands in the garden's own node_modules. Run from
// a checkout, the check never reads a file of the running package.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const repo = path.resolve(__dirname, '..');
const NAME = '@cadence-garden/gardener';

function garden(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'updates-installed-'))), own = path.join(root, 'node_modules', NAME);
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  fs.cpSync(path.join(repo, 'lib'), path.join(own, 'lib'), {recursive: true});
  fs.copyFileSync(path.join(repo, 'migration-records.json'), path.join(own, 'migration-records.json'));
  fs.cpSync(path.dirname(require.resolve('semver/package.json')), path.join(root, 'node_modules', 'semver'), {recursive: true});
  const write = (file, value) => fs.writeFileSync(path.join(root, file), JSON.stringify(value));
  write(`node_modules/${NAME}/package.json`, {name: NAME, version: '0.1.20', type: 'module', cadence: {migrationMap: 'map.json'}});
  write(`node_modules/${NAME}/map.json`, {});
  write('package.json', {name: 'garden', version: '0.1.0', private: true, dependencies: {[NAME]: '0.1.20'}});
  write('package-lock.json', {lockfileVersion: 3, packages: {'': {}, [`node_modules/${NAME}`]: {version: '0.1.20', integrity: 'sha512-old'}}});
  return {root, own, lib: name => import(pathToFileURL(path.join(own, 'lib', name)).href)};
}
// The registry's answer for one newer version.
const runNpm = () => JSON.stringify({versions: ['0.1.20', '0.1.21'], 'dist-tags': {latest: '0.1.21'}, name: NAME, version: '0.1.21', engines: {node: '>=18'}, 'dist.integrity': 'sha512-new', dist: {integrity: 'sha512-new'}});

test('the check reads the installed Gardener and reaches the registry', async t => {
  const {root, lib} = garden(t), {inventory, checkCandidates} = await lib('daily-updates.mjs');
  assert.strictEqual(inventory(root).packages[NAME].current, '0.1.20');
  let asked = 0;
  try { checkCandidates(root, {runNpm: (...a) => { asked++; return runNpm(...a); }}); } catch (error) { assert.doesNotMatch(error.message, /escapes the project/); }
  assert.ok(asked > 0, 'the registry was asked');
});

test("Gardener's own migration map is read, and a broken one is reported instead of skipped", async t => {
  const {root, lib} = garden(t), {applicableMaps} = await lib('migration-map.mjs');
  assert.deepStrictEqual(applicableMaps(root, {from: {}}).problems.map(p => p.package), [NAME]);
});

test('the installed Gardener stays read-only: no path in it is given out for writing', async t => {
  const {root, lib} = garden(t), {output, readPath} = await lib('files.mjs'), file = `node_modules/${NAME}/package.json`;
  assert.throws(() => output(root, file), /changes Gardener/);
  assert.strictEqual(readPath(root, file), path.join(root, file));
  assert.throws(() => readPath(root, '../x'), /Unsafe/);
});

test('a newer Assistant Base inside the range of the Gardener is offered, one outside it is not', async t => {
  const semver = require('semver'), BASE = '@cadence-garden/assistant-base', range = require('../package.json').peerDependencies[BASE];
  const {root, lib} = garden(t), now = semver.minVersion(range).version, newer = semver.inc(now, 'patch'), outside = semver.inc(now, 'minor'), own = '0.1.20';
  const sum = version => 'sha512-' + version.replaceAll('.', 'x');
  const write = (file, value) => { fs.mkdirSync(path.dirname(path.join(root, file)), {recursive: true}); fs.writeFileSync(path.join(root, file), JSON.stringify(value)); };
  write(`node_modules/${NAME}/package.json`, {name: NAME, version: own, type: 'module', peerDependencies: {[BASE]: range}});
  write(`node_modules/${BASE}/package.json`, {name: BASE, version: now});
  write('package.json', {name: 'garden', version: '0.1.0', private: true, dependencies: {[NAME]: own, [BASE]: now}});
  write('package-lock.json', {lockfileVersion: 3, packages: {'': {}, [`node_modules/${NAME}`]: {version: own, integrity: 'sha512-g'}, [`node_modules/${BASE}`]: {version: now, integrity: sum(now)}}});
  const row = (name, version, more = {}) => ({name, version, engines: {node: '>=18'}, dist: {integrity: name === NAME ? 'sha512-g' : sum(version)}, ...more});
  const rows = {[NAME]: [row(NAME, own, {peerDependencies: {[BASE]: range}})], [BASE]: [now, newer, outside].map(v => row(BASE, v))};
  const runNpm = args => JSON.stringify(rows[args[1].startsWith(NAME) ? NAME : BASE]);
  const {checkCandidates} = await lib('daily-updates.mjs'), r = checkCandidates(root, {runNpm});
  assert.deepStrictEqual([r.state, r.updates.map(u => [u.name, u.current, u.available])], ['updates-available', [[BASE, now, newer]]], JSON.stringify(r));
});
