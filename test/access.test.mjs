// node test/access.test.mjs
// Who pays, what a licence key buys, and what is answered at once - called the way Vercel
// calls the endpoints, against stand-ins for OpenAI and Gumroad on this computer: no key, no
// network, no cost, no purchase.
//
// The stand-in for Gumroad answers in the documented shape of POST /v2/licenses/verify
// ({ success, uses, purchase: { refunded, ... } }; 404 for a key that does not exist).
import { fixture, mode } from './store-fixture.mjs';
import { createServer } from 'node:http';
import { gzipSync } from 'node:zlib';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let failed = 0;
const out = (s) => process.stdout.write(s + '\n');
function expect(name, got, want) {
  const ok = typeof want === 'function' ? want(got) : JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  out((ok ? 'ok   ' : 'FAIL ') + name + (ok ? '' : '   got ' + JSON.stringify(got)));
}
const logged = [];
console.log = (...a) => logged.push(a.join(' '));
console.error = (...a) => logged.push(a.join(' '));

function call(handler, { method = 'POST', body, query = {}, headers = {} } = {}) {
  return new Promise((resolve) => {
    const res = {
      code: 200, headers: {},
      setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
      status(c) { this.code = c; return this; },
      json(o) { resolve({ status: this.code, body: o, headers: this.headers }); return this; },
      end() { resolve({ status: this.code, body: null, headers: this.headers }); return this; },
    };
    Promise.resolve(handler({ method, body, query, headers }, res)).catch((e) => resolve({ status: 'THREW', body: String(e && e.stack || e) }));
  });
}

const solutionOf = (equation, latex, C, y, more) => ({
  equation_as_program: equation, equation_latex: equation, understood: '', classification: 'Separable.', method: 'Separation.',
  steps: [{ text: 'Separate.', math: latex }], has_closed_form: true, final_answer: { latex, remark: '' },
  general_solution: { C_of_x_and_y: C, y_of_x_and_C: y }, check_substitution: [], check_numeric: [], domain: '', irreversible_steps: '', existence_uniqueness: '',
  singular_solutions: [], notes: '', self_assessment: { confidence: 'high', hard: false, reason: '' }, ...more,
});

/* ------------------------------------------------------------------ the stand-ins */
const seen = [];
const openai = { store: new Map(), n: 0, answer: solutionOf("y' = y", 'y=Ce^{x}', 'y*exp(-x)', 'C*exp(x)'), fail: false };
const KEYS = { 'GOOD-6': {}, 'GOOD-7': {}, 'GOOD-8': {}, 'GOOD-1': {}, 'GOOD-2': {}, 'GOOD-3': {}, 'GOOD-4': {}, 'GOOD-5': {}, 'BACK-1': { refunded: true }, 'BACK-2': { chargebacked: true }, 'BACK-3': { disputed: true }, 'WON-1': { disputed: true, dispute_won: true } };
let gumroadDown = false;
const server = createServer(async (req, res) => {
  let raw = '';
  for await (const c of req) raw += c;
  const json = (status, obj) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
  if (req.url === '/gumroad/licenses/verify') {
    const q = new URLSearchParams(raw); seen.push({ gumroad: Object.fromEntries(q) });
    if (gumroadDown) return json(502, { success: false });
    const k = KEYS[q.get('license_key')];
    return k && q.get('product_id') === 'prod' ? json(200, { success: true, uses: 0, purchase: { refunded: false, chargebacked: false, disputed: false, ...k } }) : json(404, { success: false, message: 'That license does not exist for the provided product.' });
  }
  if (req.url === '/gumroad/products/prod') return req.headers.authorization === 'Bearer seller' ? json(200, { success: true, product: { id: 'prod', sales_count: 7 } }) : json(401, { success: false });
  if (req.method === 'POST' && req.url === '/v1/responses') {
    const body = JSON.parse(raw), id = 'resp_' + String(++openai.n).padStart(4, '0');
    seen.push({ start: id, question: JSON.parse(body.input[1].content) });
    const r = { id, object: 'response', model: body.model, status: 'in_progress', output: [], metadata: body.metadata };
    openai.store.set(id, r); return json(200, r);
  }
  const m = /^\/v1\/responses\/([^/?]+)(\/cancel)?/.exec(req.url);
  if (m && openai.store.has(m[1])) { if (m[2]) { openai.store.get(m[1]).status = 'cancelled'; seen.push({ cancel: m[1] }); } return json(200, openai.store.get(m[1])); }
  return json(404, { error: { message: 'Response not found.', type: 'invalid_request_error', param: null, code: 'not_found' } });
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = 'http://127.0.0.1:' + server.address().port;
const finish = (id, solution) => Object.assign(openai.store.get(id), { status: 'completed', output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: JSON.stringify(solution) }] }], usage: { input_tokens: 1500, output_tokens: 5000 } });
const breakOff = (id) => Object.assign(openai.store.get(id), { status: 'failed', error: { code: 'server_error', message: 'The model failed.' } });
const starts = () => seen.filter((s) => s.start).length;

