// Delegated assignments: Delegate a task.
// One record per request ID, kept as a local run checkpoint at
// .local/gardener/assignments/<digest>.json. The authoritative copy is the linked
// ticket history; every record field can be rebuilt from it. Nothing here sends,
// wakes or executes anything: transport is a project binding.
import {isTime} from './plain-input.mjs';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {createRequire} from 'node:module';
import {projectRoot,output,stat,inside} from './files.mjs';
import {frontmatter} from './registry.mjs';
import {children} from './project.mjs';
import {knownRoleIds,roleKey} from './role.mjs';
import {loadInstalledPlant} from './plant-package.mjs';
import {withAssistants} from './installed-assistants.mjs';
import {differing,cardDiffering,otherContent,sameContent} from './known-key.mjs';
import {Marks,askDiffers,sameAsk,nodesOf,itemOf,sameOffer,ownWord,wordOn,isWord,plainWords,markFromMatter,giveWord,OWN_FIELDS,TEXT_A,TEXT_B,TEXT_B_WORD,TEXT_D} from './mark.mjs';
import {validatePreferences,ticketPreferences} from './preferences.mjs';
import {testHandoff} from './execution-mode.mjs';
import {delegationTrace,validDelegation,queueBinding,historyBinding,boundCheckpoint,DEFAULT_REWORK_LIMIT} from './delegation-unit.mjs';
export {routingQuestion} from './delegation-unit.mjs';

export const EVENTS=Object.freeze(['queued','started','blocked','result-ready','cancelled']);
// Chain of command: every ticket names its parent's address (the return route for the
// delegate's questions and start requests) and carries this rule. The sending Gardener
// fills both; a ticket missing either is returned unexecuted naming the field.
export const CHAIN_OF_COMMAND='Send your questions and start requests only to your parent, the Gardener that briefed you, at parentAddress. Never address the user: ask the user no question, offer no buttons or offers to start work, and never wait on the user.';
// Without any limit a role that coordinates others starts no helper. Every request therefore names one,
// where its receiver and a person can see and change it.
export const limitLine=(own,reworkLimit)=>{
 const given=reworkLimit!==undefined,rounds=given?reworkLimit:DEFAULT_REWORK_LIMIT;
 return 'Limit: '+(text(own)?own.trim().replace(/\s+/g,' ').replace(/\.$/,'')+'.'+(given?` Correction relay limit: ${rounds}.`:''):
  `one attempt for each step, and at most ${rounds} round${rounds===1?'':'s'} of review and correction.`+(given?'':' Another number in this request counts instead.'))+' A smaller limit of the project wins.';
};
export const CHAIN_FIELDS=Object.freeze(['parentAddress','chainOfCommand']);
const BASE='.local/gardener/assignments';
const ID=/^[A-Za-z0-9][A-Za-z0-9._:#/-]{0,159}$/;
const digest=value=>crypto.createHash('sha256').update(value).digest('hex').slice(0,24);
const text=v=>typeof v==='string'&&v.trim().length>0;
export const placeholder=v=>typeof v==='string'&&/^<[\s\S]*>$/.test(v.trim());
export const recordPath=requestId=>`${BASE}/${digest(requestId)}.json`;

// Intent fields v2 (Communication Ticket): camelCase key -> the
// cards/intent-card.md field it carries. authorityEnvelope, notGranted and
// decisionLevel together carry authority_envelope. Any other key is a violation, so the
// raw turn and the fidelity report never travel.
export const INTENT_FIELDS=Object.freeze({objective:'objective',constraintsVerbatim:'constraints_verbatim',authorityEnvelope:'authority_envelope',notGranted:'authority_envelope',decisionLevel:'authority_envelope',nonGoals:'non_goals',verificationRequired:'verification_required',ambiguities:'ambiguities',originalReference:'original_reference'});
export const DECISION_LEVELS=Object.freeze(['strict','ownership','autonomous']);
const EQUAL_INTENT=['objective','constraintsVerbatim','nonGoals','verificationRequired','originalReference'];
// Exact comparison: same UTF-8 strings, same order; object keys are compared by name.
const canonical=v=>Array.isArray(v)?'['+v.map(canonical).join(',')+']':v&&typeof v==='object'?'{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canonical(v[k])).join(',')+'}':JSON.stringify(v);
const list=v=>v===undefined?[]:v;
const rank=d=>d&&typeof d==='object'?DECISION_LEVELS.indexOf(d.level):-1;

// The parent intent a sender holds: the received upstream ticket (onward hop), a task
// record with or without its Intent card, or an Intent card itself (snake_case,
// ). Returns the camelCase intent, or null when the parent carries none.
export function parentIntentFrom(source){
 if(!source||typeof source!=='object')return null;
 if('intent' in source||'templateVersion' in source||'requestId' in source)return source.intent??null;
 const card='intentCard' in source?source.intentCard:source;
 if(!card||typeof card!=='object'||!('objective' in card))return null;
 const env=card.authority_envelope&&typeof card.authority_envelope==='object'&&!Array.isArray(card.authority_envelope)?card.authority_envelope:{allowed:card.authority_envelope};
 const level=env.decision_level;
 const out={objective:card.objective,constraintsVerbatim:card.constraints_verbatim,authorityEnvelope:env.allowed,notGranted:env.not_granted,
  decisionLevel:level&&typeof level==='object'?{level:level.level,...(level.override!==undefined?{override:level.override}:{})}:level,
  nonGoals:card.non_goals,verificationRequired:card.verification_required,
  ambiguities:Array.isArray(card.ambiguities)?card.ambiguities.map(a=>a&&typeof a==='object'?{point:a.point,sourceToCheck:a.source_to_check}:a):card.ambiguities,
  originalReference:card.original_reference};
 for(const k of Object.keys(out))if(out[k]===undefined)delete out[k];
 return out;
}

// Validate the ticket's intent against the parent's (v2). parentIntent:
// undefined = not supplied by the sender, null = the parent carries no intent.
function intentViolations(t,parentIntent){
 const missing=[],invalid=[],has=t.intent!==undefined;
 if(t.templateVersion!==undefined&&t.templateVersion!=='v2')invalid.push('templateVersion');
 if(!has){
  if(t.templateVersion==='v2'||parentIntent)missing.push('intent');
  return {missing,invalid};
 }
 if(t.templateVersion!=='v2'&&!invalid.includes('templateVersion'))missing.push('templateVersion');
 const i=t.intent;
 if(!i||typeof i!=='object'||Array.isArray(i)){invalid.push('intent');return {missing,invalid};}
 for(const k of Object.keys(i))if(!Object.hasOwn(INTENT_FIELDS,k))invalid.push('intent.'+k);
 if(!text(i.objective))missing.push('intent.objective');else if(i.objective.trim().toLowerCase()==='unknown')invalid.push('intent.objective');
 if(i.originalReference===undefined)missing.push('intent.originalReference');
 else if(!i.originalReference||typeof i.originalReference!=='object'||!text(i.originalReference.ref)||!/^[0-9a-f]{64}$/i.test(String(i.originalReference.sha256||''))||Object.keys(i.originalReference).some(k=>!['ref','sha256'].includes(k)))invalid.push('intent.originalReference');
 for(const k of ['constraintsVerbatim','nonGoals','verificationRequired','notGranted'])if(i[k]!==undefined&&(!Array.isArray(i[k])||!i[k].every(x=>typeof x==='string')))invalid.push('intent.'+k);
 if(i.authorityEnvelope!==undefined&&(!Array.isArray(i.authorityEnvelope)||!i.authorityEnvelope.every(e=>e&&typeof e==='object'&&text(e.item)&&text(e.source))))invalid.push('intent.authorityEnvelope');
 if(i.ambiguities!==undefined&&(!Array.isArray(i.ambiguities)||!i.ambiguities.every(a=>a&&typeof a==='object'&&text(a.point)&&text(a.sourceToCheck))))invalid.push('intent.ambiguities');
 if(i.decisionLevel!==undefined&&rank(i.decisionLevel)<0)invalid.push('intent.decisionLevel');
 // Against the parent, on every hop. The sender must hold it to send intent at all.
 if(parentIntent===undefined){missing.push('parentIntent');return {missing,invalid};}
 if(parentIntent===null){invalid.push('intent');return {missing,invalid};}
 const p=parentIntent,flag=k=>{if(!invalid.includes('intent.'+k)&&!missing.includes('intent.'+k))invalid.push('intent.'+k);};
 const one=k=>k==='objective'||k==='originalReference';
 for(const k of EQUAL_INTENT)if(canonical(one(k)?i[k]:list(i[k]))!==canonical(one(k)?p[k]:list(p[k])))flag(k);
 // Narrowing only removes entries and never rewrites them.
 const within=(child,parent)=>{const keys=new Set(list(parent).map(canonical));return list(child).every(x=>keys.has(canonical(x)));};
 if(!within(i.authorityEnvelope,p.authorityEnvelope))flag('authorityEnvelope');
 if(!within(p.notGranted,i.notGranted))flag('notGranted');
 if(!within(i.ambiguities,p.ambiguities))flag('ambiguities');
 // Decision level: never raised; an override is never added or changed and is removed
 // only when the resulting level is not higher than the parent's.
 const dc=i.decisionLevel,dp=p.decisionLevel;
 if(dp!==undefined&&dc===undefined)flag('decisionLevel');
 else if(dc!==undefined&&(dp===undefined||rank(dc)>rank(dp)||(dc.override!==undefined&&canonical(dc.override)!==canonical(dp.override))))flag('decisionLevel');
 return {missing,invalid};
}

// The chain-of-command fields of a child ticket on an onward hop: the receiving
// Gardener's own address and the rule carried unchanged from the upstream ticket.
export function onwardChain(upstream,ownAddress){
 if(!text(ownAddress))throw Error('onwardChain: the receiving Gardener\'s own address is required.');
 return {parentAddress:ownAddress.trim(),chainOfCommand:text(upstream?.chainOfCommand)?upstream.chainOfCommand:CHAIN_OF_COMMAND};
}

// Required ticket fields (Communication Ticket). An incomplete ticket is returned
// unexecuted with the missing names; nothing is resolved or written. parentIntent is
// the intent the sender holds for the parent (parentIntentFrom): undefined when not
// supplied, null when the parent carries none.
// upstream: the received upstream ticket on an onward hop, when the sender holds it.
export function validateDelegation(ticket,{parentIntent,upstream}={}){
 const t=ticket&&typeof ticket==='object'?ticket:{},missing=[];
 for(const key of ['requestId','correlationId','caller','outcome','scope','authority','returnRoute',...CHAIN_FIELDS])if(!text(t[key]))missing.push(key);
 if(!Array.isArray(t.criteria)||!t.criteria.length||!t.criteria.every(text))missing.push('criteria');
 if(!t.recipient&&!t.document&&!t.resource&&!t.workPath)missing.push('recipient or ownership evidence (document, resource or workPath)');
 if(t.callbacks!==undefined){
  if(!Array.isArray(t.callbacks?.events)||!t.callbacks.events.length)missing.push('callbacks.events');
  if(!text(t.callbacks?.route))missing.push('callbacks.route');
 }
 if(t.parent!==undefined&&(!text(t.parent?.requestId)||!text(t.parent?.link)))missing.push('parent.requestId and parent.link');
 const invalid=[];
 if(t.reworkLimit!==undefined&&(!Number.isInteger(t.reworkLimit)||t.reworkLimit<0))
  invalid.push('reworkLimit');
 // An explicitly agreed checkpoint: when, the one action then, and who agreed it.
 if(t.checkpoint!==undefined&&(!t.checkpoint||typeof t.checkpoint!=='object'||!text(t.checkpoint.action)||!text(t.checkpoint.agreedBy)||!text(t.checkpoint.at)||!isTime(t.checkpoint.at)||Object.keys(t.checkpoint).some(k=>!['at','action','agreedBy'].includes(k))))invalid.push('checkpoint: {at (ISO time), action, agreedBy}');
 // Owner preferences the sender passes down; absent means the sender's own are attached.
 if(t.preferences!==undefined)invalid.push(...validatePreferences(t.preferences));
 // A curated handoff to a successor delegate: the five parts only, no user-addressed text.
 if(t.handoff!==undefined)invalid.push(...checkHandoff(t.handoff).problems);
 if(text(t.requestId)&&!ID.test(t.requestId))invalid.push('requestId');
 // On an onward hop the receiving Gardener is the parent of its child: it puts its own
 // address in the child ticket, never the upstream parent's.
 if(t.parent!==undefined&&upstream&&Object.hasOwn(upstream,'requestId')&&upstream.requestId!==t.parent?.requestId)
  invalid.push('parent.requestId');
 if(t.parent!==undefined&&text(t.parentAddress)&&upstream&&typeof upstream==='object'&&text(upstream.parentAddress)&&upstream.parentAddress.trim()===t.parentAddress.trim())invalid.push("parentAddress: an onward hop carries the receiving Gardener's own address, not the upstream parent's");
 for(const e of t.callbacks?.events||[])if(!EVENTS.includes(e))invalid.push('callbacks.events: '+e);
 // Intent fields v2: absent = v1 unless the parent carries intent.
 const intent=intentViolations(t,parentIntent);missing.push(...intent.missing);invalid.push(...intent.invalid);
 return {ok:!missing.length&&!invalid.length,missing,invalid};
}

