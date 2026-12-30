'use strict';
// The way of a release, once for every package and in the order of a release, into a registry on this machine.
// Nothing reaches npm. The publishing command and its npm are read from publish.yml, so they cannot differ from it.
// Not rehearsed, because only a real release has them: the sign-in to npm and the provenance.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {registry, run} = require('./local-registry.cjs');
const {order, read} = require('./release-order.cjs');
const root = path.resolve(__dirname, '..');

async function main() {
  const workflow = fs.readFileSync(path.join(root, '.github/workflows/publish.yml'), 'utf8');
  const only = pattern => { const found = [...workflow.matchAll(pattern)]; assert.equal(found.length, 1, `publish.yml: expected one line like ${pattern}`); return found[0][1]; };
  const npm = only(/^ *- run: npm install -g (npm@\d+\.\d+\.\d+)$/gm), words = only(/^ *npm (publish .*)$/gm).split(' ');
  assert(words.includes('--provenance'), 'a release has provenance');
  for (const mode of ['tag', 'wait']) assert(workflow.includes('node scripts/ci-check.cjs ' + mode), 'publish.yml no longer calls ' + mode);

  const packages = order(read([path.join(root, 'packages')])), place = await registry({hide: packages.map(p => p.name + '@' + p.version)});
  try {
    for (const p of packages) {
      const name = p.name.split('/')[1], tag = `${name}-v${p.version}`;
      const env = {...place.env, GITHUB_EVENT_NAME: 'release', GITHUB_REF: 'refs/tags/' + tag, RELEASE_TAG: tag, CADENCE_REHEARSAL_REGISTRY: place.origin};
      const step = async (what, program, args, options) => { const {status, text} = await run(program, args, {env, ...options}); assert.equal(status, 0, `${tag}, ${what}:\n${text.slice(-3000)}`); return text.trim(); };
      const check = mode => step(mode, process.execPath, ['scripts/ci-check.cjs', mode], {cwd: root});
      assert.equal(await check('tag'), name);
      await check('wait');
      await step('publish', 'npx', ['-y', npm, ...words.filter(word => word !== '--provenance')], {cwd: path.join(root, 'packages', name), shell: process.platform === 'win32'});
      const there = await (await fetch(place.origin + p.name.replace('/', '%2f'))).json();
      assert.equal(there['dist-tags'].latest, p.version, tag + ' is not the latest one after its release');
      console.log(tag + ': tag, dependencies and publishing hold');
    }
  } finally { place.close(); }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
