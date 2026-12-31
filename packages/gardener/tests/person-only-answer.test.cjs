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
 const card=(requestId,id,red,extra={})=>{
  const {answer,...c}=api.wrapV1Question({requestId,correlationId:requestId,ticket:{caller:'Gardener',outcome:'Write the price page',scope:'docs/'},confirmation:{receiver:'Writer',assignment:'chat/writer-'+requestId}},
   {id,question:'May the page be published today?',evidence:'message 2',sources_checked:sources});
  return {...c,dedup_key:'one-key',...(red?{red_reason:'external'}:{}),...extra};
 };
 const ask=(requestId,id,m,questionCard,extra={})=>intakeEvent({project,requestId,event:{id,event:'blocked',requestId,evidence:'message 2',at:at(m),questionCard,...extra},env:{}});
 const plain=(requestId,question,m)=>api.relayAnswer({project,requestId,question,answer:'Yes.',answeredBy:'Gardener',at:at(m)});
 const full=(requestId,question,m)=>api.relayAnswer({project,requestId,question,at:at(m),cardAnswer:{text:'Yes.',decided_by:'Gardener',level:'green',basis:'none',authority_source:'none',reversible:false,how_to_undo:'none',answered_at:at(m),revision:1}});
 const escalate=(requestId,question,m)=>api.escalateToHuman({project,requestId,question,at:at(m),item:'item-1',bindings:{attention_mark:{red:'person'}},receipt:{publisher_receipt:'receipt-1',readback:{item:'item-1',mark:'person'}}});
 const open=requestId=>Boolean(api.trackedState({project,requestId}).openQuestion);
 const saved=()=>fs.readdirSync(project,{recursive:true}).filter(f=>f.endsWith('.json')).sort().map(f=>fs.readFileSync(path.join(project,f),'utf8')).join('\n');
 return {api,project,card,ask,plain,full,escalate,open,saved,resolveQuestion};
}
const asked=r=>assert.equal(r.ok,true,JSON.stringify(r).slice(0,400));
const refused=(g,call)=>{
 const before=g.saved(),r=call();
 assert.equal(r.ok,false,JSON.stringify(r).slice(0,300));assert.equal(r.reason,'red-item-needs-human-escalation');
 assert.equal(g.saved(),before,'nothing is written');
};

for(const form of ['plain','full'])test(`the ${form} form is refused until the question went to the person`,{skip:needBase},async t=>{
 const g=await garden(t);asked(g.ask('a','q',1,g.card('a','q',true)));
 refused(g,()=>g[form]('a','q',2));assert.equal(g.open('a'),true);
 assert.equal(g.escalate('a','q',3).status,'escalated-to-human');
 assert.equal(g[form]('a','q',4).status,'answer-relayed');assert.equal(g.open('a'),false);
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
 asked(g.ask('b','q',2,g.card('b','q',true)));
 assert.equal(g.full('a','q',3).ok,true);assert.equal(g.open('b'),true,'the question for the person stays open');
 refused(g,()=>g.plain('b','q',4));
 assert.equal(g.escalate('b','q',5).status,'escalated-to-human');assert.equal(g.full('b','q',6).status,'answer-relayed');
});

test('it is not linked by judgement to an ordinary question',{skip:needBase},async t=>{
 const g=await garden(t,['a','b']);const first=g.card('a','q',false);asked(g.ask('a','q',1,first));
 const event=()=>g.ask('b','q',2,g.card('b','q',true,{dedup_key:'other'}),{linkTo:{request_id:first.request_id,reason:'the same matter'}});
 refused(g,event);
});

