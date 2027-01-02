'use strict';
// One contract for every block, that is every program an assistant calls with a config. The handler for Node.js;
// cadence_block.py is the same for Python, and the command `block` for a shell. tests/block-cases.json holds the exact
// answers that all three have to give. A change here is a change in all of them.
//
// A block brings one description, a JSON file:
//   {"block": "<how it is called>", "definitions": {...}, "operations": {"<name>": {"about", "input", "example", "elsewhere"}}}
// `input` is JSON Schema, only the words below. A record is closed: a field that is not described is a fault, unless
// `additionalProperties` is true. `description` says in words what is expected. A field with `writeOnly` is never shown.
// A field with `given` is known only to whoever gave the order: where it is missing, the answer says to ask and not to invent.
// `elsewhere` names values that never stand in the input, each with the place where it comes from.
// Every refusal says by `case` what it is, and by `next` what the caller does now, so that every assistant treats it alike:
//   input        the call is wrong: correct it and call again          unknown  only whoever gave the order has the value: ask
//   failed       the program or its surroundings failed, not the input protection  it is forbidden: the step ends
// From the description come the check, the refusal with its example, and the empty template.
const fs = require('node:fs');

const WORDS = ['$ref', 'type', 'const', 'enum', 'format', 'minimum', 'maximum', 'minItems', 'maxItems', 'items', 'properties', 'required', 'additionalProperties', 'allOf', 'description', 'writeOnly', 'given'];
const TYPES = ['string', 'integer', 'number', 'boolean', 'object', 'array', 'null'];
const BLANK = /^[\s\u0085\ufeff\u001c-\u001f]*$/;
const FORMATS = {
  text: {says: 'a text', fits: v => !BLANK.test(v)},
  line: {says: 'a text in one line', fits: v => !BLANK.test(v) && !/[\u0000-\u001f\u007f]/.test(v)},
  word: {says: 'one word without blanks', fits: v => v !== '' && !/[\s\u0085\ufeff\u001c-\u001f]/.test(v)},
  id: {says: 'an ID: small letters, digits and hyphens, at most 80 signs', fits: v => /^[a-z0-9][a-z0-9-]{0,79}$/.test(v)},
  sha256: {says: 'a SHA-256: 64 signs from 0 to 9 and a to f', fits: v => /^[0-9a-f]{64}$/.test(v)},
  time: {says: 'a UTC time such as 2026-12-31T10:00:00.000Z', fits: v => /^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z$/.test(v) && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString() === v},
};
const SHOWN = 100; // more signs of a value are not shown
// What looks like a key or a token is not repeated, neither from a value nor from a name: a known beginning, a long run of
// letters and digits, or `password=...`. The same holds for every value whose field is called like one. No rule knows every
// key: a short one, or one in the form of a UUID (chats have such addresses), is shown in a field with an ordinary name.
const KNOWN_KEY = /(?:gh[a-z]_|github_pat_|glpat-|npm_|sk-|xox[a-z]-|AKIA|AIza|eyJ)[A-Za-z0-9_-]{8}|-----BEGIN|(?:[Bb]earer|[Bb]asic) [A-Za-z0-9._~+/=-]{8}|:\/\/[^\s/@]*:[^\s/@]+@/;
const LONG_RUN = /[A-Za-z0-9_+=]{20,}/g;
const KEY_NAME = /passw|passphrase|secret|token|credential|authorization|api[-_]?key|private[-_]?key/i;
const ASSIGNED = /(?:passw|passphrase|secret|token|credential|authorization|api[-_]?key|private[-_]?key)[a-z0-9_-]*=[^\s\u0085\ufeff\u001c-\u001f]/i;
const longKeys = v => (v.match(LONG_RUN) || []).filter(run => /[0-9]/.test(run) && /[A-Za-z]/.test(run));
const isKey = v => KNOWN_KEY.test(v) || ASSIGNED.test(v) || longKeys(v).length > 0;
const hidden = v => `a text of ${[...v].length} signs, not shown: it may be a key or a token`;
const nameOf = v => isKey(v) ? `(a name of ${[...v].length} signs, not shown)` : v;
// The words of a block, without the ones that may be a key; the rest of the sentence stays. Sums stay too.
// A word goes with the signs before it, such as a quotation mark, and the head of a key with all that follows.
const PART = /[^\s\u0085\ufeff\u001c-\u001f]*-----BEGIN[^]*|[^\s\u0085\ufeff\u001c-\u001f]*(?:[Bb]earer|[Bb]asic) [^\s\u0085\ufeff\u001c-\u001f]+|[^\s\u0085\ufeff\u001c-\u001f]+/g;
const say = words => words.replace(PART, part => KNOWN_KEY.test(part) || ASSIGNED.test(part) || longKeys(part).some(run => !/^[0-9a-f]{64}$/.test(run)) ? `(${[...part].length} signs, not shown)` : part);
// What the caller does next. The program cannot count the calls: each call is a new process and nothing is saved.
const STOP = 'Stop and report the faults if the same field fails twice in the same way, or after three calls.';
const NEXT = {
  input: () => `Correct every field in "faults" at once, only with what is true: "expected" and "example" show the form. A fault of the kind "state" is about what is there, not about the form: look there first. Do not invent a value that you do not have; ask whoever gave you the order. Then call again. ${STOP}`,
  unknown: names => `Only whoever gave you the order knows ${names.join(', ')}. Look for it in the order, and ask if it is not there; never invent it. Correct the other faults too, then call again. ${STOP}`,
  failed: again => 'The input is not the fault: leave it as it is. ' + (again ? 'If you see this answer for the first time, call once more. If you see it for the second time, do not call again: stop and report it.' : 'Do not call again: a part of the work may be done. Stop and report this answer.'),
  protection: () => 'This is forbidden, not a mistake in the call. The step ends: do not try it in another form, and take another way only if these words name one. Report these words.',
};
const CASES = Object.keys(NEXT);
// The one answer of every block that did not do its work.
const answer = (error, faults, example = null, kind = 'input', detail = undefined) => ({ok: false, error, case: kind, next: NEXT[kind](detail), faults, example});
// A place that is busy or locked just now: one more call may pass.
const BUSY = ['EBUSY', 'EAGAIN', 'EACCES', 'EPERM', 'EMFILE', 'ENFILE', 'ETXTBSY'];
const INPUT = '(input)', FILE = '(file)', NOTHING = 'nothing';

