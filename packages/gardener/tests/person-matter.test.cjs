'use strict';
// The mark of the person, rules 3 to 5, 8, 12, 13 and 15 and the change-over: every question says who decides
// it, what is said is never lost, and nothing is linked that is not the same matter. The rules for answers
// stand in person-matter-answer.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {needBase,garden,levels,now,words,ownWords,attempt,says,short,TEXT,NINE,GO_ON,VELOCITY,SOURCES}=require('./person-matter-world.cjs');
const it=(name,run)=>test(name,{skip:needBase},run);
const notSaid=c=>{delete c.red_reason;delete c.red_reason_said;};
const returnedA=(g,call)=>{
 const before=g.bytes(),r=call();
 assert.deepEqual([r.ok,r.status,r.missing],[false,'returned-unexecuted',['red_reason']],short(r));assert.ok(r.request_id,'the reply names the question');
 says(r,TEXT.A);for(const word of NINE)says(r,new RegExp(word));says(r,/Nothing was saved/);
 assert.equal(g.bytes(),before,'nothing is saved');return r;
};

// ---- rule 3 ----
for(const [name,card] of [['without red_reason',{}],['with an empty red_reason',{red:''}],['with the unknown word "soon"',{red:'soon'}]])
 it(`R3 caught: a card ${name} comes back and nothing is saved`,async t=>{const g=await garden(t);assert.equal(returnedA(g,()=>g.ask('a','q',card)).request_id,'a/q');});
for(const [name,card] of [['without red_reason',{}],['with an empty red_reason',{red_reason:''}],['with the unknown word "soon"',{red_reason:'soon'}]])
 it(`R3 caught: a check of a result that asks ${name} comes back and nothing is saved`,async t=>{const g=await garden(t);returnedA(g,()=>g.check('a',card));});
for(const [name,card] of [['null',{red:null}],['no word',{}]])
 it(`R3 caught: a card from below with reversible false and ${name} is saved with irreversible`,async t=>{
  const g=await garden(t);g.asked('a','q',{...card,reversible:false});assert.equal(g.cardOf('a','q').red_reason,'irreversible');
 });
for(const [name,card] of [['null',{red_reason:null}],['no word',{}]])
 it(`R3 caught: a check of a result with reversible false and ${name} is saved with irreversible`,async t=>{
  const g=await garden(t),r=g.check('a',{...card,recommendation:{answer:'Yes',reason:'All checks pass',reversible:false}});
  assert.equal(r.status,'blocked-decision',short(r));assert.equal(g.checkCard('a').red_reason,'irreversible');
 });
it('R3 caught: a card from below with reversible false and an empty red_reason is saved with irreversible',async t=>{
 const g=await garden(t);g.asked('a','q',{red:'',reversible:false});assert.equal(g.cardOf('a','q').red_reason,'irreversible');
});
it('R3 caught: a card with reversible false and an unknown word comes back: something was said that nobody understands',async t=>{
 const g=await garden(t);returnedA(g,()=>g.ask('a','q',{red:'soon',reversible:false}));
 returnedA(g,()=>g.check('a',{red_reason:'soon',recommendation:{answer:'Yes',reason:'All checks pass',reversible:false}}));
});
it('R3 pass: a card with null is saved as it came, with null, and without a mark',async t=>{
 const g=await garden(t),card=g.card('a','q',{red:null}),r=g.asked('a','q',card),saved=g.cardOf('a','q');
 assert.equal(r.status,'applied');assert.deepEqual([saved.red_reason,saved.red_from,saved.mark_lifted],[null,undefined,undefined]);
 for(const field of Object.keys(card).filter(name=>!['chain','additions'].includes(name)))assert.deepEqual(saved[field],card[field],field);
});
it('R3 pass: a check of a result with null and reversible true is saved with null',async t=>{
 const g=await garden(t),r=g.check('a',{red_reason:null});assert.equal(r.status,'blocked-decision',short(r));assert.equal(g.checkCard('a').red_reason,null);
});

// ---- rule 4 ----
const VELOCITY_KNOWN={more:{a:{inputs:{velocity:21}}}};
it('R4 caught: a question without a card whose answer is in the handoff stays open, not said',async t=>{
 const g=await garden(t,VELOCITY_KNOWN),r=g.said('a','q',VELOCITY);
 assert.equal(r.who_decides,'not-said',short(r));assert.equal(g.open('a','q'),true);assert.equal('red_reason' in g.cardOf('a','q'),false,'nobody has said it');
});
it('R4 caught: "May I go on?" once said to be null, then asked again without the field: not said',async t=>{
 const g=await garden(t);g.said('a','q',GO_ON,{red_reason:null});assert.equal(g.full('a','q').ok,true,'set-up: the first is answered');
 const r=g.said('a','q2',GO_ON);assert.equal(r.who_decides,'not-said',short(r));assert.equal(g.open('a','q2'),true);assert.equal('red_reason' in g.cardOf('a','q2'),false);
});
it('R4 pass: the same question with red_reason null is answered from the handoff',async t=>{
 const g=await garden(t,VELOCITY_KNOWN),r=g.said('a','q',VELOCITY,{red_reason:null});
 assert.equal(r.status,'answered-from-handoff',short(r));assert.match(g.answer('a','q'),/21/);
});
it('R4 pass: the sender of a question without a card gives the word, and it is marked',async t=>{
 const g=await garden(t);g.said('a','q',GO_ON,{red_reason:'release'});assert.equal(g.cardOf('a','q').red_reason,'release');g.textC(()=>g.short('a','q'));
});

