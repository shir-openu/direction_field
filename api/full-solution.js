// api/full-solution.js - the complete worked solution of the equation on the page.
//
//   GET  ?info=1               -> 200 { access: 'free' | 'paid', price, daily }   daily: free ones for one person
//   POST { equation, points, today }     today: how many this phone has started today
//                              -> 200 { status: 'done', id, solution, ... }     it is there already
//                                 202 { id, status: 'working', stage }          the work has started
//        { exercise }          -> 200 { status: 'done', ... }    an exercise of the collection
//        { ..., licenceKey }      where solutions are paid for; without it: 402
//   GET  ?id=...               -> 200 { status: 'working', id, stage }
//                                 200 { status: 'done', id, solution, by, second, model, effort }
//                                 200 { status: 'failed', error }
//   The id can change while the work goes on: always ask with the id of the last answer.
//   stage: 'astra' | 'claude_checks' | 'claude_solves'
//   by: 'astra' | 'claude' | 'collection'
//   second: null | { result: 'approved' | 'corrected' | 'missing' }
//
// Who does the work, and when Claude is asked, is in api/_flow.js. The two models are in
// api/_solver.js (OpenAI) and api/_claude.js (Anthropic), their instructions in
// api/_instructions.js. Solutions that are already there - the collection of solved exercises, and what was
// solved before - come from api/_solved.js, at once and at no cost. The keys live in Vercel's
// environment and never ship in the page or in the phone app.
//
// FREE OR PAID. The web page is answered 402 until a licence key comes with the question. The
// phone app names itself (X-Direction-Field-App: APP_TOKEN) and is served free until the last
// day of its trial period (APP_FREE_UNTIL). Everybody else pays, and so does everybody when a
// setting is missing. What is free is bounded:
//   1. one solution has a highest cost - SOLUTION_MAX_OUTPUT_TOKENS and CLAUDE_MAX_USD;
//   2. the day has a ceiling in dollars, for both models together, and a number of free
//      solutions for everybody and for one address (api/_ledger.js: 50 / 20 / 3). They are
//      kept in one place for all server instances;
//   3. a count in this instance's memory in front of that, so that a flood does not even
//      reach the account.
// A licence key is a ticket for one solution and is used up only by a solution that is really
// there (api/_tickets.js).
//
// Before 2026-12-28 this endpoint was paid-only, ran on Claude and answered in one call:
//   https://github.com/shir-openu/direction_field/blob/89d64475acd18cb070bd83da961d9a7255c895bf/api/full-solution.js
// The Direction Field had no API at all before 2026-08-17:
//   https://github.com/shir-openu/direction_field/tree/499213fbf0a5a5d62cfb4abe07f0ca3d0199866e

import { gumroadConfigured, gumroadVerifyLicence } from './_gumroad.js';
import { noteBuyer } from './_buyers.js';
import { begin, look, abandon, ID } from './_flow.js';
import { DAILY_LIMIT, DAILY_LIMIT_PER_IP, DAILY_LIMIT_PER_PERSON, PAID, today, markOf, readDay } from './_ledger.js';
import { accessOf, addressOf, questionIn, cors, price } from './_access.js';
import { findSolved, fromCollection } from './_solved.js';
import { ticketName, readTicket, writeTicket, sameQuestion } from './_tickets.js';

// Starts seen by this instance today: a brake in front of the shared account.
const seen = { day: '', total: 0 };
function flooded() {
  const day = today();
  if (seen.day !== day) { seen.day = day; seen.total = 0; }
  return ++seen.total > DAILY_LIMIT * 3;
}

