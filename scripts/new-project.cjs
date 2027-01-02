'use strict';
// Can somebody start a new project while the next release goes out, and after it?
// It runs the ways that a README of the Gardener names under "Install". When only the new Assistant Base is out: those of the
// last release. When everything is out: those of this commit, and those of the last release that name no version of a process.
// (An old page that names one asks for the newest Gardener beside an old process. That fits only by chance.)
// Each time the project has one copy of Assistant Base, and the Gardener starts.
// A new Assistant Base can go out alone, so it is also put beside the last Gardener on npm, if that one takes it: the
// Gardener has to start, load rules of this base and a role, and find nothing wrong.
// Usage: node scripts/new-project.cjs [<folder of another package that is released together with these>]...
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {execFileSync} = require('node:child_process');
const {registry, run, pack} = require('./local-registry.cjs');
const {order, read} = require('./release-order.cjs');
const {copies} = require('../packages/gardener/tests/smoke/support.cjs');
const {accepts} = require('./ci-check.cjs');
const root = path.resolve(__dirname, '..'), BASE = '@cadence-garden/assistant-base', GARDENER = '@cadence-garden/gardener';
const git = (...words) => execFileSync('git', words, {cwd: root, encoding: 'utf8'}).trim();
// Windows has a second bash that belongs to another system, so the one of Git is named.
const bash = process.platform === 'win32' ? path.join(process.env.ProgramFiles, 'Git', 'bin', 'bash.exe') : 'bash';

function ways(page) {
  const part = /^## Install\n([\s\S]*?)(?=^## )/m.exec(page)?.[1] ?? '', found = [...part.matchAll(/^```\w*\n([\s\S]*?)^```$/gm)].map(([, text]) => text);
  assert(found.length, 'the README names no way to install');
  for (const way of found) assert.match(way, / prepare --dest [\w-]+ /, 'a way that makes no new project');
  return found;
}
async function trial(label, folders, list) {
  const place = await registry(), out = folders.map(folder => place.add(pack(folder, place.room)));
  console.log(`\n== ${label}: ${out.map(p => p.name + ' ' + p.version).join(', ')}`);
  try {
    for (const [i, way] of list.entries()) {
      const at = path.join(place.room, 'way-' + (i + 1)), project = path.join(at, / prepare --dest ([\w-]+) /.exec(way)[1]);
      fs.mkdirSync(at);
      console.log(`\n-- way ${i + 1}\n${way}`);
      const {status, text} = await run(bash, ['-e', '-c', way], {cwd: at, env: place.env});
      assert.equal(status, 0, `${label}, way ${i + 1} stopped:\n${text.slice(-3000)}`);
      const have = copies(project);
      assert.equal(have[BASE]?.length, 1, `${label}, way ${i + 1}: copies of Assistant Base: ${have[BASE]}`);
      assert.equal(have[GARDENER]?.length, 1, `${label}, way ${i + 1}: copies of the Gardener: ${have[GARDENER]}`);
      for (const p of out) if (p.name === GARDENER) assert.deepEqual([have[BASE], have[GARDENER]], [[out.find(one => one.name === BASE).version], [p.version]], 'the new release is installed');
      const start = await run(process.execPath, [path.join(project, 'node_modules', GARDENER, 'bin/cadence-gardener.mjs'), 'conduct'], {cwd: project, env: place.env});
      assert.equal(start.status, 0, start.text.slice(0, 1000));
      assert.equal(JSON.parse(start.text).ok, true, start.text.slice(0, 1000));
      console.log(`ok: Assistant Base ${have[BASE]}, Gardener ${have[GARDENER]}, and it starts`);
    }
  } finally { place.close(); }
}
async function pair(folder) {
  const place = await registry(), base = place.add(pack(folder, place.room)), project = path.join(place.room, 'pair'), npm = words => run(bash, ['-e', '-c', 'npm ' + words], {cwd: project, env: place.env});
  try {
    fs.mkdirSync(project);
    fs.writeFileSync(path.join(project, 'package.json'), JSON.stringify({name: 'pair', private: true}));
    const seen = await npm(`view ${GARDENER}@latest version peerDependencies --json`);
    assert.equal(seen.status, 0, seen.text.slice(-1000));
    const last = JSON.parse(seen.text.slice(seen.text.indexOf('{'), seen.text.lastIndexOf('}') + 1)), range = last.peerDependencies[BASE];
    console.log(`\n== the last Gardener on npm, ${last.version}, with Assistant Base ${base.version}; it takes ${range}`);
    if (!accepts(range, base.version)) { console.log(`not meant for it: Gardener ${last.version} takes ${range}, and Assistant Base ${base.version} lies outside. Nothing was tried.`); return; }
    const put = await npm(`install --save-exact --no-audit --no-fund ${GARDENER}@${last.version} ${BASE}@${base.version}`);
    assert.equal(put.status, 0, put.text.slice(-3000));
    const have = copies(project);
    assert.deepEqual([have[BASE], have[GARDENER]], [[base.version], [last.version]]);
    for (const words of [['conduct'], ['conduct', '--profile', 'contextual', '--contexts', 'request.receive,publication.request'], ['role', 'interpreter'], ['doctor', '--project', '.']]) {
      const {status, text} = await run(process.execPath, [path.join(project, 'node_modules', GARDENER, 'bin/cadence-gardener.mjs'), ...words], {cwd: project, env: place.env});
      assert.equal(status, 0, words.join(' ') + ': ' + text.slice(-2000));
      console.log('ok: ' + words.join(' '));
    }
  } finally { place.close(); }
}
async function main() {
  const tag = git('describe', '--tags', '--abbrev=0', '--match', 'gardener-v*'), released = ways(git('show', tag + ':packages/gardener/README.md')), next = ways(fs.readFileSync(path.join(root, 'packages/gardener/README.md'), 'utf8').replaceAll('\r\n', '\n'));
  console.log('Instructions of ' + tag);
  const packages = path.join(root, 'packages'), all = order(read([packages])).map(p => path.join(packages, p.name.split('/')[1]));
  await trial('only the new Assistant Base is out', [path.join(packages, 'assistant-base')], released);
  await pair(path.join(packages, 'assistant-base'));
  await trial('everything is out', [...all, ...process.argv.slice(2).map(folder => path.resolve(folder))], [...next, ...released.filter(way => !/ --plant /.test(way) && !next.includes(way))]);
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