const record = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const has = (v, name) => Object.prototype.hasOwnProperty.call(v, name);
const typeOf = v => v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v === 'number' ? (Number.isSafeInteger(v) ? 'integer' : 'number') : typeof v;
const below = (field, name) => field === INPUT ? name : `${field}.${name}`;
const many = (n, one, more) => `${n} ${n === 1 ? one : more}`;

// What stood there, short enough for an answer. Records and lists are named, not repeated.
function show(value, schema = {}, name = '') {
  if (schema.writeOnly && !(value === null || (typeof value === 'string' && /^\s*$/.test(value)))) return '(not shown)'; // that it is empty is no secret
  const type = typeOf(value);
  if (type === 'object') { const names = Object.keys(value).sort(); return names.length ? cut(`a record with ${names.map(nameOf).join(', ')}`) : 'an empty record'; }
  if (type === 'array') return value.length ? `a list of ${value.length}` : 'an empty list';
  if (type === 'string' && value !== '' && (isKey(value) || KEY_NAME.test(name))) return hidden(value);
  if ((type === 'number' || type === 'integer') && KEY_NAME.test(name)) return 'a number, not shown: it may be a key or a token';
  if (type === 'number') return Math.abs(value) > Number.MAX_SAFE_INTEGER ? 'a very large number' : /^-?[0-9]+\.[0-9]{1,4}$/.test(String(value)) ? String(value) : 'a number that is not whole';
  return type === 'string' ? JSON.stringify(cut(value)) : JSON.stringify(value);
}
const cut = words => { const signs = [...words]; return signs.length > SHOWN ? signs.slice(0, SHOWN).join('') + '…' : words; };

