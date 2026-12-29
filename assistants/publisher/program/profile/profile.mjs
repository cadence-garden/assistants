// Read and validate the platform profile.

import { readFileSync, openSync, writeSync, fsyncSync, closeSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";

const PLAIN = /^[a-z0-9-]+$/;
const STATES = ["unproven", "proven", "usable-without-read-back"];
const GROUPS = ["G1", "G2", "G3"];
const NORMALISE = ["strip-one-final-LF", "CRLF-to-LF"];
const EQUAL_KINDS = ["text", "commit", "name", "value"];
const MERGE_KINDS = ["merge", "squash", "rebase"];
const WAY_KINDS = ["mcp", "api", "cli", "browser"];
const SOURCE_KINDS = ["official", "tool", "changelog", "trial"];
const WORDS = ["done", "already-exists", "refused-rights", "refused-check", "contract-changed", "no-answer", "unknown"];

// Names that look like the name of a secret.
const SECRET_PARTS = /token|secret|passw|api[_-]?key|private[_-]?key|credential|bearer|cookie|authoriz/i;
const SECRET_AUTH = /(^|[_-])auth($|[_-])/i;
export const secretName = (name) => SECRET_PARTS.test(name) || SECRET_AUTH.test(name);

class FormError extends Error {}
const fail = (where, what) => { throw new FormError(`${where}: ${what}`); };

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isStr = (v) => typeof v === "string" && v.trim().length > 0; // not empty, not only blanks

function fields(v, where, names) {
  if (!isObj(v)) fail(where, "is not an object");
  // An unknown field is named by its place, never by its name (the name may be a secret, or a word of the file).
  Object.keys(v).forEach((k, i) => { if (!names.includes(k)) fail(where, `field number ${i + 1} is not in the form`); });
  for (const k of names) if (!(k in v)) fail(where, `the field ${k} is missing`);
}
function list(v, where, each) {
  if (!Array.isArray(v)) fail(where, "is not a list");
  v.forEach((x, i) => each(x, `${where}[${i}]`));
}
const str = (v, where) => { if (!isStr(v)) fail(where, "is not a text"); };
const strOrNull = (v, where) => { if (v !== null) str(v, where); };
const oneOf = (v, where, allowed) => { if (!allowed.includes(v)) fail(where, `is not one of ${allowed.join(", ")}`); };
const posInt = (v, where) => { if (!Number.isInteger(v) || v <= 0) fail(where, "is not an integer > 0"); };
const bool = (v, where) => { if (typeof v !== "boolean") fail(where, "is not true or false"); };
const textOrNumber = (v, where) => { if (!(isStr(v) || (typeof v === "number" && Number.isFinite(v)))) fail(where, "is not a text or a number"); };
const name = (v, where) => { if (!isStr(v) || !PLAIN.test(v)) fail(where, "is not a plain name"); };

function regex(v, where) {
  str(v, where);
  try { new RegExp(v); } catch { fail(where, "is not a regular expression"); }
}
function identityOf(v, where) {
  if (v === "binding") return;
  fields(v, where, ["name", "email"]); str(v.name, `${where}.name`); str(v.email, `${where}.email`);
}

function checkPair(p, where) {
  fields(p, where, ["operation", "way", "state", "group", "marker_place", "readback", "normalise", "equal",
    "no_readback_source", "deletes", "merge_kinds", "proven_by", "retired", "source"]);
  str(p.operation, `${where}.operation`); str(p.way, `${where}.way`);
  oneOf(p.state, `${where}.state`, STATES); oneOf(p.group, `${where}.group`, GROUPS);
  if (p.marker_place !== null) {
    fields(p.marker_place, `${where}.marker_place`, ["part", "line"]);
    str(p.marker_place.part, `${where}.marker_place.part`); oneOf(p.marker_place.line, `${where}.marker_place.line`, ["first", "last"]);
  }
  strOrNull(p.readback, `${where}.readback`);
  list(p.normalise, `${where}.normalise`, (x, w) => oneOf(x, w, NORMALISE));
  list(p.equal, `${where}.equal`, (x, w) => { fields(x, w, ["part", "kind"]); str(x.part, `${w}.part`); oneOf(x.kind, `${w}.kind`, EQUAL_KINDS); });
  strOrNull(p.no_readback_source, `${where}.no_readback_source`);
  strOrNull(p.deletes, `${where}.deletes`);
  if (p.operation === "merge") {
    list(p.merge_kinds, `${where}.merge_kinds`, (x, w) => {
      fields(x, w, ["kind", "author", "committer", "source"]); oneOf(x.kind, `${w}.kind`, MERGE_KINDS);
      identityOf(x.author, `${w}.author`); identityOf(x.committer, `${w}.committer`); str(x.source, `${w}.source`);
    });
    if (p.merge_kinds.length === 0) fail(`${where}.merge_kinds`, "is empty for a merge pair");
    const kinds = p.merge_kinds.map((x) => x.kind);
    if (new Set(kinds).size !== kinds.length) fail(`${where}.merge_kinds`, "names one kind twice");
  } else if (p.merge_kinds !== null) fail(`${where}.merge_kinds`, "is not null for a pair that is not merge");
  strOrNull(p.proven_by, `${where}.proven_by`);
  if (p.retired !== null) { fields(p.retired, `${where}.retired`, ["reason", "at"]); str(p.retired.reason, `${where}.retired.reason`); str(p.retired.at, `${where}.retired.at`); }
  str(p.source, `${where}.source`);
  // A G3 pair needs a place for its marker; a pair with read-back needs a part to compare.
  if (p.group === "G3" && p.marker_place === null) fail(`${where}.marker_place`, "is missing for a G3 pair");
  if (p.readback !== null && p.equal.length === 0) fail(`${where}.equal`, "names no part for a pair with read-back");
}

function noSecretNames(v, where) {
  if (Array.isArray(v)) v.forEach((x, i) => noSecretNames(x, `${where}[${i}]`));
  else if (isObj(v)) Object.entries(v).forEach(([k, x], i) => {
    if (secretName(k)) fail(where, `field number ${i + 1} is named like a secret`); // by its place only
    noSecretNames(x, `${where}.${k}`); // the names on the way are names of the form, checked by `fields` before
  });
}

// The complete form of a profile.
export function checkForm(f, platform) {
  fields(f, "profile", ["platform", "environment", "version_seen", "format_seen", "access_from", "call_timeout_s",
    "no_answer_patterns", "look_max", "classify", "ways", "pairs", "limits", "sources", "ways_compared", "instruction", "declined"]);
  name(f.platform, "profile.platform");
  if (f.platform !== platform) fail("profile.platform", "is not the platform asked for");
  str(f.environment, "profile.environment"); strOrNull(f.version_seen, "profile.version_seen");
  str(f.format_seen, "profile.format_seen"); str(f.access_from, "profile.access_from");
  posInt(f.call_timeout_s, "profile.call_timeout_s");
  list(f.no_answer_patterns, "profile.no_answer_patterns", regex);
  posInt(f.look_max, "profile.look_max");
  list(f.classify, "profile.classify", (x, w) => { fields(x, w, ["code", "word", "source"]); str(x.code, `${w}.code`); oneOf(x.word, `${w}.word`, WORDS); str(x.source, `${w}.source`); });
  list(f.ways, "profile.ways", (x, w) => { fields(x, w, ["id", "kind", "available", "source"]); str(x.id, `${w}.id`); oneOf(x.kind, `${w}.kind`, WAY_KINDS); bool(x.available, `${w}.available`); str(x.source, `${w}.source`); });
  list(f.pairs, "profile.pairs", checkPair);
  list(f.limits, "profile.limits", (x, w) => { fields(x, w, ["what", "value", "source"]); str(x.what, `${w}.what`); textOrNumber(x.value, `${w}.value`); str(x.source, `${w}.source`); });
  list(f.sources, "profile.sources", (x, w) => { fields(x, w, ["ref", "kind", "date", "version"]); str(x.ref, `${w}.ref`); oneOf(x.kind, `${w}.kind`, SOURCE_KINDS); str(x.date, `${w}.date`); strOrNull(x.version, `${w}.version`); });
  const compared = ["operation", "way", "offers", "finds_marker", "reads_back", "group", "identity", "limits", "rights", "official", "proven", "picked", "reason"];
  const yesNo = ["official", "proven", "picked", "finds_marker", "reads_back"];
  list(f.ways_compared, "profile.ways_compared", (x, w) => { fields(x, w, compared);
    for (const k of compared) if (k === "reason") strOrNull(x[k], `${w}.${k}`); else if (yesNo.includes(k)) bool(x[k], `${w}.${k}`); else str(x[k], `${w}.${k}`); });
  if (f.instruction !== `${platform}.md`) fail("profile.instruction", `is not ${platform}.md`);
  list(f.declined, "profile.declined", (x, w) => { fields(x, w, ["way", "catalogue_version", "gain", "rights", "at"]); for (const k of ["way", "catalogue_version", "gain", "rights", "at"]) str(x[k], `${w}.${k}`); });
  noSecretNames(f, "profile");
}

const stopped = (code, output) => ({ status: "stopped", cause: { check: "profile", code, output } });

function need(deps, names) {
  for (const n of names) if (!deps || deps[n] === undefined) throw new Error(`profile: deps.${n} is missing`);
}

const fileOf = (root, platform) => join(root, ".cadence", "publisher", "profiles", `${platform}.json`);

// Reads and checks the whole file; gives {profile} or a stop.
function load(platform, deps) {
  if (typeof platform !== "string" || !PLAIN.test(platform)) return stopped("profile-missing", "the platform is not a plain name");
  let text;
  try { text = readFileSync(fileOf(deps.root, platform), "utf8"); }
  catch { return stopped("profile-missing", `no readable profile for ${platform}`); }
  let f;
  try { f = JSON.parse(text); } catch { return stopped("profile-form", "the profile is not JSON"); }
  try { checkForm(f, platform); }
  catch (e) { if (e instanceof FormError) return stopped("profile-form", e.message); throw e; }
  let scan = null;
  try { scan = deps.secretScan(f); } catch { scan = null; }
  if (!scan || scan.clean !== true) return stopped("profile-form", "secretScan could not clear the profile"); // never the hit itself
  return { profile: f };
}

function find(f, pair) {
  if (!isObj(pair) || !isStr(pair.operation) || !isStr(pair.way)) return { stop: stopped("pair-missing", "the pair asked for has no operation or way") };
  const all = f.pairs.filter((p) => p.operation === pair.operation && p.way === pair.way);
  if (all.length === 0) return { stop: stopped("pair-missing", `no pair ${pair.operation} via ${pair.way}`) };
  const live = all.filter((p) => p.retired === null); // retired pairs are left out of the count
  if (live.length > 1) return { stop: stopped("pair-ambiguous", `${live.length} pairs ${pair.operation} via ${pair.way}`) };
  const p = live[0] ?? all[0];
  return { p, index: f.pairs.indexOf(p) };
}

// Which pair counts, and whether an unproven one may be used.
function mayWrite(p, proving) {
  if (p.retired !== null) return false;
  if (p.state === "proven") return isStr(p.proven_by);
  if (p.state === "usable-without-read-back") return isStr(p.no_readback_source);
  if (p.state === "unproven") return proving === true;
  return false;
}

const copy = (v) => JSON.parse(JSON.stringify(v));

// Takes {platform, pair: {operation, way}, proving}; deps {root, secretScan}.
export function profile(input, deps) {
  need(deps, ["root", "secretScan"]);
  const { platform, pair, proving } = input ?? {};
  const loaded = load(platform, deps);
  if (loaded.status) return loaded;
  const f = loaded.profile;
  const found = find(f, pair);
  if (found.stop) return found.stop;
  const p = found.p;
  if (p.retired !== null) return stopped("pair-retired", `${p.operation} via ${p.way} is retired`);
  if (!mayWrite(p, proving)) return stopped("pair-unproven", `${p.operation} via ${p.way} is ${p.state} and may not write`);
  const { operation, source, ...given } = p;
  return {
    status: "ready",
    pair: copy(given),
    call_timeout_s: f.call_timeout_s,
    no_answer_patterns: copy(f.no_answer_patterns),
    look_max: f.look_max,
    classify: copy(f.classify),
  };
}

// deps {root, secretScan, trail: {proof(entry_id) → {kind, platform, operation, way, first_proof, state}|null}}.
export async function markProven(platform, pair, entry_id, deps) {
  need(deps, ["root", "secretScan", "trail"]);
  const loaded = load(platform, deps);
  if (loaded.status) return loaded;
  const f = loaded.profile;
  const found = find(f, pair);
  if (found.stop) return found.stop;
  const p = found.p;
  if (p.retired !== null) return stopped("pair-retired", `${p.operation} via ${p.way} is retired`);
  // `proven` counts only with its entry; `proven_by: null` is unproven and is never answered as proven.
  if (p.state === "proven" && isStr(p.proven_by) && p.proven_by === entry_id) return { status: "proven", proven_by: entry_id }; // the same answer as the first call
  if (p.state !== "unproven") return stopped("pair-unproven", `${p.operation} via ${p.way} is ${p.state}, not unproven`);
  // markProven waits for `trail.proof` of exactly this entry; a throw, a rejection or no answer is no proof.
  let e = null;
  if (isStr(entry_id)) { try { e = await deps.trail.proof(entry_id); } catch { e = null; } }
  if (!e || e.kind !== "verified" || e.first_proof !== true || e.state !== "completed" || e.platform !== platform || e.operation !== p.operation || e.way !== p.way) {
    return stopped("pair-unproven", "no verified first-proof entry for this platform and pair");
  }
  f.pairs[found.index] = { ...p, state: "proven", proven_by: entry_id };
  const file = fileOf(deps.root, platform);
  const temp = `${file}.${process.pid}.new`;
  const fd = openSync(temp, "w");
  try { writeSync(fd, JSON.stringify(f, null, 2) + "\n"); fsyncSync(fd); }
  catch (err) { closeSync(fd); rmSync(temp, { force: true }); throw err; }
  closeSync(fd);
  renameSync(temp, file);
  return { status: "proven", proven_by: entry_id };
}