/* ------------------------------------------------------------------ a small collection */
const { read } = await import('../equation-reader.js').then(() => globalThis.DFRead);
const own = [
  { id:'h001', equation:"y''+7y'+12y=0", by:'astra', model:'fixture-model', effort:'fixture-effort',
    second:{result:'approved'}, second_model:'fixture-checker', solution:{notes:'AI exercise'} },
  { id: 'ex1', equation: "y' = 2xy", solution: solutionOf("y' = 2*x*y", 'y=Ce^{x^{2}}', 'y*exp(-x^2)', 'C*exp(x^2)', { notes: 'from the collection' }) },
  { id: 'ex2', equation: "y' = x/y", solution: solutionOf("y' = x/y", 'y^{2}-x^{2}=C', 'y^2 - x^2', null, { notes: 'from the collection' }) },
  { id: 'ex3', equation: "y' = 3y, y(0) = 2", solution: solutionOf("y' = 3*y", 'y=2e^{3x}', 'y*exp(-3*x)', 'C*exp(3*x)', { notes: 'for y(0) = 2' }) },
  { id: 'ex4', equation: "y' = 3y, y(1) = 0", solution: solutionOf("y' = 3*y", 'y=0', 'y*exp(-3*x)', 'C*exp(3*x)', { notes: 'for y(1) = 0' }) },
].map((e) => ({ ...e, key: read(e.equation).key() }));
const file = join(mkdtempSync(join(tmpdir(), 'df-')), 'collection.json.gz');
writeFileSync(file, gzipSync(JSON.stringify(own)));

for (const k of ['SOLUTION_ACCESS', 'APP_TOKEN', 'APP_FREE_UNTIL', 'SOLUTION_PRICE', 'GUMROAD_PRODUCT_ID', 'GUMROAD_PRODUCT_URL', 'SOLUTIONS_KEPT', 'ANTHROPIC_API_KEY', 'SPENDING_KEY', 'VERCEL_ENV', 'DAILY_USD_LIMIT', 'SOLUTION_DAILY_LIMIT', 'SOLUTION_DAILY_LIMIT_PER_IP', 'SOLUTION_MODEL', 'SOLUTION_EFFORT', 'SOLUTION_MAX_OUTPUT_TOKENS']) delete process.env[k];
Object.assign(process.env, { OPENAI_API_KEY: 'test', OPENAI_BASE_URL: base + '/v1', GUMROAD_API: base + '/gumroad', COLLECTION_FILE: file, DAILY_USD_LIMIT: '25' });

const { default: handler } = await import('../api/full-solution.js');
const { default: checkout } = await import('../api/create-checkout.js');
let ip = 0;
const ask = (body, headers = {}) => call(handler, { body, headers: { 'x-forwarded-for': '1.0.0.' + (++ip), ...headers } });
const get = async (id) => (await call(handler, { method: 'GET', query: { id } })).body;
const info = async (headers) => (await call(handler, { method: 'GET', query: { info: '1' }, headers })).body;

