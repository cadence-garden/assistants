'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');

let hasBase=true;try{require.resolve('@cadence-garden/assistant-base/python');}catch{hasBase=false;}
const needBase=!hasBase&&process.env.CADENCE_REQUIRE_BASE!=='1'&&'Assistant Base not installed';

const pass={criterion:'Ready',status:'pass',evidence:'report'};
const fail={criterion:'Ready',status:'fail',evidence:'failure'};
async function fixture(t){
 const api=await import('../lib/assignment.mjs');
 const {verifyResult,answerAcceptanceQuestion,requestRevision}=needBase?{}:await import('../lib/acceptance.mjs');
 const project=fs.mkdtempSync(path.join(os.tmpdir(),'result-pin-'));
 t.after(()=>fs.rmSync(project,{recursive:true,force:true}));
 const requestId='report',owner='writer';
 const ticket={requestId,correlationId:'goal',caller:'gardener',recipient:owner,authority:'Read only',
  returnRoute:'gardener',parentAddress:'gardener',chainOfCommand:api.CHAIN_OF_COMMAND,
  outcome:'Review a draft',criteria:['Ready'],scope:'docs',requiresAcceptance:true};
 const initial=api.delegateTask({project,ticket});
 const snapshot=()=>fs.readFileSync(initial.record,'utf8');
 assert.equal(api.confirmQueued({project,requestId,receiver:owner,assignment:'task',
  confirmedAt:'2026-01-01T00:00:00Z'}).status,'queued');
 const event=patch=>api.recordEvent({project,requestId,event:{requestId,id:'ready',event:'result-ready',
  owner,revision:'r1',evidence:'report',at:'2026-01-01T00:00:01Z',...patch}});
 const accept=(checks=[pass],patch={})=>verifyResult({project,requestId,
  delivery:{requestId,owner,revision:'r1',...patch},checks});
 const state=()=>api.trackedState({project,requestId});
 const ask=()=>verifyResult({project,requestId,delivery:{requestId,owner,revision:'r1'},checks:[pass],
  questionCard:{question:'Which scope is approved?',red_reason:'authority',
   options:[{option:'Keep the scope',consequence:'Read only'},{option:'Stop',consequence:'Return the draft'}],
   recommendation:{answer:'Keep the scope',reason:'No further access required',reversible:true}}});
 const answer=receipt=>answerAcceptanceQuestion({project,requestId,revision:'r1',at:'2026-01-01T00:05:00Z',
  humanEscalation:receipt?{publisher_receipt:receipt}:undefined,
  answer:{revision:1,text:'Keep the scope.',reading:'The scope stays.',decided_by:'the person',basis:'Retain read-only review',authority_source:'caller',
   reversible:true,how_to_undo:'Stop review',level:'red',answered_at:'2026-01-01T00:04:00Z'}});
 const reopen=()=>requestRevision({project,requestId,requestedBy:'caller',reason:'Review an updated document',at:'2026-01-02T00:00:00Z'});
 const reply=more=>answerAcceptanceQuestion({project,requestId,revision:'r1',at:'2026-01-01T00:09:00Z',...more});
 return {project,event,accept,snapshot,state,ask,answer,reopen,reply};
}

test('a late delivery under a new event ID cannot repin a superseded result',{skip:needBase},async t=>{
 const {event,accept,state,snapshot,reopen}=await fixture(t);
 event();
 assert.equal(event({id:'second',revision:'r2'}).status,'applied');
 const before=snapshot();
 const delayed=event({id:'late'});
 assert.equal(delayed.ok,false);
 assert.deepEqual(delayed.writes,[]);
 assert.equal(snapshot(),before);
 assert.equal(state().resultReady.revision,'r2');
 assert.equal(accept().status,'revision-mismatch');
 assert.equal(accept([pass],{revision:'r2'}).status,'accepted');
 assert.equal(reopen().ok,true);
 assert.equal(event({id:'next',revision:'r3'}).status,'applied');
 assert.equal(accept([pass],{revision:'r3'}).status,'accepted');
});

