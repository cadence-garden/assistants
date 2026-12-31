// Verify and accept a result. A disposition applies to the
// exact checked revision. The same revision redelivered reuses the saved one and
// posts nothing; a new revision is checked again against the original criteria.
// Earlier dispositions are never edited. CI and reviews complement, never replace.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {projectRoot} from './files.mjs';
import {readAssignment,saveAssignment,assignmentState,checkedAssignment,openFirst,needsPerson,askInChat,chatClosed,oldNumber,askedInChat,cardsForPerson} from './assignment.mjs';
import {reworkProgress} from './delegation-unit.mjs';
import {differing,otherContent,sameContent} from './known-key.mjs';

// The question escalation card and its ticket-check rules, from the
// pinned Assistant Base package.
const require=createRequire(import.meta.url);
const ASSISTANT_BASE_ROOT=path.dirname(require.resolve('@cadence-garden/assistant-base/package.json'));
const {ticketCheck}=require(path.join(ASSISTANT_BASE_ROOT,'lib/ticket-check.cjs'));
const QUESTION_CARD=fs.readFileSync(path.join(ASSISTANT_BASE_ROOT,'payload/cards/question-card.md'),'utf8');

const STATUSES=new Set(['pass','fail','missing']);
const text=v=>typeof v==='string'&&v.trim().length>0;
const HEADS={accepted:'**Accepted.**',rework:'**Rework requested.**','blocked-decision':'**Decision needed.**'};
// verify-and-accept v2: an owner decision travels as a question card.
// A disposition written before v2 (free-text `escalation`) stays readable unchanged.
export const ACCEPTANCE_VERSION=2;
export const QUESTION_PRESET='gardener-question-card-v1';
export const QUESTION_PRESET_LINK='v1';
export const RED_REASONS=Object.freeze(['merge','release','security','irreversible','external','money','authority']);
const collapse=q=>q.toLowerCase().replace(/\s+/g,' ').trim();

