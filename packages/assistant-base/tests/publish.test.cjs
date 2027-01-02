'use strict';
// `publish`: a request to the sole writer, its result, and what stays open. Written from the contract, not from the program.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const {PKG, ME, WRITER, TEXT, ONE_WRITER, sha, now, folder, world, facts, without, resultFor} = require('./publish-world.cjs');
const channel = require('../hooks/ticket-channel.cjs');
const {findPython} = require('../lib/python-runtime.cjs');

const same = assert.deepStrictEqual;
// Put together at run time: the check of a push takes a written-out marker for a real picture.
const marker = id => '{{' + 'media:' + id + '}}';
const payload = (...p) => path.join(PKG, 'payload', ...p);
const json = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const python = findPython();
// In CI a missing Python is a failure, never a skip.
const withPython = {skip: !python.ok && !process.env.CI ? `no Python 3.11+ with PyYAML here: ${python.problem}` : false};

// A refusal: exit 1, the form of every block, and the field named in a fault or as the first word of the error.
function refused({status, out}, field, words) {
  const seen = JSON.stringify(out);
  assert.strictEqual(status, 1, `not refused: ${seen}`);
  assert.strictEqual(out.ok, false);
  assert.ok(typeof out.error === 'string' && out.error && Array.isArray(out.faults) && out.faults.length && Object.hasOwn(out, 'example'), seen);
  if (field) assert.ok(out.faults.some(f => f.field === field || String(f.field).startsWith(`${field}.`)) || out.error.startsWith(field), `${field} is not named: ${seen}`);
  if (words) assert.match(out.error + JSON.stringify(out.faults), words);
  return out;
}
const empty = (w, why) => { same(w.open(), [], why); same(w.events(), [], why); };
function card(text, answer) {
  const c = channel.check(text);
  assert.ok(c.ok && c.kind === 'request card' && c.replyRequired, `${c.why}\n${text}`);
  assert.ok(text.includes(answer.requestId));
  assert.match(text, /Reply required\W+yes/i);
  assert.match(text, /Callback/);
}
// The card after `partial` or `uncertain`: it asks for a look and for nothing else.
function look(text, answer) {
  card(text, answer);
  assert.match(text, /\bkind=look\b/);
  for (const word of [/\bonly\b/i, /\blook\b/i, /write nothing/i, /\bread\b/i, /\bresult\b/i]) assert.match(text, word);
  assert.doesNotMatch(text, /publish what the saved request holds/i);
}
// Takes away what was saved since `before`, as a stop just before the event leaves it.
function stopBeforeEvent(w, before) {
  const late = w.events().filter(f => !before.includes(f));
  assert.strictEqual(late.length, 1, 'one call saves ONE event');
  fs.rmSync(late[0]);
}

// ---------------------------------------------------------------- prepare

test('a full request is checked, saved and ready to send', withPython, () => {
  const w = world({python: true});
  w.put('notes/text.md', `${TEXT}${marker('shot')}\r\n`);
  w.put('notes/shot.png', Buffer.from([137, 80, 78, 71, 0, 255]));
  w.git('add', 'notes');
  w.git('commit', '-q', '--no-gpg-sign', '-m', 'notes');
  w.git('branch', 'side');
  const input = facts({
    requestId: 'notes-1', title: 'Notes', itemType: 'page', subject: 'page/1', commit: 'side', labels: ['news'], fields: {Stage: 'Ready'},
    media: [{id: 'shot', file: 'notes/shot.png', contentType: 'image/png', alt: 'The page'}],
    format: {template: 'templates/notes.md', requiredSections: ['Notes'], requiredFields: ['Stage'], allowedLabels: ['news', 'old']},
  });
  const a = w.prepare(input);
  for (const key of ['requestId', 'state', 'ticket', 'withdrawn', 'received', 'to', 'send', 'place', 'sha256', 'checked', 'notChecked', 'held', 'last', 'result', 'next', 'advice', 'commitSha256']) assert.ok(Object.hasOwn(a, key), key);
  same([a.requestId, a.state, a.ticket, a.withdrawn, a.to, a.checked, a.notChecked, a.held, a.last, a.result, a.next],
    ['notes-1', 'open', true, false, WRITER, true, null, null, null, null, null]);
  assert.ok(typeof a.advice === 'string' && a.advice);
  assert.ok(a.place.replaceAll('\\', '/').endsWith(`.cadence/questions/messages/${a.sha256}.json`), a.place);
  assert.strictEqual(sha(fs.readFileSync(w.at(a.place))), a.sha256);
  card(a.send, a);
  assert.ok(a.send.replaceAll('\\', '/').includes(`.cadence/questions/messages/${a.sha256}.json`) && !/not checked here/i.test(a.send), a.send);

  const r = w.request(a);
  same([r.schema, r.request_id, r.requester, r.authority_ref], ['cadence-publication-request-v1', 'notes-1', {role: 'requester', run_id: ME}, input.allowedBy]);
  same([r.intent, r.target, r.title], [{action: 'update', item_type: 'page', subject_ref: 'page/1'}, input.target, 'Notes']);
  same([r.reason, r.state_seen, r.source_commit], [input.why, input.seen, w.git('rev-parse', 'side')]);
  same([r.labels, r.fields], [input.labels, input.fields]);
  same(r.format, {template_ref: 'templates/notes.md', required_sections: ['Notes'], required_fields: ['Stage'], allowed_labels: ['news', 'old']});
  same([r.media.length, r.media[0].id, r.media[0].content_type, r.media[0].alt], [1, 'shot', 'image/png', 'The page']);
  for (const [one, source] of [[r.content, 'notes/text.md'], [r.media[0], 'notes/shot.png']]) {
    const file = path.resolve(path.dirname(w.at(a.place)), one.path);
    assert.ok(!path.isAbsolute(one.path) && path.dirname(file) === w.at('.cadence/questions/messages/files'), one.path);
    same(fs.readFileSync(file), fs.readFileSync(w.at(source)));
    assert.strictEqual(one.sha256, sha(fs.readFileSync(file)));
  }
  const checked = w.bin(['python', payload('scripts/validate-publication-contract.py'), 'request', a.place]);
  same([checked.status, checked.out.ok], [0, true]);
});

