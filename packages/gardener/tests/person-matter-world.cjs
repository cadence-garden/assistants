'use strict';
// The world of the tests for the mark of the person: projects in temporary folders, the calls of a
// Gardener, and a look at the files that were saved. Nothing here knows a rule.
// The time of a word is the program's own clock, so every time here is the real one, each a little later.
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createHash}=require('node:crypto'),{createRequire}=require('node:module'),{pathToFileURL}=require('node:url'),{spawnSync}=require('node:child_process');

const SUBJECT=process.env.SUBJECT?path.resolve(process.env.SUBJECT):path.resolve(__dirname,'..');
let hasBase=true;try{createRequire(path.join(SUBJECT,'package.json')).resolve('@cadence-garden/assistant-base/package.json');}catch{hasBase=false;}
const needBase=!hasBase&&!process.env.CADENCE_REQUIRE_BASE&&'Assistant Base is not installed here';
const load=file=>import(pathToFileURL(path.join(SUBJECT,'lib',file)).href);

const NINE=['merge','release','security','protection','deletion','irreversible','external','money','authority'];
const PUBLISH='May I publish?',GO_ON='May I go on?',VELOCITY='What is the team velocity?';
const SOURCES=[{source:'handoff',state:'read',finding:'silent'}];
const TEXT={
 A:/Say who decides/,B:/Nobody has said who decides this question/,markSaved:/The mark is saved, the answer is not/,
 C:/Only the person answers this question/,later:/to the person, or send this question anew with the word/,
 D:/A question like this belongs to the person/};

const now=()=>{const start=Date.now();while(Date.now()<=start+2);return new Date().toISOString();};
const short=value=>JSON.stringify(value)?.slice(0,600);
const says=(r,text)=>assert.match(JSON.stringify(r).replace(/\s+/g,' '),text);
const key=(...parts)=>createHash('sha256').update(parts.join('\n').toLowerCase()).digest('hex');
// A crash of the call is an answer too, so that a test fails by its own check.
const attempt=call=>{try{return call()??{ok:false,status:'no answer came back'};}catch(error){return {ok:false,status:'threw',code:error.code,message:String(error.message)};}};
const words=(more={})=>({text:'Yes, today.',reading:'Publish it today.',decided_by:'the person',level:'red',basis:'asked',authority_source:'the person',reversible:false,how_to_undo:'none',answered_at:now(),revision:1,...more});
const ownWords=(more={})=>({text:'Yes.',decided_by:'Gardener',level:'green',basis:'the plan',authority_source:'the task',reversible:true,how_to_undo:'a newer answer',answered_at:now(),revision:1,...more});

