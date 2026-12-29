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
  console.log((ok ? 'ok   ' : 'FAIL ') + name + (ok ? '' : '   got ' + JSON.stringify(got)));
};
const call = async (handler, { method = 'POST', body, headers = {}, query = {} }) => {
  const res = { status(s) { this.code = s; return this; }, json(b) { this.body = b; return this; }, end() { return this; }, setHeader() {} };
  await handler({ method, body, headers, query }, res);
  return { status: res.code, body: res.body };
};
const good = { email: 'Asha.Rao@gmail.com', phone: '+91 98765 43210', study: 'btech', adult: true };
const send = (change, ip = '3.0.0.1') => call(join, { body: { ...good, ...change }, headers: { 'x-forwarded-for': ip } });
const kept = async () => (await readDay(today())).joined || [];

expect('what was written is put in order', detailsIn(good), { email: 'asha.rao@gmail.com', phone: '+919876543210', study: 'btech' });
expect('a number without the country is taken as well', detailsIn({ ...good, phone: '098765-43210' }).phone, '09876543210');
expect('refused, each with its own sentence', [detailsIn({ ...good, email: 'asha' }), detailsIn({ ...good, email: 'a b@gmail.com' }), detailsIn({ ...good, phone: '12345' }), detailsIn({ ...good, phone: 'call me' }), detailsIn({ ...good, study: 'magic' }), detailsIn({ ...good, adult: false }), detailsIn({ ...good, adult: 'yes' }), detailsIn(null)].map((d) => /Google account|phone number|study|18 or older/.exec(d.error)?.[0]),
  ['Google account', 'Google account', 'phone number', 'phone number', 'study', '18 or older', '18 or older', 'Google account']);
expect('a good form', [(await send({})).status, (await kept()).length], [200, 1]);
expect('   sent twice: kept once', [(await send({}, '3.0.0.9')).status, (await kept()).length], [200, 1]);
expect('   a bad one is not kept', [(await send({ email: 'x' })).status, (await kept()).length], [400, 1]);
expect('   a program that fills the hidden field learns nothing and leaves nothing', [(await send({ email: 'bot@x.com', website: 'http://x' })).status, (await kept()).length], [200, 1]);
expect('   another method', (await call(join, { method: 'GET' })).status, 405);
const text = JSON.stringify(await readDay(today()));
expect('nobody can read a name, a number or an address on the server', ['asha', '98765', 'btech', '3.0.0'].filter((s) => text.toLowerCase().includes(s)), []);
expect('   the same details look different each time', seal({ a: 1 }) === seal({ a: 1 }), false);
expect('the longest details fit into the envelope', seal({ email: 'a'.repeat(64) + '@' + 'b'.repeat(60) + '.' + 'c'.repeat(20), phone: '+' + '9'.repeat(15), study: 'btech' }).length, 512);

const money = (key, method = 'GET') => call(spending, { method, headers: { authorization: 'Bearer ' + key } });
expect('the owner receives them, sealed, and not the marks of the addresses', (await money('the-spending-key')).body.joined.map((j) => [Object.keys(j), j.sealed.length]), [[['at', 'sealed'], 512]]);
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
console.log(failed ? failed + ' FAILED' : 'ALL PASS');
process.exit(failed ? 1 : 0);
