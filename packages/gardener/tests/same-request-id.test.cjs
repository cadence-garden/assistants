'use strict';
// One request_id stands for one question: the same question, options and recommendation. Two cards that share
// an ID and differ in one of these are two questions, whatever way they came. And what a reply says when a word
// comes later: which answer stands, what was saved, and which way is open to this Gardener.
const test=require('node:test'),assert=require('node:assert/strict');
const {needBase,garden,levels,now,words,ownWords,attempt,says,short,GO_ON}=require('./person-matter-world.cjs');
const it=(name,run)=>test(name,{skip:needBase},run);
const DIFFERENT={
 question:{question:'May I close the shop?'},
 options:{options:[{option:'Both pages',consequence:'All is on the site'},{option:'None',consequence:'All waits'}]},
 recommendation:{recommendation:{answer:'No',reason:'It is late',reversible:true}}};
const YES='Yes, today.';
const namesField=(r,field)=>assert.ok(r.differs?.some(one=>one.split('.').at(-1)===field),`the reply names ${field}: ${short(r)}`);
// Refused, and not one byte changed.
const keepsAll=(g,call)=>{const before=g.bytes(),r=call();assert.equal(r.ok,false,short(r));assert.notEqual(r.status,'threw',short(r));assert.equal(g.bytes(),before,'nothing is saved');return r;};
const otherContent=(g,call,field)=>{const r=keepsAll(g,call);assert.deepEqual([r.status,r.reason],['refused','known-key-other-content'],short(r));namesField(r,field);return r;};
const personAnswers=(g,id,q='q',text=YES)=>{g.chat(id,q);const r=g.person(id,q,{text});assert.equal(r.status,'answer-relayed',short(r));assert.equal(g.answer(id,q),text);};

// ---- the second card arrives ----

// Two helpers of one job. The question of the Writer comes straight to task `a`; that of the Reader goes over
// the Gardener below, who holds task `b`. Both helpers call their question `q1`.
const oneJob=async t=>{
 const top=await garden(t,{tasks:['a','b'],more:{a:{correlationId:'job'},b:{correlationId:'job',recipient:'Gardener 0'}}});
 const low=await garden(t,{above:'b',tasks:['r'],more:{r:{correlationId:'job',caller:'Gardener 0'}}});
 const card=(g,id,more)=>g.card(id,'q',{request_id:'q1',correlation_id:'job',red:null,...more});let relay;
 return {top,
  straight:(more={})=>top.ask('a','q',card(top,'a',more)),
  over:(more={})=>{
   if(!relay){const sent=low.ask('r','q',card(low,'r',more));assert.ok(sent.relay?.questionCard,`set-up: the Gardener below sends it up: ${short(sent)}`);relay=sent.relay;}
   return top.event('b','q',{evidence:relay.evidence,questionCard:relay.questionCard});
  }};
};
const STATES={
 'open':()=>{},'answered by the Gardener':(g,id)=>assert.equal(g.full(id,'q').ok,true),
 'marked later':(g,id)=>assert.equal(g.short(id,'q',{red_reason:'release'}).ok,false),
 'marked later and answered by the person':(g,id)=>{g.short(id,'q',{red_reason:'release'});personAnswers(g,id);},
 'marked at once':()=>{},'marked at once and answered by the person':(g,id)=>personAnswers(g,id)};
