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
  const b = w.status({requestId: 'notes-1'}), before = w.snapshot();
  same([b.state, b.ticket, ids(w)], ['done', false, []]);
  const looked = w.looked({requestId: 'notes-1', at: now(), found: 'The new notes.'});
  for (const {advice} of [b, looked]) assert.doesNotMatch(advice, /you have looked/i);
  same(w.snapshot(), before, 'nothing is saved about a look');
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
});

const THIRD = 'example/third';
const beforeLine = answer => answer.send.split('\n').filter(line => line.startsWith('Before:'));
function namesBefore(answer, to, others) {
  const lines = beforeLine(answer);
  same([answer.to, lines.length], [to, others.length ? 1 : 0], answer.send);
  for (const one of [WRITER, SECOND, THIRD]) if (others.length) same(lines[0].includes(one), others.includes(one), `${one} in: ${lines[0]}`);
  if (others.length) assert.match(lines[0], /\blook\b.*\bfirst\b/i);
}
// The saved events again, as a version before this one wrote them: without the fields that `keep` drops.
async function rewritten(w, keep) {
  const {chain} = await unit('store.mjs'), dir = path.dirname(w.events()[0]), list = chain(dir).list();
  fs.rmSync(dir, {recursive: true});
  let previous = null;
  for (const {value: {at, op, order}} of list) {
    chain(dir).append({previous, value: {at, op, order: Object.fromEntries(Object.entries(order).filter(([name]) => keep(name)))}});
    previous = chain(dir).list().at(-1).digest;
  }
}

for (const old of [false, true]) test(`each later card names all the other writers that got one${old ? ', also for a request saved without `given`' : ''}`, async () => {
  const w = world(), a = w.prepare(facts()), ask = () => w.status({requestId: a.requestId});
  if (old) await rewritten(w, name => name !== 'given');
  for (const [to, others] of [[WRITER, []], [SECOND, [WRITER]], [WRITER, [SECOND]], [THIRD, [WRITER, SECOND]]]) {
    w.setConfig(writers(to));
    namesBefore(ask(), to, others);
    const before = w.snapshot();
    namesBefore(ask(), to, others);
    same(w.snapshot(), before, `the card for ${to} printed again saves nothing`);
  }
});

test('a result counts from every writer that got a card, and from no stranger', () => {
  for (const sender of [WRITER, SECOND, THIRD, STRANGER]) {
    const w = world(), a = w.prepare(facts());
    for (const to of [SECOND, THIRD]) { w.setConfig(writers(to)); w.status({requestId: a.requestId}); }
    w.setConfig(writers('example/fourth'));
    if (sender === STRANGER) unchanged(w, () => w.call('result', resultFor(a, 'done'), ['--sender', sender]), /--sender/);
    else assert.strictEqual(w.result(resultFor(a, 'done'), sender).state, 'done', sender);
  }
});

// ---------------------------------------------------------------- the advice after a change of the writer

for (const first of ['received', 'question']) test(`the last word \`${first}\` came from the writer before: the advice says to send the card to the new one`, () => {
  const plain = world(), p = plain.prepare(facts()), HAS = plain.result(resultFor(p, 'received')).advice;
  const w = world(), a = w.prepare(facts()), own = w.result(resultFor(a, first)).advice;
  w.setConfig(writers(SECOND));
  const changed = w.status({requestId: a.requestId}).advice;
  assert.ok(changed !== own && changed !== HAS, changed);
  assert.match(changed, /send .*`send`.* new one/i);
  same(w.status({requestId: a.requestId}).advice, changed, 'the new writer got the card only after that word');
  same(w.result(resultFor(a, 'received', {at: minutes(1)}), SECOND).advice, HAS);
  same(w.status({requestId: a.requestId}).advice, HAS);
});

