'use strict';
// One rule for every command that saves something under a key (an ID, a number, a revision): the same key
// with the same content is a repetition; with other content it is refused, saves nothing and names what differs.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {spawnSync}=require('node:child_process');
const repo=path.resolve(__dirname,'..'),bin=path.join(repo,'bin','cadence-gardener.mjs');
let hasBase=true;try{require.resolve('@cadence-garden/assistant-base/package.json');}catch{hasBase=false;}
const needBase=!hasBase&&process.env.CADENCE_REQUIRE_BASE!=='1'&&'Assistant Base is not installed here';
const at=m=>`2026-01-01T00:${String(m).padStart(2,'0')}:00.000Z`;
const SOURCES=[{source:'handoff',state:'read',finding:'silent'}];

async function garden(t){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'known-key-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const scope=path.join(root,'node_modules','@cadence-garden');fs.mkdirSync(scope,{recursive:true});
 fs.symlinkSync(repo,path.join(scope,'gardener'),'junction');
 fs.symlinkSync(path.dirname(require.resolve('@cadence-garden/assistant-base/package.json')),path.join(scope,'assistant-base'),'junction');
 fs.writeFileSync(path.join(root,'package.json'),JSON.stringify({name:'garden',private:true,dependencies:{'@cadence-garden/gardener':require('../package.json').version}}));
 // The settings of the computer that runs the tests must not reach the command.
 const env=Object.fromEntries(Object.entries(process.env).filter(([name])=>!/^(CADENCE_|BASH_MAX_)/.test(name)));
 const run=(...args)=>{
  const {status,stdout}=spawnSync(process.execPath,[bin].concat(args),{cwd:root,env,windowsHide:true,encoding:'utf8'});
  return {code:status,j:JSON.parse(stdout)};
 };
 const spec=(command,content)=>{fs.writeFileSync(path.join(root,'spec.json'),JSON.stringify(content));return run(command,'--spec','spec.json');};
 // Everything the commands may save: all but the packages and the call itself.
 const read=(folder,seen=[])=>{
  for(const e of fs.readdirSync(folder,{withFileTypes:true})){
   const place=path.join(folder,e.name);
   if(e.isDirectory()&&e.name!=='node_modules')read(place,seen);else if(e.isFile()&&e.name!=='spec.json')seen.push([place,fs.readFileSync(place,'utf8')]);
  }
  return seen;
 };
 const files=()=>JSON.stringify(read(root));
 const api=await import('../lib/assignment.mjs');
 const confirm=(evidence='message 1')=>run('delegate-confirm','--request-id','page','--receiver','Writer','--assignment','chat/writer','--confirmed-at',at(0),'--evidence',evidence);
 const ticket={requestId:'page',correlationId:'page',caller:'Gardener',outcome:'Write the price page',criteria:['All prices'],scope:'docs/',authority:'Write docs/price.md',returnRoute:'chat/lead',recipient:'Writer',parentAddress:'chat/lead',chainOfCommand:api.CHAIN_OF_COMMAND};
 assert.equal(api.delegateTask({project:root,ticket,now:new Date(at(0))}).ok,true);assert.equal(confirm().code,0);
 const event=(more={})=>spec('assignment-event',{requestId:'page',event:{id:'q',event:'blocked',requestId:'page',evidence:'message 2',at:at(1),question:'May the page go out?',sources_checked:SOURCES,...more}});
 const card=(more={})=>({...api.wrapV1Question(api.readAssignment(root,'page'),{id:'c',question:'Which colour?',evidence:'message 3',sources_checked:SOURCES}),red_reason:null,...more});
 const carded=(id,questionCard)=>spec('assignment-event',{requestId:'page',event:{id,event:'blocked',requestId:'page',evidence:'message 3',at:at(2),questionCard}});
 // `again` repeats what is saved; each of `others` brings something new under the same key.
 const rule=(again,status,others)=>{
  const kept=files(),same=again();assert.deepEqual([same.code,same.j.ok,same.j.status],[0,true,status],JSON.stringify(same.j).slice(0,400));assert.equal(files(),kept);
  for(const [differs,send] of others){
   const r=send();assert.deepEqual([r.code,r.j.ok,r.j.differs],[1,false,[].concat(differs)],JSON.stringify(r.j).slice(0,500));
   assert.match(r.j.detail,/Nothing was saved/);for(const d of [].concat(differs))assert.ok(r.j.detail.includes(d));
   assert.equal(files(),kept,`${differs}: nothing is saved`);
  }
 };
 return {root,run,spec,files,api,confirm,event,card,carded,rule};
}

