'use strict';
// The mark of the person, rules 6 and 7: a marked question, and every question of the same matter, is
// answered by the person alone; about a question that is perhaps the same matter the Gardener is asked once.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {needBase,garden,now,words,ownWords,attempt,short,TEXT,PUBLISH,GO_ON,VELOCITY,says}=require('./person-matter-world.cjs');
const it=(name,run)=>test(name,{skip:needBase},run);
const notSaid=c=>{delete c.red_reason;delete c.red_reason_said;};
// The same matter as M (a/q) under a key of its own, so that neither a link nor a taken-over answer hides the rule.
const M={red:'release'},N={red:null,dedup_key:'another-key'},ELSE={red:null,item:'page-9',question:'May the shop open?'};
const personAnswers=(g,requestId,id)=>{g.answeredByPerson(requestId,id);assert.equal(g.answer(requestId,id),'Yes, today.');};

// ---- rule 6, the first row ----
const STATES={
 'is open':()=>{},'was answered by the person':g=>personAnswers(g,'a','q'),'was closed':g=>g.close('a','q'),'belongs to a cancelled task':g=>g.cancel('a')};
for(const [name,then] of Object.entries(STATES))it(`R6 caught and pass: M ${name}, the same matter comes with null: the mark comes along, and only the person answers`,async t=>{
 const g=await garden(t);g.asked('a','q',M);then(g);const saved=g.asked('b','q',N);assert.equal(saved.status,'applied');
 const card=g.cardOf('b','q');assert.deepEqual([card.red_reason,card.red_from?.request_id,card.red_from?.red_reason],['release','a/q','release']);assert.ok(Date.parse(card.red_from.at),'with the time of the word');
 g.textC(()=>g.short('b','q'),{from:'a/q'});g.textC(()=>g.person('b','q'),{from:'a/q'});personAnswers(g,'b','q');
});
it('R6 caught and pass: the unmarked question came first, M second: only the person answers the first',async t=>{
 const g=await garden(t);g.asked('a','q',N);g.asked('b','q',M);const r=g.textC(()=>g.short('a','q'),{from:'b/q'});says(r,TEXT.later);personAnswers(g,'a','q');
});
it('R6 caught: of two words of the matter the one saved last goes along',async t=>{
 const g=await garden(t);g.asked('a','q',M);g.asked('b','q',{red:'money',dedup_key:'second-key'});g.asked('c','q',N);
 const {red_from}=g.cardOf('c','q');assert.deepEqual([red_from?.request_id,red_from?.red_reason],['b/q','money']);
});
for(const [name,later] of [['a later',true],['an earlier',false]])it(`R6 caught: a red_from that arrives with ${name} time than the word here: the latest stays`,async t=>{
 const g=await garden(t),before=now();g.asked('a','q',M);const at=later?now():before;g.asked('b','q',{...N,red:'money',red_from:{request_id:'x/q',red_reason:'money',at}});
 assert.equal(g.cardOf('b','q').red_from?.request_id,later?'x/q':'a/q');
});

it('R6 caught: an answer of the person never lifts a mark: after "Yes" every new question of the matter with null belongs to them, also when its task was cancelled',async t=>{
 for(const then of [()=>{},g=>g.cancel('a')])for(const key of [undefined,'another-key']){
  const g=await garden(t);g.asked('a','q',M);g.answeredByPerson('a','q',{text:'Yes.'});then(g);g.asked('b','q',{red:null,...(key?{dedup_key:key}:{})});
  assert.equal(g.open('b','q'),true);for(const send of [()=>g.short('b','q'),()=>g.full('b','q'),()=>g.person('b','q')])g.textC(send,{from:'a/q'});
  assert.equal(g.cardOf('a','q').red_reason,'release');
 }
});
it('R15 caught: after a "Yes" of the person two new questions with null and equal words are not linked and take no answer, neither the first nor that of each other',async t=>{
 const g=await garden(t);g.asked('a','q',M);g.receipt('a','q');assert.equal(g.person('a','q').status,'answer-relayed');
 for(const id of ['b','c'])assert.equal(g.asked(id,'q',{red:null}).status,'applied');assert.deepEqual([g.open('b','q'),g.open('c','q')],[true,true]);
 g.answeredByPerson('b','q',{text:'Not now.'});assert.deepEqual([g.answer('b','q'),g.open('c','q')],['Not now.',true]);g.textC(()=>g.person('c','q'));
 g.task('d');assert.equal(g.asked('d','q',{red:null}).status,'applied');assert.equal(g.open('d','q'),true);
});

