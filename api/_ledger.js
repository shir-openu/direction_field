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
// One small JSON file per day, in the private store that all server instances
// share. While a solution is being made its highest possible cost is counted; when it is
// finished, its true cost. So the sum can only be too high, never too low, and the ceiling
// holds before the money is spent and not after.
//
// A file is changed only if nobody else changed it since it was read;
// otherwise it is read again and the change is made on the new content. A whole class that
// presses the button at the same moment must not fail over this (2026-12-28: of ten at once,
// eight were turned away): each server instance writes for all who are waiting in it together,
// and instances that meet each other wait a little and try again.
//
// Measured at the trial app endpoint (test/access.test.mjs): 7 Redis REST commands for one
// new Astra-only solution, without contention. Four on press: GET kept, GET day, GET day,
// SET NX (or EVAL) to reserve. Three on verified finish: GET day, EVAL day, SET NX kept.
// A working poll adds zero. A new paid ticket adds one GET and one SET NX, and the note about the buyer (_buyers.js)
// one GET and one EVAL: 11 commands.
// The immutable collection is one separate Blob read per cold start.

import { createHmac } from 'node:crypto';
import { read, write, Changed } from './_store.js';
export { versionTag } from './_store.js';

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

// One file for the live site and for previews: it is the same money and the same ceiling.
const dayFile = (day) => 'ledger/' + day + '.json';
async function readFile(day) {
  const file = await read(dayFile(day));
  return file ? { data: JSON.parse(file.text), tag: file.tag } : { data: { day, jobs: {} }, tag: null };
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
      let { data, tag } = await readFile(day), changed = false;
      for (const one of [...batch]) {
        const draft = structuredClone(data);
        try { if ((await one.edit(draft)) !== false) { data = draft; changed = true; } }
        catch (e) { one.reject(e); batch.splice(batch.indexOf(one), 1); }      // its own trouble, not the others'
      }
      if (changed) await write(dayFile(day), JSON.stringify(data), tag ? { tag } : { fresh: true });
      batch.forEach((one) => one.resolve(data));
      return;
    } catch (e) {
      if (!(e instanceof Changed) || Date.now() > until) { batch.forEach((one) => one.reject(e)); return; }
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
    astra_used_usd: round(astra - (open - openClaude)), claude_used_usd: round(claude - openClaude), paid: jobs.filter((j) => j.who === PAID).length,
    // Who used the app: from how many addresses new solutions were asked for (many phones can stand behind one address of
    // a mobile network), and how many of them were finished, checked and given. What was kept already is not counted.
    app_addresses: new Set(jobs.map((j) => j.who).filter((w) => w && w !== PAID)).size,
    solutions_given: jobs.filter((j) => !j.failed && !j.refused && (j.astra || j.claude) && (!j.astra || j.astra.done) && (!j.claude || j.claude.done)).length };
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