for(const [field,change] of Object.entries(DIFFERENT))for(const [state,then] of Object.entries(STATES))for(const order of ['the straight one first','the one over another Gardener first'])
 it(`caught: two questions of one job with one request_id and another ${field}; ${order}, ${state}: the second is refused`,async t=>{
  const {top,straight,over}=await oneJob(t),red=state.startsWith('marked at once')?'release':null,isStraight=order==='the straight one first',[one,two]=isStraight?[straight,over]:[over,straight],[first,second]=isStraight?['a','b']:['b','a'];
  const r=one({red});assert.equal(r.ok,true,`set-up: the first is taken: ${short(r)}`);then(top,first);
  const refused=otherContent(top,()=>two({red,...change}),field);assert.match(refused.detail,/new `?request_id/);assert.match(refused.detail,/Nothing was saved/);
  assert.equal(top.cardOf(second,'q'),undefined);
 });
for(const red of [null,'release'])it(`pass: the same card over another Gardener, ${red?'marked':'without a mark'}, is the same question, and one answer is enough`,async t=>{
 for(const answered of [false,true]){
  const {top,straight,over}=await oneJob(t);assert.equal(straight({red}).ok,true);const answer=()=>red?personAnswers(top,'a'):assert.equal(top.full('a','q').ok,true);
  if(answered)answer();const r=over({red});assert.equal(r.ok,true,short(r));assert.ok(top.cardOf('b','q'),'it is taken');
  if(!answered)answer();
  // What the person said, or was asked, counts there as well.
  if(top.answer('b','q')===undefined){const taken=red?top.person('b','q'):top.full('b','q');assert.equal(taken.ok,true,short(taken));}
  assert.equal(top.answer('b','q'),top.answer('a','q'));
 }
});
// ---- two cards that an older version saved under one ID ----

// `tie` is what that version wrote between them.
const TIES={
 'without a link':()=>{},
 'with a saved link':g=>{
  g.change('b',r=>{r.history.find(h=>h.id==='q').linkedTo={requestId:'a',eventId:'q',request_id:'q1'};});
  g.change('a',r=>{(r.history.find(h=>h.id==='q').questionCard.linked_askers??=[]).push({request_id:'q1',return_to:'Writer',checkpoint_ref:'docs/page.md',linked_at:now()});});
 }};
const saved=async(t,change,tie=()=>{},red=null)=>{
 const g=await garden(t,{more:{a:{correlationId:'job'},b:{correlationId:'job'}}});
 for(const [id,more] of [['a',{}],['b',{item:'page-8',question:'What else?'}]])g.asked(id,'q',{correlation_id:'job',red,...more});
 // Straight into the files: the ID on the card and in its chain, and the content of the second.
 for(const id of ['a','b'])g.change(id,r=>{const h=r.history.find(e=>e.id==='q');Object.assign(h,JSON.parse(JSON.stringify(h).replaceAll(`"${id}/q`,'"q1')));
  if(id==='b')h.questionCard={...h.questionCard,...Object.fromEntries(['question','options','recommendation','origin','dedup_key'].map(k=>[k,g.cardOf('a','q')[k]])),...change};});
 tie(g);assert.deepEqual([g.cardOf('a','q').request_id,g.cardOf('b','q').request_id],['q1','q1'],'set-up: one ID on both');assert.deepEqual([g.open('a','q'),g.open('b','q')],[true,true]);
 return g;
};
for(const [field,change] of Object.entries(DIFFERENT))for(const [name,tie] of Object.entries(TIES)){
 it(`caught: saved earlier under one request_id with another ${field}, ${name}: an answer to one never reaches the other`,async t=>{
  for(const form of ['short','full'])for(const [one,other] of [['a','b'],['b','a']]){
   const g=await saved(t,change,tie),r=g[form](one,'q');assert.equal(r.ok,true,`${form}, ${one}: ${short(r)}`);
   assert.deepEqual([g.answer(one,'q'),g.answer(other,'q'),g.open(other,'q')],['Yes.',undefined,true],`${form} to ${one}`);
   const own=g[form](other,'q',form==='short'?{answer:'No.'}:{text:'No.'});assert.equal(own.ok,true,short(own));assert.deepEqual([g.answer(one,'q'),g.answer(other,'q')],['Yes.','No.']);
  }
 });
 it(`caught: the same with another ${field}, ${name}: the person was asked one, and that is no proof for the other`,async t=>{
  for(const ask of ['chat','receipt'])for(const [one,other] of [['a','b'],['b','a']]){
   const g=await saved(t,change,tie,'release');g[ask](one,'q');g.textC(()=>g.person(other,'q'));
   assert.equal(g.person(one,'q').status,'answer-relayed');assert.deepEqual([g.answer(one,'q'),g.open(other,'q')],[YES,true]);personAnswers(g,other,'q','No, never.');assert.equal(g.answer(one,'q'),YES);
  }
 });
 it(`caught: the same with another ${field}, ${name}: one is marked and answered by the person: the other has no answer and gets its own`,async t=>{
  for(const [one,other] of [['a','b'],['b','a']]){
   const g=await saved(t,change,tie);assert.equal(g.short(one,'q',{red_reason:'release'}).ok,false);personAnswers(g,one);
   assert.equal(g.open(other,'q'),true,`${one} was answered`);personAnswers(g,other,'q','No, never.');assert.equal(g.answer(one,'q'),YES);
  }
 });
}
for(const [field,change] of Object.entries(DIFFERENT))it(`caught: the same with another ${field}, where the second had taken over the answer of the first: a newer answer to the first does not come along`,async t=>{
 for(const person of [false,true]){
  const g=await saved(t,change);assert.equal(g.full('a','q').ok,true);const {answer}=g.cardOf('a','q');
  g.change('b',r=>{const h=r.history.find(e=>e.id==='q');h.reusedFrom={requestId:'a',eventId:'q',request_id:'q1'};h.questionCard.answer=answer;});
  if(person){g.short('a','q',{red_reason:'release'});g.chat('a','q');}
  const r=g[person?'person':'full']('a','q',{text:'No, never.',revision:2,supersedes:'1'});assert.equal(r.ok,true,short(r));
  assert.deepEqual([g.answer('a','q'),g.answer('b','q')],['No, never.','Yes.']);
 }
});
// Only what a card gives is compared. On the way up a decision needs both fields; the same event again, a card from
// above and an older file may leave them out.
for(const field of ['options','recommendation'])it(`pass: a card that leaves out its ${field} is no other question`,async t=>{
 const cut=card=>{const c=structuredClone(card);delete c[field];return c;};
 for(const red of [null,'release']){const g=await garden(t);g.asked('a','q',{red});const kept=g.bytes(),r=g.ask('a','q',cut(g.card('a','q',{red})));assert.equal(r.ok,true,short(r));assert.equal(g.bytes(),kept);}
 const low=await garden(t,{above:'all'});low.asked('a','q',{red:'release'});const down=low.down('a','q',cut({...low.cardOf('a','q'),asked_in_chat:{words:'May it go out?',at:now()},answer:words()}));assert.equal(down.status,'answer-relayed',short(down));assert.equal(low.answer('a','q'),YES);
 const old=await saved(t,{[field]:undefined},TIES['with a saved link']);assert.equal(old.full('a','q').ok,true);assert.deepEqual([old.answer('a','q'),old.answer('b','q')],['Yes.','Yes.'],'the same question, and one answer for both');
});