// A small YAML subset (nested maps, scalars, [] / {} and "- scalar" lists): enough
// for .cadence/projects.yaml. Anything else is a malformed registry, never "absent".
export function parseRegistryYaml(source){
 const root={},stack=[{indent:-1,value:root}];
 const scalar=raw=>{const v=raw.replace(/\s+#.*$/,'').trim();if(v==='null'||v==='~'||v==='')return null;if(v==='[]')return [];if(v==='{}')return {};if(/^\[[^\[\]{}]*\]$/.test(v))return v.slice(1,-1).split(',').map(x=>scalar(x));if(/^[\[{]/.test(v))throw Error('Malformed registry: unsupported flow collection.');if(v==='true'||v==='false')return v==='true';if(/^-?\d+(\.\d+)?$/.test(v))return Number(v);return v.replace(/^(["'])(.*)\1$/,'$2');};
 const lines=String(source).split(/\r?\n/);
 for(let i=0;i<lines.length;i++){
  const line=lines[i];if(!line.trim()||/^\s*#/.test(line))continue;
  const indent=line.length-line.trimStart().length,body=line.trim();
  while(stack.length>1&&indent<=stack.at(-1).indent)stack.pop();
  const parent=stack.at(-1);
  const item=/^-\s+(.*)$/.exec(body);
  if(item){if(!Array.isArray(parent.value))throw Error(`Malformed registry at line ${i+1}.`);parent.value.push(scalar(item[1]));continue;}
  const kv=/^([A-Za-z0-9_.-]+):(?:\s+(.*))?$/.exec(body);
  if(!kv||Array.isArray(parent.value))throw Error(`Malformed registry at line ${i+1}.`);
  const [,key,rest]=kv;
  if(rest!==undefined&&rest.replace(/\s+#.*$/,'').trim()!==''){parent.value[key]=scalar(rest);continue;}
  const next=lines.slice(i+1).find(l=>l.trim()&&!/^\s*#/.test(l));
  const child=next&&/^\s*-\s/.test(next)&&next.length-next.trimStart().length>indent?[]:{};
  parent.value[key]=child;stack.push({indent,value:child});
 }
 return root;
}
const repoKey=url=>{const m=/^https?:\/\/([^/\s]+)\/([^/\s]+)\/([^/\s#?]+?)(?:\.git)?(?:[/#?].*)?$/i.exec(String(url||''));return m?`${m[1]}/${m[2]}/${m[3]}`.toLowerCase():null;};
const boardKey=url=>{const m=/^https?:\/\/([^/\s]+)\/(?:users|orgs)\/([^/\s]+)\/projects\/(\d+)/i.exec(String(url||''));return m?`${m[1]}/${m[2]}/projects/${m[3]}`.toLowerCase():null;};

function documentOwners(root,relative){
 const file=output(root,relative),info=stat(file);
 if(!info?.isFile())return {gap:`Document ${relative} is not readable.`};
 const meta=frontmatter(fs.readFileSync(file,'utf8'));
 const owners=[...(meta.owner?[meta.owner]:[]),...String(meta.owners||'').replace(/^\[|\]$/g,'').split(',')].map(s=>s.trim().replace(/^["']|["']$/g,'')).filter(Boolean);
 return {owners:[...new Set(owners)]};
}
function projectOwners(root,resource){
 const file=output(root,'.cadence/projects.yaml');if(!stat(file))return [];
 const registry=parseRegistryYaml(fs.readFileSync(file,'utf8')),key=repoKey(resource),board=boardKey(resource),found=[];
 for(const [id,project] of Object.entries(registry.projects||{})){
  const repos=Object.values(project?.repositories||{}).map(r=>repoKey(r?.url)),backlogs=Object.values(project?.backlogs||{});
  const match=(board&&backlogs.some(b=>boardKey(b?.board_url)===board))||(key&&(repos.includes(key)||backlogs.some(b=>repoKey(b?.repository_url)===key)));
  if(match)found.push({kind:'project',id,name:project.name||id,gardener:project.gardener||project.owner||'this workspace Gardener'});
 }
 return found;
}
function childOwners(root,workPath){
 const registry=children({project:root}),target=path.resolve(root,workPath);
 return registry.children.filter(c=>inside(c.root,target)).map(c=>({kind:'child',id:c.id,name:c.name,root:c.root,ready:Boolean(c.available&&c.entry),...(c.chat?{transport:c.chat}:{})}));
}

// Recipient order (decision): document owner field, then the project from
// .cadence/projects.yaml, then the child Gardener whose scope contains the work.
// The first tier that applies decides; none or several in that tier is a gap.
export function chooseRecipient(root,{recipient,document,resource,workPath}={}){
 if(recipient)return {recipient:{kind:'named',name:String(recipient)},source:'named'};
 const tiers=[];
 if(document){const d=documentOwners(root,document);if(d.gap)return {gap:'no-owner',detail:d.gap};if(d.owners.length)tiers.push({source:'document',candidates:d.owners.map(name=>({kind:'owner',name,document}))});else return {gap:'no-owner',detail:`Document ${document} has no owner or owners field.`};}
 if(resource){const p=projectOwners(root,resource);if(p.length)tiers.push({source:'projects.yaml',candidates:p});}
 if(workPath){const c=childOwners(root,workPath);if(c.length)tiers.push({source:'gardener.json',candidates:c});}
 const first=tiers[0];
 if(!first)return {gap:'no-owner',detail:'No document owner, registered project or child Gardener scope applies.'};
 if(first.candidates.length>1)return {gap:'ambiguous-owner',detail:`Several ${first.source} owners apply.`,candidates:first.candidates};
 return {recipient:first.candidates[0],source:first.source};
}

export function readAssignment(root,requestId){
 const file=output(root,recordPath(requestId));
 if(!stat(file))return null;
 const source=fs.readFileSync(file,'utf8'),stop=problem=>Object.assign(Error(`Assignment record ${requestId}: ${problem}`),{code:'DELEGATION_CHANGED'});
 let record;try{record=JSON.parse(source);}catch{throw stop('the file is not valid JSON.');}
 if(record?.requestId!==requestId)throw stop('the file does not match its request ID.');
 if(!validDelegation(record))throw stop('the recorded delegation binding changed.');
 return record;
}
export function checkedAssignment(root,requestId){
 try{return {record:readAssignment(root,requestId)};}
 catch(error){
  if(error.code!=='DELEGATION_CHANGED')throw error;
  return {failure:{ok:false,status:'binding-mismatch',requestId,detail:error.message,responsibility:'sender',writes:[]}};
 }
}
// The only writer of these records, so what it refuses no command can save, now or later: an answer without a
// word on who decides, any answer but the person's own on a question that belongs to the person, or on one that
// is the same matter or linked to it, and that one too while no proof is there that the person was asked; an answer
// on what is perhaps the same matter; and a record in which a mark has gone. What is in the file already is left alone.
export function saveAssignments(root,records){
 const marks=marksOf(root,records);
 for(const node of marks.nodes)if(records.includes(node.record))writeWord(node);
 for(const record of records){const problem=unsaveable(root,marks,record);if(problem)throw Object.assign(Error(`Nothing was saved. ${problem.detail}`),{code:problem.code});}
 return records.map(record=>{
  if(record.schemaVersion===2)record.historyBinding=historyBinding(record);
  const file=output(root,recordPath(record.requestId));fs.mkdirSync(path.dirname(file),{recursive:true});
  const temporary=file+'.'+crypto.randomUUID()+'.tmp';fs.writeFileSync(temporary,JSON.stringify(record,null,2)+'\n',{flag:'wx'});fs.renameSync(temporary,file);
  return file;
 });
}
export const saveAssignment=(root,record)=>saveAssignments(root,[record])[0];
// All marks, with the records in hand in place of the saved ones.
export function marksOf(root,inHand=[]){
 const damaged=[],held=new Set(inHand.map(r=>r.requestId)),other=r=>!held.has(r.requestId);
 return new Marks([...inHand,...ledger(root,new Set(),damaged).filter(other)],damaged.filter(other));
}
// An open question that is marked in another way than by its word gets the word, so that nothing later takes the mark away.
function writeWord({entry,card,at}){
 const word=ownWord(card);
 if(!word||card.red_from||card.red_reason===word||card.answer||card.closure||entry.answeredV1)return;
 card.red_reason=word;card.red_reason_said={by:'the program',at};
}
const linesOf=(record,entry)=>(record.history||[]).filter(l=>['answer','answer-revision'].includes(l.kind)&&l.question===entry.id);
function unsaveable(root,marks,record){
 let saved=null;
 try{saved=JSON.parse(fs.readFileSync(output(root,recordPath(record.requestId)),'utf8'));}catch{}
 const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b),before=new Map(nodesOf(saved).map(n=>[n.key,n])),now=marks.nodes.filter(n=>n.record===record);
 for(const was of before.values()){
  if(!wordOn(was.card)||now.some(n=>n.key===was.key&&wordOn(n.card)))continue;
  return {code:'MARK_GONE',detail:`Job ${record.requestId}, ${was.key}: its mark (${wordOn(was.card)}) would be gone, and a mark stays.`};
 }
 for(const node of now){
  const {card,entry,key}=node,was=before.get(key),answer=card.answer&&!same(card.answer,was?.card.answer)?card.answer:null;
  const old=was?linesOf(saved,was.entry):[],added=(record.history||[]).includes(entry)?linesOf(record,entry).filter(l=>!old.some(o=>same(o,l))):[],shortened=entry.answeredV1===true&&!was?.entry.answeredV1;
  if(!answer&&!added.length&&!shortened)continue;
  const mark=marks.mark(node),only=mark?`Job ${record.requestId}, ${key}: only the person answers it (${mark.red_reason})`:`Job ${record.requestId}, ${key}`;
  const refusal=answerRefusal(root,marks,node,{ids:{},given:card.answer});
  if(refusal)return {code:{'red-item-needs-human-escalation':'PERSON_NOT_ASKED','perhaps-the-same-matter':'PERHAPS_THE_SAME_MATTER'}[refusal.reason]??'WHO_DECIDES_NOT_SAID',detail:`${only}. ${refusal.detail}`};
  if(mark&&(shortened||added.some(l=>l.stub||l.answeredBy!==PERSON||l.answer!==card.answer.text||l.revision!==card.answer.revision)))
   return {code:'PERSON_NOT_ASKED',detail:`${only}. Send their words with assignment-answer as cardAnswer.`};
 }
 return null;
}
// The same ticket gives the same text, whatever the order of its fields.
export const comparable=ticket=>JSON.stringify(Object.keys(ticket).sort().map(k=>[k,ticket[k]]));

// The ticket to deliver: the sender's ticket plus the attached owner preferences.
export const delivered=record=>record.preferences?{...record.ticket,preferences:record.preferences}:record.ticket;

// Prepare the handoff. Retry looks the request ID up first and never queues a
// duplicate: a confirmed record is returned as is; a pending one is resent unchanged.
// parent: what the sender holds for the parent intent (parentIntentFrom): the received
// upstream ticket on an onward hop, or the task record / its Intent card on the first hop.
export function delegateTask({project,ticket,parent,routingJudgment,testMode,now=new Date()}){
 const upstream=parent&&typeof parent==='object'&&ticket?.parent&&Object.hasOwn(parent,'requestId')?parent:undefined;
 const parentIntent=parent===undefined?undefined:parentIntentFrom(parent);
 const root=projectRoot(project),check=validateDelegation(ticket,{parentIntent,upstream});
 if(!check.ok)return {ok:false,status:'returned-unexecuted',...check,responsibility:'sender',writes:[]};
 const {record:existing,failure}=checkedAssignment(root,ticket.requestId);
 if(failure)return failure;
 const mismatch={ok:false,status:'binding-mismatch',requestId:ticket.requestId,responsibility:'sender',writes:[]};
 if(existing){
  if(comparable(existing.ticket)!==comparable(ticket))return {ok:false,status:'request-id-conflict',requestId:ticket.requestId,detail:'This request ID already carries a different ticket; use the recorded one or a new request ID.',responsibility:'sender',writes:[]};
  const trace=existing.trace;
  if(trace){
   const again=delegationTrace(existing,parentIntent,routingJudgment);
   if(!again||again.judgment.inputDigest!==trace.judgment.inputDigest)return mismatch;
  }else if(routingJudgment!==undefined)return mismatch;
  if(existing.confirmation)return {ok:true,status:'already-queued',retry:true,duplicate:false,requestId:ticket.requestId,confirmation:existing.confirmation,record:output(root,recordPath(ticket.requestId)),responsibility:'receiver',writes:[],...(trace?{trace}:{})};
  existing.attempts.push({at:now.toISOString()});const file=saveAssignment(root,existing);
  return {ok:true,status:'pending-confirmation',retry:true,duplicate:false,requestId:ticket.requestId,recipient:existing.recipient,ticket:delivered(existing),record:file,responsibility:'sender',writes:[file],...(trace?{trace}:{}),next:'Resend this same ticket through the bound transport and wait for its queue confirmation. No new ticket is queued.'};
 }
 const choice=chooseRecipient(root,ticket);
 if(choice.gap)return {ok:false,status:'blocked',gap:choice.gap,detail:choice.detail,...(choice.candidates?{candidates:choice.candidates}:{}),requestId:ticket.requestId,responsibility:'sender',dispatched:false,writes:[]};
 if(choice.recipient.kind==='child'&&!choice.recipient.ready)return {ok:false,status:'blocked',gap:'recipient-not-ready',detail:`Child Gardener ${choice.recipient.id} has no workspace or entry.`,requestId:ticket.requestId,responsibility:'sender',dispatched:false,writes:[]};
 // Test mode: the recipient is resolved and the handoff returned for the trace; nothing is
 // recorded or queued, and the launcher starts the child with its own envelope.
 if(testMode?.active){
  if(testMode.blocked)return {ok:false,status:'blocked',gap:'test-envelope',detail:testMode.blocked,requestId:ticket.requestId,writes:[]};
  const decision=delegationTrace({ticket,recipient:choice.recipient,recipientSource:choice.source},parentIntent,routingJudgment);
  if(!decision)return mismatch;
  const to=typeof ticket.recipient==='string'?ticket.recipient:choice.recipient.id;
  return {ok:true,status:'test-handoff',trace:decision,requestId:ticket.requestId,handoff:testHandoff(testMode,ticket,to),recipient:choice.recipient,recipientSource:choice.source,dispatched:false,writes:[],
   next:'Test mode: list this handoff in your trace with its order. Nothing was queued; the launcher decides whether to start the child.'};
 }
 const internal=ticket.requiresAcceptance?['result-ready']:[];
 // The sender's applicable owner preferences travel with every delegated ticket
 // unless the ticket already carries its own.
 const preferences=ticket.preferences===undefined?ticketPreferences(root):null;
 const record={schemaVersion:2,requestId:ticket.requestId,correlationId:ticket.correlationId,ticket,...(preferences?{preferences}:{}),recipient:choice.recipient,recipientSource:choice.source,
  ...(ticket.parent?{parent:ticket.parent}:{}),callbacks:{user:ticket.callbacks?.events||[],internal,route:ticket.callbacks?.route||ticket.returnRoute},
  transport:ticket.transport||choice.recipient.transport||'project-binding',wake:false,attempts:[{at:now.toISOString()}],confirmation:null,history:[]};
 record.trace=delegationTrace(record,parentIntent,routingJudgment);
 if(!record.trace)return mismatch;
 record.attempts[0].delegation=record.trace.binding;
 const file=saveAssignment(root,record);
 const marker=recordMarker(root,record);
 return {ok:true,status:'pending-confirmation',trace:record.trace,retry:false,requestId:ticket.requestId,ticket:delivered(record),...(marker?{delegateMarker:marker}:{}),recipient:record.recipient,recipientSource:record.recipientSource,callbacks:record.callbacks,transport:record.transport,wake:false,record:file,responsibility:'sender',writes:[file],
  next:'Deliver this ticket through the bound transport for ordinary queue processing (no wake-up); '+(marker?'a new delegate session\'s first prompt starts with delegateMarker as its own first line.':'the recipient is the Gardener of another project and no delegate, so the message has no such first line.')+' The handoff counts only after the receiver confirms queue placement for this request ID.'};
}

// Record the receiver's queue confirmation: request ID, receiving Gardener, linked
// assignment ticket and confirmation time. It is the first tracked event.
export function confirmQueued({project,requestId,receiver,assignment,confirmedAt,evidence}){
 const root=projectRoot(project),missing=[['requestId',requestId],['receiver',receiver],['assignment',assignment],['confirmedAt',confirmedAt]].filter(([,v])=>!text(v)).map(([k])=>k);
 if(missing.length)return {ok:false,status:'returned-unexecuted',missing,writes:[]};
 const {record,failure}=checkedAssignment(root,requestId);
 if(failure)return failure;
 if(!record)return {ok:false,status:'unknown-request',requestId,detail:'No handoff with this request ID was prepared here.',writes:[]};
 const expected=record.recipient.id||record.recipient.name;
 if(receiver!==expected)return {ok:false,status:'receiver-mismatch',requestId,expected,received:receiver,responsibility:'sender',writes:[]};
 const confirmation={requestId,receiver,assignment,confirmedAt};
 if(record.confirmation){
  const same=JSON.stringify(record.confirmation)===JSON.stringify(confirmation);
  const other=same&&otherContent('This confirmation',differing(record.history.find(h=>h.event==='queued'),{evidence},['evidence']),'The first evidence stays.',{requestId});
  if(other)return other;
  return same?{ok:true,status:'already-confirmed',confirmation,responsibility:'receiver',writes:[],...(record.trace?{trace:record.trace}:{})}:{ok:false,status:'confirmation-mismatch',requestId,recorded:record.confirmation,writes:[]};
 }
 // The examples of a command, copied as they stand, confirm nothing.
 const invalid=[['assignment: the address of its session',!placeholder(assignment)],['confirmedAt: an ISO time',isTime(confirmedAt)],['evidence',!placeholder(evidence)]].filter(([,ok])=>!ok).map(([k])=>k);
 if(invalid.length)return {ok:false,status:'returned-unexecuted',missing:[],invalid,requestId,writes:[]};
 record.confirmation=confirmation;
 record.history.push({id:`${requestId}:queued`,event:'queued',requestId,at:confirmedAt,evidence:evidence||assignment,owner:receiver});
 if(record.trace)record.queueBinding=queueBinding(record);
 const file=saveAssignment(root,record);
 return {ok:true,status:'queued',confirmation,responsibility:'receiver',record:file,writes:[file],...(record.trace?{trace:record.trace}:{}),next:'Track this assignment from the queue confirmation (track-delegated-task).'};
}

// Track a delegated task. State is derived only from the
// recorded history (queue confirmation, then observed events and relayed answers),
// so a new context rebuilds it from the ticket history alone. Nothing polls.
const TERMINAL=new Set(['cancelled']);
// A result is newer than the disposition by its revision; without one, by its time.
const newerResult=(disposition,ready,state,last)=>Boolean(disposition)&&(ready?ready.revision!==disposition.revision:state==='result-ready'&&!(Date.parse(disposition.at)>=Date.parse(last.at)));
// A delivered result that nobody has checked yet.
export function resultWaits(record){
 const {state,closed,lastEvent,resultReady}=assignmentState(record),disposition=(record.dispositions||[]).at(-1);
 return !closed&&state==='result-ready'&&(!disposition||newerResult(disposition,resultReady,state,lastEvent));
}
export function assignmentState(record){
 const history=Array.isArray(record?.history)?record.history:[];
 const ready=history.findLast(e=>e.event==='result-ready'&&text(e.revision));
 let state=null,last=null,open=null,openCard=null,resumed=false,owner=record?.confirmation?.receiver||null,working=null;
 for(const entry of history){
  // Answers resume the open question once (an asker's stub resume counts as its one
  // resume); later answer revisions (kind answer-revision) never resume again.
  if(entry.kind){if(entry.kind==='answer'&&open&&entry.question===open.eventId){open=null;openCard=null;state=working||'queued';resumed=true;}continue;}
  last=entry;if(entry.owner)owner=entry.owner;
  if(entry.event==='blocked'){working=state==='blocked'?working:state;state='blocked';open={eventId:entry.id,question:entry.question||null};openCard=cardSummary(entry);resumed=false;}
  else{state=entry.event;resumed=false;open=null;openCard=null;}
 }
 const acceptance=Boolean(record?.callbacks?.internal?.includes('result-ready'));
 // The latest acceptance disposition. An accepted one closes the assignment
 // unless a new revision was requested after it.
 const disposition=(record?.dispositions||[]).at(-1)||null;
 const reopened=Boolean(disposition&&(record?.revisionRequests||[]).some(r=>r.afterRevision===disposition.revision));
 const accepted=disposition?.decision==='accepted'&&!reopened,closed=TERMINAL.has(state)||accepted;
 const newer=newerResult(disposition,ready,state,last);
 const decided=state==='result-ready'&&disposition&&!reopened&&!newer;
 // An agreed checkpoint stays outstanding until an event is observed at or after its time.
 const checkpoint=record?.ticket?.checkpoint||null,finished=closed||state==='result-ready';
 const outstanding=Boolean(checkpoint&&!finished&&!history.some(h=>!h.kind&&h.event!=='queued'&&Date.parse(h.at)>=Date.parse(checkpoint.at)));
 const waiting=outstanding?`at ${checkpoint.at}: ${checkpoint.action} (agreed by ${checkpoint.agreedBy}); otherwise wait for the next observed event`:'wait for the next observed event';
 const next=accepted?'none: the result is accepted':decided?{rework:'rework with the same owner for the named gaps','blocked-decision':'decide upstream; the owner keeps the assignment'}[disposition.decision]:reopened&&state==='result-ready'&&Date.parse(record.revisionRequests.at(-1).at)>=Date.parse(last?.at)?'wait for the requested new revision from the same owner':!state?'wait for the queue confirmation':state==='blocked'?'answer the open question through the caller chain':state==='result-ready'?(acceptance?'verify and accept the result (verify-and-accept)':'report the result to the caller'):TERMINAL.has(state)?'none: the assignment is closed':waiting;
 return {requestId:record?.requestId??null,correlationId:record?.correlationId??null,owner,state,
  ...(ready?{resultReady:{eventId:ready.id,owner:ready.owner,revision:ready.revision,evidence:ready.evidence}}:{}),
  disposition:disposition?{decision:disposition.decision,revision:disposition.revision,nextOwner:disposition.nextOwner}:null,open:!closed,closed,...(reopened?{revisionRequested:true}:{}),lastEvent:last?{id:last.id,event:last.event,at:last.at,evidence:last.evidence}:null,
  openQuestion:open,openQuestionCard:openCard,resumed,checkpoint:checkpoint?{...checkpoint,outstanding}:null,callbackChain:{route:record?.callbacks?.route??null,parent:record?.parent??null,user:record?.callbacks?.user||[],internal:record?.callbacks?.internal||[]},
  ...(disposition?.progress?{progress:disposition.progress}:{}),
  next:!closed&&disposition?.progress?.state==='hold'&&!newer&&state!=='blocked'?disposition.next:next,polling:false};
}

const ASK_ANEW='The first question stays. If this one takes its place and the first has no answer yet, close that with assignment-close. Then send this one under a new event ID; a question card needs a new request_id and dedup_key too.';
// The step for every question of the task that still waits, also one that a later event hid and one of a task
// that is opened again; null if none waits. A yellow answer that the person only sees keeps nobody waiting.
export function openFirst(record,state=assignmentState(record)){
 const steps=record.history.filter(h=>h.event==='blocked'&&(h.questionCard?!h.answeredV1&&!cardClosed(h.questionCard)&&!(h.questionCard.answer&&h.questionCard.human_escalation?.level==='yellow'):state.openQuestion?.eventId===h.id))
  .map(h=>!h.questionCard?`answer ${h.id} with assignment-answer`:h.linkedTo?`answer ${h.linkedTo.eventId} of ${h.linkedTo.requestId}, to which ${h.id} is linked (if only the person decides it: answer ${h.id} itself), or close ${h.id} with assignment-close`:`answer question ${h.id} or close it with assignment-close`);
 return steps.length?steps.join('; '):null;
}
// How an event that repeats a known ID or revision with other content can still be saved without harm to the task.
function eventWay(event,state,record,prior){
 if(state.state==='cancelled')return 'The first one stays, and the task was cancelled.';
 if(state.closed)return 'The first one stays, and the task is closed. Only if its result has to change, open it again with request-revision.';
 if(event==='queued')return 'The first one stays. The queue confirmation is the queued event already.';
 if(event==='cancelled')return 'The first one stays. Only if the task is really cancelled, send this under a new event ID: that ends the task.';
 if(event==='blocked')return prior?.event==='blocked'&&!prior.questionCard?'The first one stays. Send this one under a new event ID; it then takes the place of the first.':ASK_ANEW;
 const open=openFirst(record,state),first=open?`The first one stays. A question is still open, and a new event would hide it. So first ${open}. Only then send`:'The first one stays. Send';
 if(event==='result-ready')return `${first} a new result under a new event ID, with its own revision. If only CI has ended on the same commit, name the link to its run as the revision: the commit itself is used already.`;
 if(!open&&state.state==='result-ready')return 'The first one stays. The task has a result already, and a new started event would set it back to work. Send it under a new event ID only if the work really began again.';
 return `${first} new content under a new event ID.`;
}

// Apply one observed event. It applies only with evidence and the matching request
// ID; a duplicate event ID is ignored; a foreign request ID is a reported mismatch.
// A `blocked` event may carry a question card (`questionCard`); a v1 sender's
// free-text `question` is wrapped into a card by this (receiving) Gardener.
export function recordEvent({project,requestId,event}){
 const root=projectRoot(project),e=event&&typeof event==='object'?event:{};
 const missing=[['requestId',requestId],['event.id',e.id],['event.event',e.event],['event.requestId',e.requestId],['event.evidence',e.evidence],['event.at',e.at]].filter(([k,v])=>!text(v)||k==='event.at'&&!isTime(v)).map(([k])=>k);
 if(missing.length)return {ok:false,status:'returned-unexecuted',missing,changed:false,writes:[]};
 if(!EVENTS.includes(e.event))return {ok:false,status:'unknown-event',event:e.event,allowed:EVENTS,changed:false,writes:[]};
 if(e.questionCard!==undefined&&e.event!=='blocked')return {ok:false,status:'returned-unexecuted',missing:[],invalid:['questionCard: only a blocked event carries a question card'],changed:false,writes:[]};
 // Who decides is said once: a word beside a card that says something else would be lost.
 if(e.questionCard&&typeof e.questionCard==='object'&&e.red_reason!==undefined&&e.questionCard.red_reason!==undefined&&e.red_reason!==e.questionCard.red_reason)
  return {ok:false,status:'returned-unexecuted',requestId,request_id:e.questionCard.request_id,missing:[],invalid:['event.red_reason: differs from questionCard.red_reason'],detail:'The event and its card say different things about who decides. Nothing was saved. Say it on the card alone, and send it again.',changed:false,writes:[]};
 const record=readAssignment(root,requestId);
 if(!record)return {ok:false,status:'unknown-request',requestId,changed:false,writes:[]};
 if(e.requestId!==requestId)return {ok:false,status:'request-id-mismatch',expected:requestId,received:e.requestId,changed:false,state:assignmentState(record),writes:[]};
 const prior=record.history.find(h=>h.id===e.id);
 const pinned=e.event==='result-ready'&&e.revision!==undefined;
 if(pinned&&(!text(e.revision)||e.revision!==e.revision.trim()||(e.owner!==undefined&&!text(e.owner))))
  return {ok:false,status:'returned-unexecuted',invalid:['event.revision or event.owner'],changed:false,writes:[]};
 if(prior){
  if((pinned||prior.event==='result-ready'&&prior.revision!==undefined)&&
     (e.event!==prior.event||e.revision!==prior.revision||e.evidence!==prior.evidence||
      (e.owner!==undefined&&e.owner!==prior.owner)))
   return {ok:false,status:'event-conflict',eventId:e.id,detail:eventWay(e.event,assignmentState(record),record,prior),changed:false,writes:[]};
  if(wordAdded(prior.questionCard,e.questionCard))return addWord(root,record,prior,e,{eventId:e.id});
  const asked=e.questionCard!==undefined?cardDiffering(prior.questionCard,e.questionCard):[...differing(prior,e,['question']),...(prior.questionCard?.red_reason===e.red_reason?[]:differing(prior,e,['red_reason'])),...(text(e.question)?differing(prior.questionCard,e,['sources_checked']):[])];
  // Only a question keeps who sent it and over which hop. Another event drops both, so they say nothing here.
  const state=assignmentState(record),fields=['event','evidence','owner',...['sender','hop'].filter(k=>prior[k]!==undefined)];
  const other=otherContent(`Event ${e.id}`,[...differing(prior,e,fields),...asked],eventWay(e.event,state,record,prior),{eventId:e.id,state});
  if(other)return other;
  return {ok:true,status:'duplicate-ignored',eventId:e.id,changed:false,state:assignmentState(record),writes:[]};
 }
 if(!record.confirmation)return {ok:false,status:'not-queued',detail:'No queue confirmation is recorded for this request ID.',changed:false,writes:[]};
 const before=assignmentState(record);
 if(e.event==='result-ready'&&before.resultReady&&!pinned)
  return {ok:false,status:'returned-unexecuted',missing:['event.revision'],
   detail:'This job already has a result with a revision. Give the revision that its own worker delivered, never the reportedRevision of a relay from a lower job.',changed:false,writes:[]};
 if(before.closed)return {ok:false,status:'assignment-closed',detail:TERMINAL.has(before.state)?'The assignment was cancelled.':'The result is accepted; request a new revision first.',event:e.event,eventId:e.id,changed:false,state:before,writes:[]};
 // Transport redelivery may have a new event ID. It cannot move the current
 // result back to a previous revision or change the owner or evidence of a pin.
 if(pinned){
  const seen=record.history.findLast(h=>h.event==='result-ready'&&h.revision===e.revision);
  if(seen){
   if(before.resultReady?.revision!==e.revision||seen.owner!==(e.owner??before.owner)||seen.evidence!==e.evidence)
    return {ok:false,status:'event-conflict',eventId:e.id,detail:eventWay(e.event,before,record),changed:false,writes:[]};
   return {ok:true,status:'duplicate-ignored',eventId:e.id,changed:false,state:before,writes:[]};
  }
 }
 if(e.event==='queued')return {ok:true,status:'duplicate-ignored',detail:'The queue confirmation is already the queued event.',changed:false,state:before,writes:[]};
 const carded=e.event==='blocked'&&(e.questionCard!==undefined||text(e.question));
 const received=carded?receiveCard(root,record,e):null;
 if(received?.result)return received.result;
 const entry={id:e.id,event:e.event,requestId,at:e.at,evidence:e.evidence,...(text(e.owner)?{owner:e.owner}:{}),...(received?{question:received.card.question,...received.entry}:text(e.question)?{question:e.question}:{})};
 if(pinned){entry.revision=e.revision;entry.owner=e.owner??before.owner;}
 record.history.push(entry);
 if(received?.mode==='reused')record.history.push({id:`${e.id}:answer`,kind:'answer',requestId,question:e.id,answer:received.card.answer.text??null,answeredBy:received.card.answer.decided_by,at:e.at,revision:received.card.answer.revision,reused:true});
 const [file,...others]=saveAssignments(root,[...new Set([record,...(received?.linkedRecord?[received.linkedRecord]:[])])]),state=assignmentState(record);
 const writes=[file,...others];
 // Relay one hop: to the immediate caller's route, addressed to the upstream ticket.
 // A question card adds the holder's additions[] entry and keeps the plain question
 // for v1 callers; request_id and correlationId stay unchanged. The worker and revision
 // of this hop are named as reported: on the upstream ticket they set no owner and no pin.
 const upstream={to:record.callbacks.route,requestId:record.parent?.requestId||null,correlationId:record.correlationId,event:e.event,eventId:e.id,evidence:e.evidence,...(entry.question?{question:entry.question}:{}),
  ...(pinned?{reportedRevision:entry.revision,reportedBy:entry.owner}:{}),
  ...(received?{questionCard:cardUp(entry,entry.questionCard,e.at,e.addition)}:{})};
 // A blocked question is held here first: this Gardener answers it within its own
 // authority (assignment-answer) and sends the relay up only when it cannot. A
 // question card is always held and answered back (callback on by default),
 // whatever user notification events were selected.
 const holdBlocked=e.event==='blocked'&&(Boolean(received)||!record.callbacks.user.includes('blocked'));
 const quiet=received&&received.mode!=='held';
 const relay=quiet?null:holdBlocked?{...upstream,forwardIfBeyondAuthority:true}:record.callbacks.user.includes(e.event)?upstream:null;
 const top=!record.parent;
 const decision=e.event==='blocked'&&!quiet?{holder:record.ticket.caller,question:e.id,answer:'npm run gardener -- assignment-answer',forward:holdBlocked?(received&&top?'only if beyond this Gardener\'s authority: as the top Gardener escalate to the person (npm run gardener -- assignment-escalate)':'only if the decision is beyond this Gardener\'s authority'):'relayed upstream as a selected event; the holder may still answer'}:null;
 const acceptance=e.event==='result-ready'&&record.callbacks.internal.includes('result-ready')?{route:'verify-and-accept',requestId,correlationId:record.correlationId,eventId:e.id,...(entry.revision?{revision:entry.revision}:{}),evidence:e.evidence,criteria:record.ticket.criteria}:null;
 const card=received?{questionSent:{event:QUESTION_SENT,terminal:false,request_id:entry.questionCard.request_id,hop_id:entry.hopId??null,dedup_key:entry.questionCard.dedup_key,blocked_step:entry.questionCard.holding?.blocked_step,checkpoint_ref:entry.questionCard.holding?.checkpoint_ref,waitingOn:entry.holder,wake_event:entry.questionCard.holding?.wake_event||'answer received'},callback:entry.questionCard.callback,...received.report}:{};
 return {ok:true,status:received?.status||'applied',changed:true,state,relay,...(decision?{decision}:{}),...card,...(e.event==='result-ready'?{criteria:record.ticket.criteria}:{}),acceptance,userNotification:record.callbacks.user.includes(e.event),record:file,writes};
}

// A card carrying red_reason is answered only after it went to the person. saveAssignments holds that
// for every way; both forms of an answer ask here before, for a refusal that says what to do. Each of
// `cards` needs its own proof.
// The Publisher's receipt shows it, or without a Publisher the record of what the top Gardener asked
// in the chat (`asked_in_chat`). Then only the person's own words count, as a cardAnswer.
const hasReceipt=card=>text(card?.human_escalation?.publisher_receipt);
// A receipt counts only on the card that needs the person, and never when it was a mere notice.
export const askedByReceipt=escalation=>text(escalation?.publisher_receipt)&&escalation.level!=='yellow';
const wentToPerson=card=>Boolean(card?.red_reason)&&askedByReceipt(card.human_escalation);
// When the person was asked, as the card shows it; null where it does not.
const askingOf=card=>wentToPerson(card)?{at:card.human_escalation.raised_at}:card?.red_reason?askedInChat(card):null;
const entriesWithCard=r=>[...(r.history||[]),...(r.dispositions||[])].filter(e=>e.questionCard);
// Two copies of one question. Only then was the person asked both at once: a yes holds for the question with its
// request_id, and never for one that is only like it.
const sameQuestion=sameAsk;
// Proof stands on the card itself. It is taken over only from a card that asks this very question.
function takeOverProof(card,node,others){
 if(!card.red_reason||wentToPerson(card))return;
 const same=others.filter(o=>o!==node&&!o.damaged&&sameQuestion(o,node)).map(o=>wordOn(o.card)?{...o.card,red_reason:o.card.red_reason||wordOn(o.card)}:null).filter(Boolean),receipt=same.find(wentToPerson);
 if(receipt){card.human_escalation=structuredClone(receipt.human_escalation);return;}
 const chat=askedInChat(card)?null:same.map(askedInChat).filter(Boolean).sort((a,b)=>Date.parse(a.at)-Date.parse(b.at))[0];
 if(chat)card.asked_in_chat={...chat};
}
// The card with the word that holds for it and with the proof that it may take over. A copy, unless `card` is given.
function withProof(marks,node,first,card=structuredClone(node.card)){
 const mark=marks.mark(node);if(!mark)return card;
 if(!marks.active(node)||!isWord(card.red_reason))card.red_reason=mark.red_reason;
 takeOverProof(card,node,[...(first&&first!==node?[first]:[]),...marks.copies(node)]);
 return card;
}
// The one question before any answer is saved: may this answer stand on this question and on those that are linked
// to it (`askers`)? null: yes. The writer of the records asks it for every answer, whatever command brought it; the
// commands ask it before, to say what to do. It changes nothing.
function answerRefusal(root,marks,node,{askers=[],ids,given,redReason,otherMatter=[],...how}){
 const mark=marks.mark(node),refuse=more=>({ok:false,status:'refused',...more,...ids,changed:false,writes:[]});
 if(mark){
  const cards=[node,...askers].map(n=>withProof(marks,n,node)),below=Boolean(node.record.parent),refusal=needsPerson(root,cards,ids,{given,...how,below});if(!refusal)return null;
  // Nobody is asked from below: the question goes up, with the word on its card.
  const up=()=>{const card=structuredClone(node.card);markFromMatter(marks,node,card);return {relay:upstreamOf(node.record,node.entry,cardUp(node.entry,card,new Date().toISOString()))};},sends=below&&node.entry.event==='blocked'&&node.entry.questionCard&&!askingOf(cards[0]);
  const own=marks.active(node),source=mark.request_id??node.id,before=marks.before(node);
  return {...refusal,...ids,...(sends?up():{}),red_reason:mark.red_reason,red_from:{request_id:source,red_reason:mark.red_reason,at:mark.at??null},...(before.length?{answered_before:before}:{}),
   detail:[`Only the person answers this question (${mark.red_reason}). The mark comes from ${source}.`,
    ...(!below&&!own&&source!==node.id&&Date.parse(mark.at)>Date.parse(node.at)?[`Put ${source} to the person, or send this question anew with the word.`]:[]),node.entry.questionCard?refusal.detail:'This question was saved without a card, so no answer of the person can be saved for it. Send it as a new event with a question card and the word.',
    ...(before.length?[`Answered before the mark, and that stands: ${before.map(b=>b.request_id).join(', ')}.`]:[])].join(' ')};
 }
 const unsaid=redReason===undefined&&!marks.said(node),all=[node,...askers].flatMap(n=>marks.perhaps(n)),questions=all.filter((q,i)=>!otherMatter.includes(q.request_id)&&all.findIndex(x=>x.request_id===q.request_id)===i);
 if(!unsaid&&!questions.length)return null;
 return refuse({reason:unsaid?'who-decides-not-said':'perhaps-the-same-matter',...(questions.length?{questions}:{}),detail:[...(unsaid?[TEXT_B]:[]),...(questions.length?[TEXT_D]:[])].join(' ')});
}
// The same for a command: with what stands beside the answer. `red_reason`: null, or a word, which saves the mark and not
// the answer. `other_matter`: the questions that are another matter. What is said is written on the cards, in memory.
export function answerGate(root,marks,node,{askers=[],ids,given,redReason,otherMatter,who,ask='`assignment-escalate`',...how}){
 const missing=[...(redReason!==undefined&&redReason!==null&&!isWord(redReason)?['red_reason']:[]),...(otherMatter!==undefined&&(!Array.isArray(otherMatter)||!otherMatter.every(text))?['other_matter']:[])];
 if(missing.length)return {ok:false,status:'returned-unexecuted',missing,...ids,...(missing.includes('red_reason')?{detail:TEXT_A}:{}),changed:false,writes:[]};
 const at=new Date().toISOString(),{card,entry}=node,said={by:who,at};
 if(isWord(redReason)&&!marks.active(node)){
  const refused={ok:false,status:'refused',reason:marks.said(node)?'red-item-needs-human-escalation':'who-decides-not-said',...ids,red_reason:redReason};
  if(!entry.questionCard)return {...refused,detail:'This question was saved without a card, so it cannot hold the mark. Send it as a new event with a question card and the word. Nothing was saved.',changed:false,writes:[]};
  giveWord(node,redReason,who,at);
  const up=node.record.parent&&entry.event==='blocked';
  return {...refused,detail:up?'The mark is saved, the answer is not. Below another Gardener, send relay to your caller Gardener; only the top Gardener asks the person.':`${TEXT_B_WORD}${ask}.`,...(up?{relay:upstreamOf(node.record,entry,cardUp(entry,card,at))}:{}),...freedBy(marks,node),changed:true,writes:saveAssignments(root,[node.record])};
 }
 const refusal=answerRefusal(root,marks,node,{askers,ids,given,redReason,otherMatter,...how});
 if(refusal)return refusal;
 if(marks.mark(node)){for(const n of [node,...askers]){const own=marks.active(n);withProof(marks,n,node,n.card);if(!own)markFromMatter(marks,n);}return null;}
 const write=(n,field,value)=>{n.card[field]=value;if(!n.entry.questionCard)n.entry[field]=value;};
 if(redReason===null&&!Object.hasOwn(card,'red_reason')){write(node,'red_reason',null);write(node,'red_reason_said',said);}
 for(const n of [node,...askers]){const other=marks.perhaps(n).filter(q=>otherMatter?.includes(q.request_id));if(other.length)write(n,'other_matter',[...(n.card.other_matter??[]),...other.map(q=>({request_id:q.request_id,...said}))]);}
 return null;
}
const BINDINGS='.cadence/publisher/bindings';
// Read from the project each time: 'yes', 'no', or 'unknown' when the folder cannot be read.
function publisherThere(root){
 try{
  let at=root;
  for(const part of BINDINGS.split('/')){at=path.join(at,part);if(!stat(at))return 'no';if(!fs.statSync(at).isDirectory())return 'unknown';}
  return fs.readdirSync(at).length?'yes':'no';
 }catch{return 'unknown';}
}
// The project states in its package.json which way holds for its questions to the person: "chat" or
// "mark" (the Publisher's receipt). Without it the chat is open only where no Publisher is.
const SETTING='cadence.personQuestions in package.json';
function statedWay(root){
 const file=path.join(root,'package.json');
 try{
  if(!stat(file))return {};
  const own=JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''))?.cadence;
  if(!own||typeof own!=='object'||!Object.hasOwn(own,'personQuestions'))return {};
  return ['chat','mark'].includes(own.personQuestions)?{way:own.personQuestions}:{wrong:`${SETTING} holds neither "chat" nor "mark". Until it does, no answer to a question for the person is taken.`};
 }catch{return {wrong:`package.json cannot be read, so ${SETTING} is not known. Until it is, no answer to a question for the person is taken.`};}
}
const chatOpen=root=>{const s=statedWay(root);return s.way==='chat'||!s.way&&!s.wrong&&publisherThere(root)==='no';};
// What a closed way through the chat has to say: the faulty value, or the setting that is not there.
export const chatClosed=root=>{const s=statedWay(root);return s.wrong??(s.way?'':`Without a receipt: if this project puts such questions to the person in the chat, it states that with ${SETTING}: "chat". That is the person's decision.`);};
export const PERSON='the person';
// What an answer lacks to be the person's own answer to what was asked. A receipt without a time only
// asks for some time of the answer.
const personAnswerGaps=(given,asked)=>[[given?.decided_by===PERSON,'decided_by: "the person"'],[given?.level==='red','level: "red"'],[text(given?.text),'text: the words of the person'],[text(given?.reading),'reading: how you understand them'],
 [isTime(given?.answered_at)&&(Number.isNaN(Date.parse(asked.at))||Date.parse(given?.answered_at)>=Date.parse(asked.at)),`answered_at: the full time, not before the question (${asked.at})`]].filter(([ok])=>!ok).map(([,name])=>name);
// `by`: the command that records what was asked; `field`: where it takes the answer; `below`: another
// Gardener is above, so that nobody is asked from here.
export function needsPerson(root,cards,ids,{given,by='assignment-escalate',field='cardAnswer',below=false}={}){
 for(const red of cards.filter(c=>c?.red_reason)){
  const other=red.request_id&&ids.request_id&&red.request_id!==ids.request_id?` It is the linked card ${red.request_id}.`:'';
  const refuse=detail=>({ok:false,status:'refused',reason:'red-item-needs-human-escalation',detail:detail+other,...ids,changed:false,writes:[]});
  const asked=askingOf(red),receipt=wentToPerson(red);
  if(other&&below&&!asked)return refuse(`This answer would reach a linked card that asks the person something else (${red.red_reason}). Close ${ids.request_id} with assignment-close, then send both questions up, each on its own.`);
  if(below&&!asked)return refuse('Only the top Gardener asks the person. Send the question up to your caller Gardener: the same event, with the word on its card (relay, where this reply has it). The answer comes down with the card.');
  const {wrong:faulty}=statedWay(root);if(faulty)return refuse(faulty);
  if(!receipt&&!chatOpen(root))return refuse(`It is answered only with the top Gardener's human_escalation and its Publisher receipt. ${chatClosed(root)}`.trim());
  if(!given)return refuse(receipt?`Send the person's words as ${field}; this short form never answers it.`:`Put it to the person in the chat, record that with assignment-escalate and askedInChat, then send the person's words as cardAnswer; this short form never answers it.`);
  if(!asked)return refuse(`Ask the person in the chat, then record the words with ${by} (askedInChat, at), then send the answer.`);
  const wrong=personAnswerGaps(given,asked);
  if(wrong.length)return refuse(`Their answer needs in ${field}: ${wrong.join('; ')}.`);
 }
 return null;
}
export const askedInChat=card=>text(card?.asked_in_chat?.words)&&!Number.isNaN(Date.parse(card.asked_in_chat.at))?card.asked_in_chat:null;
// Puts the question as it was asked in the chat on the card, in memory only. Null where this way is
// closed: the card is not for the person alone, or the project does not take the chat.
export function askInChat(root,card,words,at){
 if(!card.red_reason||!chatOpen(root))return null;
 const missing=[['askedInChat',text(words)],['at',isTime(at)]].filter(([,ok])=>!ok).map(([k])=>k);
 if(missing.length)return {missing};
 card.asked_in_chat={words,at};
 return {asked:card.asked_in_chat};
}
// Every asker that the answer to this entry reaches too, and the question to which this one is linked, if its answer
// comes from there. `marks`: made with the record of this entry in hand, or read once for a list of records.
export const linkedAskers=(marks,entry)=>marks.askersOf(nodeIn(marks,entry)).map(({record,entry})=>({requestId:record.requestId,record,entry}));
export const linkOf=(marks,entry)=>marks.tied(nodeIn(marks,entry));
const nodeIn=(marks,entry)=>marks.nodeOf(entry)??marks.nodes.find(n=>!n.damaged&&n.entry.id===entry.id&&n.id===entry.questionCard?.request_id&&n.entry.hopId===entry.hopId)??{entry,card:entry.questionCard??{},id:null};
// Questions that are like this one, for the person's one message. Each still gets its own asking and its own answer.
const stateOfNode=({record,entry,card})=>card.answer||entry.answeredV1?'answered':card.closure||entry.cardOutcome==='closed-unanswered'||assignmentState(record).closed?'closed':'open';
export function similarTo(marks,node){
 const like=marks.nodes.filter(n=>!n.damaged&&n.id&&n.id!==node.id&&(marks.all.get(n)===marks.all.get(node)||text(node.card.dedup_key)&&n.card.dedup_key===node.card.dedup_key));
 if(!marks.personal(node)&&!like.some(n=>marks.personal(n)))return {};
 const similar=like.filter((n,i)=>like.findIndex(x=>x.id===n.id)===i).map(n=>({request_id:n.id,item:itemOf(n.record,n.entry,n.card),question:n.card.question,state:stateOfNode(n)}));
 return similar.length?{similar}:{};
}
// The card as this holder sends it on: with its line in additions[], and the word of the matter.
const cardUp=(entry,card,at,addition)=>({...card,additions:[...(card.additions??[]),{by:entry.holder,at,context:text(addition)?addition:'forwarded as received',sources_checked_added:[],recommendation:card.recommendation}]});
// Open questions that were linked, and are on their own because the matter belongs to the person: each has to be put to
// them by itself, so it gets its finished card and its next step. Without the question that the call is about.
export function freedBy(marks,node){
 const broken=n=>n.entry.linkedTo&&marks.link(n)&&!marks.tied(n),ends=new Set();
 for(const n of marks.nodes)if(broken(n)&&marks.all.get(n)===marks.all.get(node)){ends.add(n);for(const to of marks.ends(n.entry.linkedTo))ends.add(to);}
 const freed=[...ends].filter(n=>!n.damaged&&n!==node&&!sameAsk(n,node)&&n.entry.event==='blocked'&&stateOfNode(n)==='open').map(n=>{
  const {record,entry}=n,own=structuredClone(n.card);markFromMatter(marks,n,own);const questionCard=cardUp(entry,own,new Date().toISOString()),at={requestId:record.requestId,question:entry.id,request_id:n.id,questionCard};
  return record.parent?{...at,relay:upstreamOf(record,entry,questionCard),next:'Only the person answers it, and no answer to another question does. Send relay to your caller Gardener.'}
   :{...at,next:'Only the person answers it, and no answer to another question does. Ask them and record that with assignment-escalate (requestId and question as here).'};
 });
 return freed.length?{freed}:{};
}
const upstreamOf=(record,entry,questionCard)=>({to:record.callbacks.route,requestId:record.parent?.requestId||null,correlationId:record.correlationId,event:entry.event,eventId:entry.id,evidence:entry.evidence,...(entry.question?{question:entry.question}:{}),questionCard});
// The linked askers that a crash left without the saved answer. The answer's own line names whom it was given
// to: who linked later, whose question was closed or whose task ended does not get it by a repetition.
export function lackingAskers(record,entry,askers){
 const {answer}=entry.questionCard,line=record.history.findLast(h=>['answer','answer-revision'].includes(h.kind)&&h.question===entry.id&&h.revision===answer?.revision);
 return askers.filter(a=>line?.askers?.some(x=>x.requestId===a.record.requestId&&x.question===a.entry.id)&&!a.entry.questionCard.closure&&!a.record.history.some(h=>h.kind==='answer'&&h.question===a.entry.id&&h.revision===undefined&&!h.stub&&!h.linkedFrom)&&!sameContent(a.entry.questionCard.answer,answer)&&!assignmentState(a.record).closed);
}
const marksFor=new WeakMap();
// The marks for a list of records that was read from this project; read once for each list.
export function marksIn(root,records){
 if(!marksFor.has(records))marksFor.set(records,marksOf(root));
 return marksFor.get(records);
}
// Who may answer this entry: `personOnly`, `put` (the person was asked and it counts), and the refusal
// of `given`. It reads only. `records`: the ledger; its marks are read once for each list.
export function personCheck(root,records,record,entry,given){
 const marks=marksIn(root,records),node=marks.nodes.find(n=>!n.damaged&&n.record.requestId===record.requestId&&n.entry.id===entry.id&&n.entry.event===entry.event);
 if(!node)return {personOnly:false,put:false,refusal:null};
 const personOnly=Boolean(marks.mark(node)),refusal=answerRefusal(root,marks,node,{ids:{requestId:record.requestId,request_id:node.id??undefined},given});
 return {personOnly,put:personOnly&&!refusal&&Boolean(askingOf(withProof(marks,node))),refusal};
}

// The person's answer below another Gardener: only what came down with the card counts, and other words beside it are refused.
export function otherThanAbove(card,given,sent,way,ids){
 const differs=[...changes(given,sent),...(given.revision===sent.revision?[]:['revision'])];
 return differs.length?{ok:false,status:'refused',reason:'known-key-other-content',...ids,request_id:card.request_id,differs,changed:false,writes:[],
  detail:`The answer to ${card.request_id} came down with its card, and this one differs in ${differs.join(', ')}. Nothing was saved. Only the words of the person as they came down count. ${way}`}:null;
}
// Relay an answer back to the same owner that asked. A v1 answer is plain text
// (`answer`, `answeredBy`). A card answer (`cardAnswer`, or the answered
// `questionCard` relayed from above) carries the complete answer block; it resumes
// the asker once, reaches every linked asker, and a later revision replaces it
// (answer_history[]) without a second resume.
export function relayAnswer(given){
 const saved={writes:[]};return withSavedWord(relayTo(given,saved),saved);
}
function withSavedWord(done,saved){
 // The word is saved first, whatever becomes of the rest: then the reply says so.
 if(!saved.writes.length||done.ok&&done.writes?.length)return done;
 return {...done,changed:true,detail:[done.detail?.replace('Nothing was saved.','The answer was not saved.'),'The mark is saved.'].filter(Boolean).join(' '),writes:[...new Set([...saved.writes,...(done.writes??[])])]};
}
// A card from above with the same ID answers this question only if it asks the same.
const otherAsk=(card,incoming,ids)=>otherContent(`Question ${card.request_id}`,incoming?.request_id===card.request_id?askDiffers(card,incoming).map(k=>'questionCard.'+k):[],'The card from above asks something else under this ID, so its answer is not for this question. Ask your caller Gardener for the answer to this one.',{...ids,request_id:card.request_id});
// A word that is none of the nine says nothing that could be saved, on the way down as on the way up.
const unknownWord=(incoming,ids)=>incoming?.red_reason!==undefined&&incoming?.red_reason!==null&&!isWord(incoming.red_reason)?{ok:false,status:'returned-unexecuted',missing:['red_reason'],...ids,request_id:incoming.request_id,detail:TEXT_A,changed:false,writes:[]}:null;
export {otherAsk,unknownWord};
function relayTo({project,requestId,question,answer,answeredBy,at,cardAnswer,questionCard,note,adopted,red_reason:redReason,other_matter:otherMatter},saved){
 const root=projectRoot(project),incoming=questionCard&&typeof questionCard==='object'?questionCard:null;
 let given=cardAnswer??incoming?.answer;
 if(Number.isInteger(given?.supersedes))given={...given,supersedes:String(given.supersedes)};
 if(given===undefined||given===null){
  const missing=[['requestId',requestId],['question',question],['answer',answer],['answeredBy',answeredBy],['at',at]].filter(([k,v])=>!text(v)||k==='at'&&!isTime(v)).map(([k])=>k);
  if(missing.length)return {ok:false,status:'returned-unexecuted',missing,writes:[]};
  const record=readAssignment(root,requestId);if(!record)return {ok:false,status:'unknown-request',requestId,writes:[]};
  const open=assignmentState(record).openQuestion,entry=record.history.find(h=>h.id===question),waits=h=>h?.questionCard&&!h.answeredV1&&!h.questionCard.answer&&!h.questionCard.closure;
  // A later question of the same task that is linked to this one hides it, but gets the same answer.
  const hidden=open&&waits(entry)&&record.history.some(h=>h.id===open.eventId&&h.linkedTo?.requestId===requestId&&h.linkedTo.eventId===question);
  if(!open||open.eventId!==question&&!hidden)return {ok:false,status:'no-open-question',requestId,question,writes:[]};
  const skipped=new Set(),own=entry?.questionCard,reason=incoming?.red_reason;
  ledger(root,skipped);
  const foreign=own&&otherAsk(own,incoming,{requestId});if(foreign)return foreign;
  const unclear=own&&unknownWord(incoming,{requestId});if(unclear)return unclear;
  if(own&&reason&&!wordOn(own)){takeWord(own,incoming,record);saved.writes=[saveAssignment(root,record)];}
  // Everybody who asked the same and still waits gets the short answer too.
  // One copy of each task: several of its questions can be linked.
  const loaded=new Map([[requestId,record]]),load=id=>{if(!loaded.has(id))loaded.set(id,readAssignment(root,id));return loaded.get(id);};
  const before=own&&marksOf(root,[record]),all=!own||linkOf(before,entry)?[]:linkedAskers(before,entry).map(l=>{const rec=load(l.requestId),ent=rec.history.find(h=>h.id===l.entry.id);
   return {rec,ent,line:rec.history.find(h=>h.kind==='answer'&&h.question===ent.id&&h.linkedFrom?.requestId===requestId&&h.linkedFrom.question===question)};}).filter(({rec})=>!assignmentState(rec).closed);
  const askers=all.filter(({ent})=>waits(ent)),reached=all.filter(a=>a.line);
  if(!own&&reason)return needsPerson(root,[{red_reason:reason}],{requestId},{below:Boolean(record.parent)});
  const marks=marksOf(root,[...loaded.values()]),refusal=answerGate(root,marks,marks.nodeOf(entry),{askers:askers.map(a=>marks.nodeOf(a.ent)),ids:{requestId,...(own?{request_id:own.request_id}:{})},redReason,otherMatter,who:record.ticket.caller});
  if(refusal)return refusal;
  // A stop left this answer with a part of the askers: only the same words may end the work.
  const other=reached.find(a=>a.line.answer!==answer);
  if(other)return {ok:false,status:'refused',reason:'answer-partly-saved',requestId,question,saved_answer:other.line.answer,changed:false,writes:[],
   detail:`An earlier call stopped halfway: question ${other.ent.id} of ${other.rec.requestId} has other words already, those in saved_answer. Nothing was saved now. Send the same words again, and everybody has them. To give other words, send the full answer (cardAnswer): it reaches everybody.`};
  // A v1 answer on a card closes it for dedup without a complete answer block to reuse.
  if(entry?.questionCard)entry.answeredV1=true;
  record.history.push({id:`${question}:answer`,kind:'answer',requestId,question,answer,answeredBy,at});
  const linked=[...reached,...askers].map(({rec,ent,line})=>{
   if(!line){ent.answeredV1=true;rec.history.push({id:`${ent.id}:answer`,kind:'answer',requestId:rec.requestId,question:ent.id,answer,answeredBy,at,linkedFrom:{requestId,question}});}
   const to=answerTarget(rec,ent);return {to,requestId:rec.requestId,question:ent.id,relay:{to,requestId:rec.requestId,question:ent.id,answer}};
  });
  // This task last: after a stop in between, its question is still open and the same call ends the work.
  const writes=saveAssignments(root,[...new Set([...askers.map(a=>a.rec).filter(r=>r!==record),record])]),file=writes.at(-1),owner=answerTarget(record,entry);
  return {ok:true,status:'answer-relayed',to:owner,state:assignmentState(record),relay:{to:owner,requestId,question,answer},...(linked.length?{linked}:{}),...skippedRecords(skipped),record:file,writes};
 }
 let plain=text(answer)?answer:text(given?.text)?given.text:null,by=text(answeredBy)?answeredBy:given?.decided_by;
 const missing=[['requestId',requestId],['question',question],['answer',plain],['answeredBy',by],['at',at]].filter(([k,v])=>!text(v)||k==='at'&&!isTime(v)).map(([k])=>k);
 const invalid=answerProblems(given);
 // Two texts for one answer: only one could be saved.
 if(cardAnswer&&text(answer)&&text(given.text)&&answer!==given.text)invalid.push('answer: differs from cardAnswer.text; give the words once');
 if(missing.length||invalid.length)return {ok:false,status:'returned-unexecuted',missing:[...missing,...invalid],writes:[]};
 const records=new Map(),load=id=>{if(!records.has(id))records.set(id,readAssignment(root,id));return records.get(id);};
 const record=load(requestId);if(!record)return {ok:false,status:'unknown-request',requestId,writes:[]};
 const entry=record.history.find(h=>h.id===question&&h.event==='blocked');
 if(!entry?.questionCard)return {ok:false,status:'no-open-question',requestId,question,detail:'No question card is recorded for this blocked event; answer it as v1 (answer, answeredBy).',writes:[]};
 const card=entry.questionCard;
 if(incoming&&incoming.request_id!==card.request_id)return {ok:false,status:'request-id-mismatch',expected:card.request_id,received:incoming.request_id,writes:[]};
 if(incoming&&incoming.correlation_id!==card.correlation_id)return {ok:false,status:'correlation-id-mismatch',expected:card.correlation_id,received:incoming.correlation_id,writes:[]};
 const foreign=otherAsk(card,incoming,{requestId});if(foreign)return foreign;
 const unclear=unknownWord(incoming,{requestId});if(unclear)return unclear;
 const skipped=new Set();ledger(root,skipped);
 if(incoming?.red_reason&&!wordOn(card)){takeWord(card,incoming,record);saved.writes=[saveAssignment(root,record)];}
 const linkedNow=marksOf(root,[record]);
 if(linkOf(linkedNow,entry))return {ok:false,status:'linked-asker',detail:'This asker is linked to an open card; answer that card and the answer reaches every linked asker.',linkedTo:entry.linkedTo,writes:[]};
 // Adopt the top Gardener's escalation from the card relayed down, never invent one: the top
 // Gardener itself has no card from above, only what it recorded.
 if(record.parent&&hasReceipt(incoming)&&(!card.human_escalation||card.red_reason&&!wentToPerson(card)))card.human_escalation=incoming.human_escalation;
 if(record.parent&&!card.asked_in_chat&&askedInChat(incoming))card.asked_in_chat=incoming.asked_in_chat;
 const askers=linkedAskers(linkedNow,entry).map(l=>{const rec=load(l.requestId);return {rec,ent:rec.history.find(x=>x.id===l.entry.id)};});
 const marks=marksOf(root,[...records.values()]),node=marks.nodeOf(entry),theirs=Boolean(marks.mark(node));
 // Below another Gardener the person's answer is the one that came down with the card.
 if(theirs&&record.parent&&incoming?.answer){
  const beside={...given,...(!cardAnswer&&text(answer)?{text:answer}:{}),...(text(answeredBy)?{decided_by:answeredBy}:{})},other=otherThanAbove(card,beside,incoming.answer,'Send the card alone.',{requestId});if(other)return other;
 }
 // The words and the name are the person's, whatever stands beside the cardAnswer.
 if(theirs){plain=given.text;by=given.decided_by;}
 const current=card.answer;
 const old=oldNumber(current,{...given,text:plain},{requestId,request_id:card.request_id},[...(card.answers_before||[]),...(card.answer_history||[])]);
 // A crash between two files can leave a linked asker without the answer: the repetition brings it there.
 const behind=old?.repeated?lackingAskers(record,entry,askers.map(a=>({...a,record:a.rec,entry:a.ent}))):[];
 if(!(old?.repeated&&!behind.length)){
  const refusal=answerGate(root,marks,node,{askers:askers.map(a=>marks.nodeOf(a.ent)),ids:{requestId,request_id:card.request_id},given,redReason,otherMatter,who:record.ticket.caller,below:Boolean(record.parent)});
  if(refusal)return refusal;
 }

 if(card.closure)return {ok:false,status:'card-closed',closure:card.closure,request_id:card.request_id,changed:false,writes:[]};
 if(old?.refusal)return old.refusal;
 const kept=card.answer_notes||[],unsaved=old?[...(text(redReason)&&!marks.active(node)?.own?['red_reason']:[]),...(text(note)&&!kept.some(n=>n.note===note)?['note']:[]),...((incoming?.answer_notes||[]).some(n=>!kept.some(m=>sameContent(m,n)))?['answer_notes']:[])]:[];
 const other=otherContent(`Answer ${current?.revision}`,unsaved,`Send it with revision ${current?.revision+1} and supersedes "${current?.revision}".`,{requestId,request_id:card.request_id,next_revision:current?.revision+1});
 if(other)return other;
 if(old&&!behind.length)return {ok:true,status:'duplicate-ignored',detail:'This answer is already recorded (one callback per request_id and revision).',request_id:card.request_id,revision:given.revision,changed:false,state:assignmentState(record),writes:[]};
 const notes=[...(card.answer_notes||[])];for(const n of incoming?.answer_notes||[])if(!notes.some(m=>JSON.stringify(m)===JSON.stringify(n)))notes.push(n);
 const holder=record.ticket.caller;
 if(!old)notes.push({by:holder,at,adopted:adopted||(given.decided_by===holder?'decided-on-basis':'yes'),note:text(note)?note:given.decided_by===holder?'decided here':`adopted from ${given.decided_by}`});
 // Earlier answers that never came here: the card from above names them. Kept apart from the history of this
 // card, because nobody here acted on them. One that arrives late is then known as replaced.
 const before=[...(card.answers_before||[])],known=a=>[...before,...(card.answer_history||[]),current].some(b=>b&&b.revision===a.revision&&!changes(a,b).length);
 for(const a of [incoming?.answers_before,incoming?.answer_history].flat())if(Number.isInteger(a?.revision)&&a.revision<given.revision&&!known(a))before.push(a);
 const next=old?card:{...card,answer:{...given,text:plain},answer_notes:notes,...(before.length?{answers_before:before}:{}),...(current?{answer_history:[...(card.answer_history||[]),current]}:{})};
 const deliveries=[],apply=(rec,ent,cardValue)=>{
  ent.questionCard=cardValue;
  const open=assignmentState(rec).openQuestion,resumes=Boolean(open&&open.eventId===ent.id);
  rec.history.push(resumes?{id:`${ent.id}:answer`,kind:'answer',requestId:rec.requestId,question:ent.id,answer:plain,answeredBy:by,at,revision:given.revision}
   :{id:`${ent.id}:answer:r${given.revision}`,kind:'answer-revision',requestId:rec.requestId,question:ent.id,answer:plain,answeredBy:by,at,revision:given.revision});
  const to=answerTarget(rec,ent);
  deliveries.push({to,requestId:rec.requestId,question:ent.id,request_id:cardValue.request_id,revision:given.revision,resumed:resumes,relay:{to,requestId:rec.requestId,question:ent.id,answer:plain,questionCard:cardValue}});
 };
 if(!old){apply(record,entry,next);if(askers.length)record.history.at(-1).askers=askers.map(({rec,ent})=>({requestId:rec.requestId,question:ent.id}));}
 // Every linked asker (same dedup_key or linked by judgement at this holder) gets every revision.
 for(const {rec,ent} of old?behind:askers)apply(rec,ent,{...ent.questionCard,answer:next.answer,answer_notes:notes,...(next.answer_history?{answer_history:next.answer_history}:{})});
 const left=marks.personal(node)?freedBy(marks,node):{};
 const writes=[...new Set(saveAssignments(root,[...records.values()]))];
 if(old)return {ok:true,status:'linked-askers-completed',detail:'This answer was recorded already, but not for every linked asker. Now it is.',request_id:card.request_id,revision:given.revision,state:assignmentState(record),linked:deliveries,...left,...skippedRecords(skipped),writes};
 const [own,...linked]=deliveries;
 return {ok:true,status:current?'answer-replaced':'answer-relayed',to:own.to,resumed:own.resumed,request_id:card.request_id,revision:given.revision,state:assignmentState(record),relay:own.relay,linked,...left,...skippedRecords(skipped),
  ...(given.level==='yellow'&&!current?{forwardForView:'yellow answer under ownership: also forward the card one hop up for the person\'s view (the top Gardener sets the advisory attention mark through Publisher)'}:{}),
  ...(current?{apply:`apply through how_to_undo: ${current.how_to_undo}`}:{}),
  ...(next.human_escalation&&!record.parent&&cardClosed(next)?{clearMark:'the card is closed: have Publisher clear or lower the attention mark (assignment-clear)'}:{}),
  record:output(root,recordPath(requestId)),writes};
}

// A word that comes down with a card from above.
// The same card once more, and only its word is new: a word can always be added, also after the card went up without it.
const wordAdded=(saved,now)=>Boolean(saved&&isWord(now?.red_reason)&&!wordOn(saved)&&!cardDiffering(saved,now).some(k=>k!=='questionCard.red_reason'));
function addWord(root,{requestId},{id},{questionCard:incoming,evidence},more){
 const record=readAssignment(root,requestId),entry=record.history.find(h=>h.id===id),marks=marksOf(root,[record]),node=marks.nodeOf(entry);
 // An answer that somebody else gave before stands, and whoever asked works with it: no list shows that, so the reply does.
 const full=entry.questionCard.answer,line=full?null:entry.answeredV1?record.history.findLast(h=>h.kind==='answer'&&h.question===id):null,by=full?.decided_by??line?.answeredBy,stands=(full||line)&&by!==PERSON;
 takeWord(entry.questionCard,incoming,record);
 const told=[`This question was here already. Its word is saved now, and only the person answers it.${record.parent?' Send relay to your caller Gardener, also if you sent the question up before.':''}`,
  ...(stands?[`${by} answered it before that, and whoever asked works with this answer until the person's own replaces it (${full?`revision ${full.revision+1}, supersedes "${full.revision}"`:'as cardAnswer with revision 1'}). No list shows this question as open.${record.parent?'':' Ask the person now, with assignment-escalate.'}`]:[]),
  ...(differing(entry,{evidence},['evidence']).length?['The new evidence is not saved; the first one stays.']:[])];
 return {ok:true,status:'word-added',...more,request_id:entry.questionCard.request_id,red_reason:entry.questionCard.red_reason,detail:told.join(' '),...(stands?{answered_before:[{request_id:entry.questionCard.request_id,answer:full?full.text??null:line.answer,answered_by:by}]}:{}),
  ...(record.parent?{relay:upstreamOf(record,entry,cardUp(entry,entry.questionCard,new Date().toISOString()))}:{}),...freedBy(marks,node),changed:true,writes:[saveAssignment(root,record)],state:assignmentState(record)};
}
function takeWord(card,incoming,record){
 card.red_reason=isWord(incoming.red_reason)?incoming.red_reason:'authority';card.red_reason_said={by:record.callbacks?.route??'above',at:new Date().toISOString()};
 if(incoming.red_from&&typeof incoming.red_from==='object')card.red_from=structuredClone(incoming.red_from);
}

// --- Question cards on the relay ----
// Delegate vocabulary: a blocked event carrying a question card is the asker's
// non-terminal QUESTION_SENT (its own request stays open); a card from a sender
// that is neither a recorded child of the holder nor an `area` hop for an area the
// holder owns returns SENDER_NOT_CHILD with the right owner named.
export const QUESTION_SENT='QUESTION_SENT';
export const SENDER_NOT_CHILD='invalid_input:sender_not_child';
export const QUESTION_CARD_PRESET='gardener-question-card-v1';
export const ANSWER_FIELDS=Object.freeze(['decided_by','level','basis','authority_source','reversible','how_to_undo','answered_at','revision','supersedes']);
const HOP_KINDS=['up','area'],LEVELS=['green','yellow','red'],KINDS=['decision','preference','fact','access'],SOURCE_STATES=['read','absent','inaccessible'];
let gate=null;
// The packaged card standard (Assistant Base cards/question-card.md) and its ticket-check.
function cardGate(){
 if(!gate){const require=createRequire(import.meta.url),dir=path.dirname(require.resolve('@cadence-garden/assistant-base/package.json'));
  gate={ticketCheck:require(path.join(dir,'lib','ticket-check.cjs')).ticketCheck,markdown:fs.readFileSync(path.join(dir,'payload','cards','question-card.md'),'utf8')};}
 return gate;
}
export function questionDedupKey({item,area,question}){
 return crypto.createHash('sha256').update(`${item}|${area}|${String(question).toLowerCase().replace(/\s+/g,' ').trim()}`,'utf8').digest('hex');
}
// ticket-check against the packaged card plus the card rules ticket-check cannot see:
// callback.required false needs a reason; sources_checked entries {source, state, finding}.
export function validateQuestionCard(card){
 if(!card||typeof card!=='object'||Array.isArray(card))return {ok:false,request_id:null,missing:['questionCard']};
 const check=cardGate().ticketCheck(card,cardGate().markdown),missing=new Set(check.missing);
 if(card.callback!==undefined&&(!card.callback||typeof card.callback!=='object'))missing.add('callback');
 else if(card.callback?.required===false&&!text(card.callback.reason))missing.add('callback.reason');
 if(Array.isArray(card.sources_checked)&&card.sources_checked.some(s=>!s||!text(s.source)||!SOURCE_STATES.includes(s.state)||!text(s.finding)))missing.add('sources_checked');
 if(card.red_reason!==null&&!isWord(card.red_reason))missing.add('red_reason');
 if(text(card.kind)&&!KINDS.includes(card.kind))missing.add('kind');
 if(text(card.request_id)&&!ID.test(card.request_id))missing.add('request_id');
 if(card.holding&&typeof card.holding==='object'&&card.holding.answer_by!==undefined&&!isTime(card.holding.answer_by))missing.add('holding.answer_by');
 if(text(card.asked_in_chat?.at)&&!isTime(card.asked_in_chat.at))missing.add('asked_in_chat.at');
 for(const k of ['chain','additions','linked_askers','answer_notes','answer_history'])if(card[k]!==undefined&&!Array.isArray(card[k]))missing.add(k);
 return {ok:!missing.size,request_id:check.request_id,missing:[...missing].sort()};
}
// a v1 sender's free-text question wrapped into a valid card by the receiver.
export function wrapV1Question(record,event){
 // The address of a session is no item: two tasks of one session would be the same matter.
 const item=record.confirmation?.assignment||record.requestId,area=record.ticket?.scope||'unknown',asker=record.confirmation?.receiver;
 const candidate=`${record.requestId}/${event.id}`,request_id=ID.test(candidate)?candidate:`v1-${digest(candidate)}`;
 return {request_id,correlation_id:record.correlationId,upstream_request_id:record.requestId,
  origin:{role:asker,issue:record.confirmation?.assignment,run:record.requestId,step:event.id,item,session:null,checkpoint_ref:event.evidence},
  question:event.question,kind:'fact',area,
  holding:{blocked_step:record.ticket?.outcome||record.requestId,checkpoint_ref:record.confirmation?.assignment||event.evidence,wake_event:'answer received',continues_meanwhile:[]},
  sources_checked:Array.isArray(event.sources_checked)&&event.sources_checked.length?event.sources_checked:[{source:'v1 sender',state:'absent',finding:'not supplied'}],options:[],
  preset:{owner:record.ticket?.caller,ref:QUESTION_CARD_PRESET,revision:'v1'},
  recommendation:{answer:'none',reason:'v1 sender supplied no options'},
  dedup_key:questionDedupKey({item:record.requestId,area,question:event.question}),matter_item:record.requestId,...(event.red_reason!==undefined?{red_reason:event.red_reason}:{}),
  callback:{required:true,return_to:asker,continuation:record.ticket?.outcome||record.requestId},chain:[],additions:[]};
}
// Does `given` say what is saved? Only then may its number be one that is used already. The time and
// the numbers themselves do not make another answer.
const SAID=['text','reading','decided_by','level','basis','authority_source','reversible','how_to_undo'];
// null: `given` is new. Else either the repetition of the saved answer, or a changed one with an old
// number, which is refused with the number to give.
const said=v=>v===undefined||typeof v==='string'&&!v.trim()?null:v,changes=(a,b)=>SAID.filter(k=>said(a[k])!==said(b[k]));
// `earlier`: the answers that the saved one has replaced.
export function oldNumber(current,given,ids={},earlier=[]){
 if(!current||given.revision>current.revision)return null;
 const changed=changes(given,current),next=current.revision+1,before=(earlier||[]).findLast(a=>!changes(given,a).length);
 if(!changed.length)return {repeated:true};
 // An earlier answer that arrives late must not replace the newer one just because it gets a number.
 if(before)return {refusal:{ok:false,status:'refused',reason:'answer-replaced-before',...ids,earlier_revision:before.revision,changed:false,writes:[],
  detail:`This is what revision ${before.revision} said, and revision ${current.revision} has replaced it. Nothing was saved. If it only arrived late, leave it. Only if the one who decided went back to it, send it with revision ${next} and supersedes "${current.revision}".`}};
 return {refusal:{ok:false,status:'refused',reason:'answer-number-used',...ids,next_revision:next,changed:false,writes:[],
  detail:`The saved answer is revision ${current.revision}, and this one differs in ${changed.join(', ')}. Nothing was saved. Send a changed answer with revision ${next} and supersedes "${current.revision}".`}};
}
function answerProblems(a){
 if(!a||typeof a!=='object'||Array.isArray(a))return ['answer'];
 const bad=[];
 for(const k of ['decided_by','basis','authority_source','how_to_undo','answered_at'])if(!text(a[k]))bad.push('answer.'+k);
 if(!LEVELS.includes(a.level))bad.push('answer.level');
 if(typeof a.reversible!=='boolean')bad.push('answer.reversible');
 else if(a.level==='yellow'&&!a.reversible)bad.push('answer.reversible (a yellow answer needs a reversible option or stub)');
 if(text(a.answered_at)&&!isTime(a.answered_at))bad.push('answer.answered_at');
 if(!Number.isInteger(a.revision)||a.revision<1)bad.push('answer.revision');
 else if(a.revision>1&&!text(a.supersedes)&&!Number.isInteger(a.supersedes))bad.push('answer.supersedes');
 return bad;
}
// Every readable record. A damaged one never blocks another job: it is left out and its
// request ID (its file name when the ID cannot be read) goes into `skipped`, which the
// calling operation reports as skippedRecords. One that is still JSON goes into `damaged`: its marks count.
export function ledger(root,skipped=new Set(),damaged=[]){
 const dir=output(root,BASE);if(!stat(dir)?.isDirectory())return [];
 return fs.readdirSync(dir).filter(f=>f.endsWith('.json')).sort().flatMap(f=>{
  const source=fs.readFileSync(path.join(dir,f),'utf8');
  try{const record=JSON.parse(source);let valid=false;try{valid=validDelegation(record);}catch{}if(valid)return [record];if(record&&typeof record==='object')damaged.push(record);}catch{}
  const id=/"requestId"\s*:\s*"([^"\\]+)"/.exec(source)?.[1];
  skipped.add(id&&digest(id)+'.json'===f?id:f);return [];
 });
}
export const skippedRecords=skipped=>skipped?.size?{skippedRecords:[...skipped]}:{};
const cardSummary=entry=>entry.questionCard?{request_id:entry.questionCard.request_id,hop_id:entry.hopId??null,chain:entry.questionCard.chain,blocked_step:entry.questionCard.holding?.blocked_step,checkpoint_ref:entry.questionCard.holding?.checkpoint_ref,wake_event:entry.questionCard.holding?.wake_event||'answer received',...(entry.linkedTo?{linkedTo:entry.linkedTo}:{}),...(entry.unresolvedOwner?{unresolvedOwner:true}:{})}:null;
// A card is closed once answered, unless the top Gardener escalated it to the person
// after that answer (a yellow answer awaiting the person's replacing answer).
// A card is also closed by an explicit closure (: returned unexecuted, closed
// unanswered, or a yellow card the person declined).
const cardClosed=card=>Boolean(card?.closure)||Boolean(card?.answer)&&!(card.human_escalation&&Date.parse(card.answer.answered_at)<Date.parse(card.human_escalation.raised_at));
export const answerTarget=(record,entry)=>entry?.hop==='area'&&text(entry.sender)?entry.sender:record.confirmation.receiver;
// The questions of a job that still wait for an answer.
export function openQuestionsOf(record){
 const state=assignmentState(record);
 return state.closed?[]:record.history.filter(h=>h.event==='blocked'&&(h.questionCard?!h.answeredV1&&!cardClosed(h.questionCard):state.openQuestion?.eventId===h.id));
}
// The questions that the check of a result asked and that still hold it.
export function acceptanceQuestionsOf(record){
 return assignmentState(record).closed?[]:(record.dispositions||[]).filter(d=>d.questionCard&&d.held&&d.cardOutcome==='open'&&!d.questionCard.answer);
}
const sameBasis=(a,b)=>{const norm=list=>JSON.stringify((list||[]).map(s=>[s.source,s.state,s.finding]).sort());return norm(a)===norm(b);};
// Areas a holding Gardener owns: the assignment scope it delegated and its registered children.
function ownedAreas(root,record){
 let ids=[];try{ids=children({project:root}).children.map(c=>c.id);}catch{}
 return [...new Set([record.ticket?.scope,...ids].filter(text))];
}

// Dedup: an open card of the same question (the rule of Assistant Base, not the key on the card) held by this receiving owner, or else the latest
// closed one. The key alone, written by the asker, links nothing. Scoped to one holder's ledger; never spans parents.
export function openQuestionByKey(root,holder,node,skipped,marks=marksOf(projectRoot(root))){
 const base=projectRoot(root),records=ledger(base,skipped);let closed=null;
 for(const record of records)for(const h of record.history||[]){
  if(h.event!=='blocked'||!h.questionCard||linkOf(marks,h)||h.reusedFrom||h.answeredV1||h.holder!==holder)continue;
  if(h.questionCard.request_id===node.id?!sameAsk({id:node.id,card:h.questionCard},node):!sameOffer({record,entry:h,card:h.questionCard},node))continue;
  const match={requestId:record.requestId,eventId:h.id,request_id:h.questionCard.request_id,holder,card:h.questionCard};
  if(!cardClosed(h.questionCard))return {...match,state:'open'};
  if(!h.questionCard.answer)continue;
  if(!closed||Date.parse(h.questionCard.answer.answered_at)>Date.parse(closed.card.answer.answered_at))closed=match;
 }
 return closed?{...closed,state:'closed'}:null;
}

// Receipt of a question card at the holding Gardener (the assignment's caller).
// Returns {result} to stop (returned unexecuted, mismatch, replay) or the entry to record.
function receiveCard(root,record,e){
 const holder=record.ticket.caller,asker=record.confirmation.receiver,kind=e.hop??'up';
 const skipped=new Set(),stop=result=>({result:{changed:false,relay:null,writes:[],...result,...skippedRecords(skipped)}});
 if(!HOP_KINDS.includes(kind))return stop({ok:false,status:'returned-unexecuted',missing:[],invalid:['event.hop: up or area']});
 if(kind==='area'&&!text(e.sender))return stop({ok:false,status:'returned-unexecuted',missing:['event.sender']});
 let card,wrapped=false;
 const says=more=>stop({ok:false,status:'returned-unexecuted',missing:['red_reason'],detail:TEXT_A,...more});
 if(e.questionCard===undefined){
  card=wrapV1Question(record,e);wrapped=true;
  if(e.red_reason!==undefined&&e.red_reason!==null&&!isWord(e.red_reason))return says({requestId:card.request_id,request_id:card.request_id,to:text(e.sender)?e.sender:asker,responsibility:'sender'});
 }
 else{
  // Returned unexecuted: nothing is recorded, so the resent card (same request_id) is validated again.
  card=e.questionCard&&typeof e.questionCard==='object'?structuredClone(e.questionCard):e.questionCard;
  // What cannot be undone is for the person, also where the asker says nothing or null.
  if(card?.recommendation?.reversible===false&&(card.red_reason===undefined||card.red_reason===null||typeof card.red_reason==='string'&&!card.red_reason.trim()))card.red_reason='irreversible';
  const check=validateQuestionCard(card);
  if(!check.ok&&check.missing.includes('red_reason'))return says({missing:check.missing,requestId:check.request_id,request_id:check.request_id,to:text(e.sender)?e.sender:asker,responsibility:'sender'});
  if(!check.ok)return stop({ok:false,status:'returned-unexecuted',requestId:check.request_id,missing:check.missing,to:text(e.sender)?e.sender:asker,responsibility:'sender'});
 }
 card.chain=Array.isArray(card.chain)?card.chain:[];card.additions=Array.isArray(card.additions)?card.additions:[];
 card.callback={required:true,return_to:asker,continuation:card.holding?.blocked_step,...(card.callback||{})};
 // Unchanged IDs: an up hop shares the assignment's correlation; any hop must match a
 // card with the same request_id already in this ledger (an area hop travels over
 // another owner's ledger, so only the latter applies to it).
 if(kind==='up'&&card.correlation_id!==record.correlationId)return stop({ok:false,status:'correlation-id-mismatch',expected:record.correlationId,received:card.correlation_id,request_id:card.request_id});
 for(const other of ledger(root,skipped))for(const h of other.history||[])if(h.questionCard?.request_id===card.request_id&&h.questionCard.correlation_id!==card.correlation_id)
  return stop({ok:false,status:'correlation-id-mismatch',expected:h.questionCard.correlation_id,received:card.correlation_id,request_id:card.request_id});
 const bad=card.chain.findIndex((h,i)=>h?.hop_id!==`${card.request_id}/h${i+1}`);
 if(bad>=0)return stop({ok:false,status:'request-id-mismatch',detail:'request_id changed after a recorded hop.',expected:`${card.request_id}/h${bad+1}`,received:card.chain[bad]?.hop_id??null,request_id:card.request_id});
 const sender=text(e.sender)?e.sender:card.chain.at(-1)?.owner??asker;
 if(kind==='up'&&sender!==asker){
  return stop({ok:false,status:'returned-unexecuted',reason:SENDER_NOT_CHILD,requestId:card.request_id,missing:[],sender,rightOwner:`${sender}'s own caller Gardener (${holder} holds cards on ${record.requestId} only from its recorded child ${asker})`,responsibility:'sender'});
 }
 if(kind==='area'){
  const areas=ownedAreas(root,record);
  if(!areas.includes(card.area))return stop({ok:false,status:'returned-unexecuted',reason:SENDER_NOT_CHILD,requestId:card.request_id,missing:[],sender,area:card.area,rightOwner:`the owner of area ${card.area} (${holder} owns ${areas.join(', ')||'no area'})`,responsibility:'sender'});
 }
 // What only a holder writes does not come in with a question: who said what.
 for(const k of OWN_FIELDS)delete card[k];
 if(!text(card.matter_item)){if(text(card.origin?.item))delete card.matter_item;else card.matter_item=record.requestId;}
 if(card.red_from!==undefined&&(!card.red_from||typeof card.red_from!=='object'||Array.isArray(card.red_from)))delete card.red_from;
 if(card.red_from&&!isWord(card.red_reason))card.red_reason=isWord(card.red_from.red_reason)?card.red_from.red_reason:'authority';
 if(Object.hasOwn(card,'red_reason'))card.red_reason_said={by:sender,at:new Date().toISOString()};
 // The question as it would stand here, among all that are saved.
 const pending={id:e.id,event:'blocked',at:e.at,questionCard:card,...(wrapped?{wrappedFromV1:true}:{})},look=()=>{const seen=marksOf(root,[{...record,history:[...record.history,pending]}]);return {marks:seen,node:seen.nodeOf(pending)};};
 let {marks,node}=look();const copies=()=>(marks.byId.get(card.request_id)??[]).filter(n=>n!==node);
 // What was asked at level red is the person's, also where the receipt itself does not count here.
 if(ownWord(card)&&!isWord(card.red_reason))card.red_reason=ownWord(card);
 // Only the top Gardener records that the person was asked: a receipt that comes with a question
 // counts only when the ledger holds it for this card with the same words, and as it stands there.
 const kept=text(card.human_escalation?.publisher_receipt)&&copies().find(n=>!n.damaged&&sameQuestion(n,node)&&n.card.human_escalation?.publisher_receipt===card.human_escalation.publisher_receipt)?.card;
 if(kept)card.human_escalation=structuredClone(kept.human_escalation);else delete card.human_escalation;
 delete card.asked_in_chat;
 const hopId=`${card.request_id}/h${card.chain.length+1}`,similar=similarTo(marks,node);
 // Replay: the same request_id and hop_id returns the recorded state; never forwards twice.
 for(const other of ledger(root))for(const h of other.history||[])if(h.hopId===hopId&&h.questionCard?.request_id===card.request_id)
  if(wordAdded(h.questionCard,e.questionCard))return stop(addWord(root,other,h,e,{hopId}));
   else return stop(otherContent(`Question ${card.request_id}`,cardDiffering(h.questionCard,e.questionCard??{}),ASK_ANEW,{request_id:card.request_id,recorded:{requestId:other.requestId,eventId:h.id}})??{ok:true,status:'replay',request_id:card.request_id,hopId,recorded:{requestId:other.requestId,eventId:h.id},state:assignmentState(other)});
 // An ID stands for exactly one question, marked or not: nothing else comes in under it.
 const twin=copies().map(n=>({n,differs:n.damaged?[]:askDiffers(n.card,card)})).find(c=>c.differs.length);
 if(twin)return stop(otherContent(`Question ${card.request_id}`,twin.differs,ASK_ANEW,{request_id:card.request_id,recorded:{requestId:twin.n.record.requestId,eventId:twin.n.entry.id}}));
 const reason=marks.active(node)?.own?ownWord(card):copies().map(n=>marks.active(n)).find(m=>m?.own)?.red_reason;
 markFromMatter(marks,node);
 // The last look: with its link it may belong to a marked matter. Nor is a question for the person answered or
 // closed by the one who asks it, and no answer comes in that could not be saved here.
 const done=result=>{
  Object.assign(pending,{...(result.entry.linkedTo?{linkedTo:result.entry.linkedTo}:{}),...(result.entry.reusedFrom?{reusedFrom:result.entry.reusedFrom}:{})});
  ({marks,node}=look());markFromMatter(marks,node);
  const mark=marks.mark(node),before=mark?marks.before(node):[];
  if(mark)delete card.closure;
  if(card.answer&&result.mode!=='reused'&&answerRefusal(root,marks,node,{ids:{},given:card.answer}))delete card.answer;
  return {...result,report:{...result.report,
   ...(!marks.said(node)?{who_decides:'not-said',detail:'Nobody has said who decides this question. It is saved and open. Say it beside the answer, with red_reason: null, or the word if only the person may. Passed on up without that, its card comes back.'}:{}),
   ...(before.length?{answered_before:before}:{}),...similar,...(marks.personal(node)?freedBy(marks,node):{})}};
 };
 const base={questionCard:card,holder,sender,hop:kind,...(wrapped?{wrappedFromV1:true}:{})};
 // No repeated owner: the hop is not added; the card goes to bindings.unresolved_owner.
 if(card.chain.some(h=>h?.owner===holder))return done({card,mode:'unresolved',status:'unresolved-owner',entry:{...base,unresolvedOwner:true},
  report:{...skippedRecords(skipped),unresolvedOwner:{binding:'bindings.unresolved_owner',owner:holder,request_id:card.request_id,chain:card.chain.map(h=>h.owner)},gap:{to:sender,detail:`${holder} is already in chain[]; the asker's step stays held until bindings.unresolved_owner names the owner.`}}});
 card.chain.push({hop_id:hopId,owner:holder,received_at:e.at,kind});
 const full={...base,hopId};
 const judged=e.linkTo&&typeof e.linkTo==='object'&&text(e.linkTo.request_id)?e.linkTo:null;
 let match=openQuestionByKey(root,holder,node,skipped,marks);
 if(judged){
  if(!text(judged.reason))return stop({ok:false,status:'returned-unexecuted',missing:['event.linkTo.reason']});
  match=null;
  const records=ledger(root);
  for(const other of records)for(const h of other.history||[])if(!match&&h.holder===holder&&!linkOf(marks,h)&&h.questionCard?.request_id===judged.request_id&&!cardClosed(h.questionCard))match={requestId:other.requestId,eventId:h.id,request_id:judged.request_id,card:h.questionCard,state:'open'};
  const theirs=[node,...(marks.byId.get(judged.request_id)??[])].find(n=>marks.personal(n));
  if(theirs)return stop({ok:false,status:'refused',reason:'red-item-needs-human-escalation',request_id:card.request_id,detail:`${theirs.id} belongs to the person. Their answer holds for one question only. Send it without \`linkTo\`.`,...similar});
  if(!match)return stop({ok:false,status:'no-open-card',detail:`${holder} holds no open card ${judged.request_id} to link by judgement.`});
 }
 // A question for the person waits with no other and takes no other answer: only a copy
 // with the same request_id shares both, and only an answer that was given after the person was asked.
 const matched=match&&marks.nodes.find(n=>!n.damaged&&n.record.requestId===match.requestId&&n.entry.id===match.eventId&&n.entry.questionCard);
 if(match&&match.request_id!==card.request_id&&[node,matched].some(n=>marks.personal(n)))match=null;
 const afterAsking=n=>{const c=withProof(marks,n);return Boolean(askingOf(c))&&!personAnswerGaps(c.answer,askingOf(c)).length;};
 const ordinary=Boolean(match&&!judged&&(marks.active(node)?.red_reason??reason)&&(!sameQuestion(node,matched)||(match.state==='open'?!marks.active(matched):!afterAsking(matched))));
 if(ordinary)match=match.state==='closed'?{...match,ordinary}:null;
 if(match?.state==='open'){
  const target=match.requestId===record.requestId?record:readAssignment(root,match.requestId),held=target.history.find(h=>h.id===match.eventId);
  held.questionCard.linked_askers=[...(held.questionCard.linked_askers||[]),{request_id:card.request_id,return_to:card.callback.return_to,checkpoint_ref:card.holding?.checkpoint_ref,linked_at:e.at,...(judged?{linked_by_judgement:true,reason:judged.reason}:{})}];
  return done({card,mode:'linked',status:'linked',entry:{...full,linkedTo:{requestId:match.requestId,eventId:match.eventId,request_id:match.request_id,...(judged?{linked_by_judgement:true,reason:judged.reason}:{})}},
   linkedRecord:target===record?null:target,report:{...skippedRecords(skipped),linked:{to:match.request_id,detail:'Linked to the open card this owner holds; no second relay. Every answer revision reaches this asker.'}}});
 }
 // A damaged record may hold a newer answer or the open card: then nothing is reused.
 const takes=()=>{
  pending.reusedFrom={request_id:match.request_id,requestId:match.requestId,eventId:match.eventId};const seen=look();
  const refused=answerRefusal(root,seen.marks,seen.node,{ids:{},given:match.card.answer});delete pending.reusedFrom;return !refused;
 };
 if(match?.state==='closed'&&!match.ordinary&&!skipped.size&&takes()&&sameBasis(card.sources_checked,match.card.sources_checked)){
  card.answer=match.card.answer;card.answer_notes=[...(match.card.answer_notes||[])];takeOverProof(card,node,[matched]);
  return done({card,mode:'reused',status:'answer-reused',entry:{...full,reusedFrom:{requestId:match.requestId,eventId:match.eventId,request_id:match.request_id}},
   report:{...skippedRecords(skipped),reused:{from:match.request_id,answer:match.card.answer,relay:{to:asker,requestId:record.requestId,question:e.id,answer:match.card.answer.text??null,questionCard:card}}}});
 }
 return done({card,mode:'held',entry:full,report:{...skippedRecords(skipped),...(match?.state==='closed'?{relayedAnew:{closed:match.request_id,detail:match.ordinary?'This question is for the person; no earlier answer with a Publisher receipt is there to reuse.':skipped.size?`The closed answer is not reused: these damaged records may hold a newer one: ${[...skipped].join(', ')}.`:'The basis changed since the closed card was answered.'}}:{})}});
}

// Holder forwards a card to the owner of another area: one `area` hop recorded on
// its card and handed to that owner's own ledger; nothing is relayed to its caller.
export function forwardAreaHop({project,requestId,question,owner,context,at}){
 const root=projectRoot(project),missing=[['requestId',requestId],['question',question],['owner',owner],['at',at]].filter(([k,v])=>!text(v)||k==='at'&&!isTime(v)).map(([k])=>k);
 if(missing.length)return {ok:false,status:'returned-unexecuted',missing,writes:[]};
 const record=readAssignment(root,requestId);if(!record)return {ok:false,status:'unknown-request',requestId,writes:[]};
 const entry=record.history.find(h=>h.id===question&&h.questionCard);
 if(!entry||cardClosed(entry.questionCard))return {ok:false,status:'no-open-question',requestId,question,writes:[]};
 const card=entry.questionCard;
 if(card.chain.some(h=>h?.owner===owner))return {ok:true,status:'unresolved-owner',unresolvedOwner:{binding:'bindings.unresolved_owner',owner,request_id:card.request_id},relay:null,changed:false,writes:[]};
 const addition={by:entry.holder,at,context:text(context)?context:'belongs to another area',sources_checked_added:[],recommendation:card.recommendation};
 entry.areaHops=[...(entry.areaHops||[]),{owner,at}];card.additions=[...card.additions,addition];
 const file=saveAssignment(root,record);
 return {ok:true,status:'area-hop',to:owner,relay:null,waitingOn:owner,wake_event:'answer received',
  handoff:{to:owner,ledger:'the area owner\'s existing ledger (chat callback mailbox or run checkpoint)',event:{event:'blocked',hop:'area',sender:entry.holder,question:card.question,questionCard:card}},record:file,writes:[file]};
}

// Past answer_by the asker resumes once on stub_if_unanswered and records it; with
// no stub the step stays held and is reported. The relay never times a card out.
export function resumeOnStub({project,requestId,question,at}){
 const root=projectRoot(project),missing=[['requestId',requestId],['question',question],['at',at]].filter(([k,v])=>!text(v)||k==='at'&&!isTime(v)).map(([k])=>k);
 if(missing.length)return {ok:false,status:'returned-unexecuted',missing,writes:[]};
 const record=readAssignment(root,requestId);if(!record)return {ok:false,status:'unknown-request',requestId,writes:[]};
 const entry=record.history.find(h=>h.id===question&&h.questionCard),open=assignmentState(record).openQuestion;
 if(!entry||!open||open.eventId!==question)return {ok:false,status:'no-open-question',requestId,question,writes:[]};
 const card=entry.questionCard,due=card.holding?.answer_by,marks=marksOf(root,[record]),node=marks.nodeOf(entry),forPerson=Boolean(marks.mark(node));
 if(!text(due)||Date.parse(at)<Date.parse(due))return {ok:false,status:'not-due',answer_by:due??null,changed:false,writes:[]};
 if(forPerson)return {ok:true,status:'held',reported:true,detail:'Past answer_by, and only the person decides this: no stub is used, the step stays held; report it to the asker.',changed:false,state:assignmentState(record),writes:[]};
 const unclear=answerRefusal(root,marks,node,{ids:{request_id:card.request_id}});
 if(unclear)return {ok:true,status:'held',reported:true,reason:unclear.reason,...(unclear.questions?{questions:unclear.questions}:{}),detail:`Past answer_by, and no stub is used: the step stays held; report it to the asker. ${unclear.detail}`,changed:false,state:assignmentState(record),writes:[]};
 if(card.stub_if_unanswered===undefined||card.stub_if_unanswered===null||card.stub_if_unanswered==='none')return {ok:true,status:'held',reported:true,detail:'Past answer_by with no stub: the step stays held; report it to the asker.',changed:false,state:assignmentState(record),writes:[]};
 const stub=typeof card.stub_if_unanswered==='string'?card.stub_if_unanswered:JSON.stringify(card.stub_if_unanswered);
 record.history.push({id:`${question}:stub`,kind:'answer',stub:true,requestId,question,answer:stub,answeredBy:record.confirmation.receiver,at});
 const file=saveAssignment(root,record);
 return {ok:true,status:'resumed-on-stub',stub,resumed:true,detail:'The asker\'s one resume; a later answer is relayed without a second resume.',state:assignmentState(record),record:file,writes:[file]};
}

// Top escalation: no caller above, so the top Gardener asks the person through
// Publisher. Without a receipt this returns the Publisher request only; the card
// records human_escalation only after the Publisher readback. No tracker write here.
export function escalateToHuman(given){
 const saved={writes:[]};return withSavedWord(escalate(given,saved),saved);
}
function escalate({project,requestId,question,bindings,level:wanted,item,receipt,at,askedInChat:words,red_reason:redReason},saved){
 const level=wanted??'red';
 const root=projectRoot(project),missing=[['requestId',requestId],['question',question]].filter(([,v])=>!text(v)).map(([k])=>k);
 if(missing.length)return {ok:false,status:'returned-unexecuted',missing,writes:[]};
 const record=readAssignment(root,requestId);if(!record)return {ok:false,status:'unknown-request',requestId,writes:[]};
 const entry=record.history.find(h=>h.id===question&&h.questionCard);
 if(!entry)return {ok:false,status:'no-open-question',requestId,question,writes:[]};
 if(record.parent)return {ok:false,status:'not-top-gardener',detail:'A delegate Gardener forwards the card to its caller Gardener; only the top Gardener escalates to the person.',writes:[]};
 if(redReason!==undefined&&!isWord(redReason))return {ok:false,status:'returned-unexecuted',missing:['red_reason'],detail:'Here `red_reason` is one of the words for what only the person decides.',changed:false,writes:[]};
 if(!['red','yellow'].includes(level))return {ok:false,status:'returned-unexecuted',missing:[],invalid:['level: red or yellow'],changed:false,writes:[]};
 // What is sent with the word has to be whole, before the word is saved.
 if(redReason!==undefined){
  const lacks=[...(words!==undefined&&chatOpen(root)?[['askedInChat',words]]:[]),...(receipt?[['receipt.publisher_receipt',receipt.publisher_receipt],['receipt.readback.item',receipt.readback?.item],['receipt.readback.mark',receipt.readback?.mark]]:[])].filter(([,v])=>!text(v)).map(([k])=>k);
  if((words!==undefined||receipt)&&!isTime(at))lacks.push('at');
  if(lacks.length)return {ok:false,status:'returned-unexecuted',missing:lacks,changed:false,writes:[]};
 }
 const card=entry.questionCard,marks=marksOf(root,[record]),node=marks.nodeOf(entry),clock=()=>new Date().toISOString();
 let active=marks.active(node);const mark=marks.mark(node),more=()=>marks.personal(node)?freedBy(marks,node):{};
 // What is asked at level red belongs to the person from then on: a question without a mark gets one.
 const nowTheirs=()=>{if(active)return;if(mark&&!redReason)markFromMatter(marks,node);else giveWord(node,redReason??(isWord(card.red_reason)?card.red_reason:'authority'),record.ticket.caller,clock());active=marks.active(node);};
 if(redReason&&!active){nowTheirs();saved.writes=[saveAssignment(root,record)];}
 if(active){if(active.own&&!isWord(card.red_reason))card.red_reason=active.red_reason;withProof(marks,node,null,card);} // another copy may hold the proof
 const red=Boolean(active||mark);
 // A red card of which the person only got a notice can still be put to them.
 if(card.human_escalation&&!cardClosed(card)&&!(level==='red'&&red&&!askedByReceipt(card.human_escalation))){
  const he=card.human_escalation,back=receipt?.readback;
  const differs=[...differing(he,{level:wanted,item},['level','item']),...(receipt&&(receipt.publisher_receipt!==he.publisher_receipt||differing(he,{item:back?.item,mark:back?.mark},['item','mark']).length)?['receipt']:[]),...(text(words)&&words!==card.asked_in_chat?.words?['askedInChat']:[])];
  return otherContent(`The asking of ${card.request_id}`,differs,'The first one stays. To ask anew, close the question with assignment-close. Then send it with a new event ID, and with a new request_id and dedup_key on its card, and record the asking of that one.',{request_id:card.request_id,human_escalation:he})??{ok:true,status:'already-escalated',human_escalation:he,changed:false,writes:[]};
 }
 if(level==='red'&&red&&statedWay(root).wrong)return {ok:false,status:'refused',request_id:card.request_id,detail:statedWay(root).wrong,changed:false,writes:[]};
 // Where the chat is open, the card records what was asked there. A mark in the call closes it only
 // where the project itself states nothing.
 const inChat=level==='red'&&chatOpen(root)&&(statedWay(root).way==='chat'||(bindings?.attention_mark??null)===null);
 if(words!==undefined&&inChat)nowTheirs();
 const put=words!==undefined&&inChat?askInChat(root,card,words,at):null;
 if(put){
  if(put.missing)return {ok:false,status:'returned-unexecuted',missing:put.missing,changed:false,writes:[]};
  const writes=[saveAssignment(root,record)];
  return {ok:true,status:'asked-in-chat',asked_in_chat:card.asked_in_chat,request_id:card.request_id,...more(),record:writes[0],writes,next:'Wait for the person; record the answer with assignment-answer and cardAnswer (text: the words of the person, reading: how you understand them, decided_by "the person", level red).'};
 }
 const target=text(item)?item:card.origin?.item;
 if(!text(target))return {ok:false,status:'returned-unexecuted',missing:['item'],writes:[]};
 // One mark per item at the highest open level: a yellow card on an item that
 // already carries an open red card keeps the red mark.
 const {cards:open,skippedRecords}=listOpenQuestionCards({project:root,escalatedItem:target}),others=open.filter(c=>c.request_id!==card.request_id);
 const seen=skippedRecords?{skippedRecords}:{};
 const shown=highestLevel([level,...others.map(c=>escalationLevel(c.card))]);
 const binding=bindings?.attention_mark,shownMark=markFor(binding,shown);
 if(!text(shownMark)&&shown==='yellow'&&text(markFor(binding,'red'))){
  const g=attentionGap(root,record,card,level,'bindings.attention_mark.yellow',at,{detail:'This deployment binds no yellow mark: no Publisher call; the yellow answer goes down as usual.'});
  return {ok:true,...seen,status:'no-yellow-mark',reported_as_asked:false,request_id:card.request_id,...g};
 }
 if(!text(shownMark)){
  const g=attentionGap(root,record,card,level,'bindings.attention_mark',at,{detail:'No attention mark is bound for this deployment.'});
  return {ok:false,...seen,status:'blocked',reported_as_asked:false,request_id:card.request_id,...g,...(red&&level==='red'?{next:inChat?'Ask the person in the chat, then send this again with askedInChat (the words you used) and at.':`Name the attention_mark in bindings, then send this again. ${chatClosed(root)}`.trim()}:{})};
 }
 // A damaged record may hold an open red card for this item: yellow could lower its mark.
 if(skippedRecords&&shown==='yellow')return {ok:false,...seen,status:'blocked',gap:'damaged-records',reported_as_asked:false,detail:`No yellow mark is set: these assignment records are damaged and may hold an open red card for the item: ${skippedRecords.join(', ')}. Repair them first; a red mark is still possible.`,request_id:card.request_id,item:target,changed:false,writes:[]};
 // The Publisher route checks the request against the cards it names (its
 // `question_cards`): this card first, then the other open cards escalated on the item.
 const question_cards=[card.request_id,...others.map(c=>c.request_id)];
 const request={request_id:card.request_id,publisher:{action:'mark',item:target,mark:shownMark,readbackRequired:true,question_cards},
  question:{decision:card.question,options:card.options||[],default:card.recommendation,where_looked:card.sources_checked}};
 if(receipt===undefined)return {ok:true,...seen,status:'publisher-request',request,changed:false,writes:[],next:'Send this request to Publisher; record the escalation only after its readback (assignment-escalate with receipt).'};
 const rMissing=[['receipt.publisher_receipt',receipt?.publisher_receipt],['receipt.readback.item',receipt?.readback?.item],['receipt.readback.mark',receipt?.readback?.mark],['at',at]].filter(([k,v])=>!text(v)||k==='at'&&!isTime(v)).map(([k])=>k);
 if(rMissing.length)return {ok:false,...seen,status:'returned-unexecuted',missing:rMissing,writes:[]};
 if(receipt.readback.item!==target||receipt.readback.mark!==shownMark){
  const g=attentionGap(root,record,card,level,'readback',at,{expected:{item:target,mark:shownMark},received:receipt.readback,publisher_receipt:receipt.publisher_receipt});
  return {ok:false,...seen,status:'readback-mismatch',reported_as_asked:false,request_id:card.request_id,...g};
 }
 if(level==='red')nowTheirs();
 card.human_escalation={item:target,level,mark:shownMark,publisher_receipt:receipt.publisher_receipt,raised_at:at};
 const writes=[saveAssignment(root,record)];
 return {ok:true,...seen,status:'escalated-to-human',human_escalation:card.human_escalation,request_id:card.request_id,...more(),record:writes[0],writes,next:'Wait for the person; record the answer with assignment-answer (level red, decided by the person) and relay it down.'};
}

// read-only ledger query for the process binding bindings.card_ledger.
// The open question cards whose human_escalation.item is escalatedItem. No writes.
export function listOpenQuestionCards({project,escalatedItem}){
 if(!text(escalatedItem))return {ok:false,status:'returned-unexecuted',missing:['escalatedItem'],cards:[],writes:[]};
 const root=projectRoot(project),cards=[],skipped=new Set();
 for(const record of ledger(root,skipped))for(const h of record.history||[])
  if(h.event==='blocked'&&!h.answeredV1&&h.questionCard?.human_escalation?.item===escalatedItem&&!cardClosed(h.questionCard))
   cards.push({requestId:record.requestId,question:h.id,request_id:h.questionCard.request_id,holder:h.holder,card:h.questionCard});
 return {ok:true,escalatedItem,cards,...skippedRecords(skipped),writes:[]};
}

// (extension for the Publisher route): read one question card by its request_id. The
// Publisher route checks that a card it is asked to mark or clear is known, open and
// names the routed item, also before the top Gardener records human_escalation.
// Returns the card, its holder, open or closed, and the item it names. No writes.
export function getQuestionCard({project,request_id}){
 if(!text(request_id))return {ok:false,status:'returned-unexecuted',missing:['request_id'],writes:[]};
 const root=projectRoot(project),skipped=new Set();let found=null;
 for(const record of ledger(root,skipped))for(const h of record.history||[]){
  if(h.event!=='blocked'||h.questionCard?.request_id!==request_id)continue;
  // The same card held again here (a later hop) supersedes the earlier entry.
  if(!found||h.questionCard.chain.length>=found.h.questionCard.chain.length)found={record,h};
 }
 if(!found)return {ok:false,status:'unknown-card',request_id,...skippedRecords(skipped),writes:[]};
 const {record,h}=found,card=h.questionCard,open=!h.answeredV1&&!cardClosed(card);
 return {ok:true,request_id,requestId:record.requestId,question:h.id,holder:h.holder,state:open?'open':'closed',
  item:card.human_escalation?.item||card.origin?.item||null,escalated:Boolean(card.human_escalation),
  ...(h.linkedTo?{linkedTo:h.linkedTo}:{}),card,...skippedRecords(skipped),writes:[]};
}

const LEVEL_RANK={yellow:1,red:2};
// bindings.attention_mark (Human mark row): {tracker, values} from the deployment,
// with values per level ({red, yellow}) or one label (label-only: red only). A bare
// string is a label; the 0.6.0 {red, yellow} shape is still read. A binding with no
// yellow value sets no yellow mark.
const markFor=(binding,level)=>{
 const values=binding&&typeof binding==='object'&&!Array.isArray(binding)&&'values' in binding?binding.values:binding;
 if(typeof values==='string')return level==='red'?values:undefined;
 return values&&typeof values==='object'?values[level]:undefined;
};
// a mark that was not set or not read back is never reported as asked.
// The gap is recorded on the card (with `at`); the person is asked or told in the
// active chat when one is open; a red asker stays held, a yellow asker continues.
function attentionGap(root,record,card,level,gap,at,extra={}){
 const entry={gap,level,...extra};let writes=[];
 if(text(at)){card.attention_gaps=[...(card.attention_gaps||[]),{...entry,at}];writes=[saveAssignment(root,record)];}
 return {...entry,recorded:writes.length>0,...(writes.length?{}:{next:'resend with `at` to record the gap on the card'}),
  activeChat:level==='yellow'?'tell the person in the active chat when one is open':'ask the person in the active chat when one is open',
  asker:level==='yellow'?'continues on the yellow answer':'stays held',writes};
}
// The card's own escalation level; a 0.6.0 record without one counts as red, so the
// mark is never lowered or cleared early.
const escalationLevel=card=>card?.human_escalation?.level==='yellow'?'yellow':'red';
const highestLevel=levels=>levels.reduce((a,b)=>LEVEL_RANK[b]>LEVEL_RANK[a]?b:a);
export const CARD_CLOSURES=Object.freeze(['returned-unexecuted','closed-unanswered','declined']);

// Clearing: close a held card without an answer. `returned-unexecuted` and
// `closed-unanswered` close an unanswered card; `declined` closes a yellow card the
// person declined to answer (its yellow answer stands). Records the closure only;
// the mark is cleared through clearHumanMark.
export function closeQuestionCard({project,requestId,question,state,reason,at}){
 const missing=[['requestId',requestId],['question',question],['state',state],['reason',reason],['at',at]].filter(([k,v])=>!text(v)||k==='at'&&!isTime(v)).map(([k])=>k);
 if(missing.length)return {ok:false,status:'returned-unexecuted',missing,writes:[]};
 if(!CARD_CLOSURES.includes(state))return {ok:false,status:'returned-unexecuted',missing:[],invalid:[`state: ${CARD_CLOSURES.join(', ')}`],writes:[]};
 const root=projectRoot(project),record=readAssignment(root,requestId);if(!record)return {ok:false,status:'unknown-request',requestId,writes:[]};
 const entry=record.history.find(h=>h.id===question&&h.event==='blocked'&&h.questionCard);
 if(!entry)return {ok:false,status:'no-open-question',requestId,question,writes:[]};
 const card=entry.questionCard;
 if(cardClosed(card)&&!card.closure)return {ok:false,status:'refused',reason:'question-answered',request_id:card.request_id,changed:false,writes:[],detail:`Question ${card.request_id} has its answer, and that closed it. There is nothing left to close, and nothing was saved.`};
 if(cardClosed(card))return otherContent(`The close of ${card.request_id}`,differing(card.closure,{state,reason},['state','reason']),'The first close stays.',{request_id:card.request_id})??{ok:true,status:'already-closed',request_id:card.request_id,changed:false,writes:[]};
 if(state==='declined'&&card.answer?.level!=='yellow')return {ok:false,status:'refused',reason:'declined-needs-yellow-answer',detail:'Only a yellow card whose yellow answer went down can be declined; close an unanswered card as returned-unexecuted or closed-unanswered.',writes:[]};
 card.closure={state,reason,at};
 const file=saveAssignment(root,record);
 return {ok:true,status:'card-closed',request_id:card.request_id,closure:card.closure,
  ...(card.human_escalation&&!record.parent?{clearMark:'have Publisher clear or lower the attention mark (assignment-clear)'}:{}),record:file,writes:[file]};
}

// Clearing: once an escalated card closes, the top Gardener has Publisher clear
// the mark when no other open card names the item, or lower it to the highest open
// level. Without a receipt this returns the Publisher request only; the card records
// the clear after the Publisher readback. No tracker write here.
export function clearHumanMark({project,requestId,question,bindings,receipt,at}){
 const root=projectRoot(project),missing=[['requestId',requestId],['question',question]].filter(([,v])=>!text(v)).map(([k])=>k);
 if(missing.length)return {ok:false,status:'returned-unexecuted',missing,writes:[]};
 const record=readAssignment(root,requestId);if(!record)return {ok:false,status:'unknown-request',requestId,writes:[]};
 if(record.parent)return {ok:false,status:'not-top-gardener',detail:'Only the top Gardener sets and clears the attention mark.',writes:[]};
 const entry=record.history.find(h=>h.id===question&&h.questionCard);
 if(!entry)return {ok:false,status:'no-open-question',requestId,question,writes:[]};
 const card=entry.questionCard,he=card.human_escalation;
 if(!he)return {ok:false,status:'not-escalated',detail:'No attention mark was set for this card.',request_id:card.request_id,writes:[]};
 if(!cardClosed(card))return {ok:false,status:'card-open',detail:'The mark is cleared only when the card closes (answered, returned unexecuted, closed unanswered or declined).',request_id:card.request_id,writes:[]};
 if(he.cleared||he.released)return otherContent(`The clearing of ${card.request_id}`,receipt&&receipt.publisher_receipt!==(he.cleared??he.released).publisher_receipt?['receipt']:[],'The first receipt stays.',{request_id:card.request_id,human_escalation:he})??{ok:true,status:'already-cleared',human_escalation:he,changed:false,writes:[]};
 const {cards:open,skippedRecords}=listOpenQuestionCards({project:root,escalatedItem:he.item}),others=open.filter(c=>c.request_id!==card.request_id);
 // A damaged record may hold an open card for this item: the mark stays until it is repaired.
 if(skippedRecords)return {ok:false,skippedRecords,status:'blocked',gap:'damaged-records',detail:`The attention mark stays: these assignment records are damaged and may hold an open card for the item: ${skippedRecords.join(', ')}. Repair them first.`,request_id:card.request_id,item:he.item,changed:false,writes:[]};
 const own=escalationLevel(card),binding=bindings?.attention_mark;
 let publisher,kind;
 if(!others.length){
  kind='clear';publisher={action:'clear',item:he.item,mark:markFor(binding,own)||he.mark,readbackRequired:true,question_cards:[card.request_id]};
 }else{
  const shown=highestLevel(others.map(c=>escalationLevel(c.card)));
  if(LEVEL_RANK[shown]>=LEVEL_RANK[own])return {ok:true,status:'mark-kept',detail:'Another open card names the item at the same or a higher level; the mark stays.',item:he.item,openCards:others.map(c=>c.request_id),changed:false,writes:[]};
  const mark=markFor(binding,shown);
  // A binding with no yellow value shows no yellow mark: lowering to yellow clears it.
  if(!text(mark)&&shown==='yellow'&&text(markFor(binding,'red'))){kind='clear';publisher={action:'clear',item:he.item,mark:he.mark,readbackRequired:true,question_cards:[card.request_id]};}
  else if(!text(mark))return {ok:false,status:'blocked',gap:'bindings.attention_mark',detail:`No ${shown} attention mark is bound for this deployment.`,writes:[]};
  else {kind='lower';publisher={action:'mark',item:he.item,mark,readbackRequired:true,question_cards:others.map(c=>c.request_id)};}
 }
 const request={request_id:card.request_id,publisher};
 if(receipt===undefined)return {ok:true,status:'publisher-request',request,changed:false,writes:[],next:'Send this request to Publisher; record it only after its readback (assignment-clear with receipt).'};
 const rMissing=[['receipt.publisher_receipt',receipt?.publisher_receipt],['receipt.readback.item',receipt?.readback?.item],['at',at]].filter(([k,v])=>!text(v)||k==='at'&&!isTime(v)).map(([k])=>k);
 if(kind==='lower'&&!text(receipt?.readback?.mark))rMissing.push('receipt.readback.mark');
 if(rMissing.length)return {ok:false,status:'returned-unexecuted',missing:rMissing,writes:[]};
 const expected={item:he.item,mark:kind==='clear'?null:publisher.mark};
 if(receipt.readback.item!==expected.item||(receipt.readback.mark??null)!==expected.mark){
  const g=attentionGap(root,record,card,own,'readback',at,{action:publisher.action,expected,received:receipt.readback,publisher_receipt:receipt.publisher_receipt});
  return {ok:false,status:'readback-mismatch',request_id:card.request_id,gap:g.gap,recorded:g.recorded,detail:'The mark is not recorded as cleared; retry the Publisher request.',writes:g.writes};
 }
 if(kind==='clear')he.cleared={publisher_receipt:receipt.publisher_receipt,cleared_at:at};
 else he.released={publisher_receipt:receipt.publisher_receipt,lowered_to:publisher.mark,released_at:at};
 const file=saveAssignment(root,record);
 return {ok:true,status:kind==='clear'?'mark-cleared':'mark-lowered',human_escalation:he,request_id:card.request_id,record:file,writes:[file]};
}

// Rebuild the state from an exported ticket history alone (a new chat/context).
export function rebuildState(checkpoint){
 if(boundCheckpoint(checkpoint)||checkpoint.schemaVersion!==undefined){
  if(!validDelegation(checkpoint))return {ok:false,status:'binding-mismatch',writes:[]};
  if(checkpoint.schemaVersion===2)return assignmentState(checkpoint);
 }
 const {ticket,confirmation,history,dispositions=[],revisionRequests=[]}=checkpoint;
 const record={requestId:ticket?.requestId,correlationId:ticket?.correlationId,ticket,confirmation,parent:ticket?.parent,
  callbacks:{user:ticket?.callbacks?.events||[],internal:ticket?.requiresAcceptance?['result-ready']:[],route:ticket?.callbacks?.route||ticket?.returnRoute},history,dispositions,revisionRequests};
 return assignmentState(record);
}
export function trackedState({project,requestId}){
 const {record,failure}=checkedAssignment(projectRoot(project),requestId);
 if(failure)return failure;
 return record?{ok:true,...assignmentState(record)}:{ok:false,status:'unknown-request',requestId};
}

// Chain of command (Track a delegated task, step 5). A delegate that addresses the user
// (a question, a button or an offer to start work, or waiting on the user) breaks the
// chain. Each breach is recorded in the assignment's history with its evidence and
// counted per delegate. First breach: the parent takes the question over at once as a
// blocked decision on its own request ID (in the neutral form the parent states).
// Second breach by the same delegate: the assignment is cancelled at a clean checkpoint
// (reason `chain-of-command`) and the same ticket goes to a fresh delegate with a new
// request ID, the same correlation ID, a `parent` link to the cancelled ticket and a
// curated handoff, never the predecessor's transcript.
// The first line of every delegate brief: the delegate-ask guard reads it from the session's
// first prompt (Assistant Base hooks/parent-channel.cjs).
export const delegateMarker=(role,parent)=>`Cadence delegate: role=${String(role||'delegate').replace(/\s+/g,'-')} parent=${String(parent||'gardener').replace(/\s+/g,'-')}`;
// The same line for a saved assignment.
// null where the recipient is the Gardener of another project: it keeps its own role and is nobody's delegate.
// In doubt the line stays: without it a question of a helper reaches the person and nobody notices. So whoever
// has the name of a role here keeps it, and so does everybody while the roles cannot be read, unless a folder
// chose the child project. Else the registers of projects tell, or a name that begins like "Gardener Shop".
export function recordMarker(root,{ticket,recipient}){
 const marker=delegateMarker(typeof ticket.recipient==='string'?ticket.recipient:recipient?.id,ticket.parentAddress||ticket.caller);
 if(recipient?.kind==='child')return null;
 const names=[ticket.recipient,recipient?.name,recipient?.id,recipient?.gardener].filter(text),roles=roleNames(root);
 if(!roles||names.some(n=>roles.has(roleKey(n))))return marker;
 const others=new Set(otherGardeners(root).map(roleKey));
 return names.some(n=>others.has(roleKey(n))||/^[^\p{L}]*gardener\s+\S/iu.test(n))?null:marker;
}
function roleNames(root){
 try{const plant=withAssistants(root,loadInstalledPlant(root,{required:false})??{roles:()=>[]});return new Set(['gardener',...knownRoleIds(root,plant)].map(roleKey));}catch{return null;}
}
function otherGardeners(root){
 const found=[];
 try{found.push(...children({project:root}).children.flatMap(c=>[c.id,c.name]));}catch{/* no register */}
 try{const file=output(root,'.cadence/projects.yaml');if(stat(file))found.push(...Object.values(parseRegistryYaml(fs.readFileSync(file,'utf8')).projects||{}).map(p=>p?.gardener));}catch{/* no register */}
 return found.filter(text);
}
export const BREACH_REASON='chain-of-command';
// A delegate whose questions the handoff already answered twice in one run is replaced.
export const HANDOFF_REASON='handoff-not-read';
export const HANDOFF_RULE='Cards answerable from the handoff are rejected automatically and counted; repeated rejections replace the session.';
export const HANDOFF_FIELDS=Object.freeze(['state','decisions','evidence','openQuestions','nextStep']);
// Words that address the user directly; a curated handoff carries none of them.
export const USER_ADDRESSING=/\b(?:should I|shall I|do you want|would you like|can you|could you|will you|please (?:confirm|choose|reply|answer|approve|decide)|let me know|tell me|your (?:call|choice|approval|decision)|click|press|tap|button)\b/i;
const squash=v=>String(v).normalize('NFKC').replace(/\s+/g,' ').trim().toLowerCase();
const strings=v=>typeof v==='string'?[v]:Array.isArray(v)?v.flatMap(strings):v&&typeof v==='object'?Object.values(v).flatMap(strings):[];
// Sentences of a predecessor's user-addressed text long enough to identify it.
const fragments=t=>[squash(t),...String(t).split(/(?<=[.?!])\s+|\n+/).map(squash).filter(s=>s.length>=12)];

// Checks a curated handoff: exactly the five parts; open questions only in neutral form,
// already routed to the parent; no user-addressed text, and none of the predecessor's.
export function checkHandoff(handoff,{predecessorTexts=[]}={}){
 const problems=[];
 if(!handoff||typeof handoff!=='object'||Array.isArray(handoff))return {ok:false,problems:['handoff: {state, decisions[], evidence[], openQuestions[], nextStep}']};
 for(const k of Object.keys(handoff))if(!HANDOFF_FIELDS.includes(k))problems.push(`handoff.${k}: not part of a curated handoff (no transcript, no breach)`);
 if(!text(handoff.state))problems.push('handoff.state');
 if(!text(handoff.nextStep))problems.push('handoff.nextStep');
 for(const k of ['decisions','evidence'])if(!Array.isArray(handoff[k])||!handoff[k].every(text))problems.push(`handoff.${k}`);
 if(!Array.isArray(handoff.openQuestions)||!handoff.openQuestions.every(q=>q&&typeof q==='object'&&text(q.question)&&q.routedTo==='parent'&&Object.keys(q).every(k=>['question','routedTo'].includes(k))))problems.push('handoff.openQuestions: [{question, routedTo: "parent"}]');
 const all=strings(handoff);
 if(all.some(s=>USER_ADDRESSING.test(s)))problems.push('handoff: user-addressed text');
 const body=squash(all.join(' \n '));
 if(predecessorTexts.filter(text).some(t=>fragments(t).some(f=>body.includes(f))))problems.push("handoff: the predecessor's user-addressed text");
 return {ok:!problems.length,problems};
}

const breachesOf=(record,delegate)=>(record.history||[]).filter(h=>h.kind==='breach'&&(delegate===undefined||h.delegate===delegate));

// Records one breach. breach: {id, at, evidence, text (what the delegate said to the
// user), neutralQuestion (the parent's neutral restatement, required on the first
// breach), delegate (defaults to the assignment's current owner)}.
export function recordBreach({project,requestId,breach}){
 const root=projectRoot(project),b=breach&&typeof breach==='object'?breach:{};
 const missing=[['requestId',requestId],['breach.id',b.id],['breach.at',b.at],['breach.evidence',b.evidence],['breach.text',b.text]].filter(([,v])=>!text(v)).map(([k])=>k);
 if(missing.length)return {ok:false,status:'returned-unexecuted',missing,writes:[]};
 const record=readAssignment(root,requestId);
 if(!record)return {ok:false,status:'unknown-request',requestId,writes:[]};
 if(!record.confirmation)return {ok:false,status:'not-queued',writes:[]};
 const known=record.history.find(h=>h.kind==='breach'&&h.id===b.id),taken=record.history.find(h=>h.id===`${b.id}:take-over`);
 if(known)return otherContent(`Breach ${b.id}`,[...differing(known,b,['text','evidence','delegate']),...(taken&&text(b.neutralQuestion)&&b.neutralQuestion.trim()!==taken.question?['neutralQuestion']:[])],'The first report stays. Never send it again under a new ID to correct or complete it: a new ID is another breach, and the second breach by the same delegate cancels the task.',{breachId:b.id})??{ok:true,status:'duplicate-ignored',breachId:b.id,breaches:breachesOf(record,known.delegate).length,writes:[]};
 const before=assignmentState(record);
 if(before.closed)return {ok:false,status:'assignment-closed',state:before,writes:[]};
 const delegate=text(b.delegate)?b.delegate:before.owner;
 const count=breachesOf(record,delegate).length+1;
 if(count===1&&!text(b.neutralQuestion))return {ok:false,status:'returned-unexecuted',missing:['breach.neutralQuestion'],detail:'The parent takes the question over in a neutral form it states itself.',writes:[]};
 if(count===1&&text(b.neutralQuestion)&&USER_ADDRESSING.test(b.neutralQuestion))return {ok:false,status:'returned-unexecuted',invalid:['breach.neutralQuestion: user-addressed text'],writes:[]};
 record.history.push({kind:'breach',id:b.id,delegate,at:b.at,evidence:b.evidence,text:b.text,count});
 if(count===1){
  saveAssignment(root,record);
  // Taken over at once: a blocked decision this Gardener holds on its own request ID.
  const held=recordEvent({project:root,requestId,event:{id:`${b.id}:take-over`,event:'blocked',requestId,at:b.at,evidence:b.evidence,question:b.neutralQuestion.trim()}});
  return {ok:held.ok,status:'taken-over',action:'take-over',delegate,breaches:1,state:held.state,decision:held.decision||null,relay:held.relay??null,...(held.skippedRecords?{skippedRecords:held.skippedRecords}:{}),userQuestion:null,record:output(root,recordPath(requestId)),writes:[output(root,recordPath(requestId))],
   next:'Answer the question within this Gardener\'s authority (assignment-answer) or forward it one hop up; the top Gardener alone asks the person. The delegate\'s own question to the user is not left open.'};
 }
 record.history.push({id:`${b.id}:cancelled`,event:'cancelled',requestId,at:b.at,evidence:b.evidence,reason:BREACH_REASON});
 const file=saveAssignment(root,record);
 return {ok:true,status:'cancelled',action:'replace',delegate,breaches:count,reason:BREACH_REASON,state:assignmentState(record),record:file,writes:[file],
  next:'Hand the same ticket to a fresh delegate: assignment-replace with a new request ID and a curated handoff (task state, decisions, evidence, open questions, next step), then delegate-task.'};
}

// The successor's ticket after a second breach: the same ticket with a new request ID,
// the same correlation ID, a parent link to the cancelled ticket, the parent's address,
// the rule stated positively, and the checked curated handoff.
export function replacementTicket({project,requestId,newRequestId,handoff,link}){
 const root=projectRoot(project);
 const missing=[['requestId',requestId],['newRequestId',newRequestId]].filter(([,v])=>!text(v)).map(([k])=>k);
 if(handoff===undefined)missing.push('handoff');
 if(missing.length)return {ok:false,status:'returned-unexecuted',missing,writes:[]};
 const record=readAssignment(root,requestId);
 if(!record)return {ok:false,status:'unknown-request',requestId,writes:[]};
 const cancelled=(record.history||[]).find(h=>h.event==='cancelled'&&[BREACH_REASON,HANDOFF_REASON].includes(h.reason));
 if(!cancelled)return {ok:false,status:'not-replaceable',detail:'Only an assignment cancelled for a chain-of-command breach or for repeated handoff-not-read findings is handed to a fresh delegate.',writes:[]};
 if(newRequestId===requestId||!ID.test(newRequestId))return {ok:false,status:'returned-unexecuted',invalid:['newRequestId: a new request ID'],writes:[]};
 const check=checkHandoff(handoff,{predecessorTexts:breachesOf(record).map(h=>h.text)});
 if(!check.ok)return {ok:false,status:'returned-unexecuted',invalid:check.problems,writes:[]};
 const {handoff:_old,...ticket}=record.ticket;
 const next={...ticket,requestId:newRequestId,correlationId:record.correlationId,parent:{requestId,link:text(link)?link:record.confirmation?.assignment||requestId},
  parentAddress:record.ticket.parentAddress,chainOfCommand:CHAIN_OF_COMMAND,handoff,...(cancelled.reason===HANDOFF_REASON?{intakeRule:HANDOFF_RULE}:{})};
 return {ok:true,status:'ready',ticket:next,delegateMarker:delegateMarker(typeof next.recipient==='string'?next.recipient:null,next.parentAddress||next.caller),check,writes:[],next:'Send this ticket with delegate-task; the successor\'s first prompt starts with delegateMarker, and it confirms queue placement as usual.'};
}
