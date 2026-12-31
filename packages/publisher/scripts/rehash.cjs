'use strict';
// Writes the list of files with their sums into package-manifest.json, or checks it (--check).
const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const root = path.resolve(__dirname, '..'), payload = path.join(root, 'payload'), file = path.join(root, 'package-manifest.json');
const {name, version} = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')), before = fs.readFileSync(file, 'utf8');
const files = fs.readdirSync(payload, {recursive: true, withFileTypes: true}).filter(e => e.isFile())
  .map(e => path.relative(payload, path.join(e.parentPath, e.name)).replaceAll('\\', '/')).sort()
  .map(one => ({path: one, owner: name, sha256: createHash('sha256').update(fs.readFileSync(path.join(payload, one))).digest('hex')}));
const now = JSON.stringify({...JSON.parse(before), name, version, files}, null, 2) + '\n';
if (process.argv.includes('--check')) { if (now !== before) { console.error('The manifest of the Publisher is out of date; run npm run build'); process.exit(1); } }
else fs.writeFileSync(file, now);
console.log('manifest ' + (process.argv.includes('--check') ? 'current' : 'written'));
