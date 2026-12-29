// Compare provider evidence against the frozen request.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const sha = (t) => createHash("sha256").update(t, "utf8").digest("hex");
const RULES = ["CRLF-to-LF", "strip-one-final-LF"]; // the closed list, in the order they are used
const markerOf = (k) => `<!-- publisher-key: ${k} -->`;
class Failed extends Error { constructor(code) { super(code); this.code = code; } }

// Only the rules the pair names, CRLF-to-LF always first.
function normalise(text, rules) {
  let t = text;
  if (rules.includes("CRLF-to-LF")) t = t.replace(/\r\n/g, "\n");
  if (rules.includes("strip-one-final-LF") && t.endsWith("\n")) t = t.slice(0, -1);
  return t;
}

// After those rules, one exact marker line of a key of the chain, with its line end.
function unmark(text, keys) {
  const marks = new Set(keys.map(markerOf));
  const lines = text.split("\n");
  const at = lines.findIndex((l) => marks.has(l));
  if (at < 0) return text;
  lines.splice(at, 1);
  return lines.join("\n");
}

const same = (a, b) => {
  const x = a ?? null, y = b ?? null; // null and absent are the same
  if (x === null || y === null || typeof x !== "object" || typeof y !== "object") return x === y; // exactly and by type
  return JSON.stringify(x) === JSON.stringify(y);
};

function frozenText(root, frozen, name) {
  const part = (frozen.parts ?? []).find((p) => p.name === name);
  if (!part) return undefined;
  let text;
  try { text = readFileSync(join(root, part.path), "utf8"); } catch { throw new Failed("frozen-unreadable"); }
  if (typeof part.sha256 === "string" && sha(text) !== part.sha256) throw new Failed("frozen-changed"); // the frozen file changed since: no proof
  return text;
}

// What this write should show for a part.
function expectedOf(input, root, name, kind) {
  const { operation, frozen, expected = {} } = input;
  if (kind === "commit") return operation === "merge" ? expected.head ?? null : operation === "push-tag" ? frozen.frozen_tag_object ?? frozen.frozen_head ?? null : frozen.frozen_head ?? null;
  if (kind === "text") return frozenText(root, frozen, name);
  if (name in expected) return expected[name];
  const t = frozenText(root, frozen, name);
  if (t === undefined) return undefined;
  if (kind === "value") { try { return JSON.parse(t); } catch { throw new Failed("frozen-unreadable"); } } // a value is frozen as its JSON text
  return t.trim();
}

const person = (want, binding) => (want === "binding" ? binding : want);
const samePerson = (found, want) => !!found && !!want && typeof found.name === "string" && typeof found.email === "string"
  && found.name === want.name && found.email.toLowerCase() === String(want.email).toLowerCase();

/**
 * readback(input, deps) → Promise of {kind, status, code, parts, unread, address}.
 */
export async function readback(input, deps) {
  const { operation, address, key, pair = {}, binding, closed = false } = input;
  const first = input.first_of_run === true; // missing counts as false
  const keys = Array.isArray(input.keys) && input.keys.length ? input.keys : [key];
  let read_sha256 = null, normalised_by = [];
  const answer = (kind, status, code, parts = [], unread = []) => ({ kind, status, code, parts, unread, address: address ?? null, read_sha256: unread.length ? null : read_sha256, normalised_by });
  const failed = (code) => answer("failed", "in-doubt", code);
  const rules = pair.normalise ?? [];
  if (!Array.isArray(rules) || rules.some((r) => !RULES.includes(r))) return answer("failed", "stopped", "normalise-unknown");
  if (!Array.isArray(pair.equal)) return failed("contract-changed");
  if (!pair.equal.length) return answer("partial", "in-doubt", "nothing-to-compare"); // nothing to compare is never equal

  let read;
  try { read = await deps.port.read(operation, address); } catch (e) { return failed(e?.code != null ? String(e.code) : "no-answer"); }
  if (!read || typeof read !== "object" || !read.parts || typeof read.parts !== "object") return failed("contract-changed");

  try {
    const parts = [], unread = [], lines = [];
    for (const { part: name, kind } of pair.equal) {
      const want = expectedOf(input, deps.root, name, kind);
      if (want === undefined) return failed("expected-missing"); // what to compare with is not known
      if (!(name in read.parts) || read.parts[name] === undefined) { unread.push(name); continue; } // unread, never equal
      const got = read.parts[name];
      lines.push(`${name}:${sha(kind === "value" || typeof got !== "string" ? JSON.stringify(got) : got)}`); // As read, before the rules and the marker; a value as its JSON text.
      if (kind === "text" && typeof got === "string") for (const r of RULES) if (rules.includes(r) && normalise(got, [r]) !== got && !normalised_by.includes(r)) normalised_by.push(r);
      if (kind === "text") {
        if (got === null) { unread.push(name); lines.pop(); continue; } // a null body is unread
        if (typeof got !== "string") return failed("contract-changed");
        const marked = (t) => normalise(t, rules).split("\n").some((l) => keys.map(markerOf).includes(l));
        const e = sha(unmark(normalise(want, rules), keys)), f = sha(unmark(normalise(got, rules), keys));
        // Our marker frozen but not shown means the next look would not find our object: it differs.
        if (marked(want) && !marked(got)) parts.push({ name, kind, expected: sha(normalise(want, rules)), found: sha(normalise(got, rules)), first: 0 });
        else if (e !== f) parts.push({ name, kind, expected: e, found: f, first: firstDifference(unmark(normalise(want, rules), keys), unmark(normalise(got, rules), keys)) });
      } else if (!same(want, got)) parts.push({ name, kind, expected: want ?? null, found: got ?? null });
    }

    read_sha256 = sha(lines.join("\n"));
    // Who made the merge.
    let identityUnread = false;
    if (operation === "merge") {
      const entry = Array.isArray(pair.merge_kinds) ? pair.merge_kinds.find((m) => m.kind === input.expected?.merge_kind) : undefined;
      if (!entry) return answer("failed", "stopped", "merge-kind-unknown"); // never passed over
      for (const who of ["author", "committer"]) {
        const want = person(entry[who], binding);
        if (read[who] === undefined || read[who] === null) { unread.push(who); identityUnread = true; continue; }
        if (!samePerson(read[who], want)) parts.push({ name: who, kind: "name", expected: want ?? null, found: read[who] });
      }
    }

    const shown = parts.map(({ first, ...p }) => p);
    if (parts.length) { // a difference wins over an unread part
      if (closed) return answer("differs", "stopped", "readback-differs", shown, unread); // closed: stopped wins over in-doubt
      if (first && parts.every((p) => p.kind === "text")) {
        for (const p of parts) { try { await deps.learn(key, { part: p.name, kind: p.kind, expected: p.expected, found: p.found, first_difference: p.first }); } catch { /* learning is no part of the answer */ } }
        return answer("differs", "in-doubt", "readback-differs", shown, unread);
      }
      return answer("differs", "stopped", "readback-differs", shown, unread);
    }
    if (unread.length) {
      const accepted = !closed && !identityUnread && typeof pair.no_readback_source === "string" && pair.no_readback_source.trim() !== "";
      return answer("partial", accepted ? "accepted-not-read-back" : "in-doubt", "readback-partial", [], unread);
    }
    return answer("equal", null, null); // `run` decides completed or already-done
  } catch (e) {
    if (e instanceof Failed) return failed(e.code);
    throw e;
  }
}

function firstDifference(a, b) {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) if (a[i] !== b[i]) return i;
  return n;
}
