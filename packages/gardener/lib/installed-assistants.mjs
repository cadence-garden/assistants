// The assistants that a project installed as packages beside the Gardener: which packages count, their roles,
// and the reason for each that cannot be used. No name of an assistant stands here.
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {ASSISTANT_BASE_PLANT,GARDENER,NAME,layerRoot,loadInstalledPlant,projectMode} from './plant-package.mjs';
import {ownRoleIds} from './role.mjs';

const SCOPE=GARDENER.slice(0,GARDENER.indexOf('/')+1); // of a package that is not there only its name is known

const BASE_ROLE='base-assistant';
// With a byte order mark in front, as npm and Node read it too.
const json=file=>{try{const value=JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));return value&&typeof value==='object'?value:null;}catch{return null;}};
const broken=file=>fs.existsSync(file)&&json(file)===null;
const outside=(folder,file)=>{const to=path.relative(folder,file);return to==='..'||to.startsWith('..'+path.sep)||path.isAbsolute(to);};

// Read as data only: a package that does not count is never loaded.
function candidates(root,plant){
 const project=json(path.join(root,'package.json')),named=[...new Set([...Object.keys(project?.dependencies??{}),...Object.keys(project?.devDependencies??{})])];
 let realRoot;try{realRoot=fs.realpathSync(root);}catch{return [];}
 const unread=(name,folder,file)=>[{name,folder,ids:[],unread:file}];
 return named.filter(name=>NAME.test(name)&&![GARDENER,ASSISTANT_BASE_PLANT,plant,project.name].includes(name)).sort().flatMap(name=>{
  const folder=path.join(root,'node_modules',...name.split('/')),pkg=json(path.join(folder,'package.json'));
  if(!fs.existsSync(folder))return name.startsWith(SCOPE)?unread(name,folder,'missing'):[];
  if(broken(path.join(folder,'package.json')))return unread(name,folder,'package.json');
  if(pkg?.name!==name||(pkg.peerDependencies?.[ASSISTANT_BASE_PLANT]??pkg.dependencies?.[ASSISTANT_BASE_PLANT])===undefined)return [];
  if(outside(realRoot,fs.realpathSync(folder)))return [];
  if(broken(path.join(folder,'package-manifest.json')))return unread(name,folder,'package-manifest.json');
  const roles=json(path.join(folder,'package-manifest.json'))?.roles,ids=Array.isArray(roles)?roles.map(r=>r?.id).filter(id=>typeof id==='string'):[];
  return ids.length?[{name,version:pkg.version,folder,ids}]:[];
 });
}

const unreadMessage=({name,unread})=>unread==='missing'?`The package ${name} stands in package.json but is not installed. Run npm install.`:`The package ${name} ${unread==='package.json'?'cannot be checked for assistants':'is not used'}: its ${unread} cannot be read. Install it again.`;
// Why a role is unknown: a package that cannot be read may be the one that has it.
export function unknownRole(root,roleId,otherwise='Unknown role: '+roleId){
 let unread=[];try{unread=candidates(root,projectMode(root).plant).filter(p=>p.unread);}catch{/* the fault of the project is named elsewhere */}
 return unread.length?`Unknown role: ${roleId}. It may be in a package that ${unread.some(p=>p.unread==='missing')?'is missing or ':''}cannot be read. ${unread.map(unreadMessage).join(' ')}`:otherwise;
}