// ---- rule 5 ----
const textB=(g,call)=>g.refused(call,'who-decides-not-said',TEXT.B);
for(const [name,send] of [['a short answer',g=>g.short('a','q')],['a full answer',g=>g.full('a','q')],['an answer found in a file',g=>g.found('a','q')],
 ['a full answer in the name of the person, who was not asked,',g=>g.person('a','q')]])
 it(`R5 caught: ${name} to a question that is not said is refused`,async t=>{const g=await garden(t);g.said('a','q',GO_ON);textB(g,()=>send(g));assert.equal(g.open('a','q'),true);});
it('R5 caught: an answer to the question of a check that an older version saved without the field is refused',async t=>{
 const g=await garden(t);assert.equal(g.check('a',{red_reason:'merge'}).status,'blocked-decision','set-up: the check asks');
 g.change('a',r=>notSaid(r.dispositions.at(-1).questionCard));textB(g,()=>g.accept('a',{answer:ownWords()}));
});
it('R5 caught: with the word money beside the answer the mark is saved and the answer is not',async t=>{
 const g=await garden(t);g.said('a','q',GO_ON);const r=g.short('a','q',{red_reason:'money'});
 assert.equal(r.ok,false,short(r));says(r,TEXT.markSaved);says(r,/assignment-escalate/);
 const card=g.cardOf('a','q');assert.equal(card.red_reason,'money');assert.ok(card.red_reason_said?.by&&Date.parse(card.red_reason_said.at),'who said it, and when');
 assert.equal(g.open('a','q'),true);g.textC(()=>g.short('a','q',{red_reason:null}),{word:'money'});
});
it('R5 caught: a stub past its time is not used: the step stays held',async t=>{
 const g=await garden(t),card=g.card('a','q',{red:null,stub_if_unanswered:'Publish it'});card.holding.answer_by=now();
 g.asked('a','q',card);g.change('a',r=>notSaid(r.history.find(h=>h.id==='q').questionCard));
 const r=g.stub('a','q');assert.equal(r.status,'held',short(r));assert.equal(g.open('a','q'),true);
});
it('R5 pass: a short answer with null is saved, and all linked askers have it',async t=>{
 const g=await garden(t);g.said('a','q',GO_ON);assert.equal(g.said('b','q',GO_ON,{linkTo:{request_id:'a/q',reason:'the same step'}}).status,'linked','set-up: linked');
 const r=g.short('a','q',{red_reason:null});assert.equal(r.status,'answer-relayed',short(r));assert.deepEqual([g.answer('a','q'),g.answer('b','q')],['Yes.','Yes.']);
 const card=g.cardOf('a','q');assert.equal(card.red_reason,null);assert.ok(card.red_reason_said?.by&&Date.parse(card.red_reason_said.at),'who said it, and when');
});
it('R5 pass: what was said with the first card serves a question linked to it that is not said',async t=>{
 const g=await garden(t);g.asked('a','q',{red:null});assert.equal(g.said('b','q',GO_ON,{linkTo:{request_id:'a/q',reason:'the same step'}}).status,'linked','set-up: linked');
 assert.equal(g.short('a','q').status,'answer-relayed');assert.deepEqual([g.answer('a','q'),g.answer('b','q')],['Yes.','Yes.']);
});
it('R5 pass: a full answer and one from a file are saved with null beside them',async t=>{
 const g=await garden(t);g.said('a','q',GO_ON);assert.equal(g.full('a','q',{},{red_reason:null}).ok,true);assert.equal(g.answer('a','q'),'Yes.');
 g.said('b','q',VELOCITY);assert.equal(g.found('b','q',{red_reason:null}).ok,true);assert.equal(g.open('b','q'),false);
});
it('R5 pass: a word, then the person is asked, then their full answer is saved',async t=>{
 const g=await garden(t);g.said('a','q',GO_ON);g.short('a','q',{red_reason:'money'});g.answeredByPerson('a','q');assert.equal(g.answer('a','q'),'Yes, today.');
});
it('R5 caught: a plain question sent again under the same event ID with a word is other content: refused, and red_reason is named',async t=>{
 const g=await garden(t);g.said('a','q',GO_ON);const before=g.bytes(),r=g.plain('a','q',GO_ON,{red_reason:'money'});
 assert.equal(r.ok,false,short(r));assert.ok(r.differs?.includes('red_reason'),short(r));says(r,/red_reason/);assert.equal(g.bytes(),before,'nothing is saved');
});
it('R5 caught: a saved answer repeated with a word beside it is refused, and following the advice saves the mark',async t=>{
 const g=await garden(t),answer=ownWords();g.asked('a','q',{red:null});assert.equal(g.full('a','q',answer).ok,true);
 const before=g.bytes(),r=g.full('a','q',answer,{red_reason:'money'});assert.equal(r.ok,false,short(r));assert.equal(g.bytes(),before,'nothing is saved');
 const [,revision,supersedes]=/revision (\d+) and supersedes "(\d+)"/.exec(r.detail)??[];assert.deepEqual([revision,supersedes],['2','1'],`the advice: ${r.detail}`);
 const next=g.full('a','q',{...answer,revision:Number(revision),supersedes},{red_reason:'money'});assert.equal(next.ok,false,short(next));says(next,TEXT.markSaved);
 assert.deepEqual([g.cardOf('a','q').red_reason,g.cardOf('a','q').answer.revision],['money',1]);g.textC(()=>g.full('a','q',{...answer,text:'No.',revision:2,supersedes:'1'}),{word:'money'});
});

