// The sender's side of an order: it went out, its result comes back. What the order is about, its form and how a result is
// compared with it stays with the command that gives it (`publish` is the first). This unit keeps the ticket.
//
// Saving: one chain of events for each order, `<dir>/<id>/`; each event holds the whole new state. So a stop leaves the old
// state or the new one. The ticket is on while the state is `open` or `held`, and after `done` until the one who ordered
// has looked at what was done (`looked`). A `done` that was saved before this rule has no field `looked` and no ticket.
import fs from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual as same } from 'node:util';
import { alone, chain } from '../store.mjs';

export const isId = v => typeof v === 'string' && /^[a-z0-9][a-z0-9-]{0,79}$/.test(v);
export const isOn = order => ['open', 'held'].includes(order.state) || (order.state === 'done' && order.looked === null);

const STAYS = ['received', 'question', 'partial', 'uncertain'], ENDS = ['done', 'not-done'];

export const givenTo = order => order.given ?? [order.to];
// Whether `to` had its message when the order heard last (`heard`), or when the last result came (`lastHeard`): both are the
// number of receivers at that time. An older version saved none, and had only one receiver.
export const hadIt = (order, to, field) => givenTo(order).indexOf(to) < (order[field] || 1);

// `field` is the place in the input that the refusal is about.
export function refuse(field, words) { throw Object.assign(new Error(words), { field }); }

// The orders of one station. Everything inside `run` happens alone, so two calls at the same moment follow each other.
export const withOrders = (dir, now, run) => alone(path.join(dir, 'orders.lock'), () => run(new Orders(dir, now)));

class Orders {
  constructor(dir, now) { Object.assign(this, { dir, now }); }

  list() {
    const all = fs.existsSync(this.dir) ? fs.readdirSync(this.dir, { withFileTypes: true }) : [];
    return all.filter(one => one.isDirectory() && isId(one.name)).map(one => this.get(one.name)).filter(Boolean).sort((a, b) => (a.since < b.since ? -1 : 1));
  }

  get(id) { return isId(id) ? chain(path.join(this.dir, id)).list().at(-1)?.value.order ?? null : null; }

  need(id, field) { return this.get(id) ?? refuse(field, `${field}: this station has no order with this ID`); }

  save(op, order) {
    const saved = chain(path.join(this.dir, order.id)), last = saved.list().at(-1);
    if (last && same(last.value.order, order)) return order;
    saved.append({ previous: last?.digest ?? null, value: { at: this.now, op, order } });
    return order;
  }

  // An order with the same matter whose ticket is on, except the ones that the caller names.
  open(matter, except) { return this.list().find(one => isOn(one) && one.matter === matter && !except.includes(one.id)) ?? null; }

  // `to` is null while nobody can take the order: then it is held, and never counts as sent. `given`: all who got a message
  // about it, in order; an order of an older version has only `to`.
  // `details` belongs to the kind of order and is kept as it is.
  place({ id, kind, identity, matter, to, message, next, details }) {
    const old = this.get(id);
    if (old && (old.state !== 'held' || old.identity !== identity || old.kind !== kind)) refuse('requestId', 'requestId: this ID stands for an order that is there already; take another ID');
    return this.save('place', { id, kind, identity, matter, state: to === null ? 'held' : 'open', since: this.now, to, given: to === null ? [] : [to], message, next, withdrawn: null, received: false, stuck: false, last: null, looked: null, details });
  }

  // The message goes to somebody else now: that one has to know who had it before.
  give(order, to) {
    const given = givenTo(order);
    return order.state !== 'open' || to === null || given.includes(to) ? order : this.save('give', { ...order, given: [...given, to] });
  }

  // `result`: { status, sum, ... }, its form already checked; `senders`: the addresses that count; `compare(order)`: throws
  // where the result does not fit what was ordered.
  take({ id, field, from, senders, result, sumField, compare }) {
    const order = this.need(id, field);
    if (order.state !== 'held' && ![...givenTo(order), ...senders].includes(from)) refuse('--sender', `--sender: this order went to ${order.to}; a result counts only from there`);
    if (order.last && same(order.last, result)) return order;
    if (order.state === 'held') refuse(field, `${field}: this order is held and was never sent, so it has no result`);
    if (order.state !== 'open') refuse(field, `${field}: this order is closed (${order.state}); another result does not change it`);
    if (result[sumField] !== order.message.sha256) refuse(sumField, `${sumField}: this result is for an old revision or another order; the sum of the message that counts is ${order.message.sha256}`);
    compare(order);
    const { status } = result, next = { ...order, received: true, heard: givenTo(order).length, ...(status === 'done' ? { looked: null, doneAt: this.now } : {}) };
    // A word about the arrival does not cover up what is known about the work.
    if (status === 'received' && order.last) return this.save('result', next);
    if (ENDS.includes(status)) next.state = status;
    else if (!STAYS.includes(status)) refuse('status', `status: unknown, ${status}`);
    next.stuck ||= ['partial', 'uncertain'].includes(status);
    Object.assign(next, { last: result, lastHeard: next.heard });
    return this.save('result', next);
  }

  // The one who ordered has looked at what stands there now. Only then the ticket of a `done` comes off.
  looked({ id, field, at, found }) {
    const order = this.need(id, field);
    if (order.looked) return order;
    if (order.state !== 'done') refuse(field, `${field}: this order is ${order.state}, so there is nothing done to look at`);
    if (order.looked === undefined) return order; // closed by an older version
    if (Date.parse(at) < Date.parse(order.doneAt)) refuse('at', `at: the result came in at ${order.doneAt}; look at the target after that`);
    return this.save('looked', { ...order, looked: { at, found } });
  }

  // Held: it ends here. Open: only the receiver knows whether the work is done already, so the ticket stays until its result.
  withdraw({ id, field, reason }) {
    const order = this.need(id, field);
    if (order.withdrawn) return order;
    if (!['open', 'held'].includes(order.state)) refuse(field, `${field}: this order is closed (${order.state}), there is nothing to take back`);
    return this.save('withdraw', { ...order, state: order.state === 'held' ? 'withdrawn' : 'open', withdrawn: { reason, at: this.now } });
  }
}
