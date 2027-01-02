'use strict';
// The programs of the base that answer through the handler: they accept and refuse what they did before, in the
// same words, and now also in the one form of every block. Their examples pass, and the core says the rule.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const {describe} = require('../lib/block/block.cjs');
const {findPython} = require('../lib/python-runtime.cjs');
const {ticketCheck, cardRefusal} = require('../lib/ticket-check.cjs');

const ROOT = path.join(__dirname, '..'), at = (...parts) => path.join(ROOT, ...parts), BIN = at('bin', 'cadence-assistant-base.cjs');
const json = file => JSON.parse(fs.readFileSync(at(file), 'utf8'));
const DESCRIPTIONS = {
  contract: 'payload/scripts/validate-publication-contract.block.json',
  package: 'payload/scripts/validate-publication-package.block.json',
  ticket: 'lib/ticket-check.block.json',
  investigation: 'payload/scripts/lib/spike-investigation-contract.block.json',
  promotion: 'payload/scripts/lib/spike-promotion-contract.block.json',
};
const example = (name, op = 'check') => json(DESCRIPTIONS[name]).operations[op].example;
const sha = text => crypto.createHash('sha256').update(text).digest('hex');

function folder(t) { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'programs-')); t.after(() => fs.rmSync(dir, {recursive: true, force: true})); return dir; }
const node = (args, options) => spawnSync(process.execPath, args, {encoding: 'utf8', windowsHide: true, ...options});
const places = answer => answer.faults.map(one => one.field);
// The new form beside the older fields.
function formed(answer, name) {
  assert.equal(answer.ok, false, name);
  assert(typeof answer.error === 'string' && answer.error && answer.faults.length && 'example' in answer, name);
  assert(['input', 'unknown', 'failed', 'protection'].includes(answer.case) && typeof answer.next === 'string' && answer.next, `${name}: case and next`);
  for (const fault of answer.faults) assert(['field', 'kind', 'found', 'expected'].every(key => key in fault), `${name}: ${JSON.stringify(fault)}`);
}

// Both Python validators, all runs in one process. A run is [script, words]; the answer is [exit code, stdout, stderr].
const DRIVER = `import contextlib, importlib.util, io, json, sys, traceback
def load(file):
    spec = importlib.util.spec_from_file_location(file.stem.replace('-', '_'), file)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module
from pathlib import Path
scripts = Path(sys.argv[1])
modules = {one: load(scripts / f'validate-publication-{one}.py') for one in ('contract', 'package')}
answers = []
for script, words in json.loads(Path('runs.json').read_text('utf-8')):
    out, err = io.StringIO(), io.StringIO()
    sys.argv = [f'validate-publication-{script}.py', *words]
    with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
        try:
            code = modules[script].main(sys.argv) if script == 'contract' else modules[script].main()
        except SystemExit as stop:
            code = stop.code
        except Exception:
            traceback.print_exc()
            code = 'crashed'
    answers.append([code, out.getvalue(), err.getvalue()])
print(json.dumps(answers))
`;

function python(t, dir, runs) {
  const py = findPython();
  if (!py.ok) { assert(!process.env.CI, 'on CI Python with PyYAML has to be there'); t.skip('no Python with PyYAML here'); return null; }
  fs.writeFileSync(path.join(dir, 'driver.py'), DRIVER);
  fs.writeFileSync(path.join(dir, 'runs.json'), JSON.stringify(runs));
  const [cmd, ...args] = py.argv;
  const {status, stdout, stderr} = spawnSync(cmd, [...args, '-B', 'driver.py', at('payload', 'scripts')], {cwd: dir, encoding: 'utf8', windowsHide: true});
  assert.equal(status, 0, stderr);
  return JSON.parse(stdout);
}

const malformed = (...details) => details.map(detail => ({code: 'malformed', detail}));
const ACTIONS = ['create', 'update', 'comment', 'send', 'draft', 'upload', 'remove', 'status', 'link', 'push', 'review', 'merge', 'release'];
const without = (record, ...names) => Object.fromEntries(Object.entries(record).filter(([name]) => !names.includes(name)));

