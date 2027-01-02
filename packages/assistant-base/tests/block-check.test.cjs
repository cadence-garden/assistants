'use strict';
// The one check for every repository with program blocks: this package passes it, and a small package with one
// fault of each kind does not, with the program named.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const {findPython} = require('../lib/python-runtime.cjs');

const ROOT = path.join(__dirname, '..'), BIN = path.join(ROOT, 'bin', 'cadence-assistant-base.cjs'), LIB = path.join(ROOT, 'lib', 'block');
const {checkBlocks} = require('../lib/block/check.cjs');
const noPython = t => { if (findPython().ok) return false; assert(!process.env.CI, 'on CI Python with PyYAML has to be there'); t.skip('no Python with PyYAML here'); return true; };
const TEMP = ['TMPDIR', 'TEMP', 'TMP'];

function folder(t) { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'check-')); t.after(() => fs.rmSync(dir, {recursive: true, force: true})); return dir; }
const write = (root, name, content) => { const file = path.join(root, name); fs.mkdirSync(path.dirname(file), {recursive: true}); fs.writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content)); };
const command = (dir, temp) => spawnSync(process.execPath, [BIN, 'block', 'verify', dir], {encoding: 'utf8', windowsHide: true, env: {...process.env, ...Object.fromEntries(TEMP.map(name => [name, temp]))}});

test('the package itself passes, by the command and by its export, and nothing stays in the temporary folder', t => {
  assert.equal(require('../package.json').exports['./block-check'], './lib/block/check.cjs');
  if (noPython(t)) return;
  const temp = folder(t), {status, stdout, stderr} = command(ROOT, temp);
  assert.equal(status, 0, stdout + stderr);
  const answer = JSON.parse(stdout);
  assert.deepEqual([answer.ok, answer.faults], [true, []]);
  assert(answer.checked.length >= 12, 'fewer checked blocks than blocks.json lists');
  assert.deepEqual(fs.readdirSync(temp), []);
});

const EXAMPLE = {name: 'a'};
const description = (example = EXAMPLE) => ({block: 'demo', operations: {do: {about: 'Does.', example, input: {type: 'object', required: ['name'], properties: {name: {type: 'string', format: 'id'}}}}}});
// A right block: the file (or, with `stdin`, what comes there) through the handler.
const NODE = read => `#!/usr/bin/env node
'use strict';
const block = require(${JSON.stringify(path.join(LIB, 'block.cjs'))}).describe(require('node:path').join(__dirname, 'demo.block.json'));
const {input, faults = block.check('do', input)} = ${read};
if (faults.length) { console.log(JSON.stringify(block.refusal('do', faults))); process.exitCode = 1; }
`;
const STDIN = `(() => { try { return {input: JSON.parse(require('node:fs').readFileSync(0, 'utf8'))}; } catch { return {faults: [{field: '(stdin)', kind: 'type', found: 'no JSON', expected: 'one JSON record'}]}; } })()`;
const PYTHON = `import sys
from pathlib import Path
sys.path.append(${JSON.stringify(LIB)})
from cadence_block import describe
BLOCK = describe(Path(__file__).with_name('demo.block.json'))
if __name__ == '__main__':
    got = BLOCK.read(sys.argv[1])
    faults = got.get('faults') or BLOCK.check('do', got['input'])
    sys.exit(BLOCK.stop(BLOCK.refusal('do', faults)) if faults else 0)
`;
// One program that answers in a wrong form, by its first word.
const BAD = `#!/usr/bin/env node
const mode = process.argv[2];
const fault = {field: 'name', kind: 'missing', found: 'nothing', expected: 'a name'};
const right = {ok: false, error: 'wrong', case: 'input', next: 'Correct it.', faults: [fault], example: {name: 'a'}};
const {case: kind, ...nocase} = right, {next, ...nonext} = right;
const answers = {
  'nocase': nocase,
  'nonext': nonext,
  'nofaults': {...right, faults: undefined},
  'noexpected': {...right, faults: [{field: 'name', kind: 'missing', found: 'nothing'}]},
  'example': {...right, example: {name: 'b'}},
  'silent': {...right, faults: [{...fault, field: '(file)', kind: 'type'}]},
  'zero': right,
};
console.log(mode === 'plain' ? 'Usage: give a file' : JSON.stringify(answers[mode]));
if (mode !== 'zero') process.exitCode = 1;
`;
// [mode, what the check says about it]
const FORMS = [
  ['plain', /no JSON/], ['nocase', /"case" and "next"/], ['nonext', /"case" and "next"/], ['nofaults', /no "faults"/], ['noexpected', /needs field, kind, found and expected/],
  ['example', /does not show the example/], ['silent', /does not name name/], ['zero', /exit code is 0/],
];
const entry = (program, language = 'node', more = {}) => ({program, language, description: 'demo.block.json', call: ['<input>'], ...more});

