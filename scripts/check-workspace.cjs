'use strict';
// node scripts/check-workspace.cjs build
// node scripts/check-workspace.cjs test [<part>]    a part: a package with tests, `repository`, or `sets:<set>+<set>`; `all`: these all.
// Without a part: every package, or those in CADENCE_TESTS (a JSON list, from ci-plan.cjs), and the repository; not the sets.
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const {folders, setParts} = require('./ci-plan.cjs');
const root = path.resolve(__dirname, '..');
const [mode, part, ...more] = process.argv.slice(2), build = mode === 'build';
if (!['build', 'test'].includes(mode) || more.length || (build && part !== undefined)) throw Error('Expected build, or test [<part>]');
const {tested, sets} = folders();
const failures = [];
function run(folder, ...args) {
  const result = spawnSync(process.execPath, args, {cwd:path.join(root,folder), stdio:'inherit', timeout:900000, windowsHide:true});
  if (result.status !== 0) {
    if (result.error) console.error(result.error.message);
    failures.push([folder, ...args].join(' '));
    if (build) throw Error('Build failed in ' + folder);
  }
}
if (build) {
  run('.','scripts/build-professions.cjs');
  for (const job of ['assistant-base','gardener']) {
    const dir = 'packages/' + job;
    if (job === 'gardener') run(dir, 'scripts/build-layer.mjs');
    run(dir, 'scripts/rehash.cjs');
  }
  run('.','scripts/build-publisher.cjs');
} else {
  const chosen = process.env.CADENCE_TESTS ? JSON.parse(process.env.CADENCE_TESTS) : tested;
  const parts = part === undefined ? ['repository', ...chosen] : part === 'all' ? ['repository', ...tested, ...setParts(sets)] : [part];
  for (const one of parts) {
    if (one === 'repository') {
      run('.','scripts/build-professions.cjs','--check');
      run('.','scripts/build-publisher.cjs','--check');
      run('.','assistants/publisher/verify.mjs');
      run('.','assistants/publisher/program/connect/trials/stop-at-freeze-try.mjs');
      run('.','--test','tests/*.test.cjs');
    } else if (one.startsWith('sets:')) run('packages/assistant-base','scripts/sets.cjs',...one.slice('sets:'.length).split('+'));
    else if (tested.includes(one)) run('packages/' + one,'--test','--test-concurrency=3','tests/*.test.cjs');
    else throw Error(`No such part: ${one}; there are repository, ${[...tested, ...setParts(sets)].join(', ')}, all`);
  }
}
if (failures.length) {
  console.error('Failed:', failures);
  process.exitCode = 1;
}
