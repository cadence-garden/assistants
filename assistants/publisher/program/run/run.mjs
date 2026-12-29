// Coordinate a single request. Claim, record the response, then record the result.
//
// deps: { claim (the block `claim`: claim, append, close, lines, beat, state), holder, now(), wait(ms), beatEvery_ms,
//         profile(input), freeze(input), gapsBefore(), checks(args), look(args), call(args), readback(args), trail(args),
//         callback(result), resume(key) }

export const STATUSES = ["completed", "already-done", "stopped", "in-doubt", "accepted-not-read-back"];

const answer = (status, key, more = {}) => ({ status, key: key ?? null, cause: null, entry_id: null, gaps: null, old_gaps: null, notes: [], address: null, readback_sha256: null, ...more });

/** The fixed form of `settle` per group (G1 a commit, G2 a value, G3 an entry with our marker), the same as `settle` in callback.mjs. */
export function settleOf(group, { address, key, head, value_sha256 } = {}) {
  if (group === "G3") return { where: address ?? null, what: "an entry with `<!-- publisher-key: " + key + " -->`" };
  if (group === "G1") return { where: address ?? null, what: `head = ${head ?? "unknown"}` };
  if (group === "G2") return { where: address ?? null, what: `value sha256 = ${value_sha256 ?? "unknown"}` };
  return null;
}

/** What the callback must name, from the request as far as it is known: request, sums, address, settle. */
export function aboutOf({ input = null, frozen = null, group = null } = {}) {
  const t = input?.target ?? null;
  const where = typeof t?.place === "string" ? [t.place, t.object].filter((x) => typeof x === "string" && x).join(" ") : null;
  return { request_id: frozen?.request_id ?? input?.request_id ?? null, frozen_sha256: frozen?.frozen_sha256 ?? null, group, where, head: frozen?.frozen_head ?? null };
}

/** One step that must answer in its form; a missing answer never passes. */
async function step(name, fn, form) {
  let out;
  try { out = await fn(); } catch (e) { return { failed: true, cause: { check: name, code: "dep-failed", output: String(e?.message ?? e) } }; }
  if (!form(out)) return { failed: true, cause: { check: name, code: "dep-failed", output: `${name} gave no answer in its form` } };
  return { out };
}
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const holderName = (h) => (h == null ? "another writer" : typeof h === "string" ? h : isObj(h) && typeof h.id === "string" ? h.id : JSON.stringify(h));
const hasStatus = (v) => isObj(v) && typeof v.status === "string";

/** The result line at every end, then the callback from it. `resume` uses it too. */
export async function finish(deps, key, held, result, { callback = true, request_id = null, interim = false, about = null } = {}) {
  if (about) {
    const doubt = ["stopped", "in-doubt"].includes(result.status);
    const settle = result.settle ?? (doubt ? settleOf(about.group, { address: result.address ?? about.where, key, head: about.head, value_sha256: about.frozen_sha256 }) : null);
    result = { ...result, request_id: result.request_id ?? about.request_id ?? request_id, frozen_sha256: result.frozen_sha256 ?? about.frozen_sha256, settle: settle ?? null };
  }
  request_id = request_id ?? result.request_id ?? null;
  if (!STATUSES.includes(result.status)) result = { ...result, status: "in-doubt", notes: [...result.notes, `unknown status ${result.status}`] };
  // an interim `in-doubt` is no result; "one callback per request" holds for the final one.
  result = { ...result, final: !interim };
  if (held) {
    const line = { result: result.status, at: deps.now(), cause: result.cause, entry_id: result.entry_id, gaps: result.gaps, old_gaps: result.old_gaps };
    try { await deps.claim.close(key, deps.holder, line); }
    catch (e) { result = { ...result, status: "in-doubt", notes: [...result.notes, "the result line could not be written"] }; }
  }
  // refused and stopped tries are not writes, so not in the trail; run keeps them in its own record.
  if (result.status === "stopped" && deps.record) { try { await deps.record({ at: deps.now(), key, request_id, way: deps.way ?? null, cause: result.cause }); } catch { result = { ...result, notes: [...result.notes, "the record of the stop could not be written"] }; } }
  if (!callback) return result; // one callback for each request, never two
  try { await deps.callback(result); } catch { result = { ...result, notes: [...result.notes, "the callback failed; it is sent at the next start"] }; }
  return result;
}