// The answer of the person comes down on a card; what else stands in the call never takes its place.
const BESIDE={
 'other words in answer':()=>({answer:'No, never.'}),'another name in answeredBy':()=>({answer:'Yes, today.',answeredBy:'Gardener'}),'other words and another name':()=>({answer:'No, never.',answeredBy:'Gardener'}),
 'other words in cardAnswer':card=>({cardAnswer:{...card.answer,text:'No, never.'}}),'another name in cardAnswer':card=>({cardAnswer:{...card.answer,decided_by:'Gardener'}}),'another reading in cardAnswer':card=>({cardAnswer:{...card.answer,reading:'Never publish it.'}})};
const otherWords=(g,call)=>{const r=g.refused(call,'known-key-other-content');assert.ok(Array.isArray(r.differs)&&r.differs.length>0,short(r));};
for(const [name,more] of Object.entries(BESIDE))it(`R6 caught: the answer of the person comes down on a card, with ${name} beside it: refused, and the card alone is saved afterwards`,async t=>{
 const g=await garden(t,{above:'all'});g.asked('a','q',M);const questionCard={...g.cardOf('a','q'),asked_in_chat:{words:'May the page go out?',at:now()},answer:words()};
 otherWords(g,()=>attempt(()=>g.api.relayAnswer({project:g.project,requestId:'a',question:'q',at:now(),questionCard,...more(questionCard)})));
 assert.equal(g.down('a','q',questionCard).status,'answer-relayed');const {text,reading,decided_by}=g.cardOf('a','q').answer;assert.deepEqual([text,reading,decided_by],['Yes, today.','Publish it today.','the person']);
});
it('R6 pass: an answer to an ordinary question that came from above is replaced by the Gardener below in its own name, as before',async t=>{
 const g=await garden(t,{above:'all'});g.asked('a','q',{red:null});assert.equal(g.down('a','q',{...g.cardOf('a','q'),answer:ownWords({decided_by:'Top Gardener'})}).status,'answer-relayed');
 const r=g.full('a','q',{text:'No.',revision:2,supersedes:'1'});assert.equal(r.status,'answer-replaced',short(r));const {text,decided_by}=g.cardOf('a','q').answer;assert.deepEqual([text,decided_by],['No.','Gardener']);
});
const held=async t=>{
 const g=await garden(t,{above:'all'});assert.equal(g.check('a',{red_reason:'merge'}).status,'blocked-decision','set-up: the check asks');
 return {g,questionCard:{...g.checkCard('a'),asked_in_chat:{words:'May it be merged?',at:now()},answer:words()}};
};
for(const [name,more] of Object.entries({'other words':{text:'No, never.'},'another name':{decided_by:'Gardener'},'another reading':{reading:'Never publish it.'}}))
 it(`R6 caught: the same with accept-answer and ${name} in its answer`,async t=>{
  const {g,questionCard}=await held(t);otherWords(g,()=>g.accept('a',{questionCard,answer:{...questionCard.answer,...more}}));
  assert.equal(g.accept('a',{questionCard,answer:questionCard.answer}).status,'resumed');assert.equal(g.checkCard('a').answer.text,'Yes, today.');
 });
