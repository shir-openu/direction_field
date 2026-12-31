// node test/join.test.mjs - the students' form: what is taken, what is refused, and that nothing can be read on the server.
import { fixture, mode } from './store-fixture.mjs';
for (const k of ['OPENAI_API_KEY', 'ANTHROPIC_API_KEY']) delete process.env[k];
process.env.SPENDING_KEY = 'the-spending-key';
const { default: join, detailsIn, seal } = await import('../api/join.js');
const { default: spending } = await import('../api/spending.js');
const { default: report } = await import('../api/report.js');
const { readDay, today } = await import('../api/_ledger.js');

let failed = 0;
const expect = (name, got, want) => {
  const ok = typeof want === 'function' ? want(got) : JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log((ok ? 'ok   ' : 'FAIL ') + name);
};
const call = async (handler, { method = 'POST', body, headers = {}, query = {} }) => {
  const res = { status(s) { this.code = s; return this; }, json(b) { this.body = b; return this; }, end() { return this; }, setHeader() {} };
  await handler({ method, body, headers, query }, res);
  return { status: res.code, body: res.body };
};
const course="y'' + 4y = sin 2x";
const good = { email: 'Asha.Rao@gmail.com', phone: '+91 98765 43210', study: 'btech', equation:course, adult: true };
const send = (change, ip = '3.0.0.1') => call(join, { body: { ...good, ...change }, headers: { 'x-forwarded-for': ip } });
const kept = async () => (await readDay(today())).joined || [];

expect('what was written is put in order', detailsIn({...good,equation:'  '+course+'\n'}), { email: 'asha.rao@gmail.com', phone: '+919876543210', study: 'btech', equation:course });
const spaced="x''(t) = t";
expect('equation control characters are cleaned',detailsIn({...good,equation:"x''(t)\t=\nt"}).equation,spaced);
const longest="y'="+String.fromCodePoint(0x1d465).repeat(297);
const writings=["x''(t)=5","y\u2032\u2032+4y=0","dy/dt=-y","d2y/dx2=2x","d^2y/dx^2+y=0","D^2y+y=0","y^(n)=x","\\ddot{x}+x=0","\u1e8b = 5","x\u0308 = -x","x dy + y dx","y'=20",longest];
expect('ordinary course notations and the Unicode limit are accepted',writings.every(e=>detailsIn({...good,equation:e}).equation===e),true);
const message="Please write one differential equation, for example y'' + 4y = sin 2x";
expect('missing, short, long and non-equations get the requested correction',
  ['',null,{},'a=b',"y'=1",longest+'x','2x+3=4','hello there','ready = 1','INDIA = 3',"y'' + 4y"].every(e=>detailsIn({...good,equation:e}).error===message),true);
expect('a number without the country is taken as well', detailsIn({ ...good, phone: '098765-43210' }).phone, '09876543210');
expect('refused, each with its own sentence', [detailsIn({ ...good, email: 'asha' }), detailsIn({ ...good, email: 'a b@gmail.com' }), detailsIn({ ...good, phone: '12345' }), detailsIn({ ...good, phone: 'call me' }), detailsIn({ ...good, study: 'magic' }), detailsIn({ ...good, adult: false }), detailsIn({ ...good, adult: 'yes' }), detailsIn(null)].map((d) => /Google account|phone number|study|18 or older/.exec(d.error)?.[0]),
  ['Google account', 'Google account', 'phone number', 'phone number', 'study', '18 or older', '18 or older', 'Google account']);
expect('a good form', [(await send({})).status, (await kept()).length], [200, 1]);
expect('   sent twice: kept once', [(await send({}, '3.0.0.9')).status, (await kept()).length], [200, 1]);
expect('   a bad one is not kept', [(await send({ email: 'x' })).status, (await kept()).length], [400, 1]);
expect('   a form without its course equation is not kept',[(await send({equation:''})).status,(await kept()).length],[400,1]);
expect('   a program that fills the hidden field learns nothing and leaves nothing', [(await send({ email: 'bot@x.com', website: 'http://x' })).status, (await kept()).length], [200, 1]);
expect('   another method', (await call(join, { method: 'GET' })).status, 405);
const text = JSON.stringify(await readDay(today()));
expect('contacts and the course equation only appear inside the sealed form', ['asha', '98765', 'btech', '3.0.0',course].filter((s) => text.toLowerCase().includes(s)), []);
expect('   the same details look different each time', seal({ a: 1 }) === seal({ a: 1 }), false);
expect('the longest Unicode equation and contacts fit into one sealed envelope',seal({...good,email:'a'.repeat(64)+'@'+'b'.repeat(60)+'.'+'c'.repeat(20),equation:longest}).split('.').length,5);

const money = (key, method = 'GET') => call(spending, { method, headers: { authorization: 'Bearer ' + key } });
expect('the owner receives them, sealed, and not the marks of the addresses', (await money('the-spending-key')).body.joined.map((j) => [Object.keys(j), j.sealed.split('.').length]), [[['at', 'sealed'], 5]]);
expect('   nobody else does', (await money('wrong')).status, 404);
expect('   and they cost nothing', (await money('the-spending-key')).body.total_usd, 0);

const reportReply = await call(report, { body: { equation: "y'=x", text: 'Fixture report.' } });
const together = await readDay(today());
expect('one report and the sealed join form share the same day', [reportReply.status,
  together.reports.length, together.joined.length, Object.keys(together.joined[0]).sort()],
  [200, 1, 1, ['at', 'same', 'sealed', 'who']]);
if (mode !== 'memory') expect('exactly two writes, both to that single day file', fixture.writes.map((entry) => entry.name),
  ['ledger/' + today() + '.json', 'ledger/' + today() + '.json']);

const crowd = await Promise.all(Array.from({ length: 70 }, (_, i) => send({ email: 's' + i + '@gmail.com' }, '3.0.0.2')));
expect('sixty a day from one address, a whole college', [crowd.filter((c) => c.status === 200).length, crowd.filter((c) => c.status === 429).length], [60, 10]);
// the testers of Danit's application: the same form without study and equation
const danit = { app: 'danit', email: 'Asha.Rao@gmail.com', phone: '', language: 'Hindi', adult: true };
expect('Danit: e-mail and first language are enough', detailsIn(danit), { email: 'asha.rao@gmail.com', phone: '', study: 'danit', equation: 'first language: Hindi' });
expect('Danit: with a phone number, without a language', detailsIn({ ...danit, phone: '+91 98765 43210', language: ' ' }), { email: 'asha.rao@gmail.com', phone: '+919876543210', study: 'danit', equation: '' });
expect('Danit: no tick, no mail address, half a phone number are refused', [{ adult: false }, { email: 'asha' }, { phone: '12345' }].map((x) => Boolean(detailsIn({ ...danit, ...x }).error)), [true, true, true]);
expect('Danit: a formula in the language stays text', detailsIn({ ...danit, language: '=1+1 <b>' }).equation, 'first language: b');
const earlier = (await kept()).length, sentD = await call(join, { body: danit, headers: { 'x-forwarded-for': '3.0.0.9' } }), after = await kept();
expect('Danit: her form is kept, sealed and marked', [sentD.status, after.length - earlier, after.at(-1).app, /Asha|asha/.test(JSON.stringify(after.at(-1)))], [200, 1, 'danit', false]);
console.log(failed ? failed + ' FAILED' : 'ALL PASS');
process.exit(failed ? 1 : 0);
