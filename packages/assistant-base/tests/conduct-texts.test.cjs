'use strict';
// Two rules for every assistant that only a text holds: which flag three hard cases take, and what
// happens to the temporary files of a piece of work.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const read = file => fs.readFileSync(path.resolve(__dirname, '..', 'payload', file), 'utf8');

test('the standard names the flag for three hard cases, each with an example', () => {
  const section = read('docs/process/standards/agent-communication.md').split(/^## /m).find(one => one.startsWith('Flag'));
  assert.ok(section, 'there is a section about the flag');
  const rows = section.split('\n').filter(line => line.startsWith('|'));
  const CASES = [
    ['the last piece, and the list is empty', /last piece/i, /list is empty/i, [/`default`/, /Callback/, /`tasks`[^|]*(only|nothing else)/i], 'default'],
    ['news that somebody waits for', /waits? for/i, /news/i, [/`default`/, /never `status`/i], 'default'],
    ['a defect that did harm and is mended', /mended/i, /harm/i, [/`stop`/, /may have used/i, /in doubt/i], 'stop'],
  ];
  for (const [name, one, two, parts, flag] of CASES) {
    const row = rows.find(line => one.test(line) && two.test(line));
    assert.ok(row, `${name}: no row about it`);
    for (const part of parts) assert.match(row, part, name);
    const example = row.split('|').map(cell => cell.trim()).filter(Boolean).at(-1);
    assert.ok(example.includes(`\`${flag}\``), `${name}: the example names its flag: ${example}`);
  }
});

const CORE = 'instructions/assistant-core.md';
const RULE = [/remove your own temporary files/i, /doubtful ones stay|in doubt[^.;]*stays?/i, /remove a link as a link|link[^.;]*never what it points to/i];

test('the core holds the rule about temporary files, and every role that is loaded carries it', t => {
  const plain = text => text.replace(/\s+/g, ' ');
  for (const part of RULE) assert.match(plain(read(CORE)), part);
  const consumer = fs.mkdtempSync(path.join(os.tmpdir(), 'conduct-texts-'));
  t.after(() => fs.rmSync(consumer, {recursive: true, force: true}));
  const tools = require('../toolshed/index.cjs'), roles = tools.roles();
  assert.ok(roles.length);
  for (const {id} of roles) {
    const core = tools.resolveRole({consumer, roleId: id}).resources.find(r => r.path === CORE);
    assert.ok(core, `${id} gets the core`);
    for (const part of RULE) assert.match(plain(fs.readFileSync(core.absolute, 'utf8')), part, id);
  }
});
