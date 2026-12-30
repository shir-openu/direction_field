// api/create-checkout.js - step 1 of the paid way: where to send the buyer.
//
// Gumroad needs no server call to start a purchase: the product has a fixed address. This
// endpoint exists so that the address is a setting and not something baked into the page, and
// so that nobody is sent to pay for what cannot be delivered: the equation has to be one, there
// has to be room for a solution in the account of today, and an equation that both models gave
// up today is not sold.
//
//   POST { equation } -> 200 { url, price, ready }      ready: the solution is there already
//
// The equation does not travel with the buyer. Checkout opens in a second tab and the page
// stays put holding it; what comes back is the licence key, pasted by the buyer.

import { gumroadConfigured } from './_gumroad.js';
import { cors, price, questionIn } from './_access.js';
import { PAID, readDay, today, whyNot } from './_ledger.js';
import { givenUp } from './_flow.js';
import { findSolved, nameOfQuestion } from './_solved.js';
import { solverConfigured, MAX_USD } from './_solver.js';
import { claudeConfigured, CLAUDE_MAX_USD } from './_claude.js';
import { noteBuyer } from './_buyers.js';

export default async function handler(req, res) {
  cors(req, res);
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  if (!gumroadConfigured() || !process.env.GUMROAD_PRODUCT_URL || !price()) {
    console.error('GUMROAD_PRODUCT_ID / GUMROAD_PRODUCT_URL / SOLUTION_PRICE are not set');
    return res.status(503).json({ error: 'Payment is not configured yet' });
  }
  const { eq, error } = questionIn(req.body);
  if (error) return res.status(400).json({ error });

  let ready = false;
  try {
    ready = Boolean(await findSolved(eq));
    const open = solverConfigured() || claudeConfigured(), day = ready ? {} : await readDay(today());
    if (!ready && givenUp(day, nameOfQuestion(eq))) {
      await noteBuyer(req, 'closed', eq);
      return res.status(409).json({ error: 'The AI tried this equation today and found no solution that passes the check, so it is not sold. Please try another equation.' });
    }
    if (!ready && (!open || whyNot(day, PAID, solverConfigured() ? MAX_USD : CLAUDE_MAX_USD))) {
      await noteBuyer(req, 'closed', eq);
      return res.status(503).json({ error: 'The solution service has reached its limit for today, so nothing can be bought now. Please come back tomorrow.' });
    }
  } catch (e) {
    console.error('The account cannot be read:', e?.message);
    await noteBuyer(req, 'closed', eq);
    return res.status(503).json({ error: 'The solution service is resting for now. Please try again later.' });
  }

  await noteBuyer(req, 'shown', eq);
  // wanted=true opens Gumroad straight on the checkout rather than the product's description.
  return res.status(200).json({ url: `${process.env.GUMROAD_PRODUCT_URL}?wanted=true`, price: price(), ready });
}