// `assistants`: {id, package, version, role, plant}, by ID. `refused`: {package, ids, message, theirs} for each package or role that is not used.
// `only`: a role ID; then only the package that has it is loaded and checked.
const looked=new Map();
export function installedAssistants(root,only=null){
 const none={assistants:[],refused:[]};
 let mode;try{mode=projectMode(root);}catch{return none;} // the command that needs the process package names the fault
 const found=candidates(root,mode.plant);if(!found.length)return none;
 // One look for each state of the packages: loading a role checks the files of its package again.
 const state=JSON.stringify([mode.plant,found.map(p=>[p.folder,p.version,p.unread??fs.statSync(path.join(p.folder,'package-manifest.json')).mtimeMs])]),key=JSON.stringify([root,only]),before=looked.get(key);
 if(before?.state===state)return before.result;
 const result=look(root,mode,found,only);looked.set(key,{state,result});
 return result;
}
function look(root,mode,found,only){
 let process=[];try{process=loadInstalledPlant(root,{mode,required:false})?.roles?.()??[];}catch{/* named where it is loaded */}
 // What the process package brings itself is no second assistant.
 const others=found.map(p=>({...p,ids:p.ids.filter(id=>!process.some(r=>r.id===id&&r.owner===p.name))})).filter(p=>p.ids.length);
 const taken=new Map([...process.flatMap(r=>[r.id,...(r.aliases??[])]).map(id=>[id,'the process package']),[BASE_ROLE,'Assistant Base'],...ownRoleIds().map(id=>[id,'the Gardener'])]);
 const assistants=[],refused=found.filter(p=>p.unread).map(p=>({package:p.name,ids:[],message:unreadMessage(p)})),consumer=layerRoot(root,mode,{required:false})??root;
 for(const {name,version,folder,ids} of others){
  const free=ids.filter(id=>{
   const by=taken.get(id)??others.find(o=>o.name!==name&&o.ids.includes(id))?.name;
   if(by===undefined)return true;
   refused.push({package:name,ids:[id],...(taken.has(id)?{theirs:true}:{}),message:taken.has(id)?`The role ${id} of ${name} is not used: ${by} has a role with this ID.`:`The role ${id} of ${name} is not used: ${by} has the same ID. Remove one of the two packages.`});
   return false;
  });
  if(!free.length||only!==null&&!free.includes(only))continue;
  const fail=(reason,roles=free)=>refused.push({package:name,ids:roles,message:`The installed assistant ${name} is not used (${roles.join(', ')}): ${reason}`});
  let plant,roles;
  try{
   const load=createRequire(path.join(folder,'package.json')),real=fs.realpathSync(folder);
   if(outside(real,fs.realpathSync(load.resolve(folder))))throw Error('its main file lies outside the package');
   plant=load(folder);
   const integrity=plant.verify();
   if(!integrity.valid){fail(`its files are not those of the package${integrity.problems?.length?` (${integrity.problems.map(p=>typeof p==='string'?p:p.path??JSON.stringify(p)).slice(0,3).join(', ')})`:''}. Install it again.`);continue;}
   roles=plant.roles();
  }catch(error){fail(`it does not load: ${error?.message??String(error)}`);continue;}
  for(const id of free)try{
   const role=roles.find(r=>r.id===id);if(!role)throw Error('the package does not offer this role');
   plant.resolveRole({consumer,roleId:id,profile:'contextual'});
   assistants.push({id,package:name,version,role,plant});
  }catch(error){fail(error?.message??String(error),[id]);}
 }
 return {assistants:assistants.sort((a,b)=>a.id<b.id?-1:1),refused};
}
// The package that holds this role, if an installed assistant has it. A role that cannot be used is an error with its reason.
export function assistantWith(root,roleId){
 if(roleId===BASE_ROLE||ownRoleIds().includes(roleId))return null;
 const {assistants,refused}=installedAssistants(root,roleId),found=assistants.find(a=>a.id===roleId);
 if(found)return found;
 // One that the Gardener or the process package has itself is theirs, whatever else is installed.
 const why=refused.find(r=>r.ids.includes(roleId)&&!r.theirs);
 if(why)throw Error(why.message);
 return null;
}
// The process package or the layer of the Gardener, with the names of these roles beside its own. No package is loaded for it.
export function withAssistants(root,plant){
 if(!plant||typeof plant.roles!=='function')return plant;
 let mode;try{mode=projectMode(root);}catch{return plant;}
 const known=new Set(plant.roles().map(r=>r.id)),names=candidates(root,mode.plant).flatMap(p=>p.ids.map(id=>({id,owner:p.name}))).filter(r=>!known.has(r.id));
 return names.length?Object.create(plant,{roles:{value:()=>[...plant.roles(),...names]}}):plant;
}
export const assistantNames=root=>{try{return candidates(root,projectMode(root).plant).flatMap(p=>p.ids);}catch{return [];}};