// ---- an answered card comes down ----

for(const [field,change] of Object.entries(DIFFERENT))for(const red of [null,'release']){
 const answered=card=>({...card,...change,...(red?{asked_in_chat:{words:'May it go out?',at:now()},answer:words()}:{answer:ownWords({text:YES,decided_by:'Top Gardener'})})});
 it(`caught: from above comes the right request_id with another ${field}, ${red?'for the person':'ordinary'}: assignment-answer refuses it in every form`,async t=>{
  const g=await garden(t,{above:'all'});g.asked('a','q',{red});const questionCard=answered(g.cardOf('a','q')),{answer}=questionCard;
  for(const beside of [{},{answer:answer.text,answeredBy:answer.decided_by},{cardAnswer:answer}])
   otherContent(g,()=>attempt(()=>g.api.relayAnswer({project:g.project,requestId:'a',question:'q',at:now(),questionCard,...beside})),field);
  const right={...questionCard,...Object.fromEntries(Object.keys(change).map(k=>[k,g.cardOf('a','q')[k]]))};
  assert.equal(g.down('a','q',right).status,'answer-relayed','the right card is taken afterwards');assert.equal(g.answer('a','q'),YES);
 });
 it(`caught: the same with another ${field}, ${red?'for the person':'ordinary'}, in accept-answer`,async t=>{
  const g=await garden(t,{above:'all'});assert.equal(g.check('a',{red_reason:red}).status,'blocked-decision','set-up: the check asks');const questionCard=answered(g.checkCard('a'));
  otherContent(g,()=>g.accept('a',{questionCard,answer:questionCard.answer}),field);
  const right={...questionCard,...Object.fromEntries(Object.keys(change).map(k=>[k,g.checkCard('a')[k]]))};
  assert.equal(g.accept('a',{questionCard:right,answer:right.answer}).status,'resumed','the right card is taken afterwards');assert.equal(g.checkCard('a').answer.text,YES);
 });
}

