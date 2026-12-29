// GitHub issue comment connector. See card.md for the interface and limits.
import { execFile, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const EGRESS = fileURLToPath(new URL("../../../../packages/assistant-base/toolshed/payload/skills/publisher/publication-execute/scripts/egress_check.py", import.meta.url));
const EGRESS_SHA = "df8ab58b40201b0e4fc73313f2115ab095e2f526fad21b7dab8d8761e4120b86";
const TERMS = ".cadence/publisher/private-terms.yaml";
const LIVE_TRAIL = ".cadence/publisher/write-trail.jsonl";
const sha = (b) => createHash("sha256").update(b).digest("hex");
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const filled = (v) => typeof v === "string" && v.trim() !== "";
const refused = (n, why) => Object.assign(new Error(`world-refused: ${n}: ${why}`), { code: "world-refused", check: n, detail: why });
const PLACE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const FIXED = /^may comment ([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+) (issue [1-9][0-9]*) at ([0-9a-f]{64})$/;

/** The real runner: one program, no shell, a time limit, stdin if given. */
export function realRun(cwd) {
  return (program, args, { timeout_ms = 120000, stdin } = {}) => new Promise((resolve) => {
    const child = execFile(program, args, { cwd, timeout: timeout_ms, windowsHide: true, maxBuffer: 32 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err && err.killed) return resolve({ status: null, timed_out: true, stdout: String(stdout ?? ""), stderr: String(stderr ?? "") });
      resolve({ status: err ? (typeof err.code === "number" ? err.code : 1) : 0, stdout: String(stdout ?? ""), stderr: String(stderr ?? "") });
    });
    if (stdin !== undefined) { child.stdin.end(stdin); }
  });
}

// 1. What may run: the one comment command as the only write; reads are `gh api` GET, `gh --version`, and the identity reads.
function kindOf(program, args) {
  const a = args.map(String);
  if (program === "gh" && a[0] === "issue" && a[1] === "comment" && a.length === 7 && /^[1-9][0-9]*$/.test(a[2]) && a[3] === "--repo" && PLACE.test(a[4]) && a[5] === "--body-file" && a[6].trim() !== "" && !a[6].startsWith("-")) return "write";
  // Only what is named here, each with exactly these arguments: a GET route under repos/, and the identity reads.
  if (program === "gh" && a.length === 2 && a[0] === "api" && /^repos\/[A-Za-z0-9_.\/?=&-]+$/.test(a[1]) && !a[1].includes("..")) return "read";
  if (program === "gh" && a.length === 4 && a[0] === "api" && a[1] === "user" && a[2] === "--jq" && a[3] === ".login") return "read";
  if (program === "git" && a.length === 2 && a[0] === "config" && a[1] === "user.name") return "read";
  if (program === "git" && a.length === 2 && a[0] === "interpret-trailers" && a[1] === "--parse") return "read";
  return "refused";
}

/** platform.run: refuses everything but the allowed; in dry mode the one write is a stand-in. */
function guardedRun(run, mode, dry) {
  return async (program, args, opts) => {
    const k = kindOf(program, args);
    if (k === "refused") return { status: 1, stdout: "", stderr: "connect: this program is not allowed" };
    if (k === "write" && mode === "dry") {
      const body = fs.readFileSync(args[6], "utf8"), id = `dry-${dry.comments.length + 1}`;
      const address = `https://github.com/${args[4]}/issues/${args[2]}#issuecomment-${id}`;
      dry.comments.push({ address, id, body, created_at: Date.now() });
      return { status: 0, stdout: address + "\n", stderr: "" };
    }
    return run(program, args, opts);
  };
}

const numberOf = (object) => { const m = /^issue ([1-9][0-9]*)$/.exec(object ?? ""); if (!m) throw Object.assign(new Error("not an issue"), { code: "404" }); return m[1]; };
const placeOf = (target) => { if (!PLACE.test(target?.place ?? "")) throw Object.assign(new Error("not a place"), { code: "404" }); return target.place; };
async function api(run, route) {
  const r = await run("gh", ["api", route], { timeout_ms: 60000 });
  if (!r || r.timed_out) throw new Error("no answer");
  if (r.status !== 0) { const m = /HTTP (\d{3})/.exec(r.stderr ?? ""); throw Object.assign(new Error("gh api failed"), { code: m ? m[1] : null }); }
  return JSON.parse(r.stdout);
}

// 4. The port: the issue, its comments (all pages, newest first), one comment by its address.
function portOf(run, dry) {
  let cache = null;
  const all = async (target) => {
    const place = placeOf(target), n = numberOf(target.object), out = [];
    for (let page = 1; page <= 50; page++) {
      const got = await api(run, `repos/${place}/issues/${n}/comments?per_page=100&page=${page}`);
      if (!Array.isArray(got)) throw new Error("not a list");
      for (const c of got) out.push({ address: c.html_url, body: typeof c.body === "string" ? c.body : null, created_at: Date.parse(c.created_at) });
      if (got.length < 100) break;
    }
    for (const c of dry.comments) if (c.address.includes(`/${place}/issues/${n}#`)) out.push({ address: c.address, body: c.body, created_at: c.created_at });
    return out.sort((a, b) => b.created_at - a.created_at);
  };
  return {
    ambiguous: ["404"],
    parent: async (target) => { await api(run, `repos/${placeOf(target)}/issues/${numberOf(target.object)}`); return true; },
    list: async (target, page) => {
      if (page === null || page === undefined) cache = await all(target);
      const i = page ?? 0, size = 50;
      return { entries: cache.slice(i, i + size), next: i + size < cache.length ? i + size : null };
    },
    read: async (operation, address) => {
      if (operation !== "comment") throw Object.assign(new Error("only comments"), { code: "404" });
      const m = /^https:\/\/github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)\/issues\/[1-9][0-9]*#issuecomment-([A-Za-z0-9-]+)$/.exec(address ?? "");
      if (!m) throw Object.assign(new Error("not a comment address"), { code: "404" });
      const d = dry.comments.find((c) => c.address === address);
      if (d) return { parts: { body: d.body } };
      if (!/^[0-9]+$/.test(m[2])) throw Object.assign(new Error("no such comment"), { code: "404" });
      const c = await api(run, `repos/${m[1]}/issues/comments/${m[2]}`);
      return { parts: { body: typeof c.body === "string" ? c.body : null } };
    },
  };
}

