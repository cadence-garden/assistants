'use strict';
// The command `way` around its block: a real project folder, the form from a file, one JSON answer.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {spawnSync}=require('node:child_process');
const repo=path.resolve(__dirname,'..'),bin=path.join(repo,'bin','cadence-gardener.mjs');
let hasBase=true;try{require.resolve('@cadence-garden/assistant-base/package.json');}catch{hasBase=false;}
const needBase=!hasBase&&process.env.CADENCE_REQUIRE_BASE!=='1'&&'Assistant Base is not installed here';
const at=m=>`2026-01-01T00:${String(m).padStart(2,'0')}:00.000Z`;

async function garden(t,additions=[]){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'way-command-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const scope=path.join(root,'node_modules','@cadence-garden');fs.mkdirSync(scope,{recursive:true});
 fs.symlinkSync(repo,path.join(scope,'gardener'),'junction');
 fs.symlinkSync(path.dirname(require.resolve('@cadence-garden/assistant-base/package.json')),path.join(scope,'assistant-base'),'junction');
 const put=(name,content)=>{
  const target=path.join(root,name),plain=typeof content==='string';
  fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,plain?content:JSON.stringify(content));
  return name;
 };
 put('package.json',{name:'garden',private:true,scripts:{gardener:'cadence-gardener'},dependencies:{'@cadence-garden/gardener':require('../package.json').version},
  ...(additions.length?{cadence:{projectAdditions:additions.map(([name,content,contexts=['request.receive']])=>({path:put(name,content),contexts,required:true}))}}:{})});
 const start=(args,env={})=>{const r=spawnSync(process.execPath,[bin,...args],{cwd:root,encoding:'utf8',windowsHide:true,env:{...process.env,CADENCE_UNATTENDED:'',CADENCE_EXECUTION_MODE:'',CADENCE_OUTPUT_LIMIT:'',BASH_MAX_OUTPUT_LENGTH:'',...env}});return {code:r.status,length:r.stdout.length,j:JSON.parse(r.stdout)};};
 const run=(...args)=>start(args),way=(form,env)=>start(['way',put('form.json',form)],env);
 const files=()=>fs.readdirSync(root,{recursive:true,withFileTypes:true}).filter(f=>f.isFile()&&!f.parentPath.includes('node_modules')&&f.name!=='form.json').map(f=>path.join(f.parentPath,f.name)).sort().map(f=>f+'\n'+fs.readFileSync(f,'utf8')).join('\n');
 const api=await import('../lib/assignment.mjs');
 const task=(requestId,more={})=>{
  const ticket={requestId,correlationId:requestId,caller:'Gardener',outcome:'Write the price page',criteria:['All prices'],scope:'docs/',authority:'Write docs/price.md',returnRoute:'chat/lead',recipient:'Writer',parentAddress:'chat/lead',chainOfCommand:api.CHAIN_OF_COMMAND,...more};
  assert.equal(api.delegateTask({project:root,ticket,now:new Date(at(0))}).ok,true);
  assert.equal(api.confirmQueued({project:root,requestId,receiver:'Writer',assignment:'chat/writer',confirmedAt:at(0),evidence:'message 1'}).ok,true);
 };
 const ask=(requestId,id,red,question='May the page go out?')=>{
  const card=api.wrapV1Question(api.readAssignment(root,requestId),{id,question,evidence:'message 2',sources_checked:[{source:'handoff',state:'read',finding:'silent'}]});
  const r=api.recordEvent({project:root,requestId,event:{id,event:'blocked',requestId,evidence:'message 2',at:at(1),questionCard:{...card,red_reason:red?'external':null}}});
  assert.equal(r.ok,true,JSON.stringify(r).slice(0,300));return r;
 };
 return {root,put,run,way,files,api,task,ask};
}
const REST={outcome:'Correct the price page?',criteria:['Every price is right','Tax is named'],scope:'docs/',authority:'Write docs/price.md',returnRoute:'chat/lead',parentAddress:'chat/lead'};
const card=text=>require(path.join(path.dirname(require.resolve('@cadence-garden/assistant-base/package.json')),'hooks','ticket-channel.cjs')).check(text);

test('without a form: what is open and the rules, below the limit, and no file changes',{skip:needBase},async t=>{
 const g=await garden(t,[['docs/house.md','A rule of this garden.\n'.repeat(400)],['docs/more.md','Another rule.\n'.repeat(500)]]);
 for(let i=0;i<30;i++)g.task('page-'+(i+10));
 for(let i=0;i<8;i++)g.ask('page-'+(i+10),'q',false,`${i}: ${'a long question '.repeat(40)}`);
 const before=g.files(),{code,length,j}=g.run('way');
 assert.equal(code,0);assert.ok(length<=24000,`${length} characters`);assert.equal(g.files(),before);
 assert.deepEqual(Object.keys(j),['ok','open','forms','rules','project_rules','later']);
 assert.equal(j.open.questions.length+j.open.left_out.questions,8);assert.equal(j.open.tasks.length+j.open.left_out.tasks,30);
 const conduct=g.run('conduct','--contexts','request.receive').j,name=r=>r.path;
 for(const r of conduct.resources)assert.ok(j.rules.resources.some(x=>x.path===r.path)||[...j.later.read_files,...j.project_rules.files].some(x=>x.startsWith(r.path)),name(r));
 assert.ok(j.rules.resources.some(r=>r.path.endsWith('core.md')));
 assert.match(j.later.by_need[0],/conduct --text <name>/,'the commands for later belong to conduct');assert.doesNotMatch(j.later.by_need.join(),/ way /);
});

test('every text of the project that belongs to the step is there or named by its path',{skip:needBase},async t=>{
 const both=['request.receive','task.delegate'],g=await garden(t,[...Array(6).keys()].map(i=>[`docs/rule-${i}.md`,`Rule ${i} of this garden.\n`.repeat(150+i*60),i<4?both:i===4?['request.receive']:['task.delegate']]));
 const named=j=>(j.project_rules?.files??[]).map(f=>f.split(' (')[0]),whole=list=>(list??[]).filter(r=>!r.piece).map(r=>r.path);
 for(const [r,mine,other] of [[g.run('way'),4,5],[g.way({kind:'hand-on',recipient:'Writer'}),5,4]]){
  assert.equal(r.code,0);const there=[...named(r.j),...whole(r.j.rules.resources)];
  for(const i of [0,1,2,3,mine])assert.equal(there.filter(x=>x===`docs/rule-${i}.md`).length,1,`rule ${i} in ${there}`);
  assert.ok(!there.includes(`docs/rule-${other}.md`));assert.equal(r.j.project_rules.left_out,undefined);
 }
 assert.ok(g.run('way').length<=24000);
 // Where the paths have no room either, the answer says how many are missing.
 const many=await garden(t,[...Array(200).keys()].map(i=>[`docs/a-rather-long-name-for-a-rule-of-this-garden-${i}.md`,'A rule.\n'])),{j,length}=many.run('way');
 assert.ok(length<=24000,`${length} characters`);assert.ok(j.project_rules.left_out>0);
 assert.ok(j.project_rules.left_out+named(j).length+whole(j.rules.resources).filter(x=>x.startsWith('docs/')).length>=200);
});

