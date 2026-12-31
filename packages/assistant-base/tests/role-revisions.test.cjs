'use strict';
// A role that pins a released Base Assistant must stay usable after an update: every sum that a release
// had is the current one, or it is listed among the prior ones.
const test = require('node:test'), assert = require('node:assert/strict');
const path = require('node:path'), {execFileSync} = require('node:child_process');
const root = path.join(__dirname, '..'), map = 'payload/agents/base-assistant/context-map.json';
const git = (...args) => {
  try { return execFileSync('git', args, {cwd: root, encoding: 'utf8', maxBuffer: 1 << 26, stdio: ['ignore', 'pipe', 'ignore']}).trim(); }
  catch { return null; }
};
const tags = git('tag', '--list', 'assistant-base-v*')?.split(/\s+/).filter(Boolean) ?? [];

test('every released revision of the role base-assistant is the current one or a listed prior one', {skip: tags.length ? false : 'no release tag in this checkout'}, () => {
  const {definition, priorRevisions} = require(path.join(root, map)).layer, known = [definition.revision, ...priorRevisions.map(p => p.revision)];
  const missing = new Map();
  for (const tag of tags) {
    const text = git('show', `${tag}:./${map}`);
    assert.ok(text, `${tag} has no ${map}: this test does not know where its revision stands`);
    const released = JSON.parse(text).layer.definition.revision;
    assert.match(String(released), /^sha256:[0-9a-f]{64}$/, tag);
    if (!known.includes(released)) missing.set(released, [...missing.get(released) ?? [], tag]);
  }
  assert.deepEqual([...missing].map(([revision, of]) => `add ${revision} (${of.join(', ')}) to layer.priorRevisions in ${map}`), []);
});
