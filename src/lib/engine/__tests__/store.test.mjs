// The file store (src/server/store.ts, src/server/files.ts): big files that aren't text are kept
// there instead of the database, each copy under a key of its own; text and small files stay; a
// store that's down costs nothing but room; files the database still keeps can be moved; what
// nothing uses is forgotten there too; a curated game's files go on to GitHub; and a trace reads
// a stored file where it is — against an in-memory PGlite with the app's own schema and a
// stand-in store and GitHub (fetch).
import { register } from 'node:module';
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import zlib from 'node:zlib';
import { PGlite } from '@electric-sql/pglite';
import { DDL } from '../../../server/ddl.mjs';

register('./resolve-hooks.mjs', import.meta.url);

const STORE = 'https://store.test/storage/v1';
process.env.ORB_STORE_URL = STORE;
// The first key is one the store refuses: the next is tried, and kept.
process.env.ORB_STORE_KEY = 'an-old-key';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'the-key';

const F = await import('../../../server/files.ts');
const G = await import('../../../server/ghfiles.ts');
const S = await import('../../../server/store.ts');

const sha256 = (b) => createHash('sha256').update(b).digest('hex');
/** Bytes that aren't text (zeros), told apart by `n`. */
const binary = (size, n) => {
  const b = Buffer.alloc(size);
  b.writeUInt32LE(n, 16);
  return b;
};

function tarGz(top, files) {
  const blocks = [];
  for (const [path, data] of files) {
    const h = Buffer.alloc(512);
    h.write(`${top}/${path}`.slice(0, 99), 0);
    h.write('0000644\0', 100);
    h.write('0000000\0', 108);
    h.write('0000000\0', 116);
    h.write(data.length.toString(8).padStart(11, '0') + '\0', 124);
    h.write('00000000000\0', 136);
    h.write('        ', 148);
    h.write('0', 156);
    h.write('ustar\0', 257);
    h.write('00', 263);
    let sum = 0;
    for (const b of h) sum += b;
    h.write(sum.toString(8).padStart(6, '0') + '\0 ', 148);
    blocks.push(h, data, Buffer.alloc((512 - (data.length % 512)) % 512));
  }
  blocks.push(Buffer.alloc(1024));
  return zlib.gzipSync(Buffer.concat(blocks));
}

/** The stand-in store: its buckets, its objects by "bucket/path", and what it was asked. */
const store = { buckets: new Set(), objects: new Map(), asked: [], down: false, onPut: null };
/** The stand-in GitHub, by address. */
let site = {};
const realFetch = globalThis.fetch;
const json = (status, v) => new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json' } });

async function storeFetch(path, init) {
  const method = init.method ?? 'GET';
  store.asked.push(`${method} ${path} ${init.headers?.authorization === 'Bearer the-key' ? 'ok' : 'refused'}`);
  if (store.down) return new Response('Service Unavailable', { status: 503 });
  if (init.headers?.authorization !== 'Bearer the-key') return json(403, { message: 'Invalid key' });
  let m;
  if (method === 'POST' && path === '/bucket') {
    const { id } = JSON.parse(init.body);
    if (store.buckets.has(id)) return json(409, { statusCode: '409', error: 'Duplicate', message: 'The resource already exists' });
    store.buckets.add(id);
    return json(200, { name: id });
  }
  if (method === 'GET' && (m = /^\/bucket\/([\w-]+)$/.exec(path))) return store.buckets.has(m[1]) ? json(200, { id: m[1], public: false }) : json(404, { message: 'Bucket not found' });
  if (method === 'DELETE' && (m = /^\/object\/([\w-]+)$/.exec(path))) {
    for (const p of JSON.parse(init.body).prefixes) store.objects.delete(`${m[1]}/${p}`);
    return json(200, []);
  }
  if ((m = /^\/object\/([\w-]+)\/(.+)$/.exec(path))) {
    if (!store.buckets.has(m[1])) return json(400, { statusCode: '404', error: 'Bucket not found', message: 'Bucket not found' });
    const name = `${m[1]}/${m[2]}`;
    if (method === 'POST') {
      store.objects.set(name, Buffer.from(init.body));
      await store.onPut?.(name);
      return json(200, { Key: name });
    }
    if (method === 'GET') return store.objects.has(name) ? new Response(store.objects.get(name)) : json(400, { statusCode: '404', error: 'not_found', message: 'Object not found' });
  }
  return json(404, { message: 'no such route' });
}