test('--open leaves out the rules; a wrong call is an error; the command is in the list',{skip:needBase},async t=>{
 const g=await garden(t);g.task('page');
 const {code,j}=g.run('way','--open');
 assert.equal(code,0);assert.deepEqual(Object.keys(j),['ok','open','forms']);assert.deepEqual(j.open.tasks.map(x=>x.requestId),['page']);
 for(const args of [['way','a.json','b.json'],['way','form.json','--open'],['way','form.txt'],['way','missing.json']]){const r=g.run(...args);assert.deepEqual([r.code,r.j.ok],[1,false],args.join(' '));}
 assert.match(g.run('nonsense').j.error,/usage-guard, way;/);
 assert.ok((await import('../lib/registry.mjs')).CORE_COMMANDS.includes('way'));
});

test('a task in two calls: the text is a card that loads the role, and the same form writes nothing',{skip:needBase},async t=>{
 const g=await garden(t),before=g.files();
 const first=g.way({kind:'hand-on',recipient:'Interpreter',operation:'request.interpret'});
 assert.equal(first.code,0,JSON.stringify(first.j).slice(0,300));assert.ok(first.j.rules.resources.length);assert.equal(first.j.remark,undefined);assert.equal(g.files(),before);
 const unfinished=g.way(first.j.form);
 assert.equal(unfinished.code,1);assert.deepEqual(unfinished.j.faults.map(f=>f.field).sort(),Object.keys(REST).sort());assert.equal(g.files(),before);
 const form={...first.j.form,...REST},done=g.way(form);
 assert.equal(done.code,0,JSON.stringify(done.j.faults));assert.equal(done.j.saved.length,1);assert.equal(done.j.send.to,'Interpreter');
 const lines=done.j.send.text.split('\n');
 assert.equal(lines[0],'Cadence delegate: role=Interpreter parent=chat/lead operation=request.interpret');
 assert.match(lines[1],/role interpreter --operation request\.interpret/);assert.match(lines[2],/^Limit: /);
 assert.deepEqual(card(done.j.send.text),{ok:true,kind:'request card',replyRequired:true});
 const saved=g.files(),again=g.way(form);
 assert.deepEqual([again.j.saved,again.j.send],[[],done.j.send]);assert.equal(g.files(),saved);
 assert.match(done.j.next,/delegate-confirm/);
});

test('an unknown recipient gets a remark; a document needs one owner; test mode saves nothing',{skip:needBase},async t=>{
 const g=await garden(t);
 const anna=g.way({kind:'hand-on',recipient:'Anna'});assert.equal(anna.code,0);assert.match(anna.j.remark,/No installed role/);
 g.put('docs/one.md','---\nowner: Anna\n---\n# One\n');g.put('docs/two.md','---\nowners: [Anna, Ben]\n---\n# Two\n');
 const two=g.way({kind:'hand-on',document:'docs/two.md'});assert.equal(two.code,1);assert.deepEqual([two.j.faults[0].field,two.j.faults[0].found],['document',['Anna','Ben']]);
 const one=g.way({kind:'hand-on',document:'docs/one.md'});assert.match(one.j.next,/Anna/);
 const before=g.files(),form={...one.j.form,...REST};
 const tried=g.way(form,{CADENCE_EXECUTION_MODE:'test',CADENCE_TEST_RUN:'run-1'});
 assert.deepEqual(tried.j.saved,[]);assert.equal(tried.j.send,undefined);assert.equal(g.files(),before);
 assert.equal(g.way(form).j.send.to,'Anna');
});

test('the form for an answer to a question of which nobody said who decides, or that is perhaps a marked matter: the fault names assignment-answer, and that way works',{skip:needBase},async t=>{
 const own={text:'Yes.',decided_by:'Gardener',level:'green',basis:'the plan',authority_source:'the task',reversible:true,how_to_undo:'a newer answer',answered_at:at(3),revision:1};
 for(const matter of ['not said','perhaps the same']){
  const g=await garden(t);g.task('page');g.task('other');
  const say=more=>g.api.recordEvent({project:g.root,requestId:'page',event:{id:'q',event:'blocked',requestId:'page',evidence:'message 2',at:at(1),question:'May I go on?',...more}});assert.equal(say(matter==='not said'?{}:{red_reason:null}).ok,true);
  if(matter!=='not said')assert.equal(g.api.recordEvent({project:g.root,requestId:'other',event:{id:'m',event:'blocked',requestId:'other',evidence:'message 2',at:at(1),question:'May I go on?',red_reason:'release'}}).ok,true);
  const form={kind:'answer',requestId:'page',question:'q',words:'Yes.',reading:'Go on.',how_to_undo:null},before=g.files(),r=g.way(form);
  assert.equal(r.code,1);assert.match(JSON.stringify(r.j.faults),/assignment-answer/,matter);assert.equal(g.files(),before);
  const more=matter==='not said'?{red_reason:null}:{other_matter:['other/m']},done=g.run('assignment-answer','--spec',g.put('answer.json',{requestId:'page',question:'q',at:at(3),cardAnswer:own,...more}));
  assert.deepEqual([done.code,done.j.status],[0,'answer-relayed'],JSON.stringify(done.j).slice(0,500));
 }
});

test('an answer for the person only: first the record of the question, then their words',{skip:needBase},async t=>{
 const g=await garden(t);g.task('page');g.ask('page','q',true);
 const open=()=>g.run('way','--open').j,form={...open().forms.answer,words:'Yes, today. ',reading:'It goes out today.',how_to_undo:null};
 assert.deepEqual([form.requestId,form.question],['page','q'],'the only open question is filled in');
 const before=g.files(),early=g.way(form);
 assert.equal(early.code,1);assert.equal(early.j.faults[0].field,'question');assert.match(early.j.faults[0].expected,/assignment-escalate/);assert.equal(g.files(),before);
 assert.equal(g.run('assignment-escalate','--spec',g.put('ask.json',{requestId:'page',question:'q',askedInChat:'May it?',at:at(2)})).j.ok,true);
 assert.equal(open().open.questions[0].put_to_person,true);
 g.put('.cadence/publisher/bindings/tracker.json','{}');
 assert.equal(open().open.questions[0].put_to_person,false,'with a Publisher only its receipt counts');assert.equal(g.way(form).code,1);
 fs.rmSync(path.join(g.root,'.cadence/publisher'),{recursive:true});
 const done=g.way(form);assert.equal(done.code,0,JSON.stringify(done.j));
 assert.ok(done.j.send.text.includes('\nYes, today. \n'));assert.equal(card(done.j.send.text).ok,true);assert.deepEqual(open().open.questions,[]);
});

