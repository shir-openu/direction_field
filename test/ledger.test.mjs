// node test/ledger.test.mjs
// Many server instances writing the same day at the same moment. Each import below is a module
// of its own, as another instance would be; the store they share answers only after a while,
// as a real one does.
import { fixture, mode } from './store-fixture.mjs';
let failed = 0;
const expect = (name, got, want) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) failed++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (ok ? '' : '   got ' + JSON.stringify(got))); };
process.env.LEDGER_TEST_DELAY = '40';
const instances = await Promise.all(Array.from({ length: 12 }, (_, i) => import('../api/_ledger.js?instance=' + i)));

const t0 = Date.now(), day = '2026-01-01';
const all = await Promise.allSettled(instances.flatMap((m, i) => Array.from({ length: 5 }, (_, k) =>
  m.changeDay(day, (data) => { data.jobs['job_' + i + '_' + k] = { at: '2026-01-01T00:00:00Z', who: 'w' + i, astra: { usd: 1, done: 0 } }; }))));
expect('60 changes from 12 instances at the same moment: none is lost, none is refused', [all.filter((r) => r.status === 'rejected').length, Object.keys((await instances[0].readDay(day)).jobs).length], [0, 60]);
console.log('     it took ' + (Date.now() - t0) + ' ms');
if (mode !== 'memory') expect('the independent writers actually contended at the store', fixture.conflicts > 0, true);

const m = instances[0];
let r = await Promise.allSettled([
  m.changeDay(day, (d) => { d.jobs.a = { who: 'a' }; }),
  m.changeDay(day, () => { throw new Error('my own trouble'); }),
  m.changeDay(day, (d) => { d.jobs.lost = 1; return false; }),
  m.changeDay(day, (d) => { d.jobs.b = { who: 'b' }; }),
]);
const jobs = (await m.readDay(day)).jobs;
expect('one edit that fails and one that changes its mind do not touch the others', [r.map((x) => x.status), 'a' in jobs, 'b' in jobs, 'lost' in jobs], [['fulfilled', 'rejected', 'fulfilled', 'fulfilled'], true, true, false]);
expect('the store marks what it sends compressed with W/, and does not accept that mark back', [m.versionTag('W/"abc"'), m.versionTag('"abc"'), m.versionTag(undefined)], ['"abc"', '"abc"', null]);
console.log(failed ? '\nFAILED: ' + failed : '\nALL PASS');
process.exit(failed ? 1 : 0);