for(const pinned of [false,true])test('a fresh revision cannot bypass an unanswered owner card, pinned='+pinned,{skip:needBase},async t=>{
 const {event,accept,snapshot,ask,answer}=await fixture(t);
 if(pinned)event();
 const held=ask();
 assert.equal(held.status,'blocked-decision',JSON.stringify(held.missing));
 assert.equal(accept().status,'reused');
 assert.equal(answer().status,'refused');
 if(pinned)assert.equal(event({id:'second',revision:'r2'}).status,'applied');
 const before=snapshot();
 const check=()=>accept([pass],{revision:'r2'});
 const blocked=check();
 assert.equal(blocked.ok,false);
 assert.equal(blocked.status,'decision-pending');
 assert.equal(blocked.request_id,held.questionCard.request_id);
 assert.deepEqual(blocked.writes,[]);
 assert.equal(snapshot(),before);
 assert.equal(answer('private-receipt').status,'resumed');
 assert.equal(check().status,'accepted');
});

test('a resolved card cannot resume an older result in a later review cycle',{skip:needBase},async t=>{
 const {accept,ask,answer,reopen,snapshot}=await fixture(t);
 assert.equal(ask().status,'blocked-decision');
 assert.equal(answer('receipt').status,'resumed');
 assert.equal(accept([pass],{revision:'r2'}).status,'accepted');
 assert.equal(reopen().ok,true);
 const before=snapshot();
 assert.equal(accept().status,'reused');
 assert.equal(snapshot(),before);
 assert.equal(accept([pass],{revision:'r3'}).status,'accepted');
});

test('an authorized owner answer can still resume the original pinned check once',{skip:needBase},async t=>{
 const {event,accept,ask,answer}=await fixture(t);
 event();
 assert.equal(ask().status,'blocked-decision');
 assert.equal(answer('receipt').status,'resumed');
 assert.equal(accept().status,'accepted');
 assert.equal(accept().status,'reused');
});

test('duplicate and conflicting checks cannot credit the first pass or consume a revision',{skip:needBase},async t=>{
 const {accept,snapshot}=await fixture(t);
 const before=snapshot();
 for(const checks of [[pass,fail],[fail,pass],[pass,pass]]){
  const result=accept(checks);
  assert.equal(result.ok,false);
  assert.equal(result.status,'returned-unexecuted');
  assert.deepEqual(result.writes,[]);
  assert.equal(snapshot(),before);
 }
 assert.equal(accept().status,'accepted');
 assert.equal(accept([pass,fail]).ok,false);
});

test('no result event remains valid and missing proof still requests rework',{skip:needBase},async t=>{
 const {accept}=await fixture(t);
 assert.equal(accept([]).status,'rework');
 const missing=accept([{...pass,evidence:' '}],{revision:'r2'});
 assert.equal(missing.status,'rework');
 assert.equal(missing.disposition.criteria[0].status,'missing');
 assert.equal(accept([fail],{revision:'r3'}).status,'rework');
 assert.equal(accept([pass],{revision:'r4'}).status,'accepted');
});

test('a pinned result survives replay and cannot be redirected or downgraded',{skip:needBase},async t=>{
 const {event,accept,state,snapshot}=await fixture(t);
 assert.equal(event({revision:''}).ok,false);
 assert.equal(event().status,'applied');
 assert.equal(state().resultReady.revision,'r1');
 assert.equal(state().resultReady.owner,'writer');
 const before=snapshot();
 assert.equal(event().status,'duplicate-ignored');
 assert.equal(event({id:'renamed'}).status,'duplicate-ignored');
 assert.equal(event({id:'different-owner',owner:'other'}).status,'event-conflict');
 assert.equal(event({id:'changed-proof',evidence:'another'}).status,'event-conflict');
 for(const patch of [{revision:'r2'},{revision:undefined},{owner:'other'},{evidence:'different'},
   {id:'unbound',revision:undefined}])assert.equal(event(patch).ok,false);
 assert.equal(accept([pass],{revision:'r2'}).status,'revision-mismatch');
 assert.equal(accept([pass],{owner:'other'}).status,'owner-mismatch');
 assert.equal(snapshot(),before);
 assert.equal(accept().status,'accepted');
 assert.equal(accept().status,'reused');
});

