'use strict';
// The one definition of "the same question", for every program that links questions or uses an answer again.
// Two terms. The same MATTER: item, area and words; it carries only the mark "only the person decides", never an answer.
// The same QUESTION: item, area, words, kind, options, recommendation and the sources that were checked. Only this carries an
// answer from one question to another, and never where a person decides: their words hold for the question they were asked.
// Spaces and line ends make no difference, every other change does: one question too many is the smaller harm.
// Both forms of a card are read: `redReason` and `red_reason`. A key on a card proves nothing.
const {isDeepStrictEqual} = require('node:util');

const plainWords = v => String(v ?? '').toLowerCase().replace(/\s+/g, ' ').trim();
const redReason = q => q.redReason ?? q.red_reason ?? null;
const spaced = v => typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : Array.isArray(v) ? v.map(spaced) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([name, one]) => [name, spaced(one)])) : v ?? null;
const sameText = (a, b) => isDeepStrictEqual(spaced(a), spaced(b));
const asked = q => [...['item', 'area', 'question', 'kind', 'options', 'recommendation'].map(name => q[name]), q.sourcesChecked ?? q.sources_checked];

// The matter as one text, to sort many questions by it.
const matterKey = q => JSON.stringify(['item', 'area', 'question'].map(name => plainWords(q[name])));
const sameMatter = (a, b) => matterKey(a) === matterKey(b);
const sameQuestion = (a, b) => redReason(a) === null && redReason(b) === null && sameText(asked(a), asked(b));

module.exports = {plainWords, sameText, matterKey, sameMatter, sameQuestion};
