'use strict';
// Which jobs a change needs, and which commit of the second repository a run is tested with.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {JOBS, plan} = require('../scripts/ci-plan.cjs');
const {problems} = require('../scripts/ci-gate.cjs');
const {pick} = require('../scripts/pick-pair.cjs');

test('the plan and ci.yml name the same jobs, and a job without an answer of the plan runs', () => {
  const text = fs.readFileSync(path.resolve(__dirname, '../.github/workflows/ci.yml'), 'utf8').replaceAll('\r\n', '\n'), jobs = text.slice(text.indexOf('\njobs:\n')).split(/\n(?=  [a-z-]+:\n)/).slice(1);
  const names = jobs.map(job => /^ {2}([a-z-]+):/.exec(job)[1]);
  const ALWAYS = ['test', 'composition'], GATES = ['test-windows', 'scrum'];
  assert.deepEqual(names.filter(name => !['plan', ...ALWAYS, ...GATES].includes(name)).sort(), [...JOBS].sort());
  for (const [i, name] of names.entries()) if (JOBS.includes(name)) {
    assert(jobs[i].includes(`\n    if: \${{ !cancelled() && needs.plan.outputs.${name} != 'false' }}\n`), name);
    assert(jobs[names.indexOf('plan')].includes(`\n      ${name}: \${{ steps.plan.outputs.${name} }}\n`), name);
  }
  for (const name of ALWAYS) assert.doesNotMatch(jobs[names.indexOf(name)], /\n {4}(if|needs):/);
  // Together the two gates stand for every job of the plan, and they always run.
  const stands = GATES.flatMap(name => { const job = jobs[names.indexOf(name)]; assert(job.includes('\n    if: ${{ always() }}\n'), name); return /\n {4}needs: \[plan, (.*)\]\n/.exec(job)[1].split(', '); });
  assert.deepEqual(stands.sort(), [...JOBS].sort());
});
test('a change runs what it touches, and an unknown file runs everything', () => {
  const left = (...files) => plan(files).left;
  assert.deepEqual(left('packages/assistant-base/lib/resources.cjs'), []);
  assert.deepEqual(left('packages/gardener/lib/route.mjs'), ['sets']);
  assert.deepEqual(left('packages/developer/payload/a.md'), ['sets']);
  assert.deepEqual(left('some/new/place.txt'), []);
  assert.deepEqual(left('.github/workflows/ci.yml'), []);
  assert.deepEqual(left('README.md', 'packages/gardener/README.md', 'packages/gardener/docs/a.md'), JOBS);
  assert.deepEqual(plan(['README.md', '.github/workflows/publish.yml', 'assistants/publisher/README.md']).jobs, ['windows', 'release-rehearsal']);
});
test('a gate is green only for green jobs and for those that the plan left out', () => {
  const plan = (outputs, result = 'success') => ({result, outputs});
  assert.deepEqual(problems({plan: plan({a: 'true', b: 'false'}), a: {result: 'success'}, b: {result: 'skipped'}}), []);
  assert.deepEqual(problems({plan: plan({a: 'true'}), a: {result: 'skipped'}}), ['a: skipped']);
  assert.deepEqual(problems({plan: plan({a: 'false'}), a: {result: 'failure'}}), ['a: failure']);
  assert.deepEqual(problems({plan: plan({a: 'true'}), a: {result: 'cancelled'}}), ['a: cancelled']);
  assert.deepEqual(problems({plan: plan({}, 'failure'), a: {result: 'success'}}), ['plan: failure']);
  assert.deepEqual(problems({plan: plan({})}), ['no job to stand for']);
});

// Branches of both sides; `held` are the commits that main of the other side already has.
const commit = ({own = {}, other = {}, held = []}, head) => pick('a/other', {own: 'a/own', sha: 's1', head}, {
  heads: repository => new Map(Object.entries({main: repository === 'a/own' ? 's1' : 'm1', ...(repository === 'a/own' ? own : other)})),
  holds: (repository, main, there) => { assert.deepEqual([repository, main], ['a/other', 'm1']); return held.includes(there); }
}).commit;
test('a pull request is tested with the branch of the same name, else with main', () => {
  assert.equal(commit({other: {'c2/both': 'b1'}}, 'c2/both'), 'b1');
  assert.equal(commit({}, 'c2/both'), 'm1');
  assert.equal(commit({other: {'c2/both': 'b1'}, held: ['b1']}, 'c2/both'), 'm1');
  assert.equal(commit({other: {'c2/both': 'b1'}}, 'main'), 'm1');
});
test('main keeps the pair of its merged pull request until the other side is merged', () => {
  const own = {'c2/both': 's1'}, other = {'c2/both': 'b1'};
  assert.equal(commit({own, other}), 'b1');
  assert.equal(commit({own, other, held: ['b1']}), 'm1');
  assert.equal(commit({own}), 'm1');
  assert.equal(commit({own: {'c2/both': 's0'}, other}), 'm1');
});
test('of several branches that end at the commit, the one on the other side counts; two of them there give main', () => {
  const own = {'c2/one': 's1', 'c2/two': 's1'};
  assert.equal(commit({own, other: {'c2/two': 'b2'}}), 'b2');
  assert.equal(commit({own, other: {'c2/one': 'b1', 'c2/two': 'b2'}}), 'm1');
});
