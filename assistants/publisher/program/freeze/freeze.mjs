// Freeze a request against its profile and the files supplied by the caller.

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

export const sha = (text) => createHash("sha256").update(text).digest("hex");

// Canonical JSON without blanks, names sorted, absent and null fields left out. Lists keep their order.
export const canonical = (v) => Array.isArray(v) ? `[${v.map(canonical).join(",")}]`
  : v && typeof v === "object" ? `{${Object.keys(v).filter((k) => v[k] !== undefined && v[k] !== null).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(",")}}`
  : JSON.stringify(v);

export const keyOf = ({ request_id, operation, target }) => sha(`${request_id}\n${operation}\n${canonical(target)}`);
export const frozenSum = (parts) => parts.length === 1 ? parts[0].sha256 : sha(parts.map((p) => `${p.name}:${p.sha256}`).join("\n"));
export const markerLine = (key) => `<!-- publisher-key: ${key} -->`;

const FIELDS = ["request_id", "operation", "target", "content", "authorising", "origin", "expected", "expected_sender", "upstream_key", "proving"];
const PUSHES = ["push-branch", "push-tag"];
const HEX40 = /^[0-9a-f]{40}$/;
const blank = (v) => typeof v !== "string" || v.trim() === "";
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

// Thrown before anything is saved, since a request without its form cannot be saved.
function checkInput(input) {
  if (!isObj(input)) throw new Error("freeze: the input is not an object");
  for (const k of Object.keys(input)) if (!FIELDS.includes(k)) throw new Error(`freeze: the field ${k} is not in the interface`);
  if (blank(input.request_id)) throw new Error("freeze: request_id is empty");
  if (blank(input.operation)) throw new Error("freeze: operation is blank");
  if (!isObj(input.target) || blank(input.target.platform) || blank(input.target.place)) throw new Error("freeze: target needs platform and place");
  for (const k of Object.keys(input.target)) if (!["platform", "place", "object"].includes(k)) throw new Error(`freeze: the field target.${k} is not in the interface`);
  if (!Array.isArray(input.content) || input.content.length === 0) throw new Error("freeze: content is empty");
  const names = new Set();
  for (const p of input.content) {
    if (!isObj(p) || blank(p.name) || blank(p.path) || typeof p.sha256 !== "string" || !/^[0-9a-f]{64}$/.test(p.sha256)) throw new Error("freeze: a part needs name, path and sha256");
    for (const k of Object.keys(p)) if (!["name", "path", "sha256"].includes(k)) throw new Error(`freeze: the field ${k} of a part is not in the interface`);
    if (names.has(p.name)) throw new Error(`freeze: the part ${p.name} stands twice`);
    names.add(p.name);
  }
  // The types of the other fields; an optional field that is null is as if absent.
  if (!isObj(input.authorising)) throw new Error("freeze: authorising is not a record");
  if (!isObj(input.origin) || Object.values(input.origin).some((v) => v !== null && typeof v !== "string")) throw new Error("freeze: origin is not a record of texts or null");
  if (blank(input.expected_sender)) throw new Error("freeze: expected_sender is not a text");
  if (input.proving != null && typeof input.proving !== "boolean") throw new Error("freeze: proving is neither true nor false");
  if (input.expected != null && !isObj(input.expected)) throw new Error("freeze: expected is not a record");
  if (input.upstream_key != null && typeof input.upstream_key !== "string") throw new Error("freeze: upstream_key is not a text");
  // push-branch and push-tag both need expected.before_head and the part head.
  if (PUSHES.includes(input.operation) && !(isObj(input.expected) && "before_head" in input.expected)) {
    throw new Error("freeze: a push needs the field expected.before_head (null says the ref does not exist)");
  }
  if (PUSHES.includes(input.operation) && !names.has("head")) throw new Error("freeze: a push needs the part head");
  const kind = input.expected?.merge_kind;
  if (input.operation === "merge" && kind !== "rebase" && !(names.has("subject") && names.has("body"))) {
    throw new Error("freeze: a merge or squash needs the parts subject and body"); // thrown as a form error
  }
}

function need(deps, names) {
  for (const n of names) if (!deps || deps[n] === undefined) throw new Error(`freeze: deps.${n} is missing`);
}

// The texts that go to the gate as metadata: the values of origin, the authorising text, and every note.
function metadata(input) {
  const out = [];
  if (isObj(input.origin)) for (const [name, v] of Object.entries(input.origin)) if (v !== null && v !== undefined) out.push({ name: `origin.${name}`, text: String(v) });
  if (typeof input.authorising?.text === "string") out.push({ name: "authorising.text", text: input.authorising.text });
  return out;
}

