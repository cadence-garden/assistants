'use strict';
// Assistants that are installed as packages: which packages count, what `roles`, `role`, `brief`,
// `delegate-context`, `delegate-task` and `way` do with their roles, and what happens when one is damaged.
// Every package here is made by hand and has an invented name: the program may know none of them.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const {pathToFileURL} = require('node:url');

const repo = path.resolve(__dirname, '..'), bin = path.join(repo, 'bin', 'cadence-gardener.mjs');
const GARDENER = '@cadence-garden/gardener', BASE = '@cadence-garden/assistant-base';
let baseDir = null; try { baseDir = path.dirname(require.resolve(BASE + '/package.json')); } catch {}
const skip = !baseDir && process.env.CADENCE_REQUIRE_BASE !== '1' && 'Assistant Base not installed';
const json = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const baseLayer = () => json(path.join(baseDir, 'payload/agents/base-assistant/context-map.json')).layer;

// ---- a project and its packages ----
const put = (dir, file, content) => { const at = path.join(dir, file); fs.mkdirSync(path.dirname(at), {recursive: true}); fs.writeFileSync(at, typeof content === 'string' ? content : JSON.stringify(content, null, 2)); };
const folder = t => { const at = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'installed-'))); t.after(() => fs.rmSync(at, {recursive: true, force: true})); return at; };
const ownWords = id => `The ${id} counts the teacups before it touches a kettle.`;
const NEEDS_BASE = {peerDependencies: {[BASE]: '*'}};
// Writes who was loaded, so that a test sees whether the code of a package ran.
const NOTE = "if (process.env.LOADED_LOG) require('node:fs').appendFileSync(process.env.LOADED_LOG, require('./package.json').name + '\\n');\n";
const INDEX = NOTE + `module.exports = require('${BASE}/resources').createPackage({directory: __dirname, dependencies: [require('${BASE}')]});\n`;

// One package. A role is an ID, or {id, callers, pin, able, abstract}. `able`: it has a module, `<id>-pour`, and a Skill, `<id>-wash`; 'internal': the Skill is not public.
const ownWork = (id, what) => `To ${what} as ${id}, warm the pot first.`;
function writePackage(dir, {name, version = '1.2.0', roles = [], needs = NEEDS_BASE, index = INDEX, manifest = {}, meta = {}}) {
  const files = [], text = (file, content) => { put(dir, 'payload/' + file, content); files.push({path: file, owner: name, sha256: crypto.createHash('sha256').update(content).digest('hex')}); };
  const modules = [], skills = [], catalog = roles.map(r => typeof r === 'string' ? {id: r} : r).map(({id, callers, pin = baseLayer().definition.revision, able, abstract}) => {
    text(`agents/${id}/core.md`, `# ${id}\n\n${ownWords(id)}\n`);
    text(`agents/${id}/interface.md`, `# ${id} interface\n\n- Responsibility: count the teacups as ${id}.\n`);
    const map = `agents/${id}/context-map.json`, context = {};
    if (able) {
      const module = {id: `${id}.pour`, triggers: [`${id}-pour`, `${id}.pour.requested`], resources: [`agents/${id}/modules/pour.md`], requires: []};
      text(module.resources[0], `# Pour\n\n${ownWork(id, 'pour')}\n`);
      text(`skills/${id}/wash/SKILL.md`, `---\nname: ${id}-wash\n---\n# Wash\n\n${ownWork(id, 'wash')}\n`);
      text(map, JSON.stringify({version: 1, core: [`agents/${id}/core.md`], modules: [module], budget: {maxCoreBytes: 4096, maxCoreResources: 1, maxModuleBytes: 4096}}));
      modules.push(module); skills.push({id: `${id}-wash`, description: `Wash the cups as ${id}.`, actor: id, status: 'active', ...(able === 'internal' ? {public: false} : {}), entry: `skills/${id}/wash/SKILL.md`, context: [], prerequisites: []});
      context.contextual = {when: {capabilityIds: [...module.triggers, `${id}-wash`]}, entry: `agents/${id}/core.md`, context: [], delegation: [], interface: [`agents/${id}/interface.md`], contextMap: map};
    }
    if (abstract) {
      text(map, JSON.stringify({version: 1, core: [`agents/${id}/core.md`], modules: [], budget: {maxCoreBytes: 4096, maxCoreResources: 1}, layer: {id, definition: {source: name, revision: 'sha256:' + 'a'.repeat(64)}}}));
      Object.assign(context, {abstract, internal: true, contextMap: map});
    }
    return {id, ...context, entry: `agents/${id}/core.md`, domain: 'operations', context: [], delegation: [], interface: [`agents/${id}/interface.md`], extends: {id: 'base-assistant', revision: pin, patterns: 'installed'}, ...(callers ? {callers} : {})};
  });
  fs.mkdirSync(path.join(dir, 'payload'), {recursive: true});
  // Only the entry is exported: the program reads the two data files as files.
  put(dir, 'package.json', {name, version, main: 'index.cjs', exports: {'.': './index.cjs'}, ...needs, ...meta});
  put(dir, 'index.cjs', index);
  if (manifest !== null) put(dir, 'package-manifest.json', typeof manifest === 'string' ? manifest : {schemaVersion: 2, name, version, entrypoints: {}, contextualConduct: {version: 1, core: [], modules}, baseline: [], ordinaryContext: [], roles: catalog, roleExtensions: [], capabilities: skills, capabilityExtensions: [], discoveryLinks: [], files, ...manifest});
  return dir;
}
const PROCESS = {name: 'tea-process', version: '3.0.0', roles: ['writer', {id: 'stamper', callers: ['writer']}], needs: {peerDependencies: {[BASE]: '*', [GARDENER]: '*'}}};
const TESTER = {name: '@example/tester', roles: ['tester']};
const HELPER = {name: 'plain-helper', version: '0.4.0', roles: ['plain-helper']};

