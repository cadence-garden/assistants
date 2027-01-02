'use strict';
// `publish` after the first weeks of use: the look after `done`, the receiver of this moment, a push by its
// commit, settings in UTF-16 and the form check. Written from the contract, not from the program.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const {PKG, WRITER, TEXT, ONE_WRITER, sha, now, folder, world, facts, without, resultFor} = require('./publish-world.cjs');
const channel = require('../hooks/ticket-channel.cjs');
const {findPython} = require('../lib/python-runtime.cjs');

const same = assert.deepStrictEqual;
const marker = id => '{{' + 'media:' + id + '}}'; // never written out, see publish.test.cjs
const minutes = n => new Date(Date.now() + n * 60000).toISOString();
const python = findPython();
const withPython = {skip: !python.ok && !process.env.CI ? `no Python 3.11+ with PyYAML here: ${python.problem}` : false};
const unit = name => import(pathToFileURL(path.join(PKG, 'units', name)).href);
const SECOND = 'example/second-writer', STRANGER = 'example/stranger';
const writers = (...list) => ({soleWriter: {writerSessions: list}});

function refused({status, out}, words) {
  same([status, out.ok], [1, false], JSON.stringify(out));
  assert.doesNotMatch(out.error, /\(operation\)/, 'the operation itself is known');
  if (words) assert.match(out.error + JSON.stringify(out.faults), words);
}
const unchanged = (w, call, words) => { const before = w.snapshot(); refused(call(), words); same(w.snapshot(), before); };
const ids = w => w.open().map(one => one.requestId);

// ---------------------------------------------------------------- looked

test('done keeps the ticket until `looked` says what stands there', () => {
  const w = world(), a = w.prepare(facts({requestId: 'notes-1'})), look = (more = {}) => ({requestId: 'notes-1', at: now(), found: 'The new notes.', ...more});
  unchanged(w, () => w.call('looked', look()));
  w.result(resultFor(a, 'done'));
  same([ids(w), w.status({requestId: 'notes-1'}).ticket], [['notes-1'], true]);

  const other = facts({requestId: 'notes-2', why: 'Another reason.'});
  unchanged(w, () => w.call('prepare', other), /notes-1/);
  for (const [field, more] of [['at', {at: minutes(-10)}], ['at', {at: 'yesterday'}], ['at', {at: undefined}], ['found', {found: ' '}], ['found', {found: undefined}], ['requestId', {requestId: 'never-seen'}]]) {
    unchanged(w, () => w.call('looked', look(more)), new RegExp(field));
  }
  const input = look(), b = w.looked(input), before = w.snapshot();
  same([b.state, b.ticket, b.send, ids(w)], ['done', false, null, []]);
  same(w.looked(input), b);
  same(w.snapshot(), before, 'the same call again saves nothing');
  same(w.prepare(other).state, 'open', 'the place is free');
});

test('while the look is missing, `beside` lets a second request through', () => {
  const w = world(), a = w.prepare(facts({requestId: 'notes-1'}));
  w.result(resultFor(a, 'done'));
  w.prepare(facts({requestId: 'notes-2', why: 'Another reason.', beside: ['notes-1']}));
  same(ids(w).sort(), ['notes-1', 'notes-2']);
});

test('`looked` is refused in every other state', () => {
  for (const status of [null, 'received', 'question', 'partial', 'uncertain', 'not-done']) {
    const w = world(), a = w.prepare(facts());
    if (status) w.result(resultFor(a, status));
    unchanged(w, () => w.call('looked', {requestId: a.requestId, at: now(), found: 'The notes.'}));
  }
  const held = world({config: null}), a = held.prepare(facts());
  unchanged(held, () => held.call('looked', {requestId: a.requestId, at: now(), found: 'The notes.'}));
});