test('two questions for the person are linked as before, and one asking settles both',{skip:needBase},async t=>{
 const g=await garden(t,['a','b']);asked(g.ask('a','q',1,g.card('a','q',true)));
 assert.equal(g.ask('b','q',2,g.card('b','q',true)).status,'linked');
 refused(g,()=>g.plain('b','q',3));refused(g,()=>g.full('a','q',3));
 assert.equal(g.escalate('a','q',4).status,'escalated-to-human');
 assert.equal(g.full('a','q',5).status,'answer-relayed');assert.equal(g.open('b'),false);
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

test('asked in the chat: the words of the person go to every linked asker, whatever stands beside them',{skip:needBase},async t=>{
 const g=await garden(t,['a','b']);asked(g.ask('a','q',1,g.card('a','q',true)));assert.equal(g.ask('b','q',2,g.card('b','q',true)).status,'linked');
 const blocked=g.api.escalateToHuman({project:g.project,requestId:'a',question:'q',at:at(3)});
 assert.equal(blocked.status,'blocked');assert.match(blocked.next,/askedInChat/);
 assert.equal(g.api.escalateToHuman({project:g.project,requestId:'a',question:'q',at:at(4),askedInChat:'May the page go out?'}).status,'asked-in-chat');
 const r=g.api.relayAnswer({project:g.project,requestId:'a',question:'q',at:at(6),answer:'Do as you like.',answeredBy:'Gardener',
  cardAnswer:{text:'Yes, today. ',reading:'Publish today.',decided_by:'the person',level:'red',basis:'asked',authority_source:'the person',reversible:false,how_to_undo:'none',answered_at:at(5),revision:1}});
 assert.equal(r.status,'answer-relayed',JSON.stringify(r).slice(0,300));assert.equal(r.relay.answer,'Yes, today. ');
 assert.deepEqual(r.linked.map(l=>[l.requestId,l.relay.answer]),[['b','Yes, today. ']]);assert.equal(g.open('b'),false);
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

test('the receipt of an ordinary card that is linked to it does not count',{skip:needBase},async t=>{
 const g=await garden(t,['a','b']),first=g.card('a','q',true);asked(g.ask('a','q',1,first));
 assert.equal(g.ask('b','q',2,g.card('b','q',false,{dedup_key:'other'}),{linkTo:{request_id:first.request_id,reason:'the same matter'}}).status,'linked');
 for(const level of ['yellow','red']){assert.match(mark(g,'b',3,level).status,/escalated/);refused(g,()=>g.full('a','q',4));refused(g,()=>g.plain('a','q',4));}
});

test('the words of the answer are kept when the receipt stands on the linked card',{skip:needBase},async t=>{
 const g=await garden(t,['a','b']);asked(g.ask('a','q',1,g.card('a','q',true)));assert.equal(g.ask('b','q',2,g.card('b','q',true)).status,'linked');
 assert.equal(mark(g,'b',3,'red').status,'escalated-to-human');
 const {text,...without}=words(5),r=g.api.relayAnswer({project:g.project,requestId:'a',question:'q',at:at(5),answer:text,answeredBy:'the person',cardAnswer:without});
 assert.equal(r.status,'answer-relayed',JSON.stringify(r).slice(0,300));assert.equal(r.relay.answer,text);assert.equal(r.linked[0].relay.answer,text);
 for(const id of ['a','b'])assert.equal(cardOf(g,id).answer.text,text);
});

test('an answer that the person only got a notice of is not taken again',{skip:needBase},async t=>{
 const g=await garden(t,['a','b','c']);asked(g.ask('a','q',1,g.card('a','q',false)));
 assert.equal(g.api.relayAnswer({project:g.project,requestId:'a',question:'q',at:at(2),cardAnswer:words(2,{decided_by:'Gardener',level:'yellow',reversible:true,how_to_undo:'take it down'})}).ok,true);
 assert.equal(mark(g,'a',3,'yellow').status,'escalated-to-human');
 assert.equal(g.api.closeQuestionCard({project:g.project,requestId:'a',question:'q',state:'declined',reason:'no reply',at:at(4)}).status,'card-closed');
 assert.equal(g.ask('b','q',5,g.card('b','q',true)).status,'applied');assert.equal(g.open('b'),true);refused(g,()=>g.full('b','q',6));
 // The answer that the person gave is taken again.
 assert.equal(mark(g,'b',6,'red').status,'escalated-to-human');assert.equal(g.full('b','q',7).ok,true);
 assert.equal(g.ask('c','q',8,g.card('c','q',true)).status,'answer-reused');
});

test('a notice does not open a question for the person, and the person can still be asked',{skip:needBase},async t=>{
 const g=await garden(t);asked(g.ask('a','q',1,g.card('a','q',true)));
 assert.equal(mark(g,'a',2,'yellow').status,'escalated-to-human');refused(g,()=>g.full('a','q',3));refused(g,()=>g.plain('a','q',3));
 assert.equal(mark(g,'a',4,'yellow').status,'already-escalated');
 assert.equal(mark(g,'a',4,'red').status,'escalated-to-human');assert.equal(mark(g,'a',5,'red').status,'already-escalated');
 assert.equal(g.full('a','q',6).status,'answer-relayed');
});

test('a card held twice in this project needs the person at both places as soon as one says so',{skip:needBase},async t=>{
 const g=await garden(t,['low','top'],undefined,{low:{correlationId:'job',caller:'Writer'},top:{correlationId:'job'}}),own=g.card('low','q',false,{correlation_id:'job'});
 const up=g.ask('low','q',1,own);asked(up);
 asked(g.ask('top','q',2,{...cardOf(g,'low'),red_reason:'external'}));
 refused(g,()=>g.plain('low','q',3));refused(g,()=>g.full('low','q',3));
 assert.equal(mark(g,'top',4,'red').status,'escalated-to-human');assert.equal(g.plain('low','q',5).status,'answer-relayed');
});

test('the proof goes down with the answer to every asker',{skip:needBase},async t=>{
 for(const way of ['receipt','chat']){
  const g=await garden(t,['a','b']);asked(g.ask('a','q',1,g.card('a','q',true)));assert.equal(g.ask('b','q',2,g.card('b','q',true)).status,'linked');
  if(way==='chat')put(g,'b',3);else assert.equal(mark(g,'b',3,'red').status,'escalated-to-human');
  const r=g.api.relayAnswer({project:g.project,requestId:'a',question:'q',at:at(5),cardAnswer:words(5)});assert.equal(r.status,'answer-relayed',JSON.stringify(r).slice(0,300));
  for(const one of [r,...r.linked]){const c=one.relay.questionCard;assert.ok(way==='chat'?c.asked_in_chat:c.human_escalation,way);}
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
 const proven=(card,answer)=>Boolean(card.human_escalation?.publisher_receipt&&card.human_escalation.level!=='yellow')||
  Boolean(card.asked_in_chat&&answer?.decided_by==='the person'&&answer.reading&&Date.parse(answer.answered_at)>=Date.parse(card.asked_in_chat.at));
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
   acceptAnswer:(id,q,m)=>{const {supersedes,...a}=said(m,1);return answerAcceptanceQuestion({project,requestId:id,revision:'r1',at:at(m),answer:a,humanEscalation:pick([undefined,{publisher_receipt:'receipt',level:'yellow'},{publisher_receipt:'receipt',level:'red'}])});}
  };
  for(let m=1;m<=40;m++){
   const name=pick([...Object.keys(commands).filter(c=>c!=='started'||!next(4)),...['ask','ask','full','full','full','mark','chat','chat']]),id=pick(ids),q=pick(['q','r']),before=recordsOf(g);let r;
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

test('the place where records are saved refuses it itself, and writes none of several records',{skip:needBase},async t=>{
 const g=await garden(t,['a','b']);asked(g.ask('a','q',1,g.card('a','q',true)));asked(g.ask('b','q',2,g.card('b','q',false,{dedup_key:'other'})));
 const load=id=>g.api.readAssignment(g.project,id),before=g.saved(),stop=change=>{
  const a=load('a'),b=load('b');change(a);b.history.find(h=>h.id==='q').questionCard.answer=words(3);
  assert.throws(()=>g.api.saveAssignments(g.project,[b,a]),{code:'PERSON_NOT_ASKED'});assert.equal(g.saved(),before);
 };
 const card=r=>r.history.find(h=>h.id==='q').questionCard;
 stop(a=>{card(a).answer=words(3);});
 stop(a=>{card(a).answer=words(3);delete card(a).red_reason;});
 stop(a=>{card(a).answer=words(3);card(a).human_escalation={publisher_receipt:'receipt',level:'yellow'};});
 stop(a=>{a.history.push({id:'q:answer:1',kind:'answer',requestId:'a',question:'q',answer:'Yes.',answeredBy:'Gardener',at:at(3)});});
 stop(a=>{a.history.push({id:'q:stub',kind:'answer',stub:true,requestId:'a',question:'q',answer:'Yes.',answeredBy:'Writer',at:at(3)});});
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