test('a new pinned result is required after a pinned miss, while old event replay cannot replace it',{skip:needBase},async t=>{
 const {event,accept,state}=await fixture(t);
 event();
 assert.equal(accept([fail]).status,'rework');
 assert.equal(accept([pass],{revision:'r2'}).status,'revision-mismatch');
 assert.equal(event({id:'second',revision:'r2'}).status,'applied');
 assert.equal(event().status,'duplicate-ignored');
 assert.equal(state().resultReady.revision,'r2');
 assert.equal(accept().status,'revision-mismatch');
 assert.equal(accept([pass],{revision:'r2'}).status,'accepted');
});

const said={text:'Keep it. ',reading:'The scope stays.',decided_by:'the person',level:'red',basis:'asked in the chat',authority_source:'the person',reversible:true,how_to_undo:'a newer answer',answered_at:'2026-01-01T00:04:00Z',revision:1};
const asked={askedInChat:'May the scope stay?',at:'2026-01-01T00:03:00Z'};

test('without a Publisher the person answers an acceptance question after it was put to them in the chat',{skip:needBase},async t=>{
 const {accept,ask,answer,reply,snapshot}=await fixture(t);
 ask();
 const before=snapshot(),refused=(more,why)=>{const r=reply(more);assert.equal(r.ok,false,JSON.stringify(r));if(why)assert.match(JSON.stringify(r),why);assert.equal(snapshot(),before,'nothing is written');};
 refused({answer:said},/accept-answer \(askedInChat, at\)/);
 refused({...asked,askedInChat:' '},/askedInChat/);
 refused({...asked,at:'later'},/"at"/);
 refused({...asked,answer:said},/on its own/);
 assert.equal(reply(asked).status,'asked-in-chat');
 const recorded=snapshot();
 for(const [more,why] of [[{decided_by:'Gardener'},/decided_by/],[{level:'green'},/level/],[{text:undefined},/text/],[{reading:' '},/reading/],[{answered_at:'2026-01-01T00:02:00Z'},/answered_at/]]){
  const r=reply({answer:{...said,...more}});assert.equal(r.status,'refused');assert.match(r.detail,why);assert.equal(r.resume,null);
 }
 {const {text,reading,...without}=said;assert.equal(reply({answer:without}).status,'refused','an answer without the words');}
 assert.equal(snapshot(),recorded);
 const r=reply({answer:said});
 assert.equal(r.status,'resumed',JSON.stringify(r));assert.deepEqual([r.answer.text,r.answer.reading],['Keep it. ','The scope stays.']);
 assert.equal(accept().status,'accepted');
});

for(const there of ['a Publisher','a file in place of the folder'])test(`${there} keeps the way through the chat closed for an acceptance question`,{skip:needBase},async t=>{
 const {project,ask,answer,reply,snapshot}=await fixture(t);
 ask();
 const folder=path.join(project,'.cadence','publisher','bindings');
 fs.mkdirSync(path.dirname(folder),{recursive:true});
 const open=snapshot();
 if(there==='a Publisher'){assert.equal(reply(asked).ok,true);fs.mkdirSync(folder);fs.writeFileSync(path.join(folder,'tracker.json'),'{}');}
 else fs.writeFileSync(folder,'');
 const before=snapshot();
 assert.equal(reply(asked).status,'refused');
 assert.equal(reply({answer:said}).status,'refused');
 assert.equal(snapshot(),before);assert.equal(before===open,there!=='a Publisher');
 assert.equal(answer('receipt').status,'resumed');
});

test('an acceptance question takes the chat beside a Publisher where the project states it',{skip:needBase},async t=>{
 const {project,ask,reply}=await fixture(t);
 ask();
 const folder=path.join(project,'.cadence','publisher','bindings'),file=path.join(project,'package.json'),state=way=>fs.writeFileSync(file,JSON.stringify({cadence:{personQuestions:way}}));
 fs.mkdirSync(folder,{recursive:true});fs.writeFileSync(path.join(folder,'site.yaml'),'method: website\n');
 assert.match(reply(asked).detail,/cadence\.personQuestions in package\.json/);
 for(const way of ['mark','both']){state(way);assert.equal(reply(asked).status,'refused');}
 state('chat');assert.equal(reply(asked).status,'asked-in-chat');
 state('both');assert.equal(reply({answer:said}).status,'refused');
 state('chat');assert.equal(reply({answer:said}).status,'resumed');
});