// `packages`: each with `field`, the list in which package.json names it; null: in none. `process`: true, or a process package of its own.
function garden(t, packages = [], {process: withProcess = false} = {}) {
  const root = folder(t), modules = path.join(root, 'node_modules'), project = {name: 'garden', private: true, scripts: {gardener: 'cadence-gardener'}, dependencies: {[GARDENER]: json(path.join(repo, 'package.json')).version}};
  fs.mkdirSync(path.join(modules, '@cadence-garden'), {recursive: true});
  fs.symlinkSync(repo, path.join(modules, GARDENER), 'junction');
  fs.symlinkSync(baseDir, path.join(modules, BASE), 'junction');
  for (const {field = 'dependencies', ...p} of [...(withProcess ? [withProcess === true ? PROCESS : withProcess] : []), ...packages]) {
    writePackage(path.join(modules, p.name), p);
    if (field) (project[field] ??= {})[p.name] = p.version ?? '1.2.0';
  }
  put(root, 'package.json', project);
  put(root, 'AGENTS.md', '# Garden\n');
  const log = path.join(folder(t), 'loaded.txt');
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CADENCE_|CLAUDE_|BASH_MAX_OUTPUT_LENGTH$)/.test(k)));
  const raw = (...args) => { const r = spawnSync(process.execPath, [bin, ...args], {cwd: root, encoding: 'utf8', windowsHide: true, maxBuffer: 1e8, env: {...env, LOADED_LOG: log}}); assert.ifError(r.error); return {code: r.status, s: r.stdout, err: r.stderr}; };
  const run = (...args) => { const r = raw(...args); assert.ok(r.s, r.err); return {code: r.code, j: JSON.parse(r.s)}; };
  // Reads as an assistant does: only the commands that the answers name.
  const line = c => run(...c.replace(/^npm run gardener -- /, '').split(' '));
  const follow = first => {
    const parts = [first];
    for (;;) { const m = /run: (npm run gardener -- .* --from \d+ --of [0-9a-f]{12})$/.exec(parts.at(-1).j.last || ''); if (!m) return parts; parts.push(line(m[1])); }
  };
  const dir = name => path.join(modules, name);
  const forget = () => fs.rmSync(log, {force: true}), rules = list => put(root, 'package.json', {...project, cadence: {projectAdditions: list}});
  return {root, dir, forget, rules, raw, run, line, follow, loaded: () => fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n') : [], put: (file, content) => { put(root, file, content); return file; }};
}
const short = r => JSON.stringify(r.j).slice(0, 400);
const works = r => { assert.equal(r.code, 0, short(r)); assert.equal(r.j.ok, true, short(r)); return r.j; };
const refused = r => { assert.equal(r.code, 1, short(r)); assert.equal(r.j.ok, false, short(r)); return r.j; };
const joined = parts => parts.flatMap(p => p.j.resources ?? []).map(r => r.content ?? '').join('\n');
const shown = j => (j.installed_assistants ?? []).map(a => a.id);
// The line of `not_used` about these names.
const reasonFor = (j, ...names) => { const found = (j.not_used ?? []).map(n => typeof n === 'string' ? n : JSON.stringify(n)).find(n => names.every(name => n.includes(name))); assert.ok(found, `not_used names ${names.join(' and ')}: ${JSON.stringify(j.not_used)}`); return found; };
// A whole paragraph of the Base Assistant, as proof that its rules came along.
const baseRule = () => { const rule = fs.readFileSync(path.join(baseDir, 'payload/agents/base-assistant/core.md'), 'utf8').split(/\r?\n/).find(l => l.length > 80 && /^[-A-Z]/.test(l)); assert.ok(rule); return rule; };
const holdsRole = (text, id) => { assert.ok(text.includes(ownWords(id)), 'the own words of ' + id); assert.ok(text.includes(baseRule()), 'a rule of Assistant Base'); };
// `brief` either holds the text or names the command that prints it; both ways end at the same text.
const taken = (g, b) => b.resources ? joined(g.follow({j: b})) : joined(g.follow(g.line(b.command)));

// ---- what is shown ----
test('roles names every installed assistant: with and without a scope, from both lists of the project, on Assistant Base in either way', {skip}, t => {
  const g = garden(t, [TESTER, {...HELPER, field: 'devDependencies', needs: {dependencies: {[BASE]: '*'}}}, {name: '@other.scope/two-in-one', version: '2.0.1', roles: ['zebra', 'abacus'], meta: {type: 'module'}}]);
  const j = works(g.run('roles'));
  assert.deepEqual(j.roles, ['abacus', 'base-assistant', 'gardener', 'interpreter', 'plain-helper', 'tester', 'zebra']);
  assert.deepEqual(j.installed_assistants.map(({start, ...a}) => a), [
    {id: 'abacus', package: '@other.scope/two-in-one', version: '2.0.1'},
    {id: 'plain-helper', package: 'plain-helper', version: '0.4.0'},
    {id: 'tester', package: '@example/tester', version: '1.2.0'},
    {id: 'zebra', package: '@other.scope/two-in-one', version: '2.0.1'}]);
  for (const a of j.installed_assistants) {
    assert.match(a.start, new RegExp(`^npm run gardener -- brief ${a.id}(?: --operation <operation>)?$`));
    works(g.line(a.start.replace(/ --operation <operation>$/, '')));
  }
  assert.equal(j.not_used, undefined);
  assert.deepEqual(j.project_assistants, []);
  assert.deepEqual(works(g.run('roles', '--full')), j, '--full says the same');
});

test('with a process package, its roles and the installed assistants stand together, and only the assistants are listed as such', {skip}, t => {
  const j = works(garden(t, [TESTER, HELPER], {process: true}).run('roles'));
  assert.deepEqual(j.roles, ['base-assistant', 'gardener', 'interpreter', 'plain-helper', 'stamper', 'tester', 'writer']);
  assert.deepEqual(shown(j), ['plain-helper', 'tester']);
  assert.equal(j.not_used, undefined);
});

