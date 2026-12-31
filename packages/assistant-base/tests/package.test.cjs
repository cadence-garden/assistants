'use strict';
const test = require('node:test');
const assert = require('node:assert');
test('base and tool roles compose and verify', () => {
  const base = require('..');
  assert.strictEqual(base.verify().valid, true);
  assert.deepStrictEqual(base.roles().map(r => r.id), ['base-assistant']);
  const tools = require('../toolshed');
  assert.strictEqual(tools.verify().valid, true);
  assert.deepStrictEqual(tools.roles().map(r => r.id).filter(id => id !== 'base-assistant').sort(), ['documentation-maintainer', 'evidence-judge', 'source-reader']);
});
test('authoring is not part of the public runtime', () => {
  assert.strictEqual(require('..').agentCreate, undefined);
});
