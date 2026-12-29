// Command construction. The injected runner decides which calls are permitted.

import { readFileSync } from "node:fs";
import { resolve } from "node:path";

class WrongTarget extends Error {}
// The object must have its fixed form, else wrong-target.
const word = (object, kind) => { const m = new RegExp(`^${kind} (.+)$`).exec(object ?? ""); if (!m) throw new WrongTarget(kind); return m[1]; };
const number = (object, kind) => { const n = word(object, kind); if (!/^[1-9]\d*$/.test(n)) throw new WrongTarget(kind); return n; };
const refOf = (operation, target) => operation === "push-branch" ? `refs/heads/${word(target.object, "branch")}` : operation === "push-tag" ? `refs/tags/${word(target.object, "tag")}` : null;
const part = (frozen, name) => frozen.parts.find((p) => p.name === name);
// No command is built with an empty part. A push needs a frozen head of 40 small hex signs;
// a merge needs an expected head of 40 small hex signs and a merge kind that the profile names.
const HEX40 = /^[0-9a-f]{40}$/;
const MERGE_KINDS = ["merge", "squash", "rebase"];
const head40 = (v, what) => { if (typeof v !== "string" || !HEX40.test(v)) throw new WrongTarget(what); return v; };

/** The one command for an operation, without running it. */
export function command({ operation, target, frozen, expected = {} }, deps = {}) {
  const remote = deps.remote ?? "origin", root = deps.root ?? ".";
  if (!target || typeof target.place !== "string" || !/^[^/\s]+\/[^/\s]+$/.test(target.place)) throw new WrongTarget("place");
  const place = target.place, path = (name) => resolve(root, part(frozen, name).path), text = (name) => readFileSync(path(name), "utf8");
  switch (operation) {
    case "push-branch": return { program: "git", args: ["push", "--porcelain", remote, `${head40(frozen?.frozen_head, "frozen_head")}:${refOf(operation, target)}`] };
    case "push-tag": head40(frozen?.frozen_head, "frozen_head"); return { program: "git", args: ["push", "--porcelain", remote, refOf(operation, target)] };
    case "merge": {
      if (!expected || typeof expected !== "object") throw new WrongTarget("expected");
      head40(expected.head, "expected.head");
      if (!MERGE_KINDS.includes(expected.merge_kind)) throw new WrongTarget("merge_kind");
      const body = { sha: expected.head, merge_method: expected.merge_kind };
      if (expected.merge_kind !== "rebase") { body.commit_title = text("subject"); body.commit_message = text("body"); }
      return { program: "gh", args: ["api", "-X", "PUT", `repos/${place}/pulls/${number(target.object, "pull")}/merge`, "--input", "-"], stdin: JSON.stringify(body) };
    }
    case "comment": return { program: "gh", args: ["issue", "comment", number(target.object, "issue"), "--repo", place, "--body-file", path("body")] };
    case "issue": {
      if (target.object !== undefined && target.object !== null) throw new WrongTarget("issue");
      return { program: "gh", args: ["issue", "create", "--repo", place, "--title", text("title"), "--body-file", path("body")] }; // the title goes out exactly as it is
    }
    case "edit-body": {
      const pull = /^pull /.test(target.object ?? "");
      return { program: "gh", args: [pull ? "pr" : "issue", "edit", number(target.object, pull ? "pull" : "issue"), "--repo", place, "--body-file", path("body")] };
    }
    default: throw new WrongTarget(String(operation));
  }
}

const PUSH_CODES = { " ": "fast-forward", "*": "new", "+": "forced", "=": "up-to-date" };