// `above` is the task of the Gardener above; without it this is the top Gardener.
async function garden(t,{above,tasks=['a','b','c'],more={}}={}){
 const project=fs.mkdtempSync(path.join(os.tmpdir(),'person-matter-'));t.after(()=>fs.rmSync(project,{recursive:true,force:true,maxRetries:5}));
 const api=await load('assignment.mjs'),{resolveQuestion,intakeEvent}=await load('question-resolve.mjs'),{verifyResult,answerAcceptanceQuestion}=await load('acceptance.mjs'),{historyBinding}=await load('delegation-unit.mjs');
 const g={project,api};
 g.task=(requestId,extra={})=>{
  const ticket={requestId,correlationId:above??requestId,caller:'Gardener',outcome:'Write the page',criteria:['Done'],scope:'docs/',authority:'Write docs/',returnRoute:'chat/lead',recipient:'Writer',parentAddress:'chat/lead',chainOfCommand:api.CHAIN_OF_COMMAND,...(above?{parent:{requestId:above,link:'chat/above'}}:{}),...extra};
  const handed=api.delegateTask({project,ticket});assert.equal(handed.ok,true,`set-up, task: ${short(handed)}`);
  const queued=api.confirmQueued({project,requestId,receiver:ticket.recipient,assignment:extra.session??'chat/'+requestId,confirmedAt:now(),evidence:'message 1'});assert.equal(queued.ok,true,`set-up, queue: ${short(queued)}`);
 };
 for(const id of tasks){const {session,...extra}=more[id]??{};g.task(id,{...extra,...(session?{session}:{})});}

 // ---- cards and questions ----
 // `red` left out: the card has no field red_reason. `item: undefined`: it has no item.
 g.card=(requestId,id,{area='docs',question=PUBLISH,red,reversible=true,...given}={})=>{
  const {item,...extra}={item:'page-7',...given};return {
  request_id:`${requestId}/${id}`,correlation_id:above??requestId,upstream_request_id:requestId,
  origin:{role:'Writer',issue:'issue-1',run:requestId,step:id,...(item===undefined?{}:{item}),session:'chat/'+requestId,checkpoint_ref:'docs/page.md'},
  question,kind:'decision',area,holding:{blocked_step:'publish the page',checkpoint_ref:'docs/page.md',wake_event:'answer received',continues_meanwhile:[]},
  sources_checked:SOURCES,options:[{option:'Yes',consequence:'It is on the site'},{option:'No',consequence:'It waits'}],
  preset:{owner:'Gardener',ref:'gardener-question-card-v1',revision:'v1'},recommendation:{answer:'Yes',reason:'The page is ready',reversible},
  dedup_key:key(item,area,question),callback:{required:true,return_to:'Writer',continuation:'publish the page'},chain:[],additions:[],...(red===undefined?{}:{red_reason:red}),...extra};};
 g.event=(requestId,id,more)=>attempt(()=>intakeEvent({project,requestId,event:{id,event:'blocked',requestId,evidence:'message 2',at:now(),...more},env:{}}));
 g.ask=(requestId,id,card={},extra={})=>g.event(requestId,id,{questionCard:card.request_id?card:g.card(requestId,id,card),...extra});
 g.plain=(requestId,id,question,extra={})=>g.event(requestId,id,{question,sources_checked:SOURCES,...extra});
 // The same, where the question has to be saved.
 g.asked=(requestId,id,card,extra)=>{const r=g.ask(requestId,id,card,extra);assert.equal(r.ok,true,`set-up, question ${requestId}/${id}: ${short(r)}`);assert.ok(g.cardOf(requestId,id),'set-up: the card is saved');return r;};
 g.said=(requestId,id,question,extra)=>{const r=g.plain(requestId,id,question,extra);assert.equal(r.ok,true,`set-up, question ${requestId}/${id}: ${short(r)}`);return r;};
 // A saved card as an older version may have left it: straight into the file, with the sum beside the history.
 g.change=(requestId,edit)=>{const r=api.readAssignment(project,requestId);edit(r);r.historyBinding=historyBinding(r);fs.writeFileSync(g.file(requestId),JSON.stringify(r,null,2)+'\n');};
 g.old=(requestId,id,edit,card={})=>{g.asked(requestId,id,{red:null,...card});g.change(requestId,r=>edit(r.history.find(h=>h.id===id).questionCard));};

 // A link that an older version saved, on both sides. `judged`: made by linkTo, else by the key alone.
 g.oldLink=(requestId,id,to,toId,judged=true)=>{
  g.change(requestId,r=>{r.history.find(h=>h.id===id).linkedTo={requestId:to,eventId:toId,request_id:`${to}/${toId}`,...(judged?{linked_by_judgement:true,reason:'the same step'}:{})};});
  g.change(to,r=>{(r.history.find(h=>h.id===toId).questionCard.linked_askers??=[]).push({request_id:`${requestId}/${id}`,return_to:'Writer',checkpoint_ref:'docs/page.md',linked_at:now()});});
 };

 // ---- answers and askings ----
 g.short=(requestId,question,more={})=>attempt(()=>api.relayAnswer({project,requestId,question,answer:'Yes.',answeredBy:'Gardener',at:now(),...more}));
 g.full=(requestId,question,answer={},more={})=>attempt(()=>api.relayAnswer({project,requestId,question,cardAnswer:ownWords(answer),at:now(),...more}));
 g.person=(requestId,question,answer={},more={})=>attempt(()=>api.relayAnswer({project,requestId,question,cardAnswer:words(answer),at:now(),...more}));
 g.down=(requestId,question,questionCard)=>attempt(()=>api.relayAnswer({project,requestId,question,questionCard,at:now()}));
 g.found=(requestId,question,more={})=>attempt(()=>resolveQuestion({project,requestId,question,at:now(),found:{source:'file',where:'notes.md',value:'yes'},env:{},...more}));
 g.stub=(requestId,question)=>attempt(()=>api.resumeOnStub({project,requestId,question,at:now()}));
 g.close=(requestId,question)=>{const r=attempt(()=>api.closeQuestionCard({project,requestId,question,state:'closed-unanswered',reason:'not needed',at:now()}));assert.equal(r.status,'card-closed',`set-up, close: ${short(r)}`);return r;};
 g.cancel=requestId=>{const r=attempt(()=>api.recordEvent({project,requestId,event:{id:'end',event:'cancelled',requestId,evidence:'message 9',at:now()}}));assert.equal(r.ok,true,`set-up, cancel: ${short(r)}`);};
 g.chat=(requestId,question,askedInChat='May the page go out?')=>{const at=now(),r=attempt(()=>api.escalateToHuman({project,requestId,question,at,askedInChat}));assert.equal(r.status,'asked-in-chat',`the person is asked in the chat: ${short(r)}`);return {...r,at};};
 g.receipt=(requestId,question,level='red',name='receipt-1')=>{const mark=level==='red'?'person':'notice',at=now(),r=attempt(()=>api.escalateToHuman({project,requestId,question,at,level,item:'item-1',bindings:{attention_mark:{red:'person',yellow:'notice'}},receipt:{publisher_receipt:name,readback:{item:'item-1',mark}}}));assert.equal(r.status,'escalated-to-human',`the ${level} mark is set: ${short(r)}`);return {...r,at};};
 g.answeredByPerson=(requestId,question,more)=>{g.chat(requestId,question);const r=g.person(requestId,question,more);assert.equal(r.status,'answer-relayed',`the person answers: ${short(r)}`);return r;};

 // ---- the check of a result ----
 g.check=(requestId,card={})=>attempt(()=>verifyResult({project,requestId,delivery:{requestId,owner:'Writer',revision:'r1',evidenceRef:'commit 1'},checks:[{criterion:'Done',status:'pass',evidence:'file'}],
  questionCard:{question:'May it be merged?',options:[{option:'Yes',consequence:'It is on the site'},{option:'No',consequence:'It waits'}],recommendation:{answer:'Yes',reason:'All checks pass',reversible:true},...card}}));
 g.accept=(requestId,more={})=>attempt(()=>answerAcceptanceQuestion({project,requestId,revision:'r1',at:now(),...more}));
 g.checkCard=requestId=>g.read(requestId).dispositions?.at(-1)?.questionCard;

 // ---- what is saved ----
 g.file=requestId=>path.join(project,api.recordPath(requestId));
 g.read=requestId=>JSON.parse(fs.readFileSync(g.file(requestId),'utf8'));
 g.cardOf=(requestId,id)=>g.read(requestId).history.find(h=>h.id===id)?.questionCard;
 g.bytes=()=>JSON.stringify(fs.readdirSync(project,{recursive:true,withFileTypes:true}).filter(f=>f.isFile()&&f.name!=='spec.json').map(f=>path.join(f.parentPath,f.name)).sort().map(f=>[f,fs.readFileSync(f,'latin1')]));
 g.answer=(requestId,id)=>g.cardOf(requestId,id)?.answer?.text??g.read(requestId).history.filter(h=>/^answer/.test(h.kind??'')&&h.question===id).at(-1)?.answer;
 g.open=(requestId,id)=>{const h=g.read(requestId).history.find(e=>e.id===id);return Boolean(h)&&!h.answeredV1&&g.answer(requestId,id)===undefined&&!h.questionCard?.closure;};
 g.similar=(r,...ids)=>assert.deepEqual(r.similar?.map(one=>one.request_id).sort(),ids.sort(),`the reply names the similar questions: ${short(r)}`);
 // The one place where a refusal is looked at: the reason, and not one byte changed.
 g.refused=(call,reason,text)=>{
  const before=g.bytes(),r=call();
  assert.deepEqual([r.ok,r.status,r.reason],[false,'refused',reason],short(r));if(text)says(r,text);
  assert.equal(g.bytes(),before,'nothing is saved');return r;
 };
 g.textC=(call,{word='release',from}={})=>{const r=g.refused(call,'red-item-needs-human-escalation',TEXT.C);assert.equal(r.red_reason,word,short(r));if(from)assert.equal(r.red_from?.request_id,from,short(r));return r;};
 g.textD=(call,...ids)=>{const r=g.refused(call,'perhaps-the-same-matter',TEXT.D);assert.deepEqual(r.questions?.map(q=>q.request_id).sort(),ids.sort(),short(r));return r;};
 // The command as it is called, with the input in a file.
 g.freed=(r,...ids)=>{assert.deepEqual(r.freed?.map(one=>one.request_id).sort(),ids.sort(),`the reply names what is on its own now: ${short(r)}`);return r.freed;};
 g.command=(command,spec)=>{
  fs.writeFileSync(path.join(project,'spec.json'),JSON.stringify(spec));
  const env=Object.fromEntries(Object.entries(process.env).filter(([name])=>!/^(CADENCE_|BASH_MAX_|NODE_TEST_)/.test(name)));
  const {status,stdout}=spawnSync(process.execPath,[path.join(SUBJECT,'bin/cadence-gardener.mjs'),command,'--spec','spec.json'],{cwd:project,env,encoding:'utf8',windowsHide:true,timeout:60_000});
  let answer;try{answer=JSON.parse(stdout);}catch{answer={ok:false,status:'no JSON came out',stdout:stdout.slice(0,300)};}
  return {code:status,...answer};
 };
 return g;
}

// Gardeners one above the other, each in its own project: levels[0] is the lowest. Each holds task `t0`, `t1`, ...
async function levels(t,count){
 const all=[];
 for(let n=0;n<count;n++)all.push(await garden(t,{above:n<count-1?'t'+(n+1):undefined,tasks:['t'+n],more:{['t'+n]:{correlationId:'job',caller:n===count-1?'Gardener':`Gardener ${n}`,recipient:n===0?'Writer':`Gardener ${n-1}`}}}));
 // Hands the question on, one level up, with what the Gardener below gave out.
 const send=(from,relay,id)=>{
  const to='t'+(from+1);assert.ok(relay?.questionCard,`set-up: level ${from} gives a card for the way up: ${short(relay)}`);
  return all[from+1].event(to,id,{evidence:relay.evidence??'message 3',questionCard:relay.questionCard});
 };
 return {all,send,card:(id,card)=>all[0].card('t0',id,{correlation_id:'job',...card})};
}
module.exports={needBase,garden,levels,now,words,ownWords,attempt,says,short,TEXT,NINE,PUBLISH,GO_ON,VELOCITY,SOURCES,SUBJECT};