test('all missing facts come out in one refusal, and the permission is never filled in', () => {
  const w = world();
  const out = refused(w.call('prepare', {}));
  const named = out.faults.map(f => f.field);
  for (const field of ['text', 'action', 'target', 'why', 'allowedBy', 'seen', 'next']) assert.ok(named.includes(field), `${field}: ${named}`);
  same(refused(w.call('prepare', without(facts(), 'allowedBy')), 'allowedBy').faults.length, 1);
  refused(w.call('prepare', facts({allowedBy: '  '})), 'allowedBy');
  refused(w.call('prepare'));
  empty(w);
});

test('a wrong form is refused by field', () => {
  const w = world();
  for (const [field, more] of [
    ['action', {action: 'shout'}],
    ['target', {target: {}}],
    ['target', {target: {binding: 'example-notes', describe: 'the notes'}}],
    ['seen', {seen: {text: 'old', at: '2027-01-02'}}],
    ['seen', {seen: {at: now()}}],
    ['format', {format: {}}],
    ['format', {format: {template: 'a.md', inline: 'as it stands'}}],
    ['requestId', {requestId: '../up'}],
  ]) refused(w.call('prepare', facts(more)), field);
  empty(w);
});

test('a file outside the project is refused, also through a link, and so is one that is not there', () => {
  const w = world();
  fs.mkdirSync(path.join(w.root, 'beyond'));
  fs.writeFileSync(path.join(w.root, 'beyond', 'text.md'), TEXT);
  fs.symlinkSync(path.join(w.root, 'beyond'), w.at('link'), 'junction');
  w.put('notes/marked.md', `${marker('shot')}\n`);
  for (const file of ['../outside.md', path.join(w.root, 'outside.md'), 'link/text.md', 'notes/none.md', 'notes']) {
    refused(w.call('prepare', facts({text: file})), 'text');
    refused(w.call('prepare', facts({text: 'notes/marked.md', media: [{id: 'shot', file, contentType: 'image/png'}]})), 'media[0].file');
  }
  empty(w);
});

test('a commit has to be there and be a commit', () => {
  const w = world();
  w.git('add', 'notes');
  w.git('commit', '-q', '--no-gpg-sign', '-m', 'notes');
  for (const commit of ['no-such-branch', '1'.repeat(40), w.git('rev-parse', 'HEAD^{tree}'), '--all']) refused(w.call('prepare', facts({commit})), 'commit');
  empty(w);
  const head = w.git('rev-parse', 'HEAD');
  assert.strictEqual(w.request(w.prepare(facts({commit: head.slice(0, 12)}))).source_commit, head);
});

test('without an ID the sum of the facts names the request, without `seen` and `beside`', () => {
  const w = world(), input = facts();
  const first = w.prepare(input), before = w.snapshot();
  assert.match(first.requestId, /^pub-[0-9a-f]{16}$/);
  same(w.prepare(input), first);
  same(w.prepare({...input, seen: {text: 'Looked again.', at: now()}}), first);
  same(w.prepare({...input, beside: ['another-request']}), first);
  same(w.snapshot(), before, 'no second record');
  w.put('notes/text.md', 'Another text.\n');
  assert.notStrictEqual(w.prepare({...input, beside: [first.requestId]}).requestId, first.requestId, 'the bytes of the file count');
});

test('the same ID with other facts or another text is refused', () => {
  const w = world(), input = facts({requestId: 'notes-1'});
  w.prepare(input);
  const before = w.snapshot();
  refused(w.call('prepare', {...input, next: 'Something else.'}), 'requestId');
  w.put('notes/text.md', 'Another text.\n');
  refused(w.call('prepare', input), 'requestId');
  same(w.snapshot(), before);
});

