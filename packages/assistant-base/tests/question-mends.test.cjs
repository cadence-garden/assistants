'use strict';
// `question`: a chat known as gone gets nothing more of this station, and what makes two questions the same.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {spawnSync} = require('node:child_process');

const BIN = path.resolve(__dirname, '..', 'bin', 'cadence-assistant-base.cjs');
const same = assert.deepStrictEqual;
const HELPER = 'example/helper', WRITER = 'example/writer', SECOND = 'example/second', TOP = 'example/top';
const STATIONS = [
  {owner: 'Helper', address: HELPER, up: WRITER, down: []}, {owner: 'Writer', address: WRITER, up: TOP, down: [HELPER]},
  {owner: 'Second', address: SECOND, up: TOP, down: []}, {owner: 'Top', address: TOP, up: null, down: [WRITER, SECOND]},
];
const asked = (requestId, more = {}) => ({requestId, correlationId: 'order', upstreamRequestId: 'order', question: `Question ${requestId}?`, kind: 'fact', item: 'page', area: 'docs', options: [], recommendation: null,
  holding: {blockedStep: 'write', checkpointRef: 'docs/page.md'}, sourcesChecked: [{source: 'handbook', state: 'read', finding: 'silent'}], redReason: null, ...more});

function project(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'question-mends-')));
  t.after(() => fs.rmSync(root, {recursive: true, force: true, maxRetries: 5}));
  let count = 0;
  const run = (station, operation, input) => {
    const words = ['question', operation];
    if (operation === 'receive') words.push(input);
    else if (input !== undefined) { const name = `in-${count += 1}.json`; fs.writeFileSync(path.join(root, name), JSON.stringify(input)); words.push(name); }
    if (station) words.push('--station', station);
    const r = spawnSync(process.execPath, ['--no-warnings', BIN, ...words], {cwd: root, encoding: 'utf8', windowsHide: true});
    assert.strictEqual(r.status, 0, `${operation} at ${station}: ${r.stdout}${r.stderr}`);
    return JSON.parse(r.stdout);
  };
  for (const station of STATIONS) run(undefined, 'station', station);
  const placeOf = message => /\.cadence[\\/]+questions[\\/]+messages[\\/]+[^\s"'`<>()\[\],;]*[a-z0-9]/i.exec(message.send)[0];
  const pass = (from, to) => { const one = from.messages.find(m => m.to === to); assert.ok(one, `a message for ${to}: ${JSON.stringify(from)}`); return run(to, 'receive', placeOf(one)); };
  return {run, pass, mine: (station, q) => run(station, 'judge', {requestId: q.requestId, inputDigest: q.judgment.inputDigest, route: 'mine', reason: 'my area', answer: {text: 'On Monday.', basis: 'the plan', reversible: true, undo: 'change it'}, sources: []})};
}
const ways = answer => answer.messages.map(m => [m.to, m.kind]);

// ---------------------------------------------------------------- a chat that is gone

for (const successor of [SECOND, null]) test(`the chat above is gone, ${successor ? 'with' : 'without'} a successor: it gets no other question`, t => {
  const p = project(t);
  p.run(HELPER, 'ask', asked('q1'));
  same(ways(p.run(HELPER, 'ask', asked('q2'))), [[WRITER, 'call']]);
  p.run(HELPER, 'gone', {requestId: 'q1', address: WRITER, seen: 'archived', successor});
  const wanted = successor ? [[SECOND, 'call']] : [], now = p.run(HELPER, 'status', {requestId: 'q2'});
  const check = (answer, id, why) => { same(ways(answer), wanted, why); same(answer.notSent, successor ? undefined : [{requestId: id, to: WRITER, kind: 'call'}], why); };
  check(now, 'q2', 'asked before');
  check(p.run(HELPER, 'ask', asked('q2')), 'q2', 'the same call again');
  check(p.run(HELPER, 'ask', asked('q3')), 'q3', 'asked after');
  if (!successor) return;
  const back = p.pass(p.mine(SECOND, p.pass(now, SECOND)), HELPER);
  same([back.requestId, back.state, back.goesOn.answer.text], ['q2', 'answered', 'On Monday.']);
});