test('a record of 0.6.2 that is done has no ticket', async () => {
  const FIELDS = ['id', 'kind', 'identity', 'matter', 'state', 'since', 'to', 'message', 'next', 'withdrawn', 'received', 'stuck', 'last', 'details'];
  const {chain} = await unit('store.mjs'), w = world(), a = w.prepare(facts({requestId: 'notes-1'}));
  w.result(resultFor(a, 'done'));
  const dir = path.dirname(w.events()[0]), list = chain(dir).list();
  fs.rmSync(dir, {recursive: true});
  let previous = null;
  for (const {value: {at, op, order}} of list) {
    const old = Object.fromEntries(FIELDS.filter(name => Object.hasOwn(order, name)).map(name => [name, order[name]]));
    chain(dir).append({previous, value: {at, op, order: old}});
    previous = chain(dir).list().at(-1).digest;
  }
  const b = w.status({requestId: 'notes-1'});
  same([b.state, b.ticket, ids(w)], ['done', false, []]);
  same(w.prepare(facts({requestId: 'notes-2', why: 'Another reason.'})).state, 'open');
});

// ---------------------------------------------------------------- unit order

test('unit order: `place` refuses an ID that exists, except a held order with the same identity', async () => {
  const {withOrders} = await unit('order/index.mjs'), dir = path.join(folder(), 'orders');
  fs.mkdirSync(dir);
  const order = (more = {}) => ({id: 'one', kind: 'publication', identity: 'i1', matter: 'm1', to: WRITER, message: null, next: 'go on', details: {}, ...more});
  const place = more => withOrders(dir, now(), orders => orders.place(order(more)));
  const state = id => withOrders(dir, now(), orders => orders.get(id).state);
  await place();
  for (const more of [{}, {identity: 'i2'}, {to: null}]) await assert.rejects(async () => place(more), undefined, JSON.stringify(more));
  await place({id: 'two', to: null});
  await assert.rejects(async () => place({id: 'two', identity: 'i2'}));
  same([await state('one'), await state('two')], ['open', 'held']);
  await place({id: 'two'});
  same(await state('two'), 'open');
  await assert.rejects(async () => place({id: 'two'}));
});

// ---------------------------------------------------------------- the receiver of this moment

test('another writer in the settings: `to` and `send` name it, and it first looks', () => {
  const w = world(), a = w.prepare(facts());
  assert.ok(!a.send.includes(SECOND));
  w.setConfig(writers(SECOND));
  const b = w.status({requestId: a.requestId}), c = channel.check(b.send);
  same([b.state, b.ticket, b.to], ['open', true, SECOND]);
  assert.ok(c.ok && c.kind === 'request card', c.why);
  for (const part of [new RegExp(SECOND), new RegExp(WRITER), /\blook/i, /already/i]) assert.match(b.send, part);
  same(w.prepare(facts()).to, SECOND);
  w.setConfig(ONE_WRITER);
  const back = w.status({requestId: a.requestId});
  same([back.to, back.send], [WRITER, a.send], 'the first one again: nothing to say about another');
});

test('a result counts from the first receiver, a writer of the settings and the present `to`', () => {
  const config = {soleWriter: {writerSessions: [SECOND, 'example/third'], requestsTo: 'example/desk'}};
  for (const sender of [WRITER, SECOND, 'example/third', 'example/desk', STRANGER]) {
    const w = world(), a = w.prepare(facts());
    w.setConfig(config);
    assert.strictEqual(w.status({requestId: a.requestId}).to, 'example/desk');
    if (sender === STRANGER) unchanged(w, () => w.call('result', resultFor(a, 'done'), ['--sender', sender]), /--sender/);
    else assert.strictEqual(w.result(resultFor(a, 'done'), sender).state, 'done', sender);
  }
});

test('nobody is named any more: no address and no card, but the ticket and the reason', () => {
  for (const config of [null, {}, writers()]) {
    const w = world(), a = w.prepare(facts());
    w.setConfig(config);
    const b = w.status({requestId: a.requestId});
    same([b.state, b.ticket, b.to, b.send], ['open', true, null, null], JSON.stringify(config));
    assert.ok(typeof b.advice === 'string' && b.advice && b.advice !== a.advice, b.advice);
    w.setConfig(ONE_WRITER);
    same(w.status({requestId: a.requestId}).to, WRITER);
  }
});