// The decision the Gardener cannot take, as a card (kind decision). The caller gives
// question, options [{option, consequence}] (coordination Impact = consequence),
// recommendation {answer, reason, reversible} and red_reason for a red item; the
// acceptance fills identity, origin, holding, sources_checked and preset.
function acceptanceCard(record,{requestId,revision,criteria,ci,reviews,input,now,sequence=1}){
 const c=input&&typeof input==='object'&&!Array.isArray(input)?input:{},top=!record.parent,self=record.ticket.caller;
 const item=text(record.ticket.item)?record.ticket.item:record.confirmation.assignment,area=text(record.ticket.area)?record.ticket.area:record.ticket.scope;
 const requestIdOfCard=`${requestId}/accept/${revision}${sequence>1?`/q${sequence}`:''}`,checkpoint=`${requestId}#verify-and-accept@${revision}`,step=`verify-and-accept: disposition of revision ${revision}`;
 const sources=[...criteria.map(x=>({source:x.evidence||`criterion: ${x.criterion}`,state:x.evidence?'read':'absent',finding:`${x.criterion}: ${x.status}${x.note?` (${x.note})`:''}`})),
  ...(ci?[{source:ci.link||'CI',state:'read',finding:`CI ${ci.status}`}]:[]),...reviews.map(r=>({source:r.link||`review by ${r.by}`,state:'read',finding:`review by ${r.by}: ${r.status}`})),
  ...(Array.isArray(c.sources_checked)?c.sources_checked:[])];
 const owner=top?self:(record.parent.link||record.parent.requestId);
 const card={request_id:requestIdOfCard,correlation_id:record.correlationId,upstream_request_id:record.parent?.requestId||record.correlationId,
  origin:{role:'gardener',issue:record.ticket.sourceIssue||null,run:requestId,step:'verify-and-accept',item,session:null,checkpoint_ref:checkpoint},
  question:c.question,kind:'decision',area,
  holding:{blocked_step:step,checkpoint_ref:checkpoint,wake_event:`answer to question card ${requestIdOfCard}`,continues_meanwhile:'independent work; the assignment and its callback stay with the current owner'},
  sources_checked:sources,options:c.options,preset:{owner,reference:QUESTION_PRESET,revision:QUESTION_PRESET_LINK},recommendation:c.recommendation,
  dedup_key:crypto.createHash('sha256').update([item,area,collapse(String(c.question||''))].join('\n')).digest('hex'),
  callback:{required:true,return_to:self,continuation:step},
  ...(c.red_reason!==undefined?{red_reason:c.red_reason}:{})};
 // The card's own ticket-check, plus the decision-card rules the generic check leaves open.
 const check=ticketCheck(card,QUESTION_CARD),missing=[...check.missing];
 if(!text(c.question)&&!missing.includes('question'))missing.push('question');
 if(Array.isArray(c.options)?c.options.length<2||!c.options.every(o=>o&&text(o.option)&&text(o.consequence)):!missing.includes('options'))missing.push('options');
 if(!c.recommendation||typeof c.recommendation!=='object'||!text(c.recommendation.answer)||!text(c.recommendation.reason)||typeof c.recommendation.reversible!=='boolean')missing.push('recommendation');
 if(c.red_reason!==undefined&&!RED_REASONS.includes(c.red_reason))missing.push('red_reason');
 if(c.stub_if_unanswered!==undefined)missing.push('stub_if_unanswered');
 for(const k of Object.keys(c))if(!['question','options','recommendation','red_reason','sources_checked'].includes(k)&&!missing.includes(k))missing.push(k);
 if(missing.length)return {request_id:requestIdOfCard,missing:[...new Set(missing)].sort()};
 // Mark: red when the decision is red or not reversible; yellow only on a reversible recommendation.
 const mark=c.red_reason!==undefined||!c.recommendation.reversible?'red':'yellow';
 const asked=now.toISOString();
 if(top)return {card,mark,route:'human_escalation',asker:self,holder:self,
  // Top Gardener (no caller Gardener): its own card, never a card received from a
  // child, so the accepted-senders check does not apply to it.
  humanEscalation:{call:'escalateToHuman',item,mark,readbackRequired:true,question:{decision:c.question,options:c.options.map(o=>o.option),default:c.recommendation.answer,whereLooked:sources.map(s=>`${s.source} (${s.state})`)},card:requestIdOfCard}};
 // Delegate Gardener: a blocked event with the card on its own assignment, held by its caller Gardener.
 return {card,mark,route:'caller-gardener',asker:self,holder:owner,
  assignmentEvent:{to:record.parent.link,requestId:record.parent.requestId,event:{id:`${requestIdOfCard}:blocked`,event:'blocked',requestId:record.parent.requestId,evidence:record.ticket.sourceIssue||item,at:asked,owner:self,question:c.question,questionCard:card}}};
}


// Concise source-issue comment: decision, checked revision, unmet criteria and next
// action first; request IDs and previous checks in a collapsed history block.
export function dispositionComment(record,d){
 const unmet=d.criteria.filter(c=>c.status!=='pass');
 const rows=d.criteria.map(c=>`| ${c.criterion.replace(/\|/g,'\\|')} | ${c.status} | ${c.evidence?`[evidence](${c.evidence})`:'none'} |`);
 const complements=[...(d.ci?[`CI ${d.ci.status}${d.ci.link?` ([run](${d.ci.link}))`:''}`]:[]),...d.reviews.map(r=>`review by ${r.by}: ${r.status}${r.link?` ([link](${r.link}))`:''}`)];
 const prior=(record.dispositions||[]).map(p=>`- \`${p.revision}\`: ${p.decision} (${p.at})${p.commentLink?` [comment](${p.commentLink})`:''}`);
 return [
  `${d.progress?.state==='hold'?'**Correction on hold.**':HEADS[d.decision]} Checked revision: \`${d.revision}\`${d.evidenceRef?` ([evidence](${d.evidenceRef}))`:''}.`,
  unmet.length?`Unmet: ${unmet.map(c=>`${c.criterion} (${c.status})`).join('; ')}.`:'All acceptance criteria met.',
  ...(d.decision==='blocked-decision'?[d.questionCard?`Decision needed: ${d.questionCard.question} (question card \`${d.questionCard.request_id}\`, ${d.mark}).`:`Decision needed: ${d.escalation}`]:[]),
  `Next: ${d.next} (owner: ${d.nextOwner}).`,'',
  '| Criterion | Result | Evidence |','| --- | --- | --- |',...rows,
  ...(complements.length?['',`Complements, not a substitute for the criteria check: ${complements.join('; ')}.`]:[]),'',
  '<details><summary>Verification history</summary>','',
  `Request ID \`${record.requestId}\`, correlation \`${record.correlationId}\`.`,'',
  ...(prior.length?['Previous checks:',...prior]:['No previous checks.']),'','</details>',
 ].join('\n');
}

