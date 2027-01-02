#!/usr/bin/env node
'use strict';
process.stdout.on('error', error => { if (error.code === 'EPIPE') process.exit(0); throw error; });
const [command = 'info', value, ...flags] = process.argv.slice(2);
const print = result => console.log(typeof result === 'string' ? result : JSON.stringify(result, null, 2));
const COMMANDS = 'info, path <resource>, verify, capabilities, context <id>, patterns, ticket-check <card.json> <ticket.md>, size-check <context-map.json> [root], question <operation> [<file.json>] --station <address>, inbox | helper | effect <operation> [<file.json>] [--station <address>] [--sender <address>] [--order <requestId>], release <adopt | which> <file.json>, publish <prepare | result | withdraw | status> [<file.json>] [--station <address>] [--sender <address>], python [<script.py> [args...]], block <check | template | example | failed> <description.json> <operation> [<file.json>]';
if (command === 'python') {
  // python: which interpreter the package's scripts use (exit 1 when none fits);
  // python <script.py> [args...]: runs the script with it and returns its exit status.
  const py = require('../lib/python-runtime.cjs');
  if (value === undefined) { const found = py.findPython(); print(found); if (!found.ok) process.exitCode = 1; }
  else process.exitCode = py.runPython(value, flags);
} else if (['question', 'inbox', 'helper', 'effect', 'release', 'publish'].includes(command)) {
  // question, inbox, helper, effect, release, publish <operation> [<file.json>] [--station <address>] ...: units/command, which prints one JSON and sets the exit status itself.
  import('../units/command/index.mjs').catch(error => { print(require('../lib/block/block.cjs').answer(`the command ${command} cannot be loaded (${error.code ?? error.constructor.name})`, [{field: null, kind: 'state', found: null, expected: 'an installed package that is complete'}], null, 'failed')); process.exitCode = 1; });
} else if (command === 'block') {
  // block: the handler of lib/block for a script of any shell. `check` prints {"ok": true} or the refusal, with exit code 1.
  // `failed [again]`: the answer for a script that failed for a reason of its own; `again` if one more call may help.
  // `verify <package folder>`: whether every program block of a package answers through it (lib/block/check.cjs).
  const [from, operation, file, ...more] = flags, right = 'cadence-assistant-base block check <description.json> <operation> <file.json>';
  if (value === 'verify') {
    const {checkBlocks} = require('../lib/block/check.cjs'), result = checkBlocks(from ?? process.cwd());
    print(result); if (!result.ok) process.exitCode = 1;
  } else try {
    if (!['check', 'template', 'example', 'failed'].includes(value) || !operation || more.length || (value === 'check' ? file === undefined : value === 'failed' ? ![undefined, 'again'].includes(file) : file !== undefined)) throw Error('The right form: ' + right + '; template and example take no file; failed takes only the word again.');
    const block = require('../lib/block/block.cjs').describe(from);
    if (!block.operations.includes(operation)) throw Error(`${block.name}: no operation ${operation}; there are ${block.operations.join(', ')}.`);
    if (value === 'failed') { print(block.state(null, `${block.name} ${operation}: the program failed`, {case: 'failed', again: file === 'again'})); process.exitCode = 1; return; }
    const {input, faults = value === 'check' ? block.check(operation, input) : []} = value === 'check' ? block.read(file) : {};
    print(faults.length ? block.refusal(operation, faults) : value === 'check' ? {ok: true} : block[value](operation));
    if (faults.length) process.exitCode = 1;
  } catch (error) {
    // A plain Error says what is wrong with the call; any other one comes from reading the description.
    const {answer, show} = require('../lib/block/block.cjs'), words = error.constructor === Error && !error.code ? error.message : `the description ${show(String(from))} cannot be read as JSON`;
    print(answer(words, [{field: null, kind: 'state', found: null, expected: words}])); process.exitCode = 1; }
} else if (command === 'ticket-check') {
  // ticket-check <card.json> <ticket.md>: card gate; exit 0 ok, 1 missing field, 2 path out of scope.
  const fs = require('node:fs'), block = require('../lib/block/block.cjs').describe(require('node:path').join(__dirname, '../lib/ticket-check.block.json'));
  try {
    const {ticketCheck, cardRefusal} = require('../lib/ticket-check.cjs'), {input, faults = []} = block.read(value), [ticket] = flags;
    if (!faults.length && fs.readFileSync(value, 'utf8').startsWith('\ufeff')) faults.push({field: '(file)', kind: 'type', found: 'a file that begins with a byte order mark', expected: 'the same file without this mark'});
    let text = null;
    try { text = fs.readFileSync(ticket, 'utf8'); } catch { faults.push({field: '(ticket)', kind: ticket === undefined ? 'missing' : 'value', found: ticket === undefined ? 'nothing' : JSON.stringify(ticket), expected: 'the path of a ticket.md that can be read, as the second word'}); }
    if (faults.length) { print(block.refusal('check', faults)); process.exitCode = 1; }
    else { const result = ticketCheck(input, text); print(result.ok ? result : cardRefusal(input, text, result)); process.exitCode = result.exit; }
  } catch (error) { print(error.constructor === Error && !error.code ? block.state('check', error.message) : block.failed('check', error)); process.exitCode = 1; }
} else if (command === 'size-check') {
  // size-check <context-map.json> [root]: core and module bytes against their budgets; exit 1 on overrun.
  try { const result = require('../lib/ticket-check.cjs').sizeCheck(flags[0] || process.cwd(), value); print(result); if (!result.ok) process.exitCode = 1; }
  catch (error) { print({ok: false, error: error.message}); process.exitCode = 1; }
} else try {
  const plant = require('../index.cjs');
  const result = command === 'path' ? plant.resource(value) : command === 'verify' ? plant.verify() : command === 'capabilities' ? plant.capabilities() : command === 'context' ? plant.context(value) : command === 'info' ? plant.manifest() : command === 'patterns' ? plant.patterns() : null;
  if (result === null) throw Error('Commands: ' + COMMANDS);
  print(result);
  if (command === 'verify' && !result.valid) process.exitCode = 1;
} catch (error) { console.error(error.message); process.exitCode = 1; }