// 5. Gates.
// Tokens also with `_` or `.` soon after the prefix; every `-----BEGIN … PRIVATE KEY …-----` line, any kind and case.
const TOKENS = [/gh[pousr]_[A-Za-z0-9_.]{20,}/, /github_pat_[A-Za-z0-9_.]{20,}/, /-----BEGIN[^\r\n]*PRIVATE[ _-]?KEY[^\r\n]*-----/i];
export const secretScan = (x) => { const t = typeof x === "string" ? x : JSON.stringify(x ?? null); const hits = TOKENS.filter((p) => p.test(t)).length; return { clean: hits === 0, hits }; };
// The literal terms, read by the egress check's own reader, so that both gates read the list alike; regex terms are left to
// the egress check (see known-issues.md). Nothing of the list is written anywhere; it stays in this process.
const READ_TERMS = "import sys,json,importlib.util\ns=importlib.util.spec_from_file_location('ec',sys.argv[1]);m=importlib.util.module_from_spec(s);s.loader.exec_module(m)\nstate,_e,_d=m.load_terms(sys.argv[2])\nif state!='present': print('null'); sys.exit(0)\nt=open(sys.argv[2],encoding='utf-8-sig').read()\ndoc=json.loads(t) if t.lstrip().startswith('{') else m.parse_yaml_subset(t)\nprint(json.dumps([r['term'] for r in doc['terms'] if not r.get('regex',False)]))";
function literalTerms(root, termsFile) {
  try {
    if (sha(fs.readFileSync(EGRESS)) !== EGRESS_SHA) return null;
    const r = spawnSync("python", ["-I", "-B", "-c", READ_TERMS, EGRESS, termsFile], { cwd: root, encoding: "utf8", timeout: 60000, windowsHide: true });
    if (r.status !== 0) return null;
    const list = JSON.parse(r.stdout);
    return Array.isArray(list) && list.every((x) => typeof x === "string") ? list : null;
  } catch { return null; }
}
function contentGate(root, state, termsFile) {
  let n = 0;
  return ({ content }) => {
    try {
      if (sha(fs.readFileSync(EGRESS)) !== EGRESS_SHA) return { status: "blocked", code: "gate-changed", receipt: null };
      if (!Array.isArray(content)) return { status: "blocked", code: "no-text", receipt: null };
      for (const c of content) if (secretScan(String(c?.text ?? "")).clean !== true || secretScan(String(c?.name ?? "")).clean !== true) return { status: "blocked", code: "token", receipt: null }; // every part, before the egress check
      const card = path.join(state, "gate", `card-${++n}.json`);
      fs.mkdirSync(path.dirname(card), { recursive: true });
      fs.writeFileSync(card, JSON.stringify({ title: "connect gate", parts: content.map((c) => ({ name: String(c?.name ?? ""), text: String(c?.text ?? "") })) }));
      const r = spawnSync("python", ["-I", EGRESS, card, "--terms", termsFile], { cwd: root, encoding: "utf8", timeout: 60000, windowsHide: true });
      fs.rmSync(card, { force: true });
      if (r.status === 0) { // clear only with the list present: an absent list is `no-list` (settings say it is required)
        let o = null; try { o = JSON.parse(r.stdout); } catch { o = null; }
        if (!isObj(o) || o.status !== "clear" || o.terms_list !== "present") return { status: "blocked", code: "no-list", receipt: null };
        return { status: "clear", code: "clear", receipt: o.receipt ?? null };
      }
      return { status: "blocked", code: r.status === 3 ? "private-term" : "no-list", receipt: null };
    } catch { return { status: "blocked", code: "no-list", receipt: null }; }
  };
}