it('R6 caught and pass: accept-answer where only the card from above brings the word: other words are refused, but the word is saved; the unchanged ones are saved',async t=>{
 const g=await garden(t,{above:'all'});assert.equal(g.check('a',{red_reason:null}).status,'blocked-decision','set-up: the check asks');
 const questionCard={...g.checkCard('a'),red_reason:'merge',asked_in_chat:{words:'May it be merged?',at:now()},answer:words({text:'No.',reading:'Do not merge.'})};
 const no=g.accept('a',{questionCard,answer:words({text:'Yes, merge it.',reading:'Merge it.'})});assert.deepEqual([no.ok,no.status,no.reason],[false,'refused','known-key-other-content'],short(no));
 assert.deepEqual([g.checkCard('a').red_reason,g.checkCard('a').answer??null,g.checkCard('a').asked_in_chat??null],['merge',null,null],'the word of the person is on the question, the answer is not');
 const own=g.accept('a',{answer:ownWords()});assert.equal(own.ok,false,'the Gardener may not answer it alone now');
 const r=g.accept('a',{questionCard,answer:questionCard.answer});assert.equal(r.status,'resumed',short(r));assert.deepEqual([g.checkCard('a').answer.text,g.checkCard('a').red_reason],['No.','merge']);
});
// Below another Gardener: a check asks about a question without a word; `first` may save an answer of the Gardener before
// the card from above comes down. `card(word)` is that card, `wordless` or with the word.
const below=async(t,first)=>{
 const g=await garden(t,{above:'all'});assert.equal(g.check('a',{red_reason:null}).status,'blocked-decision','set-up: the check asks');
 const own=ownWords();if(first){const r=g.accept('a',{answer:own});assert.equal(r.status,'resumed',short(r));}
 const card=(word,answer)=>({...g.checkCard('a'),...(word?{red_reason:'merge'}:{}),asked_in_chat:{words:'May it be merged?',at:now()},answer});
 return {g,own,card};
};
const without=(record,name)=>Object.fromEntries(Object.entries(record).filter(([key])=>key!==name));
// Each is refused. `first`: an answer is saved already. `more(sent)` is what stands in the call beside the card with `sent`.
const REFUSALS={
 'other words than above':{more:sent=>({answer:{...sent,text:'No, never.'}}),bare:false},
 'a repeated answer number with other content':{first:true,sent:()=>words()},
 'a wrong revision':{sent:()=>words({revision:2})},
 'a wrong supersedes':{first:true,sent:()=>words({revision:2,supersedes:'7'})},
 'a date that is none in at':{more:sent=>({answer:sent,at:'yesterday'})},
 'a date that is none in answered_at':{sent:()=>words({answered_at:'chat 5'})},
 'a date that is none in raised_at':{more:sent=>({answer:sent,humanEscalation:{item:'item-1',mark:'person',level:'red',publisher_receipt:'receipt-1',raised_at:'yesterday'}})},
 'a missing field of the answer':{sent:()=>without(words(),'basis')},
 'no revision in the answer':{sent:()=>without(words(),'revision')}};
