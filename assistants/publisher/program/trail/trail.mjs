// Record and check observed writes using the supplied trail.
import { createHash } from "node:crypto";

const sha = (t) => createHash("sha256").update(t, "utf8").digest("hex");
const WRITES = new Set(["completed", "already-done", "accepted-not-read-back"]); // the three good ends
const ORIGIN = ["caller", "executor", "media", "package_id", "intent", "learned_from", "operation_id"]; // fields copied from the origin of the request

const ids = (gaps) => gaps.map((g) => (g && typeof g === "object" ? g.id : undefined));
const isGaps = (g) => Array.isArray(g) && ids(g).every((id) => typeof id === "string" && id !== "");

// Gaps by their fixed id, each one counted; a saved gap seen twice after the write is new the second time.
function newGaps(saved, now) {
  const left = new Map();
  for (const id of ids(saved)) left.set(id, (left.get(id) ?? 0) + 1);
  const fresh = [];
  for (const g of now) { const n = left.get(g.id) ?? 0; if (n > 0) left.set(g.id, n - 1); else fresh.push(g); }
  return fresh;
}

// The same effect under another key.
const sameEffect = (entry, input, frozen) => entry.platform === input.platform && entry.operation === input.operation
  && (input.remote_id != null ? entry.remote_id === input.remote_id : entry.remote_id == null && entry.frozen_sha256 === frozen);

/**
 * trail(input, deps) → Promise of {entry_id, checked, gaps, old_gaps, status, notes}.
 */
export async function trail(input, deps) {
  const saved = input.saved_gaps;
  const old_gaps = Array.isArray(saved) ? saved : null; // never [] in place of a missing list
  // Always these five fields; the notes are not part of the answer.
  const out = (status, entry_id = null, checked = null, gaps = null) => ({ entry_id, checked, gaps, old_gaps, status });

  if (!WRITES.has(input.status)) return out(input.status ?? "in-doubt"); // no entry and no check
  if (!isGaps(saved)) return out("in-doubt", null, null, null, ["the saved gaps are missing"]);
  if (!input.origin || typeof input.origin !== "object") return out("in-doubt", null, null, null, ["origin is missing"]);
  const frozen = input.frozen_sha256 ?? input.frozen?.frozen_sha256;
  if (typeof frozen !== "string" || !/^[0-9a-f]{64}$/.test(frozen)) return out("in-doubt", null, null, null, ["the frozen sum is missing"]);
  let kind = input.status === "accepted-not-read-back" ? "accepted" : "verified";
  let readback_sha256 = null, normalised_by = [];
  if (kind === "verified") {
    const rb = input.readback;
    if (!rb || rb.kind !== "equal") return out("in-doubt", null, null, null, ["no equal read-back for a verified entry"]);
    // The sum of what was really read back; without it the field is null and the entry never proves a pair.
    readback_sha256 = typeof rb.read_sha256 === "string" && /^[0-9a-f]{64}$/.test(rb.read_sha256) ? rb.read_sha256 : null;
    normalised_by = Array.isArray(rb.normalised_by) ? rb.normalised_by : [];
    if (readback_sha256 === null) kind = "accepted";
  }
  const keys = Array.isArray(input.keys) && input.keys.length ? input.keys : [input.key];

  // An entry already there is not written again.
  let entry_id = null, notes = [];
  try {
    for (const [i, k] of keys.entries()) {
      const there = await deps.trail.find(k);
      if (there === null || there === undefined) continue;
      if (typeof there !== "object") return out("in-doubt", null, null, null, ["find gave no entry"]);
      if (i === 0) {
        if (there.frozen_sha256 !== frozen) return out("in-doubt", there.entry_id ?? null); // the answer names the entry, which stays as it is
        if (there.kind !== kind) notes.push(`the entry stays ${there.kind}: ${there.entry_id}`);
        entry_id = there.entry_id ?? null;
        break;
      }
      if (sameEffect(there, input, frozen)) { entry_id = there.entry_id ?? null; notes.push(`the same effect stands under ${k}`); break; }
    }
  } catch { return out("in-doubt", null, null, null, ["find threw; nothing was appended"]); }
  if (entry_id === null && notes.length) return out("in-doubt", null, null, null, notes); // an entry without its id proves nothing

  if (entry_id === null) {
    const entry = {
      at: deps.now(), key: input.key, upstream_key: keys.length > 1 && keys[0] === input.key ? keys[1] : input.upstream_key ?? null, kind,
      platform: input.platform, operation: input.operation, way: input.way, address: input.address ?? null, remote_id: input.remote_id ?? null,
      frozen_sha256: frozen, readback_sha256, normalised_by, gate_receipt: input.receipt ?? null,
    };
    for (const f of ORIGIN) entry[f] = input.origin[f] ?? null;
    let given;
    try { given = await deps.trail.append(entry); } catch { return out("in-doubt", null, null, null, ["append threw; at resume find decides"]); } // no second append
    if (typeof given !== "string" || given === "") return out("in-doubt", null, null, null, ["append gave no entry_id"]);
    entry_id = given;
  }

  // The check again; a gap not among the saved ones is new.
  let check;
  try { check = await deps.trail.check(); } catch { return out("in-doubt", entry_id, null, null, [...notes, "the check threw"]); }
  if (!check || typeof check !== "object" || !isGaps(check.gaps)) return out("in-doubt", entry_id, check?.checked ?? null, null, [...notes, "the check gave no gaps"]);
  const fresh = newGaps(saved, check.gaps);
  return out(fresh.length ? "in-doubt" : input.status, entry_id, check.checked ?? null, check.gaps, [...notes, ...fresh.map((g) => `new gap: ${g.id}`)]);
}

/**
 * proof(entry_id, deps) → Promise of {kind, platform, operation, way, first_proof, state} or null.
 * `deps.trail` must offer three reads: `get(entry_id)` gives the entry, `state(entry_id)` the status of its result, and
 * `proven(platform, operation, way)` whether the pair is already proven.
 */
export async function proof(entry_id, deps) {
  if (typeof entry_id !== "string" || entry_id === "") return null;
  try {
    const entry = await deps.trail.get(entry_id);
    if (!entry || typeof entry !== "object" || entry.entry_id !== entry_id) return null; // no answer is no proof
    if (entry.key === undefined || entry.key === null) return null; // an entry without a key was not written by the Publisher
    const state = (await deps.trail.state(entry_id)) ?? null; // null while the result is not there
    const proven = await deps.trail.proven(entry.platform, entry.operation, entry.way);
    if (typeof proven !== "boolean") return null;
    // An entry without the sum of what was read back never proves a pair, so it is never a first proof.
    const read = entry.kind === "verified" && typeof entry.readback_sha256 === "string" && /^[0-9a-f]{64}$/.test(entry.readback_sha256);
    return { kind: entry.kind, platform: entry.platform, operation: entry.operation, way: entry.way, first_proof: !proven && read, state };
  } catch { return null; }
}

export const _sha = sha;
