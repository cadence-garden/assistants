// The one check at the door of the six commands. What an input has to look like stands in blocks/<unit>.block.json; the
// handler of every block (lib/block) says all faults of it in one answer, before the unit does anything. The rules of the
// units stay as they are: what only a unit can know comes out through the same handler, in the same form.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import handler from '../../lib/block/block.cjs';

const HERE = path.dirname(fileURLToPath(import.meta.url)), { describe, answer, show, say, nameOf, FILE } = handler;
export const NAMES = ['question', 'inbox', 'helper', 'effect', 'release', 'publish'];
const OPTIONS = ['station', 'sender', 'order'];
const WITHOUT_FILE = ['question status', 'inbox status', 'helper status', 'effect report', 'publish status'];
// The option that a call needs, besides --station; the only one it may have.
const needed = (unit, operation) => ((unit === 'inbox' && operation === 'arrive') || (unit === 'publish' && operation === 'result') ? 'sender' : unit === 'effect' && operation !== 'order' ? 'order' : null);
const VALUES = { station: 'your own address', sender: 'the address that stands on the message', order: 'the request ID of the order' };

const fault = (field, kind, found, expected) => ({ field, kind, found, expected });
const stop = refusal => { throw Object.assign(new Error(refusal.error), { refusal }); };
const list = words => words.join(', ');

function rightCall(unit, operation) {
  const option = needed(unit, operation), noStation = unit === 'release' || operation === 'permission-entry';
  const file = operation === 'receive' ? '<place of the message>' : WITHOUT_FILE.includes(`${unit} ${operation}`) ? '[<file.json>]' : '<file.json>';
  return `cadence-assistant-base ${unit} ${operation} ${file}${noStation ? '' : ' --station <your address>'}${option ? ` --${option} <${option === 'order' ? 'requestId' : 'address'}>` : ''}`;
}

// The words of the call. Every fault of them comes out together; nothing of a wrong call is guessed or taken.
export function read(words) {
  const plain = [], options = {}, faults = [];
  let template = false;
  for (let i = 0; i < words.length; i += 1) {
    if (!words[i].startsWith('--')) { plain.push(words[i]); continue; }
    const name = words[i].slice(2), value = words[i + 1];
    if (name === 'template') { template = true; continue; }
    if (!OPTIONS.includes(name)) { 
      // `--name=value`: the value may be a key, so only the name comes back.
      const [before] = words[i].split('='), joined = before !== words[i];
      faults.push(fault(nameOf(before), 'unknown', nameOf(before), `one of ${list(OPTIONS.map(one => `--${one}`))}${joined ? ', with its value as the next word' : ''}`));
      if (!joined && value && !value.startsWith('--')) i += 1;
      continue;
    }
    if (!value || value.startsWith('--')) { faults.push(fault(words[i], 'missing', 'nothing', VALUES[name])); continue; }
    if (Object.hasOwn(options, name)) faults.push(fault(words[i], 'value', 'this option twice', 'one value'));
    options[name] = value;
    i += 1;
  }
  const [unit, operation = null, file = null, ...more] = plain;
  if (!NAMES.includes(unit)) stop(answer(`unknown unit ${unit === undefined ? '(none)' : say(unit)}; use one of ${list(NAMES)}`, [fault('(unit)', unit === undefined ? 'missing' : 'value', unit === undefined ? 'nothing' : show(unit), `one of ${list(NAMES)}`)]));
  const block = describe(path.join(HERE, 'blocks', `${unit}.block.json`));
  if (!block.operations.includes(operation)) stop(block.refusal(null, [fault('(operation)', operation === null ? 'missing' : 'value', operation === null ? 'nothing' : show(operation), `one of ${list(block.operations)}`), ...faults]));

  const option = needed(unit, operation), call = rightCall(unit, operation);
  for (const name of Object.keys(options)) if (name !== option && (name !== 'station' || unit === 'release')) faults.push(fault(`--${name}`, 'unknown', show(options[name]), `no such option for ${unit} ${operation}`));
  if (template) {
    if (operation === 'receive') faults.push(fault('--template', 'unknown', '--template', `no such option here: ${call}`));
    if (faults.length) stop(block.refusal(operation, faults));
    return { unit, operation, block, template };
  }
  if (more.length) faults.push(fault(FILE, 'value', `${more.length + 1} words`, `one file: ${call}`));
  if (option && !Object.hasOwn(options, option) && !faults.some(one => one.field === `--${option}`)) faults.push(fault(`--${option}`, 'missing', 'nothing', VALUES[option]));
  return { unit, operation, block, file, station: options.station ?? null, options, faults, tooMany: more.length > 0 };
}

// The input of the call, checked. `receive` brings a message instead, and the command itself looks at it.
export function inputOf({ unit, operation, block, file, faults, tooMany }, root) {
  if (operation === 'receive') {
    const place = file === null && !tooMany ? [fault(FILE, 'missing', 'nothing', `the place of a message: ${rightCall(unit, operation)}`)] : [];
    if (faults.length + place.length) stop(block.refusal(operation, [...faults, ...place]));
    return null;
  }
  let input = {}, found = [];
  if (!tooMany && (file !== null || !WITHOUT_FILE.includes(`${unit} ${operation}`))) {
    const read = block.read(file === null ? null : path.resolve(root, file));
    // The place as the caller wrote it, and the right call: a text in place of a file is the usual mistake.
    found = read.faults?.map(one => (one.kind === 'type' ? { ...one, found: `${show(file)}, which is no JSON` } : { ...one, found: file === null ? 'nothing' : show(file), expected: `${one.expected}: ${rightCall(unit, operation)}; add --template instead of the file for the empty form` })) ?? block.check(operation, read.input);
    ({ input } = read);
  }
  if (faults.length + found.length) stop(block.refusal(operation, [...faults, ...found]));
  return input;
}

// What a unit refused. Its first word names the field, where it is one of the input. A refusal is a plain Error; the unit
// marks it with `case` where the input is not the fault. Everything else is an error that nobody expected.
export function refusalOf(error, call, input) {
  if (error.refusal) return error.refusal;
  const words = say(error.message), name = /^([A-Za-z]+): /.exec(words)?.[1], known = input !== null && typeof input === 'object' && name !== undefined && Object.hasOwn(input, name);
  if (!call) return answer(words, [fault(null, 'state', null, words)]);
  if (error.constructor !== Error || (error.code && !error.case)) return call.block.failed(call.operation, error);
  return call.block.state(call.operation, words, { ...(known ? { field: name, input } : {}), case: error.case, again: error.again });
}
