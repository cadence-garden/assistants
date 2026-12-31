// The one rule for everything that is saved under a key (an ID, a number, a revision): the same key with the
// same content is a repetition. With other content it is refused, saves nothing and names what differs.
// Only what is given counts, so a repetition may be shorter. The time alone makes no other content.
const given=v=>v!==undefined&&v!==null&&v!=='';
const plain=v=>Array.isArray(v)?v.map(plain):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().filter(k=>v[k]!==undefined).map(k=>[k,plain(v[k])])):v;
export const sameContent=(a,b)=>JSON.stringify(plain(a))===JSON.stringify(plain(b));

// The names of the fields of `now` that say something else than `saved`.
export const differing=(saved,now,fields)=>fields.filter(k=>given(now?.[k])&&!sameContent(saved?.[k],now[k]));

// What a holder writes on a question card while it holds it. All else is the asker's.
const HELD=new Set(['chain','additions','callback','answer','answer_notes','answer_history','answers_before','human_escalation','asked_in_chat','closure','linked_askers','red_from','matter_item','red_reason_said','other_matter','mark_lifted','answered_under']);
// A word that the program took from the same matter (`red_from`) may replace the asker's: that is no other content.
export const cardDiffering=(saved,now)=>!saved?['questionCard']:differing(saved,now,Object.keys(now).filter(k=>!HELD.has(k)&&!(k==='red_reason'&&saved.red_from&&now[k]&&saved[k]))).map(k=>'questionCard.'+k);

// null: a repetition. Else the refusal; `way` says how the new content can be saved.
export const otherContent=(what,differs,way,more={})=>!differs.length?null:{ok:false,status:'refused',reason:'known-key-other-content',...more,differs,changed:false,writes:[],
 detail:`${what} is recorded already, and this one differs in ${differs.join(', ')}. Nothing was saved. ${way}`};
