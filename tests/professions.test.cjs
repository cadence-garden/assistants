'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const base = require('../packages/assistant-base');
const {plan, run} = require('../scripts/build-professions.cjs');
const root = path.resolve(__dirname, '..'), consumer = root, templates = plan();
const above = t => t.parent === 'base-assistant' ? ['base-assistant'] : [...above(templates.find(x => x.name === t.parent)), templates.find(x => x.name === t.parent).role];

for (const t of templates) test(t.name + ' is an empty inheritable template with current parents', () => {
  const sdk = require('../packages/' + t.name);
  assert.equal(sdk.verify().valid, true);
  const own = sdk.roles().filter(r => r.owner === sdk.name);
  assert.deepEqual(own.map(r => r.id), [t.role]);
  assert(own[0].abstract && own[0].internal);
  assert.deepEqual(require(sdk.resource(own[0].contextMap, own[0].owner)).modules, []);
  assert.deepEqual(sdk.capabilities().map(c => c.id), base.capabilities().map(c => c.id));
  const {inheritance, writes} = sdk.resolveRole({consumer, roleId: t.role, profile: 'contextual'});
  assert.deepEqual(inheritance.chain.map(m => m.id), [...above(t), t.role]);
  assert(inheritance.chain.slice(0, -1).every(m => m.pin.status === 'current'));
  assert.deepEqual(writes, []);
});
test('neither Assistant Base nor an ordinary Gardener carries a template', () => {
  assert.deepEqual(base.roles().map(r => r.id), ['base-assistant']);
  const roles = [...base.roles(), ...require('../packages/gardener/layer').roles()].map(r => r.id);
  assert(roles.includes('gardener'));
  assert.deepEqual(templates.filter(t => roles.includes(t.role)), []);
});

// A copy of the list, the built templates and Assistant Base, in which the list can be changed.
function workspace(t, change) {
  const at = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'templates-')));
  t.after(() => fs.rmSync(at, {recursive: true, force: true}));
  for (const file of ['LICENSE', 'NOTICE']) fs.copyFileSync(path.join(root, file), path.join(at, file));
  for (const x of templates) fs.cpSync(x.folder, path.join(at, 'packages', x.name), {recursive: true});
  fs.symlinkSync(path.join(root, 'packages/assistant-base'), path.join(at, 'packages/assistant-base'), 'junction');
  const list = JSON.parse(fs.readFileSync(path.join(root, 'profession-templates.json'), 'utf8'));
  const write = edit => { edit(list); fs.writeFileSync(path.join(at, 'profession-templates.json'), JSON.stringify(list)); };
  write(change);
  const load = name => {
    fs.mkdirSync(path.join(at, 'node_modules/@cadence-garden'), {recursive: true});
    for (const dir of fs.readdirSync(path.join(at, 'packages'))) {
      const link = path.join(at, 'node_modules/@cadence-garden', dir);
      if (!fs.existsSync(link)) fs.symlinkSync(path.join(at, 'packages', dir), link, 'junction');
    }
    return require(path.join(at, 'packages', name));
  };
  return {at, write, load};
}
test('one more template is one more entry in the list', t => {
  const {at, load} = workspace(t, list => { list['new-one'] = {title: 'New One', version: '0.1.0', parent: 'developer', priorRevisions: []}; });
  assert.throws(() => run({at, check: true}), /Stale profession template: packages\/new-one\//);
  assert.equal(run({at}).length, templates.length + 1);
  const chain = load('new-one').resolveRole({consumer: at, roleId: 'new-one', profile: 'contextual'}).inheritance.chain;
  assert.deepEqual(chain.map(m => m.id), ['base-assistant', 'developer', 'new-one']);
});
test('a changed template needs its earlier revision and a new version; a role pinned to the earlier one still loads', t => {
  const {at, write, load} = workspace(t, list => { list['qa-engineer'].title = 'Quality Engineer'; });
  const old = templates.find(x => x.name === 'qa-engineer').revision;
  const {version} = JSON.parse(fs.readFileSync(path.join(root, 'profession-templates.json'), 'utf8'))['qa-engineer'], next = version.replace(/\d+$/, n => Number(n) + 1);
  for (const check of [true, false]) assert.throws(() => run({at, check}), {message: `qa-engineer changed: add its earlier revision "${old}" to priorRevisions in profession-templates.json\nqa-engineer changed: raise its version ${version} in profession-templates.json`});
  write(list => Object.assign(list['qa-engineer'], {version: next, priorRevisions: [old]}));
  run({at});
  const parent = load('qa-engineer'), folder = path.join(at, 'child');
  fs.mkdirSync(path.join(folder, 'payload'), {recursive: true});
  fs.writeFileSync(path.join(folder, 'payload/core.md'), '# Tester\n');
  fs.writeFileSync(path.join(folder, 'package.json'), JSON.stringify({name: 'child', version: '1.0.0'}));
  const sha256 = require('node:crypto').createHash('sha256').update('# Tester\n').digest('hex');
  const child = revision => {
    fs.writeFileSync(path.join(folder, 'package-manifest.json'), JSON.stringify({schemaVersion: 2, files: [{path: 'core.md', owner: 'child', sha256}], roles: [{id: 'tester', entry: 'core.md', extends: {id: 'qa-engineer', revision}}]}));
    return require('../packages/assistant-base/lib/resources.cjs').createPackage({directory: folder, dependencies: [parent]}).resolveRole({consumer: at, roleId: 'tester', profile: 'contextual'});
  };
  assert.equal(child(old).inheritance.chain.at(-1).pin.status, 'older');
  assert.throws(() => child('sha256:' + '0'.repeat(64)), /which is not available/);
  // An earlier revision that was once listed may not leave the list again.
  write(list => { list['qa-engineer'].priorRevisions = []; });
  assert.throws(() => run({at, check: true}), /add its earlier revision/);
});