test('a question that the check of a result asked is shown too, until it is answered',{skip:needBase},async t=>{
 const g=await garden(t);g.task('page');
 const spec=g.put('check.json',{requestId:'page',delivery:{requestId:'page',owner:'Writer',revision:'r1',evidenceRef:'commit 1'},checks:[{criterion:'All prices',status:'pass',evidence:'file'}],
  questionCard:{question:'Shall this be merged?',red_reason:'merge',options:[{option:'Yes',consequence:'It is on the site'},{option:'No',consequence:'It waits'}],recommendation:{answer:'Yes',reason:'The checks pass',reversible:true}}});
 assert.equal(g.run('accept-result','--spec',spec).j.status,'blocked-decision');
 const shown=()=>g.run('way','--open').j,first=shown(),[q]=first.open.questions;
 assert.deepEqual([first.open.questions.length,q.requestId,q.words,q.person_only,q.put_to_person,q.answer_with],[1,'page','Shall this be merged?',true,false,'accept-answer, revision r1']);
 assert.notEqual(first.forms.answer.question,q.question,'the form of way is not for this question');
 const wrong=g.way({kind:'answer',requestId:'page',question:q.question,words:'Yes.',reading:'Merge it.',how_to_undo:null});
 assert.equal(wrong.code,1);assert.match(wrong.j.faults[0].expected,/accept-answer \(revision r1\)/);
 const send=more=>g.run('accept-answer','--spec',g.put('answer.json',{requestId:'page',revision:'r1',at:at(3),...more}));
 const answer={text:'Yes.',reading:'Merge it.',decided_by:'the person',level:'red',basis:'asked',authority_source:'the person',reversible:true,how_to_undo:'Revert it',answered_at:at(3),revision:1};
 const early=send({answer});assert.equal(early.j.status,'refused');assert.equal(JSON.stringify(shown().open.questions),JSON.stringify([q]));
 assert.equal(send({askedInChat:'May it be merged?',at:at(2)}).j.status,'asked-in-chat');assert.equal(shown().open.questions[0].put_to_person,true);
 assert.equal(send({answer}).j.status,'resumed');assert.deepEqual(shown().open.questions,[]);
});

test('the save itself refuses an answer to a question of the check without the person',{skip:needBase},async t=>{
 const g=await garden(t);g.task('page');const {verifyResult}=await import('../lib/acceptance.mjs');
 assert.equal(verifyResult({project:g.root,requestId:'page',delivery:{requestId:'page',owner:'Writer',revision:'r1',evidenceRef:'commit 1'},checks:[{criterion:'All prices',status:'pass',evidence:'file'}],
  questionCard:{question:'Shall this be merged?',red_reason:'merge',options:[{option:'Yes',consequence:'On the site'},{option:'No',consequence:'It waits'}],recommendation:{answer:'Yes',reason:'The checks pass',reversible:true}}}).status,'blocked-decision');
 const before=g.files(),record=g.api.readAssignment(g.root,'page');
 record.dispositions[0].questionCard.answer={text:'Yes.',decided_by:'Gardener',level:'red',answered_at:at(3),revision:1};
 assert.throws(()=>g.api.saveAssignment(g.root,record),{code:'PERSON_NOT_ASKED'});assert.equal(g.files(),before);
});

test('an answer in the plain form is not replaced silently, and a linked asker gets the answer too',{skip:needBase},async t=>{
 const g=await garden(t);for(const id of ['a','b','c'])g.task(id);
 g.ask('a','q',false,'With tax?');
 assert.equal(g.api.relayAnswer({project:g.root,requestId:'a',question:'q',answer:'Yes.',answeredBy:'Gardener',at:at(2)}).ok,true);
 const form={kind:'answer',requestId:'a',question:'q',words:'No.',reading:'Without tax.',how_to_undo:'a newer answer'},kept=g.way(form);
 assert.deepEqual([kept.code,kept.j.faults[0].field,kept.j.faults[0].found,kept.j.form.replaces],[1,'replaces','Yes.',0]);
 assert.equal(g.way(kept.j.form).code,0);
 const c=g.api.wrapV1Question(g.api.readAssignment(g.root,'b'),{id:'q',question:'Which font?',evidence:'m',sources_checked:[{source:'handoff',state:'read',finding:'silent'}]});
 for(const id of ['b','c'])assert.equal(g.api.recordEvent({project:g.root,requestId:id,event:{id:'q',event:'blocked',requestId:id,evidence:'m',at:at(3),questionCard:{...c,red_reason:null,request_id:id+'/q',correlation_id:id}}}).ok,true);
 assert.deepEqual(g.run('way','--open').j.open.questions.find(q=>q.requestId==='c').answer_there,{requestId:'b',question:'q'});
 assert.equal(g.way({...form,requestId:'c'}).j.faults[0].field,'question');
 const both=g.way({...form,requestId:'b'});
 assert.equal(both.code,0,JSON.stringify(both.j));assert.equal(both.j.send_also.length,1);assert.match(both.j.send_also[0].text,/Request ID: c\n/);
 assert.deepEqual(g.way({...form,requestId:'b'}).j.send_also,both.j.send_also);
});

test('parked works in the morning after, and an answered question leaves the list',{skip:needBase},async t=>{
 const g=await garden(t);
 assert.equal(g.run('park','Shall the shop close?','--unattended','--run-id','night-1').code,0);
 const {j}=g.run('parked');assert.equal(j.count,1);
 assert.deepEqual(g.run('way','--open').j.open.own,[{id:j.parked[0].key,question:'Shall the shop close?',from:'parked'}]);
 assert.equal(g.run('parked','--answered',j.parked[0].key).code,0);
 assert.equal(g.run('parked').j.count,0);assert.deepEqual(g.run('way','--open').j.open.own,[]);
 assert.equal(g.run('parked','--unattended','--run-id','night-1').j.count,1);
});

test('the form for an answer takes only the words of the person: a field that it does not know saves nothing',{skip:needBase},async t=>{
 const g=await garden(t);g.task('page');g.ask('page','q',false);
 const form={kind:'answer',requestId:'page',question:'q',words:'Yes.',reading:'With tax.',how_to_undo:null},before=g.files();
 const r=g.way({...form,decided_by:'Gardener',level:'green'});
 assert.deepEqual([r.code,r.j.saved,r.j.faults.map(f=>f.field)],[1,[],['decided_by','level']]);assert.equal(g.files(),before);
 assert.match(r.j.faults[0].expected,/words of the person.*assignment-answer/);
 assert.deepEqual({...r.j.form,words:form.words},form,'the form comes back without them');
 // Sent again as it is, it must not save the words: they may be the Gardener's.
 assert.deepEqual([g.way(r.j.form).code,g.files()],[1,before]);
 assert.match(g.run('way','--open').j.forms.answer.words,/assignment-answer/);
 // The way that it names: the Gardener's own answer stays its own.
 const own={text:'Yes.',decided_by:'Gardener',level:'green',basis:'the plan',authority_source:'the task',reversible:true,how_to_undo:'a newer answer',answered_at:at(3),revision:1};
 assert.equal(g.run('assignment-answer','--spec',g.put('form.json',{requestId:'page',question:'q',at:at(3),cardAnswer:own})).code,0);
 assert.equal(g.api.readAssignment(g.root,'page').history.find(h=>h.id==='q').questionCard.answer.decided_by,'Gardener');
});

