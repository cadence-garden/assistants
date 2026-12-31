'use strict';
// "Only the person answers" holds for every command that can save an answer and for every place where the
// mark can stand. Each pair is tried. A command that this file does not know makes it fail.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {spawnSync}=require('node:child_process');
let hasBase=true;try{require.resolve('@cadence-garden/assistant-base/package.json');}catch{hasBase=false;}
const needBase=!hasBase&&!process.env.CADENCE_REQUIRE_BASE&&'Assistant Base is not installed here';
const at=m=>`2026-01-01T00:${String(m).padStart(2,'0')}:00Z`,bin=path.resolve(__dirname,'../bin/cadence-gardener.mjs');
const sources=[{source:'handoff',state:'read',finding:'silent'}];
const byGardener={text:'Yes.',decided_by:'Gardener',level:'green',basis:'none',authority_source:'none',reversible:false,how_to_undo:'none',answered_at:at(9),revision:1};
const byPerson={...byGardener,text:'Yes, today.',reading:'Publish today.',decided_by:'the person',level:'red'};

// main: a/q. linked: b/b1, linked to it. Each has a second copy of its card in the ledger of an area owner.
async function garden(t){
 const project=fs.mkdtempSync(path.join(os.tmpdir(),'person-every-'));t.after(()=>fs.rmSync(project,{recursive:true,force:true}));
 const api=await import('../lib/assignment.mjs'),{historyBinding}=await import('../lib/delegation-unit.mjs');
 const task=(requestId,caller='Gardener',correlationId=requestId)=>{
  const r=api.delegateTask({project,ticket:{requestId,correlationId,caller,outcome:'Write the page',criteria:['Done'],scope:'docs/',authority:'Write docs/',returnRoute:'chat/lead',recipient:'Writer',parentAddress:'chat/lead',chainOfCommand:api.CHAIN_OF_COMMAND}});assert.equal(r.ok,true,JSON.stringify(r).slice(0,300));
  assert.equal(api.confirmQueued({project,requestId,receiver:'Writer',assignment:'chat/'+requestId,confirmedAt:at(0),evidence:'message 1'}).ok,true);};
 const card=(requestId,id,extra={})=>{const {answer,matter_item,...c}=api.wrapV1Question(api.readAssignment(project,requestId),{id,question:`May ${id} be published?`,evidence:'message 2',sources_checked:sources});
  return {...c,origin:{...c.origin,item:'the-page'},area:'docs/',red_reason:null,dedup_key:'key-'+id,stub_if_unanswered:'Publish it',holding:{...c.holding,answer_by:at(5)},...extra};};
 const event=(requestId,id,m,questionCard,more={})=>api.recordEvent({project,requestId,event:{id,event:'blocked',requestId,evidence:'message 2',at:at(m),questionCard,...more}});
 // Straight into the file: also what an older version may have left behind.
 const change=(requestId,edit)=>{const r=api.readAssignment(project,requestId);edit(r);r.historyBinding=historyBinding(r);fs.writeFileSync(path.join(project,api.recordPath(requestId)),JSON.stringify(r,null,2)+'\n');};
 const cardOf=(r,id)=>r.history.find(h=>h.id===id).questionCard,link={linkTo:{request_id:'a/q',reason:'the same matter'}};
 const g={api,project,task,card,event,change,cardOf,link};
 for(const id of ['a','b','c'])task(id);task('da','Docs','a');task('db','Docs','b');
 assert.equal(event('a','q',1,card('a','q')).status,'applied');assert.equal(event('b','b1',2,card('b','b1'),link).status,'linked');
 for(const [from,id,to] of [['a','q','da'],['b','b1','db']]){
  const hop=api.forwardAreaHop({project,requestId:from,question:id,owner:'Docs',at:at(3)});assert.equal(hop.status,'area-hop');
  const r=api.recordEvent({project,requestId:to,event:{...hop.handoff.event,id,requestId:to,evidence:'message 3',at:at(3)}});assert.equal(r.status,'applied',JSON.stringify(r).slice(0,300));
 }
 g.answers=()=>['a','b','c','da','db'].flatMap(id=>{const r=api.readAssignment(project,id);return [...r.history.filter(h=>['answer','answer-revision'].includes(h.kind)).map(h=>`${id}/${h.question}: ${h.answer}`),...[...r.history,...r.dispositions??[]].filter(e=>e.questionCard?.answer).map(e=>`card ${e.questionCard.request_id} in ${id}: ${e.questionCard.answer.text}`)];}).sort();
 return g;
}
const PLACES={
 'the first card':['a','q'],'the linked card':['b','b1'],'the copy of the first card in an area':['da','q'],'the copy of the linked card in an area':['db','b1']};
