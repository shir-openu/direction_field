// Isolated process fixture. The real Blob SDK uses a loopback API. Its private download URL is
// mapped to the same server. All other non-loopback fetch destinations are rejected.
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';

export const mode = process.env.DF_TEST_STORE || 'memory';
if (!['memory', 'redis', 'blob'].includes(mode)) throw new Error('Unknown test storage mode.');
for (const key of ['KV_REST_API_URL', 'KV_REST_API_TOKEN', 'UPSTASH_REDIS_REST_URL', 'UPSTASH_REDIS_REST_TOKEN',
  'BLOB_READ_WRITE_TOKEN', 'BLOB_STORE_ID', 'VERCEL_BLOB_API_URL', 'NEXT_PUBLIC_VERCEL_BLOB_API_URL',
  'VERCEL_OIDC_TOKEN', 'COLLECTION_FILE', 'LEDGER_TEST_DELAY']) delete process.env[key];

export const fixture = {
  blobs: new Map(), redis: new Map(), trace: [], writes: [], conflicts: 0,
  // A test can interrupt a named request before or after it takes effect.
  fault: null,
};
let revision = 0;
export function seedBlob(name, bytes) {
  const row = { bytes: Buffer.from(bytes), tag: '"' + (++revision) + '"' };
  fixture.blobs.set(name, row);
  return row;
}

const hash = (text) => createHash('sha1').update(text).digest('hex');
function event(service, op, name) {
  const entry = { service, op, name };
  fixture.trace.push(entry);
  return entry;
}
const send = (res, status, reply) => {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(reply));
};
const interrupt = (phase, entry, res) => fixture.fault?.(phase, entry, res);

async function redisRequest(req, res) {
  if (req.method !== 'POST' || req.headers.authorization !== 'Bearer fixture-redis') return send(res, 403, {});
  let raw = '';
  for await (const chunk of req) raw += chunk;
  const args = JSON.parse(raw), [op] = args, name = op === 'EVAL' ? args[3] : args[1];
  const entry = event('redis', op, name);
  if (interrupt('before', entry, res)) return;
  let result;
  const db = fixture.redis;
  if (op === 'GET' && args.length === 2) result = db.get(name) ?? null;
  else if (op === 'SET' && (args.length === 3 || (args.length === 4 && args[3] === 'NX'))) {
    result = args[3] === 'NX' && db.has(name) ? null : 'OK';
    if (result === 'OK') { db.set(name, args[2]); fixture.writes.push(entry); } else fixture.conflicts++;
  } else if (op === 'EVAL' && args.length === 6 && args[2] === 1 &&
      /redis\.call\('GET', KEYS\[1\]\)/.test(args[1]) && /redis\.sha1hex\(value\) ~= ARGV\[1\] then return 0/.test(args[1]) &&
      /redis\.call\('SET', KEYS\[1\], ARGV\[2\]\)\s+return 1/.test(args[1])) {
    result = db.has(name) && hash(db.get(name)) === args[4] ? 1 : 0;
    if (result) { db.set(name, args[5]); fixture.writes.push(entry); } else fixture.conflicts++;
  } else return send(res, 400, { error: 'Unsupported fixture command' });
  if (!interrupt('after', entry, res)) send(res, 200, { result });
}

async function serve(req, res) {
  const url = new URL(req.url, 'http://127.0.0.1');
  const ms = Number(process.env.LEDGER_TEST_DELAY) || 0;
  if (ms) await new Promise((r) => setTimeout(r, ms));
  if (url.pathname === '/redis') return redisRequest(req, res);
  if (req.headers.authorization !== 'Bearer ' + fakeBlobToken) return send(res, 403, { error: { code: 'forbidden' } });

  if (url.pathname.startsWith('/download/')) {
    const name = decodeURIComponent(url.pathname.slice('/download/'.length));
    const entry = event('blob', 'GET', name);
    if (interrupt('before', entry, res)) return;
    const pool = /^pool\/collection(?:-[^/]+)?\.json\.gz$/.test(name);
    if (!pool && url.searchParams.get('cache') !== '0') return send(res, 400, {});
    const row = fixture.blobs.get(name) ?? (pool ? { bytes: gzipSync('[]'), tag: '"pool"' } : null);
    if (!row) return send(res, 404, {});
    res.writeHead(200, { etag: (row.bytes.length > 1024 ? 'W/' : '') + row.tag });
    return res.end(row.bytes);
  }
  if (!/^\/blob\/?$/.test(url.pathname)) return send(res, 404, {});
  if (req.method === 'GET') {
    const entry = event('blob', 'LIST', '');
    if (interrupt('before', entry, res)) return;
    const start = Number(url.searchParams.get('cursor')), all = [...fixture.blobs.keys()].sort();
    const blobs = all.slice(start, start + 2).map((pathname) => ({ pathname, uploadedAt: '2026-01-01' }));
    return send(res, 200, { blobs, hasMore: start + 2 < all.length, cursor: String(start + 2) });
  }
  const name = url.searchParams.get('pathname');
  if (req.method !== 'PUT' || !name || req.headers['x-vercel-blob-access'] !== 'private' ||
      req.headers['x-add-random-suffix'] !== '0') return send(res, 400, { error: { code: 'bad_request' } });
  const entry = event('blob', 'PUT', name);
  if (interrupt('before', entry, res)) return;
  const parts = [];
  for await (const chunk of req) parts.push(chunk);
  const old = fixture.blobs.get(name), match = req.headers['x-if-match'], overwrite = req.headers['x-allow-overwrite'];
  if (!['0', '1'].includes(overwrite) || (match && overwrite !== '1')) return send(res, 400, { error: { code: 'bad_request' } });
  if (overwrite === '0' && old) {
    fixture.conflicts++;
    return send(res, 400, { error: { code: 'bad_request', message: 'Blob already exists' } });
  }
  if (match && match !== old?.tag) {
    fixture.conflicts++;
    return send(res, 412, { error: { code: 'precondition_failed' } });
  }
  const row = seedBlob(name, Buffer.concat(parts));
  fixture.writes.push(entry);
  return send(res, 200, { pathname: name, url: 'http://127.0.0.1/object', etag: row.tag });
}

const fakeBlobToken = 'vercel_blob_rw_fixture_dummy';
let base;
if (mode !== 'memory') {
  const server = createServer((req, res) => { serve(req, res).catch(() => send(res, 400, { error: { code: 'bad_request' } })); });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  server.unref();
  base = 'http://127.0.0.1:' + server.address().port;
  process.env.BLOB_READ_WRITE_TOKEN = fakeBlobToken;
  process.env.VERCEL_BLOB_API_URL = base + '/blob';
  if (mode === 'redis') {
    process.env.KV_REST_API_URL = base + '/redis';
    process.env.KV_REST_API_TOKEN = 'fixture-redis';
  }
}
const originalFetch = globalThis.fetch;
globalThis.fetch = (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input);
  if (base && url.hostname === 'fixture.private.blob.vercel-storage.com') {
    return originalFetch(base + '/download' + url.pathname + url.search, init);
  }
  if (url.hostname !== '127.0.0.1') throw new Error('Non-loopback request in fixture.');
  return originalFetch(input, init);
};
