// Solutions that are already there. Nothing here asks a model, and nothing here costs money.
//
// A pool of solved exercises gives the solution of an identical exercise at once. It has to
// be easy to search and light to load:
//
//   1. the collection - exercises of the course with their solutions, in one compressed
//      file. exercises.json, a small public list, is what the page searches in; the solutions
//      themselves are in the private store and leave it one at a time;
//   2. what the models have solved and the numbers have confirmed. The second student who
//      asks for an equation gets it at once.
//
// "Identical" means the same equation, not the same text: equation-reader.js gives every
// equation a key made of the equation itself, so 2x^2y and 2*x^2*y are one, and so are
// y dx - x dy = 0 and -xy' + y = 0.

import { gunzipSync } from 'node:zlib';
import { readFileSync } from 'node:fs';
import { get, put } from '@vercel/blob';
import { readEquation } from './_check.js';

// A new collection gets a new name, so an old page never reads half of a new one.
export const COLLECTION = 'pool/collection-2026-12-28-r1.json.gz';
const KEPT = 'solved/v1/';
const inMemory = () => !process.env.BLOB_READ_WRITE_TOKEN && !process.env.BLOB_STORE_ID;
const keeping = () => process.env.SOLUTIONS_KEPT !== 'off';       // off: every question goes to a model
const memory = new Map();       // on a developer's computer, without a store
const complain = (event, e) => console.error(event + ':', e?.status ?? '', String(e?.message || e).slice(0, 200));

/* ---- the collection ---- */
let collection = null;          // { byId, byName, byKey }, read once by each server instance
async function readCollection() {
  let zipped;
  if (process.env.COLLECTION_FILE) zipped = readFileSync(process.env.COLLECTION_FILE);
  else if (inMemory()) return { byId: new Map(), byName: new Map(), byKey: new Map() };
  else {
    const r = await get(COLLECTION, { access: 'private' });
    if (!r || r.statusCode !== 200) throw new Error('the collection is not in the store');
    zipped = Buffer.from(await new Response(r.stream).arrayBuffer());
  }
  const list = JSON.parse(gunzipSync(zipped).toString('utf8'));
  // An exercise with a condition ends with the solution of that condition: it is found only by
  // the same condition. One without a condition serves every condition: the page finds the constant.
  const byId = new Map(), byName = new Map(), byKey = new Map();
  for (const e of list) {
    byId.set(e.id, e);
    const r = readEquation(e.equation), name = r.ok ? nameOf(r) : null;
    if (name && !byName.has(name.exact)) byName.set(name.exact, e);
    if (name && name.exact === name.general && !byKey.has(name.general)) byKey.set(name.general, e);
  }
  return { byId, byName, byKey };
}
function theCollection() {
  if (!collection) collection = readCollection().catch((e) => { collection = null; complain('COLLECTION', e); return { byId: new Map(), byName: new Map(), byKey: new Map() }; });
  return collection;
}

/* ---- names ---- */
// The key of the equation, and of the condition when one was typed: a solution that was
// written for y(0) = 1 speaks about it.
function nameOf(r) {
  const key = r.key();
  if (!key) return null;
  if (r.order > 1) {
    // A boundary-value answer is reusable only with the same parameter values
    // and the same derivative data. Never fall back to an unconstrained family.
    const params = Object.entries(r.givenConstants).sort(([a], [b]) => a.localeCompare(b));
    const data = r.conditions.map(c => [c.d, c.x, c.value]).sort((a,b) => a[0]-b[0] || a[1]-b[1] || a[2]-b[2]);
    // Old symbolic, boundary and variable-coefficient answers predate the new
    // checks and series instructions. Keep ordinary constant-coefficient hits.
    const variableCoefficients = !r.linearCoefficients || r.linearCoefficients.slice(1).some(s => /\bx\b/.test(s));
    const version = Object.keys(r.constants).length || data.length || variableCoefficients ? '~v2' : '';
    const exact = key + version + '~' + (params.map(pair => pair.join('_')).join('__') + '~' + data.map(row => row.join('_')).join('__')).replace(/[^0-9a-z_.~\-]/gi, '');
    return { general: exact, exact };
  }
  const at = r.initial.map((p) => p.map((v) => Number(v.toPrecision(9))).join('_')).join('__');
  return { general: key, exact: at ? key + '~' + at.replace(/[^0-9a-z_.\-]/gi, '') : key };
}

// One short name for a question, or '' when its equation cannot be read: api/_flow.js uses it to
// see that somebody is asking for the same thing at this very moment.
export function nameOfQuestion(equation) {
  const r = readEquation(equation), name = r.ok ? nameOf(r) : null;
  return name ? name.exact : '';
}

const answer = (e) => ({ status: 'done', id: 'pool:' + e.id, by: 'collection', second: null, model: '', effort: '', solution: e.solution, equation: e.equation });

// The solution of an exercise of the collection, by its number in the list.
export async function fromCollection(id) {
  const e = (await theCollection()).byId.get(String(id));
  return e ? answer(e) : null;
}

// The solution of this equation, if there is one already: { ... } or null.
export async function findSolved(equation) {
  const r = readEquation(equation);
  if (!r.ok) return null;
  const name = nameOf(r);
  if (!name) return null;
  const { byName, byKey } = await theCollection(), own = byName.get(name.exact) || byKey.get(name.general);
  if (own) return answer(own);
  for (const n of keeping() ? new Set([name.exact, name.general]) : []) {
    try {
      const kept = await readKept(n);
      if (kept) return { ...kept, status: 'done', id: 'kept:' + n };
    } catch (e) { complain('KEPT SOLUTIONS', e); return null; }
  }
  return null;
}

async function readKept(name) {
  if (memory.has(name)) return JSON.parse(memory.get(name));
  if (inMemory()) return null;
  const r = await get(KEPT + name + '.json', { access: 'private' });
  if (!r || r.statusCode !== 200) return null;
  const text = await new Response(r.stream).text();
  if (memory.size > 200) memory.clear();
  memory.set(name, text);
  return JSON.parse(text);
}

// What no check confirmed is given to nobody. It is laid aside for the one who looks after this
// program: either the models were wrong, or the check was too strict.
export async function keepRefused(equation, payload, check) {
  if (inMemory()) return;
  const name = 'refused/' + new Date().toISOString().slice(0, 10) + '_' + (nameOfQuestion(equation) || 'not_readable') + '.json';
  try { await put(name, JSON.stringify({ equation, check, ...payload }), { access: 'private', contentType: 'application/json', allowOverwrite: true }); }
  catch (e) { complain('REFUSED SOLUTION NOT LAID ASIDE', e); }
}

// Keeps a solution that was checked. Never an answer in doubt.
export async function keepSolved(equation, payload) {
  const r = readEquation(equation);
  const name = r.ok && keeping() ? nameOf(r) : null;
  if (!name) return false;
  const { status, id, ...rest } = payload;
  if (rest.second && rest.second.result === 'missing') rest.second = null;      // "could not be asked today" is not for tomorrow
  const text = JSON.stringify({ ...rest, equation: String(equation).slice(0, 300), at: new Date().toISOString() });
  try {
    if (!inMemory()) await put(KEPT + name.exact + '.json', text, { access: 'private', contentType: 'application/json', allowOverwrite: false });
    memory.set(name.exact, text);
    return true;
  } catch (e) {
    if (!/already exists/i.test(String(e?.message))) complain('NOT KEPT', e);
    return false;
  }
}