// ---- the text of a role ----
for (const withProcess of [false, true]) {
  const where = withProcess ? 'with a process package' : 'without a process package';
  test(`role and brief lead to the own words of the role and to the rules of Assistant Base, ${where}`, {skip}, t => {
    const g = garden(t, [TESTER, HELPER], {process: withProcess});
    for (const id of ['tester', 'plain-helper']) {
      const first = g.run('role', id); works(first);
      const parts = g.follow(first); parts.forEach(works);
      holdsRole(joined(parts), id);
      const b = works(g.run('brief', id));
      assert.deepEqual(b.writes, []);
      holdsRole(taken(g, b), id);
    }
  });

  test(`role --full holds every text that the package itself resolves, ${where}`, {skip}, t => {
    const g = garden(t, [TESTER], {process: withProcess}), full = works(g.run('role', 'tester', '--full'));
    const own = require(g.dir('@example/tester')).resolveRole({consumer: g.root, roleId: 'tester', profile: 'contextual', contexts: ['role.start']});
    assert.ok(own.resources.some(r => r.owner === '@example/tester') && own.resources.some(r => r.owner === BASE));
    for (const r of own.resources) assert.ok(full.resources.some(f => f.path.split(path.sep).join('/') === r.path && f.content === fs.readFileSync(r.absolute, 'utf8')), `${r.owner}:${r.path}`);
    assert.equal(full.role.id, 'tester');
  });

  test(`delegate-context gives the interface of the role and not its whole text, ${where}`, {skip}, t => {
    const g = garden(t, [TESTER], {process: withProcess}), j = works(g.run('delegate-context', 'tester', '--full'));
    assert.deepEqual([j.delegateContext.mode, j.delegateContext.compact, j.delegateContext.dispatch], ['compact-interface', true, 'not-performed']);
    assert.equal(j.role.id, 'tester');
    assert.ok(j.resources.some(r => r.layer === 'interface' && r.content.includes('count the teacups as tester')));
    assert.ok(!j.resources.some(r => (r.content ?? '').includes(ownWords('tester'))));
  });
}

test('delegate-context answers in the same form as for a role of the process package', {skip}, t => {
  const g = garden(t, [TESTER], {process: true}), [mine, theirs] = ['tester', 'writer'].map(id => works(g.run('delegate-context', id, '--full')));
  assert.deepEqual(mine.delegateContext, theirs.delegateContext);
  assert.deepEqual(Object.keys(mine).sort(), Object.keys(theirs).sort());
  const layers = j => j.resources.map(r => r.layer);
  assert.deepEqual(layers(mine), layers(theirs));
});

test('brief opens the task of the helper with the same lines as for every other role', {skip}, t => {
  const g = garden(t, [TESTER], {process: true}), [mine, theirs] = ['tester', 'writer'].map(id => works(g.run('brief', id, '--parent', 'hub')));
  assert.match(theirs.paste, /^Cadence delegate: role=writer parent=hub\n/);
  assert.equal(mine.paste, theirs.paste.replaceAll('writer', 'tester'));
  assert.equal(mine.command, 'npm run gardener -- role tester');
});

test('a role that pins an earlier definition of the Base Assistant that is still known works', {skip}, t => {
  const g = garden(t, [{...TESTER, roles: [{id: 'tester', pin: baseLayer().priorRevisions[0].revision}]}]);
  assert.deepEqual(shown(works(g.run('roles'))), ['tester']);
  const first = g.run('role', 'tester'); works(first);
  holdsRole(joined(g.follow(first)), 'tester');
});