// A word that is none of the nine says nothing: neither the word nor the answer beside it is taken.
const noWord=(g,call)=>{const r=keepsAll(g,call);assert.deepEqual([r.status,r.missing],['returned-unexecuted',['red_reason']],short(r));};
for(const word of ['soon',''])for(const red of [null,'release']){
 const name=`from above comes a card with ${JSON.stringify(word)} as red_reason, the question here ${red?'marked':'without a mark'}`;
 for(const form of ['short','full'])it(`caught: ${name}: assignment-answer, ${form}, saves nothing`,async t=>{
  const g=await garden(t,{above:'all'});g.asked('a','q',{red});const card={...g.cardOf('a','q'),red_reason:word},answer=ownWords({decided_by:'Top Gardener'});
  noWord(g,()=>form==='short'?g.short('a','q',{questionCard:card}):g.down('a','q',{...card,answer}));
  assert.deepEqual([g.cardOf('a','q').red_reason,g.open('a','q')],[red,true],'neither marked nor answered');
  if(!red)assert.equal(g.down('a','q',{...card,red_reason:null,answer}).status,'answer-relayed','without that word it is taken');
 });
 it(`caught: ${name}: accept-answer saves nothing`,async t=>{
  const g=await garden(t,{above:'all'});assert.equal(g.check('a',{red_reason:red}).status,'blocked-decision','set-up: the check asks');const answer=ownWords({decided_by:'Top Gardener'}),card={...g.checkCard('a'),red_reason:word,answer};
  noWord(g,()=>g.accept('a',{questionCard:card,answer}));
  assert.deepEqual([g.checkCard('a').red_reason,g.checkCard('a').answer??undefined],[red,undefined],'neither marked nor answered');
  if(!red)assert.equal(g.accept('a',{questionCard:{...card,red_reason:null},answer}).status,'resumed','without that word it is taken');
 });
}

// ---- a word comes later ----