test('a task that is blocked without a question waits in the list; only a record that cannot be read is damaged',{skip:needBase},async t=>{
 const g=await garden(t);for(const id of ['page','other','broken'])g.task(id);
 assert.equal(g.run('assignment-event','--spec',g.put('form.json',{requestId:'page',event:{id:'b1',event:'blocked',requestId:'page',at:at(2),evidence:'no access'}})).code,0);
 g.ask('other','q',true);
 const file=path.join(g.root,g.api.recordPath('broken'));fs.writeFileSync(file,'{');
 const {open}=g.run('way','--open').j,[mine]=open.tasks.filter(x=>x.requestId==='page');
 assert.deepEqual(open.tasks.map(x=>x.requestId).sort(),['other','page']);assert.deepEqual([mine.last.event,mine.last.evidence],['blocked','no access']);
 assert.equal(open.damaged.length,1);assert.ok(!JSON.stringify(open.damaged).includes('page'));
 assert.deepEqual(open.questions.filter(q=>q.requestId==='page').map(q=>[q.question,q.words,q.person_only]),[['b1',null,false]]);
});

test('accept-answer below another Gardener names the field for the card that came down, and takes it',{skip:needBase},async t=>{
 const g=await garden(t);g.task('page',{parent:{requestId:'all',link:'chat/top'}});
 const held=g.run('accept-result','--spec',g.put('form.json',{requestId:'page',delivery:{requestId:'page',owner:'Writer',revision:'r1',evidenceRef:'commit 1'},checks:[{criterion:'All prices',status:'pass',evidence:'file'}],
  questionCard:{question:'Shall this be merged?',red_reason:'merge',options:[{option:'Yes',consequence:'On the site'},{option:'No',consequence:'It waits'}],recommendation:{answer:'Yes',reason:'The checks pass',reversible:true}}})).j;
 assert.equal(held.status,'blocked-decision',JSON.stringify(held).slice(0,300));
 const answer={text:'Yes.',reading:'Merge it.',decided_by:'the person',level:'red',basis:'asked',authority_source:'the person',reversible:true,how_to_undo:'Revert it',answered_at:at(4),revision:1};
 const send=more=>g.run('accept-answer','--spec',g.put('form.json',{requestId:'page',revision:'r1',at:at(5),answer,...more})),before=g.files(),r=send();
 assert.equal(r.j.status,'refused');assert.match(r.j.detail,/questionCard/);assert.equal(g.files(),before);
 assert.equal(send({questionCard:{...held.questionCard,asked_in_chat:{words:'May it be merged?',at:at(3)}}}).j.status,'resumed');
});

// A changed answer is never lost behind "already recorded": the same number, or a lower one, counts as a
// repetition only with the same words, the same reading and the same person who decided.
const numbered=(more={})=>({text:'Yes.',reading:'With tax.',decided_by:'the person',level:'red',basis:'asked',authority_source:'the person',reversible:true,how_to_undo:'a newer answer',answered_at:at(3),revision:1,...more});
const CHANGES=[{text:'No.'},{reading:'Without tax.'},{decided_by:'Gardener'},{how_to_undo:'cannot be undone',reversible:false}];
const number=(g,send,shown)=>{
 assert.equal(send(numbered()).code,0);let kept=g.files();
 const again=send(numbered());assert.deepEqual([again.code,again.j.ok,again.j.writes],[0,true,[]]);assert.equal(g.files(),kept);
 for(const change of CHANGES){
  const r=send(numbered(change));
  assert.deepEqual([r.code,r.j.ok],[1,false],JSON.stringify([change,r.j]).slice(0,400));assert.equal(g.files(),kept,'nothing is saved');
  assert.match(r.j.detail,/revision 2\b/);assert.equal(r.j.next_revision,2);
 }
 assert.equal(send(numbered({text:'No.',revision:2,supersedes:shown})).code,0);kept=g.files();
 // The first answer once more is not what is saved now: the person may have gone back to it.
 const back=send(numbered());assert.deepEqual([back.code,back.j.earlier_revision,back.j.next_revision],[1,1,undefined],JSON.stringify(back.j).slice(0,300));assert.match(back.j.detail,/arrived late/);assert.equal(g.files(),kept);
 // The number of the replaced answer is taken as a text and as a number; an empty reading is none.
 const later={text:'Later.',reading:undefined,revision:3,supersedes:typeof shown==='string'?2:'2'};
 assert.equal(send(numbered(later)).code,0);kept=g.files();
 assert.deepEqual(send(numbered({...later,reading:' '})).j.ok,true);assert.equal(g.files(),kept);
};

test('assignment-answer: a changed answer with an old number is refused with the number to give',{skip:needBase},async t=>{
 const g=await garden(t);g.task('page');g.ask('page','q',false);
 number(g,cardAnswer=>g.run('assignment-answer','--spec',g.put('form.json',{requestId:'page',question:'q',at:at(4),cardAnswer})),'1');
});

test('assignment-answer: a question for the person keeps the same rule',{skip:needBase},async t=>{
 const g=await garden(t);g.task('page');g.ask('page','q',true);
 assert.equal(g.run('assignment-escalate','--spec',g.put('form.json',{requestId:'page',question:'q',askedInChat:'May it?',at:at(2)})).code,0);
 const send=more=>g.run('assignment-answer','--spec',g.put('form.json',{requestId:'page',question:'q',at:at(4),cardAnswer:numbered(more)}));
 assert.equal(send().code,0);const kept=g.files(),r=send({text:'No.'});
 assert.deepEqual([r.code,r.j.next_revision],[1,2]);assert.equal(g.files(),kept);
});

test('accept-answer: a changed answer with an old number is refused with the number to give',{skip:needBase},async t=>{
 const g=await garden(t);g.task('page');
 assert.equal(g.run('accept-result','--spec',g.put('form.json',{requestId:'page',delivery:{requestId:'page',owner:'Writer',revision:'r1',evidenceRef:'commit 1'},checks:[{criterion:'All prices',status:'pass',evidence:'file'}],
  questionCard:{question:'With tax?',red_reason:null,options:[{option:'Yes',consequence:'Tax is named'},{option:'No',consequence:'It is not'}],recommendation:{answer:'Yes',reason:'Usual',reversible:true}}})).j.status,'blocked-decision');
 number(g,answer=>g.run('accept-answer','--spec',g.put('form.json',{requestId:'page',revision:'r1',at:at(4),answer})),1);
});

test('way: the person says the same as a saved answer of the Gardener, and that is saved as theirs',{skip:needBase},async t=>{
 const g=await garden(t);g.task('page');g.ask('page','q',false);
 assert.equal(g.api.relayAnswer({project:g.root,requestId:'page',question:'q',at:at(4),cardAnswer:numbered({decided_by:'Gardener',level:'green'})}).ok,true);
 const kept=g.files(),form={kind:'answer',requestId:'page',question:'q',words:'Yes.',reading:'With tax.',how_to_undo:'a newer answer'},r=g.way(form);
 assert.deepEqual([r.code,r.j.faults?.[0].field,r.j.form?.replaces],[1,'replaces',1],JSON.stringify(r.j).slice(0,300));assert.equal(g.files(),kept);
 assert.equal(g.way(r.j.form).code,0);
 const saved=g.api.readAssignment(g.root,'page').history.find(h=>h.id==='q').questionCard.answer;
 assert.deepEqual([saved.decided_by,saved.revision],['the person',2]);
 const again=g.way(form);assert.deepEqual([again.code,again.j.saved],[0,[]]);
});

