// api/report.js - "Report a problem with this solution".
//
//   POST { equation, text }  ->  200 { ok: true }
//
// The solutions are written by an AI. Whoever reads one can say, on the same page and without
// leaving the app, that something in it is wrong or out of place; Google Play asks this of every
// app that shows what an AI wrote. A report is kept with the day's account (_ledger.js), and
// the owner's computer finds it there within a quarter of an hour (spending.js).

import { addressOf, cors, isApp } from './_access.js';
import { changeDay, markOf, today } from './_ledger.js';

const PER_ADDRESS = 5, PER_DAY = 40;       // a day
const LONGEST_EQUATION = 300, LONGEST_TEXT = 1000;

// Reports seen by this instance today: a brake in front of the shared account.
const seen = { day: '', total: 0 };

const plain = (v, longest) => (typeof v === 'string' ? v.replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ' ').trim().slice(0, longest) : '');

export default async function handler(req, res) {
  cors(req, res);
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  const equation = plain(req.body?.equation, LONGEST_EQUATION), text = plain(req.body?.text, LONGEST_TEXT);
  if (!equation) return res.status(400).json({ error: 'equation is required' });

  const day = today(), who = markOf(addressOf(req), day);
  const enough = () => res.status(429).json({ error: 'Many reports have come in today. Please send yours tomorrow.' });
  if (seen.day !== day) { seen.day = day; seen.total = 0; }
  if (++seen.total > PER_DAY * 3) return enough();
  try {
    let kept;
    await changeDay(day, (data) => {
      const all = data.reports || [];
      kept = all.length < PER_DAY && all.filter((r) => r.who === who).length < PER_ADDRESS;
      if (!kept) return false;
      data.reports = [...all, { at: new Date().toISOString(), who, app: isApp(req), equation, text }];
    });
    return kept ? res.status(200).json({ ok: true }) : enough();
  } catch (e) {
    console.error('A report could not be kept:', e?.message);
    return res.status(503).json({ error: 'The report could not be sent. Please try again in a minute.' });
  }
}
