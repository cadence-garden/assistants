'use strict';
// Every time that a person or an assistant gives is an ISO date, or a date with a time. A text in which the
// computer merely finds a date, such as `chat 5`, is none.
const test = require('node:test');
const assert = require('node:assert/strict');
const {needBase, garden, now, words, ownWords, attempt, short} = require('./person-matter-world.cjs');

const WRONG = ['chat 5', 'yesterday', 'Dec 31 2026', '5', '2026-13-45'];
const RIGHT = ['2026-12-31', '2026-12-31T10:00Z', '2026-12-31T10:00:00.000Z', '2026-12-31T10:00+02:00', '2026-12-31T10:00:00-05:00'];
const confirm = (g, requestId, confirmedAt) => attempt(() => g.api.confirmQueued({project: g.project, requestId, receiver: 'Writer', assignment: 'chat/' + requestId, confirmedAt, evidence: 'message 1'}));
const hand = (g, requestId) => {
  const ticket = {requestId, correlationId: requestId, caller: 'Gardener', outcome: 'Write the page', criteria: ['Done'], scope: 'docs/', authority: 'Write docs/', returnRoute: 'chat/lead', recipient: 'Writer', parentAddress: 'chat/lead', chainOfCommand: g.api.CHAIN_OF_COMMAND};
  const r = g.api.delegateTask({project: g.project, ticket}); assert.equal(r.ok, true, short(r));
};

test('the time of a confirmation and of an event: the ISO forms pass', {skip: needBase}, async t => {
  const g = await garden(t, {tasks: []});
  for (const [n, at] of RIGHT.entries()) {
    hand(g, `t${n}`);
    const queued = confirm(g, `t${n}`, at); assert.equal(queued.ok, true, `${at}: ${short(queued)}`);
    const event = g.plain(`t${n}`, 'q', 'What is the size?', {at}); assert.equal(event.ok, true, `${at}: ${short(event)}`);
  }
});

test('a text that is no ISO time is refused wherever a time is given, and nothing is saved', {skip: needBase}, async t => {
  const g = await garden(t, {tasks: ['a', 'b', 'c']}), {project, api} = g;
  hand(g, 'new'); g.asked('a', 'q', {red: null}); g.asked('b', 'q', {red: 'release', item: 'shop', question: 'May the shop open?'}); g.asked('c', 'q', {red: 'money', item: 'bill', question: 'May we pay the bill?'}); g.chat('c', 'q');
  const PLACES = {
    'confirmedAt of a confirmation': at => confirm(g, 'new', at),
    'at of an event': at => g.plain('a', 'e', 'What is the size?', {at}),
    'at of an answer': at => g.short('a', 'q', {at}),
    'answered_at of an answer': at => g.full('a', 'q', {answered_at: at}),
    'answered_at of the person': at => g.person('c', 'q', {answered_at: at}),
    'at of a question to the person': at => attempt(() => api.escalateToHuman({project, requestId: 'b', question: 'q', at, askedInChat: 'May the page go out?'})),
    'at of a closed card': at => attempt(() => api.closeQuestionCard({project, requestId: 'a', question: 'q', state: 'closed-unanswered', reason: 'not needed', at})),
    'at of an asking on a card': at => g.ask('a', 'e2', {red: 'release', item: 'page-7b', asked_in_chat: {words: 'May it?', at}}),
  };
  const wrong = [];
  for (const [place, call] of Object.entries(PLACES)) for (const at of WRONG) {
    const before = g.bytes(), r = call(at);
    if (r.ok !== false || r.status === 'threw' || g.bytes() !== before) { wrong.push([place, at, r.status, r.message]); break; }
  }
  assert.deepEqual(wrong, []);
  const right = g.full('a', 'q', {answered_at: now()}); assert.equal(right.ok, true, `the same answer with a right time is taken: ${short(right)}`);
});