test('delegate-confirm: other evidence for the same confirmation',{skip:needBase},async t=>{
 const g=await garden(t);g.rule(()=>g.confirm(),'already-confirmed',[['evidence',()=>g.confirm('another message')]]);
});

test('assignment-event: the same event ID with another question, evidence or kind',{skip:needBase},async t=>{
 const g=await garden(t);assert.equal(g.event().j.status,'applied');
 // The time alone is no other content: a transport may stamp a second delivery anew.
 g.rule(()=>g.event({at:at(9)}),'duplicate-ignored',[['question',()=>g.event({question:'May it wait?'})],['evidence',()=>g.event({evidence:'message 9'})],
  ['sources_checked',()=>g.event({sources_checked:[...SOURCES,{source:'the plan',state:'read',finding:'new'}]})],['event',()=>g.event({event:'started',question:undefined,sources_checked:undefined})]]);
 assert.equal(g.event({id:'q2',question:'May it wait?'}).code,0,'a new ID takes it');
});

test('assignment-event: a question card that is known, by its event ID and by its own number',{skip:needBase},async t=>{
 const g=await garden(t),card=g.card();assert.equal(g.carded('c',card).code,0);
 const changed={question:'Which size?'},more=[['questionCard.question',g.card(changed)],['questionCard.recommendation',g.card({recommendation:{answer:'blue',reason:'new'}})]];
 g.rule(()=>g.carded('c',card),'duplicate-ignored',more.map(([d,c])=>[d,()=>g.carded('c',c)]));
 g.rule(()=>g.carded('c-again',card),'replay',more.map(([d,c])=>[d,()=>g.carded('c-again',c)]));
 // An answer that arrived meanwhile makes the same question no other one.
 assert.equal(g.spec('assignment-answer',{requestId:'page',question:'c',at:at(3),cardAnswer:{text:'Blue.',decided_by:'Gardener',level:'green',basis:'plan',authority_source:'task',reversible:true,how_to_undo:'repaint',answered_at:at(3),revision:1}}).code,0);
 g.rule(()=>g.carded('c',card),'duplicate-ignored',[['questionCard.question',()=>g.carded('c',g.card(changed))]]);
});

test('assignment-event: a known question card that only brings a word: the word is saved, by its event ID and by its own number',{skip:needBase},async t=>{
 for(const id of ['c','c-again']){
  const g=await garden(t);assert.equal(g.carded('c',g.card()).code,0);const r=g.carded(id,g.card({red_reason:'external'}));assert.deepEqual([r.code,r.j.status],[0,'word-added'],JSON.stringify(r.j).slice(0,400));
  assert.equal(g.api.readAssignment(g.root,'page').history.find(h=>h.id==='c').questionCard.red_reason,'external');
 }
});

test('accept-result: other checks, CI, reviews or evidence for a revision that was checked',{skip:needBase},async t=>{
 const g=await garden(t),pass={criterion:'All prices',status:'pass',evidence:'file'};
 const check=(checks=[pass],more={},ref='commit 1')=>g.spec('accept-result',{requestId:'page',delivery:{requestId:'page',owner:'Writer',revision:'r1',evidenceRef:ref},checks,...more});
 assert.equal(check([{...pass,status:'fail'}]).j.status,'rework');
 g.rule(()=>check([{...pass,status:'fail'}]),'reused',[['checks: All prices',()=>check()]]);
 const next=await garden(t),again=(checks,more,ref)=>next.spec('accept-result',{requestId:'page',delivery:{requestId:'page',owner:'Writer',revision:'r1',evidenceRef:ref??'commit 1'},checks:checks??[pass],...more});
 assert.equal(again().j.status,'accepted');
 next.rule(()=>again(),'reused',[['checks: All prices',()=>again([{...pass,evidence:'another file'}])],['ci',()=>again(undefined,{ci:'green'})],['reviews',()=>again(undefined,{reviews:[{by:'QA',status:'pass'}]})],['delivery.evidenceRef',()=>again(undefined,{},'commit 2')],
  ['questionCard',()=>again(undefined,{questionCard:{question:'Which one?',options:[],recommendation:{}}})]]);
});