test('parked --answered: words that it cannot keep are refused',{skip:needBase},async t=>{
 const g=await garden(t);g.run('park','Shall the shop close?','--unattended','--run-id','night-1');
 const key=g.run('parked').j.parked[0].key,before=g.files();
 for(const extra of [['Yes, on Monday.'],['--answer','Yes, on Monday.'],['--text','Yes']]){
  const r=g.run('parked','--answered',key,...extra);
  assert.deepEqual([r.code,r.j.ok],[1,false],extra.join(' '));assert.match(r.j.detail,/not the words/);assert.equal(g.files(),before);
 }
 assert.equal(g.run('parked','--answered',key).code,0);
});

test('the answer to a question from the check of a result carries the card down, and accept-answer takes it',{skip:needBase},async t=>{
 const below=await garden(t),above=await garden(t);above.task('all');below.task('page',{correlationId:'all',parent:{requestId:'all',link:'chat/top'}});
 const held=below.run('accept-result','--spec',below.put('form.json',{requestId:'page',delivery:{requestId:'page',owner:'Writer',revision:'r1',evidenceRef:'commit 1'},checks:[{criterion:'All prices',status:'pass',evidence:'file'}],
  questionCard:{question:'Shall this be merged?',red_reason:'merge',options:[{option:'Yes',consequence:'On the site'},{option:'No',consequence:'It waits'}],recommendation:{answer:'Yes',reason:'The checks pass',reversible:true},sources_checked:[{source:'handoff',state:'read',finding:'silent'}]}})).j;
 const {event}=held.assignmentEvent,came=above.run('assignment-event','--spec',above.put('form.json',{requestId:'all',event}));assert.equal(came.code,0,JSON.stringify(came.j).slice(0,400));
 assert.equal(above.run('assignment-escalate','--spec',above.put('form.json',{requestId:'all',question:event.id,askedInChat:'May it be merged?',at:event.at})).j.status,'asked-in-chat');
 const sent=above.way({kind:'answer',requestId:'all',question:event.id,words:'Yes.',reading:'Merge it.',how_to_undo:null});assert.equal(sent.code,0,JSON.stringify(sent.j).slice(0,400));
 const line=sent.j.send.text.split('\n').find(l=>l.startsWith('Answered question card: '));assert.ok(line,sent.j.send.text);
 const questionCard=JSON.parse(line.slice('Answered question card: '.length)),{answer}=questionCard;
 const done=below.run('accept-answer','--spec',below.put('form.json',{requestId:'page',revision:'r1',at:answer.answered_at,answer,questionCard}));
 assert.deepEqual([done.code,done.j.status,done.j.answer?.text],[0,'resumed','Yes.'],JSON.stringify(done.j).slice(0,400));
});

test('a linked asker that a crash left without the answer gets it by a repetition',{skip:needBase},async t=>{
 for(const again of ['way','assignment-answer']){
  const g=await garden(t);g.task('page');g.task('two');g.ask('page','q',false);
  const card=g.api.wrapV1Question(g.api.readAssignment(g.root,'two'),{id:'q2',question:'And the other page?',evidence:'message 3',sources_checked:[{source:'handoff',state:'read',finding:'silent'}]});
  const linked=g.api.recordEvent({project:g.root,requestId:'two',event:{id:'q2',event:'blocked',requestId:'two',evidence:'message 3',at:at(2),questionCard:{...card,red_reason:null},linkTo:{request_id:'page/q',reason:'the same matter'}}});assert.equal(linked.status,'linked');
  const file=path.join(g.root,g.api.recordPath('two')),before=fs.readFileSync(file,'utf8'),form={kind:'answer',requestId:'page',question:'q',words:'Yes.',reading:'Both.',how_to_undo:null};
  assert.equal(g.way(form).code,0);fs.writeFileSync(file,before);
  const saved=g.api.readAssignment(g.root,'page').history.find(h=>h.id==='q').questionCard.answer;
  const r=again==='way'?g.way(form):g.run('assignment-answer','--spec',g.put('form.json',{requestId:'page',question:'q',at:at(5),cardAnswer:saved}));
  assert.equal(r.code,0,JSON.stringify(r.j).slice(0,400));
  const own=g.api.readAssignment(g.root,'two').history;assert.equal(own.find(h=>h.id==='q2').questionCard.answer.text,'Yes.');assert.equal(own.filter(h=>h.kind==='answer').length,1);
  assert.equal(g.api.readAssignment(g.root,'page').history.filter(h=>h.kind==='answer').length,1,'the first asker is not answered twice');
  const kept=g.files();assert.equal(g.way(form).code,0);assert.equal(g.files(),kept);
 }
});

test('a repeated answer goes only to an open question that was linked when the answer was given',{skip:needBase},async t=>{
 const link=(g,task,m)=>{const card=g.api.wrapV1Question(g.api.readAssignment(g.root,task),{id:task+'-q',question:`And ${task}?`,evidence:'message 3',sources_checked:[{source:'handoff',state:'read',finding:'silent'}]});
  const r=g.api.recordEvent({project:g.root,requestId:task,event:{id:task+'-q',event:'blocked',requestId:task,evidence:'message 3',at:at(m),questionCard:{...card,red_reason:null},linkTo:{request_id:'page/q',reason:'the same matter'}}});assert.equal(r.status,'linked',JSON.stringify(r).slice(0,300));};
 const of=(g,task)=>g.api.readAssignment(g.root,task).history.find(h=>h.id===task+'-q').questionCard;
 const give=(g,more={})=>g.run('assignment-answer','--spec',g.put('form.json',{requestId:'page',question:'q',at:at(5),cardAnswer:{text:'Yes.',decided_by:'Gardener',level:'green',basis:'plan',authority_source:'task',reversible:true,how_to_undo:'newer',answered_at:at(5),revision:1,...more}}));
 // A yellow answer waits for the person, so the question is still open, and somebody links meanwhile.
 const g=await garden(t);g.task('page');g.task('late');g.ask('page','q',false);
 const bindings={attention_mark:{red:'please',yellow:'look',clear:'none'}};
 assert.equal(give(g,{level:'yellow'}).code,0);
 const put=g.run('assignment-escalate','--spec',g.put('form.json',{requestId:'page',question:'q',level:'yellow',at:at(6),item:'item-1',bindings,receipt:{publisher_receipt:'R1',readback:{item:'item-1',mark:'look'}}}));assert.equal(put.code,0,JSON.stringify(put.j).slice(0,300));
 link(g,'late',7);const kept=g.files();
 const again=give(g,{level:'yellow'});assert.deepEqual([again.code,again.j.status],[0,'duplicate-ignored']);assert.equal(g.files(),kept);assert.equal(of(g,'late').answer,undefined);
 // After a crash: one question was closed, one task was cancelled, one is still open.
 const h=await garden(t);h.task('page');h.ask('page','q',false);const tasks=['closed','ended','short','open'];
 for(const task of tasks){h.task(task);link(h,task,2);}
 const saved=tasks.map(task=>{const file=path.join(h.root,h.api.recordPath(task));return [file,fs.readFileSync(file,'utf8')];});
 assert.equal(give(h).code,0);for(const [file,text] of saved)fs.writeFileSync(file,text);
 assert.equal(h.run('assignment-close','--spec',h.put('form.json',{requestId:'closed',question:'closed-q',state:'closed-unanswered',reason:'not needed',at:at(6)})).code,0);
 assert.equal(h.api.recordEvent({project:h.root,requestId:'ended',event:{id:'end',event:'cancelled',requestId:'ended',evidence:'message 9',at:at(6)}}).ok,true);
 // It got another answer in the short form meanwhile: that is the newer one.
 assert.equal(h.run('assignment-answer','--spec',h.put('form.json',{requestId:'short',question:'short-q',at:at(6),answer:'No.',answeredBy:'Gardener'})).code,0);
 const r=give(h);assert.deepEqual([r.code,r.j.status,r.j.linked?.map(l=>l.requestId)],[0,'linked-askers-completed',['open']],JSON.stringify(r.j).slice(0,300));
 assert.deepEqual(tasks.map(task=>of(h,task).answer?.text),[undefined,undefined,undefined,'Yes.']);
});

