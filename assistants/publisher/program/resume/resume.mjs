// Use claim records, the trail and provider reads to reconcile interrupted attempts.

import { finish, afterCall, checkCallProve, proveAndRecord, aboutOf } from "../run/run.mjs";

const OLD_MS = 300000; // a sign of life older than 5 minutes
const RETRY_ONCE = ["push-branch", "push-tag", "merge", "label"]; // only these may be tried once more after a break
const answer = (status, key, more = {}) => ({ status, key, cause: null, entry_id: null, gaps: null, old_gaps: null, notes: [], ...more });
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const ms = (t) => { const n = Date.parse(t); return Number.isFinite(n) ? n : NaN; };

/** The lines of a key as `run` writes them: the claim line first, `called` lines ({kind, code, address}), the `result` line. */
const calledLines = (lines) => lines.filter((l) => isObj(l) && typeof l.kind === "string" && typeof l.result !== "string");
const lastCalled = (lines) => calledLines(lines).at(-1) ?? null; // the last answer counts

/** A closed key is put together as a whole `Result` from its lines. */
function wholeOf(key, lines) {
  const claimLine = lines[0] ?? {};
  const last = [...lines].reverse().find((l) => typeof l?.result === "string");
  if (!last) return null;
  const address = [...calledLines(lines)].reverse().find((l) => l.address)?.address ?? null;
  return { ...answer(last.result, key, { cause: last.cause ?? null, entry_id: last.entry_id ?? null, gaps: last.gaps ?? null, old_gaps: last.old_gaps ?? null }),
    address, readback_sha256: null, request_id: claimLine.request_id ?? null, frozen_sha256: claimLine.frozen_sha256 ?? null, settle: null, final: true };
}

/** At every start, first. Kept Results without receipt or question (`unsent`), then closed keys without receipt. */
export async function sendMissingCallbacks(deps) {
  const sent = [], notes = [];
  let receipts;
  try { receipts = await deps.receipts(); } catch { receipts = undefined; }
  if (!Array.isArray(receipts)) return { sent, notes: ["the receipts could not be read; no callback sent, they stay owed"] };
  const told = new Set(receipts);
  const send = async (result) => {
    let r; try { r = await deps.callback(result); } catch { return; } // stays owed; next start
    if (!(isObj(r) && (r.sent === false || r.held === true))) sent.push(result.key); // held or only asked is not told
  };
  let kept;
  try { kept = await deps.unsent(); } catch { kept = undefined; }
  const covered = new Set();
  if (!Array.isArray(kept)) notes.push("the kept results without receipt could not be read; none of them sent");
  else for (const one of kept) {
    if (!isObj(one) || typeof one.key !== "string" || !one.key) { notes.push("a kept result without a key was left alone"); continue; }
    if (one.cause?.code !== "request-conflict") covered.add(one.key);
    await send(one); // handed on as it was kept
  }
  // read the receipts again after the kept ones went, so that a final callback that went
  // through them is not sent a second time for its closed key. If they cannot be read now, the first reading counts.
  if (Array.isArray(kept) && kept.length) {
    let again; try { again = await deps.receipts(); } catch { again = undefined; }
    if (Array.isArray(again)) for (const k of again) told.add(k);
  }
  let got;
  try { got = await deps.claim.closedKeys(); } catch { return { sent, notes: [...notes, "the closed keys could not be read; no callback sent for them"] }; }
  if (!isObj(got) || typeof got.complete !== "boolean" || !Array.isArray(got.closed) || !Array.isArray(got.unreadable))
    return { sent, notes: [...notes, "closedKeys gave no answer in its form; no callback sent for them"] };
  if (!got.complete) notes.push(`closed keys not readable, nothing done for them: ${got.unreadable.filter((k) => typeof k === "string").join(", ") || "(no names)"}`);
  for (const one of got.closed) {
    const key = isObj(one) ? one.key : null;
    if (typeof key !== "string" || key === "") { notes.push("a closed key without a name was left alone"); continue; }
    if (told.has(key) || covered.has(key)) continue;
    let lines; try { lines = await deps.claim.lines(key); } catch { notes.push(`the lines of a closed key could not be read: ${key}`); continue; }
    const result = wholeOf(key, Array.isArray(lines) ? lines : []);
    if (result) await send(result);
  }
  return { sent, notes };
}