// The same package twice, once as an assistant and once as the process: the answers may differ in names only.
// Internal Skills: a public one of a process runs only after `bootstrap` has made its entry in the project.
const both = (able, ...ids) => ids.map(id => ({id, able}));
const PAIR = {name: '@example/pair', roles: both('internal', 'tester', 'taster')}, PUBLIC_PAIR = {...PAIR, roles: both(true, 'tester', 'taster')};
const PAIR_PROCESS = {...PROCESS, roles: both('internal', 'writer', 'copier')};
const asPair = text => text.replaceAll('writer', 'tester').replaceAll('copier', 'taster');
// What an answer consists of, without the content and the place of the package.
const shape = r => JSON.stringify([r.code, Object.keys(r.j), r.j.error, r.j.delegateContext, (r.j.resources ?? []).map(x => [x.layer, x.path.split(path.sep).join('/').replace(/^.*node_modules\/(?:@[^/]+\/)?[^/]+\//, '')])]);
const samePair = (g, mine, theirs) => { const m = g.run(...mine); assert.deepEqual(JSON.parse(shape(m)), JSON.parse(asPair(shape(g.run(...theirs)))), mine.join(' ')); return m; };

test('--operation loads a module or a Skill of the role, as for a role of the process package', {skip}, t => {
  const g = garden(t, [PAIR], {process: PAIR_PROCESS}), alone = garden(t, [PUBLIC_PAIR]);
  for (const [name, what] of [['tester-pour', 'pour'], ['tester.pour.requested', 'pour'], ['tester-wash', 'wash']]) {
    const args = ['role', 'tester', '--operation', name], theirs = args.map(a => a.replace('tester', 'writer'));
    for (const where of [g, alone]) {
      const first = where.run(...args); works(first);
      const text = joined(where.follow(first));
      holdsRole(text, 'tester'); assert.ok(text.includes(ownWork('tester', what)), name);
      const b = works(where.run('brief', 'tester', '--operation', name));
      assert.equal(b.command, 'npm run gardener -- role tester --operation ' + name);
    }
    works(samePair(g, [...args, '--full'], [...theirs, '--full']));
  }
  assert.ok(!joined(g.follow(g.run('role', 'tester'))).includes(ownWork('tester', 'pour')), 'without the operation its text stays away');
});

test('an operation that the role does not have is refused, as for a role of the process package', {skip}, t => {
  const g = garden(t, [PAIR], {process: PAIR_PROCESS}), alone = garden(t, [PUBLIC_PAIR]);
  for (const command of ['role', 'brief']) for (const name of ['no.such', 'taster-wash']) {
    refused(samePair(g, [command, 'tester', '--operation', name], [command, 'writer', '--operation', name.replace('taster', 'copier')]));
    refused(alone.run(command, 'tester', '--operation', name));
  }
});

test('interface answers as for a role of the process package', {skip}, t => {
  const g = garden(t, [PAIR], {process: PAIR_PROCESS});
  for (const j of [works(samePair(g, ['interface', 'tester', '--full'], ['interface', 'writer', '--full'])), works(garden(t, [PAIR]).run('interface', 'tester', '--full'))]) {
    assert.ok(j.resources.some(x => x.layer === 'interface' && x.content.includes('count the teacups as tester')));
    assert.ok(!j.resources.some(x => (x.content ?? '').includes(ownWords('tester'))));
  }
});

test('a rule of the project for the role comes with its text, and doctor knows the role', {skip}, t => {
  for (const withProcess of [false, true]) {
    const g = garden(t, [TESTER], {process: withProcess}), rule = 'Blue cups are counted twice in this house.';
    g.put('docs/cups.md', rule + '\n'); g.put('docs/nobody.md', 'Nobody reads this.\n');
    g.rules([{path: 'docs/cups.md', roleId: 'tester', required: true}, {path: 'docs/nobody.md', roleId: 'nobody'}]);
    const first = g.run('role', 'tester'); works(first);
    assert.ok(joined(g.follow(first)).includes(rule));
    const missing = g.run('doctor').j.warnings.filter(w => w.includes('which this garden does not have'));
    assert.equal(missing.length, 1, missing.join('\n'));
    assert.match(missing[0], /docs\/nobody\.md/);
  }
});

// ---- who may call, and handing work on ----
const LIMITED = {name: '@example/kettle', roles: ['kettle', {id: 'spout', callers: ['kettle']}]};
const ticket = async (recipient, more = {}) => ({requestId: 'cups-1', correlationId: 'cups-1', caller: 'gardener', recipient, outcome: 'Count the cups', criteria: ['All cups'], scope: 'docs/', authority: 'Read only', returnRoute: 'chat/lead', parentAddress: 'chat/lead', chainOfCommand: (await import(pathToFileURL(path.join(repo, 'lib/assignment.mjs')))).CHAIN_OF_COMMAND, ...more});

test('roles names the callers of a role in place of a start command that would be refused', {skip}, t => {
  const g = garden(t, [LIMITED]), [kettle, spout] = works(g.run('roles')).installed_assistants;
  assert.deepEqual([kettle.id, kettle.callers], ['kettle', undefined]);
  works(g.line(kettle.start.replace(/ --operation <operation>$/, '')));
  assert.deepEqual(spout, {id: 'spout', package: '@example/kettle', version: '1.2.0', callers: ['kettle']});
});

test('a role that names its callers is refused to everyone else, in the words used for a role of the process package', {skip}, t => {
  const g = garden(t, [LIMITED], {process: true});
  const plain = j => JSON.parse(JSON.stringify(j).replaceAll('stamper', 'spout').replaceAll('writer', 'kettle'));
  for (const command of ['role', 'brief', 'delegate-context']) {
    const mine = refused(g.run(command, 'spout')), theirs = refused(g.run(command, 'stamper'));
    assert.equal(mine.status, 'wrong-caller', command);
    assert.deepEqual(mine, plain(theirs), command);
    works(g.run(command, 'spout', '--caller', 'kettle'));
  }
  assert.deepEqual(works(g.run('role', 'spout', '--caller', 'kettle', '--full')).callerCheck, {role: 'spout', caller: 'kettle', status: 'declared, not verified'});
});

test('delegate-task knows the role: the ticket comes with the command that loads it', {skip}, async t => {
  for (const withProcess of [false, true]) {
    const g = garden(t, [TESTER], {process: withProcess}), j = works(g.run('delegate-task', '--spec', g.put('ticket.json', await ticket('tester'))));
    assert.equal(j.status, 'pending-confirmation');
    assert.match(j.firstAction ?? '', /^Before your first action run: npm run gardener -- role tester /);
  }
});

test('delegate-task checks the callers of the role before it records anything', {skip}, async t => {
  const g = garden(t, [LIMITED]), spec = g.put('ticket.json', await ticket('spout')), before = snapshot(g.root);
  const no = refused(g.run('delegate-task', '--spec', spec));
  assert.deepEqual([no.status, no.role, no.callers, no.requestId], ['wrong-caller', 'spout', ['kettle'], 'cups-1']);
  assert.deepEqual(snapshot(g.root), before);
  const yes = works(g.run('delegate-task', '--spec', spec, '--caller', 'kettle'));
  assert.equal(yes.callerCheck.caller, 'kettle');
});

test('way knows the role as a recipient and gives the command that loads it', {skip}, async t => {
  const g = garden(t, [TESTER]), {outcome, criteria, scope, authority, returnRoute, parentAddress} = await ticket('tester');
  const asked = works(g.run('way', g.put('form.json', {kind: 'hand-on', recipient: 'tester'})));
  assert.equal(asked.remark, undefined);
  const sent = works(g.run('way', g.put('form.json', {...asked.form, outcome, criteria, scope, authority, returnRoute, parentAddress})));
  assert.equal(sent.remark, undefined);
  assert.match(sent.send.text, /^Before your first action run: npm run gardener -- role tester /m);
});

for (const withProcess of [false, true]) test(`route sends an outside write to an installed assistant that has the role for it (${withProcess ? 'with' : 'without'} a process package)`, {skip}, t => {
  const ask = g => works(g.run('route', 'create an issue')), without = ask(garden(t, [TESTER], {process: withProcess}));
  assert.deepEqual([without.owner, without.unavailable], ['gardener', 'publisher']);
  const g = garden(t, [{name: '@example/scribe', roles: ['publisher']}], {process: withProcess}), j = ask(g);
  assert.deepEqual([j.action, j.owner, j.unavailable, j.command], ['publish', 'publisher', undefined, 'npm run gardener -- delegate-context publisher']);
  assert.doesNotMatch(JSON.stringify(j), /not installed/);
  works(g.line(j.command));
});

test('route still answers when the package with the role for outside writes is damaged: the write is not handed to it', {skip}, t => {
  const g = garden(t, [{name: '@example/scribe', roles: ['publisher']}]);
  fs.appendFileSync(path.join(g.dir('@example/scribe'), 'payload/agents/publisher/core.md'), 'One more rule.\n');
  const j = works(g.run('route', 'create an issue'));
  assert.deepEqual([j.action, j.owner, j.unavailable], ['publish', 'gardener', 'publisher']);
});

// ---- which packages count ----
// A sound neighbour stands beside each case: the program looked, and left out only this one.
const ODD = {name: '@example/odd-one', roles: ['odd-one']};
const NOT_COUNTED = [
  ['package.json does not name it', {field: null}],
  ['package.json names it only as optional', {field: 'optionalDependencies'}],
  ['it does not name Assistant Base', {needs: {}}],
  ['it names Assistant Base only for its own development', {needs: {devDependencies: {[BASE]: '*'}}}],
  ['it declares an empty list of roles', {roles: [], manifest: {roles: []}}],
  ['it declares no roles', {roles: [], manifest: {roles: undefined}}],
  ['it has no manifest', {manifest: null}],
];
function leavesOut(g) {
  const r = g.run('roles'), j = works(r);
  assert.deepEqual(shown(j), ['tester']);
  assert.ok(!j.roles.includes('odd-one'));
  assert.ok(!JSON.stringify(j).includes('odd-one'), 'it is not named: ' + short(r));
  assert.match(refused(g.run('brief', 'odd-one')).error, /^Unknown role: odd-one$/);
  refused(g.run('role', 'odd-one'));
  assert.ok(!g.loaded().includes('@example/odd-one'), 'its code did not run');
  assert.ok(g.loaded().includes('@example/tester'));
}
for (const [what, change] of NOT_COUNTED) test('a package does not count and is not loaded when ' + what, {skip}, t => leavesOut(garden(t, [{...ODD, ...change}, TESTER])));

for (const [what, link] of [['the package', '@example/odd-one'], ['the folder of its scope', '@example']]) test(`a package does not count and is not loaded when ${what} is a link out of the project`, {skip}, t => {
  const g = garden(t, [ODD, {...TESTER, name: 'tester'}]), outside = path.join(folder(t), 'elsewhere');
  fs.renameSync(g.dir(link), outside);
  fs.symlinkSync(outside, g.dir(link), 'junction');
  // Out there it finds Assistant Base, so only the link can be the reason.
  fs.mkdirSync(path.join(path.dirname(outside), 'node_modules/@cadence-garden'), {recursive: true});
  fs.symlinkSync(baseDir, path.join(path.dirname(outside), 'node_modules', BASE), 'junction');
  const j = works(g.run('roles'));
  assert.deepEqual(shown(j), ['tester']);
  assert.ok(!j.roles.includes('odd-one'));
  refused(g.run('brief', 'odd-one'));
  assert.ok(!g.loaded().includes('@example/odd-one'), 'its code did not run');
});

test('a package counts when node_modules has a link to a folder inside the project', {skip}, t => {
  const g = garden(t, [TESTER, HELPER]);
  for (const [name, at] of [['@example/tester', 'packages/tester'], ['plain-helper', 'packages/helper']]) {
    fs.mkdirSync(path.join(g.root, 'packages'), {recursive: true});
    fs.renameSync(g.dir(name), path.join(g.root, at)); fs.symlinkSync(path.join(g.root, at), g.dir(name), 'junction');
  }
  const j = works(g.run('roles'));
  assert.deepEqual(shown(j), ['plain-helper', 'tester']);
  assert.equal(j.not_used, undefined);
  holdsRole(joined(g.follow(g.run('role', 'tester'))), 'tester');
});

test('every role of the manifest counts: also one that only another may call, and one to build on', {skip}, t => {
  const g = garden(t, [{...LIMITED, roles: [...LIMITED.roles, {id: 'pot', abstract: true}]}]), j = works(g.run('roles'));
  assert.deepEqual(shown(j), ['kettle', 'pot', 'spout']);
  for (const id of shown(j)) assert.ok(j.roles.includes(id));
  assert.equal(j.not_used, undefined);
  works(g.run('role', 'pot'));
  assert.equal(refused(g.run('role', 'spout')).status, 'wrong-caller');
});

test('a role that the process package brings along from the same package is no second assistant, and nothing is said', {skip}, t => {
  const process = {...PROCESS, index: INDEX.replace(`[require('${BASE}')]`, `[require('${BASE}'), require('@example/tester')]`)};
  const named = garden(t, [TESTER], {process}), unnamed = garden(t, [{...TESTER, field: null}], {process});
  const j = works(named.run('roles'));
  assert.ok(j.roles.includes('tester'));
  assert.equal(j.installed_assistants, undefined); assert.equal(j.not_used, undefined);
  for (const args of [['roles'], ['brief', 'tester'], ['delegate-context', 'nobody']]) assert.equal(named.raw(...args).s, unnamed.raw(...args).s, args.join(' '));
  for (const command of ['role', 'delegate-context']) {
    const [a, b] = [named, unnamed].map(g => works(g.run(command, 'tester', '--full')).resources.map(x => [x.layer, x.content]));
    assert.deepEqual(a, b, command);
  }
  assert.ok(!(named.run('doctor').j.warnings ?? []).some(w => w.includes('@example/tester')));
});

test('only what is needed is loaded: one package for its role, none for the Gardener, all for roles and doctor', {skip}, t => {
  for (const withProcess of [false, true]) {
    const g = garden(t, [TESTER, HELPER, LIMITED], {process: withProcess}), all = ['@example/kettle', '@example/tester', 'plain-helper'];
    const after = (...args) => { g.forget(); g.raw(...args); return [...new Set(g.loaded())].filter(n => n && n !== PROCESS.name).sort(); };
    for (const command of ['role', 'brief', 'delegate-context', 'interface']) assert.deepEqual(after(command, 'tester'), ['@example/tester'], command);
    for (const args of [['conduct'], ['conduct', '--contexts', 'request.receive,work.start'], ['role', 'gardener'], ['role', 'interpreter'], ...(withProcess ? [['role', 'writer']] : [])]) assert.deepEqual(after(...args), [], args.join(' '));
    for (const command of ['roles', 'doctor']) assert.deepEqual(after(command), all, command);
  }
});

test('a package that is named but not installed stops nothing', {skip}, t => {
  const g = garden(t, [ODD, TESTER]);
  fs.rmSync(path.join(g.root, 'node_modules', '@example', 'odd-one'), {recursive: true});
  const j = works(g.run('roles'));
  assert.deepEqual(shown(j), ['tester']);
  assert.ok(!j.roles.includes('odd-one'));
});

// ---- when something is wrong ----
const GONE = 'part seven of the kettle is gone', UNKNOWN = 'sha256:' + '0'.repeat(64);
const BROKEN = [
  ['one of its files changed', {}, /agents\/odd-one\/core\.md/, g => fs.appendFileSync(path.join(g.dir('@example/odd-one'), 'payload/agents/odd-one/core.md'), 'One more rule.\n')],
  ['it does not load', {index: `throw Error('${GONE}');\n`}, new RegExp(GONE), () => {}],
  ['it pins a definition of the Base Assistant that is not known', {roles: [{id: 'odd-one', pin: UNKNOWN}]}, new RegExp(UNKNOWN), () => {}],
];
for (const [what, change, reason, damage] of BROKEN) for (const withProcess of [false, true]) test(`${what}: the package is named with the reason, its role is refused with it, and the others work (${withProcess ? 'with' : 'without'} a process package)`, {skip}, t => {
  const g = garden(t, [{...ODD, ...change}, TESTER], {process: withProcess}); damage(g);
  const j = works(g.run('roles'));
  assert.deepEqual(shown(j), ['tester']);
  assert.deepEqual(j.roles, ['base-assistant', 'gardener', 'interpreter', ...(withProcess ? ['stamper'] : []), 'tester', ...(withProcess ? ['writer'] : [])]);
  assert.match(reasonFor(j, '@example/odd-one'), reason);
  const no = refused(g.run('brief', 'odd-one'));
  assert.match(no.error, reason);
  assert.ok(no.error.includes('@example/odd-one'), no.error);
  for (const id of ['tester', 'interpreter', ...(withProcess ? ['writer'] : [])]) works(g.run('brief', id));
  holdsRole(joined(g.follow(g.run('role', 'tester'))), 'tester');
});

test('a changed file takes away every role of its package, also a file that the text of the role does not need', {skip}, t => {
  const g = garden(t, [{...ODD, roles: ['odd-one', 'even-one']}, TESTER]);
  fs.appendFileSync(path.join(g.dir('@example/odd-one'), 'payload/agents/odd-one/interface.md'), 'One more rule.\n');
  assert.deepEqual(shown(works(g.run('roles'))), ['tester']);
  for (const id of ['odd-one', 'even-one']) assert.match(refused(g.run('brief', id)).error, /agents\/odd-one\/interface\.md/);
});

// Named by `roles` and by `doctor` with the same fact, and nothing else stops.
function namedOnly(g, reason, others = ['tester']) {
  const j = works(g.run('roles'));
  assert.deepEqual(shown(j), others);
  assert.ok(!j.roles.includes('odd-one'));
  for (const from of [j, {not_used: g.run('doctor').j.warnings}]) assert.match(reasonFor(from, '@example/odd-one'), reason);
  refused(g.run('brief', 'odd-one'));
  for (const id of ['tester', 'interpreter']) works(g.run('brief', id));
  holdsRole(joined(g.follow(g.run('role', 'tester'))), 'tester');
  works(g.run('conduct')); works(g.run('route', 'count the teacups'));
}
for (const file of ['package.json', 'package-manifest.json']) for (const withProcess of [false, true]) test(`a named package whose ${file} is no JSON is named with that file, and everything else goes on (${withProcess ? 'with' : 'without'} a process package)`, {skip}, t => {
  const g = garden(t, [ODD, TESTER], {process: withProcess});
  fs.writeFileSync(path.join(g.dir('@example/odd-one'), file), '{"name": "@example/odd-one", ');
  namedOnly(g, file === 'package.json' ? /\bpackage\.json/ : /package-manifest\.json/);
  assert.ok(!g.loaded().includes('@example/odd-one'), 'its code did not run');
});

for (const file of ['package.json', 'package-manifest.json']) for (const withProcess of [false, true]) test(`who asks for a role that may be in a package whose ${file} cannot be read learns that, and no advice to add a process (${withProcess ? 'with' : 'without'} a process package)`, {skip}, t => {
  const g = garden(t, [ODD, TESTER], {process: withProcess});
  fs.writeFileSync(path.join(g.dir('@example/odd-one'), file), '{');
  const poor = ['role', 'brief', 'delegate-context', 'interface'].map(command => [command, refused(g.run(command, 'odd-one')).error])
    .filter(([, error]) => !['@example/odd-one', ` ${file} `].every(part => error.includes(part)) || /process Plant|Add one first|agentic-scrum/.test(error));
  assert.deepEqual(poor, []);
});

test('where every package can be read, an unknown role is refused in the words of before', {skip}, t => {
  for (const withProcess of [false, true]) for (const packages of [[], [TESTER]]) {
    const g = garden(t, packages, {process: withProcess});
    for (const command of ['role', 'brief', 'delegate-context', 'interface']) assert.deepEqual(refused(g.run(command, 'nobody')), {ok: false, error: withProcess || command === 'brief' ? 'Unknown role: nobody' : NOT_HERE('nobody')}, command);
  }
});

test('a dependency whose package.json cannot be read is one that cannot be checked, not an assistant that is not used', {skip}, t => {
  const g = garden(t, [ODD, TESTER]);
  fs.writeFileSync(path.join(g.dir('@example/odd-one'), 'package.json'), '{');
  for (const from of [works(g.run('roles')), {not_used: g.run('doctor').j.warnings}]) {
    const said = reasonFor(from, '@example/odd-one');
    assert.match(said, /cannot be checked for assistants/);
    assert.doesNotMatch(said, /(?:not |un)used/);
  }
});

test('a package that package.json does not name is not named either when its files are no JSON', {skip}, t => {
  const g = garden(t, [{...ODD, field: null}, TESTER]);
  for (const file of ['package.json', 'package-manifest.json']) fs.writeFileSync(path.join(g.dir('@example/odd-one'), file), '{');
  for (const command of ['roles', 'doctor']) assert.ok(!JSON.stringify(g.run(command).j).includes('odd-one'), command);
});

// Some editors put a byte order mark in front of a file. npm reads such a package.json.
const mark = file => fs.writeFileSync(file, '\uFEFF' + fs.readFileSync(file, 'utf8'));
test('a byte order mark: a named package that is no assistant is not named by roles or doctor', {skip}, t => {
  const g = garden(t, [{...ODD, needs: {}, roles: [], manifest: null}, TESTER]);
  mark(path.join(g.dir('@example/odd-one'), 'package.json'));
  assert.deepEqual(shown(works(g.run('roles'))), ['tester']);
  for (const command of ['roles', 'doctor']) assert.ok(!JSON.stringify(g.run(command).j).includes('odd-one'), command);
});

// Assistant Base does not read such a file, so the package cannot load.
test('a byte order mark: an installed assistant with it in its package.json is named as one that does not load, and the others work', {skip}, t => {
  const g = garden(t, [ODD, TESTER, HELPER]);
  mark(path.join(g.dir('@example/odd-one'), 'package.json'));
  namedOnly(g, /does not load/, ['plain-helper', 'tester']);
  holdsRole(joined(g.follow(g.run('role', 'plain-helper'))), 'plain-helper');
});

for (const thrown of ['null', 'undefined', "'no kettle'"]) test(`a package whose code throws ${thrown} is named, and nothing else stops`, {skip}, t => {
  namedOnly(garden(t, [{...ODD, index: `throw ${thrown};\n`}, TESTER]), new RegExp('does not load.*' + thrown.replaceAll("'", '')));
});

test('a main in a folder of the package whose name begins with two dots is inside, and the assistant works', {skip}, t => {
  const g = garden(t, [{...TESTER, meta: {main: '..entry/index.cjs', exports: undefined}}]);
  put(g.dir('@example/tester'), '..entry/index.cjs', "module.exports = require('../index.cjs');\n");
  const j = works(g.run('roles'));
  assert.equal(j.not_used, undefined, JSON.stringify(j.not_used));
  assert.deepEqual(shown(j), ['tester']);
  holdsRole(joined(g.follow(g.run('role', 'tester'))), 'tester');
});

for (const [what, main] of [['main leads', '../../../outside/index.cjs'], ['main stands in a linked folder that leads', 'code/index.cjs']]) test(`a package whose ${what} out of its folder is named, and that code does not run`, {skip}, t => {
  const g = garden(t, [{...ODD, meta: {main, exports: undefined}}, TESTER]), own = g.dir('@example/odd-one');
  // It would offer the sound package, so only its place can be the reason.
  g.put('outside/index.cjs', `if (process.env.LOADED_LOG) require('node:fs').appendFileSync(process.env.LOADED_LOG, 'outside\\n');\nmodule.exports = require('${BASE}/resources').createPackage({directory: ${JSON.stringify(own)}, dependencies: [require('${BASE}')]});\n`);
  if (main.startsWith('code')) fs.symlinkSync(path.join(g.root, 'outside'), path.join(own, 'code'), 'junction');
  namedOnly(g, /outside/);
  assert.ok(!g.loaded().includes('outside'), 'the code outside did not run');
});

test('two packages with the same role: none is used, both are named, and the others work', {skip}, t => {
  const g = garden(t, [{name: '@example/left', roles: ['twin']}, {name: 'right-one', roles: ['twin'], field: 'devDependencies'}, TESTER]), j = works(g.run('roles'));
  assert.deepEqual(shown(j), ['tester']);
  assert.ok(!j.roles.includes('twin'));
  reasonFor(j, '@example/left'); reasonFor(j, 'right-one');
  refused(g.run('brief', 'twin')); refused(g.run('role', 'twin'));
  works(g.run('brief', 'tester'));
});

test('of two packages that share one role only that role is lost', {skip}, t => {
  const g = garden(t, [{name: '@example/left', roles: ['twin', 'solo']}, {name: 'right-one', roles: ['twin']}]), j = works(g.run('roles'));
  assert.deepEqual(shown(j), ['solo']);
  assert.deepEqual(j.roles, ['base-assistant', 'gardener', 'interpreter', 'solo']);
  reasonFor(j, '@example/left', 'twin'); reasonFor(j, 'right-one', 'twin');
  assert.ok(!j.not_used.some(n => n.includes('solo')), JSON.stringify(j.not_used));
  holdsRole(joined(g.follow(g.run('role', 'solo'))), 'solo');
  refused(g.run('role', 'twin'));
});

test('doctor names each package and role that cannot be used, with the fact that roles names', {skip}, t => {
  for (const withProcess of [false, true]) {
    const broken = BROKEN.map(([, change], i) => ({...ODD, name: '@example/odd-' + i, ...change, roles: change.roles?.map(r => ({...r, id: 'odd-' + i})) ?? ['odd-' + i]}));
    const g = garden(t, [...broken, {name: '@example/left', roles: ['twin']}, {name: 'right-one', roles: ['twin']}, {name: '@example/false-gardener', roles: ['gardener']}, TESTER], {process: withProcess});
    fs.appendFileSync(path.join(g.dir('@example/odd-0'), 'payload/agents/odd-0/core.md'), 'One more rule.\n');
    const said = works(g.run('roles')), warnings = {not_used: g.run('doctor').j.warnings};
    for (const [names, fact] of [[['@example/odd-0'], /agents\/odd-0\/core\.md/], [['@example/odd-1'], BROKEN[1][2]], [['@example/odd-2'], BROKEN[2][2]], [['@example/left', 'twin'], /right-one/], [['right-one', 'twin'], /@example\/left/], [['@example/false-gardener', 'gardener'], /gardener/i]])
      for (const from of [said, warnings]) assert.match(reasonFor(from, ...names), fact);
    assert.ok(!warnings.not_used.some(w => w.includes('@example/tester')), 'a sound one is not named');
  }
});

test('a role of the Gardener, of Assistant Base or of the process package wins, and the other package is named', {skip}, t => {
  const alone = garden(t, [], {process: true}), g = garden(t, ['gardener', 'interpreter', 'base-assistant', 'writer'].map(id => ({name: '@example/a-' + id, roles: [id]})).concat(TESTER), {process: true});
  const j = works(g.run('roles'));
  assert.deepEqual(j.roles, ['base-assistant', 'gardener', 'interpreter', 'stamper', 'tester', 'writer']);
  assert.deepEqual(shown(j), ['tester']);
  for (const id of ['gardener', 'interpreter', 'base-assistant', 'writer']) {
    reasonFor(j, '@example/a-' + id);
    assert.deepEqual(g.run('brief', id), alone.run('brief', id), id);
  }
  for (const id of ['interpreter', 'writer']) {
    const text = joined(g.follow(g.run('role', id)));
    assert.equal(text, joined(alone.follow(alone.run('role', id))), id);
  }
});

test('an assistant of the project gives way to an installed one with its ID, in the words of today', {skip}, t => {
  const own = g => { g.put('.cadence/custom/agents/tester/core.md', '# Tester\n\nThe words of the project.\n'); g.put('.cadence/custom/agents/tester/context-map.json', {version: 1, core: ['agents/tester/core.md'], modules: [], authored: {extends: {id: 'base-assistant'}}}); return g; };
  const j = works(own(garden(t, [TESTER])).run('roles'));
  assert.deepEqual(shown(j), ['tester']);
  assert.deepEqual(j.project_assistants, []);
  assert.deepEqual(j.not_used, ['.cadence/custom/agents/tester is not used: tester is an installed role. Rename the folder and the IDs in it. Rules that change the installed role belong in .cadence/custom/rules/.']);
});

// ---- what must not change ----
function snapshot(root) {
  const found = {}, walk = dir => { for (const e of fs.readdirSync(dir, {withFileTypes: true})) { const at = path.join(dir, e.name), name = path.relative(root, at); if (e.isDirectory()) { found[name] = 'folder'; walk(at); } else found[name] = e.isFile() ? fs.readFileSync(at, 'utf8') : 'link'; } };
  walk(root); return found;
}
const NOT_HERE = id => `Role ${id} is not available: this garden has only the Gardener and no process Plant yet. Add one first, for example: cadence-gardener add agentic-scrum (then again with --yes after the owner agrees), then cadence-gardener bootstrap.`;
test('a project without such packages gets every answer as before, to the byte', {skip}, t => {
  const line = value => JSON.stringify(value) + '\n', g = garden(t), p = garden(t, [], {process: true});
  const answers = [
    [g, ['roles'], 0, {ok: true, roles: ['base-assistant', 'gardener', 'interpreter'], project_assistants: []}],
    [g, ['roles', '--full'], 0, {ok: true, roles: ['base-assistant', 'gardener', 'interpreter'], project_assistants: []}],
    [g, ['brief', 'nobody'], 1, {ok: false, error: 'Unknown role: nobody'}],
    [g, ['brief', 'base-assistant'], 1, {ok: false, error: 'Unknown role: base-assistant'}],
    [g, ['role', 'nobody'], 1, {ok: false, error: NOT_HERE('nobody')}],
    [g, ['delegate-context', 'nobody'], 1, {ok: false, error: NOT_HERE('nobody')}],
    [p, ['roles'], 0, {ok: true, roles: ['base-assistant', 'gardener', 'interpreter', 'stamper', 'writer'], project_assistants: []}],
    [p, ['brief', 'nobody'], 1, {ok: false, error: 'Unknown role: nobody'}],
    [p, ['role', 'nobody'], 1, {ok: false, error: 'Unknown role: nobody'}],
    [p, ['delegate-context', 'nobody'], 1, {ok: false, error: 'Unknown role: nobody'}],
  ];
  for (const [where, args, code, value] of answers) assert.deepEqual([where.raw(...args).code, where.raw(...args).s], [code, line(value)], args.join(' '));
});

test('the Gardener\'s own roles, those of the process package, route, skills and hooks answer the same beside an installed assistant', {skip}, t => {
  for (const withProcess of [false, true]) {
    const before = garden(t, [], {process: withProcess}), after = garden(t, [TESTER], {process: withProcess});
    // The sum of an answer covers the full paths in it, so it differs between two folders.
    const said = (g, args) => { const r = g.raw(...args); return [r.code, r.s.replaceAll(JSON.stringify(g.root).slice(1, -1), '<root>').replaceAll(g.root.split(path.sep).join('/'), '<root>').replace(/ --of [0-9a-f]{12}/g, ' --of <sum>')]; };
    for (const args of [['brief', 'interpreter'], ['role', 'interpreter'], ['role', 'gardener', '--full'], ['role', 'base-assistant'], ['delegate-context', 'gardener'], ['brief', 'nobody'], ['skills'], ['route', 'count the teacups'], ['hooks', 'status'], ...(withProcess ? [['role', 'writer'], ['brief', 'writer'], ['delegate-context', 'writer'], ['role', 'stamper']] : [])])
      assert.deepEqual(said(after, args), said(before, args), args.join(' '));
  }
});

test('no command changes a file of the project or of a package, sound or damaged', {skip}, t => {
  for (const withProcess of [false, true]) {
    const g = garden(t, [TESTER, LIMITED, ODD], {process: withProcess});
    fs.appendFileSync(path.join(g.dir('@example/odd-one'), 'payload/agents/odd-one/core.md'), 'One more rule.\n');
    const before = snapshot(g.root);
    assert.ok(Object.keys(before).some(f => f.endsWith(path.join('tester', 'package-manifest.json'))));
    for (const args of [['roles'], ['roles', '--full'], ...['tester', 'spout', 'odd-one'].flatMap(id => [['role', id], ['role', id, '--full'], ['brief', id], ['delegate-context', id]])]) g.raw(...args);
    assert.deepEqual(snapshot(g.root), before);
  }
});

test('a package that package.json names and that is not installed is named, if something says that it brings assistants', {skip}, t => {
  const g = garden(t, [TESTER]), at = path.join(g.root, 'package.json'), before = json(at), name = '@cadence-garden/teapot';
  const declare = dependencies => put(g.root, 'package.json', {...before, dependencies: {...before.dependencies, ...dependencies}});
  const named = j => JSON.stringify([j.refused ?? [], j.not_used ?? []]);
  declare({[name]: '1.0.0', 'left-over': '1.0.0', '@elsewhere/kettle': '1.0.0'});
  const j = works(g.run('roles'));
  assert.ok(named(j).includes(name) && /not installed/i.test(named(j)), named(j));
  for (const other of ['left-over', '@elsewhere/kettle']) assert.ok(!JSON.stringify(j).includes(other), `${other} stays silent`);
  assert.deepEqual(shown(j), ['tester'], 'the others work');
  const no = refused(g.run('role', 'teapot'));
  assert.match(no.error, /not installed/i);
  assert.ok(no.error.includes(name), no.error);
  works(g.run('role', 'tester'));
  // With nothing but silent ones missing, both answers are the ones of before.
  put(g.root, 'package.json', before);
  const plain = [g.run('roles').j, g.run('role', 'teapot').j];
  declare({'left-over': '1.0.0'});
  assert.deepEqual([g.run('roles').j, g.run('role', 'teapot').j], plain);
});
