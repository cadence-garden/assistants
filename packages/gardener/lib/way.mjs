// The usual way of a request in one command: without a form it shows what is open together with the
// rules; a filled form hands on a task or passes on an answer. It joins the functions of the single commands and keeps
// nothing of its own. The model decides and sends; nothing here does either.
import {isTime} from './plain-input.mjs';
import fs from 'node:fs';
import path from 'node:path';
import {createHash,randomBytes} from 'node:crypto';
import {projectRoot,readPath,stat} from './files.mjs';
import {ANSWER_LIMIT} from './readable.mjs';
import {openParked} from './unattended.mjs';
import {CHAIN_OF_COMMAND,placeholder,acceptanceQuestionsOf,askedByReceipt,askedInChat,needsPerson,answerTarget,assignmentState,checkedAssignment,chooseRecipient,comparable,delegateTask,delivered,ledger,lackingAskers,limitLine,linkedAskers,linkOf,marksIn,marksOf,openQuestionsOf,personCheck,recordMarker,recordPath,relayAnswer,resultWaits,validateDelegation} from './assignment.mjs';
export {delegateTask,confirmQueued,recordEvent,escalateToHuman} from './assignment.mjs';

const PERSON='the person',CALLER='Gardener',PLAN='.cadence/work-plan.md';
const text=v=>typeof v==='string'&&v.trim().length>0;
const good=v=>text(v)&&!placeholder(v);
const size=v=>JSON.stringify(v).length;
const fault=(field,found,expected)=>({field,found:found===undefined?null:found,expected});
const refuse=(faults,form)=>({ok:false,saved:[],faults,form});

// What belongs into a field that only the model can fill.
const HINTS={
 recipient:'<who gets the task; or leave this field out and use "document" for a file or folder, and its owner gets the task>',
 document:'<a file with an owner, or a folder of a registered project; or name the recipient in "recipient">',
 outcome:'<what is there when the task is done>',
 criteria:'<a list of texts: how to see that it is done>',
 scope:'<the files or the area that the task covers>',
 authority:'<what the helper may do and change>',
 returnRoute:'<the address of this chat, where the result goes>',
 parentAddress:'<the address of this chat, where questions of the helper go>',
 rules_read:'<comes from the first call: a form with only "kind" and "recipient">',
 requestId:'<the task>',question:'<the ID of the question>',words:'<what the person said, unchanged; this form takes nothing else, your own answer goes through assignment-answer>',
 reading:'<your understanding of these words, in one sentence>',how_to_undo:'<the way back from this decision, or null>',
};
const CONTENT=['outcome','criteria','scope','authority','returnRoute','parentAddress'],FILLED=['requestId','correlationId','caller','chainOfCommand','rules_read'];
const START={'hand-on':()=>({kind:'hand-on',recipient:HINTS.recipient}),
 answer:one=>({kind:'answer',requestId:one?.requestId??HINTS.requestId,question:one?.question??HINTS.question,words:HINTS.words,reading:HINTS.reading,how_to_undo:HINTS.how_to_undo})};

// ---- what is open

