// Two checks of `doctor`, read-only, each answer a warning.
// Who writes outside: without a named writer every request for a publication is held, and the
// guard sole-writer lets every session write, because it does not know whom to stop.
import {readText} from './plain-input.mjs';
import fs from 'node:fs';
import path from 'node:path';
import {configRules} from './hook-config.mjs';
import {HOOK_CONFIG} from './hook-sets.mjs';

const NAME='ask the Gardener to set it up: it proposes the folder of the writer (hooks config propose writer --dir workspaces/publisher), and your yes in the chat names it.';
export function outsideWarnings(root,packageDir,now=new Date()){
 const file=path.join(root,HOOK_CONFIG);let cfg={};
 if(fs.existsSync(file)){
  try{cfg=JSON.parse(readText(file));}catch{cfg=null;}
  if(!cfg||typeof cfg!=='object'||Array.isArray(cfg))return [`${HOOK_CONFIG} cannot be read, so nobody can tell who writes outside: requests for publication are held until the person restores this file.`];
 }
 const sw=cfg.soleWriter||{},named=[sw.writerSessions,sw.writerDirs].some(v=>Array.isArray(v)&&v.length),out=[];
 if(!named)out.push(`No writer is named for this project: requests for publication are held, and the guard for outward writes stops nobody. To change that, ${NAME}`);
 const off=sw.off;
 if(off&&configRules(root,packageDir)?.switchOn?.(cfg,'soleWriter.off',now))out.push(`The guard for outward writes is switched off until ${off.expires} (${off.reason}): any session can write outside.`);
 return out;
}

// The files of the project that an entry names (a link, or the import of Claude Code) and that are not there.
// An entry whose first file is missing starts no assistant, and nothing else says so.
const ENTRIES=['AGENTS.md','CLAUDE.md','GEMINI.md'];
export function entryWarnings(root){
 const out=[];
 for(const name of ENTRIES){
  let text;try{text=fs.readFileSync(path.join(root,name),'utf8');}catch{continue;}
  const plain=text.replace(/```[\s\S]*?```|~~~[\s\S]*?~~~/g,'').replace(/`[^`\n]*`/g,'');
  const named=[...plain.matchAll(/\]\(\s*<?([^)>\s]+)>?[^)]*\)/g),...plain.matchAll(/^@(\S+)\s*$/gm)].map(m=>m[1].replace(/[?#].*$/,''));
  for(const target of new Set(named)){
   if(!target||/^[a-z][a-z0-9+.-]*:|^[~/\\]/i.test(target))continue; // an address, or a place outside the project
   let way=target;try{way=decodeURIComponent(target);}catch{}
   if(!fs.existsSync(path.resolve(root,way)))out.push(`${name} names ${target}, which is not there, so whoever starts from it does not get these instructions. Correct the path, or install the package that brings the file.`);
  }
 }
 return out;
}
