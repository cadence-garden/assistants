import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {output,readPath,stat} from './files.mjs';
import {differing,otherContent} from './known-key.mjs';

// Unattended run: nobody is present to answer. The Gardener and everything it runs
// never ask the person and never wait. A question that only the person can answer
// is parked in the run's end-of-run report and the run goes on with the work that
// does not depend on it. The run is unattended when the command has --unattended or
// the environment sets CADENCE_UNATTENDED to 1, true or yes. Every command reports it
// in `conduct`, so the assistant reads it at the start of its context.
export const UNATTENDED_ENV='CADENCE_UNATTENDED';
export const RUN_ID_ENV='CADENCE_RUN_ID';
export const UNATTENDED_RULE='Unattended run: nobody is present. Never ask the person and never wait for an answer: a question becomes a parked item, never a handoff to a person. Park each question only the person can answer with `park "<question>" [--item <ref>] [--why <reason>]` (or `park --spec <question.json>`), go on with the work that does not depend on it, and end the run with the report from `parked`.';
const RUN_ID=/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const truthy=value=>typeof value==='string'&&/^(1|true|yes)$/i.test(value.trim());
const text=value=>typeof value==='string'&&value.trim().length>0;

export function unattendedState({flag,runId,env=process.env,now=new Date()}={}){
 const active=flag===true||truthy(env[UNATTENDED_ENV]);
 if(!active)return {active:false};
 const id=typeof runId==='string'?runId:env[RUN_ID_ENV]||'unattended-'+now.toISOString().slice(0,10);
 if(!RUN_ID.test(id))throw Error('The run ID may hold only letters, digits, dot, dash and underscore (at most 64).');
 return {active:true,source:flag===true?'flag':'env',runId:id,report:reportPath(id),rule:UNATTENDED_RULE};
}
const RUNS='.cadence/runs';
export const reportPath=runId=>RUNS+'/'+runId+'/parked.jsonl';

function readParked(root,runId){
 const file=readPath(root,reportPath(runId));
 if(!stat(file))return [];
 // An answer is a line of its own, `{key, answered: true}`, below the question.
 const lines=fs.readFileSync(file,'utf8').split('\n').filter(line=>line.trim()).map(line=>JSON.parse(line)),answered=new Set(lines.filter(e=>e.answered===true).map(e=>e.key));
 return lines.filter(e=>e.answered!==true).map(e=>answered.has(e.key)?{...e,answered:true}:e);
}

// The questions of every run, or of one, that nobody has answered yet, oldest first. A report that
// cannot be read is named in `unreadable`.
export function openParked(root,only){
 const base=readPath(root,RUNS),open=[],unreadable=[];
 const runs=stat(base)?.isDirectory()?fs.readdirSync(base).filter(id=>RUN_ID.test(id)&&(only===undefined||id===only)).sort():[];
 for(const runId of runs)try{open.push(...readParked(root,runId).filter(e=>!e.answered).map(e=>({runId,...e})));}catch{unreadable.push(reportPath(runId));}
 const time=e=>Date.parse(e.at)||0;
 return {open:open.sort((a,b)=>time(a)-time(b)),unreadable};
}

// Records one question in the run's report. The same question for the same item is
// parked once: a retry returns the recorded entry and writes nothing.
export function park(root,state,{question,item=null,owner=null,options=[],recommendation=null,why=null,source='gardener',at=new Date().toISOString()}={}){
 if(!state?.active)return {ok:false,status:'not-unattended',detail:'Park is for unattended runs; with the person present, ask them.',writes:[]};
 if(!text(question))return {ok:false,status:'returned-unexecuted',missing:['question'],writes:[]};
 if(!Array.isArray(options)||options.some(o=>typeof o!=='string'))return {ok:false,status:'returned-unexecuted',invalid:['options: a list of strings'],writes:[]};
 const key=createHash('sha256').update(JSON.stringify([question.trim(),item])).digest('hex').slice(0,16);
 const existing=readParked(root,state.runId).find(e=>e.key===key);
 const wanted={owner,recommendation,why:text(why)?why.trim():null,options:options.length?options:null};
 // The entry goes along: whoever parks by itself goes on with it.
 if(existing)return otherContent('This question',differing(existing,wanted,Object.keys(wanted)),'Park it with other words or for another item.',{asked:false,entry:existing})??{ok:true,status:'already-parked',asked:false,entry:existing,writes:[]};
 const entry={key,question:question.trim(),item,owner,options,recommendation,...(text(why)?{why:why.trim()}:{}),source,at};
 const file=output(root,reportPath(state.runId));
 fs.mkdirSync(path.dirname(file),{recursive:true});
 fs.appendFileSync(file,JSON.stringify(entry)+'\n');
 return {ok:true,status:'parked',asked:false,entry,report:reportPath(state.runId),writes:[reportPath(state.runId)]};
}

// The end-of-run report: every question parked in this run, oldest first. Outside of a run: the
// questions of every run, or of the named one, that are still open.
export function parkedReport(root,state,{runId}={}){
 if(!state?.active){
  const {open,unreadable}=openParked(root,runId);
  return {ok:true,count:open.length,parked:open,...(unreadable.length?{unreadable}:{}),writes:[]};
 }
 const parked=readParked(root,state.runId);
 return {ok:true,runId:state.runId,report:reportPath(state.runId),count:parked.length,parked,writes:[]};
}

// Marks a parked question as answered, in every run where it is still open, or in the named one.
export function answerParked(root,state,key,{runId,at=new Date().toISOString()}={}){
 if(state?.active)return {ok:false,status:'unattended',detail:'Nobody is present in an unattended run, so no parked question is answered in it.',writes:[]};
 if(!text(key))return {ok:false,status:'returned-unexecuted',missing:['key'],writes:[]};
 const {open,unreadable}=openParked(root,runId),mine=open.filter(e=>e.key===key);
 if(!mine.length)return {ok:false,status:'no-open-question',key,open:open.map(e=>e.key),...(unreadable.length?{unreadable}:{}),writes:[]};
 const writes=[...new Set(mine.map(e=>reportPath(e.runId)))];
 for(const report of writes){
  const file=output(root,report);
  fs.appendFileSync(file,(fs.readFileSync(file,'utf8').endsWith('\n')?'':'\n')+JSON.stringify({key,answered:true,at})+'\n');
 }
 return {ok:true,status:'answered',key,writes};
}
