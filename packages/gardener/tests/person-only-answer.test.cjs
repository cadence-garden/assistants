'use strict';
// Cards with red_reason belong to the person. Each command that can record an answer is tried on them
// here, first one by one, then in random order, and at the end the writer of the records itself.
const test=require('node:test'),assert=require('node:assert'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
let hasBase=true;try{require.resolve('@cadence-garden/assistant-base/package.json');}catch{hasBase=false;}
const needBase=!hasBase&&!process.env.CADENCE_REQUIRE_BASE&&'Assistant Base is not installed here';
const at=m=>`2026-01-01T00:${String(m).padStart(2,'0')}:00Z`;
const sources=[{source:'handoff',state:'read',finding:'names no such permission'}];

async function garden(t,ids=['a'],parent,more={}){
 const project=fs.mkdtempSync(path.join(os.tmpdir(),'person-only-'));t.after(()=>fs.rmSync(project,{recursive:true,force:true}));
 const api=await import('../lib/assignment.mjs'),{resolveQuestion,intakeEvent}=await import('../lib/question-resolve.mjs');
 for(const requestId of ids){
  const ticket={requestId,correlationId:requestId,caller:'Gardener',outcome:'Write the price page',criteria:['All prices'],scope:'docs/',authority:'Write docs/price.md',returnRoute:'chat/lead',recipient:'Writer',parentAddress:'chat/lead',chainOfCommand:api.CHAIN_OF_COMMAND,...(parent?{parent}:{}),...more[requestId]};
  const handed=api.delegateTask({project,ticket});assert.equal(handed.ok,true,JSON.stringify(handed).slice(0,400));
  const confirmed=api.confirmQueued({project,requestId,receiver:'Writer',assignment:'chat/writer-'+requestId,confirmedAt:at(0),evidence:'message 1'});
  assert.equal(confirmed.ok,true,JSON.stringify(confirmed).slice(0,400));
 }
 // Every asker names the same page, so the same words are the same matter. `item` names another one.
 const card=(requestId,id,red,{item='price-page',...extra}={})=>{
  const {answer,matter_item,...c}=api.wrapV1Question({requestId,correlationId:requestId,ticket:{caller:'Gardener',outcome:'Write the price page',scope:'docs/'},confirmation:{receiver:'Writer',assignment:'chat/writer-'+requestId}},
   {id,question:'May the page be published today?',evidence:'message 2',sources_checked:sources});
  return {...c,origin:{...c.origin,item},dedup_key:'one-key',red_reason:red?'external':null,...extra};
 };
 const ask=(requestId,id,m,questionCard,extra={})=>intakeEvent({project,requestId,event:{id,event:'blocked',requestId,evidence:'message 2',at:at(m),questionCard,...extra},env:{}});
 const plain=(requestId,question,m)=>api.relayAnswer({project,requestId,question,answer:'Yes.',answeredBy:'Gardener',at:at(m)});
 const full=(requestId,question,m,more={})=>api.relayAnswer({project,requestId,question,at:at(m),cardAnswer:{text:'Yes.',decided_by:'Gardener',level:'green',basis:'none',authority_source:'none',reversible:false,how_to_undo:'none',answered_at:at(m),revision:1},...more});
 const person=(requestId,question,m,more={})=>api.relayAnswer({project,requestId,question,at:at(m),cardAnswer:{...words(m),...more}});
 const escalate=(requestId,question,m)=>api.escalateToHuman({project,requestId,question,at:at(m),item:'item-1',bindings:{attention_mark:{red:'person'}},receipt:{publisher_receipt:'receipt-1',readback:{item:'item-1',mark:'person'}}});
 const open=requestId=>Boolean(api.trackedState({project,requestId}).openQuestion);
 const saved=()=>fs.readdirSync(project,{recursive:true}).filter(f=>f.endsWith('.json')).sort().map(f=>fs.readFileSync(path.join(project,f),'utf8')).join('\n');
 return {api,project,card,ask,plain,full,person,escalate,open,saved,resolveQuestion};
}
const asked=r=>assert.equal(r.ok,true,JSON.stringify(r).slice(0,400));
const refused=(g,call)=>{
 const before=g.saved(),r=call();
 assert.equal(r.ok,false,JSON.stringify(r).slice(0,300));assert.equal(r.reason,'red-item-needs-human-escalation');
 assert.equal(g.saved(),before,'nothing is written');
};

for(const form of ['plain','full'])test(`the ${form} form is refused until the person was asked, and then takes only their own answer`,{skip:needBase},async t=>{
 const g=await garden(t);asked(g.ask('a','q',1,g.card('a','q',true)));
 refused(g,()=>g[form]('a','q',2));refused(g,()=>g.person('a','q',2));assert.equal(g.open('a'),true);
 assert.equal(g.escalate('a','q',3).status,'escalated-to-human');
 // The slip between the question and the reply: the Gardener in its own name, or an answer from before.
 refused(g,()=>g[form]('a','q',4));refused(g,()=>g.person('a','q',2));
 for(const lacks of [{decided_by:'Gardener'},{level:'green'},{reading:undefined},{answered_at:'2026-01-01'}])refused(g,()=>g.person('a','q',5,lacks));
 assert.deepEqual(g.person('a','q',5,{text:undefined}).missing,['answer']);
 assert.equal(g.person('a','q',5).status,'answer-relayed');assert.equal(g.open('a'),false);
 // Nor does a second revision come from anybody else.
 refused(g,()=>g.api.relayAnswer({project:g.project,requestId:'a',question:'q',at:at(6),cardAnswer:words(6,{decided_by:'Gardener',text:'Yes.',revision:2,supersedes:'1'})}));
 assert.equal(g.person('a','q',7,{revision:2,supersedes:'1',text:'Yes, today.'}).status,'answer-replaced');assert.equal(cardOf(g,'a').answer.text,'Yes, today.');
});

test('an ordinary question takes both forms as before',{skip:needBase},async t=>{
 const g=await garden(t,['a','b']);
 asked(g.ask('a','q',1,g.card('a','q',false)));assert.equal(g.plain('a','q',2).status,'answer-relayed');
 asked(g.ask('b','q',3,g.card('b','q',false,{dedup_key:'other'})));assert.equal(g.full('b','q',4).status,'answer-relayed');
});

test('an answer found in the sources does not settle it',{skip:needBase},async t=>{
 const g=await garden(t);asked(g.ask('a','q',1,g.card('a','q',true)));
 refused(g,()=>g.resolveQuestion({project:g.project,requestId:'a',question:'q',at:at(2),found:{source:'file',where:'notes.md',value:'yes'},env:{}}));
});

test('it does not take the answer of an ordinary question with the same key',{skip:needBase},async t=>{
 const g=await garden(t,['a','b']);asked(g.ask('a','q',1,g.card('a','q',false)));
 asked(g.ask('b','q',2,g.card('b','q',true,{item:'shop'})));
 assert.equal(g.full('a','q',3,{other_matter:['b/q']}).ok,true);assert.equal(g.open('b'),true,'the question for the person stays open');
 refused(g,()=>g.plain('b','q',4));
 assert.equal(g.escalate('b','q',5).status,'escalated-to-human');assert.equal(g.person('b','q',6).status,'answer-relayed');
});

test('it is not linked by judgement to an ordinary question',{skip:needBase},async t=>{
 const g=await garden(t,['a','b']);const first=g.card('a','q',false);asked(g.ask('a','q',1,first));
 const event=()=>g.ask('b','q',2,g.card('b','q',true,{dedup_key:'other'}),{linkTo:{request_id:first.request_id,reason:'the same matter'}});
 refused(g,event);
});

test('two questions for the person are not linked, and each needs its own asking and gets its own answer',{skip:needBase},async t=>{
 const g=await garden(t,['a','b']);asked(g.ask('a','q',1,g.card('a','q',true)));
 assert.equal(g.ask('b','q',2,g.card('b','q',true)).status,'applied');
 refused(g,()=>g.plain('b','q',3));refused(g,()=>g.full('a','q',3));
 assert.equal(g.escalate('a','q',4).status,'escalated-to-human');refused(g,()=>g.person('b','q',5));
 assert.equal(g.person('a','q',5).status,'answer-relayed');assert.equal(g.open('b'),true);refused(g,()=>g.person('b','q',6));
 assert.equal(g.escalate('b','q',7).status,'escalated-to-human');assert.equal(g.person('b','q',8).status,'answer-relayed');assert.equal(g.open('b'),false);
});

test('an earlier ordinary answer is not reused for it',{skip:needBase},async t=>{
 const g=await garden(t,['a','b']);asked(g.ask('a','q',1,g.card('a','q',false)));assert.equal(g.full('a','q',2).ok,true);
 const r=g.ask('b','q',3,g.card('b','q',true));asked(r);assert.notEqual(r.status,'answer-reused');assert.equal(g.open('b'),true);
});

test('an answer that came along with an earlier one, or was given before the check existed, is not reused',{skip:needBase},async t=>{
 const g=await garden(t,['a','b']);
 asked(g.ask('a','q',1,g.card('a','q',true,{answer:{text:'Yes.',decided_by:'Writer',level:'green',basis:'none',authority_source:'none',reversible:false,how_to_undo:'none',answered_at:at(0),revision:1}})));
 const r=g.ask('b','q',2,g.card('b','q',true));asked(r);assert.notEqual(r.status,'answer-reused');assert.equal(g.open('b'),true);
});

test('an answer that an older version saved is not reused, whether a Gardener gave it in its own name or the person',{skip:needBase},async t=>{
 for(const own of [true,false]){
  const g=await garden(t,['a','b']);asked(g.ask('a','q',1,g.card('a','q',true)));g.escalate('a','q',2);
  const old=g.api.readAssignment(g.project,'a');old.history.find(h=>h.id==='q').questionCard.answer=words(3,own?{decided_by:'Gardener'}:{});
  old.history.push({id:'q:answer:1',kind:'answer',requestId:'a',question:'q',answer:words(3).text,answeredBy:own?'Gardener':'the person',revision:1,at:at(3)});
  old.historyBinding=(await import('../lib/delegation-unit.mjs')).historyBinding(old);
  fs.writeFileSync(path.join(g.project,g.api.recordPath('a')),JSON.stringify(old,null,2)+'\n');
  const r=g.ask('b','q',4,g.card('b','q',true));asked(r);assert.equal(r.status,'applied');assert.equal(g.open('b'),true);
 }
});

test('no stub takes its place when the time is over',{skip:needBase},async t=>{
 const g=await garden(t);const c=g.card('a','q',true,{stub_if_unanswered:'Publish it'});c.holding={...c.holding,answer_by:at(5)};
 asked(g.ask('a','q',1,c));const r=g.api.resumeOnStub({project:g.project,requestId:'a',question:'q',at:at(9)});
 assert.equal(r.status,'held');assert.equal(g.open('a'),true);
});

test('the asker cannot bring the receipt along',{skip:needBase},async t=>{
 const g=await garden(t);
 asked(g.ask('a','q',1,g.card('a','q',true,{human_escalation:{item:'x',level:'red',mark:'person',publisher_receipt:'made-up',raised_at:at(0)}})));
 refused(g,()=>g.plain('a','q',2));refused(g,()=>g.full('a','q',2));
});

test('a receipt or a record of the chat on a handed-in card counts only below another Gardener',{skip:needBase},async t=>{
 const said={text:'Yes, today.',reading:'Publish today.',decided_by:'the person',level:'red',basis:'asked',authority_source:'the person',reversible:false,how_to_undo:'none',answered_at:at(5),revision:1};
 for(const proof of [{human_escalation:{item:'x',level:'red',mark:'person',publisher_receipt:'made-up',raised_at:at(2)}},{asked_in_chat:{words:'May it?',at:at(2)}}]){
  const answer=g=>{const c=g.card('a','q',true,proof);return g.api.relayAnswer({project:g.project,requestId:'a',question:'q',at:at(6),questionCard:{...c,answer:said}});};
  const top=await garden(t);asked(top.ask('a','q',1,top.card('a','q',true)));refused(top,()=>answer(top));
  const below=await garden(t,['a'],{requestId:'all',link:'chat/top'});asked(below.ask('a','q',1,below.card('a','q',true)));
  assert.equal(answer(below).status,'answer-relayed',JSON.stringify(proof));
 }
});

test('asked in the chat: the words of the person go to the question they were asked, whatever stands beside them, and to no other',{skip:needBase},async t=>{
 const g=await garden(t,['a','b']);asked(g.ask('a','q',1,g.card('a','q',true)));assert.equal(g.ask('b','q',2,g.card('b','q',true)).status,'applied');
 const blocked=g.api.escalateToHuman({project:g.project,requestId:'a',question:'q',at:at(3)});
 assert.equal(blocked.status,'blocked');assert.match(blocked.next,/askedInChat/);
 assert.equal(g.api.escalateToHuman({project:g.project,requestId:'a',question:'q',at:at(4),askedInChat:'May the page go out?'}).status,'asked-in-chat');
 const send=more=>g.api.relayAnswer({project:g.project,requestId:'a',question:'q',at:at(6),answeredBy:'Gardener',...more,
  cardAnswer:{text:'Yes, today. ',reading:'Publish today.',decided_by:'the person',level:'red',basis:'asked',authority_source:'the person',reversible:false,how_to_undo:'none',answered_at:at(5),revision:1}});
 const before=g.saved();assert.equal(send({answer:'Do as you like.'}).ok,false,'two texts for one answer');assert.equal(g.saved(),before);
 const r=send();
 assert.equal(r.status,'answer-relayed',JSON.stringify(r).slice(0,300));assert.equal(r.relay.answer,'Yes, today. ');
 assert.deepEqual(r.linked??[],[]);assert.equal(g.open('b'),true);
 assert.doesNotMatch(g.saved(),/Do as you like/);
});

test('a record of the chat that comes along with a question does not count',{skip:needBase},async t=>{
 const g=await garden(t);asked(g.ask('a','q',1,g.card('a','q',true,{asked_in_chat:{words:'May it?',at:at(0)}})));
 refused(g,()=>g.full('a','q',2));
});

// Marks a card the way a deployment with both marks does; `level` says what the person got.
const mark=(g,requestId,m,level)=>g.api.escalateToHuman({project:g.project,requestId,question:'q',at:at(m),level,item:'item-'+requestId,bindings:{attention_mark:{red:'person',yellow:'notice'}},
 receipt:{publisher_receipt:'receipt-'+requestId,readback:{item:'item-'+requestId,mark:level==='red'?'person':'notice'}}});
const words=(m,more={})=>({text:'No, wait until Monday.',reading:'Publish on Monday.',decided_by:'the person',level:'red',basis:'asked',authority_source:'the person',reversible:false,how_to_undo:'none',answered_at:at(m),revision:1,...more});
const put=(g,requestId,m)=>assert.equal(g.api.escalateToHuman({project:g.project,requestId,question:'q',at:at(m),askedInChat:'May it go out?'}).status,'asked-in-chat');
const cardOf=(g,requestId)=>g.api.readAssignment(g.project,requestId).history.find(h=>h.id==='q').questionCard;

// A link by judgement as an older version saved it.
const oldLink=async(g,from,to)=>{
 const old=g.api.readAssignment(g.project,from);
 old.history.find(h=>h.id==='q').linkedTo={requestId:to,eventId:'q',request_id:cardOf(g,to).request_id,linked_by_judgement:true,reason:'the same'};
 old.historyBinding=(await import('../lib/delegation-unit.mjs')).historyBinding(old);
 fs.writeFileSync(path.join(g.project,g.api.recordPath(from)),JSON.stringify(old,null,2)+'\n');
};
test('the receipt of an ordinary card that an older version linked to it does not count',{skip:needBase},async t=>{
 const g=await garden(t,['a','b']);asked(g.ask('a','q',1,g.card('a','q',true)));
 asked(g.ask('b','q',2,g.card('b','q',false,{item:'shop',dedup_key:'other',question:'May the shop open today?'})));await oldLink(g,'b','a');
 for(const level of ['yellow','red']){assert.equal(mark(g,'b',3,level).status,'escalated-to-human');refused(g,()=>g.full('a','q',4));refused(g,()=>g.plain('a','q',4));refused(g,()=>g.person('a','q',4));}
});

test('a receipt on another card of the matter does not count, and the words of the answer are kept on its own',{skip:needBase},async t=>{
 const g=await garden(t,['a','b']);asked(g.ask('a','q',1,g.card('a','q',true)));asked(g.ask('b','q',2,g.card('b','q',true)));
 assert.equal(mark(g,'b',3,'red').status,'escalated-to-human');
 const {text,...without}=words(5),send=(requestId,cardAnswer)=>g.api.relayAnswer({project:g.project,requestId,question:'q',at:at(5),answer:text,answeredBy:'the person',cardAnswer});
 refused(g,()=>send('a',{...without,text}));refused(g,()=>send('b',without));const r=send('b',{...without,text});
 assert.equal(r.status,'answer-relayed',JSON.stringify(r).slice(0,300));assert.equal(r.relay.answer,text);assert.equal(cardOf(g,'b').answer.text,text);
 assert.equal(cardOf(g,'a').answer,undefined);assert.equal(g.open('a'),true);
});

test('neither an answer that the person only got a notice of nor one that they gave to another question is taken again',{skip:needBase},async t=>{
 const g=await garden(t,['a','b','c']);asked(g.ask('a','q',1,g.card('a','q',false)));
 assert.equal(g.api.relayAnswer({project:g.project,requestId:'a',question:'q',at:at(2),cardAnswer:words(2,{decided_by:'Gardener',level:'yellow',reversible:true,how_to_undo:'take it down'})}).ok,true);
 assert.equal(mark(g,'a',3,'yellow').status,'escalated-to-human');
 assert.equal(g.api.closeQuestionCard({project:g.project,requestId:'a',question:'q',state:'declined',reason:'no reply',at:at(4)}).status,'card-closed');
 assert.equal(g.ask('b','q',5,g.card('b','q',true)).status,'applied');assert.equal(g.open('b'),true);refused(g,()=>g.full('b','q',6));
 assert.equal(mark(g,'b',6,'red').status,'escalated-to-human');assert.equal(g.person('b','q',7).ok,true);
 assert.equal(g.ask('c','q',8,g.card('c','q',true)).status,'applied');assert.equal(g.open('c'),true);refused(g,()=>g.person('c','q',9));
});

test('a notice does not open a question for the person, and the person can still be asked',{skip:needBase},async t=>{
 const g=await garden(t);asked(g.ask('a','q',1,g.card('a','q',true)));
 assert.equal(mark(g,'a',2,'yellow').status,'escalated-to-human');refused(g,()=>g.full('a','q',3));refused(g,()=>g.plain('a','q',3));
 assert.equal(mark(g,'a',4,'yellow').status,'already-escalated');
 assert.equal(mark(g,'a',4,'red').status,'escalated-to-human');assert.equal(mark(g,'a',5,'red').status,'already-escalated');
 refused(g,()=>g.full('a','q',6));assert.equal(g.person('a','q',6).status,'answer-relayed');
});

test('a card held twice in this project needs the person at both places as soon as one says so',{skip:needBase},async t=>{
 const g=await garden(t,['low','top'],undefined,{low:{correlationId:'job',caller:'Writer'},top:{correlationId:'job'}}),own=g.card('low','q',false,{correlation_id:'job'});
 const up=g.ask('low','q',1,own);asked(up);
 asked(g.ask('top','q',2,{...cardOf(g,'low'),red_reason:'external'}));
 refused(g,()=>g.plain('low','q',3));refused(g,()=>g.full('low','q',3));
 assert.equal(mark(g,'top',4,'red').status,'escalated-to-human');assert.equal(g.person('low','q',5).status,'answer-relayed');
});

test('a question that comes again under the same number is opened by its receipt, and with other words it is refused',{skip:needBase},async t=>{
 for(const question of ['May the page be published today?','May the whole shop go online?']){
  const g=await garden(t,['low','top'],undefined,{low:{correlationId:'job',caller:'Writer'},top:{correlationId:'job'}});
  asked(g.ask('low','q',1,g.card('low','q',true,{correlation_id:'job'})));assert.equal(mark(g,'low',2,'red').status,'escalated-to-human');
  const before=g.saved(),r=g.ask('top','q',3,{...cardOf(g,'low'),question});
  if(question===cardOf(g,'low').question){asked(r);assert.equal(g.person('top','q',4).status,'answer-relayed');}
  else{assert.equal(r.ok,false,JSON.stringify(r).slice(0,300));assert.ok(r.differs?.some(d=>d.includes('question')),JSON.stringify(r).slice(0,300));assert.equal(g.saved(),before,'nothing is written');}
 }
});

test('the project states which way holds for its questions to the person, and no call changes it',{skip:needBase},async t=>{
 const ways={chat:'chat',mark:'mark',nothing:undefined,wrong:'both',empty:'',broken:null};
 for(const [name,value] of Object.entries(ways))for(const publisher of [true,false]){
  const g=await garden(t),write=content=>fs.writeFileSync(path.join(g.project,'package.json'),content);
  write(name==='broken'?'{':JSON.stringify({name:'x',cadence:value===undefined?{plant:'p'}:{personQuestions:value}}));
  if(publisher){const folder=path.join(g.project,'.cadence','publisher','bindings');fs.mkdirSync(folder,{recursive:true});fs.writeFileSync(path.join(folder,'site.yaml'),'method: website\n');}
  const what=`${name}, ${publisher?'a':'no'} Publisher`,chat=(m,more={})=>g.api.escalateToHuman({project:g.project,requestId:'a',question:'q',item:'item-1',askedInChat:'May it go online?',at:at(m),...more});
  asked(g.ask('a','q',1,g.card('a','q',true)));
  const open=name==='chat'||name==='nothing'&&!publisher,faulty=['wrong','empty','broken'].includes(name);
  // A mark in the call closes the chat only where the project says nothing.
  assert.equal(chat(2,{bindings:{attention_mark:{red:'person'}}}).status,name==='chat'?'asked-in-chat':faulty?'refused':'publisher-request',what);
  const r=chat(3);assert.equal(r.status,open?'asked-in-chat':faulty?'refused':'blocked',what);
  if(!open&&name!=='mark')assert.match(JSON.stringify(r),/cadence\.personQuestions in package\.json/,what);
  for(const form of ['plain','full'])refused(g,()=>g[form]('a','q',4));
  if(open){assert.equal(g.person('a','q',4).status,'answer-relayed',what);continue;}
  refused(g,()=>g.person('a','q',4));
  if(faulty){assert.equal(g.escalate('a','q',5).status,'refused',what);assert.equal(cardOf(g,'a').human_escalation,undefined);continue;}
  assert.equal(g.escalate('a','q',5).status,'escalated-to-human',what);assert.equal(g.person('a','q',6).status,'answer-relayed',what);
 }
 // The statement counts at the time of the answer: a record of the chat from before does not help.
 const g=await garden(t),state=way=>fs.writeFileSync(path.join(g.project,'package.json'),JSON.stringify({cadence:{personQuestions:way}}));
 state('chat');asked(g.ask('a','q',1,g.card('a','q',true)));asked(g.api.escalateToHuman({project:g.project,requestId:'a',question:'q',askedInChat:'May it?',at:at(2)}));
 state('mark');refused(g,()=>g.person('a','q',3));state('chat');assert.equal(g.person('a','q',3).status,'answer-relayed');
});

test('the proof goes down with the answer, and each question needs its own',{skip:needBase},async t=>{
 for(const way of ['receipt','chat']){
  const g=await garden(t,['a','b']);asked(g.ask('a','q',1,g.card('a','q',true)));asked(g.ask('b','q',2,g.card('b','q',true)));
  const ask=(id,m)=>{if(way==='chat')put(g,id,m);else assert.equal(mark(g,id,m,'red').status,'escalated-to-human');};
  const answer=id=>g.api.relayAnswer({project:g.project,requestId:id,question:'q',at:at(5),cardAnswer:words(5)});
  ask('b',3);refused(g,()=>answer('a'));ask('a',4);
  for(const id of ['a','b']){const r=answer(id);assert.equal(r.status,'answer-relayed',JSON.stringify(r).slice(0,300));const c=r.relay.questionCard;assert.ok(way==='chat'?c.asked_in_chat:c.human_escalation,way);}
 }
});

test('a question for the person that brings its own answer stays open',{skip:needBase},async t=>{
 const g=await garden(t);asked(g.ask('a','q',1,g.card('a','q',true,{answer:words(0),closure:{state:'declined',reason:'x',at:at(0)}})));
 assert.equal(g.api.getQuestionCard({project:g.project,request_id:'a/q'}).state,'open');
 put(g,'a',2);assert.equal(g.api.relayAnswer({project:g.project,requestId:'a',question:'q',at:at(3),cardAnswer:words(3)}).status,'answer-relayed');
});

// The rule stands where a record is saved, so it holds for every command, also for one that comes later.
// This check reads the saved files itself and uses nothing of the program.
const settledAlone=(before,after)=>{
 const asking=card=>card.human_escalation?.publisher_receipt&&card.human_escalation.level!=='yellow'?card.human_escalation.raised_at:card.asked_in_chat?.at;
 const proven=(card,a)=>Boolean(asking(card)&&a?.decided_by==='the person'&&a.level==='red'&&a.text&&a.reading&&!(Date.parse(a.answered_at)<Date.parse(asking(card))));
 const found=[],same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
 for(const [file,now] of Object.entries(after)){
  const was=before[file];
  const pairs=[...(now.history||[]).filter(h=>h.questionCard).map(h=>[h,was?.history?.find(x=>x.id===h.id&&x.questionCard)]),...(now.dispositions||[]).map((d,i)=>[d,was?.dispositions?.[i]]).filter(([d])=>d.questionCard)];
  for(const [entry,old] of pairs){
   const card=entry.questionCard;if(!card.red_reason)continue;
   const lines=r=>(r?.history||[]).filter(h=>/^answer/.test(h.kind||'')&&h.question===entry.id);
   const settled=card.answer&&!same(card.answer,old?.questionCard.answer)||(entry.kind!==undefined||entry.event)&&lines(now).length>lines(was).length;
   if(settled&&!proven(card,card.answer))found.push(`${now.requestId}/${entry.id??'acceptance'}`);
  }
 }
 return found;
};
const recordsOf=g=>{const at=path.join(g.project,'.local/gardener/assignments');return Object.fromEntries(fs.readdirSync(at).filter(f=>f.endsWith('.json')).map(f=>[f,JSON.parse(fs.readFileSync(path.join(at,f),'utf8'))]));};

test('in any order of commands no question for the person is answered without proof on its own card',{skip:needBase},async t=>{
 const {verifyResult,answerAcceptanceQuestion}=await import('../lib/acceptance.mjs');
 const answers={given:0,byReceipt:0,inChat:0,atAcceptance:0};
 for(let seed=1;seed<=30;seed++){
  let state=seed;const next=n=>{state=(Math.imul(state,1103515245)+12345)>>>0;return (state>>>8)%n;},pick=list=>list[next(list.length)];
  const ids=['a','b'],below=seed%5===0,g=await garden(t,ids,below?{requestId:'all',link:'chat/top'}:undefined),made=[];
  const project=g.project,trace=[];
  const said=(m,revision)=>words(m,{text:pick(['Yes.','No.']),decided_by:next(4)?'the person':'Gardener',level:next(4)?'red':'green',answered_at:at(Math.max(0,m-next(3))),revision,...(revision>1?{supersedes:revision-1}:{}),...(next(4)?{}:{reading:undefined})});
  const proof=()=>pick([{},{human_escalation:{item:'x',level:pick(['red','yellow']),mark:'person',publisher_receipt:'made-up',raised_at:at(0)}},{asked_in_chat:{words:'May it?',at:at(0)}}]);
  const commands={
   ask:(id,q,m)=>{
    const card=g.card(id,q,next(3)>0,{dedup_key:pick(['one','two']),question:pick(['May the page be published today?','May the price change?']),stub_if_unanswered:pick(['Publish it',undefined]),...(next(3)?{}:proof()),...(next(5)?{}:{answer:words(0)})});
    card.holding={...card.holding,answer_by:at(5)};made.push(card.request_id);
    return g.ask(id,q,m,card,next(5)?{}:{linkTo:{request_id:pick(made),reason:'the same matter'}});
   },
   plain:(id,q,m)=>g.plain(id,q,m),
   full:(id,q,m)=>g.api.relayAnswer({project,requestId:id,question:q,at:at(m),answer:pick(['Do as you like.',undefined]),answeredBy:'Gardener',cardAnswer:said(m,next(4)?1:2)}),
   handedIn:(id,q,m)=>g.api.relayAnswer({project,requestId:id,question:q,at:at(m),questionCard:{...g.card(id,q,next(2)>0,proof()),answer:said(m,1)}}),
   mark:(id,q,m)=>{const level=pick(['red','yellow']);return g.api.escalateToHuman({project,requestId:id,question:q,at:at(m),level,item:'item-'+id,bindings:{attention_mark:{red:'person',yellow:'notice'}},receipt:{publisher_receipt:'receipt',readback:{item:'item-'+id,mark:level==='red'?'person':pick(['person','notice'])}}});},
   chat:(id,q,m)=>g.api.escalateToHuman({project,requestId:id,question:q,at:at(m),askedInChat:'May it go out?'}),
   found:(id,q,m)=>g.resolveQuestion({project,requestId:id,question:q,at:at(m),found:{source:'file',where:'notes.md',value:'yes'},env:{}}),
   stub:(id,q,m)=>g.api.resumeOnStub({project,requestId:id,question:q,at:at(m)}),
   close:(id,q,m)=>g.api.closeQuestionCard({project,requestId:id,question:q,state:'declined',reason:'no reply',at:at(m)}),
   started:(id,q,m)=>g.api.recordEvent({project,requestId:id,event:{id:'s'+m,event:'started',requestId:id,evidence:'message',at:at(m)}}),
   accept:id=>verifyResult({project,requestId:id,delivery:{requestId:id,revision:'r1',owner:'Writer',evidenceRef:'commit 1'},checks:[{criterion:'All prices',status:'pass',evidence:'file'}],
    questionCard:{question:'May it be merged?',red_reason:'merge',options:[{option:'Yes',consequence:'Merged'},{option:'No',consequence:'Held'}],recommendation:{answer:'Yes',reason:'All checks pass',reversible:false}},now:new Date(at(1))}),
   acceptAnswer:(id,q,m)=>{const {supersedes,...a}=said(m,1);return answerAcceptanceQuestion({project,requestId:id,revision:'r1',at:at(m),answer:a,humanEscalation:pick([undefined,{publisher_receipt:'receipt',level:'yellow'},{publisher_receipt:'receipt',level:'red',raised_at:at(0)},{publisher_receipt:'receipt',level:'red',raised_at:at(0)}])});}
  };
  for(let m=1;m<=40;m++){
   const name=pick([...Object.keys(commands).filter(c=>c!=='started'||!next(4)),...['ask','ask','full','full','full','mark','mark','mark','chat','chat']]),id=pick(ids),q=pick(['q','r']),before=recordsOf(g);let r;
   try{r=commands[name](id,q,m);}catch(error){r={status:error.code??error.message};}
   trace.push(`${name} ${id}/${q}: ${r?.status}`);
   const after=recordsOf(g);
   assert.deepEqual(settledAlone(before,after),[],`seed ${seed}\n${trace.join('\n')}`);
   assert.notEqual(r?.status,'PERSON_NOT_ASKED',`the command says itself what to do; seed ${seed}\n${trace.slice(-1)}`);
   for(const [f,rec] of Object.entries(after)){
    for(const h of rec.history){const c=h.questionCard;if(c?.red_reason&&c.answer&&!before[f].history.find(x=>x.id===h.id)?.questionCard?.answer){answers.given++;if(c.human_escalation)answers.byReceipt++;else answers.inChat++;}}
    if((rec.dispositions||[]).some((d,i)=>d.questionCard?.answer&&!before[f].dispositions?.[i]?.questionCard?.answer))answers.atAcceptance++;
   }
  }
 }
 // The test is worth something only when questions were also answered in the right way.
 for(const [way,count] of Object.entries(answers))assert.ok(count>0,way);
});

test('below another Gardener two different questions that an older version linked: each answer is saved for its own question, and the reply names the other',{skip:needBase},async t=>{
 const g=await garden(t,['a','b'],{requestId:'all',link:'chat/top'}),proof={human_escalation:{item:'x',level:'red',mark:'person',publisher_receipt:'receipt-1',raised_at:at(3)}};
 const send=(id,m)=>g.api.relayAnswer({project:g.project,requestId:id,question:'q',at:at(m),questionCard:{...cardOf(g,id),...proof,answer:words(4)}});
 asked(g.ask('a','q',1,g.card('a','q',true)));asked(g.ask('b','q',2,g.card('b','q',true,{dedup_key:'other-key',question:'May the shop open today?'})));await oldLink(g,'b','a');
 assert.equal(cardOf(g,'b').question,'May the shop open today?');
 const r=send('a',5);assert.equal(r.status,'answer-relayed',JSON.stringify(r).slice(0,300));assert.deepEqual([g.open('a'),g.open('b')],[false,true]);
 assert.deepEqual(r.freed?.map(one=>[one.requestId,one.question,one.questionCard.request_id]),[['b','q','b/q']]);
 assert.equal(send('b',6).status,'answer-relayed');assert.equal(g.open('b'),false);
});

test('the place where records are saved refuses it itself, and writes none of several records',{skip:needBase},async t=>{
 const g=await garden(t,['a','b']);asked(g.ask('a','q',1,g.card('a','q',true)));asked(g.ask('b','q',2,g.card('b','q',false,{dedup_key:'other',item:'shop',question:'May the shop open today?'})));
 const load=id=>g.api.readAssignment(g.project,id),before=g.saved(),stop=(change,code='PERSON_NOT_ASKED')=>{
  const a=load('a'),b=load('b');change(a);b.history.find(h=>h.id==='q').questionCard.answer=words(3);
  assert.throws(()=>g.api.saveAssignments(g.project,[b,a]),{code});assert.equal(g.saved(),before);
 };
 const card=r=>r.history.find(h=>h.id==='q').questionCard;
 stop(a=>{card(a).answer=words(3);});
 // The mark taken away in the same step is a reason of its own.
 stop(a=>{card(a).answer=words(3);delete card(a).red_reason;},'MARK_GONE');
 stop(a=>{card(a).answer=words(3);card(a).human_escalation={publisher_receipt:'receipt',level:'yellow'};});
 stop(a=>{a.history.push({id:'q:answer:1',kind:'answer',requestId:'a',question:'q',answer:'Yes.',answeredBy:'Gardener',at:at(3)});});
 stop(a=>{a.history.push({id:'q:stub',kind:'answer',stub:true,requestId:'a',question:'q',answer:'Yes.',answeredBy:'Writer',at:at(3)});});
 // With the receipt only the words of the person can be saved, and an answer from before the question cannot.
 const put=(a,more)=>{card(a).human_escalation={publisher_receipt:'receipt',level:'red',raised_at:at(2)};card(a).answer=words(3,more);};
 for(const more of [{decided_by:'Gardener'},{level:'green'},{text:undefined},{reading:''},{answered_at:at(1)}])stop(a=>put(a,more));
 stop(a=>{put(a);a.history.push({id:'q:answer:1',kind:'answer',requestId:'a',question:'q',answer:'Yes.',answeredBy:'Gardener',revision:1,at:at(3)});});
 const a=load('a');put(a);g.api.saveAssignment(g.project,a);assert.equal(cardOf(g,'a').answer.text,words(3).text);
});

test('an answer from before the rule stays readable, and its record can still be saved',{skip:needBase},async t=>{
 const g=await garden(t);asked(g.ask('a','q',1,g.card('a','q',true)));
 const [name]=Object.keys(recordsOf(g)),file=path.join(g.project,'.local/gardener/assignments',name),old=g.api.readAssignment(g.project,'a');
 old.history.find(h=>h.id==='q').questionCard.answer=words(2,{decided_by:'Gardener'});
 old.history.push({id:'q:answer:1',kind:'answer',requestId:'a',question:'q',answer:'Yes.',answeredBy:'Gardener',revision:1,at:at(2)});
 // Written as an older version did it, with the sum that it put beside the history.
 old.historyBinding=(await import('../lib/delegation-unit.mjs')).historyBinding(old);
 fs.writeFileSync(file,JSON.stringify(old,null,2)+'\n');
 let record;try{record=g.api.readAssignment(g.project,'a');}catch{return assert.fail('the old record cannot be read');}
 assert.equal(cardOf(g,'a').answer.decided_by,'Gardener');
 g.api.saveAssignment(g.project,record);
 asked(g.api.recordEvent({project:g.project,requestId:'a',event:{id:'s',event:'started',requestId:'a',evidence:'message 3',at:at(4)}}));
 assert.equal(cardOf(g,'a').answer.decided_by,'Gardener');
});

// a/q is an ordinary question, b/b1 is linked to it, and only the copy of b1 at the owner of the area says
// that the person decides.
async function redElsewhere(t){
 const g=await garden(t,['a','b']),{api,project}=g;
 const ticket={requestId:'d',correlationId:'b',caller:'Docs',outcome:'Keep the docs',criteria:['Kept'],scope:'docs/',authority:'Write docs/',returnRoute:'chat/lead',recipient:'Keeper',parentAddress:'chat/lead',chainOfCommand:api.CHAIN_OF_COMMAND};
 const handed=api.delegateTask({project,ticket});assert.equal(handed.ok,true,JSON.stringify(handed).slice(0,300));
 assert.equal(api.confirmQueued({project,requestId:'d',receiver:'Keeper',assignment:'chat/docs',confirmedAt:at(0),evidence:'message 1'}).ok,true);
 const first=g.card('a','q',false),card=g.card('b','b1',false,{dedup_key:'other',question:'May the price be shown today?',area:'docs/'});asked(g.ask('a','q',1,first));
 assert.equal(g.ask('b','b1',2,card,{linkTo:{request_id:first.request_id,reason:'the same matter'}}).status,'linked');
 const hop=api.forwardAreaHop({project,requestId:'b',question:'b1',owner:'Docs',at:at(3)});assert.equal(hop.status,'area-hop');
 const {event}=hop.handoff;asked(api.recordEvent({project,requestId:'d',event:{...event,id:'b1',requestId:'d',evidence:'message 3',at:at(3),questionCard:{...event.questionCard,red_reason:'external'}}}));
 return g;
}
for(const form of ['plain','full'])test(`the ${form} form reaches no linked question that only another copy marks as the person's`,{skip:needBase},async t=>{
 const g=await redElsewhere(t);
 if(form==='plain')refused(g,()=>g.plain('b','b1',4));
 refused(g,()=>g[form]('a','q',4));assert.equal(g.open('a'),true);assert.equal(g.open('b'),true);
 // The way out: the owner of the area asks the person, and their answer settles that question. The other needs its own.
 assert.equal(g.escalate('d','b1',5).status,'escalated-to-human');
 refused(g,()=>g[form]('a','q',6));refused(g,()=>g.person('a','q',6));
 const r=g.person('b','b1',6);assert.equal(r.status,'answer-relayed',JSON.stringify(r).slice(0,300));assert.deepEqual([g.open('a'),g.open('b')],[true,false]);
 assert.equal(g.escalate('a','q',7).status,'escalated-to-human');assert.equal(g.person('a','q',8).status,'answer-relayed');assert.equal(g.open('a'),false);
});