// CI is a status string ("green", "success") or {status, link?}; anything else
// is returned unexecuted rather than recorded as an undefined status.
const ciRecord=ci=>typeof ci==='string'?(text(ci)?{status:ci.trim()}:null):ci&&typeof ci==='object'&&text(ci.status)?{status:ci.status.trim(),...(text(ci.link)?{link:ci.link}:{})}:null;

const criterionRecord=(criterion,c)=>{
 const status=c&&STATUSES.has(c.status)?c.status:'missing';
 return {criterion,status:status==='pass'&&!text(c?.evidence)?'missing':status,evidence:text(c?.evidence)?c.evidence:null,...(text(c?.note)?{note:c.note}:{})};
};
const reviewRecords=reviews=>(Array.isArray(reviews)?reviews:[]).map(r=>({by:String(r.by),status:String(r.status),...(text(r.link)?{link:r.link}:{})}));
// What a second check of the same revision brings that the saved disposition does not hold.
function resultDiffering(record,saved,{d,byCriterion,ci,reviews,questionCard:asked,sourceIssue}){
 const list=reviewRecords(reviews),card=saved.questionCard;
 return [...[...byCriterion].filter(([k,c])=>!sameContent(criterionRecord(k,c),saved.criteria?.find(x=>x.criterion===k))).map(([k])=>'checks: '+k),
  ...(ciRecord(ci)&&!sameContent(ciRecord(ci),saved.ci)?['ci']:[]),...(list.length&&!sameContent(list,saved.reviews)?['reviews']:[]),
  ...differing(saved,{evidenceRef:d.evidenceRef},['evidenceRef']).map(k=>'delivery.'+k),...differing({sourceIssue:saved.sourceIssue??record.ticket.sourceIssue},{sourceIssue},['sourceIssue']),
  ...(asked===undefined||asked===null?[]:!card?['questionCard']:[...differing(card,asked,['question','options','recommendation','red_reason']),
   ...((Array.isArray(asked.sources_checked)?asked.sources_checked:[]).every(s=>card.sources_checked.some(x=>sameContent(x,s)))?[]:['sources_checked'])].map(k=>'questionCard.'+k))];
}

// How a new check of a revision that was checked already can be saved.
function checkWay(record,tracked,saved){
 if(tracked.state==='cancelled')return 'The first check stays, and the task was cancelled.';
 const steps=[tracked.closed&&'open the task again with request-revision',openFirst(record,tracked),saved.questionCard&&!saved.resumed&&`answer the open question of this check with accept-answer (revision ${saved.revision})`,
  record.history.some(h=>h.event==='result-ready'&&h.revision)&&'record the result under a new revision, with a result-ready event that has a new event ID',
  'send the check with the new revision'].filter(Boolean);
 return `The first check stays. To save another one: ${steps.join('; then ')}. If only CI has ended on the same commit, the link to its run can be the new revision.`;
}