const TOO_MUCH = 'This equation needed more work than one solution is allowed. Try writing it in a simpler form.';
const NO_ANSWER = 'A solution could not be produced for this input.';
const FAILURES = {
  max_output_tokens: TOO_MUCH, budget_reached: TOO_MUCH,
  content_filter: NO_ANSWER, refused: NO_ANSWER, refusal: NO_ANSWER,
  not_found: 'This solution is no longer available. Please ask for it again.',
  not_checked: 'The AI could not find a solution of this equation that passes the check, so none is shown.',
};
const TRIED = 'This equation was tried today, and no solution passed the check. Please try another equation.';
const TRIES = 3;         // equations that may come to nothing with one key; each costs a dollar or two
const ALL_GIVEN = 'All the free solutions of today have been given out. Please come back tomorrow.';
const KEY_IS_GOOD = ' Your key has not been used up: it works tomorrow as well.';
const CLOSED = 'The solution service is not switched on yet.';
const REFUSED = {
  person: [429, `You have already had your ${DAILY_LIMIT_PER_PERSON} free solutions for today. You can ask for more tomorrow. The solved exercises are open all the time.`],
  ip: [429, `From your internet connection ${DAILY_LIMIT_PER_IP} solutions were already asked for today. You can ask for more tomorrow.`],
  all: [429, ALL_GIVEN],
  money: [429, ALL_GIVEN],
  closed: [503, CLOSED],
  tried: [409, TRIED],
};
const REFUSED_PAID = {
  tried: [409, TRIED + ' Your key has not been used up.'],
  money: [503, 'The solution service has reached its limit for today.' + KEY_IS_GOOD],
  closed: [503, CLOSED + KEY_IS_GOOD],
};

const done = (res, r) => res.status(200).json(r);
const working = (res, r) => res.status(202).json({ id: r.id, status: 'working', stage: r.stage });

export default async function handler(req, res) {
  cors(req, res);
  if (req.method === 'OPTIONS') return res.status(200).end();
  const access = accessOf(req);

  if (req.method === 'GET' && req.query?.info) return res.status(200).json({ access, price: access === 'paid' ? price() : '', ...(access === 'free' ? { daily: DAILY_LIMIT_PER_PERSON } : {}) });

  // ---- how does the work stand? ---------------------------------------------------------
  if (req.method === 'GET') {
    const id = String(req.query?.id || '');
    if (!ID.test(id)) return res.status(400).json({ error: 'id is required' });
    try {
      const r = await look(id);
      if (r.status === 'failed') {
        console.error('Solution failed:', id, r.reason);
        return res.status(200).json({ status: 'failed', error: FAILURES[r.reason] || 'A solution could not be produced. Please try again.' });
      }
      return res.status(200).json(r);
    } catch (error) {
      console.error('The work cannot be read:', error?.status, error?.message);
      if (error?.status === 404) return res.status(200).json({ status: 'failed', error: FAILURES.not_found });
      return res.status(502).json({ error: 'The solution service did not answer. It will be asked again.' });
    }
  }

  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  // ---- a solution is asked for ----------------------------------------------------------
  const { points, licenceKey, exercise } = req.body || {};
  // An exercise that was opened from the list: the solution of that very exercise.
  const chosen = typeof exercise === 'string' && /^[\w-]{1,24}$/.test(exercise) ? await fromCollection(exercise) : null;
  if (exercise && !chosen) return res.status(404).json({ error: 'This exercise is not in the collection.' });
  const { eq, error } = questionIn(chosen ? { equation: chosen.equation } : req.body);
  if (error) return res.status(400).json({ error });

  // Shortened to what a screen can show.
  const pts = (Array.isArray(points) ? points : [])
    .filter((p) => Array.isArray(p) && p.length === 2 && p.every((v) => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) < 1e6))
    .slice(0, 3)
    .map((p) => p.map((v) => Number(v.toPrecision(12))));

  try {
    if (access === 'paid') return await sell(req, res, { eq, pts, chosen, licenceKey });

    const ready = chosen || await findSolved(eq);
    if (ready) return done(res, ready);
    if (Number(req.body?.today) >= DAILY_LIMIT_PER_PERSON) return res.status(REFUSED.person[0]).json({ error: REFUSED.person[1] });
    if (flooded()) return res.status(429).json({ error: ALL_GIVEN });
    const r = await begin({ equation: eq, points: pts }, markOf(addressOf(req), today()));
    if (r.refused) {
      console.error('Not started:', r.refused);   // the address itself is not written anywhere
      const [code, words] = REFUSED[r.refused];
      return res.status(code).json({ error: words });
    }
    return working(res, r);
  } catch (e) {
    console.error('Nothing could be started:', e?.status, e?.code, e?.message);
    const busy = e?.code === 'ledger_busy';
    if (access === 'paid') await noteBuyer(req, 'closed', eq);
    return res.status(503).json({ error: (busy ? 'Very many are asking at this moment. Please press again in a minute.' : 'The solution service is resting for now. Please try again later.') + (access === 'paid' ? ' Your key has not been used up.' : '') });
  }
}

