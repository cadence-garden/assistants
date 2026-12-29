'use strict';
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const root = path.resolve(__dirname, '..');
const jobs = ['assistant-base','gardener'];
const build = process.argv[2] === 'build';
if (!['build', 'test'].includes(process.argv[2])) throw Error('Expected build or test');
const failures = [];
function run(folder, ...args) {
  const result = spawnSync(process.execPath, args, {cwd:path.join(root,folder), stdio:'inherit', timeout:900000, windowsHide:true});
  if (result.status !== 0) {
    if (result.error) console.error(result.error.message);
    failures.push([folder, ...args].join(' '));
    if (build) throw Error('Build failed in ' + folder);
  }
}
run('.','scripts/build-professions.cjs',...(build ? [] : ['--check']));
for (const job of jobs) {
  const dir = 'packages/' + job;
  if (build) {
    if (job === 'gardener') run(dir, 'scripts/build-layer.mjs');
    run(dir, 'scripts/rehash.cjs');
  } else run(dir,'--test','--test-concurrency=3','tests/*.test.cjs');
}
if (!build) {
  run('.','assistants/publisher/verify.mjs');
  run('.','assistants/publisher/program/connect/trials/stop-at-freeze-try.mjs');
  run('.','--test','tests/*.test.cjs');
}
if (failures.length) {
  console.error('Failed:', failures);
  process.exitCode = 1;
}