test('validate-publication-contract: the same decisions and errors, now with faults', t => {
  const dir = folder(t), text = 'A text.\n';
  const request = {...example('contract', 'request'), content: {path: 'text.md', sha256: sha(text), content_type: 'text/markdown'}};
  const binding = example('contract', 'binding');
  const yaml = record => Object.entries(record).map(([name, value]) => `${name}: ${JSON.stringify(value)}`).join('\n') + '\n';
  fs.writeFileSync(path.join(dir, 'text.md'), text);
  // [name, operation, file, content (null: no file), exit code, errors, fields of the faults (all of them at once)]
  const CASES = [
    ['a right request', 'request', 'a.json', request, 0],
    ['a right request in YAML', 'request', 'b.yaml', yaml(request), 0],
    ['the example binding', 'binding', 'c.json', binding, 0],
    ['a right binding in YAML', 'binding', 'd.yaml', yaml(binding), 0],
    ['a request without two fields', 'request', 'e.json', without(request, 'media', 'format'), 1, malformed('missing media, format'), ['media', 'format']],
    ['a request with three wrong things', 'request', 'f.json', {...request, request_id: 7, intent: {action: 'fly'}, content: {...request.content, sha256: 'a'.repeat(64)}}, 1, [
      ...malformed('schema: request.request_id must be string', `schema: request.intent.action must be one of ${ACTIONS.map(one => `"${one}"`).join(', ')}`, `intent.action must be one of ${[...ACTIONS].sort().join(', ')}`),
      {code: 'content_hash_mismatch', detail: 'content differs from its recorded SHA-256'},
    ], ['request_id', 'intent.action']],
    ['a binding in YAML without two fields', 'binding', 'g.yaml', yaml(without(binding, 'method', 'status')), 1, malformed('missing method, status'), ['method', 'status']],
    ['a binding with a wrong value and a wrong name', 'binding', 'h.json', {...binding, status: 'done', extra: 1}, 1,
      malformed('schema: binding.status must be one of "verified", "carried", "unverified"', 'schema: binding.extra is not a known field', 'status must be verified, carried or unverified'), ['status', 'extra']],
    ['a list', 'request', 'i.json', [1], 1, malformed('document must be a mapping'), ['(file)']],
    ['an empty file', 'binding', 'm.yaml', '', 1, malformed('document must be a mapping'), ['(file)']],
    ['a missing file', 'request', 'j.json', null, 1, null, ['(file)']],
    ['a broken JSON file', 'request', 'k.json', '{', 1, null, ['(file)']],
    ['a broken YAML file', 'binding', 'l.yaml', 'a: [', 1, null, ['(file)']],
  ];
  const WRONG = [[], ['look', 'a.json'], ['request', 'a.json', 'more']];
  // A value of a wrong type, which the rules cannot read: [operation, document, the field that the fault names]
  const form = more => ({...request, format: {...request.format, ...more}});
  const TYPES = [
    ['request', {...form({allowed_labels: []}), labels: 5}, 'labels'],
    ['request', {...form({required_fields: ['a']}), fields: [1]}, 'fields'],
    ['request', form({required_sections: 5}), 'format.required_sections'],
    ['binding', {...binding, status: []}, 'status'],
  ];
  TYPES.forEach(([, document], i) => fs.writeFileSync(path.join(dir, `type-${i}.json`), JSON.stringify(document)));
  for (const [, , file, content] of CASES) if (content !== null) fs.writeFileSync(path.join(dir, file), typeof content === 'string' ? content : JSON.stringify(content));
  const answers = python(t, dir, [...CASES.map(([, op, file]) => ['contract', [op, file]]), ...WRONG.map(words => ['contract', words]),
    ...TYPES.map(([op], i) => ['contract', [op, `type-${i}.json`]])]);
  if (!answers) return;
  CASES.forEach(([name, op, , , code, errors, fields], i) => {
    const [exit, out, err] = answers[i];
    assert.deepEqual([exit, err], [code, ''], `${name}: ${out}${err}`);
    const answer = JSON.parse(out);
    if (!code) { assert.equal(answer.ok, true, name); assert(!('faults' in answer), name); return; }
    formed(answer, name);
    assert.deepEqual(answer.example, example('contract', op), name);
    if (errors) assert.deepEqual(answer.errors, errors, name);
    if (fields) for (const field of fields) assert(places(answer).includes(field), `${name}: ${field} is not among ${places(answer)}`);
    if (fields?.[0] === '(file)') assert.deepEqual(places(answer), fields, name);
    if (errors && fields?.[0] === '(file)') assert.match(answer.faults[0].found, /holds no record$/, name);
  });
  WRONG.forEach((words, i) => {
    const [exit, out, err] = answers[CASES.length + i];
    assert.equal(exit, 2, words.join(' '));
    assert(err.includes('validate-publication-contract.py request <request.yaml|json>'), err);
    formed(JSON.parse(out), words.join(' '));
  });
  TYPES.forEach(([op, , field], i) => {
    const [exit, out, err] = answers[CASES.length + WRONG.length + i], name = `a wrong type of ${field}`;
    assert.deepEqual([exit, err], [1, ''], `${name}: ${out}${err}`);
    const answer = JSON.parse(out);
    formed(answer, name);
    assert.deepEqual(answer.example, example('contract', op), name);
    assert(places(answer).includes(field), `${name}: ${field} is not among ${places(answer)}`);
  });
});

