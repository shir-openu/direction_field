// Who is asking, what was typed, and who may call from a browser: the same for every endpoint.

import { readEquation } from './_check.js';
import { today } from './_ledger.js';

const PAGE_ORIGIN = 'https://shir-openu.github.io';

// What one solution costs, in words: "$3". It has to say what the Gumroad product says.
export function price() { return process.env.SOLUTION_PRICE || ''; }

// Does the question come from the phone app?
export function isApp(req) { return !!process.env.APP_TOKEN && req.headers['x-direction-field-app'] === process.env.APP_TOKEN; }

// 'free' or 'paid': see the head of api/full-solution.js. Only the phone app is served free, and
// only until the last day of its trial period (APP_FREE_UNTIL, 2027-01-31 for example; that day
// is still free). A setting that is missing or misspelled can never give solutions away.
// SOLUTION_ACCESS=free is for the tests on a developer's computer; the live server ignores it.
export function accessOf(req) {
  if (process.env.SOLUTION_ACCESS === 'free' && process.env.VERCEL_ENV !== 'production') return 'free';
  const last = process.env.APP_FREE_UNTIL || '';
  const trial = /^\d{4}-\d{2}-\d{2}$/.test(last) && today() <= last;
  return trial && isApp(req) ? 'free' : 'paid';
}

// The address the question comes from. It is never written down: see markOf in _ledger.js.
export function addressOf(req) {
  return String(req.headers['x-forwarded-for'] || req.headers['x-real-ip'] || 'unknown').split(',')[0].trim();
}

// What was typed, or the sentence that says why it cannot be solved. An equation this program
// cannot read is no reason to refuse - the models may well read it - but it has to be one.
export function questionIn(body) {
  const { equation } = body || {};
  if (typeof equation !== 'string' || !equation.trim()) return { error: 'equation is required' };
  const eq = equation.trim();
  if (eq.length > 300) return { error: 'The equation is too long.' };
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(eq)) return { error: 'The equation holds characters that cannot be used.' };
  const r = readEquation(eq);
  if (!r.ok && !r.unknown) return { error: r.error };
  return { eq };
}

export function cors(req, res) {
  const origin = req.headers.origin || '';
  // Anything but production also answers a page served from this computer, for testing. A
  // page that a preview deployment serves itself is of the same origin and needs none.
  const local = process.env.VERCEL_ENV !== 'production' && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
  res.setHeader('Access-Control-Allow-Origin', local ? origin : PAGE_ORIGIN);
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Direction-Field-App');
}