// 6. The source: `{sender, withdrawn, line}`, the line only in the fixed form that card.md names.
function sourceOf(dir) {
  return async (ref) => {
    if (!filled(ref) || !/^[A-Za-z0-9_.-]+\.json$/.test(ref)) return null;
    let s; try { s = JSON.parse(fs.readFileSync(path.join(dir, ref), "utf8")); } catch { return null; }
    if (!isObj(s)) return null;
    const m = typeof s.line === "string" ? FIXED.exec(s.line) : null;
    const fields = m ? { target: { platform: "github", place: m[1], object: m[2] }, operation: "comment", sha256: m[3] } : null;
    return { status: "present", sender: s.sender, withdrawn: s.withdrawn, fields, text: typeof s.line === "string" ? s.line : "" };
  };
}

// Nothing this program writes holds a token, a private term or a local path, other than the state folder's own paths.
// The whole row is checked once; only if it is not clean, each string is checked and the bad part is withheld. The order's text is never in these files.
const LOCAL_PATH = [/(?<![A-Za-z0-9+.-])(?:[A-Za-z]:[\\/]|\\\\[A-Za-z0-9])[^\s"'`<>|]*/g, /(?<![A-Za-z0-9_.-])\/(?:Users|home|tmp|var|etc|mnt|private)\/[^\s"'`<>|]*/g];
function n4Guard(stateDir, passed) {
  const own = [stateDir, stateDir.replace(/\\/g, "/"), stateDir.replace(/\\/g, "\\\\")].filter(Boolean);
  const scrub = (s) => { let x = s; for (const o of own) x = x.split(o).join("<state>"); for (const p of LOCAL_PATH) x = x.replace(p, "[local path withheld]"); for (const p of TOKENS) x = x.replace(new RegExp(p.source, p.flags.includes("g") ? p.flags : p.flags + "g"), "[secret withheld]"); return x; };
  const back = (s) => { let x = s; return x.split("<state>").join(stateDir.replace(/\\/g, "/")); };
  const walk = (v, f) => Array.isArray(v) ? v.map((x) => walk(x, f)) : isObj(v) ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x, f)])) : typeof v === "string" ? f(v) : v;
  return (row) => {
    let r = walk(row, (s) => back(scrub(s)));
    const probe = (v) => walk(v, (s) => s.split(stateDir.replace(/\\/g, "/")).join("<state>"));
    if (!passed(JSON.stringify(probe(r)))) r = walk(r, (s) => (passed(s.split(stateDir.replace(/\\/g, "/")).join("<state>")) ? s : "[private term withheld]"));
    return r;
  };
}

// The trail takes only named fields of fixed form, no free text, no path.
// A field that does not fit is left out (a required one is kept as null) and named in `left_out`, never its value; the entry is always written.
const HEX = /^[0-9a-f]{64}$/, WORD = /^[a-z][a-z0-9-]{0,40}$/, NAME = /^[A-Za-z][A-Za-z0-9-]{0,40}$/, ID = /^[A-Za-z0-9_.:-]{1,80}$/;
const TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/, ADDRESS = /^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/issues\/[1-9][0-9]*#issuecomment-[A-Za-z0-9-]{1,40}$/;
const one = (re) => (v) => typeof v === "string" && re.test(v);
const orNull = (p) => (v) => v === null || p(v);
const words = (v) => Array.isArray(v) && v.every(one(/^[A-Za-z][A-Za-z0-9-]{0,40}$/));
const receiptValue = (v, depth = 0) => v === null || typeof v === "boolean" || (typeof v === "number" && Number.isFinite(v))
  || (typeof v === "string" && (HEX.test(v) || WORD.test(v) || /^sha256:[0-9a-f]{64}$/.test(v) || ADDRESS.test(v)))
  || (Array.isArray(v) && depth < 3 && v.every((x) => receiptValue(x, depth + 1)))
  || (isObj(v) && depth < 3 && Object.entries(v).every(([k, x]) => /^[A-Za-z][A-Za-z0-9_]{0,30}$/.test(k) && receiptValue(x, depth + 1)));