// ---- rule 8 ----
for(const [name,edit] of [['with red_reason null',c=>{c.red_reason=null;}],['without the field',c=>{delete c.red_reason;}]])
 it(`R8 caught: a marked question saved ${name} is refused and the file is unchanged`,async t=>{
  const g=await garden(t);g.asked('a','q',{red:'release'});const before=g.bytes(),record=g.api.readAssignment(g.project,'a');edit(record.history.find(h=>h.id==='q').questionCard);
  assert.throws(()=>g.api.saveAssignment(g.project,record));assert.equal(g.bytes(),before,'nothing is saved');
 });
it('R8 pass: a marked question saved with a closure keeps its mark',async t=>{
 const g=await garden(t);g.asked('a','q',{red:'release'});g.close('a','q');const card=g.cardOf('a','q');assert.deepEqual([card.closure.state,card.red_reason],['closed-unanswered','release']);
});

// ---- rule 12 ----
for(const [name,field] of [['mark_lifted',{mark_lifted:{words:'That is yours.',reading:'For the Gardener.',by:'the person',at:'2026-01-01T00:00:00.000Z',asked:{at:'2026-01-01T00:00:00.000Z',how:'chat'},covers:['a/q']}}],
 ['answered_under',{answered_under:{request_id:'a/q',at:'2026-01-01T00:00:00.000Z'}}]])
 it(`R12 caught: a card from below with ${name} is saved without it, and only the person answers`,async t=>{
  const g=await garden(t);g.asked('a','q',{red:'release',...field});assert.equal(name in g.cardOf('a','q'),false);g.textC(()=>g.short('a','q'));
 });
const fromAbove=(g,red)=>({...g.cardOf('a','q'),red_reason:red,asked_in_chat:{words:'May the page go out?',at:now()},answer:words()});
it('R12 pass: null from above does not replace the word below, and the answer of the person is saved',async t=>{
 const g=await garden(t,{above:'all'});g.asked('a','q',{red:'release'});const r=g.down('a','q',fromAbove(g,null));
 assert.equal(r.status,'answer-relayed',short(r));assert.deepEqual([g.answer('a','q'),g.cardOf('a','q').red_reason],['Yes, today.','release']);
});
it('R12 pass: a word from above is taken over with the answer of the person',async t=>{
 const g=await garden(t,{above:'all'});g.asked('a','q',{red:null});const r=g.down('a','q',fromAbove(g,'release'));
 assert.equal(r.status,'answer-relayed',short(r));assert.deepEqual([g.answer('a','q'),g.cardOf('a','q').red_reason],['Yes, today.','release']);
});

// ---- rule 13 ----
const damage=(g,requestId,edit)=>{const file=g.file(requestId),text=fs.readFileSync(file,'utf8'),changed=edit(text);assert.notEqual(changed,text,'set-up: the file is damaged');fs.writeFileSync(file,changed);};
const misfit=text=>text.replace('"scope": "docs/"','"scope": "all/"');
it('R13 caught: a marked question in a file whose binding no longer fits still counts',async t=>{
 const g=await garden(t);g.asked('a','q',{red:'release'});damage(g,'a',misfit);
 const r=g.asked('b','q',{red:null,dedup_key:'another-key'});assert.deepEqual(r.skippedRecords,['a'],'set-up: the program sees the damage');
 g.textC(()=>g.short('b','q'),{from:'a/q'});
});
it('R13 caught: an answer in such a file is not taken over',async t=>{
 for(const damaged of [false,true]){
  const g=await garden(t);g.asked('a','q',{red:null});assert.equal(g.full('a','q').ok,true,'set-up: answered');if(damaged)damage(g,'a',misfit);
  const r=g.asked('b','q',{red:null});assert.equal(r.status==='answer-reused',!damaged,short(r));assert.equal(g.open('b','q'),damaged);
 }
});
it('R13 pass: a file that is no longer JSON stops nobody, and the reply names it',async t=>{
 const g=await garden(t);g.asked('a','q',{red:'release'});damage(g,'a',text=>text.slice(0,text.length/2));g.asked('b','q',{red:null,dedup_key:'another-key'});
 const r=g.short('b','q');assert.equal(r.status,'answer-relayed',short(r));assert.equal(r.skippedRecords?.length,1);assert.equal(g.answer('b','q'),'Yes.');
});