test('a small package: each fault names its program, right blocks in Node.js, Python and on stdin pass', t => {
  if (noPython(t)) return;
  const root = folder(t), temp = folder(t);
  write(root, 'package.json', {name: 'demo', bin: {demo: './tool.js'}});
  write(root, 'demo.block.json', description());
  write(root, 'broken.block.json', description({name: 'Not An ID'}));
  write(root, 'right.cjs', NODE('block.read(process.argv[2])'));
  write(root, 'stdin.cjs', NODE(STDIN));
  write(root, 'right.py', PYTHON);
  write(root, 'bad.cjs', BAD);
  for (const name of ['wrongexample.cjs', 'unknown.cjs']) write(root, name, NODE('block.read(process.argv[2])'));
  // Programs that stand in no list: a command of package.json, and files that are started by themselves.
  write(root, 'tool.js', "'use strict';\n");
  write(root, 'stray.cjs', '#!/usr/bin/env node\n');
  write(root, 'deep/main.mjs', 'if (require.main === module) {}\n');
  write(root, 'stray.py', "if __name__ == '__main__':\n    pass\n");
  write(root, 'stray.sh', 'echo\n');
  // Not asked for: tests and plain modules.
  write(root, 'tests/helper.cjs', '#!/usr/bin/env node\n');
  write(root, 'module.cjs', "'use strict';\nmodule.exports = {};\n");
  write(root, 'module.py', 'VALUE = 1\n');
  write(root, 'listed.cjs', '#!/usr/bin/env node\n');
  write(root, 'unreasoned.cjs', '#!/usr/bin/env node\n');
  write(root, 'guards/one.cjs', '#!/usr/bin/env node\n');
  write(root, 'blocks.json', {
    blocks: [entry('right.cjs'), entry('stdin.cjs', 'node', {call: ['<stdin>']}), entry('right.py', 'python'),
      ...FORMS.map(([mode]) => entry('bad.cjs', 'node', {call: [mode, '<input>']})),
      entry('gone.cjs'), entry('wrongexample.cjs', 'node', {description: 'broken.block.json'}), entry('unknown.cjs', 'ruby')],
    others: {'guards/': 'a guard', 'listed.cjs': 'a build script', 'unreasoned.cjs': ' ', 'nothing.cjs': 'was removed'},
  });
  const before = TEMP.map(name => process.env[name]);
  for (const name of TEMP) process.env[name] = temp;
  let result;
  try { result = checkBlocks(root); } finally { TEMP.forEach((name, i) => { if (before[i] === undefined) delete process.env[name]; else process.env[name] = before[i]; }); }
  assert.equal(result.ok, false);
  const expected = [
    ...['tool.js', 'stray.cjs', 'deep/main.mjs', 'stray.py', 'stray.sh'].map(one => [one, /stands neither/]),
    ['unreasoned.cjs', /reason/], ['nothing.cjs', /does not exist/], ['gone.cjs', /does not exist/],
    ['wrongexample.cjs', /example does not pass/], ['unknown.cjs', /language/],
    ...FORMS.map(([mode, says]) => [`bad.cjs ${mode}`, says]),
  ];
  const said = JSON.stringify(result.faults, null, 1);
  for (const [program, says] of expected) assert(result.faults.some(one => one.program === program && says.test(one.says)), `${program} ${says}: ${said}`);
  assert.deepEqual([...new Set(result.faults.map(one => one.program))].sort(), expected.map(([program]) => program).sort(), said);
  for (const right of ['right.cjs', 'stdin.cjs', 'right.py']) assert(result.checked.includes(right), right);
  assert.deepEqual(fs.readdirSync(temp), []);
});

test('without blocks.json the check fails, and the command ends with 1', t => {
  const root = folder(t);
  write(root, 'package.json', {name: 'demo'});
  const {status, stdout} = command(root, folder(t)), answer = JSON.parse(stdout);
  assert.deepEqual([status, answer.ok, answer.faults.map(one => one.program)], [1, false, ['blocks.json']]);
});
