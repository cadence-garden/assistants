'use strict';
// One contract for every block: the handler for Node.js, the one for Python and the command for a shell give the
// exact answers of block-cases.json.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const {describe} = require('../lib/block/block.cjs');
const {candidates} = require('../lib/python-runtime.cjs');
// Invented values in the form of a key, put together only here: no file of the repository may hold such a form.
const KEYS = {'{bearer}': 'Bear' + 'er abcdefgh1', '{key head}': '-----BEGIN ' + 'PRIVATE KEY-----'};
const CASES = JSON.parse(Object.entries(KEYS).reduce((text, [name, value]) => text.replaceAll(name, value), fs.readFileSync(path.join(__dirname, 'block-cases.json'), 'utf8')));
const LIB = path.join(__dirname, '..', 'lib', 'block'), BIN = path.join(__dirname, '..', 'bin', 'cadence-assistant-base.cjs');
const {description, cases, refusal, state, template, files, brokenDescriptions} = CASES, OP = 'order', copy = v => JSON.parse(JSON.stringify(v));
const broken = change => { const d = copy(description); Object.assign(d.operations[OP], change); return d; };

function folder(t) { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'block-')); t.after(() => fs.rmSync(dir, {recursive: true, force: true})); return dir; }

test('Node.js: every case, to the letter', () => {
  const block = describe(description);
  for (const {name, input, faults} of cases) assert.deepEqual(block.check(OP, input), faults, name);
  assert.deepEqual(block.refusal(OP, block.check(OP, refusal.input)), refusal.answer);
  assert.deepEqual(block.state(OP, state.words, {field: state.field, input: block.example(OP)}), state.answer);
  for (const {words, error} of CASES.wordsWithKeys) assert.equal(block.state(OP, words).error, error);
  for (const start of ['gh' + 'p_', 'npm' + '_', 'sk' + '-', 'Bear' + 'er ']) assert.match(block.check(OP, {...block.example(OP), kind: start + 'abcdefgh'})[0].found, /^a text of \d+ signs, not shown/, start);
  assert.deepEqual(block.template(OP), template);
  for (const {name, change, error} of brokenDescriptions) assert.throws(() => describe(broken(change)), {message: error}, name);
});

test('Node.js: files, a known value in the empty form, and a refusal that names no field', t => {
  const block = describe(description), before = process.cwd();
  process.chdir(folder(t));
  try {
    for (const {name, text, faults} of files) {
      fs.rmSync('input.json', {force: true}); if (text !== null) fs.writeFileSync('input.json', text);
      assert.deepEqual(block.read('input.json').faults, faults, name);
    }
  } finally { process.chdir(before); }
  assert.equal(block.template(OP, {id: 'o-7'}).id, 'o-7');
  assert.notDeepEqual(block.check(OP, block.template(OP)), []);
  assert.deepEqual(block.state(null, 'nobody is there').faults, [{field: null, kind: 'state', found: null, expected: 'nobody is there'}]);
});

test('Python: every case, to the letter', t => {
  const command = candidates(process.platform, process.env).find(([cmd, ...args]) => spawnSync(cmd, [...args, '-c', 'import sys; sys.exit(sys.version_info < (3, 11))'], {windowsHide: true}).status === 0);
  if (!command) { assert(!process.env.CI, 'on CI Python has to be there'); t.skip('no Python 3.11 here'); return; }
  const dir = folder(t), script = path.join(dir, 'run.py');
  fs.writeFileSync(script, `import json, os, sys
from datetime import date
from pathlib import Path
from cadence_block import describe
all_cases = json.loads(Path(sys.argv[1]).read_text('utf-8'))
block, op = describe(all_cases['description']), 'order'
def files():
    for one in all_cases['files']:
        Path('input.json').unlink(missing_ok=True)
        if one['text'] is not None:
            Path('input.json').write_text(one['text'], 'utf-8')
        yield block.read('input.json').get('faults')
def broken():
    for one in all_cases['brokenDescriptions']:
        d = json.loads(json.dumps(all_cases['description']))
        d['operations'][op].update(one['change'])
        try:
            describe(d)
            yield 'taken'
        except ValueError as error:
            yield str(error)
print(json.dumps({
    'cases': [block.check(op, one['input']) for one in all_cases['cases']],
    'refusal': block.refusal(op, block.check(op, all_cases['refusal']['input'])),
    'state': block.state(op, all_cases['state']['words'], all_cases['state']['field'], block.example(op)),
    'withKeys': [block.state(op, one['words'])['error'] for one in all_cases['wordsWithKeys']],
    'day': block.check(op, date(2026, 12, 30)),
    'template': block.template(op), 'files': list(files()), 'broken': list(broken())}))
`);
  const filled = path.join(dir, 'cases.json');
  fs.writeFileSync(filled, JSON.stringify(CASES));
  const {status, stdout, stderr} = spawnSync(command[0], [...command.slice(1), script, filled], {cwd: dir, encoding: 'utf8', windowsHide: true, env: {...process.env, PYTHONPATH: LIB, PYTHONDONTWRITEBYTECODE: '1'}});
  assert.equal(status, 0, stderr);
  const out = JSON.parse(stdout);
  cases.forEach(({name, faults}, i) => assert.deepEqual(out.cases[i], faults, name));
  assert.deepEqual([out.refusal, out.state, out.template], [refusal.answer, state.answer, template]);
  assert.deepEqual(out.withKeys, CASES.wordsWithKeys.map(one => one.error));
  assert.deepEqual(out.day.map(({field, kind, found}) => [field, kind, found]), [['(input)', 'type', '"2026-12-30"']], 'a day in YAML');
  assert.deepEqual(out.files, files.map(one => one.faults));
  assert.deepEqual(out.broken, brokenDescriptions.map(one => one.error));
});