/* =================================================================== 1. free: only where it is said */
expect('without any setting a solution has its price: nothing is free by mistake', (await info()).access, 'paid');
for (const v of ['Free', 'true', 'none', '']) { process.env.SOLUTION_ACCESS = v; expect('   also with SOLUTION_ACCESS=' + (v || '(empty)'), (await info()).access, 'paid'); }
process.env.SOLUTION_ACCESS = 'free';
process.env.VERCEL_ENV = 'production';
expect('the live server does not know SOLUTION_ACCESS=free at all', (await info()).access, 'paid');
delete process.env.VERCEL_ENV;
expect('SOLUTION_ACCESS=free, for tests on a developer\'s computer', await info(), { access: 'free', price: '', daily: 10 });
let r = await ask({ equation: "dy/dx=2x y" });
expect('an exercise of the collection comes back at once, however it is typed', [r.status, r.body.status, r.body.by, r.body.solution.notes, starts()], [200, 'done', 'collection', 'from the collection', 0]);
r = await ask({ equation: "y' = 2xy, y(0) = 3" });
expect('   with a condition behind it too', [r.status, r.body.by], [200, 'collection']);
r = [await ask({ equation: "dy/dx = 3y, y(0)=2" }), await ask({ equation: "y' = 3y, y(1) = 0" })];
expect('an exercise with a condition is found by that very condition', r.map((q) => q.body.solution?.notes), ['for y(0) = 2', 'for y(1) = 0']);
{
  const { findSolved } = await import('../api/_solved.js');
  expect('   and by no other one, and not without it', [await findSolved("y' = 3y, y(0) = 5"), await findSolved("y' = 3y")], [null, null]);
}
r = await ask({ exercise: 'ex2' });
expect('   and by its number in the list', [r.status, r.body.id, r.body.solution.final_answer.latex], [200, 'pool:ex2', 'y^{2}-x^{2}=C']);
for (const body of [{exercise:'h001'},{equation:"y'' + 7*y' + 12*y = 0"}]) {
  const result=await ask(body), a=result.body;
  expect('higher collection by ID or equation preserves authorship and starts no solver',
    [result.status,a.id,a.by,a.model,a.effort,a.second.result,a.second_model,starts()],
    [200,'pool:h001','astra','fixture-model','fixture-effort','approved','fixture-checker',0]);
}
expect('   a number that is not there: 404', (await ask({ exercise: 'nope' })).status, 404);
// Exercise the student's actual trial-app route. Trace the first button press, a waiting
// poll and the verified finish independently of the second student's intervening request.
delete process.env.SOLUTION_ACCESS;
Object.assign(process.env, { APP_TOKEN: 'fixture-phone', APP_FREE_UNTIL: '2099-12-31' });
const redisSteps = (start) => fixture.trace.slice(start).filter((e) => e.service === 'redis')
  .map((e) => e.op + ' ' + e.name.split('/')[0]);
const buttonAt = fixture.trace.length;
r = await ask({ equation: "y' = y" }, { 'x-direction-field-app': 'fixture-phone' });
const buttonCommands = redisSteps(buttonAt);
expect('an equation that nobody has solved yet goes to the model', [r.status, r.body.stage, starts()], [202, 'astra', 1]);
const waitingAt = fixture.trace.length;
expect('a waiting poll is still working', (await get(r.body.id)).status, 'working');
const waitingCommands = redisSteps(waitingAt);
delete process.env.APP_TOKEN;
delete process.env.APP_FREE_UNTIL;
process.env.SOLUTION_ACCESS = 'free';
r = await ask({ equation: "y'=y" });
expect('   a second student who asks meanwhile waits for the same solution', [r.status, r.body.id, starts()], [202, 'resp_0001', 1]);
finish('resp_0001', openai.answer);
const finishAt = fixture.trace.length;
expect('   done, and checked by the numbers', [(await get('resp_0001')).status, starts()], ['done', 1]);
if (mode === 'redis') {
  const finishCommands = redisSteps(finishAt);
  expect('trial app: measured Redis commands from the button to the kept solution',
    [buttonCommands, waitingCommands, finishCommands],
    [['GET solved', 'GET ledger', 'GET ledger', 'SET ledger'], [], ['GET ledger', 'EVAL ledger', 'SET solved']]);
}
r = await ask({ equation: "\\frac{dy}{dx} = y" });
expect('   from now on it is there at once, for everybody', [r.status, r.body.status, r.body.by, r.body.model, starts()], [200, 'done', 'astra', 'gpt-6.2-astra', 1]);
expect('   the student is not told what it cost or what Astra thought', /cost|self_assessment|usage/.test(JSON.stringify(r.body)), false);
r = await ask({ equation: "y' = 3y" });
finish(r.body.id, openai.answer);           // the formula of y' = y: wrong here
let c = starts(), told = await get(r.body.id);
expect('a solution that the numbers refute is given to nobody', [told.status, 'solution' in told, /none is shown/.test(told.error)], ['failed', false, true]);
r = await ask({ equation: "y' - 3y = 0" });
expect('   and the equation is not tried a second time today', [r.status, /no solution passed the check/.test(r.body.error), starts() - c], [409, true, 0]);
r = await ask({ equation: "y' = 3y + 1" });
breakOff(r.body.id); await get(r.body.id);
r = await ask({ equation: "y' = 3y + 1" });
expect('one that broke off may be tried once more', r.status, 202);
breakOff(r.body.id); await get(r.body.id);
expect('   and not a third time', (await ask({ equation: "y' = 3y + 1" })).status, 409);
c = starts();
const row = await Promise.all(Array.from({ length: 30 }, () => ask({ equation: "y' = x^2 y" })));
expect('a class of 30 types the equation on the blackboard at the same moment: all are served by one solution', [new Set(row.map((s) => s.status)).size, row[0].status, new Set(row.map((s) => s.body.id)).size, starts() - c], [1, 202, 1, 1]);
r = await ask({ equation: "y' = y, y(0) = 2" });
expect('a kept solution also answers the question with a condition', [r.status, r.body.solution.final_answer.latex], [200, 'y=Ce^{x}']);
expect('an equation that the program cannot read still goes to the model', (await ask({ equation: "y' = erf(x)" })).status, 202);
r = await ask({ equation: "y' = x2" });
expect('what is no equation, or can only be guessed, is refused with a sentence', [r.status, /Is "x2" a power/.test(r.body.error)], [400, true]);