for(const [name,{first,sent=()=>words(),more=answer=>({answer})}] of Object.entries(REFUSALS))it(`R10 caught: ${name}: the word of the card from above is saved, the answer is not`,async t=>{
 const {g,own,card}=await below(t,first),answer=sent(),before=g.checkCard('a').answer??null;
 const no=g.accept('a',{questionCard:card(true,answer),...more(answer)});assert.equal(no.ok,false,short(no));
 const saved=g.checkCard('a');assert.deepEqual([saved.red_reason,saved.answer??null,saved.asked_in_chat??null],['merge',before,null],short(no));
 const alone=g.accept('a',{answer:first?{...own,text:'No.',revision:2,supersedes:'1'}:ownWords()});assert.equal(alone.ok,false,`the Gardener may not answer it alone now: ${short(alone)}`);
 assert.deepEqual(g.checkCard('a').answer??null,before);
});
for(const [name,{first,sent=()=>words(),more=answer=>({answer}),bare=true}] of Object.entries(REFUSALS))if(bare)it(`R10 pass: ${name}, on a card without a word: nothing is saved`,async t=>{
 const {g,card}=await below(t,first),answer=sent(),bytes=g.bytes();
 const no=g.accept('a',{questionCard:card(false,answer),...more(answer)});assert.equal(no.ok,false,short(no));assert.equal(g.bytes(),bytes,'nothing is saved');
});
it('R10 caught: the saved answer repeated beside a card with the word is already applied, and the word is saved',async t=>{
 const {g,own,card}=await below(t,true),r=g.accept('a',{questionCard:without(card(true,own),'asked_in_chat'),answer:own});
 assert.equal(r.status,'already-applied',short(r));assert.equal(g.checkCard('a').red_reason,'merge');assert.deepEqual(g.checkCard('a').answer.text,own.text);
 const alone=g.accept('a',{answer:{...own,text:'No.',revision:2,supersedes:'1'}});assert.equal(alone.ok,false,short(alone));assert.equal(g.checkCard('a').answer.text,own.text);
});
for(const [name,more] of Object.entries({'an asking in the chat':{askedInChat:'May it be merged?'},'a receipt':{humanEscalation:{item:'item-1',mark:'person',level:'red',publisher_receipt:'receipt-1',raised_at:now()}}}))
 it(`R10 caught: ${name} below another Gardener, beside the card with the word, is refused, and the word is saved`,async t=>{
  const {g,card}=await below(t),no=g.accept('a',{questionCard:card(true),...more});assert.equal(no.ok,false,short(no));
  assert.deepEqual([g.checkCard('a').red_reason,g.checkCard('a').answer??null],['merge',null],short(no));
  const alone=g.accept('a',{answer:ownWords()});assert.equal(alone.ok,false,short(alone));
 });
it('R6 pass: the same cards without anything else beside them are saved as they came',async t=>{
 const g=await garden(t,{above:'all'});g.asked('a','q',M);const r=g.down('a','q',{...g.cardOf('a','q'),asked_in_chat:{words:'May the page go out?',at:now()},answer:words()});
 assert.equal(r.status,'answer-relayed',short(r));assert.equal(g.answer('a','q'),'Yes, today.');
 const {g:h,questionCard}=await held(t),done=h.accept('a',{questionCard,answer:questionCard.answer});assert.equal(done.status,'resumed',short(done));assert.equal(h.checkCard('a').answer.text,'Yes, today.');
});
it('R6 pass: the question of a check in a project that takes only the receipt: the receipt is recorded alone, then the answer of the person is saved',async t=>{
 const g=await garden(t);fs.writeFileSync(path.join(g.project,'package.json'),JSON.stringify({name:'x',cadence:{personQuestions:'mark'}}));
 assert.equal(g.check('a',{red_reason:'merge'}).status,'blocked-decision','set-up: the check asks');
 const r=g.accept('a',{humanEscalation:{item:'item-1',mark:'person',level:'red',publisher_receipt:'receipt-1',raised_at:now()}});assert.equal(r.ok,true,short(r));
 assert.deepEqual([g.checkCard('a').human_escalation?.publisher_receipt,g.checkCard('a').answer],['receipt-1',undefined]);
 g.refused(()=>g.accept('a',{answer:ownWords()}),'red-item-needs-human-escalation');
 const done=g.accept('a',{answer:words()});assert.equal(done.status,'resumed',short(done));assert.equal(g.checkCard('a').answer.text,'Yes, today.');
});

// A receipt whose time cannot be read says nothing about when the person was asked.
const noTime=(g,call,field)=>{const before=g.bytes(),r=call();assert.deepEqual([r.ok,r.missing],[false,[field]],short(r));assert.equal(g.bytes(),before,'nothing is saved');};
it('R6 caught and pass: a receipt with a time that cannot be read is refused by assignment-escalate, and with a real time it is saved',async t=>{
 const g=await garden(t);g.asked('a','q',M);const put=at=>attempt(()=>g.api.escalateToHuman({project:g.project,requestId:'a',question:'q',at,item:'item-1',bindings:{attention_mark:{red:'person'}},receipt:{publisher_receipt:'receipt-1',readback:{item:'item-1',mark:'person'}}}));
 noTime(g,()=>put('yesterday'),'at');g.textC(()=>g.person('a','q'));const at=now();assert.equal(put(at).status,'escalated-to-human');assert.equal(g.cardOf('a','q').human_escalation.raised_at,at);assert.equal(g.person('a','q').status,'answer-relayed');
});
it('R6 caught and pass: the same with accept-answer, for the receipt alone and beside an answer',async t=>{
 const g=await garden(t);assert.equal(g.check('a',{red_reason:'merge'}).status,'blocked-decision','set-up: the check asks');const put=(raised_at,more)=>g.accept('a',{humanEscalation:{item:'item-1',mark:'person',level:'red',publisher_receipt:'receipt-1',raised_at},...more});
 for(const more of [{},{answer:words()}])noTime(g,()=>put('yesterday',more),'humanEscalation.raised_at');
 const at=now();assert.equal(put(at).ok,true);assert.equal(g.checkCard('a').human_escalation.raised_at,at);assert.equal(g.accept('a',{answer:words()}).status,'resumed');
});

