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
 const card=(more={})=>({...api.wrapV1Question(api.readAssignment(root,'page'),{id:'c',question:'Which colour?',evidence:'message 3',sources_checked:SOURCES}),...more});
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
 const changed={question:'Which size?'},more=[['questionCard.question',g.card(changed)],['questionCard.recommendation',g.card({recommendation:{answer:'blue',reason:'new'}})],['questionCard.red_reason',g.card({red_reason:'external'})]];
 g.rule(()=>g.carded('c',card),'duplicate-ignored',more.map(([d,c])=>[d,()=>g.carded('c',c)]));
 g.rule(()=>g.carded('c-again',card),'replay',more.map(([d,c])=>[d,()=>g.carded('c-again',c)]));
 // An answer that arrived meanwhile makes the same question no other one.
 assert.equal(g.spec('assignment-answer',{requestId:'page',question:'c',at:at(3),cardAnswer:{text:'Blue.',decided_by:'Gardener',level:'green',basis:'plan',authority_source:'task',reversible:true,how_to_undo:'repaint',answered_at:at(3),revision:1}}).code,0);
 g.rule(()=>g.carded('c',card),'duplicate-ignored',[['questionCard.question',()=>g.carded('c',g.card(changed))]]);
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
 const answer=(more={})=>g.spec('assignment-answer',{requestId:'page',question:'q',at:at(3),cardAnswer:full(),...more});
 const before=g.files(),two=answer({answer:'No.'});assert.deepEqual([two.code,two.j.ok],[1,false]);assert.match(JSON.stringify(two.j),/cardAnswer\.text/);assert.equal(g.files(),before);
 assert.equal(answer({note:'as planned'}).j.status,'answer-relayed');
 g.rule(()=>answer({note:'as planned'}),'duplicate-ignored',[['note',()=>answer({note:'a new thought'})]]);
 assert.equal(answer({note:'a new thought'}).j.next_revision,2);
 const h=await garden(t);h.spec('accept-result',{requestId:'page',delivery:{requestId:'page',owner:'Writer',revision:'r1',evidenceRef:'commit 1'},checks:[{criterion:'All prices',status:'pass',evidence:'file'}],
  questionCard:{question:'Which one?',options:[{option:'A',consequence:'a'},{option:'B',consequence:'b'}],recommendation:{answer:'A',reason:'r',reversible:true}}});
 const accept=(more={})=>h.spec('accept-answer',{requestId:'page',revision:'r1',at:at(5),answer:full(),...more});
 assert.equal(accept().j.status,'resumed');
 h.rule(()=>accept(),'already-applied',[['humanEscalation',()=>accept({humanEscalation:{item:'i',mark:'m',level:'red',publisher_receipt:'R9',readback:{item:'i',mark:'m'}}})]]);
});