/** Read-back and trail, for an effect that stands. `made` says whether this run made it. */
export async function proveAndRecord(deps, ctx, made, address) {
  const { key, input, frozen, pair, keys, saved_gaps } = ctx;
  const rb = await step("readback", () => deps.readback({ operation: input.operation, address, key, keys, frozen, expected: input.expected, pair, binding: ctx.binding, closed: false, first_of_run: ctx.first_of_run === true }), (r) => isObj(r) && typeof r.kind === "string");
  if (rb.failed) return answer("in-doubt", key, { cause: rb.cause, old_gaps: saved_gaps, address: address ?? null });
  const read = { address: rb.out.address ?? address ?? null, readback_sha256: rb.out.read_sha256 ?? null };
  let status = rb.out.kind === "equal" ? (made ? "completed" : "already-done") : rb.out.status;
  if (!STATUSES.includes(status)) status = "in-doubt";
  if (!["completed", "already-done", "accepted-not-read-back"].includes(status)) return answer(status, key, { cause: { check: "readback", code: rb.out.code, output: rb.out.parts }, old_gaps: saved_gaps, ...read });
  const tr = await step("trail", () => deps.trail({ status, key, keys, operation: input.operation, platform: ctx.platform, way: pair.way, readback: rb.out, origin: input.origin, receipt: ctx.receipt, saved_gaps, remote_id: address, address, frozen_sha256: frozen.frozen_sha256 }), (r) => isObj(r) && typeof r.status === "string");
  if (tr.failed) return answer("in-doubt", key, { cause: tr.cause, old_gaps: saved_gaps, ...read });
  return answer(tr.out.status, key, { entry_id: tr.out.entry_id, gaps: tr.out.gaps, old_gaps: tr.out.old_gaps, notes: tr.out.notes ?? [], ...read });
}

/** What the answer of the call means. `resume` uses it too. */
export async function afterCall(deps, ctx, c) {
  const { key, group } = ctx;
  const looked = async () => { const l = await step("look", () => deps.look(ctx.lookArgs), (r) => isObj(r) && typeof r.state === "string"); return l.failed ? null : l.out; };
  if (c.kind === "answered" && c.address && !["contract-changed"].includes(c.code)) return proveAndRecord(deps, ctx, true, c.address);
  if (c.kind === "answered") { await looked(); return answer("in-doubt", key, { cause: { check: "call", code: c.code ?? "no-address", output: "an answer without an address" } }); } // without an address nothing can be read back
  if (c.kind === "accepted-later") return answer("in-doubt", key, { cause: { check: "call", code: "accepted-later", output: "accepted, not yet made" } });
  if (c.kind === "refused") return answer("stopped", key, { cause: { check: "call", code: c.code ?? "refused", output: "the provider refused" } });
  // no-answer
  if (group === "G3") {
    for (const ms of [0, 10000, 60000]) {
      if (ms) await deps.wait(ms);
      const l = await looked();
      if (l && l.state === "equal") return proveAndRecord(deps, ctx, true, l.address); // this run made it
      if (l && ["other", "ambiguous"].includes(l.state)) return answer("stopped", key, { cause: { check: "look", code: l.state, output: "after no answer" } });
    }
    return answer("in-doubt", key, { cause: { check: "call", code: "no-answer", output: "our marker was not found" } });
  }
  const l = await looked();
  if (l && l.state === "equal") return proveAndRecord(deps, ctx, true, l.address);
  return answer("in-doubt", key, { cause: { check: "call", code: "no-answer", output: `the look says ${l?.state ?? "nothing"}` } }); // no second call
}

/** For a held claim: checks, the one call, and what follows. `resume` uses it too, for a call that is still to come. */
export async function checkCallProve(deps, ctx) {
  const { key } = ctx;
  const ch = await step("checks", () => deps.checks({ input: ctx.input, frozen: ctx.frozen, pair: ctx.pair, binding: ctx.binding, claim: ctx.claimLine }), (r) => isObj(r) && ["green", "stopped"].includes(r.status));
  if (ch.failed) return answer("stopped", key, { cause: ch.cause, old_gaps: ctx.saved_gaps });
  if (ch.out.status !== "green") return answer("stopped", key, { cause: ch.out.cause ?? null, old_gaps: ctx.saved_gaps });
  if (!["call", "readback"].includes(ch.out.next)) return answer("stopped", key, { cause: { check: "checks", code: "dep-failed", output: "the checks are green but do not say what next" }, old_gaps: ctx.saved_gaps });
  ctx.receipt = ch.out.receipts ?? null;
  if (ch.out.next === "readback") { // check C8 says equal: already there, no call; the look of C8 names the address and the keys
    const c8 = isObj(ctx.receipt) && isObj(ctx.receipt.C8) ? ctx.receipt.C8 : null;
    if (Array.isArray(c8?.keys) && c8.keys.length) ctx.keys = c8.keys;
    return proveAndRecord(deps, ctx, false, c8?.address ?? null);
  }
  // The call, exactly once; its answer is a line before anything else is done with it.
  let c;
  ctx.callStarted = true; // from here on a throw is in-doubt
  try { c = await deps.call({ operation: ctx.input.operation, target: ctx.input.target, frozen: ctx.frozen, expected: ctx.input.expected, profile: ctx.profile }); }
  catch { c = { kind: "no-answer" }; }
  if (!isObj(c) || typeof c.kind !== "string") c = { kind: "answered", code: "contract-changed", address: null };
  await deps.claim.append(key, deps.holder, { at: deps.now(), kind: c.kind, code: c.code ?? null, address: c.address ?? null }); // the `called` line
  return afterCall(deps, { ...ctx, called: true }, c);
}