// ---- rule 15, one of the two is marked: a yes holds for the question with that request_id and for no other ----
const RELEASE={red:'release'},VERSION_2={options:[{option:'version 2 goes out',consequence:'It is on the site'},{option:'No',consequence:'It waits'}],recommendation:{answer:'version 2 goes out',reason:'It is ready',reversible:true}};
const askedAnew=g=>{
 assert.equal(g.open('b','q'),true);g.textC(()=>g.person('b','q'));
 g.receipt('b','q','red','receipt-2');assert.equal(g.person('b','q',{text:'Yes, version 2.'}).status,'answer-relayed');assert.deepEqual([g.answer('a','q'),g.answer('b','q')],['Yes, today.','Yes, version 2.']);
};
// An answer whose asking has a receipt was the one that older versions took over.
const yesByReceipt=g=>{g.receipt('a','q');assert.equal(g.person('a','q').status,'answer-relayed','the person says yes to the first');};
for(const [options,card] of [['equal options',{}],['other options',VERSION_2]]){
 it(`R15 caught: two marked questions, the same three values and key, ${options}, the first already answered by the person: the second is asked anew`,async t=>{
  const g=await garden(t);g.asked('a','q',RELEASE);yesByReceipt(g);const r=g.asked('b','q',{...RELEASE,...card});
  assert.equal(r.status,'applied');g.similar(r,'a/q');assert.deepEqual([r.similar[0].item,r.similar[0].question,r.similar[0].state],['page-7','May I publish?','answered']);askedAnew(g);
 });
 it(`R15 caught: the same with ${options}, the first open and the person asked it: not linked, and the yes is saved for the first alone`,async t=>{
  const g=await garden(t);g.asked('a','q',RELEASE);g.receipt('a','q');const r=g.asked('b','q',{...RELEASE,...card});
  assert.equal(r.status,'applied');g.similar(r,'a/q');assert.equal(r.similar[0].state,'open');
  assert.equal(g.person('a','q').status,'answer-relayed','the first gets it');askedAnew(g);
 });
}
it('R15 caught: the same with a check of a result: its reply names the similar question, and the yes to that one is not saved for it',async t=>{
 const g=await garden(t);g.asked('b','q',{red:'merge',item:'a',area:'docs/',question:'May it be merged?'});const r=g.check('a',{red_reason:'merge'});
 assert.equal(r.status,'blocked-decision',short(r));g.similar(r,'b/q');g.answeredByPerson('b','q');assert.equal(g.checkCard('a').answer,undefined);
 g.refused(()=>g.accept('a',{answer:words()}),'red-item-needs-human-escalation');
});
it('R15 caught: null comes for a marked matter: not linked, and the proof that the person was asked the first does not serve it',async t=>{
 const g=await garden(t);g.asked('a','q',RELEASE);g.chat('a','q');const r=g.asked('b','q',{red:null});assert.equal(r.status,'applied');g.similar(r,'a/q');
 g.textC(()=>g.person('b','q'),{from:'a/q'});assert.equal(g.person('a','q').status,'answer-relayed');assert.equal(g.open('b','q'),true);
});
const LINK={linkTo:{request_id:'a/q',reason:'the same step'}},OTHER={item:'page-9',question:'And the other page?'};
for(const [name,first,second] of [['a marked question to a marked one',RELEASE,RELEASE],['a marked question to an ordinary one',{red:null},RELEASE],['an ordinary question to a marked one',RELEASE,{red:null}]])
 it(`R15 caught: linkTo from ${name} is refused, and without linkTo it is taken`,async t=>{
  const g=await garden(t);g.asked('a','q',first);const card=g.card('b','q',{...OTHER,...second});
  const r=g.refused(()=>g.ask('b','q',card,LINK),'red-item-needs-human-escalation');assert.match(r.detail,/Send it without `linkTo`\./);
  assert.equal(g.asked('b','q',card).status,'applied');
 });
// One question held by two tasks of a project: it came over another hop, under its own number.
const twoHops=t=>garden(t,{tasks:['a','b'],more:{a:{correlationId:'job',caller:'Writer'},b:{correlationId:'job'}}});
for(const [name,field,change] of [['another question','question',{question:'May I close the shop?'}],['other options','options',{options:VERSION_2.options}],['another recommendation','recommendation',{recommendation:{answer:'No',reason:'It is late',reversible:true}}]])
 it(`R15 caught: the same request_id over another hop with ${name} is refused`,async t=>{
  const g=await twoHops(t);g.asked('a','q',{...RELEASE,correlation_id:'job'});g.chat('a','q');
  const before=g.bytes(),r=g.ask('b','q',{...g.cardOf('a','q'),...change});assert.equal(r.ok,false,short(r));assert.ok(r.differs?.some(one=>one.includes(field)),short(r));assert.equal(g.bytes(),before,'nothing is saved');
 });
