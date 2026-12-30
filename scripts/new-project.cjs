'use strict';
// Can somebody still start a new project with the instructions of the last release, after the next one is out?
// It runs each way that the released README names under "Install", twice: when only the new Assistant Base is out,
// and when everything is out. Each time the project has one copy of Assistant Base, and the Gardener starts.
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
  assert(found.length, 'the released README names no way to install');
  for (const way of found) assert.match(way, / prepare --dest [\w-]+ /, 'a way that makes no new project');
  return found;
}
async function trial(label, folders, page) {
  const place = await registry(), out = folders.map(folder => place.add(pack(folder, place.room)));
  console.log(`\n== ${label}: ${out.map(p => p.name + ' ' + p.version).join(', ')}`);
  try {
    for (const [i, way] of ways(page).entries()) {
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
  const tag = git('describe', '--tags', '--abbrev=0', '--match', 'gardener-v*'), page = git('show', tag + ':packages/gardener/README.md');
  console.log('Instructions of ' + tag);
  const packages = path.join(root, 'packages'), all = order(read([packages])).map(p => path.join(packages, p.name.split('/')[1]));
  await trial('only the new Assistant Base is out', [path.join(packages, 'assistant-base')], page);
  await trial('everything is out', [...all, ...process.argv.slice(2).map(folder => path.resolve(folder))], page);
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