const wordAdded=r=>{assert.deepEqual([r.ok,r.status],[true,'word-added'],short(r));return r;};
for(const form of ['short','full'])for(const id of ['q','q-again'])it(`word-added names the answer that the Gardener gave before, in the ${form} form, the card sent ${id==='q'?'again':'under a new event ID'}`,async t=>{
 const g=await garden(t);g.asked('a','q',{red:null});assert.equal(g[form]('a','q').ok,true);const r=wordAdded(g.ask('a',id,g.card('a','q',{red:'release'})));
 assert.deepEqual(r.answered_before?.map(one=>[one.request_id,one.answer]),[['a/q','Yes.']],short(r));
 assert.match(r.detail,/Gardener/);assert.match(r.detail,/until[^.]*person[^.]*(replace|place)/);assert.match(r.detail,/assignment-escalate/);
 // What the reply says holds: the person's own answer takes its place.
 assert.equal(g.answer('a','q'),'Yes.');g.chat('a','q');const full=form==='full'?{revision:2,supersedes:'1'}:{},done=g.person('a','q',full);assert.equal(done.ok,true,short(done));assert.equal(g.cardOf('a','q').answer.text,YES);
});
it('word-added below another Gardener names the earlier answer too, and the way that is open there',async t=>{
 const g=await garden(t,{above:'all'});g.asked('a','q',{red:null});assert.equal(g.full('a','q').ok,true);const r=wordAdded(g.ask('a','q',{red:'release'}));
 assert.deepEqual(r.answered_before?.map(one=>[one.request_id,one.answer]),[['a/q','Yes.']],short(r));assert.doesNotMatch(JSON.stringify(r),/assignment-escalate/);says(r,/caller Gardener/);
});
it('word-added names no answer where there is none, and an answer of the person is never named so',async t=>{
 const g=await garden(t);g.asked('a','q',{red:null});assert.equal(wordAdded(g.ask('a','q',{red:'release'})).answered_before,undefined);
 g.asked('b','q',{red:null,item:'page-8'});personAnswers(g,'b');for(const red of ['release',g.cardOf('b','q').red_reason])assert.equal(g.ask('b','q',{red,item:'page-8'}).answered_before,undefined);
});
for(const linked of [true,false])it(`a word on the card beside a full answer is saved, although the answer is refused; the question is ${linked?'':'not '}linked`,async t=>{
 const g=await garden(t);g.asked('a','q',{red:null});assert.equal(g.asked('b','q',linked?{red:null}:{red:null,item:'page-8'}).status,linked?'linked':'applied');
 const r=g.full('b','q',{},{questionCard:{...g.cardOf('b','q'),red_reason:'release'}});assert.equal(r.ok,false,short(r));
 assert.equal(g.cardOf('b','q').red_reason,'release','the word is saved');says(r,/(mark|word) is saved/i);assert.deepEqual([g.open('a','q'),g.open('b','q')],[true,true]);
 g.textC(()=>g.short('b','q'));
});
for(const [name,beside,red] of [['a word beside a card with null','money',null],['a word beside a card with another word','money','release']])it(`caught: ${name}: refused, and nothing is saved`,async t=>{
 const g=await garden(t);says(keepsAll(g,()=>g.ask('a','q',{red},{red_reason:beside})),/red_reason/);assert.equal(g.cardOf('a','q'),undefined);
 assert.equal(g.ask('a','q',{red:'money'}).ok,true,'with one word it is taken');
});
it('pass: the same word twice, or only the one on the card',async t=>{
 for(const [beside,red] of [[{red_reason:'money'},'money'],[{red_reason:null},null],[{},'money'],[{},null]]){const g=await garden(t);assert.equal(g.asked('a','q',{red},beside).status,'applied');assert.equal(g.cardOf('a','q').red_reason,red);}
});
it('where only the mark was saved, no reply says that nothing was saved',async t=>{
 const onlyMark=(g,r)=>{assert.equal(r.ok,false,short(r));assert.deepEqual([g.cardOf('a','q').red_reason,g.open('a','q')],['release',true],'the mark is saved and the answer is not');says(r,/mark is saved/i);assert.doesNotMatch(JSON.stringify(r),/nothing was saved/i,short(r));assert.equal(r.changed,true);assert.ok(r.writes.length);};
 // The person's answer comes down with the word, and beside it stand other words.
 for(const beside of [{cardAnswer:words({text:'No, never.'})},{answer:'No, never.',answeredBy:'the person'}]){
  const g=await garden(t,{above:'all'});g.asked('a','q',{red:null});const at=now(),questionCard={...g.cardOf('a','q'),red_reason:'release',asked_in_chat:{words:'May it go out?',at},answer:words()};
  onlyMark(g,attempt(()=>g.api.relayAnswer({project:g.project,requestId:'a',question:'q',at:now(),questionCard,...beside})));
 }
 for(const above of [undefined,'all'])for(const form of ['short','full']){
  const g=await garden(t,above?{above}:{});g.asked('a','q',{red:null});const questionCard={...g.cardOf('a','q'),red_reason:'release'};
  onlyMark(g,form==='short'?g.short('a','q',{questionCard}):g.full('a','q',{},{questionCard}));
 }
});
it('word-added with other evidence says that the new evidence is not saved, and with the same evidence it does not',async t=>{
 for(const [evidence,other] of [['message 9',true],['message 2',false]]){
  const g=await garden(t);g.asked('a','q',{red:null});const r=wordAdded(g.ask('a','q',{red:'release'},{evidence}));
  assert.equal(/evidence[^.]*not saved|not saved[^.]*evidence/i.test(r.detail),other,short(r));assert.equal(g.read('a').history.find(h=>h.id==='q').evidence,'message 2');
 }
});

// ---- below another Gardener ----

