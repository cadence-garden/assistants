'use strict';
// One process per project. A process package says in its own package.json what it is, as `cadence.process`,
// and which old packages it takes the place of, as `cadence.replaces`. When a process package is loaded and
// the project has a second one, or an old one that it replaces, the answer names both and the way out.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {createPackage} = require('../lib/resources.cjs');

const AGENTIC = '@cadence-garden/agentic-scrum', SECOND = '@cadence-garden/second-process', CORE = '@cadence-garden/scrum-core';
const agentic = (version = '0.1.17') => ({name: AGENTIC, version, cadence: {process: 'agentic', replaces: [CORE]}});
const second = (version = '0.1.0') => ({name: SECOND, version, cadence: {process: 'second'}});
const plain = (name, version, more) => ({name, version, ...more});
const installed = name => path.join('node_modules', ...name.split('/'));

// Writes packages that can be loaded into the folder of a project, and gives the way to load one of them.
function project(t, packages, folder = installed) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'one-process-'));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  for (const pkg of packages) {
    const dir = path.join(root, folder(pkg.name));
    fs.mkdirSync(path.join(dir, 'payload'), {recursive: true});
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify(pkg));
    fs.writeFileSync(path.join(dir, 'package-manifest.json'), JSON.stringify({schemaVersion: 2, name: pkg.name, version: pkg.version, files: []}));
  }
  return (name, dependencies = []) => createPackage({directory: path.join(root, folder(name)), dependencies});
}

test('two processes in one project are refused, whichever is loaded', t => {
  const load = project(t, [second(), agentic()]);
  for (const name of [AGENTIC, SECOND]) assert.throws(() => load(name), {message: 'A project has one process, but @cadence-garden/agentic-scrum 0.1.17 and @cadence-garden/second-process 0.1.0 are installed. Keep one and remove the other: npm uninstall @cadence-garden/agentic-scrum, or npm uninstall @cadence-garden/second-process'});
});

test('an old package beside the one that replaces it is refused', t => {
  const load = project(t, [plain(CORE, '0.1.14'), agentic()]);
  assert.throws(() => load(AGENTIC), {message: '@cadence-garden/agentic-scrum 0.1.17 already contains what @cadence-garden/scrum-core 0.1.14 brought. Remove the old package: npm uninstall @cadence-garden/scrum-core'});
});

test('both answers take the numbers from the installed packages', t => {
  const two = project(t, [agentic('4.5.6'), second('7.8.9')]), old = project(t, [agentic('4.5.6'), plain(CORE, '0.0.3')]);
  assert.throws(() => two(AGENTIC), {message: 'A project has one process, but @cadence-garden/agentic-scrum 4.5.6 and @cadence-garden/second-process 7.8.9 are installed. Keep one and remove the other: npm uninstall @cadence-garden/agentic-scrum, or npm uninstall @cadence-garden/second-process'});
  assert.throws(() => old(AGENTIC), {message: '@cadence-garden/agentic-scrum 4.5.6 already contains what @cadence-garden/scrum-core 0.0.3 brought. Remove the old package: npm uninstall @cadence-garden/scrum-core'});
});

test('this answer comes before the one about files with two owners', t => {
  const owner = name => ({name, owners: () => [], manifest: () => ({files: [{path: 'a.md', owner: name, sha256: name}]})});
  const clash = [owner('one'), owner('other')];
  assert.throws(() => project(t, [agentic(), second()])(AGENTIC, clash), /^Error: A project has one process, but /);
  assert.throws(() => project(t, [agentic(), plain(CORE, '0.1.14')])(AGENTIC, clash), /^Error: @cadence-garden\/agentic-scrum 0\.1\.17 already contains /);
  assert.throws(() => project(t, [agentic()])(AGENTIC, clash), /^Error: Duplicate resource ownership: a\.md$/);
});

test('one process loads, alone and beside packages that are no process', t => {
  for (const one of [agentic(), second()]) {
    assert.strictEqual(project(t, [one])(one.name).version, one.version);
    const load = project(t, [one, plain('@cadence-garden/developer', '0.1.0'), plain('@cadence-garden/gardener', '0.1.30', {cadence: {gardener: {}}}), plain('unrelated', '1.0.0')]);
    for (const name of [one.name, '@cadence-garden/developer', '@cadence-garden/gardener', 'unrelated']) assert.strictEqual(load(name).name, name);
  }
});

test('a project without a process loads its packages, the released ones without a mark among them', t => {
  const load = project(t, [plain('@cadence-garden/developer', '0.1.0'), plain(AGENTIC, '0.1.16'), plain(CORE, '0.1.14'), plain('unrelated', '1.0.0')]);
  for (const name of ['@cadence-garden/developer', AGENTIC, CORE, 'unrelated']) assert.strictEqual(load(name).name, name);
});

test('in a source repository both processes may lie side by side', t => {
  const load = project(t, [agentic(), second()], name => path.join('packages', name.split('/')[1]));
  for (const name of [AGENTIC, SECOND]) assert.strictEqual(load(name).name, name);
});
