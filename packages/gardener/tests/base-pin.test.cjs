'use strict';
// The rule that only Publisher calls the CRUD roles comes from Assistant Base (`callers`). With an
// older Base every caller passes without a word, so the range must begin at a version that names them.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const semver = require('semver');

const PKG = '@cadence-garden/assistant-base', FIRST = '0.1.21';
const range = require('../package.json').peerDependencies[PKG];
let dir = null;
try { dir = path.dirname(require.resolve(PKG + '/package.json')); } catch {}

test('the range of Assistant Base is a caret range, and every version in it names the callers of its roles', () => {
  assert.match(range, /^\^\d+\.\d+\.\d+$/);
  assert.ok(semver.gte(semver.minVersion(range), FIRST), range + ' begins without callers; ' + FIRST + ' is the first version that has them');
});

test('the installed Assistant Base lies in the range, and the Publisher is not in it', {skip: !dir && process.env.CADENCE_REQUIRE_BASE !== '1' && 'Assistant Base not installed'}, () => {
  assert.ok(dir, 'Assistant Base is not installed');
  const {version} = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
  assert.ok(semver.satisfies(version, range), `${version} is not in ${range}`);
  const {roles} = JSON.parse(fs.readFileSync(path.join(dir, 'toolshed/package-manifest.json'), 'utf8'));
  assert.deepStrictEqual(roles.filter(r => ['publisher', 'instance-crud'].includes(r.id)), []);
});

test('doctor: every installed version in the range is right, one outside it is named', async () => {
  const {doctor} = await import('../lib/doctor.mjs'), first = semver.minVersion(range);
  // An Assistant Base of this version, in which everything else is sound.
  const problems = version => doctor({
    load: () => ({version, verify: () => ({valid: true, files: 1}), patterns: () => ({mode: 'installed'})}),
    findPython: () => ({ok: true, command: 'python3', argv: ['python3'], version: '3.12.1', executable: 'python3', pyyaml: '6.0.1', tried: []}),
  }).problems ?? [];
  const patch = semver.inc(first, 'patch');
  for (const version of [first.version, patch, semver.inc(patch, 'patch')]) assert.deepStrictEqual(problems(version), [], version);
  for (const version of ['0.1.21', semver.inc(first, 'minor'), semver.inc(first, 'major')]) {
    const found = problems(version);
    assert.strictEqual(found.length, 1, version);
    assert.ok(found[0].includes(version) && found[0].includes(range), found[0]);
  }
});
