// The sender's side of an order: it went out, its result comes back. What the order is about, its form and how a result is
// compared with it stays with the command that gives it (`publish` is the first). This unit keeps the ticket.
//
// Saving: one chain of events for each order, `<dir>/<id>/`; each event holds the whole new state. So a stop leaves the old
// state or the new one. The ticket is on while the state is `open` or `held`.
import fs from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual as same } from 'node:util';
import { alone, chain } from '../store.mjs';

export const isId = v => typeof v === 'string' && /^[a-z0-9][a-z0-9-]{0,79}$/.test(v);
export const isOn = order => ['open', 'held'].includes(order.state);

const STAYS = ['received', 'question', 'partial', 'uncertain'], ENDS = ['done', 'not-done'];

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

  // `to` is null while nobody can take the order: then it is held, and never counts as sent.
  // `details` belongs to the kind of order and is kept as it is.
  place({ id, kind, identity, matter, to, message, next, details }) {
    return this.save('place', { id, kind, identity, matter, state: to === null ? 'held' : 'open', since: this.now, to, message, next, withdrawn: null, received: false, stuck: false, last: null, details });
  }

  // `result`: { status, sum, ... }, its form already checked; `senders`: the addresses that count; `compare(order)`: throws
  // where the result does not fit what was ordered.
  take({ id, field, from, senders, result, sumField, compare }) {
    const order = this.need(id, field);
    if (order.state !== 'held' && ![order.to, ...senders].includes(from)) refuse('--sender', `--sender: this order went to ${order.to}; a result counts only from there`);
    if (order.last && same(order.last, result)) return order;
    if (order.state === 'held') refuse(field, `${field}: this order is held and was never sent, so it has no result`);
    if (!isOn(order)) refuse(field, `${field}: this order is closed (${order.state}); another result does not change it`);
    if (result[sumField] !== order.message.sha256) refuse(sumField, `${sumField}: this result is for an old revision or another order; the sum of the message that counts is ${order.message.sha256}`);
    compare(order);
    const { status } = result, next = { ...order, received: true };
    // A word about the arrival does not cover up what is known about the work.
    if (status === 'received' && order.last) return this.save('result', next);
    if (ENDS.includes(status)) next.state = status;
    else if (!STAYS.includes(status)) refuse('status', `status: unknown, ${status}`);
    next.stuck ||= ['partial', 'uncertain'].includes(status);
    next.last = result;
    return this.save('result', next);
  }

  // Held: it ends here. Open: only the receiver knows whether the work is done already, so the ticket stays until its result.
  withdraw({ id, field, reason }) {
    const order = this.need(id, field);
    if (order.withdrawn) return order;
    if (!isOn(order)) refuse(field, `${field}: this order is closed (${order.state}), there is nothing to take back`);
    return this.save('withdraw', { ...order, state: order.state === 'held' ? 'withdrawn' : 'open', withdrawn: { reason, at: this.now } });
  }
}
