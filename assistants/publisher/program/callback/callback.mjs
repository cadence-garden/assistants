// Build a final answer or a question from an immutable result. Interim answers are separate.
//
// deps (all four are needed at every call): { gate(text) → {clear: true} | {clear: false, code},
//   send(route, text) → {receipt}, question(card) → {id}, sent(request_id) → {receipt, question_id, interim} | null }

const WORDS = ["completed", "already-done", "stopped", "in-doubt", "accepted-not-read-back"];
const OPEN = ["stopped", "in-doubt"];
const REPEATED = "repeated, nothing was written";
const LOST = "the question could not be written; the caller writes it from the result";
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const filled = (v) => typeof v === "string" && v.trim() !== "";
const json = (v) => JSON.stringify(v);
const orNone = (v) => (v === null || v === undefined ? "none" : v);

/** `# Callback: resume <name>, <topic>`, one line, name and topic not blank. */
export function routeOk(route) {
  if (typeof route !== "string" || route.includes("\n") || route.includes("\r")) return false;
  const m = /^# Callback: resume ([^,]+), (.+)$/.exec(route);
  return Boolean(m && m[1].trim() !== "" && m[2].trim() !== "");
}

/** The fixed form of `settle` per group: G1 is found by its commit, G2 by its value, G3 by our marker. Without the value of its group, or for another group: null. */
export function settle(group, { address, key, head, value_sha256 } = {}) {
  const where = filled(address) ? address : "unknown";
  if (group === "G3") return filled(key) ? { where, what: "an entry with `<!-- publisher-key: " + key + " -->`" } : null;
  if (group === "G1") return filled(head) ? { where, what: `head = ${head}` } : null;
  if (group === "G2") return filled(value_sha256) ? { where, what: `value sha256 = ${value_sha256}` } : null;
  return null;
}

const marks = (r) => `${r.final === false ? ", interim, not the result" : ""}${Array.isArray(r.notes) && r.notes.includes(REPEATED) ? ", " + REPEATED : ""}`;
const gapsText = (r, name) => (Object.hasOwn(r, name) && r[name] !== undefined ? json(r[name]) : "none"); // null stays null

/** The text of the callback, from the result only. */
export function text(route, r) {
  const lines = [route, `**Result:** ${r.status}${marks(r)}`, "",
    `- key: ${orNone(r.key)}`, `- address: ${orNone(r.address)}`, `- frozen_sha256: ${orNone(r.frozen_sha256)}`,
    `- readback_sha256: ${orNone(r.readback_sha256)}`, `- trail entry: ${orNone(r.entry_id)}`,
    `- check: gaps ${gapsText(r, "gaps")}, old_gaps ${gapsText(r, "old_gaps")}`];
  if (OPEN.includes(r.status)) { // never for the three good ends
    const c = isObj(r.cause) ? r.cause : null;
    lines.push(`- cause: ${c ? `${c.check ?? "none"} ${c.code ?? "none"}` : "none"}`, `- output: ${c && c.output !== null && c.output !== undefined ? json(c.output) : "none"}`);
    if (isObj(r.settle) && filled(r.settle.what)) lines.push(`- settle: ${r.settle.what} at ${filled(r.settle.where) ? r.settle.where : "unknown"}`);
  }
  for (const n of Array.isArray(r.notes) ? r.notes : []) if (typeof n === "string") lines.push(`- note: ${n}`);
  if (OPEN.includes(r.status) && r.final !== false && filled(r.question_id)) lines.push(`- note: question already sent: ${r.question_id}`);
  return lines.join("\n");
}

/** The short callback: status with its marks, key, and the code callback-redacted. */
const shortText = (route, r) => [route, `**Result:** ${r.status}${marks(r)}`, "", `- key: ${orNone(r.key)}`, "- cause: callback-redacted"].join("\n");

/** Only `{clear: true}` without a code is clear; anything else, or a throw, is blocked. */
async function cleared(deps, body) {
  try { const g = await deps.gate(body); return isObj(g) && g.clear === true && !Object.hasOwn(g, "code"); } catch { return false; }
}

/** The form of what `sent` knows, or `undefined` when it has no form. */
function knownOf(k) {
  if (k === null) return null;
  if (!isObj(k) || typeof k.interim !== "boolean") return undefined;
  if (!(k.receipt === null || filled(k.receipt))) return undefined;
  if (Object.hasOwn(k, "question_id") && !(k.question_id === null || filled(k.question_id))) return undefined;
  if (k.receipt === null && k.interim === true) return undefined;
  return { receipt: k.receipt, question_id: k.question_id ?? null, interim: k.interim };
}

/**
 * callback(result, route, deps) → Promise of {sent, receipt, redacted, question_id, held, notes}.
 * `result` is the whole `Result` of `run`, or the `result.json` of a stop before the claim.
 */
