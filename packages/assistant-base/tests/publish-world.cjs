'use strict';
// A temporary project for the tests of `publish`: a git repository, one station, a text and, if wanted, a writer.
// It calls the real program; only the files that the contract names are looked at.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const {spawnSync} = require('node:child_process');

const PKG = path.resolve(__dirname, '..');
const BIN = path.join(PKG, 'bin', 'cadence-assistant-base.cjs');
const ME = 'example/requester', WRITER = 'example/writer';
const TEXT = '# Notes\r\n\r\nThe first version is out.\r\n';
const sha = data => crypto.createHash('sha256').update(data).digest('hex');
const now = () => new Date().toISOString();
const ONE_WRITER = {soleWriter: {writerSessions: [WRITER]}};

const made = [];
function folder() {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'publish-')));
  made.push(dir);
  return dir;
}
process.on('exit', () => { for (const dir of made) fs.rmSync(dir, {recursive: true, force: true, maxRetries: 3}); });

// Nothing of the calling session may reach the program, above all no repository and no project folder.
function cleanEnv(more) {
  const env = {...process.env};
  for (const name of Object.keys(env)) if (/^(GIT_|CLAUDE|CADENCE_)/i.test(name) && name !== 'CADENCE_PYTHON') delete env[name];
  return {...env, ...more};
}
const NO_PYTHON = {CADENCE_PYTHON: path.join(os.tmpdir(), 'no-such-python-for-publish')};

// python: true lets the program look for a real interpreter; otherwise it finds none, which also makes the call fast.
function world({config = ONE_WRITER, python = false} = {}) {
  const root = folder(), project = path.join(root, 'project');
  const at = file => path.join(project, file);
  const put = (file, data) => { fs.mkdirSync(path.dirname(at(file)), {recursive: true}); fs.writeFileSync(at(file), data); };
  const git = (...args) => {
    const r = spawnSync('git', args, {cwd: project, env: cleanEnv(), encoding: 'utf8'});
    if (r.status !== 0) throw Error(`git ${args[0]}: ${r.stderr || r.error}`);
    return r.stdout.trim();
  };
  const setConfig = c => (c === null ? fs.rmSync(at('.cadence/hooks/config.json'), {force: true}) : put('.cadence/hooks/config.json', typeof c === 'string' ? c : JSON.stringify(c)));
  put('notes/text.md', TEXT);
  fs.writeFileSync(path.join(root, 'outside.md'), TEXT);
  git('init', '-q');
  git('config', 'user.name', 'Example');
  git('config', 'user.email', 'example@example.invalid');
  setConfig(config);

  const bin = args => {
    const r = spawnSync(process.execPath, [BIN, ...args], {cwd: project, env: cleanEnv(python ? {} : NO_PYTHON), encoding: 'utf8'});
    let out;
    try { out = JSON.parse(r.stdout); } catch { throw Error(`no JSON from ${args.join(' ')}: ${r.stdout}${r.stderr}`); }
    return {status: r.status, out};
  };
  let count = 0;
  const call = (operation, input, options = []) => {
    const words = ['publish', operation];
    if (input !== undefined) { const file = `in/${count += 1}.json`; put(file, JSON.stringify(input)); words.push(file); }
    return bin([...words, ...options]);
  };
  const good = ({status, out}) => {
    if (status !== 0 || out.ok === false) throw Error(`refused: ${JSON.stringify(out)}`);
    return out;
  };
  const questions = at('.cadence/questions');
  const files = () => (fs.existsSync(questions) ? fs.readdirSync(questions, {recursive: true, withFileTypes: true}) : [])
    .filter(e => e.isFile()).map(e => path.join(e.parentPath, e.name)).sort();

  const saved = spawnSync(process.execPath, [BIN, 'question', 'station', 'station.json'], {cwd: (put('station.json', JSON.stringify({owner: 'requester', address: ME, up: null, down: []})), project), env: cleanEnv(NO_PYTHON), encoding: 'utf8'});
  if (saved.status !== 0) throw Error(`no station: ${saved.stdout}${saved.stderr}`);

  return {
    root, project, at, put, git, setConfig, bin, call, files,
    prepare: input => good(call('prepare', input)),
    result: (input, sender = WRITER) => good(call('result', input, ['--sender', sender])),
    withdraw: input => good(call('withdraw', input)),
    looked: input => good(call('looked', input)),
    status: input => good(call('status', input)),
    // The list of `status`, as a plain list or as the one list in a record.
    open() { const out = good(call('status')); return Array.isArray(out) ? out : Object.values(out).find(Array.isArray); },
    events: () => files().filter(f => f.endsWith('.link') && f.split(path.sep).includes('orders')),
    // Name and sum of each saved file: equal before and after means that nothing was saved.
    snapshot: () => files().map(f => `${path.relative(project, f)} ${sha(fs.readFileSync(f))}`),
    request: answer => JSON.parse(fs.readFileSync(at(answer.place), 'utf8')),
  };
}

const facts = (more = {}) => ({
  text: 'notes/text.md', action: 'update', target: {binding: 'example-notes'}, why: 'The page is old.',
  allowedBy: 'order 12 of the owner', seen: {text: 'The old notes.', at: now()}, next: 'Close the task of the notes.', ...more,
});
const without = (record, ...names) => Object.fromEntries(Object.entries(record).filter(([name]) => !names.includes(name)));

// A result of the writer for this answer, with what its status needs.
function resultFor(answer, status, more = {}) {
  const needs = {
    done: {remote_ref: 'example/page/1', sent_sha256: sha(TEXT), readback: {at: now(), sha256: sha(TEXT), text: TEXT}},
    partial: {reason: 'One of two parts is there.'}, uncertain: {reason: 'The line broke off.'}, 'not-done': {reason: 'The page is locked.'},
    question: {question: 'Which of the two pages is meant?'},
  }[status];
  return {schema: 'cadence-publication-result-v1', request_id: answer.requestId, request_sha256: answer.sha256, status, at: now(), ...needs, ...more};
}

module.exports = {PKG, ME, WRITER, TEXT, ONE_WRITER, sha, now, folder, world, facts, without, resultFor};
