'use strict';
// Builds payload/ and the manifest of the Publisher's package from the two roles in the toolshed of Assistant Base.
// Until these leave Assistant Base they have one source: change them there, then run `npm run build`.
// The other files of the package are written by hand. Its name stands in its package.json and README, and its folder here.
// Usage: node scripts/build-publisher.cjs [--check]
const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const root = path.resolve(__dirname, '..');
const FOLDER = 'publisher';
const ROLES = ['instance-crud', 'publisher'], PARTS = [...ROLES.map(role => 'agents/' + role), 'skills/crud', 'skills/publisher'];
const at = path.join(root, 'packages', FOLDER), from = path.join(root, 'packages/assistant-base/toolshed');
const list = dir => fs.existsSync(dir) ? fs.readdirSync(dir, {recursive: true, withFileTypes: true}).filter(e => e.isFile()).map(e => path.relative(dir, path.join(e.parentPath, e.name)).replaceAll('\\', '/')).sort() : [];

// Every generated file with its content.
function plan() {
  const {name, version} = JSON.parse(fs.readFileSync(path.join(at, 'package.json'), 'utf8'));
  // The programs and schemas that stay in Assistant Base are named there; what moves is named in this package.
  const moved = text => text.replaceAll('<assistant-base root>/toolshed/payload/', '<publisher package root>/payload/')
    .replaceAll('(resolve the root from `@cadence-garden/assistant-base/package.json`)', `(resolve \`<assistant-base root>\` from \`@cadence-garden/assistant-base/package.json\` and \`<publisher package root>\` from \`${name}/package.json\`)`);
  const files = Object.fromEntries(PARTS.flatMap(part => list(path.join(from, 'payload', part)).map(file => [`${part}/${file}`, moved(fs.readFileSync(path.join(from, 'payload', part, file), 'utf8'))])));
  const source = JSON.parse(fs.readFileSync(path.join(from, 'package-manifest.json'), 'utf8')), ours = id => ROLES.includes(id);
  const manifest = {...source, name, version,
    contextualConduct: {...source.contextualConduct, modules: source.contextualConduct.modules.filter(m => ours(m.id.split('.')[0]))},
    roles: source.roles.filter(r => ours(r.id)), capabilities: source.capabilities.filter(c => ours(c.actor)),
    files: Object.keys(files).sort().map(file => ({path: file, owner: name, sha256: createHash('sha256').update(files[file]).digest('hex')}))};
  return {...Object.fromEntries(Object.entries(files).map(([file, text]) => ['payload/' + file, text])), 'package-manifest.json': JSON.stringify(manifest, null, 2) + '\n'};
}
function build(check) {
  const files = plan(), there = file => { try { return fs.readFileSync(path.join(at, file), 'utf8'); } catch { return null; } };
  const stale = [...Object.keys(files).filter(file => there(file) !== files[file]), ...list(path.join(at, 'payload')).map(file => 'payload/' + file).filter(file => !(file in files))];
  if (check) { if (stale.length) throw Error(`The package of the Publisher differs from its source; run npm run build: ${stale.join(', ')}`); return files; }
  fs.rmSync(path.join(at, 'payload'), {recursive: true, force: true});
  for (const [file, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(at, file)), {recursive: true}); fs.writeFileSync(path.join(at, file), text); }
  return files;
}
module.exports = {FOLDER};
if (require.main === module) {
  const check = process.argv.includes('--check');
  try { console.log(`Publisher package ${check ? 'verified' : 'written'}: ${Object.keys(build(check)).length} generated files`); } catch (error) { console.error(error.message); process.exitCode = 1; }
}