it('R15 pass: the same request_id over another hop, unchanged: the person was asked it, and their answer is taken there',async t=>{
 const g=await twoHops(t);g.asked('a','q',{...RELEASE,correlation_id:'job'});g.chat('a','q');assert.equal(g.ask('b','q',g.cardOf('a','q')).ok,true);
 assert.equal(g.person('b','q').status,'answer-relayed');
});
it('R15 caught: two ordinary questions are linked, then the first is marked: the link ends, the answer of the person is saved for the first alone, and the other is answered by itself',async t=>{
 const g=await garden(t);g.asked('a','q',{red:null});assert.equal(g.asked('b','q',{...OTHER,red:null},LINK).status,'linked');
 const marked=g.short('a','q',{red_reason:'release'});assert.equal(marked.ok,false,short(marked));const [one]=g.freed(marked,'b/q');
 assert.deepEqual([one.requestId,one.question,one.questionCard?.request_id,one.relay??null],['b','q','b/q',null]);assert.match(one.next,/assignment-escalate/);
 g.chat('a','q');const r=g.person('a','q');assert.equal(r.status,'answer-relayed',short(r));g.freed(r,'b/q');assert.deepEqual([g.answer('a','q'),g.open('b','q')],['Yes, today.',true]);
 g.textC(()=>g.short('b','q'),{from:'a/q'});g.answeredByPerson('b','q',{text:'Yes, that page too.'});assert.equal(g.answer('b','q'),'Yes, that page too.');
});
it('R15 caught: the same where the linked question is the one that is marked: the first is on its own too',async t=>{
 const g=await garden(t);g.asked('a','q',{red:null});assert.equal(g.asked('b','q',{...OTHER,red:null},LINK).status,'linked');
 const asked=attempt(()=>g.api.escalateToHuman({project:g.project,requestId:'b',question:'q',at:now(),askedInChat:'And the other page?',red_reason:'release'}));assert.equal(asked.status,'asked-in-chat',short(asked));g.freed(asked,'a/q');
 assert.equal(g.person('b','q').status,'answer-relayed');assert.deepEqual([g.answer('b','q'),g.open('a','q')],['Yes, today.',true]);
 g.textC(()=>g.short('a','q'),{from:'b/q'});g.answeredByPerson('a','q');assert.equal(g.answer('a','q'),'Yes, today.');
});
it('R15 caught: below another Gardener the reply gives the finished card of the freed question, and it goes up and comes down by itself',async t=>{
 const {all:[low,top],send,card}=await levels(t,2);low.task('s',{correlationId:'job',caller:'Gardener 0'});low.asked('t0','q',card('q',{red:null}));
 assert.equal(low.asked('s','n',low.card('s','n',{...OTHER,red:null,correlation_id:'job'}),{linkTo:{request_id:'t0/q',reason:'the same step'}}).status,'linked');
 const [one]=low.freed(low.short('t0','q',{red_reason:'release'}),'s/n');assert.equal(one.questionCard?.request_id,'s/n');assert.ok(one.relay?.questionCard,short(one));
 const up=send(0,one.relay,'n');assert.equal(up.ok,true,short(up));top.textC(()=>top.short('t1','n'));
 const down=low.down('s','n',top.answeredByPerson('t1','n').relay.questionCard);assert.equal(down.ok,true,short(down));assert.deepEqual([low.answer('s','n'),low.open('t0','q')],['Yes, today.',true]);
});
// A card went up with null, and the word is given below. The reply holds what goes up; it adds the word there.
const taken=(level,task,relay,id=relay.eventId)=>{const r=level.event(task,id,{evidence:relay.evidence,questionCard:relay.questionCard});assert.deepEqual([r.ok,r.status],[true,'word-added'],short(r));return r;};
for(const id of ['q','q-again'])it(`a word given below reaches the Gardener above, sent ${id==='q'?'as the same event':'under a new event ID'}: only the person answers there, and that answer is saved below`,async t=>{
 const {all:[low,top],send,card}=await levels(t,2);assert.equal(send(0,low.asked('t0','q',card('q',{red:null})).relay,'q').ok,true);assert.equal(top.cardOf('t1','q').red_reason,null,'set-up: it went up with null');
 const word=low.short('t0','q',{red_reason:'release'});assert.equal(word.ok,false,short(word));taken(top,'t1',word.relay,id);
 assert.equal(top.cardOf('t1','q').red_reason,'release');top.textC(()=>top.short('t1','q'));top.textC(()=>top.person('t1','q'));
 const down=low.down('t0','q',top.answeredByPerson('t1','q').relay.questionCard);assert.equal(down.ok,true,short(down));assert.equal(low.answer('t0','q'),'Yes, today.');
});
it('the same for the check of a result: its reply holds the assignmentEvent for the way up',async t=>{
 for(const again of [undefined,'again']){
  const {all:[low,top]}=await levels(t,2),up=(sent,id=sent?.event?.id)=>top.event('t1',id,{...sent.event,id});
  assert.equal(up(low.check('t0',{red_reason:null,sources_checked:SOURCES}).assignmentEvent).ok,true,'set-up: the question goes up');const q=top.read('t1').history.at(-1).id;assert.equal(top.cardOf('t1',q).red_reason,null);
  const word=low.accept('t0',{answer:ownWords(),red_reason:'merge'});assert.equal(word.ok,false,short(word));const r=up(word.assignmentEvent,again);assert.deepEqual([r.ok,r.status],[true,'word-added'],short(r));
  top.textC(()=>top.full('t1',q),{word:'merge'});top.answeredByPerson('t1',q);const questionCard=top.cardOf('t1',q);
  assert.equal(low.accept('t0',{questionCard,answer:questionCard.answer}).status,'resumed');assert.equal(low.checkCard('t0').answer.text,'Yes, today.');
 }
});
it('the same over three levels: the one in the middle gives a relay again, and the answer comes down through all',async t=>{
 const {all:[low,middle,top],send,card}=await levels(t,3);const first=send(0,low.asked('t0','q',card('q',{red:null})).relay,'q');assert.equal(send(1,first.relay,'q').ok,true);
 const mid=taken(middle,'t1',low.short('t0','q',{red_reason:'release'}).relay);assert.ok(mid.relay?.questionCard,`the way further up: ${short(mid)}`);taken(top,'t2',mid.relay);
 top.textC(()=>top.short('t2','q'));let r=middle.down('t1','q',top.answeredByPerson('t2','q').relay.questionCard);assert.equal(r.ok,true,short(r));
 r=low.down('t0','q',r.relay.questionCard);assert.equal(r.ok,true,short(r));assert.equal(low.answer('t0','q'),'Yes, today.');
});
it('caught: a card that brings the word and something else is still other content, and one without the word leaves the word',async t=>{
 const {all:[low,top],send,card}=await levels(t,2),plain=low.asked('t0','q',card('q',{red:null})).relay;send(0,plain,'q');const {relay}=low.short('t0','q',{red_reason:'release'});
 for(const id of ['q','q-again'])for(const more of [{question:'May I delete it?'},{recommendation:{answer:'No',reason:'It is not ready',reversible:true}}]){
  const before=top.bytes(),r=top.event('t1',id,{evidence:relay.evidence,questionCard:{...relay.questionCard,...more}});assert.equal(r.ok,false,short(r));assert.equal(top.bytes(),before,'nothing is saved');
 }
 taken(top,'t1',relay);
 for(const id of ['q','q-again']){assert.equal(send(0,plain,id).ok,true);assert.equal(top.cardOf('t1','q').red_reason,'release');}
 top.textC(()=>top.short('t1','q'));
});
it('R15: each relay that freed names is taken above, also for a question that was sent before',async t=>{
 const {all:[low,top],send,card}=await levels(t,2);for(const id of ['s','m'])low.task(id,{correlationId:'job',caller:'Gardener 0'});const same=(id,red)=>low.card(id,'q',{red,correlation_id:'job'});
 send(0,low.asked('t0','q',card('q',{red:null})).relay,'q');assert.equal(low.asked('s','q',same('s',null)).status,'linked','set-up: the second waits with the first');
 const marked=low.asked('m','q',same('m','release')),freed=low.freed(marked,'t0/q','s/q');
 for(const one of freed){assert.ok(one.relay?.questionCard,short(one));const r=top.event('t1','up-'+one.requestId,{evidence:one.relay.evidence,questionCard:one.relay.questionCard});assert.equal(r.ok,true,short(r));}
 assert.equal(top.cardOf('t1','q').red_reason,'release');assert.equal(send(0,marked.relay,'up-m').ok,true);
 for(const [id,own] of [['q','t0'],['up-s','s'],['up-m','m']]){top.textC(()=>top.full('t1',id));const r=low.down(own,'q',top.answeredByPerson('t1',id).relay.questionCard);assert.equal(r.ok,true,short(r));assert.equal(low.answer(own,'q'),'Yes, today.');}
});
it('R6 pass: a card with release and red_from, where the program writes another word of the matter: the same event or card again is a repetition',async t=>{
 const g=await garden(t),at=now();g.asked('a','q',{red:'money'});const card=g.card('b','q',{red:'release',red_from:{request_id:'x/q',red_reason:'release',at}});
 const first=g.ask('b','q',card);assert.equal(first.ok,true,short(first));assert.equal(g.cardOf('b','q').red_reason,'money','set-up: the later word is written');const kept=g.bytes();
 for(const id of ['q','q-again']){const r=g.ask('b',id,card);assert.equal(r.ok,true,short(r));assert.ok(['duplicate-ignored','replay'].includes(r.status),short(r));assert.equal(g.bytes(),kept,'nothing changes');}
});
it('R15 pass: "yes to all" in one message: each question is asked and answered under its own request_id, and both are saved',async t=>{
 const g=await garden(t);g.asked('a','q',RELEASE);g.asked('b','q',RELEASE);g.chat('a','q','May both go out?');g.chat('b','q','May both go out?');
 for(const id of ['a','b'])assert.equal(g.person(id,'q',{text:'Yes to all.'}).status,'answer-relayed');assert.deepEqual([g.answer('a','q'),g.answer('b','q')],['Yes to all.','Yes to all.']);
});
it('R15 pass: a marked question over three levels: the answer of the person reaches the asker by its request_id',async t=>{
 const {all,send,card}=await levels(t,3);let r=all[0].asked('t0','q',card('q',RELEASE));for(const n of [0,1]){r=send(n,r.relay,'q');assert.equal(r.ok,true,short(r));}
 r=all[2].answeredByPerson('t2','q');for(const n of [1,0]){r=all[n].down('t'+n,'q',r.relay.questionCard);assert.equal(r.status,'answer-relayed',short(r));}
 assert.deepEqual(all.map((g,n)=>g.answer('t'+n,'q')),['Yes, today.','Yes, today.','Yes, today.']);
});