describe('the file store', () => {
  let pg;
  let db;
  const row = async (sha) => (await db.query(`select source, octet_length(data)::int as n, size from orb_blobs where sha = $1`, [sha]))[0];
  /** The store's copies of a file: ["orb-files/<sha[0:2]>/<sha>.<key>", …]. */
  const copies = (sha) => [...store.objects.keys()].filter((k) => k.includes(sha));

  before(async () => {
    pg = new PGlite();
    await pg.waitReady;
    await pg.exec(DDL);
    db = { kind: 'pglite', query: async (text, params = []) => (await pg.query(text, params)).rows };
    globalThis.fetch = async (url, init = {}) => {
      const u = String(url);
      if (u.startsWith(STORE)) return storeFetch(u.slice(STORE.length), init);
      const v = site[u];
      return v === undefined ? new Response('Not found', { status: 404 }) : new Response(v, { status: 200 });
    };
  });
  after(async () => {
    globalThis.fetch = realFetch;
    await pg?.close();
  });

  test('a big file that isn’t text is kept in the store, under a key of its own; the database keeps its row only', async () => {
    const model = binary(200_000, 1);
    const { sha, size } = await F.putBlob(db, model);
    assert.equal(sha, sha256(model));
    assert.equal(size, model.length);
    const r = await row(sha);
    assert.match(r.source, /^store:[0-9a-f]{12}$/);
    assert.deepEqual([r.n, r.size], [0, model.length]);
    assert.deepEqual(copies(sha), [`orb-files/${sha.slice(0, 2)}/${sha}.${S.storeKey(r.source)}`]);
    assert.deepEqual(store.objects.get(copies(sha)[0]), model);
    assert.ok(store.buckets.has('orb-files'), 'the bucket is made on first use');
    // The key the store refused was tried once; from then on the one it takes.
    assert.deepEqual(store.asked.filter((a) => a.endsWith('refused')).length, 1);
    assert.ok(store.asked.at(-1).endsWith('ok'));
  });

  test('text and small files stay in the database', async () => {
    const page = Buffer.concat([Buffer.from('<!doctype html>'), Buffer.alloc(200_000, 32)]);
    const small = binary(5_000, 2);
    const before = store.objects.size;
    for (const b of [page, small]) {
      const { sha } = await F.putBlob(db, b);
      const r = await row(sha);
      assert.deepEqual([r.source, r.n], [null, b.length]);
    }
    assert.equal(store.objects.size, before);
  });

  test('a stored file is read from the store; one the store has lost is an error, not an empty file', async () => {
    const data = binary(90_000, 3);
    const sha = sha256(data);
    await db.query(`insert into orb_blobs (sha, data, size, source) values ($1, ''::bytea, $2, 'store:abc123')`, [sha, data.length]);
    store.objects.set(`orb-files/${sha.slice(0, 2)}/${sha}.abc123`, data);
    assert.deepEqual(Buffer.from(await F.getBlob(db, sha)), data);

    const lost = binary(90_000, 4);
    await db.query(`insert into orb_blobs (sha, data, size, source) values ($1, ''::bytea, $2, 'store:gone')`, [sha256(lost), lost.length]);
    await assert.rejects(() => F.getBlob(db, sha256(lost)), /file store has no/);
  });

  test('a store that’s down: the database keeps the file, as before', async () => {
    const data = binary(120_000, 5);
    store.down = true;
    try {
      const { sha } = await F.putBlob(db, data);
      const r = await row(sha);
      assert.deepEqual([r.source, r.n], [null, data.length]);
      assert.deepEqual(copies(sha), []);
    } finally {
      store.down = false;
    }
  });

  test('a file stored twice at once: one copy stays', async () => {
    const data = binary(100_000, 6);
    const sha = sha256(data);
    // While this copy is on its way, someone else's row gets there first.
    store.onPut = () => db.query(`insert into orb_blobs (sha, data, size) values ($1, $2, $3) on conflict do nothing`, [sha, data, data.length]);
    try {
      await F.putBlob(db, data);
    } finally {
      store.onPut = null;
    }
    const r = await row(sha);
    assert.deepEqual([r.source, r.n], [null, data.length], 'theirs is kept');
    assert.deepEqual(copies(sha), [], 'and the copy just sent is forgotten');
  });

  test('files the database keeps move to the store, a call’s bytes at a time; text stays', async () => {
    await db.query(`delete from orb_blobs`);
    store.objects.clear();
    const files = [binary(100_000, 11), binary(100_000, 12), binary(100_000, 13), Buffer.alloc(100_000, 65), binary(1_000, 14)];
    for (const b of files) await db.query(`insert into orb_blobs (sha, data, size) values ($1, $2, $3)`, [sha256(b), b, b.length]);
    const first = await F.moveToStore(db, '', 150_000);
    assert.deepEqual([first.files, first.bytes], [1, 100_000]);
    assert.ok(first.next, 'more to go');
    let next = first.next;
    const total = { files: first.files, text: first.text };
    while (next) {
      const r = await F.moveToStore(db, next, 150_000);
      total.files += r.files;
      total.text += r.text;
      next = r.next;
    }
    assert.deepEqual(total, { files: 3, text: 1 });
    const rows = await db.query(`select sha, source, octet_length(data)::int as n from orb_blobs order by size, sha`);
    assert.equal(rows.filter((r) => r.source?.startsWith('store:') && r.n === 0).length, 3);
    assert.equal(rows.filter((r) => r.source === null).length, 2, 'the text file and the small one');
    for (const b of files.slice(0, 3)) assert.deepEqual(store.objects.get(copies(sha256(b))[0]), b);
    assert.deepEqual(await F.moveToStore(db, '', 150_000), { files: 0, bytes: 0, text: 1, next: null }, 'again: nothing more moves');
  });

  test('files nothing uses are forgotten in the store too; what a world uses stays', async () => {
    const used = binary(80_000, 21);
    const unused = binary(80_000, 22);
    const listed = binary(80_000, 23);
    for (const b of [used, unused, listed]) {
      await F.putBlob(db, b);
      await db.query(`update orb_blobs set created_at = now() - interval '3 days' where sha = $1`, [sha256(b)]);
    }
    await db.query(`insert into orb_worlds (id, name, tree) values ('w', 'W', $1)`, [await F.putTree(db, { 'a.bin': sha256(used) })]);
    assert.equal(copies(sha256(unused)).length, 1);
    const gone = await F.pruneListed(db, [], [sha256(listed), sha256(used)]);
    assert.deepEqual([gone.blobs, gone.bytes], [1, 80_000]);
    assert.deepEqual(copies(sha256(listed)), []);
    await F.pruneFiles(db);
    assert.deepEqual(copies(sha256(unused)), []);
    assert.equal(copies(sha256(used)).length, 1);
    assert.equal(await row(sha256(unused)), undefined);
  });

  test('a curated game’s stored files go on to GitHub, and the store lets them go', async () => {
    const COMMIT = 'c0ffee'.padEnd(40, '0');
    const model = binary(150_000, 31);
    const sha = sha256(model);
    site = {
      'https://github.com/o/r.git/info/refs?service=git-upload-pack': `0155${COMMIT} HEAD\0caps\n0000`,
      [`https://codeload.github.com/o/r/tar.gz/${COMMIT}`]: tarGz(`r-${COMMIT}`, [['models/ship.glb', model]]),
      [`https://raw.githubusercontent.com/o/r/${COMMIT}/models/ship.glb`]: model,
    };
    await F.putBlob(db, model);
    assert.equal(copies(sha).length, 1);
    await db.query(`insert into orb_worlds (id, name, source_url, tree) values ('aw-ship', 'Ship', 'https://github.com/o/r', $1)`, [await F.putTree(db, { 'models/ship.glb': sha })]);
    const moved = await G.moveToGitHub(db, 'aw-ship');
    assert.deepEqual([moved.files, moved.bytes, moved.kept], [1, model.length, 0]);
    assert.deepEqual(await row(sha), { source: `o/r@${COMMIT}/models/ship.glb`, n: 0, size: model.length });
    assert.deepEqual(copies(sha), []);
  });

  test('a trace reads a world’s big file from the store: traces keep no copy of it', async () => {
    const T = await import('../../../server/traces.ts');
    const photo = Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), binary(150_000, 9)]);
    const { sha } = await F.putBlob(db, photo);
    assert.equal(copies(sha).length, 1);
    const got = await T.traceBlob(db, sha);
    assert.equal(got.type, 'image/png');
    assert.ok(Buffer.from(got.data).equals(photo));
    assert.equal(await T.traceBlob(db, sha256('nothing at all')), null);
  });

  test('a file asked for twice at once is read once', async () => {
    const model = binary(120_000, 31);
    const { sha } = await F.putBlob(db, model);
    // A new process: nothing read yet.
    const fresh = await import('../../../server/files.ts?fresh=1');
    const before = store.asked.length;
    const [a, b] = await Promise.all([fresh.getBlob(db, sha), fresh.getBlob(db, sha)]);
    assert.ok(Buffer.from(a).equals(model) && a === b);
    assert.equal(store.asked.length - before, 1);
    assert.equal(await fresh.getBlob(db, sha), a, 'and kept for the next asker');
    assert.equal(store.asked.length - before, 1);
  });

  test('the lab can ask whether the store answers', async () => {
    assert.deepEqual(await S.storeStatus(), { on: true, bucket: 'orb-files', ok: true });
    store.down = true;
    try {
      const s = await S.storeStatus();
      assert.deepEqual([s.on, s.ok], [true, false]);
    } finally {
      store.down = false;
    }
  });
});
