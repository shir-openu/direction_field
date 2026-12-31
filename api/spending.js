// api/spending.js - what today's solutions have cost. For the owner, not for the public.
//
//   GET with the header  Authorization: Bearer <SPENDING_KEY>
//   -> 200 { day, limit_usd, solutions, asked_claude, astra_usd, claude_usd, total_usd, not_final_usd,
//            reports: [{ at, app, equation, text }],      the problems readers reported (report.js)
//            joined: [{ at, sealed }],                    the forms of students, still sealed (join.js)
//            buyers: [{ at, what, equation }],            how it went for people who wanted to buy (_buyers.js)
//            unsolved: [at],                              paid solutions that came to nothing
//            sales }                                      with ?sales=1: sold so far, as Gumroad counts
//
// A small program on the owner's computer asks here every few minutes and says how much was
// spent; it holds the same SPENDING_KEY as Vercel. Without the right key the answer is 404, as if there were
// nothing here.
//
// Asking also puts the account in order: solutions whose page was closed before they were
// ready are looked up, and Claude's transcripts older than two days are deleted.

import { timingSafeEqual, createHash } from 'node:crypto';
import { settle } from './_flow.js';
import { deleteOldSessions, claudeConfigured } from './_claude.js';
import { sums, today, DAILY_USD_LIMIT, PAID } from './_ledger.js';
import { gumroadSales } from './_gumroad.js';

const digest = (s) => createHash('sha256').update(String(s)).digest();

export default async function handler(req, res) {
  const key = process.env.SPENDING_KEY;
  const given = String(req.headers.authorization || '').replace(/^Bearer /, '');
  if (!key || req.method !== 'GET' || !timingSafeEqual(digest(given), digest(key))) return res.status(404).json({ error: 'Not found' });
  res.setHeader('Cache-Control', 'no-store');
  try {
    const day = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query?.day || '')) ? String(req.query.day) : today();
    const data = await settle(day);
    if (claudeConfigured() && req.query?.tidy === '1') {
      await deleteOldSessions(48).catch((e) => console.error('Old sessions were not deleted:', e?.status, e?.message));
    }
    const reports = (data.reports || []).map(({ at, app, equation, text }) => ({ at, app, equation, text }));
    const joined = (data.joined || []).map(({ at, sealed, app }) => ({ at, sealed, ...(app ? { app } : {}) }));
    const buyers = (data.buyers || []).map(({ at, what, equation }) => ({ at, what, equation }));
    const unsolved = Object.values(data.jobs || {}).filter((j) => j.who === PAID && (j.failed || j.refused)).map((j) => j.at);
    return res.status(200).json({ day, limit_usd: DAILY_USD_LIMIT, ...sums(data), reports, joined, buyers, unsolved, ...(req.query?.sales ? { sales: await gumroadSales() } : {}) });
  } catch (e) {
    console.error('The account cannot be read:', e?.message);
    return res.status(503).json({ error: 'The account cannot be read.' });
  }
}