test('a second request for the same place has to name the first, be it open or held', () => {
  for (const config of [ONE_WRITER, null]) {
    const w = world({config});
    w.prepare(facts({requestId: 'first-1', subject: 'page/1'}));
    const second = facts({requestId: 'second-1', subject: 'page/1', why: 'Another reason.'});
    refused(w.call('prepare', second), null, /first-1/);
    refused(w.call('prepare', {...second, beside: ['other-1']}), null, /first-1/);
    same(w.open().map(one => one.requestId), ['first-1']);
    w.prepare({...second, beside: ['first-1']});
    // Another subject, action or target is another place.
    w.prepare({...second, requestId: 'third-1', subject: 'page/2'});
    w.prepare({...second, requestId: 'fourth-1', action: 'comment'});
    w.prepare({...second, requestId: 'fifth-1', target: {describe: 'another page'}});
  }
});

test('a finished request no longer stands in the way', () => {
  const w = world(), a = w.prepare(facts({requestId: 'first-1'}));
  w.result(resultFor(a, 'done'));
  w.looked({requestId: 'first-1', at: now(), found: 'The new notes.'});
  assert.strictEqual(w.prepare(facts({requestId: 'second-1'})).state, 'open');
});

test('the form check refuses what is wrong in sections, fields and labels', withPython, () => {
  const w = world({python: true});
  w.put('notes/text.md', '# One\n\n# Two\n');
  const inline = 'as it stands';
  for (const [code, detail, more] of [
    ['missing_section', 'Three', {format: {inline, requiredSections: ['Three']}}],
    ['section_order', 'One', {format: {inline, requiredSections: ['Two', 'One']}}],
    ['missing_field', 'Stage', {format: {inline, requiredFields: ['Stage']}}],
    ['unknown_label', 'odd', {format: {inline, allowedLabels: ['news']}, labels: ['odd']}],
    ['malformed', 'binding', {target: {binding: 'Not A Binding'}}],
  ]) {
    const {error} = refused(w.call('prepare', facts(more)));
    assert.ok(error.includes(code) && error.includes(detail), `${code}: ${error}`);
  }
  empty(w);
});

test('the form check refuses wrong markers and a key in the text', withPython, () => {
  const w = world({python: true}), key = ['gh', 'p_'].join('') + 'a1'.repeat(18);
  w.put('notes/shot.png', 'picture');
  const shot = {id: 'shot', file: 'notes/shot.png', contentType: 'image/png'};
  for (const [code, text, media] of [
    ['media_without_marker', 'plain', [shot]],
    ['marker_without_media', marker('other'), []],
    ['duplicate_marker', `${marker('shot')} ${marker('shot')}`, [shot]],
    ['duplicate_media', marker('shot'), [shot, shot]],
    ['secret_in_request', `key ${key}`, []],
  ]) {
    w.put('notes/text.md', text);
    const out = refused(w.call('prepare', facts({media})));
    assert.ok(out.error.includes(code), `${code}: ${out.error}`);
    assert.ok(!JSON.stringify(out).includes(key), 'the key does not come back');
  }
  empty(w);
});

test('without Python the request goes out and says that it was not checked', () => {
  const w = world(), a = w.prepare(facts());
  same([a.state, a.checked], ['open', false]);
  assert.ok(typeof a.notChecked === 'string' && a.notChecked);
  assert.match(a.send, /not checked here/i);
});

test('the message passes the hook of the tickets, whatever the facts hold', () => {
  const w = world();
  const a = w.prepare(facts({why: 'Is the page old? | Yes.', next: 'Flag: urgent', allowedBy: '<you fill>', target: {describe: 'the page | notes?'}}));
  card(a.send, a);
  assert.strictEqual(channel.decide({tool_name: 'SendMessage', tool_input: {to: a.to, message: a.send}}, null, {}).decision, 'allow');
});

test('a stop after any saved step leaves no request, and the same call works', () => {
  const w = world(), input = facts({requestId: 'notes-1'}), before = w.events();
  const first = w.prepare(input), all = w.files();
  for (const more of [[], ['messages'], ['messages', 'files']]) {
    stopBeforeEvent(w, before);
    if (more.length === 1) fs.rmSync(w.at(first.place));
    if (more.length === 2) fs.rmSync(w.at('.cadence/questions/messages'), {recursive: true});
    same(w.open(), [], 'without the event there is no request');
    same(w.prepare(input), first);
    same(w.files(), all); // names only: an event holds its own time
  }
});

// ---------------------------------------------------------------- the writer