// ---- the paid way: one licence key, one solution -----------------------------------------
async function sell(req, res, { eq, pts, chosen, licenceKey }) {
  const note = (what) => noteBuyer(req, what, eq);
  if (!gumroadConfigured()) {
    console.error('GUMROAD_PRODUCT_ID is not set');
    return res.status(503).json({ error: 'Payment is not configured yet' });
  }
  if (typeof licenceKey !== 'string' || !licenceKey.trim()) return res.status(402).json({ error: 'payment_required', price: price() });

  const licence = await gumroadVerifyLicence(licenceKey.trim());
  if (!licence.ok) {
    console.error('Licence verify failed:', licence.status);
    await note(licence.status >= 500 ? 'gumroad' : 'key');
    if (licence.status >= 500) return res.status(503).json({ error: 'The payment service does not answer at the moment. Please try again in a minute. Your key has not been used up.' });
    return res.status(402).json({ error: 'That licence key was not recognised. Copy it once more from the receipt, whole.' });
  }
  if (licence.refunded) { await note('refunded'); return res.status(402).json({ error: 'This payment was refunded.' }); }

  const name = ticketName(licenceKey);
  const ticket = await readTicket(name);
  const before = ticket.data;
  if (before) {
    const same = sameQuestion(before.equation, eq);
    if (same) {
      const ready = chosen || await findSolved(eq);
      if (ready) return done(res, ready);
    }
    const r = await stands(before);
    if (same && r && r.status === 'done') return done(res, r);
    if (same && r && r.status === 'working') return working(res, r);
    if (r) await note('used');
    if (r) return res.status(409).json({ error: 'This key has already been used, for the equation  ' + before.equation + '  . With that equation it still opens its solution, as often as you like.' });
    // The solution this key was used for has failed or is gone: the key is good again.
  }

  const at = today() + ' ' + new Date().toISOString();       // the day of the account, and the moment
  const busy = () => res.status(409).json({ error: 'This key is being used in another window at this moment. Please try again in a minute.' });
  const ready = chosen || await findSolved(eq);
  if (ready) {
    if (!(await writeTicket(name, { equation: eq, id: ready.id, at, tries: (before && before.tries) || 0 }, ticket.etag))) return busy();
    await note(before ? 'again' : 'bought');
    return done(res, ready);
  }

  const tries = before ? (before.tries || 1) + 1 : 1;
  if (tries > TRIES) {
    await note('giveback');
    return res.status(409).json({ error: 'With this key ' + TRIES + ' equations were tried and none could be solved and checked. Please ask for your money back: answer the receipt that Gumroad sent you.' });
  }
  const r = await begin({ equation: eq, points: pts }, PAID);
  if (r.refused) {
    console.error('A paid solution was not started:', r.refused);
    await note('closed');
    const [code, words] = REFUSED_PAID[r.refused] || REFUSED_PAID.closed;
    return res.status(code).json({ error: words });
  }
  if (!(await writeTicket(name, { equation: eq, id: r.id, at, tries }, ticket.etag))) { if (!r.joined) await abandon(r.id); return busy(); }
  await note(before ? 'again' : 'bought');
  return working(res, r);
}

// How the solution of an earlier purchase stands; null when it came to nothing.
async function stands(before) {
  if (/^(pool|kept):/.test(before.id)) return { status: 'elsewhere' };
  try {
    const r = await look(before.id);
    return r.status !== 'failed' ? r : r.reason === 'not_found' ? await gone(before) : null;
  } catch (e) { if (e?.status === 404) return gone(before); throw e; }
}
// The models keep their work for some days only. After that the account of the day tells whether
// it came to nothing; if not, the key has had its solution.
async function gone(before) {
  const jobs = (await readDay(String(before.at).slice(0, 10))).jobs || {};
  const [astra, claude] = before.id.split('~'), job = jobs[astra] || jobs[claude];
  return !job || job.failed || job.refused ? null : { status: 'elsewhere' };
}