const listOf = v => v === undefined ? [] : Array.isArray(v) ? v : [v];
function range({minimum, maximum}) {
  return (minimum === undefined ? '' : ` from ${minimum}`) + (maximum === undefined ? '' : ` ${minimum === undefined ? 'up ' : ''}to ${maximum}`);
}
function length({minItems, maxItems}) {
  if (maxItems === 0) return 'an empty list';
  return 'a list' + (minItems ? ` with at least ${many(minItems, 'entry', 'entries')}` : '') + (maxItems === undefined ? '' : `${minItems ? ' and' : ' with'} at most ${many(maxItems, 'entry', 'entries')}`);
}
// The words for what a description expects.
function expected(s) {
  if (s.description) return s.description;
  if (has(s, 'const')) return JSON.stringify(s.const);
  if (s.enum) return `one of ${s.enum.map(v => JSON.stringify(v)).join(', ')}`;
  return listOf(s.type).map(type => ({
    string: s.format ? FORMATS[s.format].says : 'a text, which may be empty', integer: 'a whole number' + range(s), number: 'a number' + range(s), boolean: 'true or false',
    object: s.additionalProperties || !s.properties ? 'a record' : `a record with ${Object.keys(s.properties).join(', ')}`, array: length(s), null: 'null',
  })[type]).join(' or ') || 'any value';
}
const placeholder = s => `<${expected(s)}>`;

