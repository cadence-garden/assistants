'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const root = path.resolve(__dirname, '..');
const {name, files} = require('../package.json');
const pkg = require('..');
const base = path.dirname(require.resolve('@cadence-garden/assistant-base/package.json'));
const readme = fs.readFileSync(path.join(root, 'README.md'), 'utf8').replaceAll('\r\n', '\n');
const ROLES = ['instance-crud', 'publisher'];

test('the package is whole beside Assistant Base, and both roles belong to it', () => {
  assert.deepEqual(pkg.verify().problems, []);
  assert.deepEqual(pkg.roles().filter(r => r.owner === name).map(r => r.id).sort(), ROLES);
  assert.deepEqual(pkg.roles().filter(r => r.callers).map(r => [r.id, r.callers]), [['instance-crud', ['publisher']]]);
  assert.deepEqual(pkg.capabilities().filter(c => ROLES.includes(c.actor)).map(c => c.id).sort(), ['crud-comment', 'crud-instance', 'crud-item-field', 'crud-pull-request', 'document-persist', 'publication-draft', 'publication-execute', 'publisher-target-setup']);
});
test('Assistant Base has none of these roles and tasks any more, and its tool roles load beside them', () => {
  const {createPackage} = require('@cadence-garden/assistant-base/resources'), tools = require('@cadence-garden/assistant-base/toolshed');
  assert.deepEqual([tools.roles().filter(r => ROLES.includes(r.id)), tools.capabilities().filter(c => ROLES.includes(c.actor))], [[], []]);
  const ids = createPackage({directory: root, dependencies: [tools]}).roles().map(r => r.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.deepEqual(ids.filter(id => id !== 'base-assistant').sort(), ['documentation-maintainer', 'evidence-judge', ...ROLES, 'source-reader'].sort());
});
test('every file that a text names is there, in this package or in Assistant Base', () => {
  const payload = path.join(root, 'payload'), places = {'<assistant-base root>': base, '<publisher package root>': root};
  let named = 0;
  for (const file of fs.readdirSync(payload, {recursive: true}).filter(f => f.endsWith('.md'))) {
    const text = fs.readFileSync(path.join(payload, file), 'utf8');
    assert.doesNotMatch(text, /toolshed\//, file);
    for (const [, link] of text.matchAll(/\]\(([^)#:]+)(?:#[^)]*)?\)/g)) assert(fs.existsSync(path.resolve(payload, path.dirname(file), link)), `${file}: ${link}`);
    for (const [, place, rest] of text.matchAll(/(<(?:assistant-base|publisher package) root>)\/([\w./-]+)/g)) { named++; assert(fs.existsSync(path.join(places[place], rest)), `${file}: ${place}/${rest}`); }
  }
  assert(named >= 5);
});
test('the README installs this package, and its first call answers as it says', () => {
  const blocks = [...readme.matchAll(/```(\w*)\n([\s\S]*?)```/g)].map(([, kind, text]) => ({kind, text: text.trim()}));
  assert.equal(blocks[0].text, `npm install @cadence-garden/assistant-base ${name}`);
  const call = blocks.find(b => b.text.startsWith('npx cadence-assistant-base ')).text.split(' ').slice(2);
  const project = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'cadence-publisher-'));
  try {
    const own = path.join(project, 'node_modules', name);
    for (const file of [...files, 'package.json']) fs.cpSync(path.join(root, file), path.join(own, file), {recursive: true});
    fs.writeFileSync(path.join(project, 'card.json'), blocks.find(b => b.kind === 'json').text);
    const run = () => { const {status, stdout, stderr} = spawnSync(process.execPath, [path.join(base, 'bin/cadence-assistant-base.cjs'), ...call], {cwd: project, encoding: 'utf8'}); return {status, stderr, answer: JSON.parse(stdout)}; };
    const {status, stderr, answer} = run();
    assert.deepEqual([status, answer.status, answer.terms_list], [0, 'clear', 'absent'], stderr);
    // The example of a private list has the right form; a word in it stops the text and is not repeated.
    const example = fs.readFileSync(path.join(own, /\(([^)]+private-terms\.example\.yaml)\)/.exec(readme)[1]), 'utf8'), list = path.join(project, '.cadence/publisher/private-terms.yaml'), terms = text => fs.writeFileSync(list, text);
    // The list lies where the README says and where the Publisher itself looks for it.
    assert(call.includes('.cadence/publisher/private-terms.yaml') && readme.includes('to\n`.cadence/publisher/private-terms.yaml`'));
    assert.match(fs.readFileSync(path.join(own, 'payload/skills/publisher/publication-execute/SKILL.md'), 'utf8'), /\.cadence\/publisher\/private-terms\.yaml/);
    fs.mkdirSync(path.dirname(list), {recursive: true});
    terms(example);
    assert.deepEqual([run().status, run().answer.terms_list === 'absent'], [0, false]);
    terms(example.replace('terms: []', 'terms:\n  - id: one\n    term: "first release"'));
    const stopped = run();
    assert.deepEqual([stopped.status, stopped.answer.status, stopped.answer.term_ids], [3, 'private_term_blocked', ['one']]);
    assert.doesNotMatch(JSON.stringify(stopped), /first release/);
  } finally { fs.rmSync(project, {recursive: true, force: true}); }
});
test('a process made word by word as the README says loads both roles', () => {
  const [, manifest] = /write `([^`]+)` into the manifest/.exec(readme), [, code] = /```js\n([\s\S]*?)```/.exec(readme);
  const own = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'cadence-process-'));
  try {
    fs.mkdirSync(path.join(own, 'payload'));
    fs.writeFileSync(path.join(own, 'package-manifest.json'), manifest);
    fs.writeFileSync(path.join(own, 'package.json'), JSON.stringify({name: 'my-process', version: '1.0.0'}));
    fs.writeFileSync(path.join(own, 'index.cjs'), code);
    const packages = {'@cadence-garden/assistant-base/resources': require('@cadence-garden/assistant-base/resources'), '@cadence-garden/assistant-base': require('@cadence-garden/assistant-base'), [name]: pkg};
    const loaded = {exports: {}};
    new Function('require', 'module', '__dirname', fs.readFileSync(path.join(own, 'index.cjs'), 'utf8'))(id => packages[id], loaded, own);
    assert.deepEqual(loaded.exports.roles().filter(r => ROLES.includes(r.id)).map(r => [r.id, r.owner]).sort(), ROLES.map(id => [id, name]));
  } finally { fs.rmSync(own, {recursive: true, force: true}); }
});
test('the name is the same wherever it stands', () => {
  const {repository} = require('../package.json');
  assert.equal(repository.directory, 'packages/' + path.basename(root));
  assert.equal(name, '@cadence-garden/' + path.basename(root));
  assert.deepEqual([...new Set([...readme.matchAll(/@cadence-garden\/([a-z-]+)/g)].map(m => m[1]))].sort(), ['assistant-base', path.basename(root)].sort());
});