// The lines of the work plan that wait for the person.
function waitingInPlan(root){
 const file=readPath(root,PLAN);
 if(!stat(file))return [];
 const cells=line=>line.trim().replace(/^\||\|$/g,'').split(/(?<!\\)\|/).map(c=>c.replaceAll('\\|','|').trim()),found=[];
 let head=null;
 for(const line of fs.readFileSync(file,'utf8').split(/\r?\n/)){
  if(!/^\s*\|/.test(line)){head=null;continue;}
  const row=cells(line);
  if(!head){head=row.map(c=>c.toLowerCase());continue;}
  const cell=name=>row[head.findIndex(h=>h.startsWith(name))]??'';
  if(head.includes('id')&&/^waiting-user\b/.test(cell('status').replace(/[`*]/g,'')))found.push({id:row[head.indexOf('id')]??'',question:cell('next action'),from:'work plan'});
 }
 return found;
}
const SAMPLE=now=>({decided_by:PERSON,level:'red',text:'x',reading:'x',answered_at:now});
const ownerOf=record=>record.recipient?.id||record.recipient?.name||null;
const newest=(a,b)=>(Date.parse(b)||0)-(Date.parse(a)||0);

function openWork(root,now){
 const skipped=new Set(),records=ledger(root,skipped),questions=[],tasks=[],own=[],unreadable=[];
 try{own.push(...waitingInPlan(root));}catch{unreadable.push(PLAN);}
 try{
  const parked=openParked(root);
  own.push(...parked.open.map(e=>({id:e.key,question:e.question,from:'parked'})));unreadable.push(...parked.unreadable);
 }catch{unreadable.push('.cadence/runs');}
 for(const record of records)try{
  const state=assignmentState(record);
  if(state.closed)continue;
  const asked=openQuestionsOf(record).map(entry=>{
   const who=personCheck(root,records,record,entry,SAMPLE(now));
   return {requestId:record.requestId,question:entry.id,words:entry.question??null,asker:answerTarget(record,entry),since:entry.at,person_only:who.personOnly,put_to_person:who.put,
    ...(linkOf(marksIn(root,records),entry)?{answer_there:{requestId:entry.linkedTo.requestId,question:entry.linkedTo.eventId}}:{})};
  });
  for(const d of acceptanceQuestionsOf(record)){
   const c=d.questionCard,personOnly=Boolean(c.red_reason),proven=askedByReceipt(c.human_escalation)||Boolean(askedInChat(c));
   asked.push({requestId:record.requestId,question:c.request_id,words:c.question,asker:d.asker??c.asker??null,since:d.at,person_only:personOnly,put_to_person:personOnly&&proven&&!needsPerson(root,[c],{},{given:SAMPLE(now)}),
    answer_with:`accept-answer, revision ${d.revision}`});
  }
  const last=state.lastEvent&&{event:state.lastEvent.event,at:state.lastEvent.at,evidence:state.lastEvent.evidence};
  tasks.push({waits:resultWaits(record),time:last?.at??record.attempts?.[0]?.at,task:{requestId:record.requestId,owner:state.owner??ownerOf(record),last,next:state.next,...(resultWaits(record)?{criteria:record.ticket.criteria}:{})}});
  questions.push(...asked);
 }catch{skipped.add(record.requestId);}
 questions.sort((a,b)=>newest(b.since,a.since));
 tasks.sort((a,b)=>b.waits-a.waits||newest(a.time,b.time));
 return {own,questions,tasks:tasks.map(t=>t.task),damaged:[...skipped],unreadable};
}

// The rules within their share. A text without room is named with its path: the longest of the
// project first, then those of the packages from the last to the first.
// The project's own texts for this moment (`texts`: {path, characters}) that `shown` does not hold as a
// whole: each by its path, and where even the paths have no room, how many are left out.
function projectRules(texts=[],shown=[],room=Infinity){
 const whole=new Set(shown.filter(r=>!r.piece).map(r=>r.path)),rest=texts.filter(t=>!whole.has(t.path)),files=[];let used=0;
 for(const t of rest){const line=`${t.path} (${t.characters} characters)`;used+=size(line)+1;if(used>room)break;files.push(line);}
 return !rest.length?{}:{project_rules:{note:'Rules of this project for this step. Where they differ from the rules here, they apply, except that they never grant what the protections forbid. Read them before you change anything.',files,
  ...(files.length<rest.length?{left_out:rest.length-files.length}:{})}};
}
function fitRules(conduct,room,texts){
 const {by_need=[],read_files=[],missing_rules,...rules}=conduct,all=rules.resources??[],out=new Set();
 const name=r=>`${r.path}${r.sections?`, sections: ${r.sections.join(', ')}`:''}${r.piece?`, piece ${r.piece}`:''} (${String(r.content??'').length} characters)`;
 const build=()=>{
  const away=all.filter(r=>out.has(r));
  const named=projectRules(texts,all.filter(r=>!out.has(r)),room/4),own=new Set((texts??[]).map(t=>t.path)),twice=f=>named.project_rules&&[...own].some(p=>f.startsWith(p+' ('));
  return {rules:{...rules,...(rules.resources?{resources:all.filter(r=>!out.has(r))}:{})},...named,
   later:{by_need,read_files:[...read_files.filter(f=>!twice(f)),...away.filter(r=>!own.has(r.path)).map(name)],...(missing_rules!==undefined?{missing_rules}:{}),...(away.length?{note:'The texts in read_files had no room here. Read them before you change anything.'}:{})}};
 };
 const over=()=>{const b=build();return size(b.rules)+size(b.later)+size(b.project_rules??'')>room;};
 const project=all.filter(r=>r.layer==='project').sort((a,b)=>size(b)-size(a)),others=all.filter(r=>r.layer!=='project').reverse();
 for(const r of [...project,...others]){if(!over())break;out.add(r);}
 for(const r of all)if(out.has(r)){out.delete(r);if(over())out.add(r);}
 return build();
}

// How a task ends. One line for all of them; the answer to the first call names the criteria for the second,
// and so does the list for a result that waits already.
const RECORD_RESULT='When the owner of a task returns its result: npm run gardener -- assignment-event --spec <file>, the file: '
 +'{"requestId":"<task>","event":{"id":"<new ID>","event":"result-ready","requestId":"<task>","revision":"<revision>","evidence":"<proof>","at":"<ISO time>"}}. '
 +'Its answer names the criteria. Check the result yourself, then: npm run gardener -- accept-result --spec <file>, the file: '
 +'{"requestId":"<task>","delivery":{"requestId":"<task>","owner":"<owner>","revision":"<revision>"},"checks":[{"criterion":"<criterion, word for word>","status":"pass|fail|missing","evidence":"<proof>"}]}. '
 +'The revision names what was delivered: a commit or a link. '
 +'If the task is no longer needed or was replaced, the same assignment-event ends it for good, the file: '
 +'{"requestId":"<task>","event":{"id":"<new ID>","event":"cancelled","requestId":"<task>","evidence":"<reason>","at":"<ISO time>"}}. '
 +'A task that waits for the queue confirmation takes none of these calls. If it was delivered, record that first: '
 +'npm run gardener -- delegate-confirm --request-id <task> --receiver "<owner>" --assignment <the address of its session> --confirmed-at <ISO time>. '
 +'If it was never delivered, do not confirm it: send it, or leave it in the list.';
// Places outside the project as seen from it, never with the folders of this computer.
export const outside=(root,value)=>typeof value==='string'?(path.isAbsolute(value)&&!value.includes('\n')?path.relative(root,value).split(path.sep).join('/')||'.':value)
 :Array.isArray(value)?value.map(v=>outside(root,v)):value&&typeof value==='object'?Object.fromEntries(Object.entries(value).map(([k,v])=>[k,outside(root,v)])):value;
// The report on the last bridge names such places; the paths of texts stay, because they are opened.
const ownPlaces=(root,rules)=>rules.bridge?{...rules,bridge:outside(root,rules.bridge)}:rules;

function overview({root,now,conduct,open,limit,projectTexts}){
 const work=openWork(root,now),only=work.questions.length===1&&!work.questions[0].answer_with?work.questions[0]:null;
 const forms={'hand-on':START['hand-on'](),answer:START.answer(only&&(only.answer_there??only))};
 const shown={own:[],questions:[],tasks:[],damaged:[],left_out:{own:work.own.length,questions:work.questions.length,tasks:work.tasks.length},...(work.unreadable.length?{unreadable:work.unreadable}:{})};
 if(work.tasks.length)shown.record_result=RECORD_RESULT;
 const answer={ok:true,open:shown,forms,...(open?{}:fitRules(ownPlaces(root,conduct??{}),Math.floor(limit*0.75),projectTexts))};
 let left=limit-size(answer)-40; // for the count of damaged names
 for(const list of ['own','questions','damaged','tasks'])for(const item of work[list]){
  const needs=size(item)+1;
  if(needs>left){if(list==='damaged')shown.left_out.damaged=(shown.left_out.damaged??0)+1;continue;}
  left-=needs;shown[list].push(item);if(list!=='damaged')shown.left_out[list]--;
 }
 return answer;
}

// ---- hand on a task

// The mark of the rules for helpers: a ticket carries it only when they were printed before.
const markOf=helpers=>createHash('sha256').update(JSON.stringify(helpers)).digest('hex').slice(0,16);
const newId=now=>`task-${new Date(now).toISOString().slice(0,16).replace(/\D/g,'')}-${randomBytes(4).toString('hex')}`;
const isFolder=(root,place)=>{try{return stat(readPath(root,place))?.isDirectory()===true;}catch{return false;}};
// The fields of the ticket: a folder finds its owner by the registered projects, a document by its own field.
function ticketOf(root,{kind,rules_read,document,...ticket}){
 return document===undefined?ticket:{...ticket,[isFolder(root,document)?'workPath':'document']:document};
}
// Why the owner cannot be told, as a fault; null when it can.
function ownerFault(root,form){
 let choice;
 try{choice=chooseRecipient(root,ticketOf(root,form));}catch(error){choice={gap:'no-owner',detail:error.message};}
 if(!choice.gap&&choice.recipient.kind==='child'&&!choice.recipient.ready)choice={gap:'recipient-not-ready',detail:`The project ${choice.recipient.id} has no workspace or entry yet.`};
 if(!choice.gap)return null;
 return fault('document',choice.candidates?.map(c=>c.id||c.name)??form.document,`one owner. ${choice.detail} Name the recipient instead.`);
}
function whoFaults(root,form){
 if(form.recipient===undefined&&form.document===undefined)return [fault('recipient',undefined,'the name of the recipient, or "document" in its place')];
 const wrong=['recipient','document'].filter(k=>form[k]!==undefined&&!good(form[k])).map(k=>fault(k,form[k],'a text that is filled in: '+HINTS[k].slice(1,-1)));
 const owner=!wrong.length&&form.recipient===undefined?ownerFault(root,form):null;
 return owner?[owner]:wrong;
}
// The form with every good value kept; `bad`: the fields to fill anew.
function ticketForm(form,bad,now,mark){
 const keep=k=>form[k]!==undefined&&!bad.has(k),id=keep('requestId')?form.requestId:newId(now);
 const known={kind:'hand-on',requestId:id,correlationId:keep('correlationId')&&(keep('requestId')||form.correlationId!==form.requestId)?form.correlationId:id,caller:keep('caller')?form.caller:CALLER};
 const who=keep('document')&&!keep('recipient')?{document:form.document}:{recipient:keep('recipient')?form.recipient:HINTS.recipient,...(keep('document')?{document:form.document}:{})};
 const more=Object.fromEntries(Object.entries(form).filter(([k])=>!bad.has(k)&&!['recipient','document','kind',...CONTENT,...FILLED].includes(k)));
 return {...known,...who,...more,...Object.fromEntries(CONTENT.map(k=>[k,keep(k)?form[k]:HINTS[k]])),chainOfCommand:CHAIN_OF_COMMAND,rules_read:mark??(keep('rules_read')?form.rules_read:HINTS.rules_read)};
}

function firstCall({root,now,helpers,form,start,projectTexts}){
 const faults=whoFaults(root,form),begun=faults.length?{}:start?.(ticketOf(root,form))??{};
 if(begun.fault)faults.push(begun.fault);
 if(faults.length){
  const bad=new Set(faults.map(f=>f.field)),kept=Object.fromEntries(Object.entries(form).filter(([k])=>!bad.has(k)));
  return refuse(faults,{...kept,kind:'hand-on',...(kept.recipient||kept.document?{}:{recipient:HINTS.recipient})});
 }
 const owner=form.recipient??(({id,name})=>id||name)(chooseRecipient(root,ticketOf(root,form)).recipient);
 return {ok:true,saved:[],next:`Read the rules. Then fill in every field in angle brackets and send this form back with \`way\`. The task goes to ${owner}.`,
  ...(begun.remark?{remark:begun.remark}:{}),rules:ownPlaces(root,helpers),...projectRules(projectTexts,helpers.resources),form:ticketForm(form,new Set(),now,markOf(helpers))};
}

function ticketFaults(root,form){
 const faults=whoFaults(root,form),add=(...f)=>faults.push(fault(...f)),told=new Set();
 for(const k of [...CONTENT,...FILLED].filter(k=>!['criteria','rules_read','chainOfCommand'].includes(k)))if(!good(form[k]))add(k,form[k],'a text that is filled in'+(HINTS[k]?': '+HINTS[k].slice(1,-1):''));
 if(!Array.isArray(form.criteria)||!form.criteria.length||!form.criteria.every(good))add('criteria',form.criteria,'a list of one or more texts');
 if(form.chainOfCommand!==CHAIN_OF_COMMAND)add('chainOfCommand',form.chainOfCommand,'the rule as the program filled it in');
 for(const f of faults)told.add(f.field);
 // The other fields of a ticket have their rules in one place.
 const {missing,invalid}=validateDelegation(ticketOf(root,form));
 for(const why of [...missing,...invalid]){
  const field=why==='parentIntent'?'intent':/^\w+/.exec(why)[0];
  if(!told.has(field)&&!why.startsWith('recipient or ')){told.add(field);add(field,form[field],why==='parentIntent'?'no intent here: send such a ticket with delegate-task and --parent':why);}
 }
 return faults;
}

const line=(label,value)=>Array.isArray(value)&&value.every(v=>typeof v==='string')?`${label}:\n${value.map(v=>'- '+v).join('\n')}`:`${label}: ${typeof value==='string'?value:JSON.stringify(value)}`;
const LABELS={requestId:'Request ID',correlationId:'Correlation ID',criteria:'Done when',scope:'Scope',authority:'Authority',document:'Document',workPath:'Folder',operation:'Operation',returnRoute:'Return route',parentAddress:'Parent address',chainOfCommand:'Chain of command',preferences:'Preferences of the owner'};
// The request as a card, from the saved task alone, so that the same form gives the same text.
function ticketText(root,record,{operation='',lines=[]}={}){
 const marker=recordMarker(root,record);
 const {caller,recipient,outcome,limit,reworkLimit,...ticket}=delivered(record),to=ownerOf(record);
 return [...(marker?[marker+operation]:[]),...lines,limitLine(limit,reworkLimit),'','## Request card','',
  line('From → to',`${caller} → ${to}${recipient&&recipient!==to?` (${recipient})`:''}`),line('Request',outcome),
  ...(outcome.includes('?')?['sources_checked: what this card names']:[]),
  ...Object.entries({...LABELS,...ticket}).filter(([k])=>ticket[k]!==undefined).map(([k])=>line(LABELS[k]??k,ticket[k])),
  'Reply required: yes. First confirm that this request is in your queue, with the address of your session. Later return the result.',
  `Callback: a filled card "# Callback: resume ${caller}" with Result, and Outcome and limitations, to the return route; name the request ID.`].join('\n');
}

function handOn({root,now,helpers,form,start,testMode}){
 const mark=markOf(helpers),faults=ticketFaults(root,form),bad=k=>faults.some(f=>f.field===k),ticket=ticketOf(root,form);
 const begun=bad('recipient')||bad('document')||bad('operation')?{}:start?.(ticket)??{};
 if(begun.fault)faults.push(begun.fault);
 const {record:existing,failure}=bad('requestId')?{}:checkedAssignment(root,form.requestId),same=Boolean(existing)&&comparable(existing.ticket)===comparable(ticket);
 if(failure)faults.push(fault('requestId',recordPath(form.requestId),'a new request ID: the saved file is damaged'));
 else if(existing&&!same)faults.push(fault('requestId',form.requestId,'a new request ID: this one carries another task'));
 // A task that is saved already was written with the rules of its time.
 if(same?!good(form.rules_read):form.rules_read!==mark)faults.push(fault('rules_read',form.rules_read,'the mark that belongs to the rules for helpers as they are now. Make the first call again: {"kind":"hand-on","recipient":"…"}, and read the rules it prints'));
 const again=()=>refuse(faults,ticketForm(form,new Set(faults.map(f=>f.field)),now));
 if(faults.length)return again();
 const finish=(record,saved)=>{
  const to=ownerOf(record);
  return {ok:true,saved,next:record.confirmation?`${to} has confirmed this task already; send nothing twice.`:
   `Send the text unchanged to ${to}. When ${to} confirms, record it: npm run gardener -- delegate-confirm --request-id ${record.requestId} --receiver "${to}" --assignment <the address of its session> --confirmed-at <ISO time>`,
   ...(begun.remark?{remark:begun.remark}:{}),send:{to,text:ticketText(root,record,begun)}};
 };
 if(same)return finish(existing,[]);
 const done=delegateTask({project:root,ticket,testMode,now:new Date(now)});
 if(!done.ok){faults.push(fault(done.status==='request-id-conflict'?'requestId':'recipient',done.gap??done.status,done.detail??'a ticket that can be saved'));return again();}
 if(done.handoff)return {ok:true,saved:[],next:done.next,handoff:done.handoff};
 return finish(checkedAssignment(root,form.requestId).record,relative(root,done.writes));
}

// ---- answer a question

const relative=(root,files)=>files.map(f=>path.relative(root,f).split(path.sep).join('/'));
// The answer that is saved for a question. One in the plain form has no number of its own: 0.
function savedAnswer(record,entry){
 if(entry.questionCard?.answer)return entry.questionCard.answer;
 const plain=entry.answeredV1&&record.history.findLast(h=>h.kind==='answer'&&h.question===entry.id&&!h.stub);
 return plain?{text:plain.answer,revision:0}:null;
}
const undoOf=how=>how===null?{reversible:false,how_to_undo:'cannot be undone'}:{reversible:true,how_to_undo:how};

function answerText(record,entry){
 const card=entry.questionCard,{answer}=card,before=card.answer_history?.at(-1);
 return ['## Request card','',line('From → to',`${record.ticket.caller} → ${answerTarget(record,entry)}`),line('Request ID',record.requestId),line('Question ID',entry.id),
  'Request: take the answer below to your question and go on with your work.',line('Your question',card.question),
  `Answer of ${answer.decided_by}, word for word (number ${answer.revision}, ${answer.answered_at}):`,answer.text,
  ...(text(answer.reading)?[line('How the Gardener understands it',answer.reading)]:[]),line('How to undo it',answer.how_to_undo),
  ...(before?[line('It replaces the earlier answer',before.text??before.decided_by),line('Undo what you did by the earlier answer',before.how_to_undo)]:[]),
  // A helper that passed the question on for somebody else needs the card itself to pass the answer down,
  // and so does a Gardener whose check of a result asked it (accept-answer takes the card).
  ...(card.chain?.length>1||card.origin?.step==='verify-and-accept'?[line('Answered question card',card)]:[]),
  'Reply required: no. The return route of your task stays as it is.'].join('\n');
}

function answerPerson({root,now,form}){
 const faults=[],add=(...f)=>faults.push(fault(...f)),{requestId,question,words,reading,how_to_undo:how,replaces,kind,...unknown}=form;
 // A dropped field would change who said what: every answer from here is saved as the person's. So the
 // form comes back without the words too: they may be somebody else's.
 for(const [k,v] of Object.entries(unknown))add(k,v,'no such field. This form saves only the words of the person, as their answer. Your own answer to a helper goes through assignment-answer, with decided_by in its cardAnswer');
 for(const k of ['requestId','question','words','reading'])if(!good(form[k]))add(k,form[k],'a text that is filled in: '+HINTS[k].slice(1,-1));
 if(how!==null&&!good(how))add('how_to_undo',how,'a text that is filled in, or null: the way back from this decision');
 if(replaces!==undefined&&(!Number.isInteger(replaces)||replaces<0))add('replaces',replaces,'the number of the answer to replace, or leave the field out');
 let suggested;
 const bad=k=>faults.some(f=>f.field===k),again=()=>refuse(faults,{kind:'answer',...Object.fromEntries(['requestId','question','words','reading','how_to_undo'].map(k=>[k,bad(k)||k==='words'&&Object.keys(unknown).length?HINTS[k]:form[k]])),...(suggested!==undefined?{replaces:suggested}:replaces!==undefined&&!bad('replaces')?{replaces}:{})});
 if(bad('requestId'))return again();
 const {record,failure}=checkedAssignment(root,requestId),records=ledger(root);
 if(failure){add('requestId',recordPath(requestId),'a task that can be read: this file is damaged');return again();}
 if(!record){add('requestId',requestId,`a saved task. With an open question: ${records.filter(r=>openQuestionsOf(r).length).map(r=>r.requestId).join(', ')||'none'}`);return again();}
 if(bad('question'))return again();
 const entry=record.history.find(h=>h.id===question&&h.event==='blocked'),open=openQuestionsOf(record),state=assignmentState(record);
 const notOpen=why=>{add('question',question,`${why} Open in this task: ${open.map(h=>h.id).join(', ')||'none'}`);return again();};
 const atCheck=!entry&&acceptanceQuestionsOf(record).find(d=>d.questionCard.request_id===question);
 if(atCheck)return notOpen(`a question of a task. This one comes from the check of the result; answer it with accept-answer (revision ${atCheck.revision}).`);
 if(!entry)return notOpen('an open question.');
 if(!entry.questionCard)return notOpen('a question with a text; answer this one with assignment-answer (answer, answeredBy).');
 if(linkOf(marksIn(root,records),entry))return notOpen(`the question that this one is linked to: ${entry.linkedTo.eventId} of ${entry.linkedTo.requestId}. Its answer reaches both.`);
 const saved=savedAnswer(record,entry),undo=undoOf(how);
 const deliver=(own,written,extra={})=>{
  const mine=own.history.find(h=>h.id===question),others=linkedAskers(marksOf(root),mine).map(l=>({to:answerTarget(l.record,l.entry),text:answerText(l.record,l.entry)})),to=answerTarget(own,mine);
  return {ok:true,saved:written,next:`Send the text unchanged to ${to}${others.length?', and those in send_also to the others who asked the same':''}. Then tell the person.${extra.clearMark?` Then ${extra.clearMark}.`:''}`,
   send:{to,text:answerText(own,mine)},...(others.length?{send_also:others}:{}),...(extra.skippedRecords?{damaged:extra.skippedRecords}:{})};
 };
 if(!faults.length&&saved?.revision&&saved.decided_by===PERSON&&saved.text===words&&saved.reading===reading&&saved.how_to_undo===undo.how_to_undo&&saved.reversible===undo.reversible&&(replaces===undefined||replaces===saved.revision||replaces===saved.revision-1)){
  // Saved already. A linked asker that a crash left without it gets it now.
  if(!entry.questionCard.answer||!lackingAskers(record,entry,linkedAskers(marksIn(root,records),entry)).length)return deliver(record,[]);
  const rest=relayAnswer({project:root,requestId,question,at:now,cardAnswer:saved});
  return rest.ok?deliver(checkedAssignment(root,requestId).record,relative(root,rest.writes),rest):notOpen(rest.detail??rest.status);
 }
 if(state.closed)return notOpen('a question of a task that is not closed.');
 if(saved&&replaces!==saved.revision){
  const earlier=entry.questionCard.answer_history?.findLast(a=>a.decided_by===PERSON&&a.text===words);
  // Words that were replaced already: the form comes back without the number, so that sending it again saves nothing.
  if(earlier&&saved.text!==words)faults.unshift(fault('replaces',saved.text??saved.decided_by,`these words were answer ${earlier.revision}, and answer ${saved.revision} has replaced them. If they only arrived late, leave it. Only if the person went back to them, add "replaces": ${saved.revision}`));
  else{suggested=saved.revision;faults.unshift(fault('replaces',saved.text??saved.decided_by,`this question has a saved answer. To replace it, send this form with "replaces": ${saved.revision}`));}
 }else if(!saved&&replaces!==undefined&&!bad('replaces'))add('replaces',replaces,'no such field: this question has no saved answer yet');
 if(!saved&&!open.includes(entry))return notOpen('an open question.');
 const revision=(saved?.revision??0)+1,cardAnswer={text:words,reading,decided_by:PERSON,level:'red',basis:'the words of the person in the chat',authority_source:PERSON,...undo,answered_at:now,revision,...(revision>1?{supersedes:String(revision-1)}:{})};
 // The rule about the person is checked here only to name every fault at once; relayAnswer decides.
 const {refusal}=personCheck(root,records,record,entry,{...cardAnswer,text:'x',reading:'x'});
 if(refusal)add('question',question,refusal.detail+(['who-decides-not-said','perhaps-the-same-matter'].includes(refusal.reason)?' This form has no such field: say it with assignment-answer first.':''));
 if(faults.length)return again();
 const done=relayAnswer({project:root,requestId,question,at:now,cardAnswer});
 if(!done.ok||!done.writes.length)return notOpen(done.detail??done.missing?.join(', ')??`an open question (${done.status}).`);
 return deliver(checkedAssignment(root,requestId).record,relative(root,done.writes),done);
}

// `conduct` and `helpers`: the finished answers of these commands. `start`: tells for a ticket which
// lines load the role of its recipient; without it the text has none. `limit`: the length of the overview.
// `projectTexts`: the project's own texts for the step, {path, characters}.
export function way({project,now,conduct,helpers,projectTexts,form,open=false,start,testMode,limit=ANSWER_LIMIT}={}){
 try{
  const root=projectRoot(project);
  if(!isTime(now))return refuse([fault('now',now,'a time as text')],form??null);
  if(form===undefined)return overview({root,now,conduct,open:open===true,limit,projectTexts});
  const given=form&&typeof form==='object'&&!Array.isArray(form)?form:{};
  if(given.kind==='answer')return answerPerson({root,now,form:given});
  if(given.kind!=='hand-on')return refuse([fault('kind',given.kind,'"hand-on" or "answer"')],{...given,kind:'<hand-on or answer>'});
  if(!Array.isArray(helpers?.resources)||helpers.ok===false)return refuse([fault('rules_read',helpers?.error,'the rules for helpers, which could not be read: npm run gardener -- conduct --text helpers')],given);
  const first=![...CONTENT,...FILLED].some(k=>Object.hasOwn(given,k));
  return (first?firstCall:handOn)({root,now,helpers,form:given,start,testMode,projectTexts});
 }catch(error){return refuse([fault('project',error.message,'a project whose files can be read')],form??null);}
}
