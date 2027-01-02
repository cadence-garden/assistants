'use strict';
// What leaves the project: a warning when nobody may write outside or an entry names a file that is not there,
// and the Gardener's page for a request that waits. Written from the contract, not from the code.
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const repo = path.resolve(__dirname, '..');
const BASE = '@cadence-garden/assistant-base';
let baseDir = null; try { baseDir = path.dirname(require.resolve(BASE + '/package.json')); } catch {}
const needBase = {skip: !baseDir && process.env.CADENCE_REQUIRE_BASE !== '1' && 'Assistant Base not installed'};
const NOW = new Date('2027-01-02T12:00:00Z');
const CONFIG = '.cadence/hooks/config.json', WAIVER = {expires: '2027-01-20', reason: 'moving house'};

const put = (root, file, text) => { const at = path.join(root, file); fs.mkdirSync(path.dirname(at), {recursive: true}); fs.writeFileSync(at, typeof text === 'string' ? text : JSON.stringify(text)); };
function folder(t, files = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'outside-')));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  for (const [file, text] of Object.entries(files)) put(root, file, text);
  return root;
}
// The warnings about the writer under these settings; undefined: there is no file.
async function outside(t, config) {
  const {outsideWarnings} = await import('../lib/outside-check.mjs');
  const root = folder(t, config === undefined ? {} : {[CONFIG]: config}), before = fs.readdirSync(root, {recursive: true});
  const found = outsideWarnings(root, () => baseDir, NOW);
  assert.ok(Array.isArray(found) && found.every(one => typeof one === 'string'), JSON.stringify(found));
  assert.deepStrictEqual(fs.readdirSync(root, {recursive: true}), before, 'it only reads');
  return found;
}
async function entries(t, files) {
  const {entryWarnings} = await import('../lib/outside-check.mjs');
  return entryWarnings(folder(t, files));
}

// ---------------------------------------------------------------- the writer

test('without a writer one warning says what that means and whom to ask', async t => {
  for (const config of [undefined, {}, {soleWriter: {}}, {soleWriter: {writerSessions: [], writerDirs: []}}]) {
    const found = await outside(t, config), why = JSON.stringify([config, found]);
    assert.strictEqual(found.length, 1, why);
    assert.match(found[0], /no writer/i, why);
    assert.match(found[0], /held/i);
    assert.match(found[0], /guard/i);
    assert.match(found[0], /ask the Gardener/i);
    assert.ok(found[0].includes('hooks config propose writer --dir workspaces/publisher'), why);
    assert.match(found[0], /\byes\b/i);
    assert.doesNotMatch(found[0], /npx|terminal/i, 'the person types nothing');
  }
});

test('a writer named by session or by folder gives no warning', async t => {
  for (const soleWriter of [{writerSessions: ['example-session']}, {writerDirs: ['workspaces/publisher']}]) assert.deepStrictEqual(await outside(t, {soleWriter}), []);
});

test('settings that are no JSON object give one warning that they cannot be read', async t => {
  for (const config of ['{ broken', '', '[]', 'null', '"text"']) {
    const found = await outside(t, config);
    assert.strictEqual(found.length, 1, JSON.stringify([config, found]));
    assert.match(found[0], /(cannot|can not|could not) be read|unreadable/i);
    assert.match(found[0], /held/i);
  }
});

test('a byte order mark at the beginning changes nothing', async t => {
  assert.deepStrictEqual(await outside(t, '\uFEFF' + JSON.stringify({soleWriter: {writerDirs: ['desk']}})), []);
});

test('a guard that is switched off is named until the day it expires', needBase, async t => {
  const off = waiver => outside(t, {soleWriter: {writerDirs: ['desk'], off: waiver}});
  const found = await off(WAIVER);
  assert.strictEqual(found.length, 1, JSON.stringify(found));
  assert.ok(found[0].includes(WAIVER.expires) && found[0].includes(WAIVER.reason), found[0]);
  assert.deepStrictEqual(await off({...WAIVER, expires: '2026-12-20'}), []);
});