test('a shell: every case through the command, with its exit code', t => {
  const dir = folder(t), words = v => `"${v}"`;
  const run = (...args) => { const {status, stdout, stderr} = spawnSync([words(process.execPath), words(BIN), 'block', ...args].join(' '), {cwd: dir, shell: true, encoding: 'utf8', windowsHide: true}); try { return {status, answer: JSON.parse(stdout)}; } catch { assert.fail(`no JSON: ${stdout}${stderr}`); } };
  const write = (name, value) => fs.writeFileSync(path.join(dir, name), typeof value === 'string' ? value : JSON.stringify(value));
  write('sample.block.json', description);
  for (const {name, input, faults} of cases) {
    write('input.json', input);
    const {status, answer} = run('check', 'sample.block.json', OP, 'input.json');
    assert.deepEqual([status, answer.ok, answer.faults ?? []], faults.length ? [1, false, faults] : [0, true, []], name);
  }
  write('input.json', refusal.input);
  assert.deepEqual(run('check', 'sample.block.json', OP, 'input.json').answer, refusal.answer);
  for (const {name, text, faults} of files) { fs.rmSync(path.join(dir, 'input.json'), {force: true}); if (text !== null) write('input.json', text); assert.deepEqual(run('check', 'sample.block.json', OP, 'input.json').answer.faults, faults, name); }
  assert.deepEqual(run('template', 'sample.block.json', OP), {status: 0, answer: template});
  assert.deepEqual(run('example', 'sample.block.json', OP), {status: 0, answer: description.operations[OP].example});
  // A wrong call shows the right one.
  for (const wrong of [['check', 'sample.block.json', OP], ['look', 'sample.block.json', OP], ['template', 'sample.block.json', 'orders']]) {
    const {status, answer} = run(...wrong);
    assert.deepEqual([status, Object.keys(answer).sort()], [1, ['error', 'example', 'faults', 'ok']]);
    assert.match(answer.error, /block check <description\.json> <operation> <file\.json>|there are order, list/);
  }
});

// ---- the blocks of this package ----

const ROOT = path.join(__dirname, '..');
const BLOCKS = [...['question', 'inbox', 'helper', 'effect', 'release'].map(name => `units/command/blocks/${name}.block.json`), 'payload/scripts/project-context.block.json'];
test('every block: its right example passes, and its empty form does not', () => {
  for (const file of BLOCKS) {
    const block = describe(path.join(ROOT, file)), {operations} = JSON.parse(fs.readFileSync(path.join(ROOT, file), 'utf8'));
    for (const [op, {input}] of Object.entries(operations)) {
      if (input === null) continue;
      assert.deepEqual(block.check(op, block.example(op)), [], `${file} ${op}`);
      if (Object.keys(input.properties ?? {}).length || input.$ref) assert.notDeepEqual(block.check(op, block.template(op)), [], `${file} ${op}: an empty form that passes`);
    }
  }
});

function project(t) {
  const dir = folder(t);
  return (...args) => {
    const words = args.map(one => { if (typeof one === 'string') return one; fs.writeFileSync(path.join(dir, 'input.json'), JSON.stringify(one)); return 'input.json'; });
    const {status, stdout, stderr} = spawnSync(process.execPath, [BIN, ...words], {cwd: dir, encoding: 'utf8', windowsHide: true});
    try { return {status, answer: JSON.parse(stdout), dir}; } catch { assert.fail(`no JSON: ${stdout}${stderr}`); }
  };
}
const ME = ['--station', 'example/writer'], STATION = {owner: 'Writer', address: 'example/writer', up: 'example/lead', down: []};
const placesOf = ({answer}) => answer.faults.map(({field, kind}) => `${field} ${kind}`);