const TRAIL_FORM = {
  required: { at: one(TIME), key: one(HEX), kind: one(WORD), platform: one(WORD), operation: one(WORD), way: one(WORD), frozen_sha256: one(HEX), entry_id: one(/^J-[1-9][0-9]*$/) },
  optional: {
    upstream_key: orNull(one(HEX)), address: orNull(one(ADDRESS)), remote_id: orNull(one(ADDRESS)), readback_sha256: orNull(one(HEX)),
    normalised_by: words, gate_receipt: (v) => isObj(v) && receiptValue(v), caller: orNull(one(NAME)), executor: orNull(one(NAME)),
    intent: orNull(one(WORD)), media: orNull(one(ID)), package_id: orNull(one(ID)), learned_from: orNull(one(ID)), operation_id: orNull(one(ID)),
  },
};
export function trailForm(entry) {
  if (!isObj(entry)) entry = {};
  const out = {}, left = [];
  for (const [k, ok] of Object.entries(TRAIL_FORM.required)) {
    if (ok(entry[k])) out[k] = entry[k]; else { out[k] = null; left.push(k); } // never a throw: after a sending the entry is written in any case
  }
  for (const [k, ok] of Object.entries(TRAIL_FORM.optional)) if (k in entry) { if (ok(entry[k])) out[k] = entry[k]; else left.push(k); }
  for (const k of Object.keys(entry)) if (!(k in TRAIL_FORM.required) && !(k in TRAIL_FORM.optional)) left.push(k);
  const FIELD = /^[a-z][a-z0-9_]{0,30}$/; // short enough that no token fits
  if (left.length) out.left_out = left.filter((k) => FIELD.test(k)).concat(left.some((k) => !FIELD.test(k)) ? ["an-unnamed-field"] : []);
  return out;
}

// 7, 8. Files of the state folder.
const jsonl = (file) => { try { return fs.readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)); } catch (e) { if (e.code === "ENOENT") return []; throw e; } };
function trailOf(file, standIn, guard = (r) => r) {
  return {
    standIn, file,
    find: async (key) => jsonl(file).find((e) => e.key === key) ?? null,
    append: async (entry) => { const id = `J-${jsonl(file).length + 1}`; fs.appendFileSync(file, JSON.stringify(guard({ ...entry, entry_id: id })) + "\n"); return id; },
    check: async () => ({ checked: jsonl(file).length, gaps: [] }),
  };
}
const outbox = (file, prefix, guard = (r) => r) => ({ standIn: true, file, put: (row) => { const id = `${prefix}${jsonl(file).length + 1}`; fs.appendFileSync(file, JSON.stringify(guard({ ...row, id })) + "\n"); return id; } });

/** The four checks before a start, K1 to K4. Each result goes into <state>/checks.json; a failed one throws `world-refused` with that number. */
export async function checkWorld(env, options) {
  const root = path.resolve(options.root), state = path.resolve(options.state), done = [];
  const keep = () => fs.writeFileSync(path.join(state, "checks.json"), JSON.stringify({ mode: options.mode, at: new Date().toISOString(), checks: done }, null, 2));
  const fail = (n, why) => { done.push({ check: n, ok: false, why }); keep(); throw refused(n, why); };
  const trail = path.resolve(env.trailFile.file), live = path.resolve(root, LIVE_TRAIL);
  if (trail.toLowerCase() === live.toLowerCase() || path.dirname(trail).toLowerCase() !== state.toLowerCase()) fail("K1", "the trail file is not this run's own");
  done.push({ check: "K1", ok: true, trail: path.basename(trail) });
  const real = options.mode === "real";
  if (real && !(env.platform.standIn === false && env.trailFile.standIn === false && filled(env.switchFile) && fs.existsSync(env.switchFile))) fail("K2", "a real run is not marked real, or has no switch");
  if (!real && !(env.platform.standIn === true && env.trailFile.standIn === true && env.switchFile === undefined)) fail("K2", "a dry run is not marked dry");
  if (env.chat.standIn !== true || env.questions.standIn !== true) fail("K2", "chat or questions are not stand-ins");
  done.push({ check: "K2", ok: true, mode: options.mode });
  done.push({ check: "K3", ok: true, again: options.again === true }); // checked in makeWorld before anything was written
  const id = await env.platform.run("gh", ["api", "user", "--jq", ".login"], { timeout_ms: 30000 });
  const name = await env.platform.run("git", ["config", "user.name"], { timeout_ms: 30000 });
  if (id?.status !== 0 || id.stdout.trim() !== options.binding.account) fail("K4", "gh sees another account");
  if (name?.status !== 0 || name.stdout.trim() !== options.binding.name) fail("K4", "git has another name");
  done.push({ check: "K4", ok: true });
  keep();
  return done;
}