for (const successor of [SECOND, null]) test(`the asker is gone, ${successor ? 'with' : 'without'} a successor: no answer to another question goes to it`, t => {
  const p = project(t);
  const [, q2] = ['q1', 'q2'].map(id => p.pass(p.run(HELPER, 'ask', asked(id)), WRITER));
  p.run(WRITER, 'gone', {requestId: 'q1', address: HELPER, seen: 'deleted', successor});
  const answered = p.mine(WRITER, q2), now = p.run(WRITER, 'status', {requestId: 'q2'});
  for (const one of [answered, now]) {
    assert.ok(!one.messages.some(m => m.to === HELPER), JSON.stringify(ways(one)));
    if (successor) same(ways(one), [[SECOND, 'return']]);
    same(one.notSent, successor ? undefined : [{requestId: 'q2', to: HELPER, kind: 'return'}]);
  }
});

test('what is gone for one station is not gone for another, and other chats still get their messages', t => {
  const p = project(t), q2 = p.pass(p.run(HELPER, 'ask', asked('q2')), WRITER);
  p.run(HELPER, 'ask', asked('q1'));
  p.run(HELPER, 'gone', {requestId: 'q1', address: WRITER, seen: 'archived', successor: null});
  same(ways(p.mine(WRITER, q2)), [[HELPER, 'return']]);
  same(ways(p.run(WRITER, 'ask', asked('q9'))), [[TOP, 'call']]);
});

for (const successor of [SECOND, null]) test(`a chat recorded as gone ${successor ? 'with' : 'without'} a successor writes again: its new question gets its answer`, t => {
  const p = project(t), up = id => p.pass(p.run(HELPER, 'ask', asked(id)), WRITER);
  up('q1');
  p.run(WRITER, 'gone', {requestId: 'q1', address: HELPER, seen: 'archived', successor});
  const answered = p.mine(WRITER, up('q3'));
  same([ways(answered), answered.notSent], [[[HELPER, 'return']], undefined]);
  same(p.pass(answered, HELPER).state, 'answered');
  if (successor) same(ways(p.mine(WRITER, p.run(WRITER, 'status', {requestId: 'q1'}))), [[SECOND, 'return']], 'the older question stays with the successor');
});

test('the chat above writes again: new questions go to it, and an older one stays with its successor', t => {
  const p = project(t);
  p.run(HELPER, 'ask', asked('q1'));
  const q2 = p.run(HELPER, 'ask', asked('q2'));
  p.run(HELPER, 'gone', {requestId: 'q1', address: WRITER, seen: 'archived', successor: SECOND});
  p.pass(p.mine(WRITER, p.pass(q2, WRITER)), HELPER);
  same(ways(p.run(HELPER, 'ask', asked('q3'))), [[WRITER, 'call']]);
  same(ways(p.run(HELPER, 'status', {requestId: 'q1'})), [[SECOND, 'call']]);
});

// ---------------------------------------------------------------- the same question

const OPTIONS = [{option: 'Blue', consequence: 'It fits'}, {option: 'Red', consequence: 'It shouts'}], ADVICE = {answer: 'Blue', reason: 'It fits', reversible: true};
const WORDS = {question: 'Which colour?', kind: 'decision', options: OPTIONS, recommendation: ADVICE};
const base = asked('a', WORDS);
const load = () => require('../lib/same-question.cjs');

test('sameMatter: item, area and words, without case and extra spaces', () => {
  const {sameMatter} = load();
  assert.strictEqual(require('@cadence-garden/assistant-base/same-question').sameMatter, sameMatter, 'the package gives it out');
  for (const [more, equal] of [[{}, true], [{question: '  which   COLOUR? '}, true], [{options: [], redReason: 'money', kind: 'fact'}, true],
    [{item: 'other'}, false], [{area: 'other'}, false], [{question: 'Which size?'}, false]]) assert.strictEqual(sameMatter(base, {...base, ...more}), equal, JSON.stringify(more));
});

test('matterKey: the matter as one text, equal exactly where `sameMatter` is true', () => {
  const {matterKey, sameMatter} = load();
  assert.strictEqual(typeof matterKey(base), 'string');
  for (const more of [{}, {question: ' WHICH  colour?'}, {options: []}, {item: 'other'}, {area: 'other'}, {question: 'Which size?'}, {item: 'page docs', area: ''}]) {
    const one = {...base, ...more};
    assert.strictEqual(matterKey(base) === matterKey(one), sameMatter(base, one), JSON.stringify(more));
  }
  assert.notStrictEqual(matterKey({...base, item: 'a b', area: 'c'}), matterKey({...base, item: 'a', area: 'b c'}));
});

