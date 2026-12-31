'use strict';
// The mark of the person, rules 1 and 2: a card says who decides, and the command `question` remembers at
// each station that a question belongs to the person. The commands run as processes in a temporary folder.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createHash}=require('node:crypto'),{spawnSync}=require('node:child_process');
const SUBJECT=process.env.SUBJECT?path.resolve(process.env.SUBJECT):path.resolve(__dirname,'..'),bin=path.join(SUBJECT,'bin/cadence-assistant-base.cjs');
const short=value=>JSON.stringify(value)?.slice(0,600);

function place(t){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'person-matter-base-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true,maxRetries:5}));
 let number=0;
 const asText=what=>typeof what==='string'?what:JSON.stringify(what);
 const write=(place,what)=>{
  const target=path.join(root,place),folder=path.dirname(target);
  if(!fs.existsSync(folder))fs.mkdirSync(folder,{recursive:true});
  fs.writeFileSync(target,asText(what));
  return place;
 };
 const run=(...args)=>{
  const {status,stdout,error}=spawnSync(process.execPath,['--no-warnings',bin,...args],{cwd:root,encoding:'utf8',windowsHide:true,timeout:60_000});assert.ok(!error,`the command did not end by itself: ${error?.message}`);
  let answer;try{answer=JSON.parse(stdout);}catch{answer={ok:false,error:`no JSON came out: ${stdout.slice(0,200)}`};}
  return {code:status,...(Array.isArray(answer)?{list:answer}:answer)};
 };
 return {root,write,run,input:content=>write(`inputs/${number+=1}.json`,content)};
}

// ---- rule 1: the card ----

const CARD={request_id:'a/q',correlation_id:'a',upstream_request_id:'a',origin:{role:'Writer',issue:'issue-1',run:'a',step:'q',item:'page-7',session:'chat/a',checkpoint_ref:'docs/page.md'},
 question:'May I publish?',kind:'decision',area:'docs',holding:{blocked_step:'publish the page',checkpoint_ref:'docs/page.md',wake_event:'answer received',continues_meanwhile:['the next page']},
 sources_checked:[{source:'handoff',state:'read',finding:'silent'}],options:[{option:'Yes',consequence:'It is on the site'},{option:'No',consequence:'It waits'}],
 preset:{owner:'Gardener',ref:'gardener-question-card-v1',revision:'v1'},recommendation:{answer:'Yes',reason:'The page is ready',reversible:true},dedup_key:'one-key'};
const check=(t,more)=>{const p=place(t),r=p.run('ticket-check',p.input({...CARD,...more}),path.join(SUBJECT,'payload/cards/question-card.md'));assert.ok(Array.isArray(r.missing),`set-up: the check gives a list of what is missing: ${short(r)}`);return [r.code,r.ok,r.missing];};

test('R1 caught: a card without red_reason is not valid',t=>assert.deepEqual(check(t),[1,false,['red_reason']]));
test('R1 caught: a card with an empty red_reason is not valid',t=>assert.deepEqual(check(t,{red_reason:''}),[1,false,['red_reason']]));
test('R1 pass: a card with red_reason null is valid',t=>assert.deepEqual(check(t,{red_reason:null}),[0,true,[]]));
test('R1 pass: a card with one of the nine words is valid',t=>{
 for(const word of ['merge','release','security','protection','deletion','irreversible','external','money','authority'])assert.deepEqual([word,...check(t,{red_reason:word})],[word,0,true,[]]);
});
test('R1 pass: an unknown word is not the matter of this check',t=>assert.deepEqual(check(t,{red_reason:'soon'}),[0,true,[]]));
test('R1 pass: another required field with null is still missing',t=>assert.deepEqual(check(t,{red_reason:null,area:null}),[1,false,['area']]));

// ---- rule 2: the command `question` ----