test('accept-comment: the link for a checked result, once more, another one, and an unknown revision',{skip:needBase},async t=>{
 const g=await garden(t),link=(url,revision='r1')=>g.run('accept-comment','--request-id','page','--revision',revision,'--link',url),saved=()=>g.api.readAssignment(g.root,'page').dispositions?.map(d=>d.commentLink);
 const ONE='https://comments.invalid/1',early=g.files();assert.deepEqual([link(ONE).code,g.files()],[1,early],'nothing was checked yet');
 assert.equal(g.spec('accept-result',{requestId:'page',delivery:{requestId:'page',owner:'Writer',revision:'r1',evidenceRef:'commit 1'},checks:[{criterion:'All prices',status:'pass',evidence:'file'}]}).j.status,'accepted');
 const first=link(ONE);assert.deepEqual([first.code,first.j.status],[0,'comment-recorded']);assert.deepEqual(saved(),[ONE]);const kept=g.files();
 const again=link(ONE);assert.deepEqual([again.code,again.j.ok,again.j.writes],[0,true,[]]);
 const other=link('https://comments.invalid/2');assert.deepEqual([other.code,other.j.ok],[1,false]);assert.match(JSON.stringify(other.j),/comments\.invalid\/1/,'the reply names the saved link');
 const unknown=link(ONE,'r2');assert.deepEqual([unknown.code,unknown.j.ok],[1,false]);assert.equal(g.files(),kept,'nothing is saved');
});

test('assignment-escalate, assignment-close and assignment-clear: another receipt or reason',{skip:needBase},async t=>{
 const g=await garden(t);assert.equal(g.carded('c',g.card({red_reason:'external'})).code,0);
 const bindings={attention_mark:{red:'please',clear:'none'}},put=(receipt='R1',more={})=>g.spec('assignment-escalate',{requestId:'page',question:'c',at:at(3),item:'item-1',bindings,receipt:{publisher_receipt:receipt,readback:{item:'item-1',mark:'please'}},...more});
 assert.equal(put().j.status,'escalated-to-human');
 g.rule(()=>put(),'already-escalated',[['receipt',()=>put('R2')],['item',()=>put('R1',{item:'item-2'})],['level',()=>put('R1',{level:'yellow'})]]);
 const close=(more={})=>g.spec('assignment-close',{requestId:'page',question:'c',state:'closed-unanswered',reason:'no longer needed',at:at(4),...more});
 assert.equal(close().j.status,'card-closed');
 g.rule(()=>close({at:at(8)}),'already-closed',[['reason',()=>close({reason:'another'})],['state',()=>close({state:'returned-unexecuted'})]]);
 const clear=(receipt='C1')=>g.spec('assignment-clear',{requestId:'page',question:'c',at:at(5),bindings,receipt:{publisher_receipt:receipt,readback:{item:'item-1',mark:null}}});
 assert.equal(clear().j.status,'mark-cleared');
 g.rule(()=>clear(),'already-cleared',[['receipt',()=>clear('C2')]]);
});

test('assignment-breach: another text under the same ID',{skip:needBase},async t=>{
 const g=await garden(t),breach=(more={})=>g.spec('assignment-breach',{requestId:'page',breach:{id:'b1',at:at(2),evidence:'chat',text:'May I?',neutralQuestion:'Is the page free?',...more}});
 assert.equal(breach().j.status,'taken-over');
 g.rule(()=>breach(),'duplicate-ignored',[['text',()=>breach({text:'Shall I?'})],['evidence',()=>breach({evidence:'mail'})],['neutralQuestion',()=>breach({neutralQuestion:'Is it done?'})]]);
});

test('park: the same question with other options, reason or recommendation',{skip:needBase},async t=>{
 const g=await garden(t),park=(...more)=>g.run('park','Close it?','--unattended','--run-id','night-1','--options','yes,no',...more);
 assert.equal(park().j.status,'parked');
 g.rule(()=>park(),'already-parked',[['why',()=>park('--why','it is old')],['recommendation',()=>park('--recommendation','yes')],['options',()=>g.run('park','Close it?','--unattended','--run-id','night-1','--options','yes,later')]]);
 assert.equal(g.run('park','Close it?','--unattended','--run-id','night-1','--options','later').j.entry.options.length,2,'a caller of its own still finds the entry');
});

