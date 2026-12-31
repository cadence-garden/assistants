'use strict';
// Which jobs a change needs, and which commit of the second repository a run is tested with.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {JOBS, plan, folders} = require('../scripts/ci-plan.cjs');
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
const order = list => [...list].sort();
const scan = dir => fs.readdirSync(dir, {recursive: true, withFileTypes: true}).filter(e => e.isFile() && /\.(cjs|mjs)$/.test(e.name)).map(e => path.join(e.parentPath, e.name));
const SETS = plan(null).parts.filter(part => part.startsWith('sets:'));
test('a changed package runs its own tests, not those of all that depend on it', () => {
  const template = plan(['packages/developer/payload/professions/developer/core.md']);
  assert.deepEqual([template.jobs, template.parts, template.tests, template.packages], [[], [], [], ['developer']]);
  const gardener = plan(['packages/gardener/lib/route.mjs']);
  assert.deepEqual([gardener.left, gardener.parts, gardener.tests, gardener.packages], [['sets', 'release-rehearsal'], ['gardener'], ['gardener'], ['gardener']]);
  // The Gardener names an exact version of Assistant Base, so it moves with it; but not for what it never loads.
  const base = plan(['packages/assistant-base/lib/resources.cjs']);
  assert.deepEqual([base.jobs, base.parts, base.tests], [['windows', 'sets', 'scrum-linux'], ['assistant-base', 'gardener', ...SETS], ['assistant-base', 'gardener']]);
  assert(plan(['packages/assistant-base/toolshed/package-manifest.json']).tests.includes('gardener'));
  const unit = plan(['packages/assistant-base/units/inbox/index.mjs']);
  assert.deepEqual([unit.jobs, unit.parts, unit.tests], [['windows', 'sets'], ['assistant-base', ...SETS], ['assistant-base']]);
  assert.deepEqual(plan(['packages/developer/package.json']).jobs, ['release-rehearsal']);
  // The two roles of the Publisher are built from Assistant Base, so both packages change together.
  const role = plan(['packages/publisher/payload/agents/publisher/core.md', 'packages/publisher/package-manifest.json', 'scripts/build-publisher.cjs']);
  assert.deepEqual([role.jobs, role.parts, role.tests, role.packages], [['windows'], ['publisher'], ['publisher'], ['publisher']]);
  assert.deepEqual(plan(['packages/publisher/package.json']).jobs, ['windows', 'release-rehearsal']);
  assert.deepEqual(plan(['packages/assistant-base/package.json']).left, ['scrum-windows', 'complete-answers']);
  // A page of a package starts no job, but the tests that may read it run in the job `test`.
  for (const page of ['README.md', 'docs/a.md']) { const {left, parts, tests, packages} = plan(['README.md', 'packages/gardener/' + page]); assert.deepEqual([left, parts, tests, packages], [JOBS, [], ['gardener'], ['gardener']]); }
  assert.deepEqual(plan(['packages/developer/README.md']).tests, []);
  const publisher = plan(['README.md', '.github/workflows/publish.yml', 'assistants/publisher/README.md']);
  assert.deepEqual([publisher.jobs, publisher.parts], [['windows', 'release-rehearsal'], ['repository']]);
});
test('a file that no rule names needs everything, and so does main', () => {
  const whole = plan(null);
  assert.deepEqual([whole.all, whole.left], [true, []]);
  for (const file of ['some/new/place.txt', '.github/workflows/ci.yml', 'packages/gone/index.cjs', 'scripts/ci-prepare.cjs']) assert.deepEqual({...plan([file, 'README.md']), because: []}, whole, file);
});
test('a new assistant is taken up by itself, and one that moves by a range is left alone', () => {
  const world = folders(), grown = {...world, names: [...world.names, 'new'], tested: [...world.tested, 'new'], exact: []};
  assert.deepEqual(plan(['packages/new/lib/a.cjs'], grown).parts, ['new']);
  assert(plan(null, grown).parts.includes('new'));
  assert.deepEqual(plan(['packages/assistant-base/lib/resources.cjs'], grown).tests, ['assistant-base']);
});
test('every test file and every set belongs to exactly one part of the job windows', () => {
  const {parts} = plan(null), {tested, sets} = folders();
  assert.deepEqual(order(parts.filter(part => part.startsWith('sets:')).flatMap(part => part.slice(5).split('+'))), sets);
  assert.deepEqual(parts.filter(part => !part.startsWith('sets:')), [...tested, 'repository']);
});
test('the Gardener names nothing of what the plan calls own to Assistant Base', () => {
  const at = path.resolve(__dirname, '../packages/gardener');
  for (const file of ['lib', 'bin'].flatMap(dir => scan(path.join(at, dir)))) assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /assistant-base\/(units|bin|block|lib\/block)\b/, file);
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
