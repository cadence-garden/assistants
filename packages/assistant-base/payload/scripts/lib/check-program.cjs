'use strict';
// A file of checks as a program: {"check": "<name>", "input": {...}} comes on stdin, the result goes to stdout. A wrong call
// says on stderr what it always said, and on stdout the same in the form of every block (lib/block).
const fs = require('node:fs');
const path = require('node:path');
const { describe } = require('../../../lib/block/block.cjs');

function runChecks(file, checks) {
  const block = describe(path.join(path.dirname(file), path.basename(file, '.cjs') + '.block.json'));
  const stop = (words, refusal) => { process.stderr.write(words + '\n'); process.stdout.write(JSON.stringify(refusal) + '\n'); process.exitCode = 1; };
  let request;
  try { request = JSON.parse(fs.readFileSync(0, 'utf8')); }
  catch (e) { stop(e.message, block.refusal('check', [{ field: '(stdin)', kind: 'type', found: 'no JSON', expected: 'one JSON record' }])); return; }
  try {
    if (!Object.hasOwn(checks, request.check)) throw new Error('Unknown check');
    process.stdout.write(JSON.stringify(checks[request.check](request.input)) + '\n');
  } catch (e) {
    const faults = block.check('check', request);
    stop(e.message, faults.length ? block.refusal('check', faults) : block.state('check', e.message, { field: 'input', input: request }));
  }
}
module.exports = { runChecks };
