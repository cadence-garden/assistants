// One holder for a job across process restarts.
// Built on the block `store`: the lines of a key are one chain, so of two that want to add the next line only one gets through.
// Folder of a key: k-<key>. Entry of the chain: {kind: claim | line | taken | closed, holder, line, id}; closed also has at.
// An error of the store is never an answer about who won: the block reads back by the id, and if it cannot, it says so.
// A sign of life is a draft of its own for each holding, so a late one of an earlier holder never replaces that of the present one.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { chain, records } from '../../store/v1/index.mjs';

const KEY = /^[a-z0-9][a-z0-9-]{0,79}$/;
const plain = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const isTime = v => typeof v === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(v) && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString() === v; // no 30 February
const same = (a, b) => isDeepStrictEqual(JSON.parse(JSON.stringify(a)), b); // b comes from the disk
const checkHolder = v => assert(plain(v) && Object.keys(v).length, 'holder not as agreed');

export function claims({ dir, alive, now, after }) {
  assert(typeof dir === 'string' && path.isAbsolute(dir), 'not an absolute folder');
  assert(typeof alive === 'function' && typeof now === 'function', 'alive and now are needed');
  assert(Number.isSafeInteger(after) && after >= 0, 'after not as agreed');
  const time = () => { const t = now(); assert(isTime(t), 'now gives no UTC time with milliseconds'); return t; };
  const placeOf = key => { assert(typeof key === 'string' && KEY.test(key), `not a key: ${key}`); return path.join(dir, `k-${key}`); };

  // Everything that is known about a key, read anew each time. A line that cannot be read is an error of the store.
  function read(key) {
    const place = placeOf(key), entries = chain(place).list(), last = entries.at(-1);
    if (!last) return { entries, last: null, closed: false, holder: null, beatAt: null };
    const since = entries.findLast(e => ['claim', 'taken'].includes(e.value.kind)); // the present holding began here
    const beat = `beat-${since.digest}`;
    let beatAt = since.value.line.at;
    try { const b = records(place).drafted(beat); if (isTime(b?.at)) beatAt = b.at; } catch { /* damaged: the time of the claim or take-over counts */ }
    return { entries, last: last.digest, closed: last.value.kind === 'closed', holder: since.value.holder, beat, beatAt };
  }

  // Not known whether the holder still runs: it runs.
  function runs(holder) { try { return alive(structuredClone(holder)) !== false; } catch { return true; } }
  function stateIn(found) {
    if (!found.last) return 'free';
    if (found.closed) return 'closed';
    return Date.parse(time()) - Date.parse(found.beatAt) > after && !runs(found.holder) ? 'orphaned' : 'held';
  }

  function held(key, holder) {
    checkHolder(holder);
    const found = read(key);
    assert(found.last, `never claimed: ${key}`);
    assert(same(holder, found.holder), `not the holder: ${key}, held by ${JSON.stringify(found.holder)}`);
    assert(!found.closed, `closed: ${key}`);
    return found;
  }

  // The entry with this id, or null. The line of a take-over is written by the block, so only its holder is compared.
  function under(found, { id, kind, holder, line }) {
    const entry = found.entries.find(e => e.value.id === id);
    if (!entry) return null;
    const { value } = entry;
    assert(value.kind === kind && same(holder, value.holder) && (kind === 'taken' || same(line, value.line)), `id already used: ${id}`);
    return entry;
  }

  // `next` looks at the key and at the entry of this id, and gives true (it stands there), null (nothing to add) or {line}.
  // If somebody else was faster, it looks again. An error means that nothing is saved, or, with `unknown`, that nobody can tell.
  function add(key, wanted, next) {
    const { id, kind, holder } = wanted;
    assert(typeof id === 'string' && KEY.test(id), `not an id: ${id}`);
    let error = null, before; // the last error while saving, and what stood last before it
    for (;;) {
      let found;
      try { found = read(key); } catch (unread) {
        if (!error) throw unread;
        throw Object.assign(new Error(`unknown whether saved: ${key}; ask again with the id ${id}`, { cause: error }), { unknown: true, id });
      }
      if (error && found.last === before) throw error; // not a race: the line itself or the disk
      const todo = next(found, under(found, wanted));
      if (todo === null || todo === true) return todo !== null;
      try {
        if (chain(placeOf(key)).append({ previous: found.last, value: { kind, holder, line: todo.line, id, ...(kind === 'closed' ? { at: time() } : {}) } }).added) return true;
      } catch (failed) { error = failed; before = found.last; }
    }
  }
  // The folders of all keys. No folder yet: none. Any other error goes on.
  function keys() {
    let names;
    try { names = fs.readdirSync(dir); } catch (error) { if (error.code === 'ENOENT') return []; throw error; }
    return names.filter(name => name.startsWith('k-') && KEY.test(name.slice(2))).map(name => name.slice(2)).sort();
  }
  // The present holding began with this entry and still goes on.
  const goesOn = (found, entry) => (!found.closed && found.beat === `beat-${entry.digest}` ? true : null);
  function answer(won, lost, ask) { try { return ask() ? won : lost; } catch (error) { if (error.unknown) return 'unknown'; throw error; } }

  return {
    claim(key, line, id = randomUUID()) {
      assert(plain(line) && isTime(line.at), 'a claim needs holder and at');
      checkHolder(line.holder);
      return answer('created', 'exists', () => add(key, { id, kind: 'claim', holder: line.holder, line }, (found, own) => (own ? goesOn(found, own) : found.last ? null : { line })));
    },
    append(key, holder, line, id = randomUUID()) {
      add(key, { id, kind: 'line', holder, line }, (found, own) => { held(key, holder); return own ? true : { line }; });
    },
    close(key, holder, line, id = randomUUID()) {
      add(key, { id, kind: 'closed', holder, line }, found => {
        const last = found.entries.at(-1)?.value;
        if (found.closed && same({ holder, line }, { holder: last.holder, line: last.line })) return null; // the same end again
        held(key, holder);
        return { line };
      });
    },
    lines: key => read(key).entries.map(e => e.value.line),
    beat(key, holder) {
      const found = held(key, holder);
      records(placeOf(key)).draft(found.beat, { at: time() });
    },
    state(key) {
      const found = read(key);
      return { state: stateIn(found), holder: found.holder, beatAt: found.beatAt };
    },
    orphans: () => keys().filter(key => stateIn(read(key)) === 'orphaned'),
    // Never a short list that looks whole: what cannot be read stands beside it.
    closedKeys() {
      const closed = [], unreadable = [];
      for (const key of keys()) {
        let found;
        try { found = read(key); } catch { unreadable.push(key); continue; }
        if (found.closed) { const { line: result, at = null } = found.entries.at(-1).value; closed.push({ key, result, at }); }
      }
      return { complete: !unreadable.length, closed, unreadable };
    },
    takeOver(key, holder, id = randomUUID()) {
      checkHolder(holder);
      return answer('won', 'lost', () => add(key, { id, kind: 'taken', holder }, (found, own) => {
        if (own) return goesOn(found, own);
        return stateIn(found) === 'orphaned' ? { line: { holder, at: time(), takenFrom: found.holder } } : null;
      }));
    },
  };
}
