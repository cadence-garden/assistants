'use strict';
// The row `Flag` of a ticket: four values, and no row means `default`, which is how every ticket
// travels without it. A forgotten flag may cost a message, never a task.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const ticket = require('../hooks/ticket-channel.cjs');
const rules = require('../hooks/rules-card.cjs');

const PAYLOAD = path.resolve(__dirname, '../payload');
const send = message => ticket.decide({tool_name: 'SendMessage', tool_input: {to: 'x', message}}, null);
const request = (flag, reply = 'No') => ['## Request card', '| Field | Value |', '|---|---|', '| From \u2192 to | a \u2192 b |',
  ...(flag === null ? [] : [`| **Flag** | ${flag} |`]), '| Request | Draft the plan. |', `| Reply required | ${reply} |`,
  ...(/^yes/i.test(reply) ? ['| Callback | resume a with the plan |'] : [])].join('\n');
const callback = flag => `# Callback: resume \`a\`\n${flag === null ? '' : `**Flag:** ${flag}\n`}**Result:** three risks listed.`;
const status = '| From \u2192 to | b \u2192 a |\n| Flag | status |\n| Result | The plan is drafted. |\n| Next | rest |';

test('no flag and `default` mean the same, for a request and for a Callback', () => {
  for (const make of [request, callback, f => request(f, 'Yes, the plan')]) {
    const plain = ticket.check(make(null));
    assert.strictEqual(plain.ok, true);
    assert.ok(!('flag' in plain), 'a ticket without the row is judged exactly as before');
    for (const flag of ['default', '`default`', 'Default']) assert.deepStrictEqual([flag, ticket.check(make(flag))], [flag, plain]);
  }
});

test('`tasks` and `stop` travel as messages', () => {
  for (const flag of ['tasks', 'stop', '`stop`', 'Tasks']) {
    assert.deepStrictEqual([flag, send(request(flag, 'Yes, a task or rest')).decision], [flag, 'allow']);
    assert.deepStrictEqual([flag, send(request(flag)).decision], [flag, 'allow']);
  }
  assert.strictEqual(send(callback('stop')).decision, 'allow');
  assert.deepStrictEqual(ticket.check(callback('Stop')), {ok: true, kind: 'callback', flag: 'stop'});
  assert.match(send(request('stop').replace(/\| Request \|.*\n/, '')).reason, /lacks Request/, 'a flag replaces no field');
});

test('a value outside the four is refused, with the row and the right form', () => {
  for (const flag of ['', 'urgent', 'status, stop', 'none', 'work', '<fill>']) {
    for (const body of [request(flag), request(flag, 'Yes')]) {
      const r = send(body);
      assert.deepStrictEqual([flag, r.decision], [flag, 'redirect']);
      assert.match(r.message, /row `Flag`/);
      for (const v of ticket.FLAGS) assert.ok(r.message.includes(`\`${v}\``), v);
      assert.match(r.message, /leave the row out/);
      assert.match(r.message, /`status` is only for a closing text/, 'status is not offered as a way to send');
      assert.doesNotMatch(r.message, /Rewrite the body/);
    }
  }
  assert.strictEqual(send(callback('urgent')).decision, 'redirect');
  assert.strictEqual(send(callback('')).decision, 'redirect', 'an empty line does not take the next one for its value');
  assert.match(send(request('stop') + '\nFlag: default').reason, /several rows/);
  assert.strictEqual(send(request('stop') + '\n**Flag:** Stop').decision, 'allow', 'the same value twice');
});

test('`status` is never sent: not with a wanted reply, not on a Callback, not at all', () => {
  const wanted = send(request('status', 'Yes, the plan'));
  assert.strictEqual(wanted.decision, 'redirect');
  assert.match(wanted.reason, /somebody waits/);
  assert.match(wanted.message, /leave the row out/);
  assert.match(send(request('status').replace('| Reply required | No |', '| Callback | resume a |')).reason, /somebody waits/, 'a Callback alone asks for a reply');
  const answer = send(callback('status'));
  assert.strictEqual(answer.decision, 'redirect');
  assert.match(answer.reason, /`default`/);
  for (const body of [request('status'), status, '## Status ticket\n' + status]) {
    const r = send(body);
    assert.strictEqual(r.decision, 'redirect');
    assert.match(r.reason, /closing text/);
    assert.match(r.message, /From \u2192 to, Flag, Result and Next/);
    assert.doesNotMatch(r.message, /Rewrite the body|as a Request card/, 'no advice to send it after all');
  }
});

test('a table, a quote or a sentence about flags is not the flag of the ticket', () => {
  const more = ['| Flag | Meaning |\n|---|---|\n| --force | overwrites |', '| Flag | When | Way |\n|---|---|---|\n| `status` | a state | closing text |',
    '```\n| Flag | status |\n```', '```markdown\nFlag: status\n```',
    '````\n```\nFlag: status\n```\n````', '> ```\n> Flag: status\n> ```', '> Flag: status', 'Flag: --force', '- `Flag: --force`', '- Flag: `-f`', 'The row Flag: status was wrong.'];
  for (const text of more) for (const make of [callback, request]) assert.deepStrictEqual([text, send(`${make(null)}\n\n${text}`).decision], [text, 'allow']);
  assert.strictEqual(send(JSON.stringify({request_id: 'q1', question: 'Which flag?', sources_checked: ['handoff']})).decision, 'allow');
  assert.strictEqual(ticket.check(JSON.stringify({request_id: 'q1', question: 'Which?', sources_checked: ['handoff'], flag: 'stop'})).flag, 'stop');
  const json = flag => ticket.check(JSON.stringify({request_id: 'q1', question: 'Which?', sources_checked: ['handoff'], flag})).ok;
  assert.deepStrictEqual([null, false, 3, {toString: 1}, ''].map(json), [true, false, false, false, false]);
});

test('a delegate sees the flags at every turn, and its garden keeps room for three lines', () => {
  const delegate = {role: 'reviewer', parent: 'local_p1'}, garden = ['one of the garden', 'two of the garden', 'three of the garden'];
  const at = lines => rules.decide({hook_event_name: 'UserPromptSubmit'}, delegate, {rulesCard: {lines}});
  assert.strictEqual(at([]).text.split('\n').filter(l => /From \u2192 to, Flag: status, Result, Next/.test(l) && /Flag: tasks/.test(l) && /Flag: stop/.test(l)).length, 1);
  const full = at(garden);
  assert.ok(!full.cut && full.text.split('\n').length <= rules.MAX_LINES);
  for (const line of garden) assert.ok(full.text.includes(line), line);
  for (const said of ['question card: Question:', 'Request card, with the Callback attached', 'Never end a turn "waiting"']) assert.ok(full.text.includes(said), said);
  assert.strictEqual(send(callback(null) + '\n' + full.text).decision, 'allow', 'the card quoted in a Callback sets no flag');
});
test('the rule stands once, on the page on communication, and names the same values as the hook', () => {
  const read = name => String(fs.readFileSync(path.join(PAYLOAD, name))).split(/\r?\n/).join('\n');
  const page = read('docs/process/standards/agent-communication.md');
  const part = page.slice(page.indexOf('## Flag'), page.indexOf('## Request card'));
  assert.deepStrictEqual([...part.matchAll(/^\| `(\w+)`/gm)].map(m => m[1]), ticket.FLAGS);
  const templates = ['request-card', 'callback-ticket'].map(t => `cadence-patterns/templates/${t}.md`);
  for (const f of [...templates, 'agents/base-assistant/modules/cards-and-callbacks.md']) assert.match(read(f), /agent-communication\.md#flag\)/, f);
});