// A right draft package: the only kind that needs no provider. `git` only says that the folder is ignored.
function draftPackage(dir) {
  const art = path.join(dir, 'art');
  fs.mkdirSync(art);
  assert.equal(spawnSync('git', ['init', '-q'], {cwd: dir, windowsHide: true}).status, 0);
  fs.writeFileSync(path.join(dir, '.gitignore'), 'art/\n');
  const file = (name, text) => { fs.writeFileSync(path.join(art, name), text); return {path: path.join(art, name), sha256: sha(text)}; };
  const deployment = file('deployment.yaml', JSON.stringify({tracker: {provider: 'p', account: 'a', organization: 'o', repository: 'r'}, provider_actions: {}}));
  const payload = name => ({...file(name, 'text\n'), content_type: 'text/markdown', slots: {}});
  return {...example('package'), package_id: 'draft-1', mode: 'draft', profile: 'publisher-drafting',
    caller: {role: 'r', run_id: 'r', assignment_id: 'a', authorization_ref: 'a', readiness_ref: 'a', permitted_actions: []},
    bindings: {deployment, provider: 'p', account: 'a', tracker_repository: 'o/r', target_repository: 'o/r', target_binding: null, actions: [], attachment_hosts: []},
    artifact_root: art, payloads: {form: payload('form.md'), source: payload('source.md')},
    policy: {evidence: 'none', branch_media: 'forbid', allowed_media_paths: [], body_format_ref: 'f', acceptance_refs: ['a']},
    lease: null, outputs: {checkpoint: path.join(art, 'checkpoint.json'), result: path.join(art, 'result.json')}, limits: {max_retries: 0},
    draft: {template_payload: 'form', source_payloads: ['source'], output_path: path.join(art, 'draft.md'), acceptance_criteria: ['a']}};
}
const canonical = v => Array.isArray(v) ? v.map(canonical) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map(k => [k, canonical(v[k])])) : v;
const signed = record => ({...record, package_sha256: sha(JSON.stringify(canonical(without(record, 'package_sha256'))))});