test('the writer comes from the settings, in the order of the contract', () => {
  for (const [config, to] of [
    [{soleWriter: {writerSessions: ['one', 'two'], writerDirs: ['desk'], channel: 'the channel'}}, 'one'],
    [{soleWriter: {writerDirs: ['desk'], channel: 'the channel'}, rulesCard: {writeChannel: 'the card'}}, 'the channel'],
    [{soleWriter: {writerDirs: ['desk']}, rulesCard: {writeChannel: 'the card'}}, 'the card'],
    [{soleWriter: {writerDirs: ['desk', 'other']}}, 'the session started in desk'],
  ]) {
    const w = world({config}), a = w.prepare(facts());
    same([a.state, a.to], ['open', to]);
    assert.strictEqual(w.result(resultFor(a, 'received'), to).last, 'received');
  }
});

test('without a writer or with unreadable settings the request is held, never called sent', () => {
  for (const config of [null, {}, {soleWriter: {writerSessions: [], writerDirs: [], channel: 'the channel'}}, '{ broken']) {
    const w = world({config}), a = w.prepare(facts());
    same([a.state, a.ticket, a.send], ['held', true, null], JSON.stringify(config));
    assert.ok(a.held.missing && a.held.who, JSON.stringify(a.held));
    assert.doesNotMatch(a.advice, /(?<!\b(nothing|not) )\b(was|is|has been) sent\b/i);
    same(w.open().map(one => one.state), ['held']);
    refused(w.call('result', {...resultFor(a, 'received'), request_sha256: a.sha256 ?? '0'.repeat(64)}, ['--sender', WRITER]));
  }
});

test('a held request goes out once a writer is there and the place was looked at again', () => {
  const w = world({config: null}), input = facts({requestId: 'notes-1'});
  const held = w.prepare(input), before = w.snapshot();
  same(w.prepare({...input, seen: {text: 'Looked again.', at: now()}}), held);
  same(w.snapshot(), before);

  w.setConfig(ONE_WRITER);
  refused(w.call('prepare', input), 'seen');
  const fresh = () => ({...input, seen: {text: 'Still the old notes.', at: now()}});
  w.put('notes/text.md', 'Another text.\n');
  refused(w.call('prepare', fresh()), 'requestId');
  fs.rmSync(w.at('notes/text.md'));
  refused(w.call('prepare', fresh()), 'text');
  w.put('notes/text.md', TEXT);
  same(w.snapshot(), before, 'the refusals saved nothing');

  const events = w.events(), last = fresh(), sent = w.prepare(last), after = w.files();
  same([sent.requestId, sent.state, sent.held, sent.to], ['notes-1', 'open', null, WRITER]);
  card(sent.send, sent);
  same(w.request(sent).state_seen, last.seen);
  // The request as last sent counts, not the one that was held.
  if (held.sha256) refused(w.call('result', {...resultFor(sent, 'received'), request_sha256: held.sha256}, ['--sender', WRITER]), 'request_sha256', /old revision/i);
  stopBeforeEvent(w, events);
  const stopped = w.status({requestId: 'notes-1'});
  same([stopped.state, stopped.send, stopped.sha256], ['held', null, held.sha256], 'a stop before the event: still held');
  same(w.prepare(last), sent);
  same(w.files(), after);
});

test('a commit that is gone is found when a held request goes out', () => {
  const w = world({config: null});
  w.git('add', 'notes');
  w.git('commit', '-q', '--no-gpg-sign', '-m', 'notes');
  w.git('branch', 'side');
  const input = facts({requestId: 'notes-1', commit: 'side'});
  w.prepare(input);
  w.git('branch', '-D', 'side');
  w.setConfig(ONE_WRITER);
  refused(w.call('prepare', {...input, seen: {text: 'Still old.', at: now()}}), 'commit');
  same(w.open().map(one => one.state), ['held']);
});

const RECEIVER = 'example/receiver';

test('requests go to requestsTo when it is set, and a result comes from it or from a writer', () => {
  for (const from of [RECEIVER, WRITER]) {
    const w = world({config: {soleWriter: {writerSessions: [WRITER], requestsTo: RECEIVER, channel: 'the channel'}}}), a = w.prepare(facts());
    same([a.state, a.to], ['open', RECEIVER]);
    card(a.send, a);
    assert.ok(a.send.includes(RECEIVER), a.send);
    const before = w.snapshot();
    refused(w.call('result', resultFor(a, 'received'), ['--sender', 'example/stranger']), '--sender');
    same(w.snapshot(), before);
    assert.strictEqual(w.result(resultFor(a, 'received'), from).last, 'received', from);
  }
  same(world({config: {soleWriter: {writerDirs: ['desk'], requestsTo: RECEIVER}}}).prepare(facts()).to, RECEIVER);
});

test('a result of the first receiver counts when requestsTo is set or taken away later', () => {
  const plain = {soleWriter: {writerSessions: [WRITER]}}, other = {soleWriter: {writerSessions: ['example/new-writer'], requestsTo: RECEIVER}};
  for (const [first, later, to] of [[plain, other, WRITER], [other, plain, RECEIVER]]) {
    const w = world({config: first}), a = w.prepare(facts());
    assert.strictEqual(a.to, to);
    w.setConfig(later);
    assert.strictEqual(w.result(resultFor(a, 'done'), to).state, 'done');
  }
});

