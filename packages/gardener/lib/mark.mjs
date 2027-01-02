// The mark of the person: which questions only the person may answer. Everything here is computed from the
// saved records, and nothing is written. The rules in short:
// - `red_reason` on a card says who decides: a word (only the person), null (the one above may), or nothing (not said).
// - The mark belongs to the matter (item, area, question) and to all that is linked to it, not to one card.
// - A mark stays for good. No answer, no close and no later card takes it away.
import {createRequire} from 'node:module';
import {sameContent} from './known-key.mjs';
// What counts as the same matter and the same question stands in Assistant Base, once for all programs.
let rules=null;
const shared=()=>{
 if(!rules)try{rules=createRequire(import.meta.url)('@cadence-garden/assistant-base/same-question');}
 catch(error){throw Error(`The installed Assistant Base has no rule for "the same question", so nothing was compared and nothing saved. Install the version that this Gardener takes: npm install @cadence-garden/assistant-base@latest. (${error.code??error.message})`);}
 return rules;
};
const text=v=>typeof v==='string'&&v.trim().length>0;
const time=v=>{const t=typeof v==='string'?Date.parse(v):NaN;return Number.isNaN(t)?null:t;};
export const RED_REASONS=Object.freeze(['merge','release','security','protection','deletion','irreversible','external','money','authority']);
export const isWord=v=>RED_REASONS.includes(v);
export const plainWords=v=>shared().plainWords(v);

// What makes a question the one it is, beside its ID. `askDiffers`: what a card says in other words than a saved one;
// what it leaves out does not count. Two saved cards with one ID are one question only where one of them only repeats the other.
const given=v=>v!==undefined&&v!==null&&v!=='';
export const askDiffers=(saved,now)=>['question','options','recommendation'].filter(k=>given(now?.[k])&&!shared().sameText(saved?.[k],now[k]));
export const sameAsk=(a,b)=>Boolean(a.id)&&a.id===b.id&&(!askDiffers(a.card,b.card).length||!askDiffers(b.card,a.card).length);

// What the Gardener that holds a card says about it. It never comes from the other side. The first two mean nothing
// here; they are dropped so that a later version does not find on a card what only a sender claimed.
export const OWN_FIELDS=Object.freeze(['mark_lifted','answered_under','red_reason_said','other_matter']);

// The item of the matter. Where a card has none, or the program made the card and knew only the address of a
// session, it is the request ID of the task.
export const itemOf=(record,entry,card)=>{
 if(text(card.matter_item))return card.matter_item;
 const own=entry?.wrappedFromV1||card.origin?.step==='verify-and-accept'&&card.origin.run===record?.requestId&&!text(record?.ticket?.item);
 return !own&&text(card.origin?.item)?card.origin.item:record?.requestId;
};
export const matterOf=(record,entry,card=entry.questionCard)=>shared().matterKey({item:itemOf(record,entry,card),area:card.area,question:card.question});
// Two questions with IDs of their own: whether an answer to one may close the other. `a`, `b`: {record, entry, card}.
export const sameOffer=(a,b)=>{const [x,y]=[a,b].map(({record,entry,card})=>({...card,item:itemOf(record,entry,card)}));return shared().sameQuestion(x,y);};

const irreversible=card=>card.recommendation?.reversible===false;
const askedRed=card=>{const e=card.human_escalation;return Boolean(e)&&typeof e==='object'&&(e.level==='red'||e.level===undefined||e.level===null||e.level==='');};
const cameFrom=card=>card.red_from&&typeof card.red_from==='object'&&!Array.isArray(card.red_from)?card.red_from:null;
// The word that a card has by itself; null where it has none.
export function ownWord(card){
 if(!cameFrom(card)&&isWord(card.red_reason))return card.red_reason;
 if(irreversible(card))return 'irreversible';
 if(askedRed(card))return isWord(card.red_reason)?card.red_reason:'authority';
 return cameFrom(card)||card.red_reason===undefined||card.red_reason===null?null:'authority';
}
const wordFrom=card=>{const from=cameFrom(card);return !from?null:isWord(from.red_reason)?from.red_reason:isWord(card.red_reason)?card.red_reason:'authority';};
// Any mark on the card, its own or one that came along.
export const wordOn=card=>ownWord(card)??wordFrom(card);

const list=v=>Array.isArray(v)?v.filter(e=>e&&typeof e==='object'):[];