// ---- rule 15, neither is marked ----
for(const [name,item] of [['an empty item',''],['no item',undefined]]){
 const card={red:null,question:GO_ON,item,dedup_key:'one-key'};
 it(`R15 caught: two ordinary cards with ${name} in two tasks are not linked, and the answer to one is not saved for the other`,async t=>{
  const g=await garden(t);assert.equal('item' in g.card('a','q',card).origin,item!==undefined,'set-up');g.asked('a','q',card);assert.notEqual(g.asked('b','q',card).status,'linked');
  assert.equal(g.full('a','q').status,'answer-relayed');assert.deepEqual([g.answer('a','q'),g.open('b','q')],['Yes.',true]);
 });
 it(`R15 caught: two ordinary cards with ${name} in two tasks: an answer given earlier is not taken over`,async t=>{
  const g=await garden(t);g.asked('a','q',card);assert.equal(g.full('a','q').ok,true);assert.notEqual(g.asked('b','q',card).status,'answer-reused');assert.equal(g.open('b','q'),true);
 });
}
const TWO=[{red:null,dedup_key:'one-key'},{red:null,dedup_key:'one-key',question:'May I close the shop?'}];
it('R15 caught: two different ordinary questions with the same written key are not linked',async t=>{
 const g=await garden(t);g.asked('a','q',TWO[0]);assert.notEqual(g.asked('b','q',TWO[1]).status,'linked');
 assert.equal(g.full('a','q').status,'answer-relayed');assert.deepEqual([g.answer('a','q'),g.open('b','q')],['Yes.',true]);
});
it('R15 caught: nor where an older version had linked them by the key',async t=>{
 const g=await garden(t);g.asked('a','q',TWO[0]);g.asked('b','q',TWO[1]);g.oldLink('b','q','a','q',false);
 assert.equal(g.full('a','q').status,'answer-relayed');assert.deepEqual([g.answer('a','q'),g.open('b','q')],['Yes.',true]);
 assert.equal(g.short('b','q',{answer:'No.'}).status,'answer-relayed','and it is answered by itself');assert.equal(g.answer('b','q'),'No.');
});
it('R15 pass: two ordinary questions of the same matter with an equal key, the first open: linked, and one answer settles both',async t=>{
 const g=await garden(t);g.asked('a','q',{red:null});assert.equal(g.asked('b','q',{red:null}).status,'linked');
 assert.equal(g.full('a','q').status,'answer-relayed');assert.deepEqual([g.answer('a','q'),g.answer('b','q')],['Yes.','Yes.']);
});
it('R15 pass: linkTo with a reason links another question, as before',async t=>{
 const g=await garden(t);g.asked('a','q',{red:null});assert.equal(g.asked('b','q',{red:null,item:'page-9',question:'And the other page?'},{linkTo:{request_id:'a/q',reason:'the same step'}}).status,'linked');
 assert.equal(g.short('a','q').status,'answer-relayed');assert.deepEqual([g.answer('a','q'),g.answer('b','q')],['Yes.','Yes.']);
});
it('R15, R7: two tasks of one session both ask "May I go on?" without a card, the first marked: not linked, no mark, asked about once',async t=>{
 const g=await garden(t,{more:{a:{session:'chat/writer'},b:{session:'chat/writer'}}});
 g.said('a','q',GO_ON,{red_reason:'release'});const r=g.said('b','q',GO_ON,{red_reason:null}),card=g.cardOf('b','q');
 assert.notEqual(r.status,'linked');assert.deepEqual([card.red_reason,card.red_from,card.matter_item],[null,undefined,'b']);
 g.textD(()=>g.short('b','q'),'a/q');assert.equal(g.short('b','q',{other_matter:['a/q']}).status,'answer-relayed');
 g.said('b','q2',GO_ON,{red_reason:null});assert.equal(g.short('b','q2').status,'answer-relayed','not asked about again');
});