test('validate-publication-package: the same decisions and lines on stderr, now with faults', t => {
  const dir = folder(t), right = signed(draftPackage(dir)), short = signed(without(right, 'limits', 'policy'));
  const write = (name, content) => { const file = path.join(dir, 'art', name); fs.writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content)); return file; };
  const check = (file, sum = '0'.repeat(64)) => [file, '--expected-sha256', sum];
  const gone = path.join(dir, 'art', 'gone.yaml');
  // [name, words, exit code, stderr, fields of the faults]
  const CASES = [
    ['a right draft', check(write('a.yaml', right), right.package_sha256), 0, ''],
    ['another sum', check(write('b.yaml', right)), 1, 'Invalid publication package: immutable package digest mismatch\n', [null]],
    ['one key missing', check(write('c.yaml', signed(without(right, 'limits'))), signed(without(right, 'limits')).package_sha256), 1, "Invalid publication package: package missing keys: {'limits'}\n", ['limits']],
    ['two keys missing', check(write('d.yaml', short), short.package_sha256), 1, /^Invalid publication package: package missing keys: \{'(limits|policy)', '(limits|policy)'\}\n$/, ['policy', 'limits']],
    ['a list', check(write('e.yaml', '[1]')), 1, 'Invalid publication package: package must be a mapping\n', ['(input)']],
    ['broken YAML', check(write('f.yaml', 'a: [')), 1, /^Invalid publication package: cannot read JSON-compatible YAML: /, ['(file)']],
    ['a name twice', check(write('g.yaml', 'a: 1\na: 2\n')), 1, /^Invalid publication package: cannot read JSON-compatible YAML: .*: mapping keys must be unique strings\n$/, ['(file)']],
    ['a missing file', check(gone), 1, /^Invalid publication package: cannot read JSON-compatible YAML: /, ['(file)']],
    ['the sum of a missing file', [gone, '--print-hash'], 1, /^Invalid publication package: /, ['(file)']],
    ['no words', [], 2, /^usage: /, ['(call)']],
    ['an unknown flag', [gone, '--nope'], 2, /^usage: /, ['(call)']],
  ];
  const answers = python(t, dir, [...CASES.map(([, words]) => ['package', words]), ['package', [path.join(dir, 'art', 'a.yaml'), '--print-hash']]]);
  if (!answers) return;
  CASES.forEach(([name, , code, stderr, fields], i) => {
    const [exit, out, err] = answers[i];
    assert.equal(exit, code, `${name}: ${out}${err}`);
    if (typeof stderr === 'string') assert.equal(err, stderr, name); else assert.match(err, stderr, name);
    if (!code) { assert.equal(out, 'Valid draft publication package draft-1 (offline only)\n', name); return; }
    const answer = JSON.parse(out);
    formed(answer, name);
    assert.deepEqual(places(answer), fields, name);
  });
  assert.deepEqual(answers.at(-1), [0, right.package_sha256 + '\n', '']);
});

const TICKET = `## Request

| Field | Required | Contract |
| --- | --- | --- |
| Request ID | yes | the identity of the request |
| Goal | yes | what is true at the end, never \`unknown\` |
| Due | no | a day |
`;
const CARD = {request_id: 'c-1', goal: 'g', outputs: ['docs/a.md'], allowed_paths: ['docs/']};

test('ticket-check: the same result, and each missing field with the words of its row', () => {
  // [card, exit code, missing, outside_paths, invalid_paths]
  const CASES = [
    [CARD, 0, [], [], []],
    [{outputs: ['a'], goal: 'unknown'}, 1, ['allowed_paths', 'goal', 'request_id'], ['a'], []],
    [{...CARD, outputs: ['src/a']}, 2, [], ['src/a'], []],
    [{...CARD, outputs: ['../a']}, 1, [], [], ['../a']],
    [{request_id: 'c-1', goal: 'g', outputs: []}, 0, [], [], []],
  ];
  for (const [card, exit, missing, outside_paths, invalid_paths] of CASES) {
    const result = ticketCheck(card, TICKET);
    assert.deepEqual(result, {ok: exit === 0, request_id: card.request_id ?? null, missing, outside_paths, invalid_paths, exit}, JSON.stringify(card));
    if (!exit) continue;
    const answer = cardRefusal(card, TICKET, result);
    formed(answer, JSON.stringify(card));
    assert.deepEqual(Object.fromEntries(Object.keys(result).map(key => [key, answer[key]])), result);
    assert.equal(answer.faults.length, missing.length + outside_paths.length + invalid_paths.length, JSON.stringify(answer.faults));
  }
  const words = Object.fromEntries(cardRefusal({}, TICKET, ticketCheck({}, TICKET)).faults.map(one => [one.field, one.expected]));
  assert.deepEqual([words.request_id, words.goal], ['the identity of the request', 'what is true at the end, never `unknown`']);
});

