'use strict';
// The one check for every repository with program blocks: does each block answer a wrong call through the handler of its
// language, and does its own example pass? A package names its programs in blocks.json, at its root:
//   {"blocks": [{"program": "scripts/a.py", "language": "python", "description": "scripts/a.block.json", "call": ["<operation>", "<input>"]}],
//    "others": {"hooks/": "a guard: its refusal has a form of its own"}}
// `language` is node, python or shell. `call` holds the words after the program, `<stdin>` if the input comes there;
// `calls` has other words for single operations.
// `others` names every other program of the package, or a folder, with the reason why it is no block.
// Only wrong inputs are sent, in an empty temporary folder (or `cwd`), so no block gets to its work. The input lies in
// that folder and is named from there: some programs take only a file of their own project.
//   const {checkBlocks} = require('@cadence-garden/assistant-base/block-check');
//   checkBlocks('<package folder>')  ->  {ok, checked: [...], faults: [{program, says}]}
// The same in a shell: cadence-assistant-base block verify <package folder>
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const {isDeepStrictEqual: same} = require('node:util');
const {describe, CASES} = require('./block.cjs');

const BIN = path.join(__dirname, '../../bin/cadence-assistant-base.cjs');
const START = {node: program => [process.execPath, program], python: program => [process.execPath, BIN, 'python', program], shell: program => ['sh', program]};
const PLACES = ['<input>', '<stdin>'];
const record = v => v !== null && typeof v === 'object' && !Array.isArray(v);

// What is started by itself: a command of package.json, a script of a shell, or a file that says so.
function programsOf(root) {
  const found = [], bin = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).bin ?? {};
  const commands = Object.values(typeof bin === 'string' ? {bin} : bin).map(one => path.posix.normalize(one));
  const walk = dir => {
    for (const one of fs.readdirSync(path.join(root, dir), {withFileTypes: true})) {
      const file = path.posix.join(dir, one.name);
      if (one.isDirectory()) { if (!['node_modules', '.git', 'tests', '__pycache__'].includes(one.name)) walk(file); continue; }
      if (!/\.(py|sh|ps1|cjs|mjs|js)$/.test(one.name)) continue;
      if (commands.includes(file) || /\.(sh|ps1)$/.test(file) || /^#!|require\.main === module|^if __name__ == ['"]__main__['"]/m.test(fs.readFileSync(path.join(root, file), 'utf8'))) found.push(file);
    }
  };
  walk('');
  return found.sort();
}

// What is wrong with the form of an answer, or null.
function formOf(answer, example) {
  if (!record(answer) || answer.ok !== false) return 'the answer has no "ok": false';
  if (typeof answer.error !== 'string' || !answer.error) return 'the answer has no "error" in words';
  if (!CASES.includes(answer.case) || typeof answer.next !== 'string' || !answer.next) return 'the answer has no "case" and "next": what it is, and what to do now';
  if (!Array.isArray(answer.faults) || !answer.faults.length) return 'the answer has no "faults"';
  if (answer.faults.some(one => !record(one) || !['field', 'kind', 'found', 'expected'].every(name => Object.hasOwn(one, name)) || typeof one.expected !== 'string')) return 'a fault needs field, kind, found and expected';
  return same(answer.example, example) ? null : 'the answer does not show the example of the description';
}

function checkBlocks(folder, {cwd = null} = {}) {
  const root = path.resolve(folder), faults = [], checked = [], wrong = (program, says) => { faults.push({program, says}); };
  let list;
  try { list = JSON.parse(fs.readFileSync(path.join(root, 'blocks.json'), 'utf8')); } catch (error) { wrong('blocks.json', `cannot be read: ${error.code ?? 'no JSON'}`); return {ok: false, checked, faults}; }
  const {blocks = [], others = {}} = list, named = program => blocks.some(one => one.program === program) || Object.keys(others).some(one => one === program || (one.endsWith('/') && program.startsWith(one)));
  for (const program of programsOf(root)) if (!named(program)) wrong(program, 'stands neither under blocks nor under others in blocks.json');
  for (const [one, why] of Object.entries(others)) {
    if (typeof why !== 'string' || !why.trim()) wrong(one, 'needs the reason why it is no block');
    if (!fs.existsSync(path.join(root, one))) wrong(one, 'is named in blocks.json and does not exist');
  }
  const dir = cwd ?? fs.mkdtempSync(path.join(os.tmpdir(), 'cadence-blocks-')), file = `cadence-block-input-${process.pid}.json`, input = path.join(dir, file);
  try {
    for (const {program, language, description, call = [], calls = {}} of blocks) {
      let block;
      if (!Object.hasOwn(START, language)) { wrong(program, `language: one of ${Object.keys(START).join(', ')}`); continue; }
      if (!fs.existsSync(path.join(root, program))) { wrong(program, 'does not exist'); continue; }
      try { block = describe(path.join(root, description)); } catch (error) { wrong(program, error.message); continue; }
      for (const operation of block.operations) {
        if (block.example(operation) === null) continue; // an operation without an input
        const words = calls[operation] ?? call, name = `${program} ${words.filter(one => !PLACES.includes(one)).join(' ').replace('<operation>', operation)}`.trim();
        if (!words.some(one => PLACES.includes(one))) { wrong(name, 'its call has no place for <input>'); continue; }
        const empty = block.check(operation, {});
        for (const [says, text, needed] of [['a file that is no JSON', '{', []], ...(empty.length ? [['an empty record', '{}', empty]] : [])]) {
          fs.writeFileSync(input, text);
          const [command, ...args] = [...START[language](path.join(root, program)), ...words.filter(one => one !== '<stdin>').map(one => one.replace('<operation>', operation).replace('<input>', file))];
          const {status, stdout, error} = spawnSync(command, args, {cwd: dir, input: words.includes('<stdin>') ? text : '', encoding: 'utf8', windowsHide: true, timeout: 60_000});
          if (error) { wrong(name, `cannot be started: ${error.code}`); break; }
          let answer = null;
          try { answer = JSON.parse(stdout); } catch { wrong(name, `${says}: the answer is no JSON`); continue; }
          const form = formOf(answer, block.example(operation)), silent = form === null ? needed.filter(one => !answer.faults.some(({field, kind}) => field === one.field && kind === one.kind)) : [];
          if (form) wrong(name, `${says}: ${form}`);
          else if (silent.length) wrong(name, `${says}: the answer does not name ${silent.map(one => one.field).join(', ')}`);
          else if (status === 0) wrong(name, `${says}: the exit code is 0`);
        }
        checked.push(name);
      }
    }
  } finally {
    fs.rmSync(input, {force: true});
    if (cwd === null) fs.rmSync(dir, {recursive: true, force: true});
  }
  return {ok: faults.length === 0, checked, faults};
}

module.exports = {checkBlocks};