test('a command says every fault of its input at once, and the example in the answer works', t => {
  const call = project(t);
  assert.equal(call('question', 'station', STATION).status, 0);
  const wrong = call('question', 'ask', {requestID: 'price-date', correlationId: 'order-7', upstreamRequestId: null, question: ' ', kind: 'decision', item: 'price-list', area: 'sales', options: [], recommendation: null, holding: {blockedStep: 'write'}, sourcesChecked: [], redReason: null}, ...ME);
  assert.equal(wrong.status, 1);
  assert.deepEqual(placesOf(wrong), ['requestId missing', 'question value', 'holding.checkpointRef missing', 'sourcesChecked value', 'requestID unknown', 'options conflict', 'recommendation conflict']);
  assert.match(wrong.answer.error, /^question ask: 7 faults\. .*did you mean requestId\?/);
  assert.equal(call('question', 'status', ...ME).answer.length, 0, 'a refused question was saved');
  assert.equal(call('question', 'ask', wrong.answer.example, ...ME).answer.state, 'asked');
  // What only the unit can know comes in the same form.
  const again = call('question', 'ask', {...wrong.answer.example, question: 'Another one?'}, ...ME);
  assert.deepEqual([again.status, placesOf(again), again.answer.error], [1, ['null state'], again.answer.faults[0].expected]);
});

test('a form that is tried first: the answer shows the right call, and takes nothing over', t => {
  const call = project(t);
  call('question', 'station', STATION);
  for (const words of [['question', 'person', 'yes'], ['question', 'person', 'price-date', 'yes'], ['question', 'person']]) {
    const guess = call(...words, ...ME);
    assert.deepEqual([guess.status, guess.answer.faults.length, guess.answer.faults[0].field], [1, 1, '(file)'], words.join(' '));
    assert(guess.answer.error.includes('cadence-assistant-base question person <file.json> --station <your address>'), guess.answer.error);
    assert.deepEqual(Object.keys(guess.answer.example), ['requestId', 'words']);
  }
  const order = call('question', 'ask', 'person', 'yes', ...ME);
  assert.deepEqual([order.status, placesOf(order)], [1, ['(file) value']]);
  assert.deepEqual(placesOf(call('question', 'say', ...ME)), ['(operation) value']);
  assert.deepEqual(placesOf(call('inbox', 'arrive', {packet: 1}, '--force', ...ME)), ['--force unknown', '--sender missing', 'packet type', 'skill missing', 'required missing']);
  const form = call('question', 'person', '--template');
  assert.deepEqual(form, {status: 0, dir: form.dir, answer: {requestId: '<an ID: small letters, digits and hyphens, at most 80 signs>', words: "<the person's own words, whole and unchanged>"}});
});

test('a key in the words of a call never comes back, wherever it stands', t => {
  const call = project(t), key = 'gh' + 'p_' + 'a1B2'.repeat(9);
  call('question', 'station', STATION);
  const calls = [['question', key], ['question', 'person', key], ['question', 'person', 'a.json', key], ['question', 'person', `--${key}`], ['question', 'person', `--token=${key}`], ['question', 'person', '--api-key', key], ['question', 'person', `--${key}=1`],
    ['question', 'person', '--station', key], ['question', 'person', '--order', key], ['question', 'person', {requestId: key, words: 'yes'}], ['question', 'person', {[key]: key}], ['inbox', 'arrive', {}, '--sender', key]];
  for (const words of calls) {
    const {status, answer} = call(...words);
    assert.equal(status, 1);
    assert(!JSON.stringify(answer).includes(key), JSON.stringify(words).replaceAll(key, '<key>'));
  }
  const short = call('question', 'person', '--token=abc');
  assert.deepEqual(short.answer.faults[0], {field: '--token', kind: 'unknown', found: '--token', expected: 'one of --station, --sender, --order, with its value as the next word'});
});

test('inbox judge takes null beside "missing", as the unit does', () => {
  const block = describe(path.join(ROOT, 'units/command/blocks/inbox.block.json')), input = {...block.example('judge'), fields: [{name: 'scope', answer: 'missing', source: null, quote: null}]};
  assert.deepEqual(block.check('judge', input), []);
  assert.equal(block.check('judge', {...input, fields: [{...input.fields[0], answer: 'value', value: 'a'}]}).length, 2);
});

test('project-context: a wrong registry gets all its faults, and what only the script knows comes in the same form', t => {
  const {findPython} = require('../lib/python-runtime.cjs');
  if (!findPython().ok) { assert(!process.env.CI, 'on CI Python with PyYAML has to be there'); t.skip('no Python with PyYAML here'); return; }
  const call = project(t), run = value => call('python', path.join(ROOT, 'payload/scripts/project-context.py'), value);
  const wrong = run({schema_version: 2, default_project: 7});
  assert.deepEqual([wrong.status, placesOf(wrong)], [1, ['schema_version value', 'projects missing', 'default_project type']]);
  assert.equal(run(wrong.answer.example).status, 0);
  const unknown = run({...wrong.answer.example, default_project: 'garden'});
  assert.deepEqual([unknown.status, placesOf(unknown), unknown.answer.error], [1, ['null state'], 'unknown default project']);
});
