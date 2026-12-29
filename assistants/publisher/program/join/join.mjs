// Verify unit and block digests before imports, then bind them to the supplied environment.
//
// env: { root, state (folder of join's own state), platform: { standIn: true, run(program, args), port },
//        chat: { standIn: true, send(route, text) }, questions: { standIn: true, ask(card) },
//        trailFile: { standIn: true, find, append, check }, contentGate({content}), secretScan(text),
//        settings(), terms() → list | null, source(request_id), judge(), git?, identity?,
//        binding, holder, alive(holder), now(), wait(ms), beatEvery_ms?, way?, first_of_run?, after_ms? }
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const UNITS = path.dirname(HERE);
const BLOCKS = path.resolve(UNITS, "..", "assistant-blocks");
const sha = (b) => createHash("sha256").update(b).digest("hex");
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const filled = (v) => typeof v === "string" && v.trim() !== "";
const stop = (code, detail) => Object.assign(new Error(detail ? `${code}: ${detail}` : code), { code, detail });
const OPEN = ["stopped", "in-doubt"];
const sumOf = (result) => sha(JSON.stringify(result));
const LOADED = new WeakSet(); // What `loadUnits()` gave in this process.

/** Every file `join` binds, with its pinned sum; all sums are checked before anything is imported. */
export async function loadUnits(list = JSON.parse(fs.readFileSync(path.join(HERE, "units.json"), "utf8"))) {
  if (!isObj(list) || !isObj(list.units) || !isObj(list.blocks)) throw stop("unit-changed", "the list of sums has not its form");
  const files = [];
  for (const [name, one] of Object.entries(list.units)) files.push({ name, full: path.resolve(UNITS, one?.file ?? ""), file: one?.file, sha256: one?.sha256 });
  for (const need of ["claim", "attachments", "store", "store-lock"]) if (!isObj(list.blocks[need])) throw stop("unit-changed", `${need}: no sum in the list`);
  for (const [name, one] of Object.entries(list.blocks)) files.push({ name, full: path.resolve(BLOCKS, one?.file ?? ""), file: one?.file, sha256: one?.sha256 });
  for (const f of files) {
    let got; try { got = sha(fs.readFileSync(f.full)); } catch { throw stop("unit-changed", `${f.file} cannot be read`); }
    if (got !== f.sha256) throw stop("unit-changed", f.file);
  }
  const out = {};
  LOADED.add(out);
  for (const name of Object.keys(list.units)) out[name] = await import(pathToFileURL(path.resolve(UNITS, list.units[name].file)));
  out.claims = (await import(pathToFileURL(path.resolve(BLOCKS, list.blocks.claim.file)))).claims;
  out.attachments = await import(pathToFileURL(path.resolve(BLOCKS, list.blocks.attachments.file)));
  return out;
}