test('requestsTo alone names no writer: the request is held', () => {
  for (const more of [{}, {writerSessions: [], writerDirs: []}]) {
    const a = world({config: {soleWriter: {requestsTo: RECEIVER, ...more}}}).prepare(facts());
    same([a.state, a.to, a.send], ['held', null, null]);
  }
});

test('requestsTo gives no right to write, and it is a plain setting while the writer is not', () => {
  const guard = require('../hooks/sole-writer.cjs'), {setKey} = require('../hooks/config-rules.cjs');
  const config = {soleWriter: {writerSessions: [WRITER], requestsTo: RECEIVER}}, cwd = folder();
  const push = session => guard.decide({session_id: session, tool_name: 'Bash', tool_input: {command: 'gh issue edit 12 -R owner/repo --add-label ready'}, cwd}, config, {CLAUDE_CODE_HOST_SESSION_ID: session}).decision;
  assert.strictEqual(push(RECEIVER), push('example/stranger'), 'like any other session');
  assert.notStrictEqual(push(RECEIVER), push(WRITER));
  assert.match(push(RECEIVER), /deny|redirect/);
  same(setKey({soleWriter: {writerSessions: [WRITER]}}, 'soleWriter.requestsTo', RECEIVER), config);
  for (const key of ['soleWriter.writerSessions', 'soleWriter.writerDirs']) assert.throws(() => setKey(config, key, [RECEIVER]), /not a plain setting/, key);
});

// ---------------------------------------------------------------- result

test('received, question and done keep the ticket; not-done takes it off; both ends say what is next', () => {
  for (const end of ['done', 'not-done']) {
    const w = world(), a = w.prepare(facts());
    for (const status of ['received', 'question']) {
      const given = resultFor(a, status), b = w.result(given);
      same([b.state, b.ticket, b.last, b.result, b.next], ['open', true, status, given, null]);
      card(b.send, a);
      assert.ok(b.received && !a.received);
    }
    const given = resultFor(a, end), b = w.result(given);
    same([b.state, b.ticket, b.last, b.result, b.send, b.next], [end, end === 'done', end, given, null, facts().next]);
    same(w.open().map(one => [one.requestId, one.state]), end === 'done' ? [[a.requestId, 'done']] : []);
  }
});

test('after partial or uncertain the writer is asked only to look, and a later result is taken in', () => {
  for (const steps of [['partial', 'partial', 'uncertain', 'uncertain', 'done'], ['uncertain', 'partial', 'not-done']]) {
    const w = world(), a = w.prepare(facts());
    steps.forEach((status, i) => {
      const given = resultFor(a, status, status === 'done' ? {} : {reason: `Look number ${i + 1}.`}), b = w.result(given), open = i < steps.length - 1;
      same([b.state, b.ticket, b.last, b.result, b.next], [open ? 'open' : status, open || status === 'done', status, given, open ? null : facts().next]);
      if (open) look(b.send, a); else same(b.send, null);
    });
  }
  const w = world(), a = w.prepare(facts());
  w.result(resultFor(a, 'uncertain'));
  for (const again of [w.status({requestId: a.requestId}), w.prepare(facts())]) look(again.send, a);
});

test('the same result twice saves nothing; another one after the end is refused', () => {
  const w = world(), a = w.prepare(facts());
  for (const status of ['partial', 'done']) {
    const given = resultFor(a, status), b = w.result(given), before = w.snapshot();
    same(w.result(given), b, status);
    same(w.snapshot(), before, status);
  }
  const before = w.snapshot();
  refused(w.call('result', resultFor(a, 'not-done'), ['--sender', WRITER]));
  refused(w.call('result', resultFor(a, 'received'), ['--sender', WRITER]));
  same(w.snapshot(), before);
});

test('a result needs a known request, its writer and its last revision', () => {
  const w = world({config: {soleWriter: {writerSessions: [WRITER, 'example/second']}}}), a = w.prepare(facts()), given = resultFor(a, 'received'), before = w.snapshot();
  refused(w.call('result', {...given, request_id: 'never-seen'}, ['--sender', WRITER]), 'request_id');
  refused(w.call('result', given, ['--sender', 'example/stranger']), '--sender');
  refused(w.call('result', given), '--sender');
  refused(w.call('result', undefined, ['--sender', WRITER]));
  refused(w.call('result', {...given, request_sha256: '0'.repeat(64)}, ['--sender', WRITER]), 'request_sha256', /old revision/i);
  same(w.snapshot(), before);
  assert.strictEqual(w.result(given, 'example/second').last, 'received', 'every named session of the writer may answer');
});

