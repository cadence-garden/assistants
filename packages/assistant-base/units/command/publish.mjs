// The command `publish`: a request to the one who writes outside, and the result that comes back. The record, the ticket and
// the closing lie in the unit `order`; here is only what belongs to a publication: its form, the check and the comparison.
// It sends nothing. Who allowed the publication is never filled in, and who the writer is stands in the settings alone.
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import python from '../../lib/python-runtime.cjs';
import { givenTo, hadIt, isOn, refuse, withOrders } from '../order/index.mjs';
import { goneChats } from '../question/index.mjs';
import { PLACE, findStation, readInput, record, sha, write } from './station.mjs';

const SETTINGS = '.cadence/hooks/config.json', MESSAGES = `${PLACE}/messages`;
const CHECK = fileURLToPath(new URL('../../payload/scripts/validate-publication-contract.py', import.meta.url));
const AS_IT_IS = 'Publish the text as it stands; change no word of it.';
const TYPES = { '.md': 'text/markdown', '.html': 'text/html', '.json': 'application/json' };

const CLOCKS = 5 * 60_000; // two clocks may differ by this much

const text = v => typeof v === 'string' && v.trim() !== '';
const plain = v => v.toLowerCase().replace(/\s+/g, ' ').trim();
// The same record whatever the order of its fields.
const ordered = v => (Array.isArray(v) ? v.map(ordered) : record(v) ? Object.fromEntries(Object.keys(v).sort().map(name => [name, ordered(v[name])])) : v);
const given = all => Object.fromEntries(Object.entries(all).filter(([, v]) => v !== undefined));

// Several faults in one answer, in the form of every block.
function stop(block, operation, input, faults) {
  const all = faults.map(({ field, words }) => block.state(operation, words, /^[a-z]/.test(field) ? { field, input } : {}).faults[0]);
  const refusal = block.refusal(operation, all.map((one, i) => ({ ...one, field: faults[i].field })));
  throw Object.assign(new Error('refused'), { refusal: { ...refusal, error: `publish ${operation}: ${all.map((one, i) => `${faults[i].field}: ${one.expected}`).join('; ')}` } });
}

// ---- the facts ----

// The bytes of a file of the project, after every link is followed. Outside, nothing is read.
function bytesOf(root, file) {
  let real;
  try { real = fs.realpathSync.native(path.resolve(root, file)); } catch { return { why: 'no file lies there' }; }
  const way = path.relative(fs.realpathSync.native(root), real);
  if (way === '..' || way.startsWith(`..${path.sep}`) || path.isAbsolute(way)) return { why: 'this file lies outside the project' };
  try { return { bytes: fs.readFileSync(real) }; } catch { return { why: 'this file cannot be read' }; }
}

function commitOf(root, name) {
  const { status, stdout } = spawnSync('git', ['rev-parse', '--verify', '--quiet', '--end-of-options', `${name}^{commit}`], { cwd: root, encoding: 'utf8', windowsHide: true, timeout: 10_000 });
  return status === 0 && /^[0-9a-f]{40,64}\s*$/.test(stdout) ? stdout.trim() : null;
}

function gather(root, facts) {
  const faults = [], files = [];
  const add = (field, file, id) => {
    const { bytes, why } = bytesOf(root, file);
    if (why) { faults.push({ field, words: `${why}; name a file of the project` }); return null; }
    const sum = sha(bytes), type = path.extname(file).toLowerCase(), name = `files/${sum}${/^\.[a-z0-9]{1,8}$/.test(type) ? type : ''}`;
    files.push({ name, bytes });
    return { id, path: name, sha256: sum, type: TYPES[type] ?? 'text/plain' };
  };
  const content = add('text', facts.text);
  const media = (facts.media ?? []).map((one, i) => ({ ...one, ...add(`media[${i}].file`, one.file, one.id) }));
  const one = (v, a, b) => text(v[a]) !== text(v[b]);
  if (!one(facts.target, 'binding', 'describe')) faults.push({ field: 'target', words: 'exactly one of binding (a place the writer knows by its ID) or describe (the place in plain words)' });
  if (facts.format && !one(facts.format, 'template', 'inline')) faults.push({ field: 'format', words: 'exactly one of template (the name of a template) or inline (the rules as text)' });
  const commit = facts.commit === undefined ? undefined : commitOf(root, facts.commit);
  if (commit === null) faults.push({ field: 'commit', words: 'this commit is not in this repository; name one that is' });
  return { faults, files, content, media, commit };
}

