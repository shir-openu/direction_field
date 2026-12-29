import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { get, put, list, BlobNotFoundError, BlobPreconditionFailedError } from '@vercel/blob';

export class Changed extends Error {
  constructor() {
    super('The stored version changed.');
    this.name = 'Changed';
    this.code = 'ledger_busy';
  }
}

// Version of the exact UTF-8 text, shared with redis.sha1hex in the atomic update.
const digest = (text) => createHash('sha1').update(text, 'utf8').digest('hex');
const tagged = (text) => text === null ? null : { text, tag: digest(text) };
const compareAndSet = `
local value = redis.call('GET', KEYS[1])
if not value or redis.sha1hex(value) ~= ARGV[1] then return 0 end
redis.call('SET', KEYS[1], ARGV[2])
return 1`;

class LostReply extends Error {}

function redisStore(url, token) {
  async function command(args) {
    const signal = AbortSignal.timeout(5000);
    let response, body;
    try {
      response = await fetch(url, {
        method: 'POST', redirect: 'error', signal,
        headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
        body: JSON.stringify(args),
      });
      body = await response.text();
    } catch {
      throw new LostReply('Redis connection interrupted or timed out.');
    }
    if (response.status >= 500 || response.status === 408) throw new LostReply('Redis did not confirm the command.');
    if (!response.ok) throw new Error('Redis HTTP error ' + response.status);
    let reply;
    try { reply = JSON.parse(body); } catch { throw new LostReply('Incomplete Redis reply.'); }
    if (!reply || typeof reply !== 'object' || 'error' in reply || !Object.hasOwn(reply, 'result')) {
      throw new Error('Redis returned a command error or invalid reply.');
    }
    return reply.result;
  }

  async function read(name) {
    const args = ['GET', name];
    let result;
    try { result = await command(args); }
    catch (e) { if (!(e instanceof LostReply)) throw e; result = await command(args); }
    if (result !== null && typeof result !== 'string') throw new Error('Invalid Redis GET reply.');
    return tagged(result);
  }

  async function set(name, text, how) {
    if (how.tag) {
      const result = await command(['EVAL', compareAndSet, 1, name, how.tag, text]);
      if (result === 0) throw new Changed();
      if (result !== 1) throw new Error('Invalid Redis EVAL reply.');
    } else {
      const args = ['SET', name, text];
      if (how.fresh) args.push('NX');
      const result = await command(args);
      if (how.fresh && result === null) throw new Changed();
      if (result !== 'OK') throw new Error('Invalid Redis SET reply.');
    }
  }

  async function write(name, text, how) {
    // Save the previous version for recovery of an unconditional SET. Only refused solutions
    // use this mode. On a lost reply the replay must not overwrite a later writer.
    const before = how.always ? await read(name) : null;
    const expected = how.always ? before?.tag ?? null : how.tag ?? null;
    try { await set(name, text, how); return; }
    catch (e) { if (!(e instanceof LostReply)) throw e; }

    const uncertain = () => new Error('Redis write outcome is unknown; a later version may exist.');
    const observed = await read(name);
    if (observed?.text === text) return;
    if ((observed?.tag ?? null) !== expected) throw uncertain();
    try {
      await set(name, text, expected === null ? { fresh: true } : { tag: expected });
    } catch (e) {
      if (!(e instanceof LostReply || e instanceof Changed)) throw e;
      if ((await read(name))?.text === text) return;
      // There was an unconfirmed write. Reporting a race would allow a ledger edit to run twice.
      throw uncertain();
    }
  }
  return { read, write };
}