export async function callback(result, route, deps) {
  if (!isObj(deps) || ["gate", "send", "question", "sent"].some((f) => typeof deps[f] !== "function")) throw new TypeError("callback needs deps with gate, send, question and sent");
  const notes = [];
  const out = (more) => ({ sent: false, receipt: null, redacted: false, question_id: null, held: false, notes, ...more });
  if (!isObj(result) || !WORDS.includes(result.status)) return out({ held: true, notes: ["the result has no status of the five; nothing is sent"] });

  const final = result.final !== false;
  const conflict = isObj(result.cause) && result.cause.code === "request-conflict";
  const releaseWord = result.status === "in-doubt" && isObj(result.settle) && typeof result.settle.what === "string" && result.settle.what.startsWith("an entry with");
  const ownQuestion = filled(result.question_id) ? result.question_id : null;

  // One question, to the Gardener, with key, status, check and code, settle and why; never the output.
  const ask = async (reasons) => {
    const why = [...reasons];
    if (releaseWord) why.push("the order may write again only with the line: write even if the first may exist: <old key>");
    const card = { to: "Gardener", key: result.key ?? null, status: result.status,
      cause: isObj(result.cause) ? { check: result.cause.check ?? null, code: result.cause.code ?? null } : null, settle: result.settle ?? null, why: why.join(" ") };
    try { const q = await deps.question(card); if (isObj(q) && filled(q.id)) return q.id; } catch { /* below */ }
    notes.push(LOST); // in the answer only
    return null;
  };

  // What is known of this request. A conflict does not count it; without request_id it is not asked.
  let known = null;
  if (!conflict && filled(result.request_id)) {
    let k; try { k = await deps.sent(result.request_id); } catch { return out({ held: true, notes: ["it cannot be told whether this request was answered; held for the next start"] }); }
    known = knownOf(k);
    if (known === undefined) return out({ held: true, notes: ["what is known of this request has no form; held for the next start"] });
  }
  if (known && known.receipt) {
    if (!final) return out({ receipt: known.receipt, notes: ["this request has had its word already"] });
    if (!known.interim) { // the final callback has gone; only a missing question is asked
      let question_id = known.question_id ?? ownQuestion;
      if (!question_id && OPEN.includes(result.status)) question_id = await ask([`the write ended ${result.status}; its callback went before, its question is still missing`]);
      return out({ receipt: known.receipt, question_id, notes: [...notes, "this request was answered already"] });
    }
  }
  const afterInterim = Boolean(known && known.receipt && known.interim) && !conflict;

  const reasons = [];
  if (!routeOk(route)) { // held; the question says so (a final result only)
    let question_id = null;
    if (final) question_id = await ask(["the Callback line of the request card is not `# Callback: resume <name>, <topic>`, so the callback held", ...(OPEN.includes(result.status) ? [`the write ended ${result.status}`] : [])]);
    return out({ held: true, question_id, notes: [...notes, "the Callback line is not in its form; the callback is held"] });
  }

  // After an interim word the final one names it, once, after the notes and before the question sent.
  const EARLIER = `final callback for key ${orNone(result.key)}; an earlier in-doubt for this key was an interim word`;
  const shown = afterInterim && !(Array.isArray(result.notes) && result.notes.includes(EARLIER)) ? { ...result, notes: [...(Array.isArray(result.notes) ? result.notes : []), EARLIER] } : result;
  let body = text(route, shown), redacted = false;
  if (!(await cleared(deps, body))) { // the short callback goes through the gate again
    redacted = true; body = shortText(route, result);
    if (!(await cleared(deps, body))) {
      const question_id = final ? (known?.question_id ?? await ask(["the gate blocked the callback, and the short callback-redacted one too, so the callback held"])) : null;
      return out({ held: true, redacted, question_id, notes: [...notes, "the gate blocked the callback, also the short one; held"] });
    }
    reasons.push("the gate blocked the callback, so the short one went out: callback-redacted");
  }

  // The question first, then send. A question sent before for a plain stop is named, not asked again;
  // held or blocked asks anew; one that `sent` knows is never asked again.
  let question_id = null;
  const wants = final && (OPEN.includes(result.status) || redacted || (isObj(result.cause) && result.cause.check === "claim"));
  if (known?.question_id) question_id = known.question_id;
  else if (wants && ownQuestion && !redacted) question_id = ownQuestion;
  else if (wants) question_id = await ask([...reasons, ...(OPEN.includes(result.status) ? [`the write ended ${result.status}`] : [])]);

  let receipt = null;
  try { const s = await deps.send(route, body); receipt = isObj(s) && filled(s.receipt) ? s.receipt : null; } catch { receipt = null; }
  if (!receipt) return out({ held: true, redacted, question_id, notes: [...notes, "the callback has no receipt; the next start sends it once"] });
  return out({ sent: true, receipt, redacted, question_id });
}
