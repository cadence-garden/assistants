'use strict';
// Two askers with IDs of their own: an answer to one closes the other only where the whole question is the
// same. An equal key on the card proves nothing. And a used ID never takes in another question.
const test = require('node:test');
const assert = require('node:assert/strict');
const {needBase, garden, short} = require('./person-matter-world.cjs');

const KEY = {red: null, dedup_key: 'one-key'};
const OPTIONS = [{option: 'Yes', consequence: 'It is on the site'}, {option: 'Later', consequence: 'It waits a week'}];
const ADVICE = {answer: 'No', reason: 'The page is not ready', reversible: true};
const OTHER = {
  'other words': {question: 'May I print?'}, 'the words in another case': {question: 'MAY I publish?'},
  'other options': {options: OPTIONS}, 'another recommendation': {recommendation: ADVICE},
  'the recommendation in another case': {recommendation: {answer: 'Yes', reason: 'the page is ready', reversible: true}},
};
const SOURCES = {sources_checked: [{source: 'handoff', state: 'read', finding: 'silent'}, {source: 'plan', state: 'read', finding: 'silent'}]};

for (const [name, more] of Object.entries({...OTHER, 'other sources': SOURCES})) test(`an equal key with ${name}: the two are not joined, and each needs its own answer`, {skip: needBase}, async t => {
  for (const first of ['open', 'answered']) {
    const g = await garden(t); g.asked('a', 'q', KEY);
    if (first === 'answered') assert.equal(g.short('a', 'q').status, 'answer-relayed');
    const r = g.asked('b', 'q', {...KEY, ...more});
    assert.notEqual(r.status, 'linked', first);
    assert.equal(g.open('b', 'q'), true, `${first}: ${short(r)}`);
    if (first === 'open') { assert.equal(g.short('a', 'q').status, 'answer-relayed'); assert.equal(g.open('b', 'q'), true, 'the answer to the first stays there'); }
  }
});

test('the same question with other spaces is joined, also under another key', {skip: needBase}, async t => {
  for (const more of [{}, {question: ' May  I\npublish? '}, {dedup_key: 'another-key'}]) {
    const g = await garden(t); g.asked('a', 'q', KEY);
    const r = g.asked('b', 'q', {...KEY, ...more});
    assert.equal(r.status, 'linked', `${JSON.stringify(more)}: ${short(r)}`);
  }
});

for (const [name, more] of Object.entries(OTHER)) test(`a used ID with ${name} is refused, and nothing is saved`, {skip: needBase}, async t => {
  const g = await garden(t); g.asked('a', 'q', KEY);
  const before = g.bytes(), again = {...g.card('a', 'q', KEY), ...more};
  for (const [id, where] of [['q', 'the ID of the event'], ['q2', 'the ID on the card']]) {
    const r = g.ask('a', id, again);
    assert.equal(r.ok, false, `${where}: ${short(r)}`);
    assert.notEqual(r.status, 'threw', short(r));
    assert.equal(g.bytes(), before, where);
  }
});