// Private Blob sends objects over 1 KB compressed, with a weak ETag. ifMatch accepts "abc",
// even for that object, but rejects W/"abc". Keep the quotes.
export const versionTag = (etag) => etag ? String(etag).replace(/^W\//, '') : null;
const hasBlob = Boolean(process.env.BLOB_READ_WRITE_TOKEN || process.env.BLOB_STORE_ID);
const blobAuth = process.env.BLOB_READ_WRITE_TOKEN ? { token: process.env.BLOB_READ_WRITE_TOKEN } : {};
const privateBlob = { ...blobAuth, access: 'private' };

const blobStore = {
  async read(name) {
    // A cached ledger or ticket may be a minute old. Read its current bytes and tag together.
    // get() embeds the pathname in a download URL; literal #, ?, and % belong to the name.
    const path = name.split('/').map(encodeURIComponent).join('/');
    const result = await get(path, { ...privateBlob, useCache: false });
    if (result === null) return null;
    const tag = versionTag(result.blob?.etag);
    if (result.statusCode !== 200 || !tag) throw new Error('Blob did not return a versioned object.');
    const bytes = await new Response(result.stream).arrayBuffer();
    return { text: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes), tag };
  },
  async write(name, text, how) {
    // The first writer creates the exact name; overwriting requires allowOverwrite even with ifMatch.
    const options = { ...privateBlob, contentType: 'application/json', cacheControlMaxAge: 60,
      addRandomSuffix: false, allowOverwrite: !how.fresh };
    if (how.tag) options.ifMatch = how.tag;
    // The SDK rejects an empty string as a missing body. A byte buffer keeps empty text valid.
    try { await put(name, Buffer.from(text, 'utf8'), options); }
    catch (e) {
      const detail = String(e?.message ?? '').replace(/^Vercel Blob:\s*/i, '');
      const duplicate = /^(?:(?:(?:this|the|a) )?(?:blob|file)\b[^\r\n]*? )?already exists\b/i.test(detail);
      if ((!how.always && e instanceof BlobPreconditionFailedError) || (how.tag && e instanceof BlobNotFoundError) ||
          (how.fresh && duplicate)) throw new Changed();
      throw e;
    }
  },
};

const memory = globalThis[Symbol.for('direction-field mutable store')] ??= new Map();
async function delay() {
  const ms = Number(process.env.LEDGER_TEST_DELAY);
  if (ms > 0) await new Promise((resolve) => setTimeout(resolve, ms * (0.5 + Math.random())));
}
const memoryStore = {
  async read(name) { await delay(); return tagged(memory.get(name) ?? null); },
  async write(name, text, how) {
    await delay();
    if (how.fresh && memory.has(name)) throw new Changed();
    if (how.tag && (!memory.has(name) || digest(memory.get(name)) !== how.tag)) throw new Changed();
    memory.set(name, text);
  },
};

// Choose a complete pair once per instance. Never mix credentials from the two naming schemes.
const env = process.env;
const redisPair = [[env.KV_REST_API_URL, env.KV_REST_API_TOKEN],
  [env.UPSTASH_REDIS_REST_URL, env.UPSTASH_REDIS_REST_TOKEN]].find(([url, token]) => url && token);
const redis = redisPair ? redisStore(...redisPair) : null;
const mutable = redis ?? (hasBlob ? blobStore : memoryStore);

export const read = (name) => mutable.read(name);
export async function write(name, text, how) {
  const keys = how && typeof how === 'object' ? Object.keys(how) : [];
  const [key] = keys;
  const valid = key === 'tag' ? typeof how.tag === 'string' && how.tag.length > 0
    : (key === 'fresh' || key === 'always') && how[key] === true;
  if (typeof text !== 'string' || !text.isWellFormed() || keys.length !== 1 || !valid) {
    throw new TypeError('A write needs valid Unicode text and exactly one write condition.');
  }
  await mutable.write(name, text, { [key]: how[key] });
}

// Every edition of the course collection has its own immutable Blob name.
export const COLLECTION = 'pool/collection-2026-12-29-r3.json.gz';
const isCollection = (name) => /^pool\/collection(?:-[^/]+)?\.json\.gz$/.test(name);
export async function collectionBytes() {
  if (env.COLLECTION_FILE) return readFile(env.COLLECTION_FILE);
  if (!hasBlob) return null;
  // During rollout an instance may start before the new immutable object arrives.
  const result = await get(COLLECTION, privateBlob)
    ?? await get('pool/collection-2026-12-29-r2.json.gz', privateBlob)
    ?? await get('pool/collection-2026-12-28-r1.json.gz', privateBlob);
  if (result?.statusCode !== 200) throw new Error('The collection is missing from Blob.');
  return new Uint8Array(await new Response(result.stream).arrayBuffer());
}

async function* mutableBlobNames() {
  let cursor;
  const used = new Set();
  do {
    const page = await list({ ...blobAuth, cursor });
    for (const { pathname } of page.blobs) if (!isCollection(pathname)) yield pathname;
    if (!page.hasMore) return;
    cursor = page.cursor;
    if (!cursor || used.has(cursor)) throw new Error('Blob listing did not advance.');
    used.add(cursor);
  } while (true);
}

// Explicit ends for the owner's copy tool; a fallback could falsely verify a copy against itself.
export function copyEndpoints() {
  if (!hasBlob || !redis) throw new Error('The copy requires both Blob and Redis configuration.');
  return { names: mutableBlobNames(), source: blobStore, destination: redis };
}