// Exit 0.
function answered(operation, stdout, ref) {
  const bad = { kind: "answered", code: "contract-changed", address: null };
  if (operation === "push-branch" || operation === "push-tag") {
    const line = stdout.split(/\r?\n/).find((l) => /^[ *+=!-]\t[^\t]+\t/.test(l));
    if (!line) return bad;
    const [flag, refs] = line.split("\t");
    if (!(flag in PUSH_CODES)) return bad;
    const to = refs.split(":").pop();
    return to && to === ref ? { kind: "answered", code: PUSH_CODES[flag], address: to } : bad; // the line must name the ref we pushed
  }
  if (operation === "merge") {
    let body; try { body = JSON.parse(stdout); } catch { return bad; }
    if (!body || typeof body !== "object") return bad;
    if (body.merged === true) return typeof body.sha === "string" && HEX40.test(body.sha) ? { kind: "answered", code: "ok", address: body.sha } : bad; // merged: the address is the commit
    return { kind: "accepted-later", address: null }; // taken, but not merged yet
  }
  const url = stdout.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.startsWith("https://")).pop();
  return url ? { kind: "answered", code: "ok", address: url } : bad;
}

// A non-zero exit.
function refusedOr(operation, r, patterns) {
  const err = String(r.stderr ?? "");
  if (patterns.some((p) => new RegExp(p).test(err))) return { kind: "no-answer" };
  const http = /HTTP (\d{3})/.exec(err);
  if (http) { const s = Number(http[1]); return s >= 500 && s <= 599 ? { kind: "no-answer" } : { kind: "refused", code: String(s) }; }
  if (operation === "push-branch" || operation === "push-tag") {
    const m = /^!\t[^\t]+\t\[(?:remote )?rejected\] \(([^)]+)\)/m.exec(String(r.stdout ?? ""));
    if (m) return { kind: "refused", code: m[1] };
  }
  return { kind: "no-answer" };
}

/** call(input, deps) → Promise of {kind: "answered", code, address} | {kind: "refused", code} | {kind: "no-answer"} | {kind: "accepted-later", address}. */
export async function call(input, deps) {
  const { operation, frozen, profile } = input;
  // The sums once more, directly before the call, and before any part is read.
  try { deps.attachments.check(deps.root, frozen.parts.map((p) => ({ path: p.path, sha256: p.sha256 }))); }
  catch { return { kind: "refused", code: "sum-mismatch" }; }
  // A wrong target is refused before any call.
  let c;
  try { c = command(input, deps); } catch (e) { if (e instanceof WrongTarget) return { kind: "refused", code: "wrong-target" }; throw e; }
  const timeout_ms = (profile.call_timeout_s ?? 120) * 1000;
  if (operation === "push-tag") {
    let local;
    try { local = await deps.run("git", ["rev-parse", `refs/tags/${word(input.target.object, "tag")}`], { timeout_ms }); } catch { return { kind: "refused", code: "tag-moved" }; }
    if (local?.status !== 0 || String(local.stdout ?? "").trim() !== (frozen.frozen_tag_object ?? frozen.frozen_head)) return { kind: "refused", code: "tag-moved" };
  }
  let r;
  try { r = await deps.run(c.program, c.args, c.stdin === undefined ? { timeout_ms } : { timeout_ms, stdin: c.stdin }); } // once, never repeated here
  catch { return { kind: "no-answer" }; } // whether it arrived is not known
  if (!r || r.timed_out) return { kind: "no-answer" };
  if (r.status === 0) return answered(operation, String(r.stdout ?? ""), refOf(operation, input.target));
  return refusedOr(operation, r, profile.no_answer_patterns ?? []);
}

/** Name and account as git and gh see them. */
export async function identity(deps) {
  // An error, a throw or an empty text throws; never an empty name.
  const one = async (program, args) => {
    const r = await deps.run(program, args, { timeout_ms: 30000 });
    const out = String(r?.stdout ?? "").trim();
    if (!r || r.timed_out || r.status !== 0 || !out) throw new Error(`identity: ${program} gave no name`);
    return out;
  };
  return { name: await one("git", ["config", "user.name"]), account: await one("gh", ["api", "user", "--jq", ".login"]) };
}