/* =================================================================== 2. paid: the page on GitHub */
delete process.env.SOLUTION_ACCESS;
Object.assign(process.env, { APP_TOKEN: 'the-phone-app', SOLUTION_PRICE: '$3' });
const APP = { 'x-direction-field-app': 'the-phone-app' };
expect('the page is told that it is paid, and the price', await info(), { access: 'paid', price: '$3' });
// The phone app: free only while its trial period runs. The day is the day in Israel.
const dayFromNow = (n) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' }).format(new Date(Date.now() + n * 864e5));
for (const [until, access, why] of [[undefined, 'paid', 'no last day is set'], ['', 'paid', 'it is empty'], ['soon', 'paid', 'it is no date'], ['2027-1-5', 'paid', 'it is written another way'],
  [dayFromNow(-1), 'paid', 'the trial ended yesterday'], [dayFromNow(0), 'free', 'its last day is today'], [dayFromNow(30), 'free', 'it still runs']]) {
  if (until === undefined) delete process.env.APP_FREE_UNTIL; else process.env.APP_FREE_UNTIL = until;
  expect('   the phone app, ' + why + ': ' + access, (await info(APP)).access, access);
  expect('      and the page, also in a phone\'s browser: paid', (await info({ 'user-agent': 'Mozilla/5.0 (Linux; Android 16) Mobile' })).access, 'paid');
}
expect('   another name is not', (await info({ 'x-direction-field-app': 'guess' })).access, 'paid');
expect('before Gumroad is set: 503', (await ask({ equation: "y' = y" })).status, 503);
process.env.GUMROAD_PRODUCT_ID = 'prod';
let n = starts();
r = await ask({ equation: "y' = y^2 + 1" });
expect('no licence key: 402, and nothing is started', [r.status, r.body, starts() - n], [402, { error: 'payment_required', price: '$3' }, 0]);
r = await ask({ equation: "y' = y" });
expect('   also for a solution that is there already', r.status, 402);
expect('   and for an exercise of the collection', (await ask({ exercise: 'ex2' })).status, 402);
r = await ask({ equation: "y' = x/y" }, APP);
expect('the phone app, during its trial, gets the same free', [r.status, r.body.by], [200, 'collection']);
process.env.APP_FREE_UNTIL = dayFromNow(-1);
r = await ask({ equation: "y' = x/y" }, APP);
expect('   and after its trial it is asked to pay, also for what is there already', [r.status, r.body.error], [402, 'payment_required']);
process.env.APP_FREE_UNTIL = dayFromNow(30);

/* =================================================================== 3. a licence key is a ticket for one solution */
r = await ask({ equation: "y' = y", licenceKey: 'NO-SUCH-KEY' });
expect('a key that Gumroad does not know: 402', [r.status, /not recognised/.test(r.body.error)], [402, true]);
for (const k of ['BACK-1', 'BACK-2', 'BACK-3']) expect('a refunded or disputed payment: 402 (' + k + ')', [(r = await ask({ equation: "y' = y", licenceKey: k })).status, /refunded/.test(r.body.error)], [402, true]);
gumroadDown = true;
r = await ask({ equation: "y' = y", licenceKey: 'GOOD-1' });
expect('Gumroad does not answer: 503, and the buyer is told that the key is still good', [r.status, /has not been used up/.test(r.body.error)], [503, true]);
gumroadDown = false;