// Every way to save an answer without the person. `card` is the question N in task b, `before` runs ahead of M.
const disposition=g=>g.change('b',r=>{(r.dispositions??=[]).push({revision:'r1',decision:'blocked-decision',at:now(),held:true,cardOutcome:'open',questionCard:g.card('b','q',N)});});
const stubbed=g=>{const card=g.card('b','q',{...N,stub_if_unanswered:'Publish it'});card.holding.answer_by=now();return card;};
const WAYS={
 'the short form':{run:g=>g.short('b','q')},
 'the full form':{run:g=>g.full('b','q')},
 'the full form in the name of the person, who was not asked':{run:g=>g.person('b','q')},
 'an answered card':{run:g=>g.down('b','q',{...g.cardOf('b','q'),answer:ownWords()})},
 'an answer found in a file':{run:g=>g.found('b','q')},
 'the handoff':{question:VELOCITY,run:g=>g.found('b','q',{found:undefined})},
 'a later revision':{before:g=>{g.asked('b','q',N);assert.equal(g.full('b','q').ok,true,'set-up: answered');},run:g=>g.full('b','q',{text:'Yes, second.',revision:2,supersedes:'1'})},
 'the answer to a check of a result':{before:disposition,run:g=>g.accept('b',{answer:ownWords()})}};
const world=t=>garden(t,{more:{b:{inputs:{velocity:21}}}});
for(const [name,{question=PUBLISH,before,run}] of Object.entries(WAYS)){
 it(`R6 caught: ${name} does not answer a question of the same matter`,async t=>{
  const g=await world(t);before?.(g);g.asked('a','q',{...M,question});if(!before){g.asked('b','q',{...N,question});assert.equal(g.open('b','q'),true,'it is not answered on arrival either');}
  g.textC(()=>run(g),{from:'a/q'});
 });
 if(!/handoff|who was not asked/.test(name))it(`R6 pass: ${name} answers it where nothing is marked`,async t=>{
  const g=await world(t);before?.(g);if(!before)g.asked('b','q',{...N,question});const r=run(g);assert.equal(r.ok,true,short(r));
  assert.ok(g.answer('b','q')??g.checkCard('b')?.answer?.text,'the answer is saved');
 });
}
it('R6 caught: a stub does not answer a question of the same matter',async t=>{
 const g=await garden(t);g.asked('a','q',M);g.asked('b','q',stubbed(g));const before=g.bytes(),r=g.stub('b','q');
 assert.notEqual(r.status,'stub-resumed');assert.equal(g.open('b','q'),true,short(r));assert.equal(g.bytes(),before,'nothing is saved');
});
it('R6 pass: the stub answers it where nothing is marked',async t=>{
 const g=await garden(t);g.asked('b','q',stubbed(g));const r=g.stub('b','q');assert.equal(r.ok,true,short(r));assert.equal(g.open('b','q'),false);
});
it('R6 caught: an earlier answer of the Gardener is not taken over once the matter is marked',async t=>{
 const g=await garden(t);g.asked('b','q',{red:null});assert.equal(g.full('b','q').ok,true,'set-up: answered');g.asked('a','q',{...M,dedup_key:'another-key'});
 const r=g.asked('c','q',{red:null});assert.notEqual(r.status,'answer-reused');assert.equal(g.open('c','q'),true);g.textC(()=>g.short('c','q'),{from:'a/q'});
});
it('R6 pass: a saved answer repeated unchanged is not a new one',async t=>{
 const g=await garden(t),answer=ownWords();g.asked('b','q',N);assert.equal(g.full('b','q',answer).ok,true);g.asked('a','q',M);
 const before=g.bytes(),r=g.full('b','q',answer);assert.equal(r.ok,true,short(r));assert.equal(g.bytes(),before);
});
it('R6 pass: the same short words for another item and area in another task are answered, and nothing is asked',async t=>{
 const g=await garden(t);g.asked('a','q',{red:'release',question:GO_ON});g.asked('b','q',{red:null,question:GO_ON,item:'page-8',area:'shop'});
 assert.equal(g.short('b','q').status,'answer-relayed');assert.equal(g.answer('b','q'),'Yes.');assert.equal(g.cardOf('b','q').red_from,undefined);
});

