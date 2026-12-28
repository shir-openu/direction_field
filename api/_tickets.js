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
import { get, put, BlobPreconditionFailedError } from '@vercel/blob';
import { readEquation } from './_check.js';
import { versionTag } from './_ledger.js';

const PREFIX = 'tickets/';
const memory = new Map();
const inMemory = () => !process.env.BLOB_READ_WRITE_TOKEN && !process.env.BLOB_STORE_ID;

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
  if (inMemory()) { const m = memory.get(name); return m ? { data: JSON.parse(m.text), etag: m.etag } : { data: null, etag: null }; }
  const r = await get(PREFIX + name + '.json', { access: 'private', useCache: false });
  if (!r || r.statusCode !== 200) return { data: null, etag: null };
  return { data: JSON.parse(await new Response(r.stream).text()), etag: versionTag(r.blob.etag) };
}

// false when somebody else changed the ticket since it was read: the same key was sent twice
// at the same moment, and only one of the two may start a solution.
export async function writeTicket(name, data, etag) {
  const text = JSON.stringify(data);
  if (inMemory()) {
    const m = memory.get(name);
    if ((m ? m.etag : null) !== etag) return false;
    memory.set(name, { text, etag: String(Number(etag || 0) + 1) });
    return true;
  }
  const options = { access: 'private', contentType: 'application/json', cacheControlMaxAge: 60 };
  try {
    await put(PREFIX + name + '.json', text, etag ? { ...options, allowOverwrite: true, ifMatch: etag } : { ...options, allowOverwrite: false });
    return true;
  } catch (e) {
    if (e instanceof BlobPreconditionFailedError || (!etag && /already exists/i.test(String(e?.message)))) return false;
    throw e;
  }
}
