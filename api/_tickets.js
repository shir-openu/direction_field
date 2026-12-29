// A licence key is a ticket for ONE solution, and it stays good until that solution is there.
//
// The rule until 2026-12-28 was Gumroad's own counter: the key was used up the moment the work
// began. Had the work then failed, the buyer would have paid for nothing. Now the key is only
// looked up at Gumroad, and what it was used for is written here:
//
//   no ticket yet                      -> the solution is started, and the ticket is written
//   the same equation again            -> the same solution again, however often, at no charge:
//                                         a closed tab or a new phone costs nobody anything
//   the solution failed                -> the ticket is free again, for any equation
//   another equation                   -> refused, and the first equation is named
//
// The licence key itself is not written down: only a mark that cannot be turned back.

import { createHmac } from 'node:crypto';
import { readEquation } from './_check.js';
import { read, write, Changed } from './_store.js';

const PREFIX = 'tickets/';

export function ticketName(licenceKey) {
  const secret = process.env.SPENDING_KEY || process.env.OPENAI_API_KEY || 'local';
  return createHmac('sha256', secret).update('ticket|' + licenceKey.trim().toUpperCase()).digest('hex').slice(0, 40);
}
// The equation itself, so that writing it in another way is still the same purchase.
export function sameQuestion(a, b) {
  const p = readEquation(a), q = readEquation(b);
  if (!p.ok || !q.ok) return String(a).replace(/\s+/g, '') === String(b).replace(/\s+/g, '');
  const k = p.key();
  return k ? k === q.key() : p.plain === q.plain;
}

// { equation, id, at } or null, with the tag that says which version was read.
export async function readTicket(name) {
  const file = await read(PREFIX + name + '.json');
  return file ? { data: JSON.parse(file.text), etag: file.tag } : { data: null, etag: null };
}

// false when somebody else changed the ticket since it was read: the same key was sent twice
// at the same moment, and only one of the two may start a solution.
export async function writeTicket(name, data, etag) {
  try {
    await write(PREFIX + name + '.json', JSON.stringify(data), etag ? { tag: etag } : { fresh: true });
    return true;
  } catch (e) {
    if (e instanceof Changed) return false;
    throw e;
  }
}
