// api/join.js - the form of the students who join the test of the phone app (join/index.html).
//
//   POST { email, phone, study, equation, adult: true }  ->  200 { ok: true }
//
// Whoever sends it is shown the way to the app at once. The details are sealed here with the
// public half of a key (_join_key.js): nobody can read them on the server, not even its owner.
// They are kept with the day's account (_ledger.js), like the reports; the owner's computer
// fetches them within a quarter of an hour (spending.js) and opens them there.

import { publicEncrypt, constants, createCipheriv, randomBytes } from 'node:crypto';
import { addressOf, cors } from './_access.js';
import { changeDay, markOf, today } from './_ledger.js';
import { JOIN_PUBLIC_KEY } from './_join_key.js';
import { courseEquation, equationError } from '../join/equation.js';

// A whole college can stand behind one address, so an address may send many.
const PER_ADDRESS = 60, PER_DAY = 300;
export const STUDIES = ['btech', 'bsc', 'msc', 'exam', 'other'];

// Forms seen by this instance today: a brake in front of the shared account.
const seen = { day: '', total: 0 };

const plain = (v) => (typeof v === 'string' ? v.trim() : '');

// What was written, or the sentence that says what is missing.
// The testers of Danit's phone application (danit-phone-app/testers/) use the same form, sealing and list. They study
// nothing and have no equation; their phone number and their first language are optional.
function danitIn(body) {
  const email = plain(body.email).toLowerCase(), phone = plain(body.phone).replace(/[\s().-]/g, ''), language = plain(body.language).replace(/[^\p{L}\p{M} ,-]/gu, '').slice(0, 40).trim();
  if (!/^[a-z0-9._%+-]{1,64}@[a-z0-9.-]{1,60}\.[a-z]{2,20}$/.test(email)) return { error: 'Please write the e-mail address of the Google account on your phone.' };
  if (phone && !/^\+?\d{8,15}$/.test(phone)) return { error: 'Please check your phone number, or leave it empty.' };
  if (body.adult !== true) return { error: 'The test is for people who are 18 or older. Please tick the box.' };
  return { email, phone, study: 'danit', equation: language ? 'first language: ' + language : '' };
}

export function detailsIn(body) {
  if (body?.app === 'danit') return danitIn(body);
  const email = plain(body?.email).toLowerCase(), phone = plain(body?.phone).replace(/[\s().-]/g, ''), study = plain(body?.study);
  if (!/^[a-z0-9._%+-]{1,64}@[a-z0-9.-]{1,60}\.[a-z]{2,20}$/.test(email)) return { error: 'Please write the e-mail address of the Google account on your phone.' };
  if (!/^\+?\d{8,15}$/.test(phone)) return { error: 'Please write your phone number, digits only.' };
  if (!STUDIES.includes(study)) return { error: 'Please choose what you study.' };
  const equation=courseEquation(body?.equation);
  if (!equation) return { error: equationError };
  if (body?.adult !== true) return { error: 'The test is for people who are 18 or older. Please tick the box.' };
  return { email, phone, study, equation };
}

// JWE compact serialization. Wrap a fresh content key with the same public key
// as the earlier forms, so the entire Unicode form fits in one sealed record.
const protectedHeader=Buffer.from(JSON.stringify({alg:'RSA-OAEP-256',enc:'A256GCM'})).toString('base64url');
export function seal(details,publicKey=JOIN_PUBLIC_KEY) {
  const key=randomBytes(32), iv=randomBytes(12);
  const wrapped=publicEncrypt({key:publicKey,padding:constants.RSA_PKCS1_OAEP_PADDING,oaepHash:'sha256'},key);
  const cipher=createCipheriv('aes-256-gcm',key,iv);
  cipher.setAAD(Buffer.from(protectedHeader,'ascii'));
  const encrypted=Buffer.concat([cipher.update(JSON.stringify(details),'utf8'),cipher.final()]);
  return [protectedHeader,...[wrapped,iv,encrypted,cipher.getAuthTag()].map(v=>v.toString('base64url'))].join('.');
}

export default async function handler(req, res) {
  cors(req, res);
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  if (plain(req.body?.website)) return res.status(200).json({ ok: true });     // a field nobody sees: only programs fill it
  const details = detailsIn(req.body);
  if (details.error) return res.status(400).json({ error: details.error });

  const day = today(), who = markOf(addressOf(req), day), danit = details.study === 'danit', same = markOf((danit ? 'join danit ' : 'join ') + details.email, day);
  const enough = () => res.status(429).json({ error: 'Very many students joined today. Please try again tomorrow.' });
  if (seen.day !== day) { seen.day = day; seen.total = 0; }
  if (++seen.total > PER_DAY * 3) return enough();
  try {
    let kept;
    await changeDay(day, (data) => {
      const all = data.joined || [];
      if (all.some((j) => j.same === same)) { kept = true; return false; }      // sent twice: once is enough
      kept = all.length < PER_DAY && all.filter((j) => j.who === who).length < PER_ADDRESS;
      if (!kept) return false;
      data.joined = [...all, { at: new Date().toISOString(), who, same, sealed: seal(details), ...(danit ? { app: 'danit' } : {}) }];
    });
    return kept ? res.status(200).json({ ok: true }) : enough();
  } catch (e) {
    console.error('A form could not be kept:', e?.message);
    return res.status(503).json({ error: 'The form could not be sent. Please try again in a minute.' });
  }
}