// ---- rule 6, the second row: each is refused, and the full answer of the person is saved after they were asked ----
const SECOND={
 'asked at level red without a word':{word:'authority',make:g=>{g.asked('a','q',{red:null});g.receipt('a','q');assert.equal(g.cardOf('a','q').red_reason,'authority','the program writes the word');},asked:true},
 'an old card with an empty red_reason':{word:'authority',make:g=>g.old('a','q',c=>{c.red_reason='';delete c.red_reason_said;})},
 'an old card whose asking has no level':{word:'authority',make:g=>g.old('a','q',c=>{c.human_escalation={item:'item-1',mark:'person',publisher_receipt:'receipt-1',raised_at:now()};}),asked:true},
 'an old card without the field and with reversible false':{word:'irreversible',make:g=>g.old('a','q',c=>{notSaid(c);c.recommendation.reversible=false;})}};
for(const [name,{word,make,asked}] of Object.entries(SECOND))it(`R6 caught and pass: ${name}: only the person answers`,async t=>{
 const g=await garden(t);make(g);g.textC(()=>g.short('a','q'),{word});g.textC(()=>g.full('a','q',{},{red_reason:null}),{word});
 if(!asked)g.chat('a','q');const r=g.person('a','q');assert.equal(r.status,'answer-relayed',short(r));assert.equal(g.answer('a','q'),'Yes, today.');
});
it('R6 caught and pass: Q equals R in all three values and R is linked to M: only the person answers Q',async t=>{
 const g=await garden(t);g.asked('b','q',{red:null});g.asked('a','q',{...M,item:'page-9',question:'May the shop open?'});g.oldLink('b','q','a','q');
 g.asked('c','q',N);g.textC(()=>g.short('c','q'),{from:'a/q'});personAnswers(g,'c','q');
});
it('R6 caught: asked at level red, answered, then only a notice at level yellow: still marked',async t=>{
 const g=await garden(t);g.asked('a','q',{red:null});g.receipt('a','q');assert.equal(g.person('a','q').status,'answer-relayed','set-up: the person answered');g.receipt('a','q','yellow');
 assert.equal(g.cardOf('a','q').red_reason,'authority');g.textC(()=>g.full('a','q',{text:'No.',revision:2,supersedes:'1'}),{word:'authority'});assert.equal(g.answer('a','q'),'Yes, today.');
});
it('R6 caught: answered with null, then the same matter with release: the old answer stands and the reply names it',async t=>{
 const g=await garden(t);g.asked('a','q',N);assert.equal(g.full('a','q',{text:'Yes, as planned.'}).ok,true);const r=g.asked('b','q',M);
 assert.deepEqual(r.answered_before?.map(one=>one.request_id),['a/q'],short(r));assert.match(JSON.stringify(r.answered_before[0].answer),/Yes, as planned\./);
 assert.equal(g.answer('a','q'),'Yes, as planned.');g.textC(()=>g.short('b','q'));personAnswers(g,'b','q');
});
it('R6 pass: two cards with an empty item in two tasks, one marked, are not the same matter',async t=>{
 const g=await garden(t),card={question:GO_ON,item:''};g.asked('a','q',{...card,red:'release'});g.asked('b','q',{...card,red:null});
 assert.deepEqual([g.cardOf('a','q').matter_item,g.cardOf('b','q').matter_item,g.cardOf('b','q').red_from],['a','b',undefined]);
 g.textD(()=>g.short('b','q'),'a/q');assert.equal(g.short('b','q',{other_matter:['a/q']}).status,'answer-relayed');assert.equal(g.answer('b','q'),'Yes.');
});
for(const [name,then] of [['closed',g=>g.close('a','q')],['its task cancelled',g=>g.cancel('a')],
 ['its file damaged but readable',g=>{const text=fs.readFileSync(g.file('a'),'utf8'),changed=text.replace('"scope": "docs/"','"scope": "all/"');assert.notEqual(changed,text,'set-up: damaged');fs.writeFileSync(g.file('a'),changed);}]])
 it(`R6 pass: M was never asked and is ${name}; the person is asked the new question of the matter, and their answer is saved`,async t=>{
  const g=await garden(t);g.asked('a','q',M);then(g);g.asked('b','q',N);personAnswers(g,'b','q');
 });