test('ticket-check: the cards of the package name each missing field with the words of its row', () => {
  const key = name => name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
  let seen = 0;
  for (const name of fs.readdirSync(at('payload', 'cards')).filter(one => one.endsWith('.md'))) {
    const markdown = fs.readFileSync(at('payload', 'cards', name), 'utf8');
    let result;
    try { result = ticketCheck({}, markdown); } catch { continue; }
    const table = markdown.replace(/\r\n/g, '\n').split(/^## Request\b.*$/m)[1].split(/^## /m)[0];
    const rows = Object.fromEntries(table.split('\n').filter(line => line.startsWith('|')).map(line => line.replace(/^\||\|\s*$/g, '').split('|').map(cell => cell.trim())).map(cells => [key(cells[0]), cells[2]]));
    for (const {field, expected} of cardRefusal({}, markdown, result).faults) if (rows[field]) { assert.equal(expected, rows[field], `${name} ${field}`); seen++; }
  }
  assert(seen > 0, 'no card of the package was read');
});

test('ticket-check as a command: what it accepted and refused before, a missing or broken file as a fault', t => {
  const dir = folder(t);
  fs.writeFileSync(path.join(dir, 'ticket.md'), TICKET);
  // [name, card file (null: none), exit code, fields of the faults]
  const CASES = [
    ['a right card', JSON.stringify(CARD), 0],
    ['an output outside', JSON.stringify({...CARD, outputs: ['src/a']}), 2, ['outputs']],
    ['no card file', null, 1, ['(file)']],
    ['a broken card', '{', 1, ['(file)']],
    // Refused before (no JSON with this mark in front), so refused now.
    ['a card with a byte order mark', '\ufeff' + JSON.stringify(CARD), 1],
  ];
  for (const [name, card, code, fields] of CASES) {
    fs.rmSync(path.join(dir, 'card.json'), {force: true});
    if (card !== null) fs.writeFileSync(path.join(dir, 'card.json'), card);
    const {status, stdout, stderr} = node([BIN, 'ticket-check', 'card.json', 'ticket.md'], {cwd: dir});
    assert.deepEqual([status, stderr], [code, ''], `${name}: ${stdout}`);
    const answer = JSON.parse(stdout);
    if (!code) assert.equal(answer.ok, true, name);
    else if (fields) { formed(answer, name); assert.deepEqual(places(answer), fields, name); }
  }
});

test('a Python block that meets an unexpected error gives no traceback', t => {
  const py = findPython();
  if (!py.ok) { assert(!process.env.CI, 'on CI Python with PyYAML has to be there'); t.skip('no Python with PyYAML here'); return; }
  const dir = folder(t);
  fs.writeFileSync(path.join(dir, 'deep.json'), '['.repeat(100000));
  const {status, stdout, stderr} = node([BIN, 'python', at('payload', 'scripts', 'validate-publication-contract.py'), 'request', 'deep.json'], {cwd: dir});
  assert.deepEqual([status, stderr], [1, ''], stdout);
  formed(JSON.parse(stdout), 'a file that is too deep');
});

test('ticket-check and block: an error that nobody expected does not show its own words', t => {
  const dir = folder(t), write = (name, text) => fs.writeFileSync(path.join(dir, name), text);
  const answered = (...args) => { const {status, stdout, stderr} = node([BIN, ...args], {cwd: dir}); assert.deepEqual([status, stderr], [1, ''], stdout); const answer = JSON.parse(stdout); formed(answer, args.join(' ')); return [answer, stdout]; };
  // A value that cannot be turned into a text, in a field that a row of the ticket depends on.
  write('ticket.md', TICKET + '| Intent | when `due` is today | the intent |\n');
  write('card.json', JSON.stringify({...CARD, due: {toString: 1}}));
  const [card, said] = answered('ticket-check', 'card.json', 'ticket.md');
  assert.deepEqual([card.case, /primitive|convert/i.test(said), card.error.includes('TypeError')], ['failed', false, true], said);
  // The message of a JSON reader repeats a piece of the file.
  write('broken.block.json', '{"block": SILVER}');
  assert(!answered('block', 'template', 'broken.block.json', 'check')[1].includes('SILVER'));
});

test('the spike programs: the same results and words on stderr, now with faults', () => {
  const run = (name, input) => node([at('payload', 'scripts', 'lib', `spike-${name}-contract.cjs`)], {input: typeof input === 'string' ? input : JSON.stringify(input)});
  // [program, what comes on stdin, result (null: refused), stderr, fields of the faults]
  const CASES = [
    ['investigation', example('investigation'), {action: 'use-record', kind: 'spike-comments'}],
    ['investigation', {check: 'nope'}, null, 'Unknown check\n', ['check', 'input']],
    ['investigation', {check: 'researchRoute', input: {assignment: {}}}, null, 'Invalid research context\n', ['input']],
    ['investigation', '{', null, /JSON/, ['(stdin)']],
    ['promotion', example('promotion'), /^[0-9a-f]{64}$/],
    ['promotion', {}, null, 'Unknown check\n', ['check', 'input']],
    ['promotion', {check: 'promotionGate'}, null, /^Cannot destructure /, ['input']],
  ];
  for (const [program, input, result, stderr, fields] of CASES) {
    const {status, stdout, stderr: err} = run(program, input), name = `${program} ${JSON.stringify(input)}`;
    assert.equal(status, result === null ? 1 : 0, `${name}: ${stdout}${err}`);
    if (result !== null) { assert.equal(err, '', name); if (result instanceof RegExp) assert.match(JSON.parse(stdout), result); else assert.deepEqual(JSON.parse(stdout), result); continue; }
    if (typeof stderr === 'string') assert.equal(err, stderr, name); else assert.match(err, stderr, name);
    const answer = JSON.parse(stdout);
    formed(answer, name);
    assert.deepEqual([places(answer), answer.example], [fields, example(program)], name);
  }
});

test('the example of each description passes its own check', () => {
  for (const file of Object.values(DESCRIPTIONS)) {
    const block = describe(at(file));
    for (const op of block.operations) assert.deepEqual(block.check(op, block.example(op)), [], `${file} ${op}`);
  }
});

// The sentences of the core of the release before (0.6.3), each as the beginning of its SHA-256.
const BEFORE = '6734a8d1 9227c8df eca777b5 c9afc980 46f8031c 99d27c69 b0c2984b 6996ff93 2b73bb0c 483c5a41 c8979be8 731f5590 505a7afb 44e5e8b8 e926ff2d d0708efc fdaff56c 550ee1ab 33c9b250 ce92d9bf 2e7c3ec0 cf06a207 5c43d7b3 8de43a24 696d2918 a5596e89 a767e27f f6e5f3df 9bd713e7 d52d99c2 b7118850 36373333 2c2fd771 17877a7f 5ff94c0d b13c0dff e91ac015 5a1184ef 0c730733 e9659389 04321c41 d87d5f6e 8e9d345d b8edd3e1 d499749b f5b1edf5 060d66a4 09f7d11f 2c1c9fa6 ad926cf2 b1480866 ac8ad1ac';

test('the core: one point on an answer with next, no sentence of the release before is gone, within its budget', () => {
  const file = 'payload/agents/base-assistant/core.md', core = fs.readFileSync(at(file), 'utf8'), flat = core.replace(/\s+/g, ' ');
  const points = core.split(/\n(?=- |\n|#)/).filter(one => one.includes('`next`'));
  assert.equal(points.length, 1, 'one point on an answer with next');
  const point = points[0].replace(/\s+/g, ' ');
  for (const says of [/`ok: false`/, /no refusal/, /do what `next` says/, /`case` `protection`/, /Never read the program's source/]) assert.match(point, says);
  const now = new Set(core.split(/\n(?=#|- |\n)/).flatMap(part => part.replace(/\s+/g, ' ').trim().split(/(?<=[.:;]) (?=[A-Z*`])|(?<=\*\*) /)).filter(Boolean).map(one => sha(one).slice(0, 8)));
  BEFORE.split(' ').forEach((one, i) => assert(now.has(one), `sentence ${i + 1} of the core before is gone or changed`));
  assert.match(flat, /\*\*A refusal ends the step\.\*\*/);
  const {budget} = json('payload/agents/base-assistant/context-map.json');
  assert(Buffer.byteLength(core) <= budget.maxCoreBytes, `${Buffer.byteLength(core)} bytes, budget ${budget.maxCoreBytes}`);
});
