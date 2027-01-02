'use strict';
// A release selects one public package. Verify the whole dependency chain before testing it.
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const repo = 'assistants';
const {order, read} = require('./release-order.cjs');
const templates = require('./build-professions.cjs').plan().map(t => t.name);
const PUBLISHER = 'publisher', scanned = [...templates, PUBLISHER];
const scope = '@cadence-garden/';
const names = order(read([path.join(root, 'packages')])).map(p => p.name.slice(scope.length));
const folder = name => path.join(root, 'packages', name);
const pkg = name => require(path.join(folder(name), 'package.json'));

// Exact versions, ^ ranges and `>=a.b.c <1.0.0` are the only forms in use here; `floor` is the lowest version of each.
const WIDE = /^>=(\d+\.\d+\.\d+) <1\.0\.0$/, floor = range => WIDE.exec(range)?.[1] ?? range.replace('^', '');
function accepts(range, version) {
  const [major, minor, patch] = version.split('.').map(Number), [a, b, c] = floor(range).split('.').map(Number);
  if (WIDE.test(range)) return major === 0 && a === 0 && (minor > b || (minor === b && patch >= c));
  if (!range.startsWith('^')) return range === version;
  return major === a && (a ? minor > b || (minor === b && patch >= c) : minor === b && patch >= c);
}

function validate() {
  assert.deepEqual([...names].sort(), ['assistant-base', 'gardener', ...scanned].sort(), 'Every package is Assistant Base, the Gardener, the Publisher or a listed template');
  for (const name of names) {
    const p = pkg(name);
    assert.equal(p.name, scope + name);
    assert.match(p.version, /^\d+\.\d+\.\d+$/);
    assert(!p.private, p.name + ' cannot be published');
    assert.equal(p.repository.url, 'git+https://github.com/cadence-garden/' + repo + '.git');
    assert.equal(p.repository.directory, 'packages/' + name);
    for (const [dep, version] of Object.entries(p.dependencies || {})) {
      // A package from outside may name a minimum, so that a project gets its corrections without a release of ours.
      assert.match(version, dep.startsWith(scope) ? /^\d+\.\d+\.\d+$/ : /^\^?\d+\.\d+\.\d+$/, dep + ' must be pinned');
      if (dep.startsWith(scope)) {
        const local = dep.slice(scope.length);
        assert(names.includes(local), dep + ' is not a public workspace');
        assert.equal(version, pkg(local).version, dep + ' pin differs from the workspace version');
      }
    }
    for (const [dep, range] of Object.entries(p.peerDependencies || {})) {
      assert(/^\^?\d+\.\d+\.\d+$/.test(range) || (templates.includes(name) && dep === scope + 'assistant-base' && WIDE.test(range)), dep + ' needs an exact version or a minimum such as ^0.1.0; only a template takes a wide range of Assistant Base');
      assert(names.includes(dep.slice(scope.length)), dep + ' is not a public workspace');
      assert(accepts(range, pkg(dep.slice(scope.length)).version), p.name + ' does not accept ' + dep + ' of this repository');
    }
  }
  // A project has one copy of Assistant Base, so the Gardener names it as peer, never as dependency. It takes each fitting
  // version from a first one on; scripts/new-project.cjs tries a new base with the last Gardener on npm.
  assert.match(pkg('gardener').peerDependencies[scope + 'assistant-base'], /^\^\d+\.\d+\.\d+$/, 'the Gardener takes Assistant Base from a first version on, such as ^0.6.3');
}

function target(ref, tag) {
  const name = names.find(n => ref === 'refs/tags/' + n + '-v' + pkg(n).version);
  assert(name, 'Expected a public package tag matching <package>-v<version>');
  if (process.env.GITHUB_EVENT_NAME === 'release') assert.equal(ref, 'refs/tags/' + tag);
  return name;
}

// The rehearsal of a release has a registry of its own, and there nothing arrives late.
const rehearsal = process.env.CADENCE_REHEARSAL_REGISTRY, registry = rehearsal || 'https://registry.npmjs.org/', attempts = rehearsal ? 1 : 60;
async function waitForDependencies(name) {
  for (const [dep, range] of Object.entries({...pkg(name).dependencies, ...pkg(name).peerDependencies})) {
    if (!dep.startsWith(scope)) continue;
    const version = floor(range);
    const url = registry + dep + '/-/' + dep.slice(scope.length) + '-' + version + '.tgz';
    for (let attempt = 1; ; attempt++) {
      try {
        const response = await fetch(url, {signal: AbortSignal.timeout(15000)});
        if (response.ok && (await response.arrayBuffer()).byteLength) break;
      } catch { /* The registry may still be propagating the tarball. */ }
      assert(attempt < attempts, dep + '@' + version + ' is not downloadable');
      await new Promise(resolve => setTimeout(resolve, 10000));
    }
    console.log(dep + '@' + version + ' is downloadable');
  }
}

// A template and the Publisher have no scan of their own; their packed content is scanned from here, without exceptions.
function scanContent(name) {
  const {scan} = require('../packages/assistant-base/scripts/packed-leak-check.cjs');
  const identity = require('../.github/identity.json');
  const out = JSON.parse(execFileSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], {cwd: folder(name), encoding: 'utf8', shell: process.platform === 'win32'}));
  const problems = out[0].files.flatMap(f => scan(fs.readFileSync(path.join(folder(name), f.path), 'utf8'), {identity}).map(hit => f.path + ': ' + hit));
  assert.deepEqual(problems, [], name);
}

function check() {
  const run = (cwd, ...args) => execFileSync(process.execPath, args, {cwd, stdio: 'inherit'});
  run(root, 'scripts/licence-check.cjs');
  run(root, 'scripts/build-professions.cjs', '--check');
  run(folder(PUBLISHER), 'scripts/rehash.cjs', '--check');
  // In a pull request only the changed packages are packed (CADENCE_PACKAGES, a JSON list from ci-plan.cjs); before a release all.
  const chosen = process.env.CADENCE_PACKAGES ? JSON.parse(process.env.CADENCE_PACKAGES) : names;
  for (const name of names.filter(name => chosen.includes(name))) {
    console.log('Checking ' + name);
    run(root, 'scripts/licence-check.cjs', folder(name));
    if (scanned.includes(name)) { scanContent(name); continue; }
    run(folder(name), 'scripts/rehash.cjs', '--check');
    run(folder(name), 'scripts/packed-leak-check.cjs');
  }
}

module.exports = {accepts};

if (require.main === module) {
  validate();
  const mode = process.argv[2];
  if (!mode) check();
  else {
    const name = target(process.env.GITHUB_REF, process.env.RELEASE_TAG);
    if (mode === 'tag') console.log(name);
    else if (mode === 'wait') waitForDependencies(name).catch(e => { console.error(e); process.exitCode = 1; });
    else throw Error('Unknown mode ' + mode);
  }
}
