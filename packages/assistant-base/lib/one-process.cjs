'use strict';
// One process per project. A process package says so itself: "cadence": {"process": "<name>", "replaces": ["<old package>"]}.
// No process is named here, and none has to name another.
const fs = require('node:fs');
const path = require('node:path');
const SCOPE = '@cadence-garden';
function oneProcess(modules) {
  let names;
  try { names = fs.readdirSync(path.join(modules, SCOPE)); } catch { return; }
  const installed = names.flatMap(name => { try { return [JSON.parse(fs.readFileSync(path.join(modules, SCOPE, name, 'package.json'), 'utf8'))]; } catch { return []; } });
  const processes = installed.filter(p => p.cadence?.process), title = p => p.name + ' ' + p.version;
  for (const owner of processes) for (const old of installed) if ((owner.cadence.replaces || []).includes(old.name))
    throw Error(title(owner) + ' already contains what ' + title(old) + ' brought. Remove the old package: npm uninstall ' + old.name);
  if (processes.length > 1) throw Error('A project has one process, but ' + processes.map(title).join(' and ') + ' are installed. Keep one and remove the other: ' + processes.map(p => 'npm uninstall ' + p.name).join(', or '));
}
// For a package that is being loaded: only an installed one is asked, never a source folder.
function oneProcessAt(directory, metadata) {
  const modules = path.resolve(directory, ...metadata.name.split('/').map(() => '..'));
  if (metadata.cadence?.process && path.basename(modules) === 'node_modules') oneProcess(modules);
}
module.exports = {oneProcess, oneProcessAt};
