import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { fixture, mode, seedBlob } from './store-fixture.mjs';

const { read, write, Changed, COLLECTION, copyEndpoints } = await import('../api/_store.js');
const nonRace = (e) => e instanceof Error && !(e instanceof Changed);
async function check(label, run) {
  try { await run(); }
  catch (e) { console.error('FAIL ' + label); throw e; }
  console.log('ok   ' + label);
}

// Each planned fault interrupts exactly one wire request. Only the verb and name are recorded.
async function withFaults(steps, work) {
  fixture.fault = (phase, entry, res) => {
    const next = steps[0];
    if (!next || next[0] !== phase || next[1] !== entry.service + '.' + entry.op || next[2] !== entry.name) return false;
    steps.shift();
    if (next[3]) return next[3](res) !== false;
    res.destroy();
    return true;
  };
  try { await work(); assert.equal(steps.length, 0, 'planned fault was not reached'); }
  finally { fixture.fault = null; }
}
const commandsSince = (start, name) => fixture.trace.slice(start).filter((e) => e.service === 'redis' && e.name === name).map((e) => e.op);
const failure = (status, body) => (res) => { res.writeHead(status); res.end(JSON.stringify(body)); };
const example = 'checks/contract #? +%20.json';
await check('exact empty and Unicode text, weak tag on long Blob, create, replace and stale versions', async () => {
  assert.equal(await read(example), null);
  await write(example, '', { fresh: true });
  const empty = await read(example);
  assert.equal(empty.text, '');
  assert.ok(empty.tag);
  await assert.rejects(write(example, '', { fresh: true }), Changed);
  const original = '\ufeff\u03b4\r\n' + 'a'.repeat(1500);
  await write(example, original, { tag: empty.tag });
  const long = await read(example);
  assert.equal(long.text, original);
  assert.notEqual(long.tag, empty.tag);
  await assert.rejects(write(example, 'stale', { tag: empty.tag }), Changed);
  await assert.rejects(write('checks/missing', 'stale', { tag: long.tag }), Changed);
  await write(example, 'next', { tag: long.tag });
  await write(example, 'final', { always: true });
  assert.equal((await read(example)).text, 'final');
  await write('checks/empty-before', 'new', { always: true });
});
await check('invalid write modes cannot overwrite stored content', async () => {
  for (const how of [null, {}, { fresh: false }, { tag: '' }, { always: true, fresh: true }, { other: true }]) {
    await assert.rejects(write(example, 'wrong', how), TypeError);
  }
  await assert.rejects(write(example, {}, { always: true }), TypeError);
  await assert.rejects(write(example, '\ud800', { always: true }), TypeError);
  assert.equal((await read(example)).text, 'final');
});

await check('cold readers get the first verified solution; refused answers keep their separate name', async () => {
  const first = await import('../api/_solved.js?first-writer');
  const second = await import('../api/_solved.js?second-writer');
  const eq = "y'=17*x", payload = { by: 'fixture', solution: { label: 'first' } };
  assert.equal(await first.keepSolved(eq, payload), true);
  assert.equal(await second.keepSolved(eq, { ...payload, solution: { label: 'later' } }), false);
  assert.equal((await second.findSolved(eq)).solution.label, 'first');
  const key = first.nameOfQuestion(eq);
  assert.equal(JSON.parse((await read('solved/v1/' + key + '.json')).text).solution.label, 'first');
  const day = new Date().toISOString().slice(0, 10);
  await first.keepRefused(eq, { result: 'fixture' }, { status: 'failed' });
  assert.equal(JSON.parse((await read('refused/' + day + '_' + key + '.json')).text).result, 'fixture');
});

