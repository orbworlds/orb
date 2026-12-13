// The file store (src/server/store.ts, src/server/files.ts): big files that aren't text are kept
// there instead of the database, each copy at an address of its own, as the kind of file its
// bytes say; text and small files stay; a store that's down costs nothing but room; a browser is
// sent to a stored file's address only for a name of the same kind; files the database still
// keeps can be moved; what nothing uses is forgotten there too; a curated game's files go on to
// GitHub; and a trace reads a stored file where it is — against an in-memory PGlite with the
// app's own schema, a stand-in Vercel Blob (scripts/fake-blob.mjs) and a stand-in GitHub (fetch).
import { register } from 'node:module';
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import http from 'node:http';
import zlib from 'node:zlib';
import { PGlite } from '@electric-sql/pglite';
import { DDL } from '../../../server/ddl.mjs';
import { fakeBlob } from '../../../../scripts/fake-blob.mjs';

register('./resolve-hooks.mjs', import.meta.url);

/** The stand-in store, on a port of its own (the store's client makes real requests). */
const store = fakeBlob();
const server = http.createServer(async (req, res) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  if (!(await store.handle(req, res, Buffer.concat(chunks)))) res.writeHead(404).end();
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const STORE = `http://127.0.0.1:${server.address().port}`;
process.env.BLOB_READ_WRITE_TOKEN = store.token;
process.env.VERCEL_BLOB_API_URL = `${STORE}/blob-api`;
process.env.VERCEL_BLOB_RETRIES = '0';

const F = await import('../../../server/files.ts');
const G = await import('../../../server/ghfiles.ts');
const S = await import('../../../server/store.ts');

const sha256 = (b) => createHash('sha256').update(b).digest('hex');
/** Bytes that aren't text (zeros), told apart by `n`; `start` is how they begin (what says their kind). */
const binary = (size, n, start = '') => {
  const b = Buffer.alloc(size);
  b.write(start, 0, 'latin1');
  b.writeUInt32LE(n, 16);
  return b;
};
/** Big enough for the store. */
const BIG = 1_100_000;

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

/** The stand-in GitHub, by address. */
let site = {};
const realFetch = globalThis.fetch;

describe('the file store', () => {
  let pg;
  let db;
  /** Where the app sends a browser that asks for a file under `path` (as its routes do, src/app/api/tree and /blob): its address in the store, or null when the app sends the file itself. */
  const storedAddress = async (sha, path) => {
    const place = await F.blobPlace(db, sha);
    return place ? F.storedAs(place.stored, F.contentType(path)) : null;
  };
  const row = async (sha) => (await db.query(`select source, octet_length(data)::int as n, size from orb_blobs where sha = $1`, [sha]))[0];
  /** The store's copies of a file, by pathname: ["<sha[0:2]>/<sha>.<key>.<kind>", …]. */
  const copies = (sha) => [...store.objects.keys()].filter((k) => k.includes(sha));
  const reads = () => store.asked.filter((a) => a.startsWith('GET ')).length;

  before(async () => {
    pg = new PGlite();
    await pg.waitReady;
    await pg.exec(DDL);
    db = { kind: 'pglite', query: async (text, params = []) => (await pg.query(text, params)).rows };
    globalThis.fetch = async (url, init = {}) => {
      const u = String(url);
      if (u.startsWith(STORE)) return realFetch(url, init);
      const v = site[u];
      return v === undefined ? new Response('Not found', { status: 404 }) : new Response(v, { status: 200 });
    };
  });
  after(async () => {
    globalThis.fetch = realFetch;
    await pg?.close();
    server.close();
  });

  test('a big file that isn’t text is kept in the store, at an address of its own, as its kind; the database keeps its row only', async () => {
    const model = binary(BIG, 1, 'glTF');
    const { sha, size } = await F.putBlob(db, model);
    assert.equal(sha, sha256(model));
    assert.equal(size, model.length);
    const r = await row(sha);
    assert.deepEqual([r.n, r.size], [0, model.length]);
    const [copy] = copies(sha);
    assert.match(copy, new RegExp(`^${sha.slice(0, 2)}/${sha}\\.[0-9a-f]{12}\\.glb$`));
    assert.equal(r.source, `${STORE}/blob-files/${copy}`);
    assert.ok(S.isStored(r.source));
    const kept = store.objects.get(copy);
    assert.ok(kept.data.equals(model));
    assert.deepEqual([kept.type, kept.maxAge], ['model/gltf-binary', 31_536_000], 'served as a model, and kept by whoever fetched it');
    // The same file again: nothing more is sent.
    const asked = store.asked.length;
    await (await import('../../../server/files.ts?again=1')).putBlob(db, model);
    assert.deepEqual([copies(sha).length, store.asked.length], [1, asked]);
  });

  test('text and small files stay in the database, and so does a piece of an upload', async () => {
    const page = Buffer.concat([Buffer.from('<!doctype html>'), Buffer.alloc(BIG, 32)]);
    const small = binary(S.STORE_MIN - 1, 2);
    const before = store.objects.size;
    for (const b of [page, small]) {
      const { sha } = await F.putBlob(db, b);
      const r = await row(sha);
      assert.deepEqual([r.source, r.n], [null, b.length]);
    }
    const part = binary(BIG, 3);
    const { sha } = await F.putBlob(db, part, { part: true });
    assert.deepEqual([(await row(sha)).source, (await row(sha)).n], [null, part.length]);
    assert.equal(store.objects.size, before);
  });

  test('what a file is, from how it begins', () => {
    const kinds = { glTF: '.glb', '\x89PNG\r\n': '.png', '\xff\xd8\xff\xe0': '.jpg', GIF89a: '.gif', 'RIFF\0\0\0\0WEBP': '.webp', 'RIFF\0\0\0\0WAVE': '.wav', '\0\0\0\x20ftypavif': '.avif', '\0\0\0\x20ftypisom': '.mp4', '\0\0\0\x20ftypM4A ': '.m4a', '\0\0\0\x14ftypqt  ': '.mov', '\x1a\x45\xdf\xa3': '.webm', OggS: '.ogg', fLaC: '.flac', ID3: '.mp3', '\xff\xfb\x90': '.mp3', '\0asm': '.wasm', wOF2: '.woff2', wOFF: '.woff', OTTO: '.otf', '\xabKTX 20\xbb': '.ktx2', 'Kaydara FBX Binary': '.bin', '': '.bin' };
    for (const [start, kind] of Object.entries(kinds)) assert.equal(F.kindOf(binary(64, 0, start)), kind, JSON.stringify(start));
  });

  test('a stored file is read from the store; one the store has lost is an error, not an empty file', async () => {
    const data = binary(BIG, 4);
    const sha = sha256(data);
    store.objects.set(`aa/${sha}.abc123.bin`, { data, type: 'application/octet-stream', maxAge: 60 });
    await db.query(`insert into orb_blobs (sha, data, size, source) values ($1, ''::bytea, $2, $3)`, [sha, data.length, `${STORE}/blob-files/aa/${sha}.abc123.bin`]);
    assert.ok(Buffer.from(await F.getBlob(db, sha)).equals(data));

    const lost = binary(BIG, 5);
    await db.query(`insert into orb_blobs (sha, data, size, source) values ($1, ''::bytea, $2, $3)`, [sha256(lost), lost.length, `${STORE}/blob-files/aa/${sha256(lost)}.gone.bin`]);
    await assert.rejects(() => F.getBlob(db, sha256(lost)), /file store has no/);
  });

  test('a browser is sent to the store only for a stored file, under a name of the kind it is stored as', async () => {
    const model = binary(BIG, 6, 'glTF');
    const unknown = binary(BIG, 7, 'Kaydara FBX Binary');
    const small = binary(5_000, 8, 'glTF');
    const text = Buffer.alloc(BIG, 65);
    for (const b of [model, unknown, small, text]) await F.putBlob(db, b);
    const at = (b, path) => storedAddress(sha256(b), path);
    assert.equal(await at(model, 'models/ship.glb'), (await row(sha256(model))).source);
    assert.equal(await at(model, 'models/ship.GLB'), (await row(sha256(model))).source);
    assert.equal(await at(model, 'models/ship.png'), null, 'not as a picture');
    assert.equal(await at(model, 'models/ship.json'), null, 'nor as text');
    assert.equal(await at(unknown, 'models/walk.fbx'), (await row(sha256(unknown))).source, 'a kind with no type of its own is sent as plain bytes, there as here');
    assert.equal(await at(unknown, 'models/walk.glb'), null);
    assert.equal(await at(small, 'models/pebble.glb'), null, 'the database has it');
    assert.equal(await at(text, 'data/big.txt'), null);
    assert.equal(await at(binary(64, 9), 'nothing.glb'), null, 'no such file');
  });

  test('a store that’s down: the database keeps the file, as before', async () => {
    const data = binary(BIG, 10);
    store.down = true;
    try {
      const { sha } = await F.putBlob(db, data);
      const r = await row(sha);
      assert.deepEqual([r.source, r.n], [null, data.length]);
      assert.deepEqual(copies(sha), []);
      assert.equal(await storedAddress(sha, 'a.bin'), null);
    } finally {
      store.down = false;
    }
  });

  test('a file stored twice at once: one copy stays', async () => {
    const data = binary(BIG, 11);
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

  test('files the database keeps move to the store, a call’s bytes at a time; text, small files and files nothing uses stay', async () => {
    await db.query(`delete from orb_blobs`);
    store.objects.clear();
    const files = [binary(BIG, 21, 'glTF'), binary(BIG, 22), binary(BIG, 23), Buffer.alloc(BIG, 65), binary(1_000, 24)];
    const unused = binary(BIG, 25);
    for (const b of [...files, unused]) await db.query(`insert into orb_blobs (sha, data, size) values ($1, $2, $3)`, [sha256(b), b, b.length]);
    await F.putTree(db, Object.fromEntries(files.map((b, i) => [`f${i}`, sha256(b)])));
    const first = await F.moveToStore(db, '', BIG * 1.5);
    assert.deepEqual([first.files, first.bytes], [1, BIG]);
    assert.ok(first.next, 'more to go');
    let next = first.next;
    const total = { files: first.files, text: first.text };
    while (next) {
      const r = await F.moveToStore(db, next, BIG * 1.5);
      total.files += r.files;
      total.text += r.text;
      next = r.next;
    }
    assert.deepEqual(total, { files: 3, text: 1 });
    const rows = await db.query(`select sha, source, octet_length(data)::int as n from orb_blobs order by size, sha`);
    assert.equal(rows.filter((r) => S.isStored(r.source) && r.n === 0).length, 3);
    assert.equal(rows.filter((r) => r.source === null).length, 3, 'the text file, the small one and the one nothing uses');
    for (const b of files.slice(0, 3)) assert.ok(store.objects.get(copies(sha256(b))[0]).data.equals(b));
    assert.ok(copies(sha256(files[0]))[0].endsWith('.glb') && copies(sha256(files[1]))[0].endsWith('.bin'));
    assert.deepEqual(await F.moveToStore(db, '', BIG * 1.5), { files: 0, bytes: 0, text: 1, next: null }, 'again: nothing more moves');
  });

  test('files nothing uses are forgotten in the store too; what a world uses stays', async () => {
    const used = binary(BIG, 31);
    const unused = binary(BIG, 32);
    const listed = binary(BIG, 33);
    for (const b of [used, unused, listed]) {
      await F.putBlob(db, b);
      await db.query(`update orb_blobs set created_at = now() - interval '3 days' where sha = $1`, [sha256(b)]);
    }
    await db.query(`insert into orb_worlds (id, name, tree) values ('w', 'W', $1)`, [await F.putTree(db, { 'a.bin': sha256(used) })]);
    assert.equal(copies(sha256(unused)).length, 1);
    const gone = await F.pruneListed(db, [], [sha256(listed), sha256(used)]);
    assert.deepEqual([gone.blobs, gone.bytes], [1, BIG]);
    assert.deepEqual(copies(sha256(listed)), []);
    await F.pruneFiles(db);
    assert.deepEqual(copies(sha256(unused)), []);
    assert.equal(copies(sha256(used)).length, 1);
    assert.equal(await row(sha256(unused)), undefined);
  });

  test('a curated game’s stored files go on to GitHub, and the store lets them go', async () => {
    const COMMIT = 'c0ffee'.padEnd(40, '0');
    const model = binary(BIG, 41, 'glTF');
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
    assert.equal(await storedAddress(sha, 'models/ship.glb'), null, 'the app sends it from GitHub now');
  });

  test('a trace reads a world’s big file from the store: traces keep no copy of it', async () => {
    const T = await import('../../../server/traces.ts');
    const photo = binary(BIG, 51, '\x89PNG\r\n\x1a\n');
    const { sha } = await F.putBlob(db, photo);
    assert.equal(copies(sha).length, 1);
    const got = await T.traceBlob(db, sha);
    assert.equal(got.type, 'image/png');
    assert.ok(Buffer.from(got.data).equals(photo));
    assert.equal(await T.traceBlob(db, sha256('nothing at all')), null);
  });

  test('a file asked for twice at once is read once', async () => {
    const model = binary(BIG, 61);
    const { sha } = await F.putBlob(db, model);
    // A new process: nothing read yet.
    const fresh = await import('../../../server/files.ts?fresh=1');
    const before = reads();
    const [a, b] = await Promise.all([fresh.getBlob(db, sha), fresh.getBlob(db, sha)]);
    assert.ok(Buffer.from(a).equals(model) && a === b);
    assert.equal(reads() - before, 1);
    assert.equal(await fresh.getBlob(db, sha), a, 'and kept for the next asker');
    assert.equal(reads() - before, 1);
  });

  test('the lab can ask whether the store answers', async () => {
    assert.deepEqual(await S.storeStatus(), { on: true, ok: true });
    assert.equal(store.objects.get('robots.txt').data.toString(), 'User-agent: *\nDisallow: /\n', 'and search engines are told to stay out');
    assert.deepEqual(await S.storeStatus(), { on: true, ok: true }, 'asked again, the same');
    store.down = true;
    try {
      const s = await S.storeStatus();
      assert.deepEqual([s.on, s.ok], [true, false]);
      assert.ok(s.error);
    } finally {
      store.down = false;
    }
  });
});