test('sameQuestion: also kind, options, recommendation and sources, with upper and lower case; a red reason never is the same', () => {
  const {sameQuestion} = load(), old = ({redReason, sourcesChecked, ...rest}) => ({...rest, red_reason: redReason, sources_checked: sourcesChecked}), {redReason, ...bare} = base;
  for (const [name, a, b, equal] of [
    ['itself', base, {...base}, true], ['ID and keys', base, {...base, requestId: 'b', correlationId: 'x', dedup_key: 'k'}, true], ['an equal key', {...base, dedup_key: 'k'}, {...base, dedup_key: 'k', question: 'Which size?'}, false],
    ['the other form', base, old(base), true], ['no field for a red reason', base, bare, true],
    ['order of the names in a record', base, {...base, recommendation: {reversible: true, reason: 'It fits', answer: 'Blue'}}, true],
    ['spaces and line ends', base, {...base, question: ' Which\r\n  colour? ', options: [{option: 'Blue ', consequence: 'It\nfits'}, OPTIONS[1]], recommendation: {...ADVICE, reason: 'It  fits'}, sourcesChecked: [{...base.sourcesChecked[0], finding: 'silent\n'}]}, true],
    ['case of the words', base, {...base, question: 'which colour?'}, false], ['case of an option', base, {...base, options: [{option: 'blue', consequence: 'It fits'}, OPTIONS[1]]}, false], ['case of the recommendation', base, {...base, recommendation: {...ADVICE, reason: 'it fits'}}, false],
    ['another source', base, {...base, sourcesChecked: [{source: 'plan', state: 'read', finding: 'silent'}]}, false], ['one source more', base, {...base, sourcesChecked: [...base.sourcesChecked, {source: 'plan', state: 'read', finding: 'silent'}]}, false],
    ['another finding', base, {...base, sourcesChecked: [{...base.sourcesChecked[0], finding: 'it says blue'}]}, false], ['item', base, {...base, item: 'other'}, false], ['area', base, {...base, area: 'other'}, false],
    ['words', base, {...base, question: 'Which size?'}, false], ['kind', base, {...base, kind: 'preference'}, false],
    ['order of the options', base, {...base, options: [...OPTIONS].reverse()}, false], ['one option more', base, {...base, options: [...OPTIONS, {option: 'Green', consequence: 'It calms'}]}, false],
    ['a consequence', base, {...base, options: [OPTIONS[0], {option: 'Red', consequence: 'It warns'}]}, false],
    ['the answer advised', base, {...base, recommendation: {...ADVICE, answer: 'Red'}}, false], ['the reason advised', base, {...base, recommendation: {...ADVICE, reason: 'It calms'}}, false],
    ['no recommendation', base, {...base, recommendation: null}, false],
    ['one red reason', base, {...base, redReason: 'money'}, false], ['two equal red reasons', {...base, redReason: 'money'}, {...base, redReason: 'money'}, false],
    ['red reason in both forms', {...base, redReason: 'money'}, old({...base, redReason: 'money'}), false],
  ]) same([sameQuestion(a, b), sameQuestion(b, a)], [equal, equal], name);
});

test('`question`: other options, another recommendation or other sources carry no answer; the whole same question does', t => {
  const SOURCES = [{source: 'plan', state: 'read', finding: 'silent'}];
  for (const [name, more, linked] of [
    ['options', {options: [OPTIONS[0], {option: 'Green', consequence: 'It calms'}]}, false],
    ['recommendation', {recommendation: {...ADVICE, answer: 'Red'}}, false],
    ['sources', {sourcesChecked: SOURCES}, false],
    ['case', {question: 'WHICH colour?'}, false],
    ['nothing but spaces', {question: 'Which  colour? '}, true],
  ]) for (const answeredFirst of [false, true]) {
    const p = project(t), up = (from, id, extra) => p.pass(p.run(from, 'ask', asked(id, {...WORDS, ...extra})), TOP), why = `${name}, ${answeredFirst ? 'answered' : 'open'}`;
    const first = up(WRITER, 'q1');
    if (answeredFirst) p.mine(TOP, first);
    const second = up(SECOND, 'q2', more);
    if (!linked) { same([second.state, second.linkedTo], ['needs-judgment', null], why); continue; }
    if (answeredFirst) same([second.state, second.messages[0].card.answer.text], ['answered', 'On Monday.'], why);
    else same([second.state, second.linkedTo], ['linked', 'q1'], why);
  }
});