// Only the top Gardener puts a question to the person, so no refusal below may send anybody that way.
const BELOW={
 'a short answer':g=>g.short('a','q'),'a full answer':g=>g.full('a','q'),'words of the person without a card from above':g=>g.person('a','q'),
 'an answer found in a file':g=>g.found('a','q'),'a word given with a short answer':g=>g.short('b','q',{red_reason:'money'}),'a word given with a full answer':g=>g.full('b','q',{},{red_reason:'money'}),
 'a short answer to null of a marked matter':g=>g.short('c','q'),'a full answer to null of a marked matter':g=>g.full('c','q')};
for(const [name,send] of Object.entries(BELOW))it(`below another Gardener the refusal of ${name} names the way up, and not assignment-escalate`,async t=>{
 const g=await garden(t,{above:'all'});g.asked('a','q',{red:'release'});g.said('b','q',GO_ON);g.asked('c','q',{red:null});
 const r=send(g);assert.deepEqual([r.ok,r.status],[false,'refused'],short(r));assert.doesNotMatch(JSON.stringify(r),/assignment-escalate/,short(r));says(r,/caller Gardener/);
});
it('below another Gardener the refusals of accept-answer and of the form for an answer do not name assignment-escalate either',async t=>{
 const g=await garden(t,{above:'all'});assert.equal(g.check('a',{red_reason:'merge'}).status,'blocked-decision');g.asked('b','q',{red:'release'});
 for(const answer of [ownWords(),words()]){const r=keepsAll(g,()=>g.accept('a',{answer}));assert.doesNotMatch(JSON.stringify(r),/assignment-escalate/);says(r,/caller Gardener/);}
 const {way}=await import(require('node:url').pathToFileURL(require('node:path').join(require('./person-matter-world.cjs').SUBJECT,'lib/way.mjs')).href);
 const r=keepsAll(g,()=>way({project:g.project,now:now(),form:{kind:'answer',requestId:'b',question:'q',words:'Yes.',reading:'It goes out.',how_to_undo:null}}));assert.doesNotMatch(JSON.stringify(r.faults),/assignment-escalate/,short(r.faults));
});
// Where only the Publisher's receipt counts, the receipt is the business of the top Gardener too.
const RECEIPT_ONLY={
 'a Publisher is there':(put)=>put('.cadence/publisher/bindings/tracker.json',{}),
 'the project states it':(put,own)=>put('package.json',{...own,cadence:{...own.cadence,personQuestions:'mark'}})};
for(const [name,set] of Object.entries(RECEIPT_ONLY))it(`below another Gardener, where only a receipt counts because ${name}, a refusal names the way up too`,async t=>{
 const fs=require('node:fs'),path=require('node:path'),g=await garden(t,{above:'all'}),file=path.join(g.project,'package.json');
 const put=(at,value)=>{const to=path.join(g.project,at);fs.mkdirSync(path.dirname(to),{recursive:true});fs.writeFileSync(to,JSON.stringify(value));};set(put,fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8')):{});
 assert.equal(g.check('b',{red_reason:'merge'}).status,'blocked-decision');g.asked('a','q',{red:'release'});
 for(const [way,call] of Object.entries({short:()=>g.short('a','q'),full:()=>g.full('a','q'),person:()=>g.person('a','q'),'accept-answer':()=>g.accept('b',{answer:ownWords()}),'accept-answer, person':()=>g.accept('b',{answer:words()})})){
  const r=keepsAll(g,call);says(r,/up to your caller Gardener/);assert.doesNotMatch(JSON.stringify(r),/assignment-escalate|personQuestions/,`${way}: ${short(r)}`);
 }
});
it('and that way works: the same event with the word goes up, the person answers there, and the answer comes down',async t=>{
 const {all:[low,top],send,card}=await levels(t,2);send(0,low.asked('t0','q',card('q',{red:null})).relay,'q');
 const r=wordAdded(low.ask('t0','q',card('q',{red:'release'})));wordAdded(send(0,r.relay,'q'));
 const down=low.down('t0','q',top.answeredByPerson('t1','q').relay.questionCard);assert.equal(down.ok,true,short(down));assert.equal(low.answer('t0','q'),YES);
});
it('at the top the refusal still names assignment-escalate',async t=>{const g=await garden(t);g.asked('a','q',{red:'release'});says(g.textC(()=>g.full('a','q')),/assignment-escalate/);});
