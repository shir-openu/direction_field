// How it went for people who wanted to buy a solution on the web page. For the owner, not for the
// public: api/spending.js hands it over, and a small window on the owner's computer says when
// somebody bought, and when somebody wanted to buy and could not.
//
//   shown      the price was shown
//   bought     a new key was accepted for its equation
//   again      a key whose equation had come to nothing, for another equation
//   key        a key was not recognised
//   used       a key that had already opened another equation
//   refunded   the payment of this key was given back
//   gumroad    Gumroad did not answer
//   closed     nothing could be sold or started: the day's ceiling, the service rests, an error
//   giveback   three equations came to nothing with one key: this buyer gets the money back
//
// A paid solution that came to nothing is in the day's jobs and is not noted a second time.
//
// It is kept in the account of the day: the moment, what happened, the equation, and the one-way
// mark of the address of that day, which only keeps one address from filling the list. Never the
// key. The same step for the same equation is noted once a day. A note that cannot be written
// holds nobody up and stops no purchase.

import { addressOf } from './_access.js';
import { changeDay, markOf, today } from './_ledger.js';

const PER_ADDRESS = 12;                      // lines a day
const LOOKS = 40, STEPS = 60;                // all together: prices that were shown, and everything else,
                                             // so that many looks never leave out somebody who was stopped
const PATIENCE = 3000;                       // ms; a buyer does not wait longer than this for a note

export async function noteBuyer(req, what, equation) {
  if (req.body?.own === true) return;        // the owner's own browser (beacon.js marks it)
  try {
    const day = today(), who = markOf(addressOf(req), day), eq = String(equation || '').slice(0, 300);
    const written = changeDay(day, (data) => {
      const all = data.buyers || [], mine = all.filter((b) => b.who === who), look = what === 'shown';
      if (all.filter((b) => (b.what === 'shown') === look).length >= (look ? LOOKS : STEPS) || mine.length >= PER_ADDRESS || mine.some((b) => b.what === what && b.equation === eq)) return false;
      data.buyers = [...all, { at: new Date().toISOString(), who, what, equation: eq }];
    });
    written.catch(() => {});                 // when it fails after the waiting is over
    let timer;
    await Promise.race([written, new Promise((r) => { timer = setTimeout(r, PATIENCE); })]);
    clearTimeout(timer);
  } catch (e) {
    console.error('A step of a buyer could not be noted:', e?.message);
  }
}