// ---------------------------------------------------------------- the entries

test('an entry that names a missing file gives one warning with the entry and the path', async t => {
  for (const entry of ['AGENTS.md', 'CLAUDE.md', 'GEMINI.md']) for (const [line, file] of [['Read [the rules](docs/gone.md) first.', 'docs/gone.md'], ['@rules/lost.md', 'rules/lost.md']]) {
    const found = await entries(t, {[entry]: `# Entry\n\n${line}\n`});
    assert.strictEqual(found.length, 1, JSON.stringify([entry, line, found]));
    assert.ok(found[0].includes(entry) && found[0].includes(file), found[0]);
  }
});

test('the same path twice in one entry is one warning; two paths are two', async t => {
  assert.strictEqual((await entries(t, {'AGENTS.md': '[a](gone.md) and [b](gone.md)\n\n[c](gone.md)\n'})).length, 1);
  assert.strictEqual((await entries(t, {'AGENTS.md': '[a](gone.md) and [b](lost.md)\n'})).length, 2);
});

test('what is there, what lies elsewhere and what is only quoted gives no warning', async t => {
  const fence = '```', files = {'docs/a.md': 'a', 'docs/two words.md': 'b'};
  for (const text of [
    '[a](docs/a.md)', '@docs/a.md', '[b](docs/two%20words.md)', '[a](docs/a.md#part)', '[here](#part)',
    '[web](https://example.com/gone.md) [plain](http://example.com/gone.md)', '[mail](mailto:someone@example.com)', 'Write to someone@example.com.',
    '[home](~/gone.md)', '@~/gone.md', '[top](/gone.md)', '@/gone.md',
    'Write `[a](gone.md)` or `@gone.md`.', `${fence}\n[a](gone.md)\n@gone.md\n${fence}`, `${fence}md\n@gone.md\n${fence}\n\n[a](docs/a.md)`,
  ]) assert.deepStrictEqual(await entries(t, {...files, 'AGENTS.md': `# Entry\n\n${text}\n`}), [], text);
  assert.deepStrictEqual(await entries(t, {}), [], 'no entry at all');
});

test('a code block hides nothing that comes after it', async t => {
  const found = await entries(t, {'AGENTS.md': '```\n[a](quoted.md)\n```\n\n[b](gone.md)\n'});
  assert.ok(found.length === 1 && found[0].includes('gone.md'), JSON.stringify(found));
});

// ---------------------------------------------------------------- the program

const GARDENER_PAGE = 'agents/gardener/modules/no-publisher.md', BASE_PAGE = 'modules/publication-request.md';
// A project with this Gardener and the installed Assistant Base; `publisher`: also a made-up package with that role.
function garden(t, files = {}, {publisher = false} = {}) {
  const root = folder(t, {'AGENTS.md': '# Garden\n', ...files}), modules = path.join(root, 'node_modules');
  const dependencies = {'@cadence-garden/gardener': JSON.parse(fs.readFileSync(path.join(repo, 'package.json'), 'utf8')).version};
  fs.mkdirSync(path.join(modules, '@cadence-garden'), {recursive: true});
  fs.symlinkSync(repo, path.join(modules, '@cadence-garden/gardener'), 'junction');
  fs.symlinkSync(baseDir, path.join(modules, BASE), 'junction');
  if (publisher) {
    const name = '@example/outside', version = '1.0.0', dir = path.join(modules, name), entry = 'agents/publisher/core.md', text = '# publisher\n';
    const {revision} = JSON.parse(fs.readFileSync(path.join(baseDir, 'payload/agents/base-assistant/context-map.json'), 'utf8')).layer.definition;
    dependencies[name] = version;
    put(dir, 'payload/' + entry, text);
    put(dir, 'package.json', {name, version, main: 'index.cjs', exports: {'.': './index.cjs'}, peerDependencies: {[BASE]: '*'}});
    put(dir, 'index.cjs', `module.exports = require('${BASE}/resources').createPackage({directory: __dirname, dependencies: [require('${BASE}')]});\n`);
    put(dir, 'package-manifest.json', {
      schemaVersion: 2, name, version, entrypoints: {}, contextualConduct: {version: 1, core: [], modules: []},
      baseline: [], ordinaryContext: [], roleExtensions: [], capabilities: [], capabilityExtensions: [], discoveryLinks: [],
      roles: [{id: 'publisher', entry, domain: 'operations', context: [], delegation: [], extends: {id: 'base-assistant', revision, patterns: 'installed'}}],
      files: [{path: entry, owner: name, sha256: crypto.createHash('sha256').update(text).digest('hex')}],
    });
  }
  put(root, 'package.json', {name: 'garden', private: true, scripts: {gardener: 'cadence-gardener'}, dependencies});
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CADENCE_|CLAUDE)/.test(k)));
  return (...args) => {
    const r = spawnSync(process.execPath, [path.join(repo, 'bin', 'cadence-gardener.mjs'), ...args], {cwd: root, env, encoding: 'utf8', maxBuffer: 1e8});
    try { return JSON.parse(r.stdout); } catch { throw Error(`no JSON from ${args.join(' ')}: ${r.stdout}${r.stderr}`); }
  };
}
const loads = (answer, page) => { assert.ok(Array.isArray(answer.resources), JSON.stringify(answer).slice(0, 400)); return answer.resources.some(r => r.path.replaceAll('\\', '/').endsWith(page)); };