// One node for each question of a record: from the task itself, from the check of its result, and an old one
// that was saved without a card.
export function nodesOf(record,damaged=false){
 const node=(entry,key,card)=>({record,entry,key,card,damaged,id:text(card.request_id)?card.request_id:null,matter:matterOf(record,entry,card),at:card.red_reason_said?.at??entry.at});
 return [
  ...list(record?.history).filter(h=>h.questionCard&&typeof h.questionCard==='object').map(h=>node(h,'question '+h.id,h.questionCard)),
  ...list(record?.history).filter(h=>h.event==='blocked'&&!h.questionCard).map(h=>node(h,'question '+h.id,{question:h.question,area:record.ticket?.scope,matter_item:record.requestId,...Object.fromEntries(['red_reason','red_reason_said','other_matter'].filter(k=>Object.hasOwn(h,k)).map(k=>[k,h[k]]))})),
  ...list(record?.dispositions).flatMap((d,i)=>d.questionCard&&typeof d.questionCard==='object'?[node(d,'acceptance question '+(i+1),d.questionCard)]:[])];
}

// `records`: those that count as they are. `damaged`: files that can be read, but whose binding does not fit:
// their marks count, their answers and statements do not.
export class Marks{
 constructor(records,damaged=[]){
  this.nodes=[...records.flatMap(r=>nodesOf(r)),...damaged.flatMap(r=>nodesOf(r,true))];
  this.byId=new Map();for(const n of this.nodes)if(n.id)this.byId.set(n.id,[...(this.byId.get(n.id)??[]),n]);
  this.all=this.groups();
 }
 nodeOf(entry){return this.nodes.find(n=>n.entry===entry);}
 // The saved copies of one question, itself included.
 copies(node){return (this.byId.get(node.id)??[]).filter(n=>n===node||sameAsk(n,node));}
 // The question to which a link goes: the very one that it names, else each with that ID.
 ends(to){const all=this.byId.get(to?.request_id)??[],one=all.filter(n=>n.record.requestId===to.requestId&&n.entry.id===to.eventId);return one.length?one:all;}
 // A link or a reuse that counts. One that an earlier version made by the key alone counts only between
 // questions of the same matter; else both stand on their own.
 link(node){
  const to=node.entry.linkedTo??node.entry.reusedFrom;
  if(!text(to?.request_id))return null;
  const ends=this.ends(to).filter(n=>n!==node);
  if(to.linked_by_judgement)return to;
  // The same ID with another question, other options or another recommendation is another question.
  return (to.request_id===node.id?!ends.length||ends.some(n=>sameAsk(n,node)):ends.some(n=>n.matter===node.matter))?to:null;
 }
 groups(){
  const group=new Map(this.nodes.map(n=>[n,n])),top=n=>{while(group.get(n)!==n)n=group.get(n);return n;},join=(a,b)=>group.set(top(a),top(b)),seen=new Map();
  const same=(name,n)=>{if(seen.has(name))join(n,seen.get(name));else seen.set(name,n);};
  for(const n of this.nodes){same('m'+n.matter,n);if(n.id)for(const other of this.copies(n))join(n,other);}
  for(const n of this.nodes){const to=this.link(n);if(to)for(const other of this.ends(to))join(n,other);}
  return new Map(this.nodes.map(n=>[n,top(n)]));
 }
 // The mark that stands on this question itself.
 active(node){
  const own=ownWord(node.card),from=own?null:cameFrom(node.card);
  if(own)return {node,own:true,red_reason:own,request_id:node.id,at:node.at};
  return from&&{node,own:false,red_reason:wordFrom(node.card),request_id:from.request_id??node.id,at:from.at};
 }
 matterOf(node){const group=this.all.get(node);return this.nodes.filter(n=>this.all.get(n)===group);}
 // The mark that holds for this question: its own, or the latest of its matter. Without a readable time a word is the latest.
 mark(node){
  const own=this.active(node);if(own?.own)return own;
  const late=m=>time(m.at)??Infinity;
  return [...(own?[own]:[]),...this.matterOf(node).filter(n=>n!==node).map(n=>this.active(n)).filter(Boolean)].sort((a,b)=>late(b)-late(a)||b.own-a.own)[0]??null;
 }
 // A question that belongs to the person: a yes to it holds for this question alone.
 personal(node){return Boolean(this.mark(node));}
 // The link by which this question still gets the answer to another one. Where one of the two belongs to the person,
 // a saved link carries only the mark, and no answer.
 tied(node){
  const to=node.entry.linkedTo&&this.link(node);if(!to)return null;
  const ends=this.ends(to).filter(n=>n!==node);
  return to.request_id===node.id&&(!ends.length||ends.some(n=>sameAsk(n,node)))||![node,...ends].some(n=>this.personal(n))?to:null;
 }
 // Every question that gets the answer to this one too.
 askersOf(node){return this.nodes.filter(n=>!n.damaged&&n!==node&&node.id&&n.entry.linkedTo?.request_id===node.id&&n.entry.holder===node.entry.holder&&this.ends(n.entry.linkedTo).some(e=>e===node||sameAsk(e,node))&&this.tied(n));}
 said(node,seen=new Set()){
  if(Object.hasOwn(node.card,'red_reason')||wordOn(node.card))return true;
  // What was said for the first question serves all that are linked to it.
  const to=node.entry.linkedTo?this.link(node):null;seen.add(node);
  return Boolean(to)&&this.ends(to).some(n=>!n.damaged&&!seen.has(n)&&this.said(n,seen));
 }
 // Marked questions that are perhaps the same matter, without those that somebody already called another one.
 perhaps(node){
  const words=plainWords(node.card.question),area=plainWords(node.card.area),group=this.all.get(node),found=[];
  for(const other of this.nodes){
   const mark=this.all.get(other)===group?null:this.active(other);if(!mark||!other.id)continue;
   const alike=words&&words===plainWords(other.card.question)&&(area===plainWords(other.card.area)||other.record.requestId===node.record.requestId);
   if((alike||text(node.card.dedup_key)&&node.card.dedup_key===other.card.dedup_key)&&!this.apart(node.matter,other.matter))found.push(mark);
  }
  // Of one matter those with a word of their own, each once.
  return found.filter((m,i)=>(m.own||!found.some(x=>x.own&&x.node.matter===m.node.matter))&&found.findIndex(x=>x.node.id===m.node.id)===i)
   .map(({node:n,red_reason})=>({request_id:n.id,item:n.card.matter_item??n.card.origin?.item??n.record.requestId,question:n.card.question,red_reason}));
 }
 apart(a,b){
  return this.nodes.some(n=>!n.damaged&&(n.matter===a||n.matter===b)&&list(n.card.other_matter).some(s=>(this.byId.get(s.request_id)??[]).some(m=>m.matter===(n.matter===a?b:a))));
 }
 // Answers that were given while the same matter counted as one for the Gardener. They stand.
 before(node){
  // A short answer stands only as a line in the record, not on the card.
  const given=n=>n.card.answer?{text:n.card.answer.text,by:n.card.answer.decided_by}:n.entry.answeredV1?list(n.record.history).filter(l=>l.kind==='answer'&&l.question===n.entry.id).map(l=>({text:l.answer,by:l.answeredBy})).at(-1):null;
  return this.matterOf(node).filter(n=>n!==node&&!n.damaged&&n.card.red_reason===null&&!wordOn(n.card)).map(n=>({n,answer:given(n)})).filter(x=>x.answer&&x.answer.by!=='the person').map(({n,answer})=>({request_id:n.id,answer:answer.text??null}));
 }
}