/** makeWorld(options) → env for makeJoin. Every missing option stops, as check N5. */
export async function makeWorld(options) {
  if (!isObj(options)) throw refused("N5", "no options");
  const { root, state, mode, binding, sources } = options;
  if (!["dry", "real"].includes(mode)) throw refused("N5", "no mode");
  if (!filled(root) || !filled(state) || !filled(sources)) throw refused("N5", "root, state or sources missing");
  if (!isObj(binding) || !filled(binding.name) || !filled(binding.account)) throw refused("N5", "no binding");
  if (mode === "real" && !filled(options.switchFile)) throw refused("N5", "no switch for a real run");
  const st = path.resolve(state);
  // K3: a new folder, or with `again` the same run once more.
  if (fs.existsSync(st) && fs.readdirSync(st).length) {
    let owner = null; try { owner = JSON.parse(fs.readFileSync(path.join(st, "owner.json"), "utf8")); } catch { owner = null; }
    if (options.again !== true || !isObj(owner) || owner.mode !== mode) throw refused("K3", "the state folder is not new");
  } else {
    if (options.again === true) throw refused("K3", "again, but there is nothing to start again");
    fs.mkdirSync(st, { recursive: true });
    fs.writeFileSync(path.join(st, "owner.json"), JSON.stringify({ mode, made: new Date().toISOString(), by: "connect" }));
  }
  const dry = { comments: [] };
  const run = guardedRun(options.run ?? realRun(path.resolve(root)), mode, dry);
  const standIn = mode === "dry";
  const termsFile = path.resolve(options.termsFile ?? path.join(root, TERMS)); // only the tests name another list
  const gateOf = contentGate(path.resolve(root), st, termsFile);
  // 8. What goes to chat or questions passes the egress check too, also the regex terms that `terms()` cannot give.
  const passed = (text) => gateOf({ content: [{ name: "callback", text: String(text) }] }).status === "clear";
  const guard = n4Guard(st, passed);
  const chat = outbox(path.join(st, "chat.jsonl"), "m", guard), questions = outbox(path.join(st, "questions.jsonl"), "q", guard);
  const env = {
    root: path.resolve(root), state: path.join(st, "join"),
    platform: { standIn, run, port: portOf(run, dry) },
    chat: { standIn: true, send: async (route, text) => { if (!passed(`${route}\n${text}`)) throw new Error("the egress check blocked the callback"); return { receipt: chat.put({ route, text }) }; } },
    questions: { standIn: true, ask: async (card) => { if (!passed(JSON.stringify(card))) throw new Error("the egress check blocked the question"); return { id: questions.put({ card }) }; } },
    trailFile: trailOf(path.join(st, "trail.jsonl"), standIn, trailForm),
    contentGate: gateOf, secretScan,
    settings: async () => ({ terms_required: true }), terms: async () => literalTerms(path.resolve(root), termsFile),
    source: sourceOf(path.resolve(sources)), judge: async () => ({ answer: "unclear", quote: "" }),
    git: { trailers: async (message) => { const r = await run("git", ["interpret-trailers", "--parse"], { stdin: message, timeout_ms: 30000 }); if (r?.status !== 0) throw new Error("git gave no trailers"); return r.stdout; } },
    binding: { name: binding.name, account: binding.account },
    holder: { host: os.hostname(), pid: process.pid, started_at: new Date().toISOString() },
    alive: (h) => { if (!isObj(h) || h.host !== os.hostname()) return true; try { process.kill(h.pid, 0); return true; } catch { return false; } },
    now: () => new Date().toISOString(), wait: (ms) => new Promise((r) => setTimeout(r, ms)), way: "gh",
  };
  if (mode === "real") env.switchFile = path.resolve(options.switchFile);
  env.dry = dry;
  await checkWorld(env, options);
  return env;
}