/** Orphaned by all three signs; the age comes from beatAt of state(key), never from the claim line. */
async function isOrphan(deps, key) {
  let st; try { st = await deps.claim.state(key); } catch { return false; }
  if (!isObj(st) || st.state !== "orphaned") return false;
  let alive; try { alive = await deps.alive(st.holder); } catch { alive = true; }
  if (alive !== false) return false; // an unclear answer counts as alive
  const age = ms(deps.now()) - ms(st.beatAt);
  return Number.isFinite(age) && age > OLD_MS;
}

/** An `in-doubt` callback says in plain words what is not known and what a person can look at. */
export function plainDoubt(ctx, r) {
  if (r?.status !== "in-doubt") return r;
  const op = ctx?.input?.operation ?? "the write", where = ctx?.input?.target?.address ?? ctx?.input?.target?.id ?? "its target";
  const look = ctx?.group === "G3" ? `look at ${where} for an entry with the line <!-- publisher-key: ${ctx.key} -->`
    : ctx?.group === "G1" ? `look at the head of ${where}` : `look at the value of ${where}`;
  return { ...r, notes: [...(r.notes ?? []), `Not known: whether ${op} for key ${ctx?.key ?? r.key} reached ${where}. The Publisher writes nothing more for it. A person can ${look}.`] };
}

/** Resume one orphaned key. Gives one Result, closed and called back. */
export async function resumeKey(key, deps) {
  if (!(await isOrphan(deps, key))) return null; // a living or closed claim is left alone
  let won; try { won = await deps.claim.takeOver(key, deps.holder); }
  catch (e) { return finish(deps, key, false, answer("in-doubt", key, { cause: { check: "claim", code: "dep-failed", output: String(e?.message ?? e) } }), { callback: false }); } // nothing is known, so nothing is told
  // The block `claim`: "unknown" means it is not known whether we hold it; nothing is written, the next start looks again.
  if (won === "unknown") return finish(deps, key, false, answer("in-doubt", key, { cause: { check: "claim", code: "unknown", output: "the take-over gave no clear answer; nothing was written" } }), { callback: false });
  if (won !== "won") return finish(deps, key, false, answer("in-doubt", key, { cause: { check: "claim", code: "lost", output: "another writer took it over" },
    notes: ["another start writes this request; it may still be finished by itself. If you ask again, use the same key."] }), { interim: true }); // no line is written

  let lines;
  try { lines = await deps.claim.lines(key); } catch (e) { lines = null; }
  if (!Array.isArray(lines)) return finish(deps, key, true, plainDoubt({ key }, answer("in-doubt", key, { cause: { check: "claim", code: "dep-failed", output: "the lines of the key cannot be read" } })));
  const claimLine = lines[0] ?? {};
  let request; try { request = await deps.request(key); } catch { request = null; }
  if (!isObj(request)) return finish(deps, key, true, plainDoubt({ key }, answer("in-doubt", key, { cause: { check: "resume", code: "request-missing", output: "the frozen request is not found" } })));
  const { input, frozen, profile } = request, pair = profile?.pair ?? {};
  const ctx = { key, input, frozen, pair, profile, binding: deps.binding ?? null, platform: input.target?.platform ?? null, group: pair.group, keys: request.keys ?? [key], saved_gaps: claimLine.gaps_before ?? null, claimLine };
  ctx.lookArgs = { operation: input.operation, target: input.target, key, keys: ctx.keys, group: pair.group, expected: input.expected, frozen };
  // An in-doubt says what is not known. The final callback names any interim word given for this key before.
  const fin = (r) => finish(deps, key, true, plainDoubt(ctx, { ...r, notes: [...(r.notes ?? []), `final callback for key ${key}; an earlier in-doubt for this key was an interim word`] }), { about: aboutOf({ input, frozen, group: pair.group ?? null }) });

  try {
    // A trail entry without `result` is found by `trail` itself, which gives the standing entry.
    const called = lastCalled(lines);
    if (called) { // the call has gone out
      if (called.kind === "answered" && called.address && called.code !== "contract-changed") {
        const r = await proveAndRecord(deps, ctx, false, called.address);
        return fin(alreadyIfFound(r));
      }
      if (called.kind === "no-answer" && ctx.group !== "G3") { // without a marker one look is enough
        const l = await look(deps, ctx);
        if (l?.state === "equal") return fin(await proveAndRecord(deps, ctx, false, l.address));
        return fin(answer("in-doubt", key, { cause: { check: "resume", code: "no-answer", output: `the look says ${l?.state ?? "nothing"}` } }));
      }
      if (called.kind === "no-answer") return fin(await settle(deps, ctx));
      const r = await afterCall(deps, ctx, { kind: called.kind, code: called.code, address: called.address });
      return fin(alreadyIfFound(r));
    }

    // No call is written. Look first.
    if (ctx.group === "G3") return fin(await settle(deps, ctx));
    const l = await look(deps, ctx);
    if (!l) return fin(answer("in-doubt", key, { cause: { check: "look", code: "dep-failed", output: "the look gave no answer" } }));
    if (l.state === "equal") return fin(await proveAndRecord(deps, ctx, false, l.address));
    if (l.state === "before" && RETRY_ONCE.includes(input.operation)) {
      // All checks on the state now; the authority is read again at its source (a withdrawal stops it).
      let src; try { src = await deps.source(input.authorising); } catch { src = null; }
      if (!isObj(src) || src.status !== "present") return fin(answer("stopped", key, { cause: { check: "authority", code: src?.status ?? "source-unread", output: "read again at resume" } }));
      return fin(await checkCallProve(deps, { ...ctx, input: { ...input, authority_now: src } }));
    }
    if (l.state === "before") return fin(answer("in-doubt", key, { cause: { check: "resume", code: "not-retried", output: `${input.operation} is not tried again` } }));
    return fin(answer("stopped", key, { cause: { check: "look", code: l.state, output: "another state found at resume" } })); // a tag elsewhere is never moved
  } catch (e) {
    return fin(answer("in-doubt", key, { cause: { check: "resume", code: "step-threw", output: String(e?.message ?? e) } }));
  }
}