test('answers: a new note or receipt with a used number, and two texts for one answer',{skip:needBase},async t=>{
 const g=await garden(t);g.event();
 const full=(more={})=>({text:'Yes.',decided_by:'Gardener',level:'green',basis:'plan',authority_source:'task',reversible:true,how_to_undo:'newer',answered_at:at(3),revision:1,...more});
 const answer=(more={})=>g.spec('assignment-answer',{requestId:'page',question:'q',at:at(3),red_reason:null,cardAnswer:full(),...more});
 const before=g.files(),two=answer({answer:'No.'});assert.deepEqual([two.code,two.j.ok],[1,false]);assert.match(JSON.stringify(two.j),/cardAnswer\.text/);assert.equal(g.files(),before);
 assert.equal(answer({note:'as planned'}).j.status,'answer-relayed');
 g.rule(()=>answer({note:'as planned'}),'duplicate-ignored',[['note',()=>answer({note:'a new thought'})]]);
 assert.equal(answer({note:'a new thought'}).j.next_revision,2);
 const h=await garden(t);h.spec('accept-result',{requestId:'page',delivery:{requestId:'page',owner:'Writer',revision:'r1',evidenceRef:'commit 1'},checks:[{criterion:'All prices',status:'pass',evidence:'file'}],
  questionCard:{question:'Which one?',red_reason:null,options:[{option:'A',consequence:'a'},{option:'B',consequence:'b'}],recommendation:{answer:'A',reason:'r',reversible:true}}});
 const accept=(more={})=>h.spec('accept-answer',{requestId:'page',revision:'r1',at:at(5),answer:full(),...more});
 assert.equal(accept().j.status,'resumed');
 h.rule(()=>accept(),'already-applied',[['humanEscalation',()=>accept({humanEscalation:{item:'i',mark:'m',level:'red',publisher_receipt:'R9',readback:{item:'i',mark:'m'}}})]]);
});

// The advice of a refusal is followed word for word: then the new content is saved and the task still runs.
const refused=(r,advice)=>{assert.deepEqual([r.code,r.j.ok],[1,false],JSON.stringify(r.j).slice(0,400));assert.match(r.j.detail,advice);return r;};
const fine=(r,status)=>{assert.deepEqual([r.code,r.j.status],[0,status],JSON.stringify(r.j).slice(0,500));return r;};
const running=g=>{const state=g.api.assignmentState(g.api.readAssignment(g.root,'page'));assert.equal(state.closed,false);return state;};

test('the advice for a breach: a fuller report of the same one never cancels the task',{skip:needBase},async t=>{
 const g=await garden(t),breach=(more={})=>g.spec('assignment-breach',{requestId:'page',breach:{id:'b1',at:at(2),evidence:'chat',text:'May I?',neutralQuestion:'Is the page free?',...more}});
 fine(breach(),'taken-over');
 const {detail}=refused(breach({text:'May I start now?'}),/first report stays/).j;
 assert.match(detail,/second breach by the same delegate cancels the task/);assert.doesNotMatch(detail,/Send new content under a new/);
 assert.equal(running(g).openQuestion.eventId,'b1:take-over');
});

test('the advice for an event: the question stays in sight and the new content is saved',{skip:needBase},async t=>{
 const g=await garden(t),started=(id,evidence)=>g.spec('assignment-event',{requestId:'page',event:{id,event:'started',requestId:'page',evidence,at:at(1)}});
 fine(started('s1','message 2'),'applied');refused(started('s1','message 5'),/Send new content under a new event ID/);fine(started('s2','message 5'),'applied');
 fine(g.event(),'applied');
 refused(started('s1','message 6'),/question is still open.*first answer question q or close it with assignment-close/);assert.equal(running(g).openQuestion.eventId,'q');
 // Another question: close the first, then a new event ID.
 refused(g.event({question:'May it wait?'}),/close that with assignment-close. Then send this one under a new event ID/);
 const close=(question,more={})=>g.spec('assignment-close',{requestId:'page',question,state:'closed-unanswered',reason:'another takes its place',at:at(3),...more});
 fine(close('q'),'card-closed');refused(started('s1','message 6'),/Send new content under a new event ID/);
 fine(g.event({id:'q2',question:'May it wait?'}),'applied');assert.equal(running(g).openQuestion.question,'May it wait?');
 // A question that has its answer has no close.
 fine(g.spec('assignment-answer',{requestId:'page',question:'q2',at:at(4),red_reason:null,cardAnswer:{text:'Yes.',decided_by:'Gardener',level:'green',basis:'plan',authority_source:'task',reversible:true,how_to_undo:'newer',answered_at:at(4),revision:1}}),'answer-relayed');
 const again=refused(close('q2'),/has its answer/).j;assert.equal(again.reason,'question-answered');assert.doesNotMatch(again.detail,/recorded already/);
 // After a result, a new started event would set the task back.
 fine(g.spec('assignment-event',{requestId:'page',event:{id:'r',event:'result-ready',requestId:'page',evidence:'commit 1',at:at(5),revision:'r1'}}),'applied');
 refused(started('s1','message 7'),/has a result already/);assert.equal(running(g).state,'result-ready');
});