export function verifyResult({project,requestId,delivery,checks,ci,reviews=[],escalation,questionCard,sourceIssue,now=new Date()}){
 const root=projectRoot(project),d=delivery&&typeof delivery==='object'?delivery:{};
 const missing=[['requestId',requestId],['delivery.requestId',d.requestId],['delivery.owner',d.owner],['delivery.revision',d.revision]].filter(([,v])=>!text(v)).map(([k])=>k);
 if(!Array.isArray(checks))missing.push('checks');
 if(ci!==undefined&&ci!==null&&!ciRecord(ci))missing.push('ci.status');
 if(missing.length)return {ok:false,status:'returned-unexecuted',missing,writes:[]};
 // v2: the free-text escalation is retired; an owner decision travels as a question card.
 if(escalation!==undefined)return {ok:false,status:'returned-unexecuted',invalid:['questionCard'],detail:'Free-text escalation is retired (verify-and-accept v2): send the decision as questionCard.',writes:[]};
 const {record,failure}=checkedAssignment(root,requestId);
 if(failure)return failure;
 if(!record)return {ok:false,status:'unknown-request',requestId,writes:[]};
 if(d.requestId!==requestId)return {ok:false,status:'request-id-mismatch',expected:requestId,received:d.requestId,writes:[]};
 if(!record.confirmation)return {ok:false,status:'not-queued',requestId,writes:[]};
 // The accountable owner as tracked: events may hand the assignment to a new owner.
 const tracked=assignmentState(record),owner=tracked.owner;
 if(d.owner!==owner)return {ok:false,status:'owner-mismatch',expected:owner,received:d.owner,writes:[]};
 const ready=tracked.resultReady;
 if(ready&&d.owner!==ready.owner)return {ok:false,status:'owner-mismatch',expected:ready.owner,received:d.owner,writes:[]};
 if(ready&&d.revision!==ready.revision)return {ok:false,status:'revision-mismatch',expected:ready.revision,received:d.revision,writes:[]};
 // Two checks of one criterion may be corrected without consuming this revision.
 // A check outside the ticket decides nothing and is listed in the result.
 // Missing criteria and missing evidence still produce ordinary rework below.
 const byCriterion=new Map(),unknown=[];
 for(const check of checks){
  const key=check?.criterion;
  if(!record.ticket.criteria.includes(key)){unknown.push(key);continue;}
  if(byCriterion.has(key))return {ok:false,status:'returned-unexecuted',invalid:[`checks.criterion: ${key} is given more than once`],writes:[]};
  byCriterion.set(key,check);
 }
 record.dispositions??=[];
 // The latest disposition of this revision is reused, unless it held acceptance on a
 // card that has since been answered: then acceptance resumes once with a new disposition.
 const saved=record.dispositions.findLast(x=>x.revision===d.revision);
 const resuming=saved?.questionCard&&saved.resumed&&saved===record.dispositions.at(-1)&&
  !record.dispositions.some(x=>x.resumesCard===saved.questionCard.request_id)?saved.questionCard.request_id:null;
 if(saved&&!resuming){
  const other=otherContent(`The check of revision ${d.revision}`,resultDiffering(record,saved,{d,byCriterion,ci,reviews,questionCard,sourceIssue}),checkWay(record,tracked,saved),{requestId,revision:d.revision,disposition:saved});
  if(other)return other;
  return {ok:true,status:'reused',reused:true,disposition:saved,comment:null,post:false,writes:[],...(record.trace?{trace:record.trace}:{})};
 }
 if(tracked.closed)return {ok:false,status:'assignment-closed',detail:tracked.disposition?.decision==='accepted'?`Revision ${tracked.disposition.revision} is accepted; request a new revision before checking another.`:'The assignment was cancelled.',revision:d.revision,writes:[]};
 // A later delivery can update the pin, but cannot answer an owner decision.
 // A separately requested revision after acceptance starts its own review.
 const cycle=record.dispositions.slice(record.dispositions.findLastIndex(x=>x.decision==='accepted')+1);
 const pending=cycle.find(x=>x.decision==='blocked-decision'&&x.questionCard&&!x.resumed);
 if(pending)return {ok:false,status:'decision-pending',request_id:pending.questionCard.request_id,
  revision:pending.revision,writes:[]};
 // Every original criterion is checked. An unlisted criterion, or a pass without
 // an evidence link, is missing. CI and reviews never turn a criterion into a pass.
 const criteria=record.ticket.criteria.map(criterion=>criterionRecord(criterion,byCriterion.get(criterion)));
 const reviewList=reviewRecords(reviews);
 // An invalid card is returned unexecuted with its request_id and the field names;
 // nothing is recorded, and the corrected card is resent under the same request_id.
 const asked=questionCard===undefined?null:acceptanceCard(record,{requestId,revision:d.revision,criteria,ci:ciRecord(ci),reviews:reviewList,input:questionCard,now,sequence:record.dispositions.filter(x=>x.revision===d.revision&&x.questionCard).length+1});
 if(asked?.missing)return {ok:false,status:'returned-unexecuted',request_id:asked.request_id,missing:asked.missing.map(f=>'questionCard.'+f),writes:[]};
 const decision=asked?'blocked-decision':criteria.every(c=>c.status==='pass')?'accepted':'rework';
 const progress=decision==='rework'?reworkProgress(record,criteria):null;
 const relay=decision==='rework'&&progress?.state!=='hold';
 const upstream=record.ticket.caller,issue=text(sourceIssue)?sourceIssue:text(record.ticket.sourceIssue)?record.ticket.sourceIssue:null;
 const disposition={requestId,correlationId:record.correlationId,revision:d.revision,...(text(d.evidenceRef)?{evidenceRef:d.evidenceRef}:{}),at:now.toISOString(),criteria,decision,...(resuming?{resumesCard:resuming}:{}),
  ...(ciRecord(ci)?{ci:ciRecord(ci)}:{}),
  reviews:reviewList,version:ACCEPTANCE_VERSION,
  // Held at checkpoint_ref while the card is open; no stub, so acceptance stays held.
  ...(asked?{questionCard:asked.card,mark:asked.mark,route:asked.route,asker:asked.asker,holder:asked.holder,held:true,resumed:null,cardOutcome:'open'}:{}),
  gaps:decision==='accepted'?[]:criteria.filter(c=>c.status!=='pass').map(c=>({criterion:c.criterion,status:c.status,...(c.note?{note:c.note}:{})})),
  ...(progress?{progress}:{}),
  nextOwner:relay?owner:upstream,
  next:decision==='accepted'?'report acceptance upstream':decision==='rework'?'the same owner fixes the named gaps and delivers a new revision':'decide upstream; the assignment and its callback stay with the current owner',
  open:decision!=='accepted',...(issue?{sourceIssue:issue}:{}),commentLink:null};
 if(progress?.state==='hold')disposition.next=progress.reason==='round-limit'?
  'hold correction: the review limit is exhausted. Return the remaining gaps to the caller':
  'hold correction: the same gaps and evidence were already returned. Review new evidence before another correction';
 const comment=issue?dispositionComment(record,disposition):null;
 record.dispositions.push(disposition);const file=saveAssignment(root,record);
 return {ok:true,status:decision,reused:false,disposition,...(unknown.length?{unknownCriteria:unknown}:{}),...(record.trace?{trace:record.trace}:{}),comment,post:Boolean(comment),
  ...(progress?{progress}:{}),
  callback:{to:record.callbacks.route,requestId:record.parent?.requestId||requestId,correlationId:record.correlationId,decision,revision:d.revision,nextOwner:disposition.nextOwner,...(progress?{progress}:{}),...(decision==='rework'?{...(relay?{reworkTo:owner}:{}),gaps:disposition.gaps}:{})},
  // Rework goes down to the same owner as its own relay, beside the upstream callback.
  ...(relay?{rework:{to:owner,requestId,correlationId:record.correlationId,revision:d.revision,gaps:disposition.gaps}}:{}),
  // The question travels as a card and the Gardener reports QUESTION_SENT (non-terminal).
  ...(asked?{report:'QUESTION_SENT',questionCard:asked.card,mark:asked.mark,route:asked.route,...(asked.assignmentEvent?{assignmentEvent:asked.assignmentEvent}:{humanEscalation:asked.humanEscalation})}:{}),
  record:file,writes:[file]};
}