const mark=(g,place)=>{const [task,id]=PLACES[place];g.change(task,r=>{g.cardOf(r,id).red_reason='external';});};
const answer=(g,requestId,question,more)=>g.api.relayAnswer({project:g.project,requestId,question,at:at(9),...more});
const short={answer:'Yes.',answeredBy:'Gardener'};
const disposition=(g,extra={})=>g.change('c',r=>{(r.dispositions??=[]).push({revision:'r1',decision:'blocked-decision',at:at(4),held:true,cardOutcome:'open',questionCard:{...g.card('c','c1'),...extra},linkedTo:{requestId:'a',eventId:'q',request_id:'a/q',linked_by_judgement:true,reason:'the same matter'}});});
const {acceptAnswer,resolve,wayAnswer}={
 acceptAnswer:async(g,more={})=>(await import('../lib/acceptance.mjs')).answerAcceptanceQuestion({project:g.project,requestId:'c',revision:'r1',at:at(9),answer:byGardener,...more}),
 resolve:async(g,requestId,question)=>(await import('../lib/question-resolve.mjs')).resolveQuestion({project:g.project,requestId,question,at:at(9),found:{source:'file',where:'notes.md',value:'yes'},env:{}}),
 wayAnswer:g=>{fs.writeFileSync(path.join(g.project,'form.json'),JSON.stringify({kind:'answer',requestId:'a',question:'q',words:'Yes.',reading:'Yes.',how_to_undo:null}));
  return spawnSync(process.execPath,[bin,'way','form.json'],{cwd:g.project,encoding:'utf8'}).stdout;}};
// Every way that saves an answer, under the command that brings it. `before` prepares it, ahead of the mark.
const WAYS={
 'assignment-answer':{
  'short, to the first':{run:g=>answer(g,'a','q',short)},
  'short, to the linked':{run:g=>answer(g,'b','b1',short)},
  'full, to the first':{run:g=>answer(g,'a','q',{cardAnswer:byGardener})},
  'an answered card from above':{run:g=>answer(g,'a','q',{questionCard:{...g.card('a','q'),answer:byGardener}})}},
 'question-resolve':{'to the first':{run:g=>resolve(g,'a','q')},'to the linked':{run:g=>resolve(g,'b','b1'),refusedAnyway:true}},
 'assignment-stub':{
  'of the first':{run:g=>g.api.resumeOnStub({project:g.project,requestId:'a',question:'q',at:at(9)})},
  'of the linked':{run:g=>g.api.resumeOnStub({project:g.project,requestId:'b',question:'b1',at:at(9)})}},
 'assignment-event':{
  'a linked question that brings its answer':{run:g=>g.event('c','c1',8,g.card('c','c1',{answer:byGardener}),g.link)},
  'a question that takes over an earlier answer':{before:g=>assert.equal(answer(g,'a','q',{cardAnswer:byGardener}).ok,true),run:g=>g.event('c','c1',8,g.card('c','c1',{question:'May q be published?',dedup_key:'key-q'}))}},
 'accept-answer':{'to a question of a check':{before:g=>disposition(g),run:g=>acceptAnswer(g)}},
 way:{'to the first':{run:wayAnswer}}};
// These save no answer. A new command belongs here or above, with a look at which of both is true.
const NO_ANSWER=['bridge','create-garden','prepare','suggest','doctor','hooks','guard','interpret-check','plant-state','bootstrap','discover','children','delegate','delegate-task','preferences','garden-preferences','delegate-confirm','assignment-area-hop','assignment-escalate','assignment-replace','assignment-close','assignment-clear','question-card','question-cards','findings','assignment-state','accept-result','accept-comment','request-revision','route','skills','status','conduct','park','parked','updates','migrate','helper','role','roles','import-workspace','output-preflight','mirror-preflight','mode','usage-guard'];
// Goes through the event of a question.
const LIKE={'assignment-breach':'assignment-event'};