test('done needs the proof, and a difference needs a word', () => {
  const w = world(), a = w.prepare(facts()), done = resultFor(a, 'done'), other = sha('something else');
  const sender = ['--sender', WRITER], changed = {...done, readback: {...done.readback, sha256: other}}, before = w.snapshot();
  for (const field of ['readback', 'remote_ref', 'sent_sha256']) refused(w.call('result', without(done, field), sender), field);
  const sentOther = {...done, sent_sha256: other, readback: {...done.readback, sha256: other}};
  refused(w.call('result', sentOther, sender), null, /differs/);
  refused(w.call('result', changed, sender), null, /differs/);
  refused(w.call('result', {...changed, differs: ''}, sender), 'differs');
  same(w.snapshot(), before);
  assert.strictEqual(w.result({...changed, differs: 'The page adds an empty line.'}).state, 'done');
});

test('a stop before the event of a result leaves the request as it was', () => {
  const w = world(), a = w.prepare(facts()), before = w.events(), given = resultFor(a, 'done'), b = w.result(given);
  stopBeforeEvent(w, before);
  same(w.status({requestId: a.requestId}), a);
  same(w.result(given), b);
  same(w.status({requestId: a.requestId}), b, 'a stop after it: status gives the answer again');
});

// ---------------------------------------------------------------- what came after the look of acceptance

const minutes = n => new Date(Date.now() + n * 60000).toISOString();
const NOTHING_OUT = /nothing (went|was sent|has gone|is) ?(out)?/i;

test('not-done with a sign that a part went out never says that nothing did', () => {
  const signs = [{remote_ref: 'example/page/1'}, {sent_sha256: sha(TEXT)}, {readback: {at: minutes(0), sha256: sha(TEXT), text: TEXT}}];
  for (const [before, more] of [['partial', {}], ['uncertain', {}], ...signs.map(one => [null, one])]) {
    const w = world(), a = w.prepare(facts());
    if (before) w.result(resultFor(a, before));
    const b = w.result(resultFor(a, 'not-done', more)), why = JSON.stringify([before, more, b.advice]);
    same([b.state, b.ticket, b.send, b.next], ['not-done', false, null, facts().next], why);
    assert.doesNotMatch(b.advice, NOTHING_OUT, why);
    for (const word of [/\bpart\b/i, /\blook\b/i, /\bmissing\b/i]) assert.match(b.advice, word, why);
  }
  const w = world();
  assert.match(w.result(resultFor(w.prepare(facts()), 'not-done')).advice, /^The writer reports that nothing went out/);
});

test('the same facts after the end give the old answer and say that it is closed', () => {
  for (const end of ['done', 'not-done', 'withdrawn']) {
    const w = world({config: end === 'withdrawn' ? null : ONE_WRITER}), input = facts(), a = w.prepare(input), [{since}] = w.open();
    let closed = end === 'withdrawn' ? w.withdraw({requestId: a.requestId, reason: 'No longer needed.'}) : w.result(resultFor(a, end));
    if (end === 'done') closed = w.looked({requestId: a.requestId, at: now(), found: 'The new notes.'});
    const before = w.snapshot(), again = w.prepare(input);
    same(without(again, 'advice'), without(closed, 'advice'), end);
    const at = ['since', 'closed', 'nothing new', 'requestId'].map(word => again.advice.indexOf(word === 'since' ? since : word));
    assert.ok(at.every(n => n >= 0) && again.advice !== closed.advice, `${end}, ${since}: ${again.advice}`);
    same(w.snapshot(), before, end);
  }
});

test('a readback from before the request proves nothing, also with a word about it', () => {
  const w = world(), a = w.prepare(facts()), done = at => resultFor(a, 'done', {readback: {at, sha256: sha(TEXT), text: TEXT}}), before = w.snapshot();
  for (const more of [{}, {differs: 'The clock there is slow.'}]) refused(w.call('result', {...done(minutes(-7)), ...more}, ['--sender', WRITER]), 'readback');
  same(w.snapshot(), before);
  assert.strictEqual(w.result(done(minutes(-3))).state, 'done', 'clocks may differ by less than five minutes');
});

test('a look at the target in the future is refused, also when a held request goes out', () => {
  const late = {seen: {text: 'The old notes.', at: minutes(8)}}, w = world();
  refused(w.call('prepare', facts(late)), 'seen');
  empty(w);
  assert.strictEqual(w.prepare(facts({seen: {text: 'The old notes.', at: minutes(3)}})).state, 'open', 'less than five minutes');
  const h = world({config: null});
  h.prepare(facts());
  h.setConfig(ONE_WRITER);
  refused(h.call('prepare', facts(late)), 'seen');
  same(h.open().map(one => one.state), ['held']);
});

test('spaces around a binding do not make another place', () => {
  const w = world();
  w.prepare(facts({requestId: 'first-1'}));
  refused(w.call('prepare', facts({requestId: 'second-1', target: {binding: ' example-notes '}})), null, /first-1/);
  same(w.open().map(one => one.requestId), ['first-1']);
});