// After the comment is saved on the source issue, record its link for the callback.
export function recordCommentLink({project,requestId,revision,link}){
 const root=projectRoot(project),missing=[['requestId',requestId],['revision',revision],['link',link]].filter(([,v])=>!text(v)).map(([k])=>k);
 if(missing.length)return {ok:false,status:'returned-unexecuted',missing,writes:[]};
 const record=readAssignment(root,requestId),d=record?.dispositions?.find(x=>x.revision===revision);
 if(!d)return {ok:false,status:'unknown-disposition',requestId,revision,writes:[]};
 if(d.commentLink)return d.commentLink===link?{ok:true,status:'already-recorded',disposition:d,writes:[]}:{ok:false,status:'comment-already-recorded',commentLink:d.commentLink,writes:[]};
 d.commentLink=link;const file=saveAssignment(root,record);
 return {ok:true,status:'comment-recorded',disposition:d,callbackLink:link,writes:[file]};
}

// Reopen an accepted assignment for a new revision. Recorded, never edited away:
// the accepted disposition stays in history and the next revision is checked anew.
export function requestRevision({project,requestId,reason,requestedBy,at}){
 const root=projectRoot(project),missing=[['requestId',requestId],['reason',reason],['requestedBy',requestedBy],['at',at]].filter(([,v])=>!text(v)).map(([k])=>k);
 if(missing.length)return {ok:false,status:'returned-unexecuted',missing,writes:[]};
 const record=readAssignment(root,requestId);if(!record)return {ok:false,status:'unknown-request',requestId,writes:[]};
 const state=assignmentState(record);
 if(state.disposition?.decision!=='accepted'||!state.closed)return {ok:false,status:'not-accepted',detail:'Only an accepted, closed assignment needs a revision request; rework already keeps it open.',writes:[]};
 (record.revisionRequests??=[]).push({afterRevision:state.disposition.revision,reason,requestedBy,at});
 const file=saveAssignment(root,record);
 return {ok:true,status:'revision-requested',state:assignmentState(record),relay:{to:state.owner,requestId,correlationId:record.correlationId,reason},writes:[file]};
}

