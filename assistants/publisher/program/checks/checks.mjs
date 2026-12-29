// Check the frozen request, profile, identity, authorization and remote state before a call.

import { readFileSync } from "node:fs";
import { join } from "node:path";

const canonical = (v) => Array.isArray(v) ? `[${v.map(canonical).join(",")}]`
  : v && typeof v === "object" ? `{${Object.keys(v).filter((k) => v[k] !== undefined && v[k] !== null).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(",")}}`
  : JSON.stringify(v);

const PUSHES = ["push-branch", "push-tag"];
const BUDGETED = ["push-branch", "push-tag", "merge"];
const LIST_CODES = ["no-list", "list-absent", "list-empty", "list-broken"];
// The gate codes that say the list of private terms is present: only `clear`.
const LIST_PRESENT = ["clear"];
// The parts that are on the list, each under its own name. A merge sends subject and body as one `merge-message`.
// `head` and `object` of a push are commits, no texts that go out; they still go to the gate.
const LISTED_PARTS = ["title", "body", "subject", "release", "head", "object"];
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isText = (v) => typeof v === "string";
const branchOf = (name) => String(name).replace(/^refs\/heads\//, "");
const BRANCH = /^(?!-)(?!.*\.\.)[A-Za-z0-9._\/-]+$/; // a branch name, never a description
// Refused path parts, name endings and size (5 MB).
const REFUSED_PARTS = ["__pycache__", ".pytest_cache", "node_modules", ".env"];
const REFUSED_ENDINGS = [".pyc", ".pyo", ".log", ".npmrc"];
const MAX_BYTES = 5 * 1024 * 1024;

class Red extends Error { constructor(check, code, output) { super(code); this.red = { check, code, output }; } }
const red = (check, code, output) => { throw new Red(check, code, output); };

// A deps call that throws or does not answer within deps_timeout_s is red.
async function ask(deps, check, name, call) {
  const limit = (deps.deps_timeout_s ?? 60) * 1000;
  let timer;
  try {
    return await Promise.race([Promise.resolve().then(call), new Promise((_, no) => { timer = setTimeout(() => no(new Error("timeout")), limit); })]);
  } catch (e) {
    if (e instanceof Red) throw e;
    red(check, "dep-failed", `${name}: ${e?.message === "timeout" ? "no answer in time" : "threw"}`);
  } finally { clearTimeout(timer); }
}

const same = (a, b) => canonical(a) === canonical(b);
const refusedPath = (path, size) => {
  const low = path.toLowerCase(), parts = low.split("/"); // without regard to capitals
  if (parts.some((p) => REFUSED_PARTS.includes(p))) return true;
  if (REFUSED_ENDINGS.some((end) => low.endsWith(end))) return true;
  return typeof size === "number" && size > MAX_BYTES;
};

/**
 * checks({input, frozen, pair, binding, claim}, deps) → Promise of
 * {status: "green", next: "call"|"readback", receipts} or {status: "stopped", cause: {check, code, output}}.
 * `check` in the cause is the number of the check, C1 to C8, as named in the comments below.
 */
export async function checks({ input, frozen, pair, binding, claim }, deps) {
  const receipts = {};
  const op = input.operation, target = input.target;
  try {
    // C1. Settings, read once, equal to those of the claim line.
    let settings;
    try { settings = await ask(deps, "C1", "settings", () => deps.settings()); }
    catch (e) { if (e instanceof Red) red("C1", "settings-unreadable", e.red.output); throw e; }
    if (!settings || typeof settings !== "object") red("C1", "settings-unreadable", "no settings");
    if (typeof settings.terms_required !== "boolean") red("C1", "settings-unreadable", "the settings do not say whether the list is required");
    if (!same(settings, claim?.settings)) red("C1", "settings-changed", "the settings differ from those of the claim line");
    receipts.C1 = settings;

    // C2, C2.1, C2.2. The gate over every part, and for a push over every carried commit.
    // Each part still has its frozen sum.
    try { deps.attachments.check(deps.root, frozen.parts.map((p) => ({ path: p.path, sha256: p.sha256 }))); }
    catch { red("C2", "sum-mismatch", "a part no longer has its frozen sum"); }
    // Every part must be on the list; another one stops before anything is sent.
    for (const p of frozen.parts) if (!LISTED_PARTS.includes(p.name)) red("C2", "unlisted-text", `a part that is on no list: ${p.name}`);
    const textOf = (p) => readFileSync(join(deps.root, p.path), "utf8");
    const content = [];
    const messages = [];
    const binary = [];
    if (op === "merge") {
      // The merge message, subject and body as one text, as git makes it.
      const subject = frozen.parts.find((p) => p.name === "subject"), body = frozen.parts.find((p) => p.name === "body");
      if (subject || body) {
        const s = subject ? textOf(subject) : "", b = body ? textOf(body) : "";
        const text = subject && body ? `${s}\n\n${b}` : subject ? s : b;
        content.push({ name: "merge-message", text });
        messages.push({ sha: "merge-message", message: text });
      }
      for (const p of frozen.parts) if (p.name !== "subject" && p.name !== "body") content.push({ name: p.name, text: textOf(p) });
    } else for (const p of frozen.parts) content.push({ name: p.name, text: textOf(p) });
    if (PUSHES.includes(op)) {
      // The name of the branch or the tag goes out too.
      const m = /^(branch|tag) (.+)$/.exec(target?.object ?? "");
      if (!m) red("C2", "dep-failed", "target.object: no branch or tag name");
      const refName = m[2];
      content.push({ name: `ref:${refName}`, text: refName });
      const shas = await ask(deps, "C2", "git.pushed", () => deps.git.pushed(frozen.frozen_head));
      if (!Array.isArray(shas) || shas.some((s) => !isText(s) || s === "")) red("C2", "dep-failed", "git.pushed: not a list of commits");
      for (const sha of shas) {
        const c = await ask(deps, "C2", "git.commit", () => deps.git.commit(sha));
        if (!isObj(c) || !isText(c.message) || !Array.isArray(c.files) || c.files.some((f) => !isObj(f) || !isText(f.path))) red("C2", "dep-failed", "git.commit: not in its form");
        messages.push({ sha, message: c.message });
        content.push({ name: `commit:${sha}`, text: c.message });
        for (const file of c.files) {
          content.push({ name: `path:${sha}:${file.path}`, text: file.path }); // every path goes to the gate
          if (file.deleted) continue; // no text, not refused
          if (refusedPath(file.path, file.size)) red("C2.1", "path-refused", file.path);
          if (file.binary) { binary.push(file.path); continue; }
          const text = await ask(deps, "C2", "git.text", () => deps.git.text(sha, file.path));
          if (!isText(text)) red("C2", "dep-failed", "git.text: no text");
          content.push({ name: `file:${sha}:${file.path}`, text });
        }
      }
      // The message of an annotated tag goes to the gate and to C3. A lightweight tag has none.
      if (op === "push-tag" && frozen.frozen_tag_object !== null && frozen.frozen_tag_object !== undefined) {
        const tm = await ask(deps, "C2", "git.tagMessage", () => deps.git.tagMessage(frozen.frozen_tag_object));
        if (!isText(tm)) red("C2", "dep-failed", "git.tagMessage: no text");
        content.push({ name: `tag:${refName}`, text: tm });
        messages.push({ sha: `tag:${refName}`, message: tm });
      }
    }
    const g = await ask(deps, "C2", "gate", () => deps.gate({ content, target, settings }));
    if (!isObj(g) || !["clear", "blocked"].includes(g.status)) red("C2", "dep-failed", "gate: an unknown answer");
    if (g.status !== "clear") red("C2", isText(g.code) && g.code !== "" ? g.code : "blocked", `the gate answered ${isText(g.code) && g.code !== "" ? g.code : "nothing"}`);
    if (settings.terms_required && LIST_CODES.includes(g.code)) red("C2", g.code, `the list is required, the gate answered ${g.code}`);
    if (settings.terms_required && !LIST_PRESENT.includes(g.code)) red("C2", "list-unstated", "the list is required, and the gate's clear does not say it is present"); // a clear without the list is not enough
    receipts.C2 = { code: g.code, receipt: g.receipt, binary };

    // C3. Identity: no trailer in any message (each read whole), then the identity check.
    for (const m of messages) {
      const t = await ask(deps, "C3", "git.trailers", () => deps.git.trailers(m.message));
      if (!isText(t)) red("C3", "dep-failed", "git.trailers: no text");
      if (t.trim() !== "") red("C3", "trailer-found", m.sha);
    }
    const seen = await ask(deps, "C3", "port.identity", () => deps.port.identity());
    if (!isObj(seen)) red("C3", "dep-failed", "port.identity: no answer");
    const id = await ask(deps, "C3", "identity", () => deps.identity({ binding, messages: messages.map((m) => m.message), seen }));
    if (!id || typeof id.ok !== "boolean") red("C3", "dep-failed", "identity: an unknown answer");
    if (id.ok !== true) red("C3", id.code ?? "identity", "the identity check refused");
    receipts.C3 = id;
    // C3.1. Directly before the call, the identity is still that of the binding.
    const now = await ask(deps, "C3.1", "port.identity", () => deps.port.identity());
    if (!now || now.name !== binding.name || now.account !== binding.account) red("C3.1", "identity-switched", "the way now sees another identity");

    // C4. Authority, read at its source now; fields first, else the injected judge.
    const a = input.authorising ?? {};
    const src = await ask(deps, "C4", "source", () => deps.source(a.source));
    if (!isObj(src)) red("C4", "authority", "no source");
    if (src.sender !== input.expected_sender) red("C4", "authority", "other sender");
    if (src.withdrawn !== true && src.withdrawn !== false) red("C4", "authority", "withdrawn unclear"); // unclear never passes
    if (src.withdrawn === true) red("C4", "authority", "withdrawn");
    const proof = PUSHES.includes(op) ? { head: frozen.frozen_head } : op === "merge" ? { head: input.expected?.head } : { sha256: frozen.frozen_sha256 };
    const f = src.fields; // only the fields read now at the source count
    const proofName = Object.keys(proof)[0];
    if (f && f.target && f.operation && f[proofName]) {
      if (!same(f.target, target) || f.operation !== op || f[proofName] !== proof[proofName]) red("C4", "authority", "fields differ");
      receipts.C4 = { route: "fields" };
    } else {
      const j = await ask(deps, "C4", "judge", () => deps.judge({ text: src.text, target, operation: op, proof }));
      if (!isObj(j) || !isText(j.answer) || j.answer === "") red("C4", "dep-failed", "judge: no answer in its form");
      if (j.answer !== "covers") red("C4", "authority", `${j.answer}: ${isText(j.quote) ? j.quote : ""}`);
      receipts.C4 = { route: "text", quote: j.quote };
    }

    // C5. CI on the exact commit, for a merge and a push tag.
    if (op === "merge" || op === "push-tag") {
      const head = op === "merge" ? input.expected?.head : frozen.frozen_head;
      const word = await ask(deps, "C5", "ci", () => deps.ci(target, head));
      if (word === "none-stated") {
        const ci = binding.ci;
        const line = ci?.value === "none" && ci.source ? await ask(deps, "C5", "readLine", () => deps.readLine(ci.source.ref, ci.source.line)) : null;
        if (line !== `no CI: ${target.place}`) red("C5", "ci-none-stated", "the binding has no line saying there is no CI");
      } else if (word === "red") red("C5", "ci-red", head);
      else if (word !== "green") red("C5", "ci-unknown", `${head}: ${word}`);
      receipts.C5 = word;
    }

    // C6. Budget and runs, for a push and a merge.
    if (BUDGETED.includes(op)) {
      const b = await ask(deps, "C6", "budget", () => deps.budget(target));
      // A budget not in its form is unreadable; a readable one must give `left` as a number.
      if (!isObj(b) || typeof b.readable !== "boolean" || (b.readable && !Number.isFinite(b.left))) red("C6", "budget-unreadable", "the budget answer is not in its form");
      if (!b.readable && !Number.isInteger(binding.run_limit)) red("C6", "budget-unreadable", "no budget and no run_limit");
      if (b.readable) { if (!(b.left >= 1)) red("C6", "budget-empty", `left ${b.left}`); receipts.C6 = { left: b.left }; }
      if (Number.isInteger(binding.run_limit)) { // counts whenever it is set
        const limit = binding.run_limit;
        const count = await ask(deps, "C6", "runs", () => deps.runs(a.source, frozen.key));
        if (!Number.isInteger(count) || count < 0) red("C6", "dep-failed", "runs: not a whole number of 0 or more");
        if (count + 1 > limit) red("C6", "run-limit", `${count} runs under this source, limit ${limit}`);
        receipts.C6 = { ...receipts.C6, runs: count, limit };
      }
    }

    // C7. History, when the pair deletes something.
    if (op === "merge" && pair.deletes !== null && pair.deletes !== undefined) { // only a merge deletes a ref
      const kept = input.expected?.history_kept;
      // In a merge, `deletes` is a branch name; both are compared without `refs/heads/`.
      if (!isText(pair.deletes) || !BRANCH.test(pair.deletes)) red("C7", "history", "what is deleted is not a branch name");
      if (!isText(kept) || kept === "" || branchOf(kept) === branchOf(pair.deletes)) red("C7", "history", "no history_kept, or the same branch that is deleted");
      const ref = await ask(deps, "C7", "git.ref", () => deps.git.ref(kept));
      if (!isObj(ref) || typeof ref.exists !== "boolean" || (ref.exists && typeof ref.contains !== "function")) red("C7", "dep-failed", "git.ref: not in its form");
      const head = input.expected?.head ?? frozen.frozen_head;
      if (!ref.exists) red("C7", "history", `${kept} does not keep the head`);
      const has = await ask(deps, "C7", "git.ref.contains", () => ref.contains(head));
      if (typeof has !== "boolean") red("C7", "dep-failed", "git.ref.contains: not true or false");
      if (!has) red("C7", "history", `${kept} does not keep the head`);
      receipts.C7 = { kept };
    }

    // C7.1 and C7.2, for a merge.
    if (op === "merge") {
      if (!(binding.merge_kinds ?? []).includes(input.expected?.merge_kind)) red("C7.1", "merge-kind", String(input.expected?.merge_kind));
      const m = await ask(deps, "C7.2", "merge", () => deps.merge(target));
      if (!isObj(m) || typeof m.queue !== "boolean" || !Array.isArray(m.unresulted)) red("C7.2", "dep-failed", "merge: not in its form");
      if (m.queue === true || m.unresulted.length) red("C7.2", "merge-later", m?.queue ? "the base branch has a merge queue" : `no result yet: ${m.unresulted.join(", ")}`);
      receipts["C7.2"] = m;
    }

    // C8. The live state, last, directly before the call.
    const look = await ask(deps, "C8", "look", () => deps.look({ operation: op, target, key: frozen.key, group: pair.group, expected: input.expected, frozen }));
    if (!isObj(look) || !isText(look.state) || look.state === "") red("C8", "dep-failed", "look: no state");
    const state = look.state;
    const before = (pair.group === "G1" && state === "before") || (pair.group === "G2" && state === "before") || (pair.group === "G3" && state === "absent");
    receipts.C8 = look;
    if (state === "equal") return { status: "green", next: "readback", receipts };
    if (!before) red("C8", "live-state", look?.code ? `${state}: ${look.code}` : String(state));
    return { status: "green", next: "call", receipts };
  } catch (e) {
    if (e instanceof Red) return { status: "stopped", cause: e.red };
    throw e;
  }
}