test('the advice for a question card: with a new event ID, request_id and dedup_key it is held',{skip:needBase},async t=>{
 const g=await garden(t),other={question:'Which size?'};fine(g.carded('c',g.card()),'applied');
 for(const id of ['c','c-again'])refused(g.carded(id,g.card(other)),/new request_id and dedup_key/);
 fine(g.spec('assignment-close',{requestId:'page',question:'c',state:'closed-unanswered',reason:'another takes its place',at:at(3)}),'card-closed');
 fine(g.carded('d',g.card({...other,request_id:'page/d',dedup_key:'size'})),'applied');assert.equal(running(g).openQuestion.question,'Which size?');
});

test('the advice for an asking: after the close, a new event ID and request_id ask anew',{skip:needBase},async t=>{
 const g=await garden(t),bindings={attention_mark:{red:'please',clear:'none'}};
 const put=(question,receipt)=>g.spec('assignment-escalate',{requestId:'page',question,at:at(3),item:'item-1',bindings,receipt:{publisher_receipt:receipt,readback:{item:'item-1',mark:'please'}}});
 fine(g.carded('c',g.card({red_reason:'external'})),'applied');fine(put('c','R1'),'escalated-to-human');
 refused(put('c','R2'),/close the question with assignment-close. Then send it with a new event ID, and with a new request_id and dedup_key/);
 fine(g.spec('assignment-close',{requestId:'page',question:'c',state:'closed-unanswered',reason:'asked anew',at:at(4)}),'card-closed');
 fine(g.carded('d',g.card({red_reason:'external',request_id:'page/d',dedup_key:'anew'})),'applied');
 assert.equal(fine(put('d','R2'),'escalated-to-human').j.human_escalation?.publisher_receipt??g.api.getQuestionCard({project:g.root,request_id:'page/d'}).card.human_escalation.publisher_receipt,'R2');
 assert.equal(running(g).openQuestion.eventId,'d');
});

test('the advice for a check: CI that was pending is saved with the next revision, also after an accepted result',{skip:needBase},async t=>{
 const pass={criterion:'All prices',status:'pass',evidence:'file'};
 for(const first of ['pass','fail'])for(const pinned of [true,false]){
  const g=await garden(t),ready=(id,revision)=>g.spec('assignment-event',{requestId:'page',event:{id,event:'result-ready',requestId:'page',evidence:'commit '+revision,at:at(2),revision}});
  const check=(revision,ci,status='pass')=>g.spec('accept-result',{requestId:'page',delivery:{requestId:'page',owner:'Writer',revision},checks:[{...pass,status}],ci});
  if(pinned)fine(ready('r1','r1'),'applied');
  fine(check('r1','pending',first),first==='pass'?'accepted':'rework');
  const {detail}=refused(check('r1','green',first),/The first check stays/).j;
  assert.equal(/request-revision/.test(detail),first==='pass');assert.equal(/result-ready event that has a new event ID/.test(detail),pinned);
  if(first==='pass')fine(g.spec('request-revision',{requestId:'page',reason:'CI has ended',requestedBy:'Gardener',at:at(3)}),'revision-requested');
  if(pinned)fine(ready('r2','r2'),'applied');
  assert.match(JSON.stringify(fine(check('r2','green'),'accepted').j.disposition.ci),/green/);
 }
 const g=await garden(t),ask=ci=>g.spec('accept-result',{requestId:'page',delivery:{requestId:'page',owner:'Writer',revision:'r1'},checks:[pass],ci,questionCard:{question:'Which one?',red_reason:null,options:[{option:'A',consequence:'a'},{option:'B',consequence:'b'}],recommendation:{answer:'A',reason:'r',reversible:true}}});
 fine(ask('pending'),'blocked-decision');refused(ask('green'),/answer the open question of this check with accept-answer \(revision r1\)/);
});