async function look(deps, ctx) {
  try { const l = await deps.look(ctx.lookArgs); return isObj(l) && typeof l.state === "string" ? l : null; } catch { return null; }
}

/** Look, wait 10 s, look, wait 60 s, look, for the markers of the whole chain. Never a second write. */
async function settle(deps, ctx) {
  for (const wait of [0, 10000, 60000]) {
    if (wait) await deps.wait(wait);
    const l = await look(deps, ctx);
    if (l?.state === "equal") { const r = await proveAndRecord(deps, ctx, false, l.address); return alreadyIfFound(r); }
    if (l && ["other", "ambiguous"].includes(l.state)) return answer("stopped", ctx.key, { cause: { check: "look", code: l.state, output: "at resume" } });
    if (l?.state === "failed") return answer("in-doubt", ctx.key, { cause: { check: "look", code: "failed", output: "at resume" } });
  }
  return answer("in-doubt", ctx.key, { cause: { check: "resume", code: "settle", output: "our marker was not found" }, notes: ["settle"] });
}

// With a break in between, a found effect is already-done.
const alreadyIfFound = (r) => (r.status === "completed" ? { ...r, status: "already-done" } : r);

/** resumeAll runs before runWrite. Missing callbacks first, then every orphan in order. */
export async function resumeAll(deps) {
  const first = await sendMissingCallbacks(deps);
  let keys; try { keys = await deps.claim.orphans(); } catch { keys = []; first.notes.push("orphans could not be read"); }
  const results = [];
  if (!Array.isArray(keys)) { keys = []; first.notes.push("orphans gave no list"); }
  for (const key of keys) {
    let r;
    try { r = await resumeKey(key, deps); } // one orphan that throws anywhere does not hold up the others
    catch (e) { r = answer("in-doubt", key, { cause: { check: "resume", code: "step-threw", output: String(e?.message ?? e) } }); }
    if (r) results.push(r);
  }
  return { results, callbacks_sent: first.sent, notes: first.notes };
}