const TOP='example/top',WRITER='example/writer',HELPER='example/helper',SECOND='example/second';
const STATIONS={
 [HELPER]:{owner:'Helper',address:HELPER,up:WRITER,down:[]},[WRITER]:{owner:'Writer',address:WRITER,up:TOP,down:[HELPER]},
 [SECOND]:{owner:'Second',address:SECOND,up:TOP,down:[]},[TOP]:{owner:'Top',address:TOP,up:null,down:[WRITER,SECOND]}};
const ASKED='The page is ready. May I publish?',SAID='Yes, publish the page when it is ready.',NOT='- money of any kind';
const sha256=text=>createHash('sha256').update(text).digest('hex');
const NO_TOUCH={protection:false,deletionForGood:false,money:false,access:false,privateToPublic:false};
const MINE={route:'mine',reason:'my area',answer:{text:'Yes.',basis:'the plan',reversible:true,undo:'take it down'},sources:[]};

function chats(t){
 const p=place(t);p.write('.gitignore','.cadence/questions/\n');p.write('docs/page.md','a page\n');
 // A permission that a person recorded.
 p.write('docs/permissions.md',`# Permissions\n\n## SP-1 Pages\n\nThe assistant asked: "${ASKED}"\n\n**Words of the person:** "${SAID}"\n\n**Not covered:**\n${NOT}\n\n`);
 p.write('.cadence/hooks/config.json',{rulesCard:{},standingPermissions:[{id:'SP-1',file:'docs/permissions.md',wordsSha256:sha256(SAID)}]});
 const call=(station,operation,content)=>p.run('question',operation,...(content===undefined?[]:[operation==='receive'?content:p.input(content)]),...(station?['--station',station]:[]));
 const good=(station,operation,content)=>{const r=call(station,operation,content);assert.ok(r.code===0&&r.ok!==false,`set-up: ${operation} at ${station} should work: ${short(r)}`);return r;};
 for(const station of Object.values(STATIONS))good(undefined,'station',station);
 const saved=()=>JSON.stringify(fs.readdirSync(path.join(p.root,'.cadence/questions'),{recursive:true,withFileTypes:true}).filter(f=>f.isFile()).map(f=>path.join(f.parentPath,f.name)).sort().map(f=>[f,fs.readFileSync(f,'latin1')]));
 const ask=(station,requestId,redReason,more={})=>good(station,'ask',{requestId,correlationId:'order',upstreamRequestId:'order',question:'May I publish?',kind:'fact',item:'page-7',area:'docs',options:[],recommendation:null,
  holding:{blockedStep:'publish the page',checkpointRef:'docs/page.md'},sourcesChecked:[{source:'handbook',state:'read',finding:'it says nothing'}],redReason,...more});
 // Hands on what lies ready for this chat. Without a message for it the answer names that.
 const pass=(from,to)=>{
  const message=from.messages?.find(one=>one.to===to);assert.ok(message,`a message goes to ${to}: ${short({state:from.state,linkedTo:from.linkedTo,answer:from.goesOn?.answer?.text,messages:from.messages})}`);
  return good(to,'receive',/\.cadence[\\/]+questions[\\/]+messages[\\/]+[^\s"'`<>()\[\],;]*[a-z0-9]/i.exec(message.send)[0]);
 };
 const g={root:p.root,call,good,saved,ask,pass};
 // The question of one chat arrives at Top.
 g.atTop=(station,requestId,redReason,more)=>pass(ask(station,requestId,redReason,more),TOP);
 g.mine=received=>call(TOP,'judge',{requestId:received.requestId,inputDigest:received.judgment?.inputDigest,...MINE});
 g.person=(requestId,words)=>{const r=good(TOP,'person',{requestId,words});assert.equal(r.state,'answered','set-up: the person has answered');return r;};
 g.back=(answered,station)=>{const r=pass(answered,station);assert.equal(r.state,'answered','set-up: the answer is back');return r;};
 g.permission=requestId=>call(TOP,'permission',{requestId,answer:{text:'Yes, by SP-1.',basis:'SP-1 is about this page',reversible:true,undo:'take it down'},permission:{id:'SP-1',words:SAID},touches:NO_TOUCH,notCovered:{text:NOT,applies:false}});
 // It took no answer, Top may not answer it alone, and the person can.
 g.forThePerson=(received,station)=>{
  assert.ok(['needs-judgment','ask-person'].includes(received.state),`the question is open at Top and takes over no answer: ${short({state:received.state,answers:received.messages?.map(m=>m.card.answer?.text)})}`);assert.equal(received.linkedTo??null,null,'it is linked to none');
  assert.ok(!(received.judgment?.permitted??[]).includes('mine'),`mine is not offered: ${short(received.judgment?.permitted)}`);
  const before=saved(),r=g.mine(received);assert.deepEqual([r.code,r.ok],[1,false],'mine is refused');assert.equal(saved(),before,'and nothing is saved');
  const answered=g.person(received.requestId,'Only on Monday.');assert.equal(g.back(answered,station).goesOn.answer.text,'Only on Monday.');
 };
 return g;
}

test('R2 caught: asked with release and answered by the person, then asked anew with null: it goes to the person',t=>{
 const g=chats(t);g.atTop(WRITER,'q1','release');g.back(g.person('q1','Yes, today.'),WRITER);
 g.forThePerson(g.atTop(WRITER,'q2',null),WRITER);
});
test('R2 caught: null and "Yes" of the assistant, release and "No" of the person, null again: the third does not get the "Yes"',t=>{
 const g=chats(t),first=g.mine(g.atTop(WRITER,'q1',null));assert.equal(first.state,'answered','set-up: the assistant answers the first');g.back(first,WRITER);
 g.atTop(WRITER,'q2','release');g.back(g.person('q2','No.'),WRITER);
 g.forThePerson(g.atTop(WRITER,'q3',null),WRITER);
});
test('R2 caught: the same three times, and the third comes from another chat',t=>{
 const g=chats(t),first=g.mine(g.atTop(WRITER,'q1',null));assert.equal(first.state,'answered','set-up: the assistant answers the first');
 g.atTop(WRITER,'q2','release');g.person('q2','No.');
 g.forThePerson(g.atTop(SECOND,'q3',null),SECOND);
});
test('R2 caught: null and "Yes" of the person, release and "No" of the person, null again: the third does not get the "Yes"',t=>{
 const g=chats(t);g.atTop(WRITER,'q1',null);g.back(g.person('q1','Yes.'),WRITER);
 g.atTop(WRITER,'q2','release');g.back(g.person('q2','No.'),WRITER);
 g.forThePerson(g.atTop(WRITER,'q3',null),WRITER);
});
test('R2 caught: the question with release is still open: mine is not offered for the one with null',t=>{
 const g=chats(t);g.atTop(WRITER,'q1','release');g.forThePerson(g.atTop(SECOND,'q2',null),SECOND);
});
test('R2 caught: a station on the way remembers it too, and the question goes on up',t=>{
 const g=chats(t);g.pass(g.ask(HELPER,'q1','release'),WRITER);
 const received=g.pass(g.ask(HELPER,'q2',null),WRITER);assert.deepEqual([received.state,received.linkedTo??null],['needs-judgment',null]);
 assert.ok(!received.judgment.permitted.includes('mine'),short(received.judgment.permitted));assert.ok(received.judgment.permitted.includes('not-mine'));
 const up=g.good(WRITER,'judge',{requestId:'q2',inputDigest:received.judgment.inputDigest,route:'not-mine',reason:'not my area',addition:null});assert.equal(up.state,'passed-on');
 assert.equal(g.pass(up,TOP).requestId,'q2');
});
test('R2 caught: a permission answered it with release: the one with null does not get that answer',t=>{
 const g=chats(t);g.atTop(WRITER,'q1','release');const answered=g.permission('q1');assert.equal(answered.state,'answered',`set-up: the permission answers the first: ${short(answered)}`);g.back(answered,WRITER);
 g.forThePerson(g.atTop(WRITER,'q2',null),WRITER);
});
test('R2 caught: the refusal of permission no longer advises mine for such a question',t=>{
 const g=chats(t);g.atTop(WRITER,'q1','release');g.atTop(SECOND,'q2',null);
 const before=g.saved(),r=g.permission('q2');assert.deepEqual([r.code,r.ok],[1,false]);assert.equal(g.saved(),before,'nothing is saved');
 assert.doesNotMatch(JSON.stringify([r.error,r.faults]),/\bmine\b/);
});
test('R2 pass: for a question that nobody marked the refusal of permission still advises mine',t=>{
 const g=chats(t);g.atTop(WRITER,'q1',null);const r=g.permission('q1');assert.deepEqual([r.code,r.ok],[1,false]);assert.match(r.error,/\bmine\b/);
});
test('R2 pass: the same words for another item with null: mine is offered and answers it',t=>{
 const g=chats(t);g.atTop(WRITER,'q1','release');g.back(g.person('q1','Yes, today.'),WRITER);
 const received=g.atTop(WRITER,'q2',null,{item:'page-8'});assert.ok(received.judgment.permitted.includes('mine'));
 assert.equal(g.back(g.mine(received),WRITER).goesOn.answer.text,'Yes.');
});
test('R2 caught: the newest answer of the person was given to a question with null: the next one with null does not get it either',t=>{
 const g=chats(t);g.atTop(WRITER,'q1','release');g.back(g.person('q1','No.'),WRITER);
 g.atTop(WRITER,'q2',null);g.back(g.person('q2','Yes, now.'),WRITER);
 g.forThePerson(g.atTop(WRITER,'q3',null),WRITER);
});

// The same item, area, words and sources with other options: what the person says yes to is another thing.
const version=n=>({kind:'decision',options:[{option:`version ${n} goes out`,consequence:'It is on the site'},{option:'No',consequence:'It waits'}],recommendation:{answer:`version ${n} goes out`,reason:'It is ready',reversible:true}});
for(const [name,options] of [['other options',version(2)],['equal options',version(1)]]){
 test(`R2 caught: asked with release and "Yes" of the person, asked anew with release and ${name}: it goes to the person`,t=>{
  const g=chats(t);g.atTop(WRITER,'q1','release',version(1));g.back(g.person('q1','Yes.'),WRITER);
  g.forThePerson(g.atTop(WRITER,'q2','release',options),WRITER);
 });
 test(`R2 caught: the first with release is still open, asked anew with release and ${name}: not linked, and each gets its own answer`,t=>{
  const g=chats(t);g.atTop(WRITER,'q1','release',version(1));const second=g.atTop(SECOND,'q2','release',options);
  assert.equal(second.linkedTo??null,null,'it is linked to none');
  const answered=g.person('q1','Yes.');assert.deepEqual(answered.messages.map(m=>m.card.question.requestId),['q1'],'the answer goes to the first alone');
  assert.equal(g.back(g.person('q2','Only on Monday.'),SECOND).goesOn.answer.text,'Only on Monday.');
 });
}
test('R2 caught: two questions with release and other options that 0.6.0 had linked: the second does not get the answer of the first and goes on by itself',t=>{
 const g=chats(t);g.atTop(WRITER,'q1','release',version(1));g.atTop(SECOND,'q2','release',version(2));
 // The link as 0.6.0 saved it at Top. Where that version runs itself, it is there already.
 const questions=path.join(g.root,'.cadence/questions'),folder=fs.readdirSync(questions).find(name=>name.startsWith('example-top-')),file=path.join(questions,folder,'questions/q2/first.link');
 const kept=JSON.parse(fs.readFileSync(file,'utf8')),{q2}=kept.value.changed;assert.equal(q2.card.question.requestId,'q2','set-up: the place of the second question');
 Object.assign(q2,{group:'q1',state:'linked',linkedTo:'q1'});fs.writeFileSync(file,JSON.stringify(kept));
 assert.equal(g.good(TOP,'status',{requestId:'q2'}).linkedTo,'q1','set-up: the older link is there');
 const answered=g.person('q1','Yes.');
 for(const message of answered.messages)if(message.card.question.requestId==='q2')assert.equal(message.card.answer,null,'the second gets no answer');
 const second=g.good(TOP,'status',{requestId:'q2'});assert.notEqual(second.state,'answered');assert.notEqual(second.state,'linked');assert.equal(second.linkedTo??null,null);
 assert.equal(g.back(g.person('q2','Only on Monday.'),SECOND).goesOn.answer.text,'Only on Monday.');
});
test('R2 pass: the same requestId again keeps its answer',t=>{
 const g=chats(t);g.atTop(WRITER,'q1','release',version(1));g.back(g.person('q1','Yes.'),WRITER);
 const again=g.ask(WRITER,'q1','release',version(1));assert.deepEqual([again.state,again.goesOn?.answer.text],['answered','Yes.']);
});
test('R2 pass: two ordinary questions, the same item, area, words and sources: the second takes the answer of the first',t=>{
 const g=chats(t);const first=g.mine(g.atTop(WRITER,'q1',null));assert.equal(first.state,'answered','set-up: the assistant answers the first');g.back(first,WRITER);
 const second=g.ask(WRITER,'q2',null);assert.deepEqual([second.state,second.goesOn?.answer.text],['answered','Yes.']);
});

// ---- a word that only one station knows goes along; the asker's own question stays as it was ----

const saysInFiles=(g,station)=>{const root=path.join(g.root,'.cadence/questions'),folder=fs.readdirSync(root).find(name=>name.startsWith(station.replace('/','-')+'-'));
 return fs.readdirSync(path.join(root,folder,'questions/q2'),{recursive:true}).map(name=>JSON.parse(fs.readFileSync(path.join(root,folder,'questions/q2',name),'utf8')).value.changed?.q2?.card.question.redReason).filter(word=>word!==undefined);};
const wordSent=(result,to)=>{const message=result.messages.find(one=>one.to===to&&one.kind==='call');assert.ok(message,`the question goes to ${to}: ${short(result)}`);return message.card.question.redReason;};
test('R2 caught: a station on the way remembers the matter with release, the asker sends null: the card carries the word further, and the person answers',t=>{
 const g=chats(t);g.ask(WRITER,'q1','release');const received=g.pass(g.ask(HELPER,'q2',null),WRITER);assert.ok(!received.judgment.permitted.includes('mine'),short(received.judgment.permitted));
 const up=g.good(WRITER,'judge',{requestId:'q2',inputDigest:received.judgment.inputDigest,route:'not-mine',reason:'not my area',addition:null});assert.equal(wordSent(up,TOP),'release');
 const top=g.pass(up,TOP);assert.ok(!(top.judgment?.permitted??[]).includes('mine'),`Top never saw the first question, and the card tells it: ${short(top.judgment?.permitted)}`);
 const before=g.saved(),refused=g.mine(top);assert.deepEqual([refused.code,refused.ok],[1,false]);assert.equal(g.saved(),before);
 const home=g.pass(g.pass(g.person('q2','Only on Monday.'),WRITER),HELPER);assert.deepEqual([home.state,home.goesOn.answer.text],['answered','Only on Monday.']);
 assert.deepEqual([...new Set(saysInFiles(g,HELPER))],[null],'the question of the asker still says null');
});
test('R2 caught: the same where the station of the asker itself remembers it',t=>{
 const g=chats(t);g.ask(WRITER,'q1','release');const asked=g.ask(WRITER,'q2',null);assert.equal(wordSent(asked,TOP),'release');
 g.forThePerson(g.pass(asked,TOP),WRITER);assert.deepEqual([...new Set(saysInFiles(g,WRITER))],[null]);
 const again=g.ask(WRITER,'q2',null);assert.deepEqual([again.state,again.goesOn?.answer.text],['answered','Only on Monday.'],'asked again it is the same question');
});
for(const [name,first,then] of [['another word','release','money'],['a word where null is saved',null,'release']])test(`R2 caught: the same requestId comes as a call with ${name}: refused`,t=>{
 const g=chats(t),asked=g.ask(WRITER,'q1',first);g.pass(asked,TOP);
 const [sent]=asked.messages,file=/\.cadence[\\/]+questions[\\/]+messages[\\/]+[a-z0-9]+\.json/i.exec(sent.send)[0],message=JSON.parse(fs.readFileSync(path.join(g.root,file),'utf8'));message.card.question.redReason=then;
 const content=JSON.stringify(message),other=`.cadence/questions/messages/${sha256(content)}.json`;fs.writeFileSync(path.join(g.root,other),content);
 const before=g.saved(),r=g.call(TOP,'receive',other);assert.deepEqual([r.code,r.ok],[1,false],short(r));assert.match(r.error,/this ID stands for another question/);assert.equal(g.saved(),before,'nothing is saved');
});

// ---- the first of an older link was cancelled ----

test('R2: questions with release that 0.6.0 had linked, the first cancelled there: the last one that is cancelled takes the first back above, and none before it',t=>{
 for(const others of [['q2'],['q2','q3']]){
  const g=chats(t);for(const id of ['q1',...others])g.ask(WRITER,id,'release');
  // The files as 0.6.0 left them: the others wait with the first and were never sent, and the first is cancelled.
  const questions=path.join(g.root,'.cadence/questions'),folder=fs.readdirSync(questions).find(name=>name.startsWith('example-writer-'));
  for(const id of ['q1',...others]){
   const file=path.join(questions,folder,'questions',id,'first.link'),kept=JSON.parse(fs.readFileSync(file,'utf8')),q=kept.value.changed[id];assert.equal(q.card.question.requestId,id,'set-up: the place of the question');
   delete q.sentWord;if(id==='q1'){q.state='cancelled';q.out=[];q.card.withdrawn={reason:'not needed',by:WRITER,at:kept.value.at};}else Object.assign(q,{group:'q1',linkedTo:'q1',called:[],work:null,out:[]});
   fs.writeFileSync(file,JSON.stringify(kept));
  }
  assert.equal(g.good(WRITER,'status',{requestId:'q2'}).linkedTo,'q1','set-up: the older link is there');
  for(const id of others){
   const r=g.good(WRITER,'cancel',{requestId:id,reason:'not needed'}),last=id===others.at(-1);
   assert.deepEqual(r.messages.map(one=>[one.to,one.kind,one.card.question.requestId]),last?[[TOP,'cancel','q1']]:[],`${id} of ${others.length+1}: ${short(r)}`);
  }
 }
});

// ---- the answer to such a question gets home ----

const LOWEST='example/lowest';
// The message for `to`, with an edit on its card, laid beside the true one.
const changed=(g,from,to,edit)=>{
 const sent=from.messages.find(one=>one.to===to),file=/\.cadence[\\/]+questions[\\/]+messages[\\/]+[a-z0-9]+\.json/i.exec(sent.send)[0],message=JSON.parse(fs.readFileSync(path.join(g.root,file),'utf8'));
 edit(message.card);const content=JSON.stringify(message),name=`.cadence/questions/messages/${sha256(content)}.json`;fs.writeFileSync(path.join(g.root,name),content);return name;
};
const onward=(g,station,received)=>g.good(station,'judge',{requestId:received.requestId,inputDigest:received.judgment.inputDigest,route:'not-mine',reason:'not my area',addition:null});
for(const way of [[HELPER,WRITER,TOP],[LOWEST,HELPER,WRITER,TOP]])test(`R2 pass: ${way.length} stations, the one below Top remembers release and the asker says null: the answer by a permission gets home, and a later one of the person too`,t=>{
 const g=chats(t),asker=way[0],down=[...way].reverse().slice(1);
 if(asker===LOWEST){g.good(undefined,'station',{...STATIONS[HELPER],down:[LOWEST]});g.good(undefined,'station',{owner:'Lowest',address:LOWEST,up:HELPER,down:[]});}
 const home=answered=>down.reduce((result,station)=>g.pass(result,station),answered);
 g.ask(WRITER,'q1','release');let sent=g.ask(asker,'q2',null);for(const station of way.slice(1,-1))sent=onward(g,station,g.pass(sent,station));
 assert.equal(wordSent(sent,TOP),'release');g.pass(sent,TOP);const answered=g.permission('q2');assert.equal(answered.state,'answered',short(answered));
 const last=home(answered);assert.deepEqual([last.requestId,last.state,last.goesOn?.answer.text],['q2','answered','Yes, by SP-1.']);
 const later=home(g.person('q2','No, not this week.'));assert.deepEqual([later.state,later.goesOn?.answer.text,later.goesOn?.correction],['answered','No, not this week.',true],short(later.goesOn));
});
test('R2 caught: where no station remembers a word, a permission answers nothing: not at Top, and not on a card that comes back',t=>{
 const g=chats(t);g.pass(onward(g,WRITER,g.pass(g.ask(HELPER,'q2',null),WRITER)),TOP);const refused=g.permission('q2');assert.deepEqual([refused.code,refused.ok],[1,false],short(refused));
 // A card that claims it all the same: the answer of a permission, and no word.
 const h=chats(t);h.ask(WRITER,'q1','release');h.pass(onward(h,WRITER,h.pass(h.ask(HELPER,'q2',null),WRITER)),TOP);const back=h.pass(h.permission('q2'),WRITER);
 const claim=changed(h,back,HELPER,card=>{card.question.redReason=null;}),before=h.saved(),r=h.call(HELPER,'receive',claim);assert.deepEqual([r.code,r.ok],[1,false],short(r));assert.equal(h.saved(),before,'nothing is saved');
 assert.equal(h.pass(back,HELPER).goesOn.answer.text,'Yes, by SP-1.','the true card is taken');
});
test('R2 caught: the station that remembers release asks Top something else for it, and its chat is archived: Top takes the question over with the word',t=>{
 const g=chats(t);g.ask(WRITER,'q1','release');const received=g.pass(g.ask(HELPER,'q2',null),WRITER);
 const nested={requestId:'q3',correlationId:'order',upstreamRequestId:'q2',question:'Which page is meant?',kind:'fact',item:'page-7',area:'pages',options:[],recommendation:null,
  holding:{blockedStep:'answer the question of the helper',checkpointRef:'docs/page.md'},sourcesChecked:[{source:'handbook',state:'read',finding:'it says nothing'}],redReason:null};
 const top=g.pass(g.good(WRITER,'judge',{requestId:'q2',inputDigest:received.judgment.inputDigest,route:'missing',reason:'I do not know the page',question:nested,to:TOP}),TOP);assert.equal(top.requestId,'q3');
 g.good(TOP,'gone',{requestId:'q3',address:WRITER,seen:'archived',successor:null});const own=g.mine(g.good(TOP,'status',{requestId:'q3'}));assert.notEqual(own.ok,false,`set-up: Top answers the nested question: ${short(own)}`);
 const taken=g.good(TOP,'status',{requestId:'q2'});assert.ok(['needs-judgment','ask-person'].includes(taken.state),short(taken));assert.ok(!(taken.judgment?.permitted??[]).includes('mine'),short(taken.judgment?.permitted));
 const before=g.saved(),refused=g.mine(taken);assert.deepEqual([refused.code,refused.ok],[1,false],short(refused));assert.equal(g.saved(),before);
 const answered=g.person('q2','Only on Monday.');assert.equal(g.pass(answered,HELPER).goesOn.answer.text,'Only on Monday.');
});

// ---- the answer came home, and the asker asks anew ----

// Low asks `q2` with null, Mid adds the word it remembers, Top has the answer, and it comes home.
const cameHome=(t,answer)=>{
 const g=chats(t);g.ask(WRITER,'q1','release');g.pass(onward(g,WRITER,g.pass(g.ask(HELPER,'q2',null,version(1)),WRITER)),TOP);
 const answered=answer(g);assert.equal(answered.state,'answered',short(answered));assert.equal(g.pass(g.pass(answered,WRITER),HELPER).state,'answered','set-up: the answer is home');return g;
};
const NEXT={holding:{blockedStep:'publish the second page',checkpointRef:'docs/page.md'}};
for(const [by,answer] of [['a permission',g=>g.permission('q2')],['the person',g=>g.person('q2','Yes.')]])
 for(const [name,more] of [['another step and another recommendation',{...version(1),recommendation:{answer:'No',reason:'It is late',reversible:true},...NEXT}],['other options',{...version(2),...NEXT}]])
  test(`R2 caught: a station above added the word, and ${by} answered; the asker asks anew with null and ${name}: no earlier answer, and it goes up to the person`,t=>{
   const g=cameHome(t,answer),asked=g.ask(HELPER,'q9',null,more);
   assert.deepEqual([asked.state,asked.linkedTo??null,asked.goesOn?.answer?.text],['asked',null,undefined],`it takes over no answer: ${short(asked)}`);
   const received=g.pass(asked,WRITER);assert.equal(received.state,'needs-judgment',short(received));assert.ok(!received.judgment.permitted.includes('mine'),short(received.judgment.permitted));
   const top=g.pass(onward(g,WRITER,received),TOP);assert.ok(!(top.judgment?.permitted??[]).includes('mine'),short(top.judgment?.permitted));
   const before=g.saved(),refused=g.mine(top);assert.deepEqual([refused.code,refused.ok],[1,false]);assert.equal(g.saved(),before);
   const home=g.pass(g.pass(g.person('q9','Only on Monday.'),WRITER),HELPER);assert.deepEqual([home.requestId,home.state,home.goesOn?.answer.text],['q9','answered','Only on Monday.']);
  });
test('R2 pass: two askers below are linked, and the word is added further up: the answer by a permission reaches both, and both take it',t=>{
 const g=chats(t),askers=['example/one','example/two'];
 g.good(undefined,'station',{...STATIONS[HELPER],down:askers});for(const address of askers)g.good(undefined,'station',{owner:address.at(-1),address,up:HELPER,down:[]});
 g.ask(WRITER,'q1','release');const first=g.pass(g.ask(askers[0],'q2',null),HELPER),up=onward(g,HELPER,first);
 assert.equal(g.pass(g.ask(askers[1],'q3',null),HELPER).linkedTo,'q2','set-up: the second waits with the first');
 g.pass(onward(g,WRITER,g.pass(up,WRITER)),TOP);const answered=g.permission('q2');assert.equal(answered.state,'answered',short(answered));
 const low=g.pass(g.pass(answered,WRITER),HELPER);
 for(const [i,id] of ['q2','q3'].entries()){const home=g.pass(low,askers[i]);assert.deepEqual([home.requestId,home.state,home.goesOn?.answer.text],[id,'answered','Yes, by SP-1.']);}
});
test('R2 pass: a question that no station marked: the answer comes home over two stations, and the same question for another step takes it',t=>{
 const g=chats(t);g.pass(onward(g,WRITER,g.pass(g.ask(HELPER,'q2',null),WRITER)),TOP);const answered=g.mine(g.good(TOP,'status',{requestId:'q2'}));assert.equal(answered.state,'answered',short(answered));
 g.pass(g.pass(answered,WRITER),HELPER);const again=g.ask(HELPER,'q9',null,NEXT);assert.deepEqual([again.state,again.goesOn?.answer.text],['answered','Yes.'],short(again));
});
