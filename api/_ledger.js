// The day's account: how many solutions were given, to how many addresses, and what they cost.
//
// The day has a ceiling, and it is kept here. api/spending.js tells the owner how the day stands.
//
//   DAILY_USD_LIMIT               default 50 - both models together
//   SOLUTION_DAILY_LIMIT          default 20 - solutions a day, everybody together
//   SOLUTION_DAILY_LIMIT_PER_IP   default 3  - solutions a day for one address
//   SOLUTION_DAILY_LIMIT_PER_PERSON  default 10 - free solutions a day for one phone, counted by
//                                 the phone itself. An address says little about a person: on
//                                 mobile networks hundreds of phones share one.
//
// One small JSON file per day, in a private Vercel Blob store that all server instances
// share. While a solution is being made its highest possible cost is counted; when it is
// finished, its true cost. So the sum can only be too high, never too low, and the ceiling
// holds before the money is spent and not after.
//
// A file is changed only if nobody else changed it since it was read (ifMatch on its ETag);
// otherwise it is read again and the change is made on the new content. A whole class that
// presses the button at the same moment must not fail over this (2026-12-28: of ten at once,
// eight were turned away): each server instance writes for all who are waiting in it together,
// and instances that meet each other wait a little and try again.
//
// The free plan includes 2,000 writes and 10,000 reads a month. A solution takes two writes,
// or three when Claude is asked, and one more to keep it (api/_solved.js); polls do not touch
// the ledger at all.

import { createHmac } from 'node:crypto';
import { get, put, BlobPreconditionFailedError } from '@vercel/blob';

export const DAILY_USD_LIMIT = Number(process.env.DAILY_USD_LIMIT) || 50;
export const DAILY_LIMIT = Number(process.env.SOLUTION_DAILY_LIMIT) || 20;
export const DAILY_LIMIT_PER_IP = Number(process.env.SOLUTION_DAILY_LIMIT_PER_IP) || 3;
export const DAILY_LIMIT_PER_PERSON = Number(process.env.SOLUTION_DAILY_LIMIT_PER_PERSON) || 10;

// Her day, not UTC's.
export function today(at = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
}

// An address is never written down: only a mark that is the same for the same address on the
// same day and cannot be turned back.
export function markOf(ip, day) {
  const secret = process.env.SPENDING_KEY || process.env.OPENAI_API_KEY || process.env.ANTHROPIC_API_KEY || 'local';
  return createHmac('sha256', secret).update(day + '|' + ip).digest('hex').slice(0, 16);
}

/* ---- where the file is kept ---- */
// One file for the live site and for previews: it is the same money and the same ceiling.
const PREFIX = 'ledger/';
const memory = globalThis[Symbol.for('direction-field ledger')] ??= new Map();   // on a developer's computer, without a store
const inMemory = () => !process.env.BLOB_READ_WRITE_TOKEN && !process.env.BLOB_STORE_ID;

const slowly = () => process.env.LEDGER_TEST_DELAY ? new Promise((r) => setTimeout(r, Number(process.env.LEDGER_TEST_DELAY) * (0.5 + Math.random()))) : null;      // only for test/ledger.test.mjs

