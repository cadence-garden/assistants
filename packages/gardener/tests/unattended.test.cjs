'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const load = () => import('../lib/unattended.mjs');
const garden = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'unattended-')));
const now = new Date('2026-12-14T03:00:00Z');

test('unattended is off unless the flag or the environment turns it on', async () => {
  const {unattendedState} = await load();
  assert.deepStrictEqual(unattendedState({env: {}}), {active: false});
  assert.deepStrictEqual(unattendedState({env: {CADENCE_UNATTENDED: '0'}}), {active: false});
  const env = unattendedState({env: {CADENCE_UNATTENDED: 'true'}, now});
  assert.deepStrictEqual([env.active, env.source, env.runId, env.report], [true, 'env', 'unattended-2026-12-14', '.cadence/runs/unattended-2026-12-14/parked.jsonl']);
  const flag = unattendedState({flag: true, runId: 'night-7', env: {}});
  assert.deepStrictEqual([flag.source, flag.runId], ['flag', 'night-7']);
  assert.match(flag.rule, /Never ask the person and never wait/);
  assert.match(flag.rule, /never a handoff to a person/);
  assert.throws(() => unattendedState({flag: true, runId: '../escape', env: {}}), /run ID/);
});

test('park records a question once and the report lists it; nothing asks', async () => {
  const {unattendedState, park, parkedReport} = await load();
  const root = garden(), state = unattendedState({flag: true, runId: 'night-1', env: {}});
  const first = park(root, state, {question: 'Monday or Tuesday?', owner: 'user', options: ['Monday', 'Tuesday'], at: '2026-12-14T03:00:00Z'});
  assert.deepStrictEqual([first.status, first.asked, first.writes], ['parked', false, ['.cadence/runs/night-1/parked.jsonl']]);
  const again = park(root, state, {question: 'Monday or Tuesday?', options: ['Monday', 'Tuesday']});
  assert.deepStrictEqual([again.status, again.writes], ['already-parked', []]);
  park(root, state, {question: 'Monday or Tuesday?', item: '#12'});
  const report = parkedReport(root, state);
  assert.strictEqual(report.count, 2);
  assert.deepStrictEqual(report.parked.map(p => p.item), [null, '#12']);
});

test('park refuses outside an unattended run, parked does not, and park returns an incomplete question unexecuted', async () => {
  const {unattendedState, park, parkedReport} = await load();
  const root = garden();
  assert.strictEqual(park(root, {active: false}, {question: 'x'}).status, 'not-unattended');
  assert.deepStrictEqual(parkedReport(root, {active: false}), {ok: true, count: 0, parked: [], writes: []});
  const state = unattendedState({flag: true, runId: 'night-2', env: {}});
  assert.deepStrictEqual(park(root, state, {}).missing, ['question']);
  assert.strictEqual(park(root, state, {question: 'x', options: [1]}).status, 'returned-unexecuted');
  assert.deepStrictEqual(fs.readdirSync(root), [], 'nothing written');
});

test('park keeps an optional reason with the question', async () => {
  const {unattendedState, park} = await load();
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'park-why-'));
  const state = unattendedState({flag: true, runId: 'why-1'});
  assert.strictEqual(park(root, state, {question: 'Which board?', why: ' only the owner knows '}).entry.why, 'only the owner knows');
  assert.strictEqual('why' in park(root, state, {question: 'Other?'}).entry, false);
});

test('outside of a run parked shows what is open in every run, and a question can be marked as answered', async () => {
  const {unattendedState, park, parkedReport, answerParked} = await load();
  const root = garden(), day = {active: false}, run = id => unattendedState({flag: true, runId: id, env: {}});
  const file = id => path.join(root, '.cadence', 'runs', id, 'parked.jsonl');
  const b = park(root, run('night-2'), {question: 'Second?', at: '2026-12-15T03:00:00Z'}).entry;
  const a = park(root, run('night-1'), {question: 'First?', at: '2026-12-14T03:00:00Z'}).entry;
  park(root, run('night-2'), {question: 'First?', at: '2026-12-15T04:00:00Z'});
  const open = options => parkedReport(root, day, options).parked.map(p => [p.runId, p.question]);
  assert.deepStrictEqual(open(), [['night-1', 'First?'], ['night-2', 'Second?'], ['night-2', 'First?']]);
  assert.deepStrictEqual(open({runId: 'night-1'}), [['night-1', 'First?']]);
  const before = fs.readFileSync(file('night-2'), 'utf8');
  assert.strictEqual(answerParked(root, run('night-2'), a.key).status, 'unattended');
  assert.deepStrictEqual(answerParked(root, day, 'nothing').open, [a.key, b.key, a.key]);
  assert.strictEqual(answerParked(root, day, true).status, 'returned-unexecuted');
  assert.strictEqual(fs.readFileSync(file('night-2'), 'utf8'), before, 'a refusal writes nothing');
  assert.strictEqual(answerParked(root, day, a.key).writes.length, 2);
  assert.ok(fs.readFileSync(file('night-2'), 'utf8').startsWith(before), 'a line is only added');
  assert.deepStrictEqual(open(), [['night-2', 'Second?']]);
  assert.strictEqual(answerParked(root, day, a.key).status, 'no-open-question');
  // Inside the run the report still has every question; the answered one says so.
  assert.deepStrictEqual(parkedReport(root, run('night-2')).parked.map(p => [p.question, p.answered]), [['Second?', undefined], ['First?', true]]);
  fs.appendFileSync(file('night-1'), '{"torn');
  assert.deepStrictEqual([parkedReport(root, day).unreadable, open()], [['.cadence/runs/night-1/parked.jsonl'], [['night-2', 'Second?']]]);
});
