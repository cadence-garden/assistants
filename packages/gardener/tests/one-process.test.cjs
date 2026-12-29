'use strict';
// One process per project, as the Gardener sees it. Each process package marks itself in its package.json
// (`cadence.process`, `cadence.replaces`). For two of them, or an old one beside the one that replaces it,
// the Gardener names both and the way out; it does not ask to choose, because a project has only one.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const GARDENER = '@cadence-garden/gardener', BASE = '@cadence-garden/assistant-base';
const AGENTIC = '@cadence-garden/agentic-scrum', SECOND = '@cadence-garden/second-process', CORE = '@cadence-garden/scrum-core';
const peerDependencies = {[BASE]: '^0.3.1', [GARDENER]: '^0.1.30'};
const agentic = (version = '0.1.17') => ({name: AGENTIC, version, peerDependencies, cadence: {process: 'agentic', replaces: [CORE]}});
const second = (version = '0.1.0') => ({name: SECOND, version, peerDependencies, cadence: {process: 'second'}});
const core = (version = '0.1.14') => ({name: CORE, version, peerDependencies});
const base = {name: BASE, version: '0.3.1'}, unrelated = {name: 'unrelated', version: '1.0.0'};

// A project that has these packages installed and names them in its package.json, except those in `unnamed`.
function garden(t, packages, unnamed = []) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'one-process-'));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  const write = (dir, value) => { fs.mkdirSync(dir, {recursive: true}); fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify(value)); };
  const all = [{name: GARDENER, version: '0.1.30'}, ...packages];
  write(root, {name: 'garden', private: true, dependencies: Object.fromEntries(all.filter(p => !unnamed.includes(p.name)).map(p => [p.name, p.version]))});
  for (const p of all) write(path.join(root, 'node_modules', ...p.name.split('/')), p);
  return root;
}
const plant = async root => (await import('../lib/plant-package.mjs')).plantPackage(root, null);
const refuses = (root, message) => assert.rejects(() => plant(root), {message});

test('two processes are refused with both names and the way out', async t => {
  await refuses(garden(t, [second(), agentic(), base]), 'A project has one process, but @cadence-garden/agentic-scrum 0.1.17 and @cadence-garden/second-process 0.1.0 are installed. Keep one and remove the other: npm uninstall @cadence-garden/agentic-scrum, or npm uninstall @cadence-garden/second-process');
});

test('an old package beside the one that replaces it is refused, also when the project does not name it', async t => {
  const message = '@cadence-garden/agentic-scrum 0.1.17 already contains what @cadence-garden/scrum-core 0.1.14 brought. Remove the old package: npm uninstall @cadence-garden/scrum-core';
  await refuses(garden(t, [core(), agentic(), base]), message);
  await refuses(garden(t, [core(), agentic(), base], [CORE]), message);
});

test('both answers take the numbers from the installed packages', async t => {
  await refuses(garden(t, [agentic('4.5.6'), second('7.8.9')]), 'A project has one process, but @cadence-garden/agentic-scrum 4.5.6 and @cadence-garden/second-process 7.8.9 are installed. Keep one and remove the other: npm uninstall @cadence-garden/agentic-scrum, or npm uninstall @cadence-garden/second-process');
  await refuses(garden(t, [agentic('4.5.6'), core('0.0.3')]), '@cadence-garden/agentic-scrum 4.5.6 already contains what @cadence-garden/scrum-core 0.0.3 brought. Remove the old package: npm uninstall @cadence-garden/scrum-core');
});

test('one process is selected, alone and beside an unrelated package', async t => {
  for (const one of [agentic(), second()]) {
    assert.strictEqual(await plant(garden(t, [one])), one.name);
    assert.strictEqual(await plant(garden(t, [unrelated, one, base])), one.name);
  }
});

test('a project without a process gets no refusal', async t => {
  assert.strictEqual(await plant(garden(t, [])), null);
  assert.strictEqual(await plant(garden(t, [unrelated])), null);
  assert.strictEqual(await plant(garden(t, [base, unrelated])), BASE);
});

test('the released packages, which carry no mark yet, are selected as before', async t => {
  const released = {name: AGENTIC, version: '0.1.16', dependencies: {[CORE]: '0.1.14'}, peerDependencies};
  assert.strictEqual(await plant(garden(t, [released, core(), base], [CORE])), AGENTIC);
});
