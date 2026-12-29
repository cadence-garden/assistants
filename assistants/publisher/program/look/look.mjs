// Read and classify the state of the target through the supplied port.

import { createHash } from "node:crypto";

const sha = (text) => createHash("sha256").update(text).digest("hex");
const SHA = /^[0-9a-f]{40}$/;
const FIVE_MINUTES = 5 * 60 * 1000;

class Failed extends Error { constructor(code) { super(code); this.failed = code; } }
const contract = () => { throw new Failed("contract-changed"); };

/** The one word of the profile's classify table for a provider code; unknown when no row names it. */
export function classify(code, table) {
  const row = (table ?? []).find((r) => String(r.code) === String(code));
  return row ? row.word : "unknown";
}

// One read through the port. A coded error is "not there" (ambiguous code, parent readable) or failed.
async function read(deps, profile, target, call) {
  try { return { there: true, value: await call() }; }
  catch (e) {
    if (e instanceof Failed || ((e?.code === undefined || e?.code === null) && e?.missing !== true)) throw e;
    // A code in the list, an answer "missing" whatever its code, or any code when the port names no list.
    const list = deps.port.ambiguous;
    if (e.missing === true || !Array.isArray(list) || list.map(String).includes(String(e.code))) return notThere(deps, target);
    throw new Failed(classify(e.code, profile.classify));
  }
}

// "not there" only with a readable parent; else refused-rights.
async function notThere(deps, target) {
  let readable = false;
  try { readable = (await deps.port.parent(target)) === true; } catch { readable = false; }
  if (readable) return { there: false };
  throw new Failed("refused-rights");
}

const markerOf = (k) => `<!-- publisher-key: ${k} -->`;

async function chainOf(key, deps) {
  const keys = [key];
  for (let k = await deps.upstreamOf(key); k !== null && k !== undefined && !keys.includes(k); k = await deps.upstreamOf(k)) keys.push(k);
  return keys;
}

/**
 * look(input, deps) → Promise of {state, code, address, sha256, keys, seen}.
 */
export async function look({ operation, target, key, group, expected = {}, frozen, profile }, deps) {
  const g = group ?? profile.pair.group;
  const answer = { state: null, code: null, address: null, sha256: null, keys: [key], seen: [] };
  const done = (state, more = {}) => ({ ...answer, ...more, state });
  try {
    const keys = await chainOf(key, deps); // the chain for every group
    answer.keys = keys;
    if (g === "G1") {
      if (operation === "merge") {
        const r = await read(deps, profile, target, () => deps.port.pull(target));
        if (deps.port.pulls) { const o = await read(deps, profile, target, () => deps.port.pulls(target)); if (o.there) { if (!Array.isArray(o.value)) contract(); answer.seen = o.value; } }
        if (!r.there) return done("other");
        const p = r.value;
        if (!p || !["open", "closed", "merged"].includes(p.state) || !SHA.test(p.head ?? "")) contract();
        if (p.state === "open" && p.head === expected.head) return done("before");
        if (p.state === "merged" && (p.merged_head ?? p.head) === expected.head) return done("equal");
        return done("other");
      }
      const kind = operation === "push-tag" ? "tag" : "branch";
      let r = await read(deps, profile, target, () => deps.port.ref(target, kind));
      if (r.there && r.value === null) r = await notThere(deps, target); // a null from ref is ambiguous too
      const live = r.there ? r.value : null;
      if (live !== null && !SHA.test(live ?? "")) contract();
      const ours = kind === "tag" ? (frozen.frozen_tag_object ?? frozen.frozen_head) : frozen.frozen_head;
      if (live === ours && live !== null) return done("equal"); // `equal` is asked before `before`
      if (live === (expected.before_head ?? null)) return done("before");
      return done("other");
    }

    const times = [];
    for (const k of keys) { const t = await deps.firstClaim(k); if (Number.isFinite(t)) times.push(t); }
    const earliest = times.length ? Math.min(...times) : null;

    if (g === "G2") {
      const r = await read(deps, profile, target, () => deps.port.value(target));
      if (!r.there) return done("absent");
      if (!r.value || typeof r.value.text !== "string") contract();
      const s = sha(r.value.text);
      let state = s === frozen.frozen_sha256 ? "equal" : s === expected.before_sha256 ? "before" : "other"; // `equal` is asked before `before`
      if (deps.port.history) {
        let h;
        try { h = await read(deps, profile, target, () => deps.port.history(target)); }
        catch (e) { if (e instanceof Failed && state === "other") return done("other", { sha256: s }); throw e; } // another value is already known, so `other` stands
        if (h.there && h.value === null) return done(state === "other" ? "other" : "no-history", { sha256: s }); // `other` stops anyway
        if (h.there && h.value !== undefined) {
          if (!Array.isArray(h.value)) contract();
          const after = h.value.filter((e) => earliest === null || e.at > earliest);
          const setAt = after.filter((e) => e.event === "set").map((e) => e.at);
          if (setAt.some((t) => after.some((e) => e.event === "removed" && e.at > t))) state = "other";
        }
      }
      return done(state, { sha256: s });
    }

    if (g === "G3") {
      const limit = earliest === null ? null : earliest - FIVE_MINUTES;
      const markers = new Set(keys.map(markerOf));
      const found = [], addresses = new Set();
      let readCount = 0, page = null, ended = false;
      while (!ended) {
        const r = await read(deps, profile, target, () => deps.port.list(target, page));
        if (!r.there) { if (page === null) return done("absent"); contract(); } // only the first page
        const v = r.value;
        if (!v || !Array.isArray(v.entries)) contract();
        if (!Object.prototype.hasOwnProperty.call(v, "next")) contract(); // Only `next: null` says it is the last page.
        for (const e of v.entries) {
          if (!e || (e.body !== null && typeof e.body !== "string") || !Number.isFinite(e.created_at)) contract();
          if (typeof e.address !== "string" || e.address.trim() === "") contract(); // an entry without an address is not in its form
          if (limit !== null && e.created_at < limit) { ended = true; break; }
          if (addresses.has(e.address)) continue; // the same entry on two pages is one
          addresses.add(e.address);
          readCount++;
          if (e.body !== null && e.body.split("\n").some((line) => markers.has(line))) found.push(e);
          if (readCount >= profile.look_max && v.next !== null) return done("failed", { code: "window-exceeded" }); // never on the last page
        }
        if (v.next === null) ended = true; else page = v.next;
      }
      if (found.length > 1) return done("ambiguous");
      if (found.length === 1) return done("equal", { address: found[0].address, sha256: sha(found[0].body) });
      return done("absent");
    }
    return done("failed", { code: "contract-changed" });
  } catch (e) {
    if (e instanceof Failed) return done("failed", { code: e.failed });
    throw e;
  }
}
