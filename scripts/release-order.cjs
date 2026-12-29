'use strict';
// The order in which packages have to reach npm the first time: each one after every package it names as peer or
// dependency. It is derived from the package.json files; no list is kept anywhere.
// Usage: node scripts/release-order.cjs [<packages folder>]...   (default: packages/ of this repository;
// name packages/ of a second repository too for the order over both)
const fs = require('node:fs');
const path = require('node:path');

function needs(p) { return Object.keys({...p.dependencies, ...p.peerDependencies}); }
function read(folders) {
  return folders.flatMap(folder => fs.readdirSync(folder).map(name => path.join(folder, name, 'package.json')).filter(file => fs.existsSync(file)).map(file => JSON.parse(fs.readFileSync(file, 'utf8')))).filter(p => !p.private);
}
// Among packages that are ready, the one that more packages wait for goes first; then the alphabet.
function order(packages) {
  const byName = new Map(packages.map(p => [p.name, p]));
  const open = new Map(packages.map(p => [p.name, needs(p).filter(name => byName.has(name))]));
  const waiting = name => packages.filter(p => needs(p).includes(name)).length;
  const done = [];
  while (open.size) {
    const ready = [...open].filter(([, list]) => list.every(name => done.includes(name))).map(([name]) => name);
    if (!ready.length) throw Error('These packages need each other in a circle, so none of them can be released first: ' + circle(open));
    const next = ready.sort((a, b) => waiting(b) - waiting(a) || a.localeCompare(b))[0];
    done.push(next); open.delete(next);
  }
  return done.map(name => byName.get(name));
}
function circle(open) {
  const way = [[...open.keys()].sort()[0]];
  for (;;) {
    const next = open.get(way.at(-1)).find(name => open.has(name));
    if (way.includes(next)) return [...way.slice(way.indexOf(next)), next].join(' -> ');
    way.push(next);
  }
}
module.exports = {order, read};
if (require.main === module) {
  const folders = process.argv.slice(2);
  try {
    for (const [i, p] of order(read(folders.length ? folders : [path.resolve(__dirname, '../packages')])).entries()) {
      const peers = Object.entries(p.peerDependencies || {}).map(([name, range]) => name + ' ' + range).join(', ');
      console.log(`${i + 1}. ${p.name} ${p.version}${peers ? '   peers: ' + peers : ''}`);
    }
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
