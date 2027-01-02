'use strict';
// Builds every profession template package from the one list, profession-templates.json.
// A new template is one new entry there. Usage: node scripts/build-professions.cjs [--check]
//   key             package name without the scope, and its folder below packages/
//   role            role id, when it differs from the package name
//   parent          base-assistant, or the package name of another template
//   baseRevision    the revision of the Base Assistant that an unchanged template was built on, as long as Assistant Base lists it.
//                   It loads with the present rules all the same, so a new text of the base asks no release of it.
//                   Without this field: the present one. A template that changes takes the present one
//   priorRevisions  every earlier revision of this template; roles pinned to one of them still load
const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const root = path.resolve(__dirname, '..');
// The oldest Assistant Base a template works with. Raise it only when a template needs a newer one: every template then needs a release.
// Wide on purpose: a template is a name, a role and a parent, so a new minor version of Assistant Base asks no release of it.
// tests/professions.test.cjs loads each template with the Assistant Base of this repository, in every run.
const BASE_RANGE = '>=0.6.0 <1.0.0';
const SCOPE = '@cadence-garden/', BASE = SCOPE + 'assistant-base', REVISION = /^sha256:[0-9a-f]{64}$/;
const json = value => JSON.stringify(value, null, 2) + '\n';
const digest = content => createHash('sha256').update(content).digest('hex');
const read = file => { try { return fs.readFileSync(file, 'utf8'); } catch (error) { if (error.code === 'ENOENT') return null; throw error; } };

// All files of all templates, computed from the list alone; nothing is written here.
function plan(at = root) {
  const list = JSON.parse(read(path.join(at, 'profession-templates.json')));
  const base = JSON.parse(read(path.join(at, 'packages/assistant-base/payload/agents/base-assistant/context-map.json'))).layer;
  const known = [base.definition.revision, ...(base.priorRevisions || []).map(p => p.revision)];
  const shared = Object.fromEntries(['LICENSE', 'NOTICE'].map(name => [name, read(path.join(at, name))]));
  const built = new Map(), roles = new Set(['base-assistant']);
  const build = (name, seen = []) => {
    if (built.has(name)) return built.get(name);
    if (seen.includes(name)) throw Error('Profession templates inherit in a circle: ' + [...seen, name].join(' -> '));
    const entry = Object.hasOwn(list, name) ? list[name] : null;
    if (!entry) throw Error('Unknown profession template: ' + name);
    const {title, role = name, version, parent, baseRevision, priorRevisions, ...rest} = entry;
    if (Object.keys(rest).length || !/^[a-z][a-z0-9-]+$/.test(name) || !/^[a-z][a-z0-9-]+$/.test(role) || !/^[A-Za-z ]+$/.test(title || '') || !/^\d+\.\d+\.\d+$/.test(version || '') || typeof parent !== 'string' || !Array.isArray(priorRevisions) || !priorRevisions.every(r => REVISION.test(r))) throw Error('Invalid entry in profession-templates.json: ' + name);
    if (baseRevision !== undefined && parent !== 'base-assistant') throw Error(`${name}: baseRevision belongs to a template whose parent is base-assistant`);
    if (baseRevision !== undefined && !known.includes(baseRevision)) throw Error(`${name}: Assistant Base does not list the baseRevision ${JSON.stringify(baseRevision)}`);
    if (roles.has(role)) throw Error('Role id used twice: ' + role);
    roles.add(role);
    const above = parent === 'base-assistant' ? null : build(parent, [...seen, name]);
    const up = {id: above ? above.role : 'base-assistant', revision: above ? above.revision : baseRevision ?? base.definition.revision, patterns: 'installed'};
    const entryFile = `professions/${name}/core.md`, contextMap = `professions/${name}/context-map.json`;
    const core = `# ${title}\n\nAbstract profession template. This revision adds no duties or Skills.\n`;
    const revisionWith = parentRevision => 'sha256:' + digest(json({id: role, parent: {...up, revision: parentRevision}, core, modules: []})), revision = revisionWith(up.revision);
    if (priorRevisions.includes(revision)) throw Error(`${name}: its present revision stands among its earlier ones`);
    const owner = SCOPE + name, peers = {[BASE]: BASE_RANGE, ...(above ? {[SCOPE + parent]: '^' + above.version} : {})};
    const layer = {id: role, definition: {source: owner, revision}, ...(priorRevisions.length ? {priorRevisions: priorRevisions.map(r => ({revision: r}))} : {})};
    const files = {
      ['payload/' + entryFile]: core,
      ['payload/' + contextMap]: json({version: 1, core: [entryFile], modules: [], budget: {maxCoreBytes: 512, maxCoreResources: 1}, layer})
    };
    const listed = Object.keys(files).sort().map(key => ({path: key.slice('payload/'.length), owner, sha256: digest(files[key])}));
    Object.assign(files, shared, {
      'README.md': `# ${title}\n\nAbstract profession template for [Cadence](https://github.com/cadence-garden) assistants.\nIts role id is \`${role}\` and its parent role is \`${up.id}\`.\n\n**This template is still empty.** It adds no duties, Skills or permissions yet; the knowledge of the\nprofession comes in later versions.\n\nOn its own the package does nothing, and it cannot be started as an assistant. You normally do not\ninstall it by hand: a process package names it as a peer dependency, and the assistants of\nthat process extend its role.\n\nThis package is generated from \`profession-templates.json\` at the top of its repository.\n\n## Licence\n\n[Apache-2.0](LICENSE). See [NOTICE](NOTICE).\n`,
      'index.cjs': `'use strict';\nmodule.exports = require('${BASE}/resources').createPackage({\n  directory: __dirname,\n  dependencies: [${Object.keys(peers).reverse().map(p => `require('${p}')`).join(', ')}]\n});\n`,
      'package.json': json({name: owner, version, description: `${title}: abstract profession template for Cadence assistants.`, license: 'Apache-2.0', engines: {node: '>=22'}, author: 'Cadence', homepage: 'https://github.com/cadence-garden', repository: {type: 'git', url: 'git+https://github.com/cadence-garden/assistants.git', directory: 'packages/' + name}, main: 'index.cjs', exports: {'.': './index.cjs', './package.json': './package.json', './manifest': './package-manifest.json'}, files: ['index.cjs', 'payload/', 'package-manifest.json', 'LICENSE', 'NOTICE'], peerDependencies: peers}),
      'package-manifest.json': json({schemaVersion: 2, name: owner, version, entrypoints: {}, contextualConduct: {version: 1, core: [], modules: []}, baseline: [], ordinaryContext: [], roles: [{id: role, entry: entryFile, domain: 'profession', abstract: true, internal: true, context: [], delegation: [], contextMap, extends: up}], roleExtensions: [], capabilities: [], capabilityExtensions: [], discoveryLinks: [], files: listed})
    });
    const one = {name, role, version, revision, revisionWith, stale: !above && up.revision !== base.definition.revision, priorRevisions, parent, folder: path.join(at, 'packages', name), contextMap: 'payload/' + contextMap, files};
    built.set(name, one);
    return one;
  };
  for (const name of Object.keys(list)) build(name);
  return [...built.values()];
}