if (mode !== 'memory') {
  await check('two missing editions still serve the original immutable collection', async () => {
    const previous='pool/collection-2026-12-28-r1.json.gz';
    seedBlob(previous,gzipSync('\uFEFF'+JSON.stringify([{id:'legacy',equation:"y'=0",solution:{note:'kept'}}])));
    await withFaults([['before','blob.GET',COLLECTION,failure(404,{})],['before','blob.GET','pool/collection-2026-12-29-r2.json.gz',failure(404,{})]],async () => {
      const {fromCollection}=await import('../api/_solved.js?rollout');
      assert.equal((await fromCollection('legacy')).solution.note,'kept');
    });
  });
  await check('r2 is preferred to r1 during rollout', async () => {
    const previous='pool/collection-2026-12-29-r2.json.gz';
    seedBlob(previous,gzipSync(JSON.stringify([{id:'a001',equation:"y'=0",solution:{note:'r2'}}])));
    await withFaults([['before','blob.GET',COLLECTION,failure(404,{})]],async () => {
      const {fromCollection}=await import('../api/_solved.js?previous');
      const answer=await fromCollection('a001');
      assert.equal(answer.solution.note,'r2');
      assert.equal(answer.by,'collection');
    });
  });
  await check('one immutable Blob download per cold instance, including simultaneous first reads with Redis selected', async () => {
    seedBlob(COLLECTION, gzipSync(JSON.stringify([{ id: 'b001', by:'astra',model:'fixture',effort:'fixture',equation: "y'=x", solution: { note: 'fixture' } }])));
    const start = fixture.trace.length;
    for (const instance of [1, 2]) {
      const { fromCollection } = await import('../api/_solved.js?cold=' + instance);
      const answers = await Promise.all(Array.from({ length: 8 }, () => fromCollection('b001')));
      assert.ok(answers.every(a=>a?.solution.note==='fixture' && a.by==='astra' && a.model==='fixture' && a.effort==='fixture'));
    }
    assert.deepEqual(fixture.trace.slice(start).map(({ service, op, name }) => [service, op, name]),
      [['blob', 'GET', COLLECTION], ['blob', 'GET', COLLECTION]]);
  });
}
if (mode !== 'redis') {
  await check('the copy requires two explicit stores', async () => { assert.throws(copyEndpoints, /both Blob and Redis/); });
}
if (mode === 'blob') {
  await check('Blob permission and unrelated errors stay distinct from precondition failures', async () => {
    const name = 'checks/blob-failure';
    for (const reply of [{ error: { code: 'forbidden' } }, { error: { code: 'bad_request', message: 'A setting already exists.' } }]) {
      await withFaults([['before', 'blob.PUT', name, failure(403, reply)]],
        () => assert.rejects(write(name, 'x', { fresh: true }), nonRace));
    }
    assert.equal(await read(name), null);
  });
}
if (mode === 'redis') {
  await check('both Redis environment pairs work independently, with a complete KV pair taking priority', async () => {
    const { KV_REST_API_URL: url, KV_REST_API_TOKEN: token } = process.env;
    process.env.UPSTASH_REDIS_REST_URL = url + '/unused';
    process.env.UPSTASH_REDIS_REST_TOKEN = 'unused';
    const priority = await import('../api/_store.js?kv-priority');
    assert.equal((await priority.read(example)).text, 'final');
    delete process.env.KV_REST_API_TOKEN;
    process.env.UPSTASH_REDIS_REST_URL = url;
    process.env.UPSTASH_REDIS_REST_TOKEN = token;
    process.env.KV_REST_API_URL = url + '/unused';
    const alternate = await import('../api/_store.js?redis-alternate');
    assert.equal((await alternate.read(example)).text, 'final');
    delete process.env.UPSTASH_REDIS_REST_TOKEN;
    const fallback = await import('../api/_store.js?complete-pairs-only');
    assert.equal(await fallback.read(example), null);
    assert.equal(fixture.trace.at(-1).service, 'blob');
    assert.equal((await alternate.read(example)).text, 'final');
    assert.equal((await read(example)).text, 'final');
    Object.assign(process.env, { KV_REST_API_URL: url, KV_REST_API_TOKEN: token });
    delete process.env.UPSTASH_REDIS_REST_URL;
  });

  await check('lost SET reply is confirmed by GET without writing twice', async () => {
    const name = 'checks/lost-set', start = fixture.trace.length;
    await withFaults([['after', 'redis.SET', name]], () => write(name, 'value', { fresh: true }));
    assert.deepEqual(commandsSince(start, name), ['SET', 'GET']);
    assert.equal(fixture.redis.get(name), 'value');
  });
  await check('disconnection before SET is checked before a single retry', async () => {
    const name = 'checks/before-set', start = fixture.trace.length;
    await withFaults([['before', 'redis.SET', name]], () => write(name, 'value', { fresh: true }));
    assert.deepEqual(commandsSince(start, name), ['SET', 'GET', 'SET']);
    assert.equal(fixture.redis.get(name), 'value');
  });
  await check('a second lost write reply is looked up without a third attempt', async () => {
    for (const phase of ['before', 'after']) {
      const name = 'checks/two-losses-' + phase, start = fixture.trace.length;
      await withFaults([['before', 'redis.SET', name], [phase, 'redis.SET', name]], async () => {
        const pending = write(name, 'value', { fresh: true });
        if (phase === 'after') await pending; else await assert.rejects(pending, nonRace);
      });
      assert.deepEqual(commandsSince(start, name), ['SET', 'GET', 'SET', 'GET']);
    }
  });
  await check('an unavailable reconciliation read never triggers a blind write', async () => {
    const name = 'checks/missing-reply', start = fixture.trace.length;
    await withFaults([['after', 'redis.SET', name], ['before', 'redis.GET', name], ['before', 'redis.GET', name]],
      () => assert.rejects(write(name, 'value', { fresh: true }), nonRace));
    assert.deepEqual(commandsSince(start, name), ['SET', 'GET', 'GET']);
  });
  await check('a competing writer between lookup and replay is preserved', async () => {
    const name = 'checks/contended-replay', start = fixture.trace.length;
    await withFaults([['before', 'redis.SET', name], ['after', 'redis.GET', name, () => {
      fixture.redis.set(name, 'competitor'); return false;
    }]], () => assert.rejects(write(name, 'mine', { fresh: true }), nonRace));
    assert.deepEqual(commandsSince(start, name), ['SET', 'GET', 'SET', 'GET']);
    assert.equal(fixture.redis.get(name), 'competitor');
  });
  await check('the conditional update is atomic before and after a lost EVAL reply', async () => {
    for (const phase of ['before', 'after']) {
      const name = 'checks/eval-' + phase;
      await write(name, 'old', { fresh: true });
      const { tag } = await read(name), start = fixture.trace.length;
      await withFaults([[phase, 'redis.EVAL', name]], () => write(name, 'next', { tag }));
      assert.deepEqual(commandsSince(start, name), phase === 'after' ? ['EVAL', 'GET'] : ['EVAL', 'GET', 'EVAL']);
      assert.equal(fixture.redis.get(name), 'next');
    }
  });
  await check('ambiguous unconditional SET uses a guarded replay and preserves a later writer', async () => {
    const name = 'checks/always';
    await write(name, 'old', { fresh: true });
    const start = fixture.trace.length;
    await withFaults([['before', 'redis.SET', name]], () => write(name, 'next', { always: true }));
    assert.deepEqual(commandsSince(start, name), ['GET', 'SET', 'GET', 'EVAL']);
    await withFaults([['after', 'redis.SET', name, (res) => { fixture.redis.set(name, 'later'); res.destroy(); }]],
      () => assert.rejects(write(name, 'other', { always: true }), nonRace));
    assert.equal(fixture.redis.get(name), 'later');
  });
  await check('a later ledger version after a lost commit cannot cause the original edit to run twice', async () => {
    const { changeDay } = await import('../api/_ledger.js');
    const day = '2026-01-05', name = 'ledger/' + day + '.json';
    await changeDay(day, (d) => { d.reports = []; });
    let edits = 0;
    await withFaults([['after', 'redis.EVAL', name, (res) => {
      const d = JSON.parse(fixture.redis.get(name));
      d.reports.push('later');
      fixture.redis.set(name, JSON.stringify(d));
      res.destroy();
    }]], () => assert.rejects(changeDay(day, (d) => { edits++; d.reports.push('first'); }), nonRace));
    assert.equal(edits, 1);
    assert.deepEqual(JSON.parse(fixture.redis.get(name)).reports, ['first', 'later']);
  });
  await check('permission, rate and Redis command errors are not lost races or repeated writes', async () => {
    const name = 'checks/errors';
    for (const [status, reply] of [[403, {}], [429, {}], [200, { error: 'synthetic' }], [200, { result: 42 }]]) {
      const start = fixture.trace.length;
      await withFaults([['before', 'redis.SET', name, failure(status, reply)]],
        () => assert.rejects(write(name, 'value', { fresh: true }), nonRace));
      assert.deepEqual(commandsSince(start, name), ['SET']);
    }
  });
  await check('a stalled response body times out at five seconds and the committed write is recovered', async () => {
    const name = 'checks/body-timeout', start = fixture.trace.length, at = performance.now();
    await withFaults([['after', 'redis.SET', name, (res) => { res.writeHead(200); res.write('{"res'); }]],
      () => write(name, 'committed', { fresh: true }));
    assert.ok(performance.now() - at >= 4700 && performance.now() - at < 9000);
    assert.deepEqual(commandsSince(start, name), ['SET', 'GET']);
  });

  const { copyStore } = await import('../tools/copy-store.mjs');
  await check('the owner command runs to completion against empty fixtures', async () => {
    const run = spawnSync(process.execPath, ['--import', './test/store-fixture.mjs', 'tools/copy-store.mjs'], {
      cwd: fileURLToPath(new URL('../', import.meta.url)), encoding: 'utf8', timeout: 15000, windowsHide: true,
    });
    assert.equal(run.status, 0);
    assert.match(run.stdout.trim(), /^Verified 0 objects \(0 copied, 0 already matched\)\.$/);
  });
  const names = ['ledger/migration.json', 'tickets/migration.json', 'solved/v1/migration.json',
    'refused/migration.json', 'pool/notes.json', 'other/literal #? %20+\u03b4.txt'];
  const payloads = ['\ufeffOpaque fixture\r\n', '', ' same spaces  ', '\u03b4\n', 'a'.repeat(1200), 'fixture\u0000end'];
  await check('copy paginates arbitrary names, skips every collection edition, compares exact text and reruns cleanly', async () => {
    seedBlob('pool/collection-older.json.gz', gzipSync('[]'));
    names.forEach((name, i) => seedBlob(name, payloads[i]));
    const before = fixture.trace.length, logs = [];
    assert.deepEqual(await copyStore((s) => logs.push(s)), { copied: names.length, matched: 0 });
    assert.deepEqual(logs.slice(0, -1), [...names].sort().map((n) => JSON.stringify(n).replace('\u03b4', '\\u03b4')));
    assert.match(logs.at(-1), /Verified 6 objects/);
    assert.ok(fixture.trace.slice(before).filter((e) => e.op === 'LIST').length >= 4);
    assert.ok(!fixture.trace.slice(before).some((e) => e.name.startsWith('pool/collection')));
    assert.deepEqual(names.map((n) => fixture.redis.get(n)), payloads);
    const writes = fixture.writes.length;
    assert.deepEqual(await copyStore(() => {}), { copied: 0, matched: names.length });
    assert.equal(fixture.writes.length, writes);
  });
  await check('copy stops on a different destination and leaves both values intact', async () => {
    const name = 'ledger/migration.json';
    fixture.redis.set(name, 'a different destination');
    await assert.rejects(copyStore(() => {}), (e) => e.message.includes(name) && e.message.includes('verify destination') &&
      !e.message.includes('Opaque') && !e.message.includes('different destination'));
    assert.equal(fixture.redis.get(name), 'a different destination');
    assert.equal(fixture.blobs.get(name).bytes.toString(), payloads[0]);
    fixture.redis.set(name, payloads[0]);
  });
  await check('copy detects a source change during transfer and refuses to certify it', async () => {
    const name = 'extra/changing.json';
    seedBlob(name, 'old');
    await withFaults([['after', 'redis.SET', name, () => { seedBlob(name, 'new'); return false; }]],
      () => assert.rejects(copyStore(() => {}), /verify source version/));
    assert.equal(fixture.redis.get(name), 'old');
    assert.equal(fixture.blobs.get(name).bytes.toString(), 'new');
  });
  await check('unreadable UTF-8 stops before writing a changed representation', async () => {
    const name = '0/invalid-bytes';
    seedBlob(name, [0xff]);
    await assert.rejects(copyStore(() => {}), /read source text/);
    assert.equal(fixture.redis.has(name), false);
  });
}
console.log('ALL PASS');