test('the writer is a chat that this station knows as gone: no address and no card', () => {
  const w = world(), ME = 'example/child', mine = ['--station', ME];
  const run = (words, input) => {
    const file = 'in/gone.json';
    w.put(file, JSON.stringify(input));
    const r = w.bin([...words, file, ...(words[1] === 'station' ? [] : mine)]);
    same(r.status, 0, JSON.stringify(r.out));
    return r.out;
  };
  run(['question', 'station'], {owner: 'child', address: ME, up: WRITER, down: []});
  const a = run(['publish', 'prepare'], facts());
  same(a.to, WRITER);
  run(['question', 'ask'], {requestId: 'q1', correlationId: 'o', upstreamRequestId: null, question: 'When?', kind: 'fact', item: 'page', area: 'notes', options: [], recommendation: null,
    holding: {blockedStep: 'write', checkpointRef: 'notes/text.md'}, sourcesChecked: [{source: 'notes', state: 'read', finding: 'silent'}], redReason: null});
  run(['question', 'gone'], {requestId: 'q1', address: WRITER, seen: 'archived', successor: null});
  const b = run(['publish', 'status'], {requestId: a.requestId});
  same([b.state, b.ticket, b.to, b.send], ['open', true, null, null]);
  assert.match(b.advice, new RegExp(`${WRITER}|gone|no longer`, 'i'));
  w.setConfig(writers(SECOND));
  same(run(['publish', 'status'], {requestId: a.requestId}).to, SECOND);
});

// ---------------------------------------------------------------- push and merge

test('a push is proven by the sum of the full commit ID', () => {
  const w = world();
  w.git('add', 'notes');
  w.git('commit', '-q', '--no-gpg-sign', '-m', 'notes');
  const head = w.git('rev-parse', 'HEAD'), sum = sha(head), other = sha(`${head}\n`);
  same(w.prepare(facts({action: 'comment'})).commitSha256, null);
  const input = facts({action: 'push', commit: 'HEAD'}), a = w.prepare(input);
  same([a.commitSha256, w.status({requestId: a.requestId}).commitSha256], [sum, sum]);
  const done = (sent, read) => resultFor(a, 'done', {sent_sha256: sent, readback: {at: now(), sha256: read, text: head}});
  for (const [sent, read] of [[sum, other], [other, sum], [other, other], [sha(head.slice(0, 12)), sha(head.slice(0, 12))], [sum, sha(TEXT)]]) {
    unchanged(w, () => w.call('result', done(sent, read), ['--sender', WRITER]), /differs/);
  }
  same(w.result(done(sum, sum)).state, 'done');
  const b = w.prepare(facts({action: 'update'}));
  unchanged(w, () => w.call('result', resultFor(b, 'done', {sent_sha256: sum, readback: {at: now(), sha256: sum, text: head}}), ['--sender', WRITER]), /differs/);
  assert.ok(fs.readFileSync(path.join(PKG, 'payload/agents/base-assistant/modules/publication-request.md'), 'utf8').includes('commitSha256'), 'the module says so');
});

// ---------------------------------------------------------------- settings in UTF-16

test('the settings are read in every encoding that the hooks read', () => {
  const text = '\uFEFF' + JSON.stringify(ONE_WRITER), little = Buffer.from(text, 'utf16le');
  const forms = {plain: text.slice(1), mark: text, 'UTF-16 LE': little, 'UTF-16 BE': Buffer.from(little).swap16()};
  for (const [name, data] of Object.entries(forms)) {
    const w = world({config: null});
    w.put('.cadence/hooks/config.json', data);
    const a = w.prepare(facts());
    same([a.state, a.to], ['open', WRITER], name);
  }
});

// ---------------------------------------------------------------- the form check