it('R6 caught and pass: an old link: a question with no word of its own is linked to M; the answer to M is saved for M alone, and the other is put to the person itself',async t=>{
 const g=await garden(t);g.asked('a','q',M);g.asked('b','q',ELSE);g.oldLink('b','q','a','q');g.chat('a','q');
 const r=g.person('a','q');assert.equal(r.status,'answer-relayed',short(r));assert.deepEqual([g.answer('a','q'),g.open('b','q')],['Yes, today.',true]);
 const [one]=g.freed(r,'b/q');assert.deepEqual([one.requestId,one.question,one.questionCard?.request_id,one.relay??null],['b','q','b/q',null]);assert.match(one.next,/assignment-escalate/);
 g.textC(()=>g.short('b','q'),{from:'a/q'});g.textC(()=>g.person('b','q'),{from:'a/q'});personAnswers(g,'b','q');
});

// ---- rule 7 ----
const NEAR={red:null,item:'page-8'};
it('R7 caught: the same words and area for another item: the reply names M, and nothing is saved',async t=>{
 const g=await garden(t);g.asked('a','q',M);g.asked('b','q',NEAR);for(const send of [()=>g.short('b','q'),()=>g.full('b','q'),()=>g.found('b','q')])
  assert.deepEqual(g.textD(send,'a/q').questions,[{request_id:'a/q',item:'page-7',question:PUBLISH,red_reason:'release'}]);
});
it('R7 caught: M as a card, then the plain question with the same words in the same task',async t=>{
 const g=await garden(t);g.asked('a','q',M);g.said('a','p',PUBLISH,{red_reason:null});g.textD(()=>g.short('a','p'),'a/q');
});
it('R7 caught: the plain question is not said as well: both texts come in one reply',async t=>{
 const g=await garden(t);g.asked('a','q',M);g.said('a','p',PUBLISH);const r=g.refused(()=>g.short('a','p'),'who-decides-not-said',TEXT.B);
 assert.deepEqual(r.questions?.map(q=>q.request_id),['a/q'],short(r));assert.match(r.detail,TEXT.B);assert.match(r.detail,TEXT.D);
 assert.equal(g.short('a','p',{red_reason:null,other_matter:['a/q']}).status,'answer-relayed');assert.equal(g.answer('a','p'),'Yes.');
});
it('R7 caught: the same written key with another item, area and question',async t=>{
 const g=await garden(t);g.asked('a','q',{...M,dedup_key:'one-key'});g.asked('b','q',{red:null,item:'page-8',area:'shop',question:'May the shop open?',dedup_key:'one-key'});g.textD(()=>g.short('b','q'),'a/q');
});
it('R7 caught: two marked questions, and other_matter names only one of them',async t=>{
 const g=await garden(t);g.asked('a','q',M);g.asked('c','q',{...M,item:'page-9'});g.asked('b','q',NEAR);g.textD(()=>g.short('b','q'),'a/q','c/q');
 const before=g.bytes(),r=g.short('b','q',{other_matter:['a/q']});assert.deepEqual([r.ok,r.reason],[false,'perhaps-the-same-matter'],short(r));assert.ok(r.questions.some(q=>q.request_id==='c/q'));assert.equal(g.bytes(),before);
 assert.equal(g.short('b','q',{other_matter:['a/q','c/q']}).status,'answer-relayed');
});
it('R7 caught: a stub and the handoff have no place for other_matter: the question stays open',async t=>{
 const g=await garden(t,{more:{b:{inputs:{velocity:21}}}});g.asked('a','q',{...M,question:VELOCITY});
 const card=g.card('b','q',{...NEAR,question:VELOCITY,stub_if_unanswered:'Take 20'});card.holding.answer_by=now();g.asked('b','q',card);assert.equal(g.open('b','q'),true,'the handoff does not answer it on arrival');
 const before=g.bytes();g.stub('b','q');assert.equal(g.open('b','q'),true);assert.equal(g.bytes(),before);
});
it('R7 caught and pass: who cannot tell gives the word: the question is marked and goes to the person',async t=>{
 const g=await garden(t);g.asked('a','q',M);g.asked('b','q',NEAR);const r=g.short('b','q',{red_reason:'release'});assert.equal(r.ok,false,short(r));
 assert.deepEqual([g.open('b','q'),g.cardOf('b','q').red_reason],[true,'release']);g.textC(()=>g.short('b','q',{other_matter:['a/q']}));personAnswers(g,'b','q');
});
it('R7 pass: with other_matter the answer is saved, and the statement with name and time',async t=>{
 const g=await garden(t);g.asked('a','q',M);g.asked('b','q',NEAR);assert.equal(g.short('b','q',{other_matter:['a/q']}).status,'answer-relayed');assert.equal(g.answer('b','q'),'Yes.');
 const said=g.cardOf('b','q').other_matter;assert.deepEqual(said?.map(one=>one.request_id),['a/q']);assert.ok(said[0].by&&Date.parse(said[0].at));
});
it('R7 pass: a later revision is not asked about again',async t=>{
 const g=await garden(t);g.asked('a','q',M);g.asked('b','q',NEAR);assert.equal(g.full('b','q',{},{other_matter:['a/q']}).ok,true);
 const r=g.full('b','q',{text:'Yes, second.',revision:2,supersedes:'1'});assert.equal(r.status,'answer-replaced',short(r));assert.equal(g.answer('b','q'),'Yes, second.');
});
it('R7 pass: the same question once more under a new number is not asked about again',async t=>{
 const g=await garden(t);g.asked('a','q',M);g.asked('b','q',NEAR);assert.equal(g.full('b','q',{},{other_matter:['a/q']}).ok,true);
 const r=g.asked('c','q',{...NEAR,dedup_key:'another-key'});assert.notEqual(r.reason,'perhaps-the-same-matter');assert.deepEqual([g.open('c','q'),g.answer('c','q')],[false,'Yes.'],'the key proves nothing: it is the same question');
});
for(const [name,more] of Object.entries({'other sources':{sources_checked:[{source:'handoff',state:'read',finding:'silent'},{source:'plan',state:'read',finding:'silent'}]},'another recommendation':{recommendation:{answer:'No',reason:'It can wait',reversible:true}}}))
 it(`R7 caught: nearly the same question with ${name} takes no answer, whatever its key`,async t=>{
  for(const key of [undefined,'another-key']){
   const g=await garden(t);g.asked('a','q',M);g.asked('b','q',NEAR);assert.equal(g.full('b','q',{},{other_matter:['a/q']}).ok,true);
   g.asked('c','q',{...NEAR,...more,...(key?{dedup_key:key}:{})});assert.deepEqual([g.open('c','q'),g.answer('c','q')],[true,undefined],`key ${key??'equal'}`);
  }
 });