// The described field that a wrong name was probably meant to be, among those that are not there.
function meant(name, names) {
  const plain = v => v.toLowerCase().replace(/[^a-z0-9]/g, ''), a = plain(name);
  const [best] = names.map((other, i) => ({other, i, far: distance(a, plain(other))})).sort((x, y) => x.far - y.far || x.i - y.i);
  return best && best.far <= (a.length > 4 ? 2 : a.length > 2 ? 1 : 0) ? best.other : null;
}
function distance(a, b) {
  let row = Array.from({length: b.length + 1}, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(next[j - 1] + 1, row[j] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
}

function createBlock(description) {
  const {block: name, definitions = {}, operations} = description;
  const real = s => { while (s && s.$ref) { const {$ref, ...more} = s; s = {...definitions[$ref.slice('#/definitions/'.length)], ...more}; } return s; };

  // All faults of a value, in the order of the description.
  function check(schema, value, field = INPUT, elsewhere = {}) {
    const s = real(schema), type = typeOf(value), types = listOf(s.type);
    const fault = (kind, words = expected(s)) => [{field, kind, found: show(value, s, field), expected: words}];
    if (value === placeholder(s)) return fault('value', `the placeholder replaced by ${expected(s)}`);
    if (types.length && !types.includes(type) && !(type === 'integer' && types.includes('number'))) return fault('type');
    if (has(s, 'const') && JSON.stringify(value) !== JSON.stringify(s.const)) return fault('value');
    if (s.enum && !s.enum.some(v => v === value)) return fault('value');
    if (type === 'string' && s.format && !FORMATS[s.format].fits(value)) return fault('value');
    if ((type === 'integer' || type === 'number') && (value < s.minimum || value > s.maximum)) return fault('value');
    if (type === 'array') return value.length < s.minItems || value.length > s.maxItems ? fault('value') : s.items ? value.flatMap((one, i) => check(s.items, one, `${field}[${i}]`)) : [];
    return type === 'object' && s.properties ? checkRecord(s, value, field, elsewhere) : [];
  }

  function checkRecord(s, value, field, elsewhere) {
    const names = Object.keys(s.properties), faults = [];
    for (const one of names) {
      if (has(value, one)) faults.push(...check(s.properties[one], value[one], below(field, one)));
      else if ((s.required || []).includes(one)) faults.push({field: below(field, one), kind: 'missing', found: NOTHING, expected: expected(real(s.properties[one]))});
    }
    if (!s.additionalProperties) for (const one of Object.keys(value).filter(one => !names.includes(one)).sort()) {
      const other = meant(one, names.filter(known => !has(value, known)));
      faults.push({field: below(field, nameOf(one)), kind: 'unknown', found: show(value[one], {}, one), expected: has(elsewhere, one) ? `not here: it comes from ${elsewhere[one]}` : 'no such field' + (other ? `; did you mean ${other}?` : '')});
    }
    for (const {if: when, then} of s.allOf || []) {
      const on = Object.keys(when.properties);
      if (!on.every(one => has(value, one) && !check(when.properties[one], value[one]).length)) continue;
      const because = ', because ' + on.map(one => `${one} is ${show(value[one], real(s.properties[one]), one)}`).join(' and ');
      for (const [one, sub] of Object.entries(then.properties || {})) {
        const at = below(field, one), wrong = {field: at, kind: 'conflict'};
        if (faults.some(({field: known}) => known === at || known.startsWith(at + '.') || known.startsWith(at + '['))) continue;
        if (!has(value, one)) { if ((then.required || []).includes(one)) faults.push({...wrong, found: NOTHING, expected: expected(real(sub)) + because}); }
        else if (sub === false) faults.push({...wrong, found: show(value[one], real(s.properties[one]), one), expected: 'no such field' + because});
        else faults.push(...check(sub, value[one], at).map(found => ({...found, kind: 'conflict', expected: found.expected + because})));
      }
    }
    return faults;
  }

  const operation = op => { if (!has(operations, op)) throw Error(`${name}: the description has no operation ${op}`); return operations[op]; };
  const EMPTY = /^(?:nothing|null|"\s*")$/;
  // The fields that only whoever gave the order can fill, among the faults.
  const given = (op, faults) => faults.filter(({field, found, expected: words}) => field && (EMPTY.test(found) || words.startsWith('the placeholder replaced by ')) && at(op, field)?.given).map(one => one.field);
  // The description of a place in the input.
  const at = (op, field) => field.match(/[^.[\]]+/g).reduce((s, part) => s && real(Array.isArray(s.items) ? undefined : /^[0-9]+$/.test(part) ? s.items : s.properties?.[part]), has(operations, op) ? real(operations[op].input) : undefined);
  const said = ({field, found, expected: words}) => `${field}: ${found === NOTHING ? 'missing' : found}, expected ${words}`;

  return Object.freeze({
    name, operations: Object.keys(operations), about: op => operation(op).about, example: op => operation(op).example ?? null,
    check: (op, input) => check(operation(op).input, input, INPUT, operation(op).elsewhere),
    // The one form of a refusal. `op` is null where no operation is known.
    refusal(op, faults, example = op === null ? null : operation(op).example ?? null) {
      const ask = op === null ? [] : given(op, faults);
      return answer(`${name}${op === null ? '' : ' ' + op}: ${many(faults.length, 'fault', 'faults')}. ${faults.map(said).join('; ')}`, faults, example, ask.length ? 'unknown' : 'input', ask);
    },
    // What only the block itself can know. `words` is one sentence, `field` the place in the input or null.
    // `case`: input, or failed or protection where the block knows that; `again`: whether one more call may help after a failure.
    state(op, words, {field = null, input, case: kind = 'input', again = false} = {}) {
      let value = input, found = field === null ? null : NOTHING;
      for (const part of field === null ? [] : field.match(/[^.[\]]+/g)) value = value !== null && typeof value === 'object' && has(value, part) ? value[part] : undefined;
      if (field !== null && value !== undefined) found = show(value, at(op, field), field);
      words = say(words);
      return answer(words, [{field, kind: 'state', found, expected: words}], kind === 'input' && op !== null && has(operations, op) ? operations[op].example ?? null : null, kind, again);
    },
    // An error that nobody expected. Its own words may hold inner paths or a key, so only its code or its name comes out.
    failed(op, error, {again = BUSY.includes(error?.code)} = {}) {
      return this.state(null, `${name}${op === null ? '' : ' ' + op}: the program failed (${/^[A-Z][A-Z0-9_]*$/.test(error?.code) ? error.code : error?.constructor?.name ?? 'unknown'})`, {case: 'failed', again});
    },
    // Runs the work of a block. What it throws comes out as the one answer, with exit code 1.
    async run(op, work) {
      try { return await work(); } catch (error) { process.stdout.write(`${JSON.stringify(this.failed(op, error), null, 2)}\n`); process.exitCode = 1; return undefined; }
    },
    // The empty form: each field says what belongs there. What the program knows already is filled in.
    template: (op, known = {}) => ({...blank(operation(op).input), ...known}),
    // The input from its file: {input} or {faults}.
    read(file) {
      let text;
      const wrong = (kind, found, words) => ({faults: [{field: FILE, kind, found, expected: words}]});
      if (file === null || file === undefined) return wrong('missing', NOTHING, 'the path of a JSON file');
      try { text = fs.readFileSync(file, 'utf8'); } catch { return wrong('value', show(String(file)), 'the path of a JSON file that can be read'); }
      try { return {input: JSON.parse(text.replace(/^\ufeff/, ''))}; } catch { return wrong('type', `${show(String(file))}, which is no JSON`, 'a file with one JSON record'); }
    },
  });

  function blank(schema) {
    const s = real(schema), [type] = listOf(s.type);
    if (has(s, 'const')) return s.const;
    if (type === 'object' && s.properties) return Object.fromEntries(Object.entries(s.properties).map(([one, sub]) => [one, blank(sub)]));
    if (type === 'array' && s.items && s.maxItems !== 0) return [blank(s.items)];
    return placeholder(s);
  }
}

// A fault of the description itself: the programmer's, never the caller's.
function checkDescription(description) {
  const wrong = (where, words) => { throw Error(`description of ${description?.block ?? 'a block'}: ${where}: ${words}`); };
  if (!record(description) || typeof description.block !== 'string' || !record(description.operations)) wrong('(whole)', 'block and operations are needed');
  const {definitions = {}, operations} = description;
  const walk = (s, where, part = false) => {
    if (!record(s)) wrong(where, 'not a record');
    for (const word of Object.keys(s)) if (!WORDS.includes(word)) wrong(where, `unknown word ${word}`);
    if (s.$ref !== undefined && !has(definitions, String(s.$ref).slice('#/definitions/'.length))) wrong(where, `unknown definition ${s.$ref}`);
    for (const type of listOf(s.type)) if (!TYPES.includes(type)) wrong(where, `unknown type ${type}`);
    if (s.format !== undefined && !has(FORMATS, s.format)) wrong(where, `unknown format ${s.format}`);
    if (!part && !s.type && !s.$ref && !has(s, 'const') && !s.enum && !s.description) wrong(where, 'says nothing about the value');
    for (const one of s.required || []) if (!has(s.properties || {}, one)) wrong(where, `required ${one} is not described`);
    for (const [one, sub] of Object.entries(s.properties || {})) walk(sub, `${where}.${one}`);
    if (s.items) walk(s.items, `${where}[]`);
    for (const rule of s.allOf || []) {
      if (!record(rule) || Object.keys(rule).sort().join() !== 'if,then' || !record(rule.if.properties) || !record(rule.then)) wrong(where, 'each entry of allOf is one if and one then with properties');
      for (const [one, sub] of [...Object.entries(rule.if.properties), ...Object.entries(rule.then.properties || {})]) {
        if (!has(s.properties || {}, one)) wrong(where, `allOf names ${one}, which is not described`);
        if (sub !== false) walk(sub, `${where}.${one}`, true);
      }
      for (const one of rule.then.required || []) if (!has(rule.then.properties || {}, one)) wrong(where, `allOf requires ${one} without describing it`);
    }
  };
  for (const [one, s] of Object.entries(definitions)) walk(s, one);
  const block = createBlock(description);
  for (const [op, {about, input, example}] of Object.entries(operations)) {
    if (typeof about !== 'string') wrong(op, 'about is needed');
    if (input === undefined || input === null) continue; // an operation without an input
    walk(input, op);
    const [fault] = block.check(op, example);
    if (fault) wrong(op, `its own example does not pass: ${fault.field}, expected ${fault.expected}`);
  }
  return block;
}

// describe(<description or its file>): the block, with check, refusal, state, template, example and read.
const describe = from => checkDescription(typeof from === 'string' ? JSON.parse(fs.readFileSync(from, 'utf8')) : from);
module.exports = {describe, answer, show, say, nameOf, CASES, INPUT, FILE};
