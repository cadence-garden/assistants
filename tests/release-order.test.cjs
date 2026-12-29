'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const {order, read} = require('../scripts/release-order.cjs');
const pack = (name, peers = [], dependencies = []) => ({name, version: '1.0.0', peerDependencies: Object.fromEntries(peers.map(p => [p, '^1.0.0'])), dependencies: Object.fromEntries(dependencies.map(p => [p, '1.0.0']))});

test('every package comes after its peers and dependencies', () => {
  const packages = read([path.resolve(__dirname, '../packages')]), names = order(packages).map(p => p.name);
  assert.equal(names.length, packages.length);
  assert.equal(names[0], '@cadence-garden/assistant-base');
  for (const p of packages) for (const need of Object.keys({...p.dependencies, ...p.peerDependencies})) if (names.includes(need)) assert(names.indexOf(need) < names.indexOf(p.name), p.name + ' before ' + need);
});
test('the order follows from the packages, whatever order they are read in', () => {
  const packages = [pack('d', ['b'], ['c']), pack('b', ['a']), pack('c', ['a', 'outside']), pack('a')];
  for (const list of [packages, [...packages].reverse()]) assert.deepEqual(order(list).map(p => p.name), ['a', 'b', 'c', 'd']);
});
test('a circle is refused by name', () => {
  assert.throws(() => order([pack('a'), pack('b', ['a', 'd']), pack('c', ['b']), pack('d', [], ['c'])]), {message: 'These packages need each other in a circle, so none of them can be released first: b -> d -> c -> b'});
});