test('below another Gardener: answer 1 that arrives after answer 2 is known as replaced',{skip:needBase},async t=>{
 const g=await garden(t);g.task('page',{parent:{requestId:'all',link:'chat/top'}});g.ask('page','q',false);
 const own=g.api.readAssignment(g.root,'page').history.find(h=>h.id==='q').questionCard;
 const first={text:'Blue.',decided_by:'Top Gardener',level:'green',basis:'plan',authority_source:'task',reversible:true,how_to_undo:'repaint',answered_at:at(3),revision:1},second={...first,text:'Red.',answered_at:at(4),revision:2,supersedes:'1'};
 const down=(answer,more)=>g.run('assignment-answer','--spec',g.put('form.json',{requestId:'page',question:'q',at:at(6),questionCard:{...own,answer,...more}}));
 const two=down(second,{answer_history:[first]});assert.equal(two.code,0,JSON.stringify(two.j).slice(0,300));
 assert.doesNotMatch(JSON.stringify(two.j.apply??''),/repaint/,'nobody here acted on answer 1');
 const kept=g.files(),one=down(first);assert.deepEqual([one.code,one.j.reason,one.j.earlier_revision,one.j.next_revision],[1,'answer-replaced-before',1,undefined],JSON.stringify(one.j).slice(0,300));assert.equal(g.files(),kept);
 assert.equal(down(second,{answer_history:[first]}).j.status,'duplicate-ignored');
});

test('below another Gardener: answers in the right order leave no list of earlier ones, and a missed one is kept once',{skip:needBase},async t=>{
 const g=await garden(t);g.task('page',{parent:{requestId:'all',link:'chat/top'}});g.ask('page','q',false);
 const of=()=>g.api.readAssignment(g.root,'page').history.find(h=>h.id==='q').questionCard,own=of(),all=[];
 const down=(revision,more={})=>{
  const answer={text:'Text '+revision,decided_by:'Top Gardener',level:'green',basis:'plan',authority_source:'task',reversible:true,how_to_undo:'repaint',answered_at:at(2+revision),revision,...(revision>1?{supersedes:String(revision-1)}:{})};
  const r=g.run('assignment-answer','--spec',g.put('form.json',{requestId:'page',question:'q',at:at(20+revision),questionCard:{...own,answer,answer_history:[...all],...more}}));
  assert.equal(r.code,0,JSON.stringify(r.j).slice(0,300));all.push(answer);
 };
 for(const n of [1,2,3])down(n);
 assert.equal(of().answers_before,undefined);assert.deepEqual(of().answer_history.map(a=>a.revision),[1,2]);
 // Answer 4 never came here: the cards of 5 and 6 both name it, and it is kept once.
 all.push({...all[2],text:'Text 4',revision:4,supersedes:'3'});down(5);down(6,{answers_before:[all[3]]});
 assert.deepEqual(of().answers_before.map(a=>a.revision),[4]);
});

test('way: words that were replaced are named so, and the form sent again saves nothing',{skip:needBase},async t=>{
 const g=await garden(t);g.task('page');g.ask('page','q',false);
 const form=(words,more={})=>({kind:'answer',requestId:'page',question:'q',words,reading:'So.',how_to_undo:null,...more});
 assert.equal(g.way(form('Blue.')).code,0);assert.equal(g.way(form('Red.',{replaces:1})).code,0);
 const kept=g.files(),r=g.way(form('Blue.'));assert.equal(r.code,1);assert.match(JSON.stringify(r.j),/these words were answer 1, and answer 2 has replaced them/);assert.equal(r.j.form.replaces,undefined);
 assert.equal(g.way(r.j.form).code,1);assert.equal(g.files(),kept);
 assert.equal(g.way(form('Green.')).j.form.replaces,2,'new words still get the number');
 assert.equal(g.way(form('Blue.',{replaces:2})).code,0,'the person went back to it');
});

test('a short answer reaches every open question that is linked, or says that only the full form is taken',{skip:needBase},async t=>{
 const link=(g,task,m=2)=>{const card=g.api.wrapV1Question(g.api.readAssignment(g.root,task),{id:task+'-q',question:`And ${task}?`,evidence:'message 3',sources_checked:[{source:'handoff',state:'read',finding:'silent'}]});
  const r=g.api.recordEvent({project:g.root,requestId:task,event:{id:task+'-q',event:'blocked',requestId:task,evidence:'message 3',at:at(m),questionCard:{...card,red_reason:null},linkTo:{request_id:'page/q',reason:'the same matter'}}});assert.equal(r.status,'linked');};
 const short=(g,answer='Yes.')=>g.run('assignment-answer','--spec',g.put('form.json',{requestId:'page',question:'q',at:at(5),answer,answeredBy:'Gardener'}));
 const state=(g,task)=>g.api.assignmentState(g.api.readAssignment(g.root,task));
 const g=await garden(t);g.task('page');g.ask('page','q',false);for(const task of ['two','closed','ended']){g.task(task);link(g,task);}
 assert.equal(g.run('assignment-close','--spec',g.put('form.json',{requestId:'closed',question:'closed-q',state:'closed-unanswered',reason:'not needed',at:at(3)})).code,0);
 assert.equal(g.api.recordEvent({project:g.root,requestId:'ended',event:{id:'end',event:'cancelled',requestId:'ended',evidence:'message 9',at:at(3)}}).ok,true);
 const file=path.join(g.root,g.api.recordPath('page')),before=fs.readFileSync(file,'utf8');
 const r=short(g);assert.deepEqual([r.code,r.j.status,r.j.linked?.map(l=>[l.requestId,l.question,l.relay.answer])],[0,'answer-relayed',[['two','two-q','Yes.']]],JSON.stringify(r.j).slice(0,400));
 assert.equal(state(g,'two').openQuestion,null);assert.equal(state(g,'two').resumed,true);assert.deepEqual(g.run('way','--open').j.open.questions,[]);
 // A stop before the first asker is saved: the same call again ends it, and nobody is answered twice.
 fs.writeFileSync(file,before);assert.equal(short(g).code,0);
 for(const task of ['page','two'])assert.equal(g.api.readAssignment(g.root,task).history.filter(h=>h.kind==='answer').length,1);
 // A full answer afterwards still reaches both, also by a repetition after a stop.
 const two=path.join(g.root,g.api.recordPath('two')),kept=fs.readFileSync(two,'utf8'),form={kind:'answer',requestId:'page',question:'q',words:'No.',reading:'Not yet.',how_to_undo:null,replaces:0};
 assert.equal(g.way(form).code,0);fs.writeFileSync(two,kept);assert.equal(g.way(form).code,0);
 assert.equal(g.api.readAssignment(g.root,'two').history.find(h=>h.id==='two-q').questionCard.answer?.text,'No.');
});

