'use strict';
// Can somebody start a new project while the next release goes out, and after it?
// It runs the ways that a README of the Gardener names under "Install". When only the new Assistant Base is out: those of the
// last release. When everything is out: those of this commit, and those of the last release that name no version of a process.
// (An old page that names one asks for the newest Gardener beside an old process. That fits only by chance.)
// Each time the project has one copy of Assistant Base, and the Gardener starts.
// Usage: node scripts/new-project.cjs [<folder of another package that is released together with these>]...
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {execFileSync} = require('node:child_process');
const {registry, run, pack} = require('./local-registry.cjs');
const {order, read} = require('./release-order.cjs');
const {copies} = require('../packages/gardener/tests/smoke/support.cjs');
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
      for (const p of out) if (p.name === GARDENER) assert.deepEqual([have[BASE], have[GARDENER]], [[p.peerDependencies[BASE]], [p.version]], 'the new release is installed');
      const start = await run(process.execPath, [path.join(project, 'node_modules', GARDENER, 'bin/cadence-gardener.mjs'), 'conduct'], {cwd: project, env: place.env});
      assert.equal(start.status, 0, start.text.slice(0, 1000));
      assert.equal(JSON.parse(start.text).ok, true, start.text.slice(0, 1000));
      console.log(`ok: Assistant Base ${have[BASE]}, Gardener ${have[GARDENER]}, and it starts`);
    }
  } finally { place.close(); }
}
async function main() {
  const tag = git('describe', '--tags', '--abbrev=0', '--match', 'gardener-v*'), released = ways(git('show', tag + ':packages/gardener/README.md')), next = ways(fs.readFileSync(path.join(root, 'packages/gardener/README.md'), 'utf8').replaceAll('\r\n', '\n'));
  console.log('Instructions of ' + tag);
  const packages = path.join(root, 'packages'), all = order(read([packages])).map(p => path.join(packages, p.name.split('/')[1]));
  await trial('only the new Assistant Base is out', [path.join(packages, 'assistant-base')], released);
  await trial('everything is out', [...all, ...process.argv.slice(2).map(folder => path.resolve(folder))], [...next, ...released.filter(way => !/ --plant /.test(way) && !next.includes(way))]);
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