// The answer to an acceptance's own question card. The first answer
// resumes the held acceptance once at checkpoint_ref; a later replacing answer goes to
// answer_history[] and is applied through how_to_undo with no second resume. A card
// with red_reason is answered only by the person: with the Publisher's receipt in
// human_escalation, or without a Publisher after `askedInChat` recorded the question. An
// acceptance abandoned while its card is open (the assignment was cancelled) ends the
// card closed unanswered and never resumes; there is no withdraw.
const LEVELS=new Set(['green','yellow','red']);
export function answerAcceptanceQuestion({project,requestId,revision,request_id:cardId,answer,humanEscalation,at,askedInChat:words,questionCard:incoming}){
 const root=projectRoot(project),a=answer&&typeof answer==='object'?answer:{},asking=words!==undefined;
 if(asking&&answer!==undefined)return {ok:false,status:'returned-unexecuted',invalid:['askedInChat: record the question first, on its own; send the answer after it'],writes:[]};
 const missing=[['requestId',requestId],['revision',revision],['at',at],...(asking?[]:[['answer.decided_by',a.decided_by],['answer.basis',a.basis],['answer.authority_source',a.authority_source],['answer.how_to_undo',a.how_to_undo],['answer.answered_at',a.answered_at]])].filter(([,v])=>!text(v)).map(([k])=>k);
 if(!asking){
  if(!LEVELS.has(a.level))missing.push('answer.level');
  if(typeof a.reversible!=='boolean')missing.push('answer.reversible');
  if(!Number.isInteger(a.revision)||a.revision<1)missing.push('answer.revision');
 }
 if(missing.length)return {ok:false,status:'returned-unexecuted',missing,writes:[]};
 const record=readAssignment(root,requestId),d=record?.dispositions?.findLast(x=>x.revision===revision&&x.questionCard&&(!cardId||x.questionCard.request_id===cardId));
 if(!d)return {ok:false,status:'unknown-question',requestId,revision,writes:[]};
 const card=d.questionCard,state=assignmentState(record);
 if(d.cardOutcome==='closed-unanswered')return {ok:false,status:'closed-unanswered',request_id:card.request_id,resume:null,writes:[]};
 if(state.state==='cancelled'&&!card.answer){
  d.cardOutcome='closed-unanswered';d.held=false;d.closedAt=at;const file=saveAssignment(root,record);
  return {ok:false,status:'closed-unanswered',request_id:card.request_id,detail:'The assignment was cancelled while its card was open; acceptance never resumes.',resume:null,writes:[file]};
 }
 if(asking){
  if(record.parent)return {ok:false,status:'not-top-gardener',request_id:card.request_id,detail:'Only the top Gardener asks the person; send the card to your caller Gardener.',writes:[]};
  const put=askInChat(root,card,words,at);
  if(!put)return {ok:false,status:'refused',request_id:card.request_id,detail:`The chat counts only for a card with red_reason, and only where the project takes it; else the receipt in humanEscalation is needed. ${chatClosed(root)}`.trim(),writes:[]};
  if(put.missing)return {ok:false,status:'returned-unexecuted',missing:put.missing,writes:[]};
  const file=saveAssignment(root,record);
  return {ok:true,status:'asked-in-chat',asked_in_chat:put.asked,request_id:card.request_id,record:file,writes:[file],next:'Wait for the person; then send accept-answer again with answer (text: the words of the person, reading: how you understand them, decided_by "the person", level red).'};
 }
 const escalation=humanEscalation&&typeof humanEscalation==='object'?humanEscalation:card.human_escalation;
 // Below another Gardener the record of the chat comes down with the answered card.
 const above=record.parent&&incoming?.request_id===card.request_id?askedInChat(incoming):null;
 // A reason that stands only on the card from above counts as well. Tried on a copy: a refusal changes nothing.
 const reason=card.red_reason??(incoming?.request_id===card.request_id?incoming.red_reason:undefined),trial=structuredClone(record),tried=trial.dispositions[record.dispositions.indexOf(d)].questionCard;
 Object.assign(tried,{...(reason?{red_reason:reason}:{}),human_escalation:escalation,asked_in_chat:above??card.asked_in_chat});
 const refusal=needsPerson(root,cardsForPerson(root,trial,tried),{request_id:card.request_id},{given:a,by:'accept-answer',field:'answer'});
 if(refusal)return {...refusal,...(record.parent&&!incoming?{detail:refusal.detail+' Below another Gardener, send the answered card that came down as questionCard beside the answer.'}:{}),resume:null};
 const current=card.answer;
 const old=oldNumber(current,a,{requestId,request_id:card.request_id},card.answer_history);
 if(old?.refusal)return {...old.refusal,resume:null};
 const unsaved=old?[...(humanEscalation&&typeof humanEscalation==='object'&&!sameContent(humanEscalation,card.human_escalation)?['humanEscalation']:[]),...(above&&!sameContent(above,card.asked_in_chat)?['questionCard.asked_in_chat']:[])]:[];
 const other=otherContent(`Answer ${current?.revision}`,unsaved,`Send it with revision ${current?.revision+1} and supersedes "${current?.revision}".`,{requestId,request_id:card.request_id,next_revision:current?.revision+1,resume:null});
 if(other)return other;
 if(old)return {ok:true,status:'already-applied',request_id:card.request_id,answer:current,resume:null,writes:[]};
 if(!current&&a.revision!==1||current&&(a.revision<=current.revision||String(a.supersedes)!==String(current.revision)))return {ok:false,status:'returned-unexecuted',missing:[current?'answer.supersedes':'answer.revision'],writes:[]};
 if(reason)card.red_reason=reason;
 if(humanEscalation&&typeof humanEscalation==='object')card.human_escalation=humanEscalation;
 if(above)card.asked_in_chat=above;
 const entry={...(text(a.text)?{text:a.text}:{}),...(text(a.reading)?{reading:a.reading}:{}),decided_by:a.decided_by,level:a.level,basis:a.basis,authority_source:a.authority_source,reversible:a.reversible,how_to_undo:a.how_to_undo,answered_at:a.answered_at,revision:a.revision,supersedes:current?.revision??null};
 if(current)(card.answer_history??=[]).push(current);
 card.answer=entry;d.cardOutcome='answered';
 const resume=d.resumed?null:{step:card.holding.blocked_step,checkpoint_ref:card.holding.checkpoint_ref,answer:entry};
 if(resume){d.resumed=at;d.held=false;}
 const file=saveAssignment(root,record);
 return {ok:true,status:resume?'resumed':'answer-replaced',request_id:card.request_id,answer:entry,resume,
  ...(current?{apply:{through:'how_to_undo',howToUndo:current.how_to_undo,replaced:current.revision}}:{}),record:file,writes:[file]};
}