test('the Gardener of another project gets the request without the line for a delegate',{skip:needBase},async t=>{
 const g=await garden(t);
 g.put('gardener.json',{});g.put('.cadence/projects.yaml','projects:\n  shop:\n    name: Shop\n    gardener: Gardener Shop\n  market:\n    name: Market\n    gardener: Market keeper\n');
 const send=recipient=>{const first=g.way({kind:'hand-on',recipient});assert.equal(first.code,0,JSON.stringify(first.j).slice(0,300));const r=g.way({...first.j.form,...REST});assert.equal(r.code,0,JSON.stringify(r.j.faults));return r.j.send.text;};
 for(const name of ['Gardener Shop','\u{1F9D1}\u200D\u{1F33E} Gardener Shop','Gardener Elsewhere','Market keeper']){
  const text=send(name);assert.doesNotMatch(text,/Cadence delegate:/,name);assert.match(text,/^Limit: /);assert.deepEqual(card(text),{ok:true,kind:'request card',replyRequired:true});
 }
 for(const name of ['Writer','Interpreter','Gardener','Reviewer, gardener team'])assert.match(send(name),new RegExp('^Cadence delegate: role='+name.replaceAll(' ','-')));
 const ticket={requestId:'t1',correlationId:'t1',caller:'Gardener',recipient:'Gardener Shop',...REST,chainOfCommand:g.api.CHAIN_OF_COMMAND};
 const r=g.run('delegate-task','--spec',g.put('form.json',ticket));assert.equal(r.code,0,JSON.stringify(r.j).slice(0,300));
 assert.equal(r.j.delegateMarker,undefined);assert.doesNotMatch(r.j.next,/starts with delegateMarker/);
 assert.match(g.run('delegate-task','--spec',g.put('form.json',{...ticket,requestId:'t2',correlationId:'t2',recipient:'Writer'})).j.delegateMarker,/^Cadence delegate: role=Writer/);
});

test('way names the way to the end of a task: following its line closes the task',{skip:needBase},async t=>{
 const g=await garden(t);assert.equal(g.run('way','--open').j.open.record_result,undefined,'nothing to record without a task');
 g.task('page');const open=g.run('way','--open').j.open,line=open.record_result;assert.equal(typeof line,'string');assert.ok(line.length<1500,line.length);
 assert.equal(g.run('way').j.open.record_result,line);
 const calls=[...line.matchAll(/(assignment-event|accept-result) --spec <file>, the file: (\{.*?\})(?=[.;] |[.;]?$)/g)];assert.deepEqual(calls.map(c=>c[1]),['assignment-event','accept-result'],line);
 const fill=text=>JSON.parse(text.replaceAll('<task>','page').replaceAll('<owner>',open.tasks[0].owner).replaceAll('<ISO time>',at(6)).replaceAll('<revision>','abc123').replaceAll('<criterion, word for word>','All prices').replaceAll('<proof>','commit abc123').replaceAll('<new ID>','r1').replaceAll('pass|fail|missing','pass'));
 const event=g.run(calls[0][1],'--spec',g.put('form.json',fill(calls[0][2])));assert.deepEqual([event.code,event.j.status],[0,'applied'],JSON.stringify(event.j).slice(0,300));
 assert.deepEqual(event.j.criteria,['All prices'],'the answer names the criteria for the next call');
 assert.deepEqual(g.run('way','--open').j.open.tasks[0].criteria,['All prices'],'and the list for a result that waits');
 const end=g.run(calls[1][1],'--spec',g.put('form.json',fill(calls[1][2])));assert.deepEqual([end.code,end.j.status],[0,'accepted'],JSON.stringify(end.j).slice(0,300));
 assert.deepEqual(g.run('way','--open').j.open.tasks,[]);
});

test('way prints no full path of a place outside the project',{skip:needBase},async t=>{
 const g=await garden(t),{bridgeStatus,STATE_DIR}=await import('../lib/bridge.mjs'),away=path.join(path.dirname(g.root),'snapshots','bridge-1');
 g.put(STATE_DIR+'/journal.json',{schema:'cadence-bridge-journal-v1',state:'archived',runs:[{id:'bridge-1',phases:{snapshot:{path:away,restore:path.join(away,'restore.mjs')}}}]});
 assert.equal(bridgeStatus(g.root).lastRun.phases.snapshot.path,away);
 for(const r of [g.run('way'),g.way({kind:'hand-on',recipient:'Writer'})]){
  assert.equal(r.code,0);assert.ok(!JSON.stringify(r.j).includes(JSON.stringify(away).slice(1,-1)));
 }
 assert.equal(g.run('way').j.rules.bridge.lastRun.phases.snapshot.restore,'../snapshots/bridge-1/restore.mjs');
});

test('way names the other end too: a task that nobody needs any more is ended for good',{skip:needBase},async t=>{
 const g=await garden(t),handed=g.way({kind:'hand-on',recipient:'Writer'}),r=g.way({...handed.j.form,...REST});assert.equal(r.code,0);
 g.task('page');g.task('asked');g.ask('asked','q',false);
 let waited=0;const open=g.run('way','--open').j.open,line=open.record_result;assert.equal(open.tasks.length,3,JSON.stringify(open.tasks));
 const shape=/no longer needed or was replaced[^{]*(\{.*?\}\})/.exec(line);assert.ok(shape,line);
 // Also for one with an open question, and for one whose delivery is recorded only now, as the line says.
 for(const {requestId,owner,next} of open.tasks){
  if(next==='wait for the queue confirmation'){
   // The examples as they stand in the line confirm nothing.
   const before=g.files(),args=['delegate-confirm','--request-id',requestId,'--receiver',owner];
   for(const [where,when] of [['<the address of its session>','<ISO time>'],['session-1','<ISO time>'],['<the address of its session>',at(1)],['session-1','today']]){
    const no=g.run(...args,'--assignment',where,'--confirmed-at',when);assert.deepEqual([no.code,no.j.status],[1,'returned-unexecuted'],JSON.stringify(no.j));assert.ok(no.j.invalid.length);assert.equal(g.files(),before);
   }
   const words=/gardener -- (delegate-confirm .*?<ISO time>)/.exec(line)[1].replaceAll('"','').split(' ');
   const sure=g.run(...words.join('\0').replace('<the\0address\0of\0its\0session>','session-1').replace('<ISO\0time>',at(1)).replace('<task>',requestId).replace('<owner>',owner).split('\0'));
   assert.equal(sure.code,0,JSON.stringify(sure.j).slice(0,300));waited++;
  }
  const event=JSON.parse(shape[1].replaceAll('<task>',requestId).replaceAll('<new ID>','end').replaceAll('<ISO time>',at(6)).replaceAll('<reason>','Replaced by another task.'));
  const end=g.run('assignment-event','--spec',g.put('form.json',event));assert.equal(end.code,0,JSON.stringify(end.j).slice(0,300));
  assert.equal(g.api.assignmentState(g.api.readAssignment(g.root,requestId)).state,'cancelled');
  const later=g.run('assignment-event','--spec',g.put('form.json',{...event,event:{...event.event,id:'late',event:'started'}}));
  assert.deepEqual([later.code,later.j.status],[1,'assignment-closed']);
 }
 assert.equal(waited,1);
 const left=g.run('way','--open').j.open;assert.deepEqual([left.tasks,left.questions,left.record_result],[[],[],undefined]);
});