test('every command is known here, and only one place writes the records',{skip:needBase},()=>{
 const said=JSON.parse(spawnSync(process.execPath,[bin,'help'],{encoding:'utf8',cwd:os.tmpdir()}).stdout).error,commands=/^Commands: (.*?); extension commands/.exec(said)[1].split(', ');
 assert.deepEqual([...commands].sort(),[...Object.keys(WAYS),...NO_ANSWER,...Object.keys(LIKE)].sort());
 const lib=path.resolve(__dirname,'../lib'),writers=fs.readdirSync(lib).filter(f=>f.endsWith('.mjs')).flatMap(f=>fs.readFileSync(path.join(lib,f),'utf8').split('\n').filter(l=>/writeFileSync|renameSync/.test(l)&&/recordPath|historyBinding|JSON\.stringify\(record,/.test(l)).map(()=>f));
 assert.deepEqual(writers,['assignment.mjs']);
});

for(const [command,ways] of Object.entries(WAYS))for(const [name,way] of Object.entries(ways))test(`${command}, ${name}: saves without a mark, and nothing with one, wherever it stands`,{skip:needBase},async t=>{
 const free=await garden(t);way.before?.(free);const none=free.answers();await way.run(free);
 if(!way.refusedAnyway)assert.notDeepEqual(free.answers(),none,'without a mark this way saves an answer');
 for(const place of Object.keys(PLACES)){
  const g=await garden(t);way.before?.(g);mark(g,place);const before=g.answers(),r=await way.run(g);
  assert.deepEqual(g.answers(),before,`${place}: ${JSON.stringify(r).slice(0,300)}`);
 }
});

test('a mark that only the card from above carries counts too',{skip:needBase},async t=>{
 for(const [name,run,before] of [
  ['full',g=>answer(g,'a','q',{questionCard:{...g.card('a','q'),red_reason:'external',answer:byGardener}})],
  ['short',g=>answer(g,'a','q',{...short,questionCard:{...g.card('a','q'),red_reason:'external'}})],
  ['accept-answer',g=>acceptAnswer(g,{questionCard:{...g.card('c','c1'),red_reason:'external'}}),disposition]]){
  const g=await garden(t);before?.(g);const was=g.answers(),r=await run(g);
  assert.deepEqual([r.ok,r.reason],[false,'red-item-needs-human-escalation'],name);assert.deepEqual(g.answers(),was,name);
 }
});

test('the writer alone refuses it too, and saves nothing of what came with it',{skip:needBase},async t=>{
 for(const place of Object.keys(PLACES))for(const [task,id] of [['a','q'],['b','b1']])for(const form of ['short','full']){
  const g=await garden(t);mark(g,place);const before=g.answers(),record=g.api.readAssignment(g.project,task),other=g.api.readAssignment(g.project,'c');
  other.history.push({id:'x',event:'started',requestId:'c',at:at(8),evidence:'message 8'});
  const entry=record.history.find(h=>h.id===id);if(form==='short')entry.answeredV1=true;else entry.questionCard.answer=byGardener;
  record.history.push({id:id+':answer',kind:'answer',requestId:task,question:id,answer:'Yes.',answeredBy:'Gardener',at:at(9),...(form==='full'?{revision:1}:{})});
  assert.throws(()=>g.api.saveAssignments(g.project,[other,record]),{code:'PERSON_NOT_ASKED'},`${place}, ${task}, ${form}`);
  // Nor by taking the mark away in the same step, which is a reason of its own.
  const own=entry.questionCard.red_reason!==null;delete entry.questionCard.red_reason;
  assert.throws(()=>g.api.saveAssignments(g.project,[other,record]),{code:own?'MARK_GONE':'PERSON_NOT_ASKED'},`${place}, ${task}, ${form}, without the mark`);
  assert.deepEqual(g.answers(),before);assert.equal(g.api.readAssignment(g.project,'c').history.some(h=>h.id==='x'),false);
 }
});

for(const closed of [false,true])test(`the refusal names a way, and the way ends with the words of the person for each question${closed?', also when the linked question was closed':''}`,{skip:needBase},async t=>{
 for(const [place,[task,id]] of Object.entries(PLACES)){
  if(closed&&!place.includes('linked'))continue;
  const g=await garden(t);mark(g,place);
  if(closed)assert.equal(g.api.closeQuestionCard({project:g.project,requestId:'b',question:'b1',state:'closed-unanswered',reason:'not needed',at:at(7)}).ok,true);
  if(closed)assert.equal(answer(g,'a','q',short).reason,'red-item-needs-human-escalation');
  const open=requestId=>Boolean(g.api.assignmentState(g.api.readAssignment(g.project,requestId)).openQuestion);
  const questions=closed?[['a','q']]:[['a','q'],['b','b1']];
  for(const [n,[own,question]] of questions.entries()){
   const refused=answer(g,own,question,{cardAnswer:byGardener});assert.equal(refused.reason,'red-item-needs-human-escalation',`${place}, ${own}`);assert.match(refused.detail,/assignment-escalate/,place);
   // The person is asked where the mark stands, if that is a copy of this question, else at the question itself.
   const [askTask,askId]=id===question?[task,id]:[own,question];
   const asked=g.api.escalateToHuman({project:g.project,requestId:askTask,question:askId,at:at(8),askedInChat:'May it be published?'});assert.equal(asked.status,'asked-in-chat',`${place}, ${own}: ${JSON.stringify(asked).slice(0,300)}`);
   assert.equal(answer(g,own,question,{cardAnswer:byGardener}).ok,false,place);
   const r=answer(g,own,question,{cardAnswer:byPerson});assert.equal(r.status,'answer-relayed',`${place}, ${own}: ${JSON.stringify(r).slice(0,300)}`);
   assert.equal(open(own),false,place);if(!closed&&n===0)assert.equal(open('b'),true,`${place}: the other question is still open`);
  }
 }
});