// The store sends anything over 1 KB compressed, and then marks its version tag as a weak one:
// W/"abc". It does not accept that very tag in ifMatch, only "abc" - so every write to a file
// that has grown over 1 KB would be refused, for the rest of the day (2026-12-28).
export const versionTag = (etag) => (etag ? String(etag).replace(/^W\//, '') : null);

async function readFile(day) {
  if (inMemory()) { await slowly(); const m = memory.get(day); return m ? { data: JSON.parse(m.text), etag: m.etag } : { data: { day, jobs: {} }, etag: null }; }
  // useCache: false - a cached copy may be a minute old, and this is about money.
  const r = await get(PREFIX + day + '.json', { access: 'private', useCache: false });
  if (!r || r.statusCode !== 200) return { data: { day, jobs: {} }, etag: null };
  return { data: JSON.parse(await new Response(r.stream).text()), etag: versionTag(r.blob.etag) };
}

class Conflict extends Error { constructor() { super('the account of the day is busy'); this.code = 'ledger_busy'; } }
async function writeFile(day, data, etag) {
  const text = JSON.stringify(data);
  if (inMemory()) {
    await slowly();
    const m = memory.get(day);
    if ((m ? m.etag : null) !== etag) throw new Conflict();
    memory.set(day, { text, etag: String(Number(etag || 0) + 1) });
    return;
  }
  const options = { access: 'private', contentType: 'application/json', cacheControlMaxAge: 60 };
  try {
    // A new day's file must not exist yet; an old one must be the one that was read.
    await put(PREFIX + day + '.json', text, etag ? { ...options, allowOverwrite: true, ifMatch: etag } : { ...options, allowOverwrite: false });
  } catch (e) {
    if (e instanceof BlobPreconditionFailedError || (!etag && /already exists/i.test(String(e?.message)))) throw new Conflict();
    throw e;
  }
}

export async function readDay(day) { return (await readFile(day)).data; }

// Reads the day, lets `edit` change it, writes it back, and gives the day as it is then.
// `edit` returns false when there is nothing to write. When somebody else was faster, all of
// it is done again - so an edit may run more than once.
const PATIENCE = 25000;
const queues = new Map();       // day -> { waiting, writing }
export function changeDay(day, edit) {
  const q = queues.get(day) || queues.set(day, { waiting: [], writing: false }).get(day);
  return new Promise((resolve, reject) => {
    q.waiting.push({ edit, resolve, reject });
    if (!q.writing) { q.writing = true; writeAll(day, q); }
  });
}
async function writeAll(day, q) {
  while (q.waiting.length) await writeTogether(day, q.waiting.splice(0));
  q.writing = false;
}
async function writeTogether(day, batch) {
  const until = Date.now() + PATIENCE;
  for (let i = 0; ; i++) {
    try {
      let { data, etag } = await readFile(day), changed = false;
      for (const one of [...batch]) {
        const draft = structuredClone(data);
        try { if ((await one.edit(draft)) !== false) { data = draft; changed = true; } }
        catch (e) { one.reject(e); batch.splice(batch.indexOf(one), 1); }      // its own trouble, not the others'
      }
      if (changed) await writeFile(day, data, etag);
      batch.forEach((one) => one.resolve(data));
      return;
    } catch (e) {
      if (!(e instanceof Conflict) || Date.now() > until) { batch.forEach((one) => one.reject(e)); return; }
      await new Promise((r) => setTimeout(r, 30 + Math.random() * Math.min(2500, 120 * 2 ** i)));
    }
  }
}

/* ---- the sums ---- */
const round = (v) => Math.round(v * 100) / 100;
export function sums(data) {
  let astra = 0, claude = 0, open = 0, asked = 0, openClaude = 0;
  const jobs = Object.values(data.jobs || {});
  for (const j of jobs) {
    if (j.astra) { astra += j.astra.usd; if (!j.astra.done) open += j.astra.usd; }
    if (j.claude) { claude += j.claude.usd; asked++; if (!j.claude.done) { open += j.claude.usd; openClaude += j.claude.usd; } }
  }
  return { solutions: jobs.length, asked_claude: asked, astra_usd: round(astra), claude_usd: round(claude), total_usd: round(astra + claude), not_final_usd: round(open),
    // What has really been used, without what is only set aside for work that is still going on;
    // and how many of the solutions somebody has paid for.
    astra_used_usd: round(astra - (open - openClaude)), claude_used_usd: round(claude - openClaude), paid: jobs.filter((j) => j.who === PAID).length };
}

// The mark of a solution that was paid for. The daily numbers are there to share out what is
// free; somebody who has paid is only held back by the day's ceiling in dollars.
export const PAID = 'paid';

// May one more solution start, for this mark, at this highest cost? '' or the reason why not.
export function whyNot(data, mark, reserve) {
  const free = Object.values(data.jobs || {}).filter((j) => j.who !== PAID);
  if (mark !== PAID) {
    if (free.filter((j) => j.who === mark).length >= DAILY_LIMIT_PER_IP) return 'ip';
    if (free.length >= DAILY_LIMIT) return 'all';
  }
  if (sums(data).total_usd + reserve > DAILY_USD_LIMIT) return 'money';
  return '';
}
export function roomFor(data, usd) { return sums(data).total_usd + usd <= DAILY_USD_LIMIT; }