r = await ask({ equation: "y' = y", licenceKey: 'GOOD-1' });
expect('a good key opens a solution that is there already', [r.status, r.body.status], [200, 'done']);
expect('   the key is only looked up, not counted, at Gumroad', seen.filter((s) => s.gumroad).at(-1).gumroad, { product_id: 'prod', license_key: 'GOOD-1', increment_uses_count: 'false' });
expect('   the same key and equation again: the same solution again', (await ask({ equation: "dy/dx = y", licenceKey: ' good-1 '.trim().toUpperCase() })).status, 200);
r = await ask({ equation: "y' = x/y", licenceKey: 'GOOD-1' });
expect('   the same key for another equation: 409, and the first one is named', [r.status, r.body.error.includes("y' = y")], [409, true]);

n = starts();
r = await ask({ equation: "y' = -4y", licenceKey: 'GOOD-2' });
const first = r.body.id;
expect('a good key starts the work', [r.status, r.body.stage, starts() - n], [202, 'astra', 1]);
r = await ask({ equation: "y' + 4y = 0", licenceKey: 'GOOD-2' });
expect('   the page was closed, the key is typed again: the same work, not a second one', [r.status, r.body.id, starts() - n], [202, first, 1]);
expect('   meanwhile the key opens nothing else', (await ask({ equation: "y' = 7", licenceKey: 'GOOD-2' })).status, 409);
breakOff(first);
expect('   the solution fails', (await get(first)).status, 'failed');
r = await ask({ equation: "y' = 5y", licenceKey: 'GOOD-2' });
expect('   then the key is good again, for any equation', [r.status, starts() - n], [202, 2]);
finish(r.body.id, solutionOf("y' = 5*y", 'y=Ce^{5x}', 'y*exp(-5*x)', 'C*exp(5*x)'));
expect('   and this time it is there', (await get(r.body.id)).status, 'done');
expect('   and stays there', (await ask({ equation: "y'=5y", licenceKey: 'GOOD-2' })).status, 200);
expect('   the key is now used up', (await ask({ equation: "y'=6y", licenceKey: 'GOOD-2' })).status, 409);

// What is not solved and checked costs the buyer nothing.
r = await ask({ equation: "y' = 21y", licenceKey: 'GOOD-6' });
finish(r.body.id, openai.answer);                    // the formula of y' = y: wrong here
expect('a paid solution that the numbers refute: none is shown', (await get(r.body.id)).status, 'failed');
expect('   the same equation is not started again today, and the key is not used up', [(r = await ask({ equation: "y' = 21y", licenceKey: 'GOOD-6' })).status, /has not been used up/.test(r.body.error)], [409, true]);
process.env.GUMROAD_PRODUCT_URL = 'https://example.gumroad.com/l/x';
expect('   and it is not sold to anybody else today', [(r = await call(checkout, { body: { equation: "21y = y'" } })).status, /not sold/.test(r.body.error)], [409, true]);
r = await ask({ equation: "y' = y", licenceKey: 'GOOD-6' });
expect('   with the same key another equation is solved', [r.status, r.body.status], [200, 'done']);
expect('   and now the key is used up', (await ask({ equation: "y' = x/y", licenceKey: 'GOOD-6' })).status, 409);
for (const k of [31, 32, 33]) { r = await ask({ equation: "y' = " + k + 'y', licenceKey: 'GOOD-7' }); if (r.body.id) { breakOff(r.body.id); await get(r.body.id); } }
n = starts();
r = await ask({ equation: "y' = 34y", licenceKey: 'GOOD-7' });
expect('three equations came to nothing with one key: money back, not a fourth', [r.status, /money back/.test(r.body.error), starts() - n], [409, true, 0]);
r = await ask({ equation: "y' = y", licenceKey: 'GOOD-7' });
expect('   but a solution that is there already is still given for it', r.status, 200);
const paidAt = fixture.trace.length;
r = await ask({ equation: "y' = 41y", licenceKey: 'GOOD-8' });
finish(r.body.id, solutionOf("y' = 41*y", 'y=Ce^{41x}', 'y*exp(-41*x)', 'C*exp(41*x)'));
expect('a paid solution, delivered', (await get(r.body.id)).status, 'done');
if (mode === 'redis') expect('one new paid solution adds the read and creation of its ticket', redisSteps(paidAt),
  ['GET tickets', 'GET solved', 'GET ledger', 'GET ledger', 'EVAL ledger', 'SET tickets', 'GET ledger', 'EVAL ledger', 'GET ledger', 'EVAL ledger', 'SET solved']);
