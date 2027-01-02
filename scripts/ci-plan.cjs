'use strict';
// What a run of ci.yml needs. It names what it leaves out, on the page of the run and as a notice.
// Usage: node scripts/ci-plan.cjs all               everything: on main, so also before a release
//        node scripts/ci-plan.cjs since <commit>    what the changes since then touch: in a pull request
//
// A changed package runs its own tests and is packed, not the tests of all that depend on it: they name a version of it,
// and get a new one only when their own package.json changes. Who names an exact version moves in the same commit,
// so its tests run too. So do those of the Gardener for a changed Assistant Base: it takes a range, and a new base goes out
// beside the Gardener that is there already. The packages and their tests are read from the folders: a new one is taken up by itself.
// The jobs `test` and `composition` always run; `test` asks here for its packages. The checks of all generated templates,
// and one garden with every template installed and loaded, are part of it.
const {execFileSync} = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');

const JOBS = ['windows', 'sets', 'scrum-linux', 'scrum-windows', 'complete-answers', 'new-project', 'release-rehearsal'];
const BASE = 'assistant-base', GARDENER = 'gardener', PUBLISHER = 'publisher', SET_PARTS = 3;
// What the Gardener does not load of Assistant Base, seen by recording what its tests read: the commands and units, the
// handler of the blocks, tests and scripts.
const OWN_TO_BASE = /^(units|bin|tests|scripts)\/|^lib\/block\//;

function folders(at = root) {
  const read = name => JSON.parse(fs.readFileSync(path.join(at, 'packages', name, 'package.json'), 'utf8'));
  const names = fs.readdirSync(path.join(at, 'packages'), {withFileTypes: true}).filter(e => e.isDirectory() && fs.existsSync(path.join(at, 'packages', e.name, 'package.json'))).map(e => e.name).sort();
  const tests = name => { try { return fs.readdirSync(path.join(at, 'packages', name, 'tests')).some(f => f.endsWith('.test.cjs')); } catch { return false; } };
  const sets = fs.readdirSync(path.join(at, 'packages', BASE, 'tests/sets'), {withFileTypes: true}).filter(e => e.isDirectory()).map(e => e.name).sort();
  const exact = names.flatMap(name => { const {dependencies, peerDependencies} = read(name); return Object.entries({...dependencies, ...peerDependencies}).filter(([dep, range]) => /^\d/.test(range) || name === GARDENER && dep.endsWith('/' + BASE)).map(([dep]) => [name, dep.split('/').pop()]); });
  return {names, tested: names.filter(tests), exact, sets};
}
// The parts of the job `windows`, side by side: each package with tests, the rest of the repository, and the sets.
const setParts = sets => Array.from({length: SET_PARTS}, (_, i) => sets.filter((_, n) => n % SET_PARTS === i)).filter(one => one.length).map(one => 'sets:' + one.join('+'));