// A revision that was built once must stay loadable, so it may not leave the list; a changed template is a new release.
function lostRevisions(templates) {
  return templates.flatMap(t => {
    const layer = JSON.parse(read(path.join(t.folder, t.contextMap)) || '{}').layer;
    const version = JSON.parse(read(path.join(t.folder, 'package.json')) || '{}').version;
    // Only the base has changed: the template may stay as it is.
    const pin = JSON.parse(read(path.join(t.folder, 'package-manifest.json')) || '{}').roles?.[0]?.extends?.revision;
    if (layer && t.parent === 'base-assistant' && !t.stale && layer.definition.revision !== t.revision && pin && layer.definition.revision === t.revisionWith(pin)) return [`${t.name}: only Assistant Base has changed; add "baseRevision": "${pin}" in profession-templates.json, and the template stays as it is`];
    const known = layer ? [layer.definition.revision, ...(layer.priorRevisions || []).map(p => p.revision)] : [];
    return [
      ...known.filter(r => r !== t.revision && !t.priorRevisions.includes(r)).map(r => `${t.name} changed: add its earlier revision "${r}" to priorRevisions in profession-templates.json`),
      ...(layer && layer.definition.revision !== t.revision && version === t.version ? [`${t.name} changed: raise its version ${version} in profession-templates.json`] : []),
      ...(layer && layer.definition.revision !== t.revision && t.stale ? [`${t.name} changed: remove its baseRevision in profession-templates.json, so that it takes the present one`] : [])
    ];
  });
}
const walk = (folder, prefix = '') => fs.readdirSync(folder, {withFileTypes: true}).flatMap(e => e.isDirectory() ? walk(path.join(folder, e.name), prefix + e.name + '/') : [prefix + e.name]);
function run({at = root, check = false} = {}) {
  // Where only the base has changed, the templates below follow by themselves, so nothing else is said.
  const templates = plan(at), all = lostRevisions(templates), base = all.filter(p => p.includes(': only Assistant Base has changed; ')), problems = base.length ? base : all;
  if (problems.length) throw Error(problems.join('\n'));
  for (const t of templates) {
    for (const [name, content] of Object.entries(t.files)) {
      const file = path.join(t.folder, name);
      if (read(file) === content) continue;
      if (check) throw Error(`Stale profession template: packages/${t.name}/${name}; run npm run build`);
      fs.mkdirSync(path.dirname(file), {recursive: true});
      fs.writeFileSync(file, content);
    }
    const extra = walk(t.folder).filter(name => !Object.hasOwn(t.files, name));
    if (extra.length) throw Error(`Unexpected file in packages/${t.name}: ${extra.join(', ')}`);
  }
  return templates;
}
module.exports = {plan, run};
if (require.main === module) {
  const check = process.argv.includes('--check');
  try { console.log(run({check}).length + ' profession templates ' + (check ? 'verified' : 'built')); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
