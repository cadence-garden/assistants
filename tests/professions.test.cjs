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

// The base may be an earlier one that it still lists; a template above is always the present one.
for (const t of templates) test(t.name + ' is an empty inheritable template with current templates above it and a base that is known', () => {
  const sdk = require('../packages/' + t.name);
  assert.equal(sdk.verify().valid, true);
  const own = sdk.roles().filter(r => r.owner === sdk.name);
  assert.deepEqual(own.map(r => r.id), [t.role]);
  assert(own[0].abstract && own[0].internal);
  assert.deepEqual(require(sdk.resource(own[0].contextMap, own[0].owner)).modules, []);
  assert.deepEqual(sdk.capabilities().map(c => c.id), base.capabilities().map(c => c.id));
  const {inheritance, writes} = sdk.resolveRole({consumer, roleId: t.role, profile: 'contextual'});
  assert.deepEqual(inheritance.chain.map(m => m.id), [...above(t), t.role]);
  const [first, ...others] = inheritance.chain.slice(0, -1).map(m => m.pin.status);
  assert(['current', 'older'].includes(first), first);
  assert(others.every(status => status === 'current'), others.join());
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
// The same with every template built on an earlier revision of the base, whatever the list says today.
const layer = JSON.parse(fs.readFileSync(path.join(root, 'packages/assistant-base/payload/agents/base-assistant/context-map.json'), 'utf8')).layer;
const present = layer.definition.revision, earlier = layer.priorRevisions.at(-1).revision;
const direct = templates.filter(x => x.parent === 'base-assistant').map(x => x.name);
function builtEarlier(t) {
  const space = workspace(t, list => {
    for (const x of Object.values(list)) x.priorRevisions = [];
    for (const name of direct) list[name].baseRevision = earlier;
  });
  for (const x of templates) fs.rmSync(path.join(space.at, 'packages', x.name), {recursive: true});
  run({at: space.at});
  const files = () => templates.flatMap(x => fs.readdirSync(path.join(space.at, 'packages', x.name), {recursive: true, withFileTypes: true})).filter(e => e.isFile())
    .map(e => path.join(e.parentPath, e.name)).sort().map(f => [path.relative(space.at, f), fs.readFileSync(f, 'utf8')]);
  const pin = name => JSON.parse(fs.readFileSync(path.join(space.at, 'packages', name, 'package-manifest.json'), 'utf8')).roles[0].extends.revision;
  return {...space, files, pin};
}
test('one more template is one more entry in the list', t => {
  const {at, load} = workspace(t, list => { list['new-one'] = {title: 'New One', version: '0.1.0', parent: 'developer', priorRevisions: []}; });
  assert.throws(() => run({at, check: true}), /Stale profession template: packages\/new-one\//);
  assert.equal(run({at}).length, templates.length + 1);
  const chain = load('new-one').resolveRole({consumer: at, roleId: 'new-one', profile: 'contextual'}).inheritance.chain;
  assert.deepEqual(chain.map(m => m.id), ['base-assistant', 'developer', 'new-one']);
});
test('a changed template needs its earlier revision and a new version; a role pinned to the earlier one still loads', t => {
  const {at, write, load, pin} = builtEarlier(t);
  const old = plan(at).find(x => x.name === 'qa-engineer').revision;
  assert.equal(pin('qa-engineer'), earlier);
  write(list => { list['qa-engineer'].title = 'Quality Engineer'; });
  const {version} = JSON.parse(fs.readFileSync(path.join(root, 'profession-templates.json'), 'utf8'))['qa-engineer'], next = version.replace(/\d+$/, n => Number(n) + 1);
  for (const check of [true, false]) assert.throws(() => run({at, check}), {message: `qa-engineer changed: add its earlier revision "${old}" to priorRevisions in profession-templates.json\nqa-engineer changed: raise its version ${version} in profession-templates.json\nqa-engineer changed: remove its baseRevision in profession-templates.json, so that it takes the present one`});
  write(list => { Object.assign(list['qa-engineer'], {version: next, priorRevisions: [old]}); delete list['qa-engineer'].baseRevision; });
  run({at});
  assert.equal(pin('qa-engineer'), present);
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
test('a baseRevision is refused when Assistant Base does not list it, and below another template', t => {
  const unknown = 'sha256:' + '0'.repeat(64);
  const {at, write} = workspace(t, list => { list['qa-engineer'].baseRevision = unknown; });
  const refused = (...words) => { for (const check of [true, false]) assert.throws(() => run({at, check}), error => words.every(word => error.message.includes(word)) || assert.fail(error.message)); };
  refused('qa-engineer', unknown);
  write(list => { list['qa-engineer'].baseRevision = earlier; list['backend-dev'].baseRevision = earlier; });
  refused('backend-dev', 'baseRevision');
});
test('when only the base has changed, each template directly below it says so in one line, and then stays as it is', t => {
  const {at, write, files} = builtEarlier(t), before = files();
  write(list => { for (const name of direct) delete list[name].baseRevision; });
  for (const check of [true, false]) assert.throws(() => run({at, check}), error => {
    const lines = error.message.split('\n');
    assert.deepEqual(lines.map(line => line.split(':')[0]), direct);
    for (const line of lines) assert(line.includes(`"baseRevision": "${earlier}"`), line);
    return true;
  });
  write(list => { for (const name of direct) list[name].baseRevision = earlier; });
  assert.equal(run({at, check: true}).length, templates.length);
  run({at});
  assert.deepEqual(files(), before);
});
test('a template built on an earlier base loads with the present texts of the base', t => {
  const {at, load} = builtEarlier(t);
  const {inheritance, resources} = load('qa-engineer').resolveRole({consumer: at, roleId: 'qa-engineer', profile: 'contextual', contexts: ['publication.request']});
  assert.deepEqual([inheritance.chain[0].pin.declared, inheritance.chain[0].pin.status], [earlier, 'older']);
  for (const file of ['instructions/assistant-core.md', 'agents/base-assistant/modules/publication-request.md']) {
    const sum = require('node:crypto').createHash('sha256').update(fs.readFileSync(path.join(root, 'packages/assistant-base/payload', file))).digest('hex');
    assert.equal(resources.find(r => r.path === file)?.revision, 'sha256:' + sum, file);
  }
});