// ---------------------------------------------------------------- withdraw

test('a held request is withdrawn at once', () => {
  const w = world({config: null}), a = w.prepare(facts()), take = {requestId: a.requestId, reason: 'No longer needed.'};
  const b = w.withdraw(take), before = w.snapshot();
  same([b.state, b.ticket, b.send, b.next], ['withdrawn', false, null, null]);
  same(w.withdraw(take), b);
  same(w.snapshot(), before);
  same(w.open(), []);
});

test('an open request stays open until the writer answers the withdrawal', () => {
  const w = world(), a = w.prepare(facts()), take = {requestId: a.requestId, reason: 'No longer needed.'};
  const events = w.events(), b = w.withdraw(take);
  same([a.withdrawn, b.withdrawn, b.state, b.ticket], [false, true, 'open', true]);
  card(b.send, a);
  assert.notStrictEqual(b.send, a.send, 'the message takes the request back');
  stopBeforeEvent(w, events);
  same(w.withdraw(take), b);
  const before = w.snapshot();
  same(w.withdraw(take), b);
  same(w.status({requestId: a.requestId}), b);
  same(w.snapshot(), before);
  const c = w.result(resultFor(a, 'done'));
  same([c.state, c.ticket, c.withdrawn], ['done', true, true]);
});

test('nothing unknown or finished is withdrawn', () => {
  const w = world(), a = w.prepare(facts());
  refused(w.call('withdraw', {requestId: 'never-seen', reason: 'No.'}), 'requestId');
  refused(w.call('withdraw', {requestId: a.requestId}), 'reason');
  w.result(resultFor(a, 'not-done'));
  const before = w.snapshot();
  refused(w.call('withdraw', {requestId: a.requestId, reason: 'Too late.'}));
  same(w.snapshot(), before);
});

// ---------------------------------------------------------------- status and the call

test('status lists what is open, shows one in full and changes nothing', () => {
  const w = world();
  same(w.open(), []);
  const a = w.prepare(facts({requestId: 'notes-1'})), b = w.prepare(facts({requestId: 'notes-2', action: 'comment'}));
  w.result(resultFor(b, 'received'));
  const before = w.snapshot(), list = w.open().sort((x, y) => x.requestId.localeCompare(y.requestId));
  same(list.map(one => [one.requestId, one.state, one.last, one.action]), [['notes-1', 'open', null, 'update'], ['notes-2', 'open', 'received', 'comment']]);
  for (const one of list) assert.ok(JSON.stringify(one.target).includes('example-notes') && !Number.isNaN(Date.parse(one.since)), JSON.stringify(one));
  same(w.status({requestId: 'notes-1'}), a);
  refused(w.call('status', {requestId: 'never-seen'}), 'requestId');
  same(w.snapshot(), before);
});

test('the call: empty forms, an unknown operation, and the station by name', () => {
  const w = world();
  for (const operation of ['prepare', 'result', 'withdraw', 'looked', 'status']) {
    const options = operation === 'result' ? ['--sender', WRITER] : [];
    assert.strictEqual(w.bin(['publish', operation, '--template', ...options]).status, 0, operation);
  }
  refused(w.bin(['publish', 'send']));
  refused(w.call('prepare', facts(), ['--station', 'example/nobody']), null, /example\/nobody/);
  empty(w);
  assert.strictEqual(w.call('prepare', facts(), ['--station', ME]).status, 0);
});

// ---------------------------------------------------------------- schemas

test('an old request without the three new fields still passes, and the new ones are optional', withPython, () => {
  const w = world({python: true}), file = 'old/request.json', schema = json(payload('schemas/publication-request.schema.json'));
  for (const name of ['reason', 'state_seen', 'source_commit']) assert.ok(schema.properties[name] && !schema.required.includes(name), name);
  const old = {
    schema: 'cadence-publication-request-v1', request_id: 'old-1', requester: {role: 'writer', run_id: 'run-1'}, authority_ref: 'order 1',
    intent: {action: 'create'}, target: {describe: 'the notes'}, content: {path: 'text.md', sha256: sha(TEXT), content_type: 'text/markdown'}, media: [], format: {inline: 'as it stands'},
  };
  const check = request => {
    w.put('old/text.md', TEXT);
    w.put(file, JSON.stringify(request));
    return w.bin(['python', payload('scripts/validate-publication-contract.py'), 'request', file]);
  };
  assert.strictEqual(check(old).status, 0);
  assert.strictEqual(check({...old, source_commit: 'main'}).status, 1, 'a commit is named by its full SHA');
});

const RESULT = ['schema', 'request_id', 'request_sha256', 'status', 'at'];
const MORE = ['remote_ref', 'sent_sha256', 'readback', 'reason', 'differs', 'question'];
const NEEDS = {received: [], question: ['question'], done: ['readback', 'remote_ref', 'sent_sha256'], 'not-done': ['reason'], partial: ['reason'], uncertain: ['reason']};

