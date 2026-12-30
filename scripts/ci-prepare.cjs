'use strict';
// Run from the root of either repository, on a clean CI checkout.
// --scrum: the current folder is the repository of Agentic Scrum, already built (npm run build), with this one checked out in it or around it.
// --scrum --complete: only the full form of the test of complete answers; CADENCE_COMPLETE_PART names the part.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {execFileSync} = require('node:child_process');
const assistants = path.resolve(__dirname, '..', 'packages');
const scrum = process.argv.includes('--scrum') ? path.resolve('packages') : null;
const complete = process.argv.includes('--complete');
if (complete && !scrum) throw Error('--complete needs --scrum: the full form walks the roles of an installed process');
const composition = complete || process.argv.includes('--composition');
const gardener = path.join(assistants, 'gardener');
const templates = require('./build-professions.cjs').plan().map(t => t.name);
const packages = [path.join(assistants, 'assistant-base'), gardener, ...templates.map(name => path.join(assistants, name))];
if (scrum) packages.push(path.join(scrum, 'agentic-scrum'));

const tarballs = fs.mkdtempSync(path.join(os.tmpdir(), 'cadence-tarballs-'));
process.env.SMOKE_TARBALLS = tarballs;
for (const cwd of packages) {
  execFileSync('npm', ['pack', '--workspaces=false', '--ignore-scripts', '--silent', '--pack-destination', tarballs],
    {cwd, stdio: 'inherit', shell: process.platform === 'win32'});
}
// Use the same clean, token-free, tarball-only Cadence install as the smoke tests.
const {buildGarden, install, tarball, gardener: run, copies} = require(path.join(gardener, 'tests/smoke/support.cjs'));
const garden = buildGarden({plant: Boolean(scrum)});
// A garden without a process has no templates. The tests of this repository load them, so they are added for these tests only.
const alone = !scrum && composition;
if (!scrum && !composition) {
  const file = path.join(garden, 'package.json'), project = JSON.parse(fs.readFileSync(file, 'utf8'));
  for (const name of templates) project.dependencies['@cadence-garden/' + name] = tarball(name);
  fs.writeFileSync(file, JSON.stringify(project, null, 2) + '\n');
  install(garden);
}
const versions = copies(garden);
const semver = require(path.join(garden, 'node_modules', 'semver'));
for (const folder of packages) {
  const p = require(path.join(folder, 'package.json'));
  if (alone && templates.includes(path.basename(folder))) { assert.equal(versions[p.name], undefined, p.name + ' belongs to a process only'); continue; }
  assert.deepEqual(versions[p.name], [p.version], p.name + ' must be installed exactly once at the tested version');
  for (const [name, range] of Object.entries(p.peerDependencies || {})) {
    assert(semver.satisfies(versions[name]?.[0], range), p.name + ' requires ' + name + '@' + range);
  }
}

if (!composition) {
  // Resolve dependencies in both CommonJS and ESM without modifying the workspace manifests.
  fs.symlinkSync(path.join(garden, 'node_modules'), path.resolve('node_modules'), 'junction');
} else if (complete) {
  execFileSync(process.execPath, ['--test', 'tests/smoke/complete-answers.test.cjs'], {cwd: gardener, stdio: 'inherit', env: {...process.env, CADENCE_COMPLETE: 'full'}});
} else if (scrum) {
  const agentic = path.join(scrum, 'agentic-scrum');
  execFileSync(process.execPath, [path.join(agentic, 'scripts/compose-check.cjs'), garden], {stdio: 'inherit'});
  for (const cwd of [gardener, agentic]) {
    execFileSync(process.execPath, ['--test', 'tests/smoke/*.test.cjs'], {cwd, stdio: 'inherit'});
  }
} else {
  fs.writeFileSync(path.join(garden, 'AGENTS.md'), '# Garden\n\nThis project is a garden.\n');
  const conduct = ['conduct', '--profile', 'contextual', '--contexts', 'extension.add'];
  const doctor = run(garden, ['doctor']);
  const brief = run(garden, conduct);
  const full = run(garden, [...conduct, '--full']);
  const role = run(garden, ['role', 'product-owner']);
  for (const result of [doctor, brief, full]) {
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.json?.ok, true, result.stdout.slice(0, 400));
  }
  assert.equal(brief.json.gardenerOnly?.route, 'cadence-gardener add <extension>');
  assert(full.json.gardenerContext?.selected?.includes('gardener.setup'));
  assert.equal(role.json?.ok, false);
  assert.match(role.json.error, /cadence-gardener add agentic-scrum/);
  console.log('Gardener-only garden passed');
}