openai.store.delete(r.body.id);
expect('   weeks later, when the models no longer have it: it is still there', (await ask({ equation: "y' = 41y", licenceKey: 'GOOD-8' })).status, 200);
expect('   and the key does not become new again', (await ask({ equation: "y' = 42y", licenceKey: 'GOOD-8' })).status, 409);

n = starts();
const both = await Promise.all([ask({ equation: "y' = 8y", licenceKey: 'GOOD-3' }), ask({ equation: "y' = 9y", licenceKey: 'GOOD-3' })]);
expect('one key sent twice at the same moment: one solution, the other is stopped', [both.map((b) => b.status).sort(), starts() - n, seen.filter((s) => s.cancel).length], [[202, 409], 2, 1]);
expect('a won dispute is a payment', (await ask({ equation: "y' = y", licenceKey: 'WON-1' })).status, 200);
expect('no licence key and no address is written into the log', logged.some((l) => /GOOD-|BACK-|WON-|1\.0\.0\./.test(l)), false);

/* =================================================================== 4. the daily numbers are for what is free */
expect('checkout: the address and the price', (await call(checkout, { body: { equation: "y' = 11y" } })).body, { url: 'https://example.gumroad.com/l/x?wanted=true', price: '$3', ready: false });
expect('   the page is told when the solution is there already', (await call(checkout, { body: { equation: "y' = y" } })).body.ready, true);
delete process.env.SOLUTION_PRICE;
expect('   without a price nothing is sold', (await call(checkout, { body: { equation: "y' = 11y" } })).status, 503);
process.env.SOLUTION_PRICE = '$3';
expect('   nobody is sent to pay for something that is no equation', (await call(checkout, { body: { equation: "y' = x2" } })).status, 400);
let last;
for (let i = 0; i < 40; i++) { last = await ask({ equation: "y' = " + (100 + i) + 'y' }, APP); if (last.status !== 202) break; }
expect('the free solutions of the day are given out at some point', [last.status, /given out/.test(last.body.error)], [429, true]);
const { sums, readDay, today } = await import('../api/_ledger.js');
expect('   here the ceiling in dollars has been reached ($25)', sums(await readDay(today())).total_usd > 23.3, true);
{ // who used it: two addresses; given are the finished ones that were neither refused nor failed
  const done = { usd: 0.05, done: 1 }, open = { usd: 0.3, done: 0 }, id = { id: 'c', usd: 1, done: 1 };
  const s = sums({ jobs: { a: { who: 'm1', astra: done }, b: { who: 'm1', astra: done, refused: 1 }, c: { who: 'm2', astra: open }, d: { who: 'm2', astra: done, claude: id },
    e: { who: 'm2', astra: done, claude: { ...id, done: 0 } }, f: { who: 'paid', astra: done }, g: { who: '', astra: { usd: 0, done: 0 } }, h: { who: 'm1', astra: done, failed: 1 } } });
  expect('   addresses that used the app, solutions given, paid', [s.app_addresses, s.solutions_given, s.paid], [2, 3, 1]);
}
r = await ask({ equation: "y' = 77y", licenceKey: 'GOOD-4' });
expect('a buyer is then told that the key stays good', [r.status, /works tomorrow/.test(r.body.error)], [503, true]);
expect('   and nobody can buy', [(r = await call(checkout, { body: { equation: "y' = 11y" } })).status, /nothing can be bought now/.test(r.body.error)], [503, true]);
r = await ask({ equation: "y' = y", licenceKey: 'GOOD-4' });
expect('   what is there already is still sold', r.status, 200);