// What one file needs; null: everything.
function needs(file, world) {
  const none = {jobs: [], parts: [], tests: [], packages: []};
  const [, name, inside] = /^packages\/([^/]+)\/(.+)$/.exec(file) ?? [];
  if (name) {
    if (!world.names.includes(name)) return null;
    const tests = world.tested.includes(name) ? [name] : [], jobs = [], parts = [];
    // Tests read some pages too, such as the installation in the README of the Gardener. The job `test` is enough for that.
    if (/^(README|CONTRIBUTING)\.md$|^docs\//.test(inside)) return {...none, tests, packages: [name]};
    if (name === BASE) { jobs.push('sets'); parts.push(...setParts(world.sets)); }
    if (name === GARDENER) jobs.push('scrum-linux', 'scrum-windows', 'complete-answers', 'new-project');
    // Agentic Scrum loads the two roles of the Publisher, and its composed install goes through them.
    if (name === PUBLISHER) jobs.push('scrum-linux');
    if (inside === 'package.json') jobs.push('release-rehearsal', ...([BASE, GARDENER].includes(name) ? ['new-project'] : []));
    if (!(name === BASE && OWN_TO_BASE.test(inside))) for (const [who, dep] of world.exact) if (dep === name && world.tested.includes(who)) {
      tests.push(who);
      if (who === GARDENER) jobs.push('scrum-linux');
    }
    return {jobs: [...(tests.length ? ['windows'] : []), ...jobs], parts: [...tests, ...parts], tests, packages: [name]};
  }
  if (/^profession-templates\.json$/.test(file)) return none;
  if (/^assistants\/publisher\//.test(file)) return {...none, jobs: ['windows'], parts: ['repository']};
  if (/^scripts\/(local-registry|new-project)\.cjs$/.test(file)) return {...none, jobs: ['new-project', 'release-rehearsal']};
  if (/^scripts\/release-rehearsal\.cjs$|^\.github\/workflows\/publish\.yml$/.test(file)) return {...none, jobs: ['release-rehearsal']};
  if (/^(README|CONTRIBUTING|AGENTS|CLAUDE)\.md$|^(LICENSE|NOTICE|\.gitignore|\.github\/identity\.json)$|^scripts\/(english-only|identity-check)\.cjs$/.test(file)) return none;
  return null;
}
// `files` null: everything, and `all` is true: then the tests of Agentic Scrum itself run too.
function plan(files, world = folders()) {
  const whole = {jobs: JOBS, parts: [...world.tested, 'repository', ...setParts(world.sets)], tests: world.tested, packages: world.names};
  const because = (files ?? []).map(file => [file, needs(file, world)]);
  const all = files === null || because.some(([, need]) => need === null);
  const pick = key => all ? whole[key] : whole[key].filter(one => because.some(([, need]) => need[key].includes(one)));
  const jobs = pick('jobs');
  return {all, jobs, left: JOBS.filter(job => !jobs.includes(job)), parts: pick('parts'), tests: pick('tests'), packages: pick('packages'), because};
}

function main([mode, base, ...more]) {
  if (more.length || !(mode === 'all' ? base === undefined : mode === 'since' && /^[0-9a-f]{40}$/.test(base ?? ''))) throw Error('usage: all | since <commit, 40 signs>');
  const files = mode === 'all' ? null : execFileSync('git', ['diff', '--name-only', '--no-renames', '-z', base + '...HEAD'], {cwd: root, encoding: 'utf8'}).split('\0').filter(Boolean);
  const {all, jobs, left, parts, tests, packages, because} = plan(files), words = list => list.join(', ') || 'none';
  const page = ['## Jobs of this run', '',
    mode === 'all' ? 'Everything runs.' : `Only what the changes since \`${base.slice(0, 8)}\` touch. Everything runs on \`main\`, and so before a release.`, '',
    `**Runs:** ${['test', 'composition', ...jobs].join(', ')}`, '', `**Left out:** ${[...left, ...(all ? [] : ['the tests of Agentic Scrum itself'])].join(', ') || 'nothing'}`, '',
    `**Tests of:** ${words(tests)}`, '', `**On Windows:** ${words(parts)}`, '', `**Packed and checked:** ${words(packages)}`, '',
    ...because.map(([file, need]) => `- \`${file}\`: ${need === null ? 'everything' : [...need.jobs, ...need.tests.map(name => 'tests of ' + name)].join(', ') || 'only what always runs'}`), ''].join('\n');
  console.log(page);
  if (left.length && process.env.GITHUB_ACTIONS) console.log('::notice title=Left out in this run::' + left.join(', '));
  if (process.env.GITHUB_STEP_SUMMARY && !process.env.CADENCE_PLAN_QUIET) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, page + '\n');
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, [
    ...JOBS.map(job => [job, job === 'windows' && jobs.includes(job) ? JSON.stringify(parts) : jobs.includes(job)]),
    ['process', all], ['tests', JSON.stringify(tests)], ['packages', JSON.stringify(packages)]
  ].map(([key, value]) => `${key}=${value}\n`).join(''));
}
module.exports = {JOBS, plan, folders, setParts};
if (require.main === module) try { main(process.argv.slice(2)); } catch (error) { console.error(error.message); process.exitCode = 1; }