test('an event other than a question, sent twice with its sender and hop, is a repetition',{skip:needBase},async t=>{
 const g=await garden(t),send=()=>g.spec('assignment-event',{requestId:'page',event:{id:'s',event:'started',requestId:'page',evidence:'message 2',at:at(1),sender:'Writer',hop:'up',owner:'Writer'}});
 fine(send(),'applied');g.rule(send,'duplicate-ignored',[]);
 const ask=more=>g.event({sender:'Writer',hop:'up',...more});fine(ask(),'applied');g.rule(ask,'duplicate-ignored',[['sender',()=>ask({sender:'Editor'})]]);
});

test('the advice for a result or a check while a question waits: the question comes first and never gets lost',{skip:needBase},async t=>{
 const RUN='https://ci.invalid/runs/7',fresh=async()=>{
  const g=await garden(t),ready=(id,revision,evidence='commit 1')=>g.spec('assignment-event',{requestId:'page',event:{id,event:'result-ready',requestId:'page',evidence,at:at(2),revision}});
  const check=(revision,ci,status='pass')=>g.spec('accept-result',{requestId:'page',delivery:{requestId:'page',owner:'Writer',revision},checks:[{criterion:'All prices',status,evidence:'file'}],ci});
  const answer=()=>g.spec('assignment-answer',{requestId:'page',question:'q',at:at(4),red_reason:null,answer:'Yes.',answeredBy:'Gardener'});
  return {...g,ready,check,answer};
 };
 const g=await fresh();fine(g.ready('r1','c1'),'applied');fine(g.check('c1','pending','fail'),'rework');fine(g.event(),'applied');
 const first=/first answer question q or close it with assignment-close\. Only then/;
 refused(g.check('c1','green'),/To save another one: answer question q or close it with assignment-close; then record the result/);
 refused(g.ready('r1','c1','commit 1, CI green'),first);refused(g.ready('r2','c1','commit 1, CI green'),first);
 assert.equal(running(g).openQuestion.eventId,'q');
 fine(g.answer(),'answer-relayed');
 const {detail}=refused(g.ready('r2','c1','commit 1, CI green'),/the link to its run as the revision/).j;assert.doesNotMatch(detail,/question/);
 fine(g.ready('r2',RUN,'commit 1, CI green'),'applied');fine(g.check(RUN,'green'),'accepted');
 // A question that was hidden before is named too, and also when the task has to be opened again.
 const h=await fresh();fine(h.event(),'applied');fine(h.ready('r1','c1'),'applied');fine(h.check('c1','pending'),'accepted');
 refused(h.check('c1','green'),/request-revision; then answer question q or close it with assignment-close; then record/);
});

test('the advice for a task that was cancelled or is blocked without a question',{skip:needBase},async t=>{
 const g=await garden(t),send=(id,event,evidence)=>g.spec('assignment-event',{requestId:'page',event:{id,event,requestId:'page',evidence,at:at(3)}});
 fine(send('s','started','message 2'),'applied');fine(send('b','blocked','message 3'),'applied');
 assert.doesNotMatch(refused(send('s','started','message 4'),/first answer b with assignment-answer\. Only then/).j.detail,/assignment-close/);
 assert.doesNotMatch(refused(g.event({id:'b'}),/takes the place of the first/).j.detail,/assignment-close/);
 fine(g.event({id:'b2'}),'applied');assert.equal(running(g).openQuestion.eventId,'b2');
 fine(g.spec('assignment-answer',{requestId:'page',question:'b2',at:at(4),red_reason:null,answer:'Yes.',answeredBy:'Gardener'}),'answer-relayed');
 const check=ci=>g.spec('accept-result',{requestId:'page',delivery:{requestId:'page',owner:'Writer',revision:'r1'},checks:[{criterion:'All prices',status:'pass',evidence:'file'}],ci});
 fine(check('pending'),'accepted');fine(g.spec('request-revision',{requestId:'page',reason:'a gap',requestedBy:'Gardener',at:at(5)}),'revision-requested');
 fine(send('end','cancelled','message 9'),'applied');
 for(const r of [check('green'),send('s','started','message 10')])assert.doesNotMatch(refused(r,/the task was cancelled/).j.detail,/request-revision/);
});