// The exact marker line as the first or the last line of its part. A last empty line after a final newline is not a line.
function hasMarker(text, line, key) {
  const lines = text.split("\n");
  if (lines.length > 1 && lines[lines.length - 1] === "") lines.pop();
  const at = line === "first" ? lines[0] : lines[lines.length - 1];
  return at === markerLine(key);
}

const partText = (root, part) => readFileSync(join(root, part.path), "utf8");

/**
 * freeze(input, pair, deps)
 * input: WriteInput without `profile`. pair: what `profile` gives as `pair`.
 * deps: root, attachments {check(root, list)}, settings() → {...}, gate({content, target, settings}) → {status, code, receipt},
 *   requests {save(id, {sha256, input}) → "created"|"same"|"conflict", stopOf(id) → stop|null, keepStop(id, stop)}.
 * Gives {status: "frozen", key, frozen_sha256, parts, marker, frozen_head, frozen_tag_object, upstream_key}
 * or {status: "stopped", key, cause: {check: "freeze", code, output}}.
 */
// The gate codes that say the list of private terms was present. Any other code, or none, stops.
const LIST_PRESENT = ["clear"];

export function freeze(input, pair, deps) {
  need(deps, ["root", "attachments", "settings", "gate", "requests"]);
  checkInput(input);
  const key = keyOf(input);
  const stopped = (s) => ({ status: "stopped", key, cause: { check: "freeze", ...s } });
  const stop = (code, output) => { const s = { code, output }; deps.requests.keepStop(input.request_id, s); return stopped(s); };

  // The request is saved first; the sum leaves out only `origin`.
  const { origin, ...kept } = input;
  const saved = deps.requests.save(input.request_id, { sha256: sha(canonical(kept)), input });
  if (saved === "conflict") return stopped({ code: "request-conflict", output: `request ${input.request_id} is saved with other content` });
  if (saved === "same") {
    const earlier = deps.requests.stopOf(input.request_id);
    if (earlier) return stopped(earlier); // the same stop again, nothing checked anew
  } else if (saved !== "created") throw new Error(`freeze: requests.save answered ${saved}`);

  // The settings first; a missing answer never passes.
  const settings = deps.settings();
  if (!settings || typeof settings !== "object" || Array.isArray(settings) || typeof settings.terms_required !== "boolean") return stop("settings-unreadable", "the settings give no terms_required of true or false");

  // The metadata through the gate, like content.
  const meta = metadata(input);
  if (meta.length) {
    const g = deps.gate({ content: meta, target: input.target, settings });
    if (!g || g.status !== "clear") return stop("metadata-blocked", `the gate answered ${typeof g?.code === "string" ? g.code : "nothing"}`); // never the match itself
    // With terms_required, a clear counts only with a code that says the list is present.
    if (settings.terms_required && !LIST_PRESENT.includes(g.code)) return stop("metadata-blocked", `the gate said clear with ${typeof g.code === "string" && g.code !== "" ? g.code : "no code"}, which does not say the list is present`);
  }

  // Every file with exactly its sum, through the block `attachments`.
  const list = input.content.map((p) => ({ path: p.path, sha256: p.sha256 }));
  try { deps.attachments.check(deps.root, list); }
  catch (e) { return stop("sum-mismatch", String(e?.message ?? e)); }

  // The marker of a G3 pair.
  let marker = null;
  if (pair.group === "G3") {
    const place = pair.marker_place;
    const part = input.content.find((p) => p.name === place?.part);
    if (!part || !hasMarker(partText(deps.root, part), place.line, key)) return stop("marker-missing", `no marker line as the ${place?.line} line of ${place?.part}`);
    marker = markerLine(key);
  }

  // The commit of a push, and the tag object of a push tag (the parts `head` and `object`).
  let frozen_head = null, frozen_tag_object = null;
  if (PUSHES.includes(input.operation)) {
    const head = input.content.find((p) => p.name === "head");
    frozen_head = partText(deps.root, head).trim();
    if (!HEX40.test(frozen_head)) return stop("head-form", "the part head is no commit of 40 signs");
    if (input.operation === "push-tag") {
      const object = input.content.find((p) => p.name === "object");
      frozen_tag_object = object ? partText(deps.root, object).trim() : null;
      if (frozen_tag_object !== null && !HEX40.test(frozen_tag_object)) return stop("head-form", "the part object is no tag object of 40 signs");
      if (frozen_tag_object === frozen_head) frozen_tag_object = null; // a lightweight tag points at the commit itself
    }
  }

  const parts = input.content.map((p) => ({ name: p.name, path: p.path, sha256: p.sha256 }));
  return { status: "frozen", key, frozen_sha256: frozenSum(parts), parts, marker, frozen_head, frozen_tag_object, upstream_key: input.upstream_key ?? null };
}