/**
 * runWrite(input, deps) → Promise of a Result {status, key, cause, entry_id, gaps, old_gaps, notes}.
 * `resumeAll` has run before; the caller does that.
 */
export async function runWrite(input, deps) {
  const about = aboutOf({ input });
  const next = input?.next_step;
  const nextOk = next === undefined || (isObj(next) && typeof next.request_id === "string" && next.request_id && typeof next.operation === "string" && next.operation);
  const nextNote = (r) => {
    if (!isObj(next) || !nextOk) return r;
    const line = ["completed", "already-done"].includes(r.status) ? `next step: ${next.operation}, as order ${next.request_id}` : `next step not taken: ${next.operation}, as order ${next.request_id}; this order is ${r.status}`;
    return { ...r, notes: [...(r.notes ?? []), line] };
  };
  const end = (k, held, r, how = {}) => finish(deps, k, held, how.interim ? r : nextNote(r), { ...how, about });
  // The profile. A stop gives a result and a callback, and nothing else.
  const pr = await step("profile", () => deps.profile(input), hasStatus);
  if (pr.failed) return end(null, false, answer("stopped", null, { cause: pr.cause }));
  if (pr.out.status !== "ready") return end(null, false, answer("stopped", null, { cause: pr.out.cause ?? null }));
  const profile = pr.out, pair = profile.pair;
  // Freeze the request.
  const { next_step: _next, ...order } = input ?? {};
  const fr = await step("freeze", () => deps.freeze(order), hasStatus);
  if (fr.failed) return end(null, false, answer("stopped", null, { cause: fr.cause }));
  if (fr.out.status !== "frozen") return end(fr.out.key ?? null, false, answer("stopped", fr.out.key ?? null, { cause: fr.out.cause ?? null }));
  const frozen = fr.out, key = frozen.key;
  Object.assign(about, aboutOf({ input, frozen, group: pair?.group ?? null }));
  if (!nextOk) return end(key, false, answer("stopped", key, { cause: { check: "next_step", code: "malformed", output: "next_step needs request_id and operation" } }));

  // A known key.
  let st;
  try { st = await deps.claim.state(key); } catch { return end(key, false, answer("stopped", key, { cause: { check: "claim", code: "dep-failed", output: "state" } })); }
  const ctx = { key, input, frozen, pair, profile, binding: deps.binding ?? null, platform: input.target?.platform ?? profile.platform ?? null, group: pair.group, keys: [key], first_of_run: deps.first_of_run === true };
  ctx.lookArgs = { operation: input.operation, target: input.target, key, group: pair.group, expected: input.expected, frozen };
  if (st?.state === "closed") {
    let question_id = null, qnote = [];
    try { const q = await deps.questionOf(key); question_id = typeof q === "string" && q ? q : null; } catch { qnote = ["it could not be read which question was sent for this key"]; }
    const lines = await deps.claim.lines(key);
    const last = [...lines].reverse().find((l) => typeof l?.result === "string");
    // one callback for each request. The same request again gets the same result and no new
    // callback; a new request with a closed key gets one callback of its own, marked "repeated, nothing was written".
    const same = lines[0]?.request_id != null && lines[0].request_id === (frozen.request_id ?? input.request_id ?? null);
    const how = { callback: !same, request_id: frozen.request_id ?? input.request_id ?? null };
    const repeated = (r) => ({ ...r, question_id, notes: [...(r.notes ?? []), ...qnote, ...(same ? [] : ["repeated, nothing was written"])] });
    const address = last?.address ?? lines.find((l) => l?.address)?.address ?? null;
    if (!last) return end(key, false, answer("in-doubt", key, { cause: { check: "claim", code: "result-missing", output: "closed without a result line" } }), how);
    if (["completed", "already-done"].includes(last.result)) {
      const rb = await step("readback", () => deps.readback({ operation: input.operation, address, key, keys: [key], frozen, expected: input.expected, pair, binding: deps.binding ?? null, closed: true }), (r) => isObj(r) && typeof r.kind === "string");
      if (rb.failed) return end(key, false, repeated(answer("in-doubt", key, { cause: rb.cause })), how);
      return end(key, false, repeated(rb.out.kind === "equal" ? answer("already-done", key, { entry_id: last.entry_id ?? null, old_gaps: last.old_gaps ?? null, address, readback_sha256: rb.out.read_sha256 ?? null }) : answer(rb.out.status ?? "stopped", key, { cause: { check: "readback", code: rb.out.code, output: rb.out.parts } })), how);
    }
    const before = answer(last.result, key, { cause: last.cause ?? null, entry_id: last.entry_id ?? null, gaps: last.gaps ?? null, old_gaps: last.old_gaps ?? null });
    if (last.result === "in-doubt") { // not answered from the record alone; one more look, by reading
      let l; try { l = await deps.look(ctx.lookArgs); } catch { l = null; }
      const seen = isObj(l) && typeof l.state === "string" ? l.state : "no answer";
      return end(key, false, repeated({ ...before, notes: [`looked again: ${seen}; the closed claim and the trail are not changed`] }), how);
    }
    return end(key, false, repeated(before), how);
  }

  const heldWord = () => end(key, false, answer("in-doubt", key, { cause: { check: "claim", code: "claimed", output: "held by another writer" },
    notes: ["this request is still being written by an earlier start; it may still be finished by itself. If you ask again, use the same key."] }), { interim: true, request_id: frozen.request_id ?? input.request_id ?? null });
  // No Result from resume (another start took the orphan over) gives the interim word of a living holder.
  const resumed = async () => { const r = await deps.resume(key); return isObj(r) && typeof r.status === "string" ? r : heldWord(); };
  if (st?.state === "orphaned") return resumed(); // resume it before any claim

  let settings;
  try { settings = await deps.settings(); }
  catch (e) { return end(key, false, answer("stopped", key, { cause: { check: "settings", code: "settings-unreadable", output: String(e?.message ?? e) } })); }
  if (!isObj(settings) || typeof settings.terms_required !== "boolean") return end(key, false, answer("stopped", key, { cause: { check: "settings", code: "settings-unreadable", output: "the settings do not say whether the list is required" } }));

  // The gaps before the claim.
  const gb = await step("trail", () => deps.gapsBefore(), (g) => Array.isArray(g));
  if (gb.failed) return end(key, false, answer("stopped", key, { cause: gb.cause }));
  ctx.saved_gaps = gb.out;

  // The claim.
  const line = { holder: deps.holder, at: deps.now(), request_id: frozen.request_id ?? input.request_id ?? null, operation: input.operation, target: input.target, frozen_sha256: frozen.frozen_sha256, authorising_source: input.authorising?.source ?? null, settings, gaps_before: gb.out };
  ctx.claimLine = line;
  let made;
  try { made = await deps.claim.claim(key, line); } catch { return end(key, false, answer("stopped", key, { cause: { check: "claim", code: "dep-failed", output: "claim" } })); }
  if (made === "exists") {
    const now = await deps.claim.state(key);
    if (now?.state === "orphaned") return resumed(); // resume it
    // the same request again while its own claim still lives (a break, not yet orphaned) gets
    // an interim word only, so that the final callback of resume for this request is not held back.
    // One key is one request, so a living holder writes this same request.
    return end(key, false, answer("in-doubt", key, { cause: { check: "claim", code: "claimed", output: `held by ${holderName(now?.holder)}` },
      notes: ["this request is still being written by an earlier start; it may still be finished by itself. If you ask again, use the same key."] }), { interim: true, request_id: line.request_id }); // no line is written
  }
  // The block `claim`: "unknown" means the line may stand: a callback now, as an interim word.
  // If the line stands, resume finishes it later and gives the one final callback, which names this interim one.
  if (made === "unknown") return end(key, false, answer("in-doubt", key, {
    cause: { check: "claim", code: "unknown", output: "the claim gave no clear answer" },
    notes: ["nothing written yet; it may still be finished by itself. If you ask again, use the same key."],
  }), { interim: true, request_id: line.request_id });
  if (made !== "created") return end(key, false, answer("stopped", key, { cause: { check: "claim", code: "dep-failed", output: "claim gave no answer in its form" } }));

  // A sign of life now and then at least every 60 s.
  const notes = [];
  const beat = async () => { try { await deps.claim.beat(key, deps.holder); } catch { if (!notes.includes("beat failed")) notes.push("beat failed"); } };
  await beat();
  const timer = setInterval(beat, deps.beatEvery_ms ?? 60000); timer.unref?.();
  try {
    let result;
    try { result = await checkCallProve(deps, ctx); }
    catch (e) { result = answer(ctx.callStarted ? "in-doubt" : "stopped", key, { cause: { check: "run", code: "step-threw", output: String(e?.message ?? e) } }); } // stopped before the call, in-doubt after it
    return end(key, true, { ...result, notes: [...(result.notes ?? []), ...notes] });
  } finally { clearInterval(timer); }
}