test('the help says which commands end a task',{skip:needBase},async t=>{
 const g=await garden(t);assert.match(g.run('help').j.error,/End a task: assignment-event \(result-ready, or cancelled\), then accept-result for a result; way shows their input\./);
});

test('a short answer is saved for every question that it names, however many one task has',{skip:needBase},async t=>{
 const link=(g,task,id,m)=>{const card=g.api.wrapV1Question(g.api.readAssignment(g.root,task),{id,question:`And ${id}?`,evidence:'message 3',sources_checked:[{source:'handoff',state:'read',finding:'silent'}]});
  assert.equal(g.api.recordEvent({project:g.root,requestId:task,event:{id,event:'blocked',requestId:task,evidence:'message 3',at:at(m),questionCard:{...card,red_reason:null},linkTo:{request_id:'page/q',reason:'the same matter'}}}).status,'linked');};
 const short=(g,answer='Yes.')=>g.run('assignment-answer','--spec',g.put('form.json',{requestId:'page',question:'q',at:at(6),answer,answeredBy:'Gardener'}));
 const names=r=>(r.j.linked??[]).map(l=>`${l.requestId}/${l.question}: ${l.relay.answer}`).sort(),answers=(g,task)=>g.api.readAssignment(g.root,task).history.filter(h=>h.kind==='answer').map(h=>h.question).sort();
 const settled=g=>{const {tasks,questions}=g.run('way','--open').j.open;assert.deepEqual(questions,[]);for(const x of tasks)assert.doesNotMatch(x.next,/answer the open question/);};
 // Two in another task, and two in the task of the first question, the later of which hides it.
 const g=await garden(t);g.task('page');g.ask('page','q',false);g.task('two');link(g,'two','b1',2);link(g,'two','b2',3);link(g,'page','p1',4);link(g,'page','p2',5);
 const file=task=>path.join(g.root,g.api.recordPath(task)),before=fs.readFileSync(file('page'),'utf8');
 const r=short(g),all=['page/p1: Yes.','page/p2: Yes.','two/b1: Yes.','two/b2: Yes.'];
 assert.deepEqual([r.code,names(r)],[0,all],JSON.stringify(r.j).slice(0,400));
 assert.deepEqual([answers(g,'two'),answers(g,'page')],[['b1','b2'],['p1','p2','q']]);settled(g);
 // After a stop before the last file: other words are refused with the saved ones, the same words name everybody.
 fs.writeFileSync(file('page'),before);const kept=fs.readFileSync(file('two'),'utf8'),other=short(g,'No.');
 assert.deepEqual([other.code,other.j.reason,other.j.saved_answer],[1,'answer-partly-saved','Yes.']);assert.equal(fs.readFileSync(file('page'),'utf8'),before);
 const again=short(g,other.j.saved_answer);assert.deepEqual([again.code,names(again)],[0,all]);assert.equal(JSON.parse(fs.readFileSync(file('two'),'utf8')).history.length,JSON.parse(kept).history.length);settled(g);
 // The other way that the refusal names: the full answer with other words reaches everybody.
 fs.writeFileSync(file('page'),before);const full=g.way({kind:'answer',requestId:'page',question:'q',words:'No.',reading:'Not yet.',how_to_undo:null});assert.equal(full.code,0,JSON.stringify(full.j).slice(0,600));
 for(const [task,ids] of [['two',['b1','b2']],['page',['q','p1','p2']]])for(const id of ids)assert.equal(g.api.readAssignment(g.root,task).history.find(h=>h.id===id).questionCard.answer?.text,'No.',id);
 // An asker whose record is damaged is named.
 const d=await garden(t);d.task('page');d.ask('page','q',false);d.task('two');link(d,'two','b1',2);fs.writeFileSync(path.join(d.root,d.api.recordPath('two')),'{');
 const hurt=short(d);assert.equal(hurt.code,0,JSON.stringify(hurt.j).slice(0,600));assert.equal(hurt.j.skippedRecords?.length,1,JSON.stringify(hurt.j).slice(0,300));
});

// A process package that holds only what `source` says.
function withProcess(g,source){
 const name='@example/plant',at='node_modules/'+name,own=JSON.parse(fs.readFileSync(path.join(g.root,'package.json'),'utf8'));
 own.cadence={plant:name};own.dependencies={[name]:'1.0.0'};g.put('package.json',own);
 g.put(at+'/package.json',{main:'index.cjs',name,version:'1.0.0'});g.put(at+'/index.cjs',source);
}
test('an installed or own role keeps the line for a delegate, whatever its name',{skip:needBase},async t=>{
 const g=await garden(t),{delegateTask,CHAIN_OF_COMMAND}=g.api;let n=0;
 withProcess(g,"exports.roles=()=>['process-gardener','scrum-gardener','publisher'].map(id=>({id,aliases:[]}));");
 g.put('docs/process.md','---\nowner: Process Gardener\n---\n# Process\n');g.put('docs/scrum.md','---\nowner: Scrum Gardener\n---\n# Scrum\n');g.put('docs/shop.md','---\nowner: Gardener Shop\n---\n# Shop\n');
 const file='.cadence/gardener.json';g.put('kids/publisher/AGENTS.md','# Publisher\n');
 g.put(file,{schemaVersion:1,scopeRoot:'.',children:[{id:'publisher',name:'Publisher',root:'kids/publisher'}]});
 const send=who=>{const id='t'+(++n),r=delegateTask({project:g.root,ticket:{requestId:id,correlationId:id,caller:'Gardener',...REST,...who,chainOfCommand:CHAIN_OF_COMMAND}});assert.equal(r.ok,true,JSON.stringify(r).slice(0,300));return r.delegateMarker;};
 for(const who of [{recipient:'Process Gardener'},{recipient:'Scrum Gardener'},{recipient:'scrum-gardener'},{document:'docs/process.md'},{document:'docs/scrum.md'},{recipient:'Publisher'}])assert.match(send(who)??'none',/^Cadence delegate: role=/,JSON.stringify(who));
 assert.equal(send({document:'docs/shop.md'}),undefined);assert.equal(send({workPath:'kids/publisher'}),undefined,'the folder chose the child project');
 // Nobody knows the roles while the package is damaged: then the line stays.
 const d=await garden(t);withProcess(d,'throw Error();');
 const r=delegateTask({project:d.root,ticket:{requestId:'t',correlationId:'t',caller:'Gardener',...REST,recipient:'Gardener Shop',chainOfCommand:CHAIN_OF_COMMAND}});assert.match(r.delegateMarker??'none',/^Cadence delegate: role=/);
});