// Writes the mark of the matter on a card without a word of its own, with where it comes from. So it goes up with the card.
export function markFromMatter(marks,node,card=node.card){
 if(marks.active(node)?.own)return;
 const mark=marks.mark(node);if(!mark)return;
 card.red_reason=mark.red_reason;card.red_from={request_id:mark.request_id,red_reason:mark.red_reason,at:mark.at??null};
}
// Gives a card a word of its own.
export function giveWord({card},word,by,at){card.red_reason=word;card.red_reason_said={by,at};delete card.red_from;}

// The texts that the asker or the Gardener gets back.
export const NINE=RED_REASONS.map(w=>'`'+w+'`').join(', ');
export const TEXT_A=`Say who decides, in \`red_reason\`: one word if only the person may decide (${NINE}), or \`null\` if the one above you may. An empty text does not count. Nothing was saved. Send the same card again with this field.`;
export const TEXT_B='Nobody has said who decides this question. Read it. Add `red_reason: null` if you may decide it, or the word if only the person may. The answer was not saved.';
export const TEXT_B_WORD='The mark is saved, the answer is not. Put the question to the person with ';
export const TEXT_D='A question like this belongs to the person. If yours is another matter, add `other_matter` with these IDs. If it is the same, or you cannot tell, add `red_reason` with the word shown; then only the person answers. Nothing was saved.';
