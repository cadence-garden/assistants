'use strict';
// A role that only named roles may call says so in its catalog entry and on each of its modules.
const test = require('node:test');
const assert = require('node:assert');
const {selectProfile} = require('../lib/context-profile.cjs');
const tools = require('../toolshed');

test('no role of Assistant Base may be called only by others', () => {
  const {catalog} = selectProfile(tools, {profile: 'contextual'}).contextProfile;
  assert.deepStrictEqual([...tools.roles(), ...catalog].filter(m => m.callers), []);
});

test('invalid callers are refused', () => {
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
  const {createPackage} = require('../lib/resources.cjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'role-callers-'));
  try {
    fs.cpSync(path.join(__dirname, '..', 'toolshed'), dir, {recursive: true});
    const file = path.join(dir, 'package-manifest.json');
    for (const callers of [[], 'publisher', ['Not An Id'], [1]]) {
      const m = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'toolshed', 'package-manifest.json'), 'utf8'));
      m.roles.find(r => r.id === 'source-reader').callers = callers;
      fs.writeFileSync(file, JSON.stringify(m));
      assert.throws(() => createPackage({directory: dir, dependencies: [require('..')]}).roles(), /Invalid role callers: source-reader/, JSON.stringify(callers));
    }
  } finally { fs.rmSync(dir, {recursive: true, force: true}); }
});