// The request in the form that the Publisher takes.
function requestOf(facts, { content, media, commit }, id, station) {
  const { template, inline, requiredSections, requiredFields, allowedLabels } = facts.format ?? { inline: AS_IT_IS };
  return given({
    schema: 'cadence-publication-request-v1', request_id: id, requester: { role: station.owner, run_id: station.address }, authority_ref: facts.allowedBy,
    intent: given({ action: facts.action, item_type: facts.itemType, subject_ref: facts.subject }), target: facts.target, title: facts.title, reason: facts.why, state_seen: facts.seen, source_commit: commit,
    content: { path: content.path, sha256: content.sha256, content_type: content.type },
    media: media.map(one => given({ id: one.id, path: one.path, sha256: one.sha256, content_type: one.contentType, alt: one.alt })),
    format: given({ template_ref: template, inline, required_sections: requiredSections, required_fields: requiredFields, allowed_labels: allowedLabels }),
    labels: facts.labels, fields: facts.fields,
  });
}

// The check that exists, on a copy beside the messages that is taken away again. Without a Python that fits nothing is
// claimed: the one who writes checks the same form again in any case.
function checkForm(root, body, files) {
  const found = python.findPython();
  if (!found.ok) return { checked: false, notChecked: found.problem };
  const place = path.join(root, MESSAGES, `check-${randomUUID()}`);
  try {
    for (const one of files) write(path.join(place, one.name), one.bytes);
    write(path.join(place, 'request.json'), body);
    const { stdout } = spawnSync(found.argv[0], [...found.argv.slice(1), CHECK, 'request', path.join(place, 'request.json')], { encoding: 'utf8', windowsHide: true, timeout: 60_000, env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1', PYTHONIOENCODING: 'utf-8' } });
    let answer = null;
    try { answer = JSON.parse(stdout); } catch { /* said below */ }
    if (answer?.ok === true) return { checked: true, notChecked: null };
    if (Array.isArray(answer?.errors)) return { errors: answer.errors };
    return { checked: false, notChecked: 'the check of the form stopped without an answer' };
  } finally { fs.rmSync(place, { recursive: true, force: true }); }
}

// ---- who writes ----

// `gone`: the chats that this station knows as gone. Nothing is sent there.
function writerOf(root, gone = new Map()) {
  const who = 'only the person, who names the writer in the settings of the project';
  let settings = {};
  if (fs.existsSync(path.join(root, SETTINGS))) {
    try { settings = readInput(root, SETTINGS); } catch { settings = null; }
    if (!record(settings)) return { to: null, sessions: [], held: { missing: `${SETTINGS} cannot be read, so nobody can tell who the writer is`, who: 'only the person, who restores this file' } };
  }
  const { soleWriter, rulesCard } = settings, list = v => (Array.isArray(v) ? v.filter(text) : []);
  const sessions = list(soleWriter?.writerSessions), dirs = list(soleWriter?.writerDirs);
  if (!sessions.length && !dirs.length) return { to: null, sessions, held: { missing: 'no writer is named for this project, so nobody can take the request', who } };
  const to = [soleWriter.requestsTo].find(text) ?? sessions[0] ?? [soleWriter.channel, rulesCard?.writeChannel].find(text) ?? `the session started in ${dirs[0]}`;
  if (gone.has(to)) return { to: null, sessions, held: { missing: `the chat that the settings name as the writer no longer exists (${to})`, who } };
  return { to, sessions, held: null };
}

// ---- the message ----

const oneLine = v => v.replace(/\s+/g, ' ').replace(/\|/g, '/').trim();

// A request card in the form that the hook `ticket-channel` lets through.
// `to` is the writer of this moment. It may not know who else got the request.
function messageOf(station, order, to) {
  if (order.state !== 'open' || to === null) return null;
  const { message: { place, sha256 }, details } = order, look = order.stuck, back = !look && order.withdrawn !== null;
  const others = givenTo(order).filter(one => one !== to);
  const kind = look ? 'look' : back ? 'withdrawal' : 'publication';
  const words = { look: 'only look, write nothing: read what stands at the target now and return the result', withdrawal: 'take back this publication if it has not gone out yet, and say which of the two it is', publication: 'publish what the saved request holds, read it back and return the result' }[kind];
  return [
    'Request card',
    `From → to: ${oneLine(station.owner)} → ${oneLine(to)}`,
    `Request: ${words}. kind=${kind} request=${order.id} place=${place} sha256=${sha256}`,
    ...(!others.length ? [] : [`Before: this request went to ${others.map(oneLine).join(' and ')} as well. Look first whether it stands there already, before anything is written`]),
    ...(look ? [`Reason: the last word was ${order.last.status === 'partial' ? 'partial' : 'uncertain or came after an uncertain one'}`] : back ? [`Reason: ${oneLine(order.withdrawn.reason)}`] : [`Form: ${details.checked ? 'checked' : 'not checked here'}`]),
    'Reply required: yes',
    `Callback: resume ${oneLine(station.address)} with the result in the form cadence-publication-result-v1, request_id ${order.id}, request_sha256 ${sha256}`,
  ].join('\n');
}

const ADVICE = {
  held: 'Nothing was sent, and nobody may be told that it was. Go on with other work; once the missing part is settled, look at the target again and call prepare with the same facts and the new `seen`.',
  open: 'Send the text in `send` to the writer as it stands. The ticket stays until the result is here; `status` prints the text again.',
  back: 'Send the text in `send` to the writer. Until the result is here, count the publication as possibly gone out.',
  changed: 'Another writer is named now than the one who answered. Send the text in `send` to the new one as it stands; it says who had the request before, and asks to look first.',
  received: 'The writer has it. Go on with other work until the result comes.',
  question: 'Answer the writer on this ticket. If the request itself has to change, withdraw it and prepare a new one.',
  partial: 'Only a part is known to stand there. Do not ask for it a second time. The text in `send` asks the writer only to look.',
  uncertain: 'Nobody knows whether it went out. Do not ask for it a second time. The text in `send` asks the writer only to look.',
  done: 'The writer reports that it stands there. Look once yourself whether it serves its purpose, and say so with `looked`; until then the ticket stays. Then go on with `next`.',
  seen: 'It is done and you have looked. Go on with `next`.',
  older: 'It is done, and an older version closed it without your look; nothing is saved about one. Go on with `next`.',
  'not-done': 'The writer reports that nothing went out. Mend the reason; a new attempt is a new request with an ID of its own.',
  rest: 'The writer reports not-done, but a part may stand there already. Look at the target first; a new request, with an ID of its own, asks only for what is missing.',
  withdrawn: 'It was never sent, and it will not be. A new attempt is a new request with an ID of its own.',
};

function answerOf(root, station, order) {
  const { id, state, message, last, details } = order, on = isOn(order), writer = writerOf(root, station.gone), to = state === 'open' ? writer.to : order.to;
  const left = order.stuck || [last?.remote_ref, last?.sent_sha256, last?.readback].some(v => v !== undefined && v !== null);
  const word = state === 'not-done' && left ? 'rest' : state === 'done' && !on ? (order.looked ? 'seen' : 'older') : state !== 'open' ? state : order.stuck ? (last.status === 'partial' ? 'partial' : 'uncertain') : order.withdrawn ? 'back' : order.received && !hadIt(order, to, 'heard') ? 'changed' : last?.status === 'question' && hadIt(order, to, 'lastHeard') ? 'question' : order.received ? 'received' : 'open';
  const nobody = state === 'open' && to === null ? `Nobody can take a message now: ${writer.held.missing}. Count the publication as possibly gone out, and do not ask for it a second time. ${writer.held.who} can change that. ` : '';
  return {
    requestId: id, state, ticket: on, withdrawn: order.withdrawn !== null, received: order.received, to, send: messageOf(station, order, to), place: message.place, sha256: message.sha256,
    commitSha256: details.commitSha256 ?? null, checked: details.checked, notChecked: details.notChecked, held: state === 'held' ? writer.held ?? { missing: 'a writer is named now, but the target has to be looked at again', who: 'you: call prepare with the same facts and the new seen' } : null,
    last: last?.status ?? null, result: last, next: ['done', 'not-done'].includes(state) ? order.next : null, advice: nobody || ADVICE[word],
  };
}

// The saved requests may hold private words, so they do not belong into the repository.
function warnWhenNotIgnored(root) {
  const { status } = spawnSync('git', ['check-ignore', '--quiet', `${MESSAGES}/x.json`], { cwd: root, windowsHide: true, timeout: 10_000 });
  if (status === 1) process.stderr.write(`warning: ${PLACE}/ is not ignored by git; add this line to .gitignore: ${PLACE}/\n`);
}

// ---- the operations ----

const OPERATIONS = {
  prepare(orders, { root, block, input, station }) {
    const refused = faults => stop(block, 'prepare', input, faults);
    const found = gather(root, input), { faults, files, content, media, commit } = found;
    if (faults.length) refused(faults);
    const { requestId, seen, beside = [], ...rest } = input;
    if (Date.parse(seen.at) > Date.now() + CLOCKS) refuse('seen', 'seen: this time lies in the future; say when you really looked at the target');
    const identity = sha(JSON.stringify(ordered(given({ ...rest, text: content.sha256, media: media.map(one => given({ id: one.id, sha256: one.sha256, contentType: one.contentType, alt: one.alt })), commit }))));
    const id = requestId ?? `pub-${identity.slice(0, 16)}`, old = orders.get(id), writer = writerOf(root, station.gone);
    if (old) {
      if (old.identity !== identity) refuse('requestId', `requestId: this ID stands for a request with other facts${isOn(old) ? '; withdraw that one, or take another ID' : '; take another ID'}`);
      if (old.state !== 'held' || writer.to === null) return old;
      if (!(Date.parse(seen.at) > Date.parse(old.since))) refuse('seen', `seen: the request was held since ${old.since}; look at the target again, and say what stands there now and when you looked`);
    }
    const { target, action, subject = '' } = input, matter = sha(JSON.stringify([(target.binding ?? '').trim(), plain(target.describe ?? ''), action, plain(subject)]));
    const other = orders.open(matter, [id, ...beside]);
    if (other) refuse('target', `target: the request ${other.id} for the same place and action is still ${other.state === 'done' ? 'waiting for your own look; call looked' : `${other.state}; wait for its result or withdraw it`}, or name it in beside if both are meant`);
    const body = `${JSON.stringify(requestOf(input, found, id, station), null, 2)}\n`, { errors, checked, notChecked } = checkForm(root, body, files);
    if (errors) refused(errors.map(({ code, detail }) => ({ field: 'text', words: `${code}: ${detail}` })));
    for (const one of files) if (!fs.existsSync(path.join(root, MESSAGES, one.name))) write(path.join(root, MESSAGES, one.name), one.bytes);
    const sum = sha(body), place = `${MESSAGES}/${sum}.json`;
    write(path.join(root, place), body);
    return orders.place({ id, kind: 'publication', identity, matter, to: writer.to, message: { place, sha256: sum }, next: input.next, details: { action, target, textSha256: content.sha256, commitSha256: commit === undefined ? null : sha(commit), checked, notChecked } });
  },

  result(orders, { root, input, options, station }) {
    const { status, sent_sha256: sent, readback, differs } = input;
    const { to, sessions } = writerOf(root, station.gone);
    return orders.take({
      id: input.request_id, field: 'request_id', from: options.sender, senders: to === null ? sessions : [...sessions, to], result: input, sumField: 'request_sha256',
      compare({ details, since }) {
        if (status !== 'done') return;
        if (Date.parse(readback.at) < Date.parse(since) - CLOCKS) refuse('readback', `readback: it was read at ${readback.at}, before the request went out (${since}); the writer has to read what stands there now`);
        if (text(differs)) return;
        if (details.commitSha256 && sent === details.commitSha256 && readback.sha256 === sent) return; // a push or a merge sends no text
        if (sent !== details.textSha256) refuse('differs', 'differs: what was sent is not the text of the request; the writer has to say why, for example another markup or a picture in its place');
        if (readback.sha256 !== sent) refuse('differs', 'differs: what stands there now is not what was sent; the writer has to say why, or the status is not done');
      },
    });
  },

  looked(orders, { input }) {
    if (Date.parse(input.at) > Date.now() + CLOCKS) refuse('at', 'at: this time lies in the future; say when you really looked');
    return orders.looked({ id: input.requestId, field: 'requestId', at: input.at, found: input.found });
  },

  withdraw: (orders, { input }) => orders.withdraw({ id: input.requestId, field: 'requestId', reason: input.reason }),
};

export async function publish({ root, operation, input, station: address, options, block }) {
  const found = findStation(root, address), station = { ...found, gone: goneChats(path.join(found.folder, 'questions')) }, now = new Date().toISOString();
  return withOrders(path.join(station.folder, 'orders'), now, (orders) => {
    const print = order => answerOf(root, station, orders.give(order, writerOf(root, station.gone).to));
    if (operation === 'status') {
      if (input.requestId === undefined) return orders.list().filter(isOn).map(({ id, state, last, since, details }) => ({ requestId: id, state, last: last?.status ?? null, action: details.action, target: details.target, since }));
      return print(orders.need(input.requestId, 'requestId'));
    }
    let order;
    try { order = OPERATIONS[operation](orders, { root, block, input, station, options }); } catch (error) {
      if (error.field) stop(block, operation, input, [{ field: error.field, words: error.message.replace(`${error.field}: `, '') }]);
      throw error;
    }
    warnWhenNotIgnored(root);
    const answer = print(order);
    // The same facts again after the end: the answer is an old one, and says so.
    if (operation === 'prepare' && !['open', 'held'].includes(order.state)) answer.advice = `These facts belong to the request of ${order.since}, which is closed (${order.state}); nothing new was made. To publish them again, call prepare with a requestId of its own. ${answer.advice}`;
    return answer;
  });
}