// ---- The callback gate ----
const PATHS = [/\b[A-Za-z]:[\\/]/, /(^|[\s"'(=])\/(Users|home)\//, /\\\\[A-Za-z0-9._-]+\\/];
const MAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
/** gate(text) for `callback`: private terms, tokens, local paths and mail addresses, plain and JSON-escaped. */
export function callbackGate({ terms, settings, secretScan }) {
  return async (text) => {
    if (typeof text !== "string") return { clear: false, code: "no-text" };
    const forms = [text, text.replaceAll("\\\\", "\\")];
    let s; try { s = await settings(); } catch { s = null; }
    if (!isObj(s) || typeof s.terms_required !== "boolean") return { clear: false, code: "no-list" };
    let list; try { list = await terms(); } catch { list = null; }
    if (!Array.isArray(list)) { if (s.terms_required) return { clear: false, code: "no-list" }; list = []; }
    const low = forms.map((f) => f.toLowerCase());
    if (list.some((t) => typeof t === "string" && t.trim() && low.some((f) => f.includes(t.toLowerCase())))) return { clear: false, code: "private-term" };
    for (const f of forms) { let r; try { r = await secretScan(f); } catch { r = null; } if (!isObj(r) || r.clean !== true) return { clear: false, code: "token" }; }
    if (forms.some((f) => PATHS.some((p) => p.test(f)))) return { clear: false, code: "local-path" };
    if (forms.some((f) => MAIL.test(f))) return { clear: false, code: "mail-address" };
    return { clear: true };
  };
}

// ---- join's own state, kept across starts ----
export function stateOf(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const file = (n) => path.join(dir, n);
  const notes = [];
  const read = (n) => { // a folder that cannot be read throws; a bad line is skipped and named by its number
    let text; try { text = fs.readFileSync(file(n), "utf8"); } catch (e) { if (e.code === "ENOENT") return []; throw e; }
    const rows = [], bad = [];
    text.split("\n").forEach((l, i) => { if (!l.trim()) return; try { const v = JSON.parse(l); if (isObj(v)) rows.push(v); else bad.push(i + 1); } catch { bad.push(i + 1); } });
    if (bad.length) notes.push(`${n}: lines skipped, not readable: ${bad.join(", ")}`);
    return rows;
  };
  const add = (n, row) => fs.appendFileSync(file(n), JSON.stringify(row) + "\n");
  const finals = () => read("sent.jsonl").filter((r) => filled(r.receipt) && r.conflict !== true && r.early !== true && r.interim !== true);
  return {
    notes,
    // The request as `freeze` saved it, with its route; its frozen answer is added when `freeze` gave it.
    saved: (request_id) => read("requests.jsonl").filter((r) => r.request_id === request_id),
    keepSaved: (row) => add("requests.jsonl", row),
    requestOfKey: (key) => {
      const rows = read("requests.jsonl"), first = rows.find((r) => r.kind === "saved" && r.key === key);
      if (!first) return null;
      const frozen = rows.find((r) => r.kind === "frozen" && r.key === key && r.sha256 === first.sha256);
      return { ...first, frozen: frozen?.frozen ?? null };
    },
    routeOf: (request_id) => read("requests.jsonl").find((r) => r.kind === "saved" && r.request_id === request_id)?.route ?? null,
    keepSent: (row) => add("sent.jsonl", row),
    // The same stop before the claim, told already: the row of its first callback.
    toldStop: (stop, route) => { const rows = read("sent.jsonl").filter((r) => r.early === true && r.stop === stop && r.route === route && filled(r.receipt)); if (!rows.length) return null; return { receipt: rows[0].receipt, question_id: [...rows].reverse().find((r) => filled(r.question_id))?.question_id ?? null }; },
    sent: (request_id) => {
      const mine = read("sent.jsonl").filter((r) => r.request_id === request_id && r.conflict !== true && r.early !== true && filled(r.receipt));
      if (!mine.length) return null;
      const final = mine.filter((r) => r.interim !== true), last = (final.length ? final : mine).at(-1);
      return { receipt: last.receipt, question_id: [...mine].reverse().find((r) => filled(r.question_id))?.question_id ?? null, interim: final.length === 0 };
    },
    receipts: () => [...new Set(finals().filter((r) => filled(r.key)).map((r) => r.key))],
    // What is still owed, with its route; settled once its callback has a receipt, or its missing question an id.
    keepOwed: (result, route, owes) => add("unsent.jsonl", { of: sumOf(result), owes, route, result }),
    owed: () => {
      const sent = read("sent.jsonl"), out = [], seen = new Set();
      for (const row of read("unsent.jsonl")) {
        const { of, owes, result } = row;
        if (!isObj(result) || seen.has(of)) continue;
        seen.add(of);
        const conflict = result.cause?.code === "request-conflict";
        const byOf = sent.some((s) => s.of === of && (owes === "question" ? filled(s.question_id) : filled(s.receipt)));
        const byKey = owes === "callback" && !conflict && filled(result.key) && sent.some((s) => s.key === result.key && filled(s.receipt) && s.conflict !== true && s.early !== true && s.interim !== true);
        if (!byOf && !byKey) out.push(row);
      }
      return out;
    },
    // The question of a conflict does not count for its key.
    keepQuestion: (key, id, conflict) => add("questions.jsonl", { key, id, conflict }),
    questionOf: (key) => read("questions.jsonl").filter((q) => q.key === key && q.conflict !== true).at(-1)?.id ?? null,
    // The switch is used once.
    keepUse: (request_id) => add("switch-used.jsonl", { request_id }),
    // A result held for want of a route is named in the notes of this start and of every later one.
    keepHeld: (result) => add("held.jsonl", { request_id: isObj(result) && filled(result.request_id) ? result.request_id : null, key: isObj(result) && filled(result.key) ? result.key : null }),
    held: () => read("held.jsonl"),
    used: (request_id) => read("switch-used.jsonl").some((u) => u.request_id === request_id),
    // `deps.record` keeps each stop.
    keepStop: (row) => add("stops.jsonl", row),
  };
}


// ---- The switch for exactly one real write ----
const SWITCH_FIELDS = ["repository", "object", "operation", "content_sha256", "request_id", "granted_by", "until"];
/** The switch file: every field present and filled, `until` a time not yet past. Missing or damaged: stopped. */
export function readSwitch(env) {
  const file = env.switchFile ?? path.join(env.root ?? "", ".cadence/publisher/join-real.json");
  let s; try { s = JSON.parse(fs.readFileSync(file, "utf8")); } catch { throw stop("stand-in-only", "no switch, or it cannot be read"); }
  if (!isObj(s) || Object.keys(s).sort().join() !== [...SWITCH_FIELDS].sort().join() || !SWITCH_FIELDS.every((k) => filled(s[k]))) throw stop("stand-in-only", "the switch has not its form");
  const end = Date.parse(s.until), now = Date.parse(env.now());
  if (!Number.isFinite(end) || !Number.isFinite(now) || now >= end) throw stop("stand-in-only", "the switch is past its time");
  if (!/^[0-9a-f]{64}$/.test(s.content_sha256)) throw stop("stand-in-only", "the switch has not its form");
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.test(s.until)) throw stop("stand-in-only", "the switch has not its form"); // an end with a time and a time zone
  return { ...s };
}
function switchRefuses(sw, order, env, st) {
  const now = Date.parse(env.now());
  if (!(now < Date.parse(sw.until))) return "the switch is past its time";
  if (!isObj(order) || !isObj(order.target) || !Array.isArray(order.content) || order.content.length !== 1) return "the order is not the one the switch names";
  const same = order.request_id === sw.request_id && order.operation === sw.operation && order.target.place === sw.repository && order.target.object === sw.object && order.content[0]?.sha256 === sw.content_sha256;
  if (!same) return "the order is not the one the switch names";
  if (st.used(sw.request_id)) return "the switch was used already";
  let k = null; try { k = keyOfOrder(order); } catch { k = null; }
  if (k !== sw.key) return "the order is not the one the switch names";
  return null;
}
let keyOfOrder = () => { throw new Error("no units"); };
const heldNote = (h) => `a result with no route of its own was held, and the Gardener asked: request ${h?.request_id ?? "unknown"}, key ${h?.key ?? "unknown"}`;
/**
 * makeJoin(env) → { start(), write(order, route), notes, deps }. `start` runs `resumeAll` once; `write` waits for it.
 */
export async function makeJoin(env, { units: given } = {}) {
  if (!isObj(env) || ["platform", "chat", "questions", "trailFile"].some((w) => !isObj(env[w]))) throw stop("stand-in-only", "the world is not complete");
  // All four stand-ins, or the one switch for exactly one real write. Chat and questions are always stand-ins.
  const real = env.platform.standIn !== true || env.trailFile.standIn !== true;
  if (env.chat.standIn !== true || env.questions.standIn !== true) throw stop("stand-in-only", "chat and questions stay stand-ins");
  const sw = real ? readSwitch(env) : null; // throws `stand-in-only` when missing, damaged or past its time
  if (given !== undefined && !LOADED.has(given)) throw stop("unit-changed", "units"); // only units whose sums were checked
  const U = given ?? (await loadUnits());
  keyOfOrder = (o) => U.freeze.keyOf(o);
  const callKey = (q) => (isObj(q?.frozen) && filled(q.frozen.key) ? q.frozen.key : null); // the key `freeze` gave this write
  if (sw) sw.key = U.freeze.keyOf({ request_id: sw.request_id, operation: sw.operation, target: { platform: "github", place: sw.repository, object: sw.object } }); // GitHub only
  const { profile: P, freeze: F, checks: C, look: L, call: K, readback: R, trail: T, run: RUN, resume: RES, callback: CB } = U;
  const st = stateOf(env.state);
  const block = U.claims({ dir: path.join(env.state, "claims"), alive: env.alive, now: env.now, after: env.after_ms ?? 300000 });
  const port = { identity: async () => K.identity({ run: env.platform.run }), ...env.platform.port };
  const gate = callbackGate({ terms: env.terms, settings: env.settings, secretScan: env.secretScan });
  const identity = env.identity ?? (async ({ seen }) => ({ ok: isObj(seen) && isObj(env.binding) && seen.account === env.binding.account, code: "identity" }));
  const here = new AsyncLocalStorage(); // the write in hand: its route, and whether `freeze` saved this order
  const pr = (i) => P.profile({ platform: i.target?.platform, pair: { operation: i.operation, way: env.way ?? "gh" }, proving: i.proving }, { root: env.root, secretScan: env.secretScan });

  // `freeze` and `checks` read the settings without waiting; they get the reading made last.
  let settingsSeen = null;
  const readSettings = async () => { const s = await env.settings(); settingsSeen = s; return s; };
  const settingsNow = () => settingsSeen;

  // The request store of `freeze`. The route is kept in the same record, when `save` answers `created`.
  const requests = {
    save: (id, r) => {
      const rows = st.saved(id).filter((x) => x.kind === "saved");
      if (!rows.length) {
        const w = here.getStore();
        if (!w || !filled(w.route)) throw new Error("the route of this order cannot be kept"); // stops before the claim
        st.keepSaved({ kind: "saved", request_id: id, key: F.keyOf(r.input), sha256: r.sha256, input: r.input, route: w.route });
        w.saved = true;
        return "created";
      }
      return rows[0].sha256 === r.sha256 ? "same" : "conflict";
    },
    stopOf: (id) => st.saved(id).find((x) => x.kind === "stop")?.stop ?? null,
    keepStop: (id, s) => { if (!st.saved(id).some((x) => x.kind === "stop")) st.keepSaved({ kind: "stop", request_id: id, stop: s }); },
  };
  const freezeNow = (i) => F.freeze(i, pr(i).pair, { root: env.root, attachments: U.attachments, settings: settingsNow, gate: env.contentGate, requests });
  const freeze = async (i) => {
    const out = freezeNow(i);
    const w = here.getStore();
    let key = null; try { key = F.keyOf(i); } catch { key = null; }
    const s = w?.saved && key ? st.requestOfKey(key) : null;
    if (s && !s.frozen && isObj(out)) st.keepSaved({ kind: "frozen", request_id: s.request_id, key: s.key, sha256: s.sha256, frozen: out });
    return out;
  };
  const orderOf = (key) => st.requestOfKey(key)?.input ?? null;

  // The route of a result.
  const routeFor = (result) => {
    const w = here.getStore(), id = isObj(result) && filled(result.request_id) ? result.request_id : null;
    const conflict = result?.cause?.code === "request-conflict";
    const mine = w && (!id || id === w.request_id);
    // A request kept before keeps its route, also when it comes again on another one; else the route in hand.
    if (mine && (conflict || (!w.saved && !(id && st.routeOf(id))))) return { route: w.route, conflict };
    const kept = id && !conflict ? st.routeOf(id) : null;
    return { route: kept ?? (mine ? w.route : null), conflict };
  };

  // The one `callback`, bound to the route and to join's state.
  const callback = async (result, given = null) => {
    const { route, conflict } = given ?? routeFor(result);
    const final = isObj(result) && result.final !== false;
    if (!filled(route)) { // `callback` holds it and asks the question; it is named here, not kept as owed
      st.keepHeld(result);
      st.notes.push(heldNote({ request_id: result?.request_id ?? null, key: result?.key ?? null }));
      return CB.callback(result, null, { gate, send: (r, text) => env.chat.send(r, text), sent: (id) => st.sent(id),
        question: async (card) => { const q = await env.questions.ask(card); if (isObj(q) && filled(q.id)) st.keepQuestion(result?.key ?? null, q.id, conflict); return q; } });
    }
    // A stop with no claim line of its key is kept apart from `sent` and `receipts`, like a conflict;
    // the same stop again, nothing changed, is not told twice. A claim line that cannot be read counts as none.
    let early = false;
    if (final && result.status === "stopped") { if (!filled(result.key)) early = true; else { try { const l = await block.lines(result.key); early = !Array.isArray(l) || l.length === 0; } catch { early = true; } } }
    const stopId = early ? sha(JSON.stringify([result.request_id ?? null, result.key ?? null, result.status, result.cause?.check ?? null, result.cause?.code ?? null])) : null;
    // Only on the same route, and never for a result without request_id or for a conflict.
    // Told and asked: nothing more. Told, but its question has no id: only the question is asked.
    let told = null;
    if (early && filled(result.request_id) && !conflict) {
      told = st.toldStop(stopId, route);
      if (told && filled(told.question_id)) return { sent: false, receipt: told.receipt, redacted: false, question_id: told.question_id, held: false, notes: ["this stop was told already"] };
    }
    const c = await CB.callback(result, route, {
      gate, send: (r, text) => env.chat.send(r, text), sent: (id) => (told ? { receipt: told.receipt, question_id: null, interim: false } : st.sent(id)),
      question: async (card) => { const q = await env.questions.ask(card); if (isObj(q) && filled(q.id)) st.keepQuestion(result?.key ?? null, q.id, conflict); return q; },
    });
    const row = { request_id: result?.request_id ?? null, key: result?.key ?? null, receipt: filled(c.receipt) ? c.receipt : null, question_id: c.question_id ?? null, interim: !final, conflict, early, stop: stopId, route, of: sumOf(result) };
    if (c.sent || (row.receipt && row.question_id)) st.keepSent(row); // also a question asked later for a callback that went before
    if (final && !c.sent && !(row.receipt && !c.held)) st.keepOwed(result, route, "callback"); // not told yet
    else if (final && c.sent && OPEN.includes(result.status) && !filled(c.question_id)) st.keepOwed(result, route, "question"); // told, but its question is still missing
    return c;
  };

  const deps = {
    holder: env.holder, claim: block, now: env.now, wait: env.wait, beatEvery_ms: env.beatEvery_ms ?? 30000, way: env.way ?? "gh",
    first_of_run: env.first_of_run === true, binding: env.binding, settings: readSettings, alive: env.alive,
    profile: async (i) => pr(i), freeze, gapsBefore: async () => (await env.trailFile.check()).gaps,
    source: env.source, record: async (r) => st.keepStop(r),
    checks: (q) => C.checks(q, { root: env.root, attachments: U.attachments, settings: settingsNow, gate: env.contentGate, port, identity, git: env.git, source: env.source, judge: env.judge, look: lookIt }),
    look: (q) => lookIt(q),
    call: (q) => { if (sw && callKey(q) !== sw.key) throw new Error("the switch names another write"); return K.call({ ...q, profile: q.profile ?? pr(orderOf(q.key) ?? q.input ?? {}) }, { root: env.root, attachments: U.attachments, run: env.platform.run }); }, // only the write the switch names
    readback: (q) => R.readback(q, { root: env.root, port, learn: async () => {} }),
    trail: (q) => T.trail(q, { trail: env.trailFile, now: env.now }),
    // What was kept when this request was frozen; never frozen anew.
    request: async (k) => { const s = st.requestOfKey(k); if (!s || !isObj(s.input) || !isObj(s.frozen)) return undefined; return { input: s.input, frozen: s.frozen, profile: pr(s.input), keys: [k] }; },
    receipts: async () => st.receipts(),
    unsent: async () => st.owed().map((o) => o.result), // also one without a key, for the notes of `resume`
    questionOf: async (k) => st.questionOf(k),
    callback: (result) => { const kept = st.owed().find((o) => o.of === sumOf(result)); return callback(result, kept ? { route: kept.route, conflict: result?.cause?.code === "request-conflict" } : null); },
  };
  function lookIt(q) {
    return L.look({ ...q, profile: pr(orderOf(q.key) ?? q.input ?? {}) }, { port, upstreamOf: async () => null, firstClaim: async (k) => { const l = block.lines(k)[0]; return l ? Date.parse(l.at) : null; } });
  }
  deps.resume = (k) => RES.resumeKey(k, deps);

  let started = null; // `resumeAll` runs once
  const running = new Map(); // one write for each key at a time
  const start = () => (started ??= (async () => {
    try { for (const h of st.held()) st.notes.push(heldNote(h)); } catch { st.notes.push("results held for want of a route could not be read"); }
    await readSettings().catch(() => {}); return RES.resumeAll(deps);
  })());
  async function write(order, route) {
    if (sw) { // exactly the order the switch names, once, before its end time
      const why = switchRefuses(sw, order, env, st);
      if (why) throw stop("stand-in-only", why);
      st.keepUse(sw.request_id);
    }
    await start().catch(() => {}); // the write goes on after a failed start; its own key is resumed by `run`
    await readSettings().catch(() => { settingsSeen = null; });
    let key = null; try { key = F.keyOf(order); } catch { key = null; }
    while (key && running.has(key)) await running.get(key).catch(() => {});
    const w = { route, request_id: isObj(order) && filled(order.request_id) ? order.request_id : null, saved: false };
    const job = here.run(w, () => RUN.runWrite(order, deps));
    if (key) running.set(key, job);
    try { return await job; } finally { if (key && running.get(key) === job) running.delete(key); }
  }
  return { start, write, notes: st.notes, deps };
}