/* =================================================================== 5. how it went for people who wanted to buy */
{
  const { readDay, today, changeDay } = await import('../api/_ledger.js');
  const { default: spending } = await import('../api/spending.js');
  const noted = async () => (await readDay(today())).buyers || [];
  const all = await noted(), kinds = new Set(all.map((b) => b.what));
  expect('every step of a buyer above was noted', ['shown', 'bought', 'again', 'key', 'used', 'refunded', 'gumroad', 'closed', 'giveback'].filter((k) => !kinds.has(k)), []);
  expect('   with its equation', all.find((b) => b.what === 'key').equation, "y' = y");
  expect('   one purchase is noted once: GOOD-8 asked three times', all.filter((b) => b.equation === "y' = 41y" && b.what === 'bought').length, 1);
  expect('   and never with the key or the address', /GOOD-|BACK-|WON-|NO-SUCH|1\.0\.0\./.test(JSON.stringify(all)), false);
  await changeDay(today(), (d) => { d.buyers = []; });

  const from = (ip) => ({ 'x-forwarded-for': ip }), look = (equation, ip, more) => call(checkout, { body: { equation, ...more }, headers: from(ip) });
  await look("y' = y", '2.0.0.1'); await look("y' = y", '2.0.0.1'); await look("y' = y", '2.0.0.2');
  expect('the same person who looks at the price twice is noted once, another person too', (await noted()).map((b) => b.what), ['shown', 'shown']);
  r = await look("y' = x/y", '2.0.0.3', { own: true });
  expect('the owner looks at the price: not noted, and the price is shown', [r.status, (await noted()).length], [200, 2]);
  for (let k = 0; k < 15; k++) await ask({ equation: "y' = y + " + k, licenceKey: 'NO-SUCH-' + k }, from('2.0.0.4'));
  expect('one address fills at most twelve lines', (await noted()).length, 14);
  await changeDay(today(), (d) => { d.buyers = Array.from({ length: 40 }, (_, k) => ({ at: '', who: 'x' + k, what: 'shown', equation: '' })); });
  r = await look("y' = y", '2.0.0.5');
  expect('the day has room for 40 looks at the price, and the price is shown after that too', [r.status, (await noted()).length], [200, 40]);
  await ask({ equation: "y' = y", licenceKey: 'NO-SUCH-KEY' }, from('2.0.0.5'));
  expect('   somebody who is stopped is noted all the same', (await noted()).slice(40).map((b) => b.what), ['key']);
  await changeDay(today(), (d) => { d.buyers = Array.from({ length: 60 }, (_, k) => ({ at: '', who: 'x' + k, what: 'key', equation: '' })); });
  r = await ask({ equation: "y' = y", licenceKey: 'NO-SUCH-KEY' }, from('2.0.0.5'));
  expect('   for 60 of them', [r.status, (await noted()).length], [402, 60]);
  await changeDay(today(), (d) => { d.buyers = []; });
  process.env.SOLUTION_ACCESS = 'free';
  await ask({ equation: "y' = y" }, from('2.0.0.6'));
  delete process.env.SOLUTION_ACCESS;
  expect('who gets it free is no buyer', (await noted()).length, 0);

  process.env.SPENDING_KEY = 'the-spending-key';
  await ask({ equation: "y' = y", licenceKey: 'NO-SUCH-KEY' }, from('2.0.0.7'));
  r = await call(spending, { method: 'GET', headers: { authorization: 'Bearer the-spending-key' } });
  expect('the owner is told what happened, without the mark of the address', r.body.buyers.map((b) => [Object.keys(b).join(), b.what, b.equation]), [['at,what,equation', 'key', "y' = y"]]);
  expect('   and which paid solutions came to nothing', r.body.unsolved.length > 0 && r.body.unsolved.every((at) => /^20\d\d-/.test(at)), true);
  const sales = async () => (await call(spending, { method: 'GET', query: { sales: '1' }, headers: { authorization: 'Bearer the-spending-key' } })).body.sales;
  expect('   how many were sold is asked only when it is wanted', 'sales' in r.body, false);
  expect('   without the seller\'s token it is not known', await sales(), null);
  process.env.GUMROAD_ACCESS_TOKEN = 'wrong'; expect('   with a wrong one neither', await sales(), null);
  process.env.GUMROAD_ACCESS_TOKEN = 'seller'; expect('   and with the right one it is Gumroad\'s own number', await sales(), 7);
  delete process.env.GUMROAD_ACCESS_TOKEN;
  expect('   nobody else is', (await call(spending, { method: 'GET', headers: { authorization: 'Bearer guess' } })).status, 404);
  delete process.env.SPENDING_KEY;
}

server.close();
out(failed ? '\nFAILED: ' + failed : '\nALL PASS');
process.exit(failed ? 1 : 0);