test('a marker in Markdown code is plain text, any other still needs its picture', withPython, () => {
  const w = world({python: true}), one = marker('shot'), two = marker('other'), fence = '`'.repeat(3);
  w.put('notes/shot.png', 'picture');
  const media = [{id: 'shot', file: 'notes/shot.png', contentType: 'image/png'}];
  const code = {
    'code marks': `Write \`${two}\` for a picture.`, 'two code marks': `Write \`\`${two}\`\` for it.`,
    fence: `${fence}\n${two}\n${fence}`, 'fence with a word': `${fence}md\na\n${two}\n${fence}`, tildes: `~~~\n${two}\n~~~`, 'twice in code': `\`${two}\` and \`${two}\``,
  };
  for (const [name, text] of Object.entries(code)) {
    w.put('notes/text.md', `${text}\n`);
    assert.strictEqual(w.call('prepare', facts({requestId: `q-${sha(name).slice(0, 9)}`, subject: name})).status, 0, name);
    w.put('notes/text.md', `${text}\n\n${one}\n`);
    assert.strictEqual(w.call('prepare', facts({requestId: `p-${sha(name).slice(0, 9)}`, subject: `${name}, picture`, media})).status, 0, `${name}, with a picture`);
  }
  for (const [name, text, error, pictures] of [
    ['after the fence', `${fence}\na\n${fence}\n${two}`, 'marker_without_media', []],
    ['between two pieces of code', `\`a\` ${two} \`b\``, 'marker_without_media', []],
    ['one code mark alone', `It is 5\` long. ${two}`, 'marker_without_media', []],
    ['the picture stands only in code', `\`${one}\``, 'media_without_marker', media],
    ['twice outside code', `\`${one}\` ${one} ${one}`, 'duplicate_marker', media],
  ]) {
    w.put('notes/text.md', `${text}\n`);
    unchanged(w, () => w.call('prepare', facts({subject: name, media: pictures})), new RegExp(error));
  }
});

test('a binding: `audience` is public or private, and every step after an operation names one', withPython, () => {
  const w = world({python: true}), method = {interface: 'cli', tool: 'example', operations: {create: 'example create', 'item.update': 'example update'}, verify: 'example view'};
  const check = more => {
    w.put('binding.json', JSON.stringify({schema: 'cadence-publisher-binding-v1', id: 'example-notes', target: {kind: 'document', destination: 'example.invalid/notes'},
      method, format: {markup: 'markdown', media: 'link'}, status: 'unverified', learned_from: 'requester', evidence: [], ...more}));
    return w.bin(['python', path.join(PKG, 'payload/scripts/validate-publication-contract.py'), 'binding', 'binding.json']);
  };
  for (const [more, audience] of [[{}, 'public'], [{audience: 'public'}, 'public'], [{audience: 'private'}, 'private']]) {
    const {status, out} = check(more);
    same([status, out.ok, out.audience], [0, true, audience], JSON.stringify(out));
  }
  for (const audience of ['everybody', 'Public', '', null, ['public']]) {
    const {status, out} = check({audience});
    same([status, out.ok], [1, false], JSON.stringify(audience));
    assert.match(JSON.stringify(out), /audience/);
  }
  const step = {after: 'create', operation: 'example tag'}, secondary = value => check({method: {...method, secondary: value}});
  for (const key of ['tag', 'release_replace', 'board.add_item']) for (const value of [step, {...step, verify: 'example tags'}, {...step, after: 'item.update'}]) {
    const {status, out} = secondary({[key]: value});
    same(status, 0, `${key}: ${JSON.stringify(out)}`);
  }
  for (const value of ['the site', [step], null, {'Not A Key': step}, {'release-replace': step}, {'a.b.c': step}, {tag: 'example tag'}, {tag: {...step, operation: ''}}, {tag: {...step, operation: '  '}},
    {tag: without(step, 'operation')}, {tag: {...step, after: 'remove'}}, {tag: without(step, 'after')}, {good: step, tag: {...step, after: 'remove'}}]) {
    const {status, out} = secondary(value);
    same([status, out.ok], [1, false], JSON.stringify(value));
    assert.match(JSON.stringify(out), /secondary/);
  }
});
