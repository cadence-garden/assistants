'use strict';
// A small npm registry for one job, on this machine only. It passes on what npm offers and adds what is put into it,
// so that a job can see the state after a release that has not happened. It keeps everything in memory.
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const {execFileSync, spawn} = require('node:child_process');
const UPSTREAM = 'https://registry.npmjs.org/';

const numbers = version => version.split('.').map(Number);
const higher = (a, b) => { const x = numbers(a), y = numbers(b), i = [0, 1, 2].find(n => x[n] !== y[n]); return i !== undefined && x[i] > y[i]; };
const highest = versions => versions.filter(v => /^\d+\.\d+\.\d+$/.test(v)).reduce((a, b) => !a || higher(b, a) ? b : a, undefined);

// hide: versions such as @scope/name@1.2.3 that npm may have, and that count as not released until they are put here.
async function registry({hide = []} = {}) {
  const added = new Map(), hidden = new Set(hide);
  let origin;
  const own = name => added.get(name) ?? added.set(name, new Map()).get(name);
  const put = (name, manifest, tarball) => own(name).set(manifest.version, {manifest, tarball});
  async function description(name) {
    const answer = await fetch(UPSTREAM + name.replace('/', '%2f'));
    if (!answer.ok && answer.status !== 404) throw Error(`npm answered ${answer.status} for ${name}`);
    const all = answer.ok ? await answer.json() : {name, versions: {}, 'dist-tags': {}};
    for (const version of Object.keys(all.versions)) if (hidden.has(name + '@' + version)) delete all.versions[version];
    if (!all.versions[all['dist-tags'].latest]) all['dist-tags'].latest = highest(Object.keys(all.versions));
    for (const [version, {manifest, tarball}] of own(name)) {
      all.versions[version] = {...manifest, _id: name + '@' + version, dist: {
        tarball: `${origin}${name}/-/${name.split('/').pop()}-${version}.tgz`,
        integrity: 'sha512-' + crypto.createHash('sha512').update(tarball).digest('base64'),
        shasum: crypto.createHash('sha1').update(tarball).digest('hex')
      }};
      all['dist-tags'].latest = version;
    }
    return Object.keys(all.versions).length ? all : null;
  }
  async function answer(request) {
    const place = decodeURIComponent(request.url.split('?')[0]).slice(1), file = /^((?:@[^/]+\/)?[^/]+)\/-\/[^/]*?-(\d+\.\d+\.\d+[^/]*)\.tgz$/.exec(place);
    if (place.startsWith('-/')) return [404, {error: 'not here'}]; // such as the audit
    if (request.method === 'PUT') {
      const parts = []; for await (const part of request) parts.push(part);
      const body = JSON.parse(Buffer.concat(parts)), there = (await description(place))?.versions ?? {};
      for (const [version, manifest] of Object.entries(body.versions)) {
        if (there[version]) return [403, {error: `${place}@${version} is already there`}];
        const [attachment] = Object.values(body._attachments);
        put(place, manifest, Buffer.from(attachment.data, 'base64'));
      }
      return [201, {ok: true}];
    }
    if (request.method !== 'GET') return [404, {error: 'not here'}];
    if (!file) { const all = await description(place); return all ? [200, all] : [404, {error: 'not found'}]; }
    const [, name, version] = file, mine = own(name).get(version);
    if (mine) return [200, mine.tarball];
    if (hidden.has(name + '@' + version)) return [404, {error: 'not found'}];
    const given = await fetch(UPSTREAM + place);
    return [given.status, Buffer.from(await given.arrayBuffer())];
  }
  const server = http.createServer((request, response) => answer(request)
    .catch(error => { console.error(`registry: ${request.method} ${request.url}: ${error.message}`); return [502, {error: error.message}]; })
    .then(([status, body]) => { const bytes = Buffer.isBuffer(body); response.writeHead(status, {'content-type': bytes ? 'application/octet-stream' : 'application/json'}); response.end(bytes ? body : JSON.stringify(body)); }));
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  origin = `http://127.0.0.1:${server.address().port}/`;

  // The settings of npm for everything that is started: this registry, an empty cache and nobody's own settings.
  const room = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'registry-')), settings = path.join(room, 'npmrc');
  fs.writeFileSync(settings, `${origin.slice('http:'.length)}:_authToken=${crypto.randomUUID()}\n`); // npm publishes only with some sign-in; this registry reads none
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^npm_config_|^NODE_AUTH_TOKEN$/i.test(name)));
  Object.assign(env, {npm_config_registry: origin, npm_config_cache: path.join(room, 'cache'), npm_config_userconfig: settings, npm_config_update_notifier: 'false'});
  return {origin, env, room, close: () => { server.closeAllConnections(); server.close(); },
    // Puts a packed file in directly, also in place of a released version with the same number.
    add: file => {
      const manifest = JSON.parse(execFileSync('tar', ['-xzOf', path.basename(file), 'package/package.json'], {cwd: path.dirname(file), encoding: 'utf8'}));
      put(manifest.name, manifest, fs.readFileSync(file));
      return manifest;
    }};
}

// Starts a program and shows its output. It does not block: the registry lives in the same process.
const run = (program, words, options = {}) => new Promise((done, failed) => {
  const child = spawn(program, words, {...options, stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true});
  let text = ''; child.stdout.setEncoding('utf8').on('data', part => { text += part; });
  child.on('error', failed); child.on('close', status => done({status, text}));
});
// Packs a folder as a release does and returns the place of the file.
function pack(folder, to) {
  const before = new Set(fs.readdirSync(to));
  execFileSync('npm', ['pack', '--workspaces=false', '--ignore-scripts', '--silent', '--pack-destination', to], {cwd: folder, stdio: ['ignore', 'ignore', 'inherit'], shell: process.platform === 'win32'});
  return path.join(to, fs.readdirSync(to).find(file => !before.has(file)));
}
module.exports = {registry, run, pack};
