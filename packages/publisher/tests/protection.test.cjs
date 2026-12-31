'use strict';
// The roles and tasks that write outside of a project protect it: a missing one stops everything, a changed one whoever loads it.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {createPackage} = require('@cadence-garden/assistant-base/resources');
const {selectProfile} = require(path.join(path.dirname(require.resolve('@cadence-garden/assistant-base/package.json')), 'lib/context-profile.cjs'));
const tools = require('@cadence-garden/assistant-base/toolshed');
const root = path.resolve(__dirname, '..'), {name} = require('../package.json');
const made = [];
process.on('exit', () => { for (const dir of made) fs.rmSync(dir, {recursive: true, force: true}); });
const folder = () => { const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'publisher-protection-')); made.push(dir); return dir; };
// This package, whole or damaged, beside the other tool roles, as a process composes them.
function garden({remove, change} = {}) {
  const directory = folder();
  for (const part of ['package.json', 'package-manifest.json', 'payload']) fs.cpSync(path.join(root, part), path.join(directory, part), {recursive: true});
  if (remove) fs.rmSync(path.join(directory, 'payload', remove));
  if (change) fs.appendFileSync(path.join(directory, 'payload', change), 'x');
  return createPackage({directory, dependencies: [tools]});
}
const refusal = call => { try { call(); } catch (error) { return error.message; } return 'NOT REFUSED'; };
const everything = plant => { const consumer = folder(); return {
  roles: () => plant.roles(), tasks: () => plant.capabilities(), conduct: () => plant.resolveConduct({consumer}),
  role: () => plant.resolveRole({consumer, roleId: 'source-reader'}), task: () => plant.resolveContext({consumer, capabilityId: 'source-read'}),
}; };
const CRUD = ['crud-comment', 'crud-instance', 'crud-item-field', 'crud-pull-request'];

test('without damage everything loads', () => {
  for (const [what, call] of Object.entries(everything(garden()))) assert.doesNotThrow(call, what);
});
for (const file of ['agents/publisher/core.md', 'agents/instance-crud/core.md', 'skills/publisher/publication-execute/scripts/egress_check.py', ...CRUD.map(id => `skills/crud/${id}/SKILL.md`)])
  test(`missing ${file} stops everything, and verify() still answers`, () => {
    const plant = garden({remove: file});
    for (const [what, call] of Object.entries(everything(plant))) {
      assert(refusal(call).startsWith(`Protection missing: ${file} of `), `${what}: ${refusal(call)}`);
      assert(refusal(call).endsWith(` Way out: install ${name} again`), refusal(call));
    }
    assert(plant.verify().problems.some(p => p.path === file && p.problem === 'missing file' && p.protection === true));
  });
test('a changed protection stops whoever loads it, and verify() marks it', () => {
  const plant = garden({change: 'skills/crud/crud-pull-request/SKILL.md'}), consumer = folder();
  assert.match(refusal(() => plant.resolveContext({consumer, capabilityId: 'crud-pull-request'})), /integrity mismatch/);
  assert.doesNotThrow(() => plant.resolveRole({consumer, roleId: 'source-reader'}));
  assert.equal(plant.verify().problems.find(p => p.path === 'skills/crud/crud-pull-request/SKILL.md')?.protection, true);
});
test('the texts run every Python script through the resolver of Assistant Base, never a bare python', () => {
  const payload = path.join(root, 'payload'), texts = fs.readdirSync(payload, {recursive: true}).filter(f => f.endsWith('.md')).map(f => [f, fs.readFileSync(path.join(payload, f), 'utf8')]);
  for (const [file, text] of texts) assert.doesNotMatch(text, /`python3? /, file);
  const runs = texts.flatMap(([, text]) => text.match(/cadence-assistant-base\.cjs python </g) ?? []).length;
  assert(runs >= 6, 'runs through the resolver: ' + runs);
});
test('the catalog marks every module of instance-crud as called only by the Publisher, and no other', () => {
  const {catalog} = selectProfile(garden(), {profile: 'contextual'}).contextProfile, crud = catalog.filter(m => m.id.startsWith('instance-crud.'));
  assert.equal(crud.length, 4);
  for (const m of crud) assert.deepEqual(m.callers, ['publisher'], m.id);
  assert.deepEqual(catalog.filter(m => m.callers && !crud.includes(m)), []);
});
test('the Publisher gets the Patterns of the Base Assistant, the module of its operation and none of another role', () => {
  const plant = garden(), consumer = folder(), load = contexts => plant.resolveRole({consumer, roleId: 'publisher', ...(contexts ? {contexts} : {})}).resources;
  const {layer} = JSON.parse(fs.readFileSync(plant.resource('agents/base-assistant/context-map.json'), 'utf8'));
  assert.deepEqual(load().filter(r => r.layer === 'patterns').map(r => r.path), layer.patterns.flatMap(p => p.resources));
  assert.deepEqual(load(['publication-draft', 'compute.resolve']).map(r => r.path).filter(p => p.includes('/modules/')).sort(),
    ['agents/base-assistant/modules/compute.md', 'agents/base-assistant/modules/startup-and-rollout.md', 'agents/publisher/modules/publication-draft.md']);
  assert.deepEqual(load(['source-read']).map(r => r.path).filter(p => p.includes('source-reader')), []);
});