// ---- the change-over ----
it('change-over, pass: a card that came back for the missing field is taken with it',async t=>{
 const g=await garden(t);returnedA(g,()=>g.ask('a','q',{}));assert.equal(g.asked('a','q',{red:null}).status,'applied');assert.equal(g.short('a','q').status,'answer-relayed');
});
it('change-over, pass: an answered card without the field stays as it is',async t=>{
 const g=await garden(t);g.asked('a','q',{red:null});assert.equal(g.full('a','q').ok,true);g.change('a',r=>notSaid(r.history.find(h=>h.id==='q').questionCard));
 const before=g.cardOf('a','q');assert.equal(g.api.recordEvent({project:g.project,requestId:'a',event:{id:'s',event:'started',requestId:'a',evidence:'message 5',at:now()}}).ok,true);
 assert.deepEqual(g.cardOf('a','q'),before);
});
it('change-over, caught: an open card without the field follows rule 5',async t=>{
 const g=await garden(t);g.old('a','q',notSaid);textB(g,()=>g.full('a','q'));assert.equal(g.full('a','q',{},{red_reason:null}).status,'answer-relayed');assert.equal(g.answer('a','q'),'Yes.');
});
it('change-over, caught: an open card without the field and with reversible false gets its word when it is next saved',async t=>{
 const g=await garden(t);g.old('a','q',c=>{notSaid(c);c.recommendation.reversible=false;});g.chat('a','q');assert.equal(g.cardOf('a','q').red_reason,'irreversible');
});
it('change-over, caught: a question passed on up while not said comes back from there',async t=>{
 const {all:[low,top],send}=await levels(t,2),r=low.said('t0','q',GO_ON);assert.equal('red_reason' in r.relay.questionCard,false,'set-up: the card says nothing');
 returnedA(top,()=>send(0,r.relay,'q'));
});
it('change-over, pass: a very old question, saved without any card, is answered with null',async t=>{
 const g=await garden(t);g.change('a',r=>r.history.push({id:'q',event:'blocked',requestId:'a',at:now(),evidence:'message 2',question:GO_ON}));
 const r=attempt(()=>g.short('a','q',{red_reason:null}));assert.equal(r.status,'answer-relayed',short(r));assert.equal(g.answer('a','q'),'Yes.');
});
it('change-over, caught: a very old question, saved without any card, is not answered with a word: it has to come anew with a card',async t=>{
 const g=await garden(t);g.change('a',r=>r.history.push({id:'q',event:'blocked',requestId:'a',at:now(),evidence:'message 2',question:GO_ON}));
 const r=g.refused(()=>g.short('a','q',{red_reason:'money'}),'who-decides-not-said');says(r,/new event/);says(r,/card/);
});
it('change-over, R7 pass: other_matter beside a short answer to a very old question without a card is kept: it is not asked about again',async t=>{
 const g=await garden(t);g.change('a',r=>r.history.push({id:'q',event:'blocked',requestId:'a',at:now(),evidence:'message 2',question:GO_ON}));g.asked('b','m',{red:'release',question:GO_ON,area:'docs/'});
 g.textD(()=>g.short('a','q',{red_reason:null}),'b/m');assert.equal(g.short('a','q',{red_reason:null,other_matter:['b/m']}).status,'answer-relayed');assert.equal(g.answer('a','q'),'Yes.');
 g.said('a','q2',GO_ON,{red_reason:null});const r=g.short('a','q2');assert.equal(r.status,'answer-relayed',short(r));
});
it('change-over, R6 caught: such a question of a marked matter is refused and names the way: a new event with a question card',async t=>{
 const g=await garden(t);g.change('a',r=>r.history.push({id:'q',event:'blocked',requestId:'a',at:now(),evidence:'message 2',question:GO_ON}));g.asked('b','m',{red:'release',question:GO_ON,item:'a',area:'docs/'});
 says(g.textC(()=>g.short('a','q',{red_reason:null})),/new event with a question card/);
});