test('the schema of the result and the form of the command say the same', () => {
  const schema = json(payload('schemas/publication-result.schema.json'));
  const from = path.join(PKG, 'units/command/blocks/publish.block.json'), file = json(from);
  let form = file.operations.result.input;
  if (form.$ref) form = form.$ref.replace(/^#\//, '').split('/').reduce((at, key) => at[key], file);
  for (const one of [schema, form]) {
    same(Object.keys(one.properties).sort(), [...RESULT, ...MORE].sort());
    same([...one.required].sort(), [...RESULT].sort());
    same([...one.properties.status.enum].sort(), Object.keys(NEEDS).sort());
  }
  const block = require('../lib/block/block.cjs').describe(from);
  for (const [status, fields] of Object.entries(NEEDS)) {
    // In the schema: what the conditions for this status ask for. In the command: what it says to a bare result.
    const fits = rule => { const s = rule.if?.properties?.status; return s && (s.const === status || (s.enum || []).includes(status)); };
    same([...new Set((schema.allOf || []).filter(fits).flatMap(rule => rule.then.required || []))].sort(), fields, status);
    const bare = without(resultFor({requestId: 'notes-1', sha256: sha('x')}, status), ...MORE);
    same(block.check('result', bare).map(f => f.field).sort(), fields, status);
  }
});

// ---------------------------------------------------------------- texts and roles

const SENTENCE = 'What leaves your workspace goes to the Publisher as a request; reading and local work are free. Load `publication.request` first.';
const MODULE = 'agents/base-assistant/modules/publication-request.md', CORE = 'instructions/assistant-core.md';
const RELEASED = 'sha256:c75fb9c0be2de2651854ef7c6bc2a462003f67bd9bd6c39a5f7a33fdbd98dd14'; // the definition of 0.6.1

test('the core text holds the sentence, and the module has its trigger, both inside their budgets', () => {
  const text = fs.readFileSync(payload(CORE), 'utf8'), {budget} = json(path.join(PKG, 'package-manifest.json')).contextualConduct;
  assert.ok(text.replace(/\s+/g, ' ').includes(SENTENCE));
  assert.ok(Buffer.byteLength(text) <= budget.maxCoreBytes, `${Buffer.byteLength(text)} bytes`);
  const map = json(payload('agents/base-assistant/context-map.json')), one = map.modules.find(m => m.id === 'base-assistant.publication');
  assert.ok(one && one.triggers.includes('publication.request') && one.resources.includes(MODULE), JSON.stringify(one));
  assert.ok(fs.statSync(payload(MODULE)).size <= map.budget.maxModuleBytes);
});

// A made-up package with one role on top of base-assistant, pinned at this revision.
function sampleRole(revision) {
  const {createPackage} = require('../lib/resources.cjs');
  const dir = folder(), project = folder(), name = '@made/sample', entry = 'agents/sample-writer/core.md', text = '# Sample writer\n';
  fs.mkdirSync(path.join(dir, 'payload', path.dirname(entry)), {recursive: true});
  fs.writeFileSync(path.join(dir, 'payload', entry), text);
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({name, version: '1.0.0'}));
  fs.writeFileSync(path.join(dir, 'package-manifest.json'), JSON.stringify({
    schemaVersion: 2, name, version: '1.0.0', entrypoints: {}, files: [{path: entry, owner: name, sha256: sha(text)}],
    roles: [{id: 'sample-writer', entry, context: [], delegation: [], extends: {id: 'base-assistant', revision}}],
  }));
  const made = createPackage({directory: dir, dependencies: [require('..')]});
  return contexts => made.resolveRole({consumer: project, roleId: 'sample-writer', contexts}).resources.map(r => r.path);
}

test('a role at the current or any prior revision gets the sentence and the module', () => {
  const {layer} = json(payload('agents/base-assistant/context-map.json'));
  const revisions = [layer.definition.revision, ...layer.priorRevisions.map(one => one.revision)];
  assert.ok(revisions.includes(RELEASED), 'the revision of the last release stays known');
  for (const revision of revisions) {
    const load = sampleRole(revision), got = load(['publication.request']);
    assert.ok(got.includes(CORE) && got.includes(MODULE), `${revision}: ${got}`);
    assert.ok(!load([]).includes(MODULE), 'only when it is asked for');
  }
});

test('a role at an unknown revision is refused by name', () => {
  assert.throws(() => sampleRole('sha256:' + 'f'.repeat(64))(['publication.request']), /sample-writer/);
});

test('the guard of the sole writer names the command', () => {
  const guard = require('../hooks/sole-writer.cjs');
  const d = guard.decide({session_id: 'S1', tool_name: 'Bash', tool_input: {command: 'gh issue edit 12 -R owner/repo --add-label ready'}, cwd: folder()}, ONE_WRITER, {CLAUDE_CODE_HOST_SESSION_ID: 'another'});
  assert.match(d.message, /publish prepare/);
});