for (const first of ['received', 'question']) for (const [name, config, to] of [
  ['a desk takes the requests', {soleWriter: {writerSessions: [WRITER], requestsTo: 'example/desk'}}, 'example/desk'],
  ['two writers are named', writers(WRITER, SECOND), WRITER],
]) test(`${name}, the settings stay: \`${first}\` from the other one counts as from the receiver`, () => {
  const plain = world({config}), p = plain.prepare(facts()), own = plain.result(resultFor(p, first), to).advice;
  const w = world({config}), a = w.prepare(facts()), other = to === WRITER ? SECOND : WRITER;
  same(a.to, to);
  same(w.result(resultFor(a, first), other).advice, own);
  for (const b of [w.status({requestId: a.requestId}), w.status({requestId: a.requestId})]) same([b.to, b.advice, beforeLine(b)], [to, own, []]);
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
  run(['question', 'station'], {owner: 'writer', address: WRITER, up: null, down: [ME]});
  const placeOf = answer => /\.cadence[\\/]+questions[\\/]+messages[\\/]+[^\s"'`<>()\[\],;]*[a-z0-9]/i.exec(answer.messages[0].send)[0];
  const receive = (answer, station) => { const r = w.bin(['question', 'receive', placeOf(answer), '--station', station]); same(r.status, 0, JSON.stringify(r.out)); return r.out; };
  const asked = run(['question', 'ask'], {requestId: 'q1', correlationId: 'o', upstreamRequestId: null, question: 'When?', kind: 'fact', item: 'page', area: 'notes', options: [], recommendation: null,
    holding: {blockedStep: 'write', checkpointRef: 'notes/text.md'}, sourcesChecked: [{source: 'notes', state: 'read', finding: 'silent'}], redReason: null});
  const there = receive(asked, WRITER);
  run(['question', 'gone'], {requestId: 'q1', address: WRITER, seen: 'archived', successor: null});
  const b = run(['publish', 'status'], {requestId: a.requestId});
  same([b.state, b.ticket, b.to, b.send], ['open', true, null, null]);
  assert.match(b.advice, new RegExp(`${WRITER}|gone|no longer`, 'i'));
  w.setConfig(writers(SECOND));
  same(run(['publish', 'status'], {requestId: a.requestId}).to, SECOND);
  // The writer writes again: its answer arrives here.
  w.setConfig(ONE_WRITER);
  w.put('in/judge.json', JSON.stringify({requestId: 'q1', inputDigest: there.judgment.inputDigest, route: 'mine', reason: 'my area', answer: {text: 'On Monday.', basis: 'the plan', reversible: true, undo: 'change it'}, sources: []}));
  const answered = w.bin(['question', 'judge', 'in/judge.json', '--station', WRITER]);
  same(answered.status, 0, JSON.stringify(answered.out));
  receive(answered.out, ME);
  const again = run(['publish', 'status'], {requestId: a.requestId});
  same(again.to, WRITER);
  assert.ok(again.send);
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

// A picture marker outside code is always seen; in doubt it counts as real. Only code for certain is literal.
const FENCE = '`'.repeat(3), M = marker('shot');
const SEEN = {
  'a closed fence on a bullet line': `- ${FENCE}\n  a\n  ${FENCE}\n\n${M}`,
  'a closed fence on a number line': `1. ${FENCE}\n   a\n   ${FENCE}\n\n${M}`,
  'an open fence on a bullet line': `- ${FENCE}\n${M}`,
  'an open fence on a number line': `1. ${FENCE}\n\n${M}`,
  'after the fence of a bullet line, before a further fence': `- ${FENCE}\n${M}\n${FENCE}`,
  'an indented fence that ended with its item': `- item\n\n  ${FENCE}\n  a\n\n${M}\n`,
  'an indented fence that ended with its item, then a fence': `1. item\n   ${FENCE}\n${M}\n${FENCE}`,
  'stray marks in two paragraphs': `a \` b\n\n${M}\n\nc \` d`,
  'stray marks in two list items': `- a \` b\n- ${M}\n- c \` d`,
  'stray marks in two headings': `## 5\` wide\n${M}\n## 6\` long`,
  'stray marks in two table cells': `| a | b | c |\n|---|---|---|\n| 5\` | ${M} | 6\` |`,
  'between two escaped marks': `\\\` ${M} \\\``,
  'stray marks on two lines of a paragraph': `a \` b\n${M}\nc \` d`,
  'a fence of marks never closed': `${FENCE}\n${M}`,
  'a fence of tildes never closed': `~~~\n${M}`,
  'a fence after a line that begins with <': `<div>\n\n${FENCE}\n${M}\n${FENCE}`,
  'code marks after a line that begins with <': `<!-- a -->\n\`${M}\``,
};
const LITERAL = {
  'a fence': `${FENCE}\n${M}\n${FENCE}`,
  tildes: `~~~\n${M}\n~~~`,
  'a fence with CRLF': `${FENCE}\r\n${M}\r\n${FENCE}\r\n`,
  'tildes with CRLF': `~~~\r\n${M}\r\n~~~\r\n`,
  'one code mark': `Write \`${M}\` here.`,
  'two code marks': `Write \`\`${M}\`\` here.`,
  'in a list item': `- write \`${M}\` here`,
  'in the paragraph after a stray mark': `It is 5\` long.\n\nWrite \`${M}\` here.`,
};

// The check itself, on a request as it stands: what it finds about pictures, with and without the picture.
function checker() {
  const w = world({python: true});
  w.put('check/shot.png', 'picture');
  return (text, {picture = false, type = 'text/markdown', markup} = {}) => {
    w.put('check/text.md', text);
    w.put('check/request.json', JSON.stringify({schema: 'cadence-publication-request-v1', request_id: 'r1', requester: {role: 'requester', run_id: 'example/requester'}, authority_ref: 'order 12',
      intent: {action: 'update'}, target: {describe: 'the notes'}, content: {path: 'text.md', sha256: sha(text), content_type: type},
      media: picture ? [{id: 'shot', path: 'shot.png', sha256: sha('picture'), content_type: 'image/png'}] : [], format: {inline: 'as it stands', ...(markup ? {markup} : {})}}));
    const {out} = w.bin(['python', path.join(PKG, 'payload/scripts/validate-publication-contract.py'), 'request', 'check/request.json']);
    return out.ok ? [] : out.errors.map(one => one.code);
  };
}
const SEEN_AS = [['marker_without_media'], []], LITERAL_AS = [[], ['media_without_marker']];
function judged(cases, wanted, options) {
  const check = checker(), wrong = [];
  for (const [name, text] of Object.entries(cases)) {
    const got = [check(text, options), check(text, {...options, picture: true})];
    if (JSON.stringify(got) !== JSON.stringify(wanted)) wrong.push([name, got]);
  }
  same(wrong, [], '[name, [without the picture, with it]]');
}

test('form check: a marker outside code is seen', withPython, () => judged(SEEN, SEEN_AS));
test('form check: in HTML without markup every marker is seen, also in code marks', withPython, () => judged({paragraph: `<p>${M}</p>`, 'code marks': `a \`${M}\` b`, fence: `${FENCE}\n${M}\n${FENCE}`}, SEEN_AS, {type: 'text/html'}));
test('form check: a marker in code for certain is literal', withPython, () => judged(LITERAL, LITERAL_AS));

test('form check: a fence on the first line, behind a byte order mark, is a fence', withPython, () => {
  const start = `${String.fromCharCode(0xFEFF)}${FENCE}\n`;
  judged({'a marker after it': `${start}a\n${FENCE}\n\n${M}`, 'a marker between it and a further fence': `${start}a\n${FENCE}\n${M}\n${FENCE}\nb\n${FENCE}`}, SEEN_AS);
  judged({'a marker inside it': `${start}${M}\n${FENCE}`}, LITERAL_AS);
});

// The schema of a request knows no `format.markup`, so such a request is refused for that; what is said about pictures stays.
test('form check: with markup markdown the same markers are seen and literal', withPython, () => {
  const check = checker(), pictures = text => check(text, {markup: 'markdown'}).filter(code => code !== 'malformed'), wrong = [];
  for (const [cases, wanted] of [[SEEN, ['marker_without_media']], [LITERAL, []]]) {
    for (const [name, text] of Object.entries(cases)) { const got = pictures(text); if (JSON.stringify(got) !== JSON.stringify(wanted)) wrong.push([name, got]); }
  }
  same(wrong, []);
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