// ---- a word can always be added ----
it('a word beside assignment-escalate is saved on a question that had null, and only the person answers it',async t=>{
 const g=await garden(t);g.asked('a','q',{red:null});const r=attempt(()=>g.api.escalateToHuman({project:g.project,requestId:'a',question:'q',at:now(),askedInChat:'May the page go out?',red_reason:'money'}));
 assert.equal(r.status,'asked-in-chat',short(r));assert.equal(g.cardOf('a','q').red_reason,'money');g.textC(()=>g.short('a','q'),{word:'money'});
 assert.equal(g.person('a','q').status,'answer-relayed');assert.equal(g.answer('a','q'),'Yes, today.');
});
const REQUEST={'the time is missing, asked in the chat':()=>({askedInChat:'May the page go out?'}),
 'the time is missing, with a receipt':()=>({item:'item-1',bindings:{attention_mark:{red:'person'}},receipt:{publisher_receipt:'receipt-1',readback:{item:'item-1',mark:'person'}}}),
 'the level is unknown':()=>({at:now(),level:'purple',askedInChat:'May the page go out?'}),'the level is unknown and nobody was asked yet':()=>({at:now(),level:'purple'})};
for(const [name,more] of Object.entries(REQUEST))it(`a word beside assignment-escalate, and ${name}: nothing is saved, not even the word`,async t=>{
 const g=await garden(t);g.asked('a','q',{red:null});const before=g.bytes(),r=attempt(()=>g.api.escalateToHuman({project:g.project,requestId:'a',question:'q',red_reason:'money',...more()}));
 assert.equal(r.ok,false,short(r));assert.notEqual(r.status,'threw',short(r));assert.equal(g.bytes(),before,'nothing is saved');
});
it('a card from below with null that brings an asking at level red of its own is marked, and the asking is no proof',async t=>{
 const g=await garden(t);g.asked('a','q',{red:null,human_escalation:{item:'item-1',level:'red',mark:'person',publisher_receipt:'receipt-0',raised_at:now()}});
 assert.equal(g.cardOf('a','q').red_reason,'authority');g.textC(()=>g.short('a','q'),{word:'authority'});g.textC(()=>g.person('a','q'),{word:'authority'});
 g.answeredByPerson('a','q');assert.equal(g.answer('a','q'),'Yes, today.');
});

// ---- the same inputs through the commands ----
it('the commands take the new fields from their file',async t=>{
 const g=await garden(t),event=(requestId,more)=>g.command('assignment-event',{requestId,event:{id:'q',event:'blocked',requestId,evidence:'message 2',at:now(),question:GO_ON,sources_checked:SOURCES,...more}});
 assert.equal(event('a',{}).who_decides,'not-said');
 g.refused(()=>g.command('assignment-answer',{requestId:'a',question:'q',answer:'Yes.',answeredBy:'Gardener',at:now()}),'who-decides-not-said',TEXT.B);
 assert.equal(g.command('assignment-answer',{requestId:'a',question:'q',answer:'Yes.',answeredBy:'Gardener',at:now(),red_reason:null}).status,'answer-relayed');
 assert.equal(event('b',{red_reason:'release'}).ok,true);assert.equal(g.cardOf('b','q').red_reason,'release');
 assert.equal(event('c',{red_reason:null}).ok,true);const found={requestId:'c',question:'q',at:now(),found:{source:'file',where:'notes.md',value:'yes'}};
 g.textD(()=>g.command('question-resolve',found),'b/q');assert.equal(g.command('question-resolve',{...found,other_matter:['b/q']}).ok,true);assert.equal(g.open('c','q'),false);
});