test('doctor shows both kinds of warning, and neither when all is well', needBase, t => {
  const about = files => {
    const found = garden(t, files)('doctor', '--project', '.').warnings.map(one => (typeof one === 'string' ? one : JSON.stringify(one)));
    return [found.some(one => one.includes('propose writer --dir workspaces/publisher')), found.some(one => one.includes('AGENTS.md') && one.includes('docs/gone.md'))];
  };
  assert.deepStrictEqual(about({'AGENTS.md': '[rules](docs/gone.md)\n'}), [true, true]);
  assert.deepStrictEqual(about({'AGENTS.md': '[rules](docs/gone.md)\n', 'docs/gone.md': 'here', [CONFIG]: {soleWriter: {writerDirs: ['desk']}}}), [false, false]);
});

test('conduct gives the page of the Gardener and the command that loads the page of the base', needBase, t => {
  const run = garden(t), answer = run('conduct', '--contexts', 'publication.request', '--full');
  assert.ok(loads(answer, GARDENER_PAGE));
  const one = (answer.not_loaded || []).find(n => JSON.stringify(n).includes('base-assistant.publication'));
  assert.ok(one, JSON.stringify(answer.not_loaded));
  const command = /role gardener --contexts publication\.request/.exec(JSON.stringify(one));
  assert.ok(command, JSON.stringify(one));
  const role = run(...command[0].split(' '), '--full');
  assert.deepStrictEqual([loads(role, GARDENER_PAGE), loads(role, BASE_PAGE)], [true, true]);
});

test('without that context neither page is loaded', needBase, t => {
  const answer = garden(t)('role', 'gardener', '--full');
  assert.deepStrictEqual([loads(answer, GARDENER_PAGE), loads(answer, BASE_PAGE)], [false, false]);
});

test('the Publisher gets the page of the base and not that of the Gardener', needBase, t => {
  const answer = garden(t, {}, {publisher: true})('role', 'publisher', '--contexts', 'publication.request', '--full');
  assert.deepStrictEqual([loads(answer, GARDENER_PAGE), loads(answer, BASE_PAGE)], [false, true]);
});

test('the page leaves the work with the Gardener and the yes with the person', () => {
  const text = fs.readFileSync(path.join(repo, GARDENER_PAGE), 'utf8').replace(/[*>\s]+/g, ' ');
  for (const words of [/the person types no command/i, /at most two questions/i, /registered only in this chat/i, /open a new chat/i, /no assistant writes th(e|is) setting/i]) assert.match(text, words);
});
