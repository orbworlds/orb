// Multi-file worlds: content-addressed storage.
//
// - A blob is a file's bytes, keyed by sha256 (orb_blobs). Identical files are stored once. The
//   bytes of a game imported from a public GitHub repository (and its remixes) can stay there:
//   `source` names the file at the commit it came from, it is read from GitHub (checked against
//   its sha) and the database keeps no copy (./ghfiles.ts moves them). Other big files that aren't
//   text (models, pictures, sounds) are kept in the file store (./store.ts; `source` is then the
//   copy's address there), so the database holds text and small files only.
// - Files and trees nothing points at any more (a build's steps, an upload that never went in a
//   world) can be forgotten two days on (pruneFiles, from the lab); storing one again makes it new.
// - A tree is a manifest { "path/to/file.js": blobSha } keyed by the sha256 of its canonical JSON
//   (orb_trees). Trees and blobs are immutable, so they cache forever.
// - A world with files points at its current tree (orb_worlds.tree; each version keeps its own),
//   and `orb_worlds.code` mirrors the tree's index.html (the page the world frame runs, with a
//   <base> pointing at /api/tree/<sha>/ so relative modules and assets load from the tree).
//
// A tree sha is a read capability (it can't be guessed without knowing every file), which is how
// private worlds' files stay private while still loading inside the opaque-origin world frame.

import { createHash } from 'node:crypto';
import { SITE } from '../lib/site';
import type { Db } from './db';
import { isStored, STORE_MIN, storeDelete, storeGet, storeOn, storePut } from './store';

export const ENTRY = 'index.html';

export const FILE_LIMITS = {
  /** One file (big ones stream out of /api/tree, past Vercel's 4.5 MB response cap). */
  file: 50_000_000,
  /** All files of a world (open-source games with their models, like Long Wind's 130 MB). */
  total: 200_000_000,
  files: 5000,
  path: 300,
} as const;

export type Tree = Record<string, string>;

/**
 * The page a folder's address opens (a game of several pages linking `../level-two/`):
 * `<folder>/index.html`, or null when `path` is a file or no such folder. Next.js drops the slash
 * at the end of every address, so the file route sends the browser on to that page: served at
 * `level-two`, its relative links (`./main.js`) would resolve a folder up.
 */
export function folderPage(tree: Tree, path: string): string | null {
  if (!path || tree[path]) return null;
  const page = `${path.replace(/\/+$/, '')}/${ENTRY}`;
  return tree[page] ? page : null;
}

const SHA_RE = /^[a-f0-9]{64}$/;
export const isSha = (s: unknown): s is string => typeof s === 'string' && SHA_RE.test(s);

export const sha256 = (data: Uint8Array | string): string => createHash('sha256').update(data).digest('hex');

const enc = new TextEncoder();
const toBytes = (data: Uint8Array | string): Uint8Array => (typeof data === 'string' ? enc.encode(data) : data);

// -- paths ------------------------------------------------------------------------------------

const SEGMENT_RE = /^[\w@+~()\-. ]+$/;

/** Normalize a relative file path ("./src//a.js" → "src/a.js"); null if it isn't a safe one. */
export function cleanPath(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  let p = raw.trim().replace(/\\/g, '/');
  while (p.startsWith('./')) p = p.slice(2);
  p = p.replace(/^\/+/, '').replace(/\/{2,}/g, '/').replace(/\/$/, '');
  if (!p || p.length > FILE_LIMITS.path) return null;
  const parts = p.split('/');
  if (parts.length > 24) return null;
  for (const s of parts) {
    if (s === '.' || s === '..' || !SEGMENT_RE.test(s) || s.trim() !== s) return null;
  }
  return p;
}

// -- content types ----------------------------------------------------------------------------

const TYPES: Record<string, string> = {
  html: 'text/html; charset=utf-8',
  htm: 'text/html; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  mjs: 'text/javascript; charset=utf-8',
  cjs: 'text/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8',
  json: 'application/json; charset=utf-8',
  map: 'application/json; charset=utf-8',
  txt: 'text/plain; charset=utf-8',
  md: 'text/markdown; charset=utf-8',
  csv: 'text/csv; charset=utf-8',
  xml: 'application/xml; charset=utf-8',
  svg: 'image/svg+xml',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  ico: 'image/x-icon',
  bmp: 'image/bmp',
  ktx2: 'image/ktx2',
  mp3: 'audio/mpeg',
  ogg: 'audio/ogg',
  oga: 'audio/ogg',
  wav: 'audio/wav',
  m4a: 'audio/mp4',
  flac: 'audio/flac',
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
  ogv: 'video/ogg',
  woff: 'font/woff',
  woff2: 'font/woff2',
  ttf: 'font/ttf',
  otf: 'font/otf',
  wasm: 'application/wasm',
  glb: 'model/gltf-binary',
  gltf: 'model/gltf+json',
  obj: 'text/plain; charset=utf-8',
  mtl: 'text/plain; charset=utf-8',
  hdr: 'application/octet-stream',
  glsl: 'text/plain; charset=utf-8',
  vert: 'text/plain; charset=utf-8',
  frag: 'text/plain; charset=utf-8',
  wgsl: 'text/plain; charset=utf-8',
  ts: 'text/plain; charset=utf-8',
  tsx: 'text/plain; charset=utf-8',
  jsx: 'text/plain; charset=utf-8',
};

export function contentType(path: string): string {
  const ext = path.slice(path.lastIndexOf('.') + 1).toLowerCase();
  return TYPES[ext] ?? 'application/octet-stream';
}

/** Whether bytes are text: no NUL in the first 8 KB, and valid UTF-8. */
export function isText(data: Uint8Array): boolean {
  const head = data.subarray(0, 8192);
  if (head.includes(0)) return false;
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(head.length < data.length ? head.subarray(0, lastBoundary(head)) : head);
    return true;
  } catch {
    return false;
  }
}

/** Index up to which a byte slice ends on a UTF-8 character boundary. */
function lastBoundary(b: Uint8Array): number {
  let i = b.length;
  for (let k = 0; k < 4 && i > 0; k++) {
    const c = b[i - 1];
    if ((c & 0xc0) !== 0x80) {
      // c starts a character: is it complete?
      const need = c >= 0xf0 ? 4 : c >= 0xe0 ? 3 : c >= 0xc0 ? 2 : 1;
      return b.length - (i - 1) >= need ? b.length : i - 1;
    }
    i--;
  }
  return b.length;
}

// -- caches (trees and blobs never change) ------------------------------------------------------

class Lru<V> {
  private readonly map = new Map<string, { v: V; size: number }>();
  private total = 0;
  private readonly maxSize: number;
  constructor(maxSize: number) {
    this.maxSize = maxSize;
  }
  get(k: string): V | undefined {
    const e = this.map.get(k);
    if (!e) return undefined;
    this.map.delete(k);
    this.map.set(k, e);
    return e.v;
  }
  delete(k: string): void {
    const e = this.map.get(k);
    if (!e) return;
    this.map.delete(k);
    this.total -= e.size;
  }
  set(k: string, v: V, size = 1): void {
    if (size > this.maxSize / 4) return;
    const old = this.map.get(k);
    if (old) {
      this.total -= old.size;
      this.map.delete(k);
    }
    this.map.set(k, { v, size });
    this.total += size;
    for (const [key, e] of this.map) {
      if (this.total <= this.maxSize) break;
      this.map.delete(key);
      this.total -= e.size;
    }
  }
}

const treeCache = new Lru<Tree>(400);
/** Files read lately, the biggest included: a model too big for the CDN to keep (over 10 MB) is asked for here at every load of its world, and must not be read from storage each time. */
const blobCache = new Lru<Uint8Array>(384_000_000);
/** Reads under way, by sha: a file asked for twice at once is read once. */
const reading = new Map<string, Promise<Uint8Array | null>>();

/** Trees and blobs this process stored (or found stored) in the last hour: not written again. Older ones are, as pruneFiles may have forgotten them since. */
const storedAt = new Map<string, number>();
const STORED_FOR = 3_600_000;
const storedLately = (key: string): boolean => Date.now() - (storedAt.get(key) ?? 0) < STORED_FOR;
function markStored(key: string): void {
  storedAt.delete(key);
  storedAt.set(key, Date.now());
  if (storedAt.size > 50_000) for (const k of storedAt.keys()) if (storedAt.delete(k) && storedAt.size <= 40_000) break;
}

// -- blobs --------------------------------------------------------------------------------------

/** Whether a file belongs in the file store (./store.ts): big and not text. Text and small files stay in the database. */
const storable = (bytes: Uint8Array): boolean => storeOn() && bytes.length >= STORE_MIN && !isText(bytes);

/**
 * What a binary file is, as a file extension, from how its bytes begin (".bin" when that doesn't
 * say). The store serves a copy as that kind (contentType), and a browser is sent there only for
 * a path of the same kind, so a file never arrives as something its name doesn't say.
 */
export function kindOf(b: Uint8Array): string {
  const at = (i: number, text: string) => Buffer.from(b.subarray(i, i + text.length)).toString('latin1') === text;
  if (at(0, 'glTF')) return '.glb';
  if (at(0, '\x89PNG')) return '.png';
  if (at(0, '\xff\xd8\xff')) return '.jpg';
  if (at(0, 'GIF8')) return '.gif';
  if (at(0, 'RIFF')) return at(8, 'WEBP') ? '.webp' : at(8, 'WAVE') ? '.wav' : '.bin';
  if (at(4, 'ftyp')) return at(8, 'avif') || at(8, 'avis') ? '.avif' : at(8, 'M4A ') ? '.m4a' : at(8, 'qt  ') ? '.mov' : '.mp4';
  if (at(0, '\x1a\x45\xdf\xa3')) return '.webm';
  if (at(0, 'OggS')) return '.ogg';
  if (at(0, 'fLaC')) return '.flac';
  if (at(0, 'ID3') || (b[0] === 0xff && (b[1] & 0xe6) === 0xe2)) return '.mp3';
  if (at(0, '\0asm')) return '.wasm';
  if (at(0, 'wOF2')) return '.woff2';
  if (at(0, 'wOFF')) return '.woff';
  if (at(0, 'OTTO')) return '.otf';
  if (at(0, '\xabKTX 20\xbb')) return '.ktx2';
  return '.bin';
}

/** Forget stored copies whose rows are gone. A failure only leaves them there, taking room: it is logged, never thrown. */
export async function forgetStored(rows: Array<{ source: string | null }>): Promise<void> {
  const copies = rows.map((r) => r.source).filter(isStored);
  if (copies.length) await storeDelete(copies).catch((e: unknown) => console.error('[orb] file store: copies left behind', e instanceof Error ? e.message : e));
}

/** When the store last took long to fail: for a minute after, it isn't asked (an import's files must not each wait on a store that is down). */
let storeSlowAt = 0;

/** A copy of a file in the store, as its kind says; null (and a line in the log) when the store doesn't take it. */
async function toStore(sha: string, bytes: Uint8Array): Promise<string | null> {
  if (Date.now() - storeSlowAt < 60_000) return null;
  const ext = kindOf(bytes);
  const began = Date.now();
  return storePut(sha, bytes, ext, contentType(ext)).catch((e: unknown) => {
    if (Date.now() - began > 10_000) storeSlowAt = Date.now();
    console.error('[orb] file store: kept in the database instead', e instanceof Error ? e.message : e);
    return null;
  });
}

/**
 * Store bytes (or text) and return their sha. A file stored before counts as new again (pruneFiles
 * keeps it). `part` is for a piece of an upload still under way: it stays in the database until the
 * whole file is put together, then nothing uses it.
 */
export async function putBlob(db: Db, data: Uint8Array | string, o: { part?: boolean } = {}): Promise<{ sha: string; size: number }> {
  const bytes = toBytes(data);
  if (bytes.length > FILE_LIMITS.file) throw new FileError(`That file is too big (over ${Math.round(FILE_LIMITS.file / 1e6)} MB).`);
  const sha = sha256(bytes);
  if (!storedLately(`b:${sha}`)) {
    const big = !o.part && storable(bytes);
    // A big file already stored (an import tried again) isn't sent again.
    const kept = bytes.length > 256_000 || big ? (await db.query(`update orb_blobs set created_at = now() where sha = $1 returning sha`, [sha])).length > 0 : false;
    if (!kept) {
      // A copy in the file store; if the store doesn't take it, the database keeps the bytes as before.
      const source = big ? await toStore(sha, bytes) : null;
      if (source) {
        const [row] = await db.query<{ source: string | null }>(
          `insert into orb_blobs (sha, data, size, source) values ($1, ''::bytea, $2, $3) on conflict (sha) do update set created_at = now() returning source`,
          [sha, bytes.length, source],
        );
        // Someone stored the same file meanwhile: theirs is the one kept.
        if (row?.source !== source) await forgetStored([{ source }]);
      } else {
        await db.query(
          `insert into orb_blobs (sha, data, size) values ($1, $2, $3)
           on conflict (sha) do update set created_at = now() where orb_blobs.created_at < now() - interval '1 day'`,
          [sha, Buffer.from(bytes), bytes.length],
        );
      }
    }
    markStored(`b:${sha}`);
    blobCache.set(sha, bytes, bytes.length);
  }
  return { sha, size: bytes.length };
}

export async function getBlob(db: Db, sha: string): Promise<Uint8Array | null> {
  const hit = blobCache.get(sha);
  if (hit) return hit;
  let read = reading.get(sha);
  if (!read) {
    read = readBlob(db, sha).finally(() => reading.delete(sha));
    reading.set(sha, read);
  }
  return read;
}

async function readBlob(db: Db, sha: string): Promise<Uint8Array | null> {
  // The database's own copy comes as base64: Postgres would send it as hex, twice its size, and
  // every byte the database sends counts against its plan (and takes time).
  const rows = await db.query<{ b64: string | null; source: string | null }>(`select case when source is null then encode(data, 'base64') end as b64, source from orb_blobs where sha = $1`, [sha]);
  if (!rows[0]) return null;
  const { source } = rows[0];
  const bytes = isStored(source) ? await storeGet(source) : source ? await sourceBytes(source, sha) : Buffer.from(rows[0].b64 ?? '', 'base64');
  if (!bytes) throw new Error(isStored(source) ? `The file store has no ${sha.slice(0, 12)}` : `GitHub didn't send ${source}`);
  blobCache.set(sha, bytes, bytes.length);
  return bytes;
}

/** Whether a file served as `type` is text by its name: a page, a module, a style, data. */
export const isTextType = (type: string): boolean => /^text\/|json|javascript|xml/.test(type);

/**
 * Files this size and up that aren't text by their name (models, pictures, sounds, video) have an
 * address of their own, which names their bytes and nothing else: /api/blob/<sha>.<ext>. A browser
 * asking a world for one is sent on there (src/app/api/tree), so it keeps the file from one
 * version of the world to the next and from one world to its remix, where the world's own
 * addresses change with every version. Text keeps the world's address (a module's relative
 * imports resolve there), and so do small files, which load fastest in one step.
 */
export const OWN_ADDRESS_MIN = 64_000;

/** A file's own address, served as the kind of file `path` names. */
export function ownAddress(sha: string, path: string): string {
  const ext = /\.([a-z0-9]{1,12})$/i.exec(path)?.[1].toLowerCase();
  return `/api/blob/${sha}${ext ? `.${ext}` : ''}`;
}

/** Sizes of files the store doesn't keep, by sha (a size never changes; moveToStore forgets the ones it moves). */
const sizes = new Lru<number>(50_000);

/**
 * Where a file is, for sending it: its size, and its address in the file store when the store
 * keeps it (./store.ts). Null: no such file. A small file the database has is read on the way
 * (getBlob then has it), as it is about to be sent from here: one question to the database, not two.
 */
export async function blobPlace(db: Db, sha: string): Promise<{ size: number; stored: string | null } | null> {
  const known = sizes.get(sha);
  if (known !== undefined) return { size: known, stored: null };
  const rows = await db.query<{ size: number | string; source: string | null; b64: string | null }>(
    `select size, source, case when source is null and size < $2 then encode(data, 'base64') end as b64 from orb_blobs where sha = $1`,
    [sha, OWN_ADDRESS_MIN],
  );
  if (!rows[0]) return null;
  const size = Number(rows[0].size);
  if (isStored(rows[0].source)) return { size, stored: rows[0].source };
  if (rows[0].b64 !== null) blobCache.set(sha, Buffer.from(rows[0].b64, 'base64'), size);
  sizes.set(sha, size);
  return { size, stored: null };
}

/**
 * The store's address of a file for a browser that asked for it as `type`, when the store serves
 * it as that kind (so a file never arrives as something its name doesn't say). Null: the app
 * sends it.
 */
export const storedAs = (stored: string | null, type: string): string | null => (stored && contentType(new URL(stored).pathname) === type ? stored : null);

/**
 * Move files the database keeps to the file store: the next ones after `after` (by sha) that belong
 * there, about `maxBytes` of them per call (`next` is where the following call goes on, null when
 * done). Like a move to GitHub (./ghfiles.ts), each file's old bytes pass through Postgres's
 * write-ahead log, which needs room on the disk until Postgres recycles it. Pieces of uploads
 * (files nothing uses) stay: they are forgotten soon.
 */
export async function moveToStore(db: Db, after: string, maxBytes: number): Promise<{ files: number; bytes: number; text: number; next: string | null }> {
  const out = { files: 0, bytes: 0, text: 0, next: null as string | null };
  if (!storeOn()) return out;
  const rows = await db.query<{ sha: string; size: number }>(
    `with used as (select distinct f.value as sha from orb_trees t, jsonb_each_text(t.files) as f)
     select b.sha, b.size from orb_blobs b where b.source is null and b.size >= $1 and b.sha > $2 and exists (select 1 from used u where u.sha = b.sha) order by b.sha limit 2000`,
    [STORE_MIN, after],
  );
  for (const r of rows) {
    if (out.files && out.bytes + Number(r.size) > maxBytes) break;
    out.next = r.sha;
    const [row] = await db.query<{ data: Uint8Array }>(`select data from orb_blobs where sha = $1 and source is null`, [r.sha]);
    if (!row) continue;
    if (isText(row.data)) {
      out.text++;
      continue;
    }
    const ext = kindOf(row.data);
    const source = await storePut(r.sha, row.data, ext, contentType(ext));
    const moved = await db.query(`update orb_blobs set source = $2, data = ''::bytea where sha = $1 and source is null returning sha`, [r.sha, source]);
    if (!moved.length) {
      await forgetStored([{ source }]);
      continue;
    }
    sizes.delete(r.sha);
    out.files++;
    out.bytes += Number(r.size);
  }
  // Fewer rows than asked for and all of them seen: nothing is left.
  if (rows.length < 2000 && out.next === (rows[rows.length - 1]?.sha ?? null)) out.next = null;
  return out;
}

const GITHUB_RAW = process.env.ORB_GITHUB_RAW || 'https://raw.githubusercontent.com'; // overridable for tests
const JSDELIVR = process.env.ORB_JSDELIVR || 'https://cdn.jsdelivr.net/gh';
const SOURCE_RE = /^([\w.-]+)\/([\w.-]+)@([0-9a-f]{40})\/(.+)$/;

/** Where a file of a public GitHub repository can be read: "owner/repo@commit/path" → GitHub's own file host, then jsDelivr's. */
export function sourceUrls(source: string): string[] {
  const m = SOURCE_RE.exec(source);
  if (!m) return [];
  const [, owner, repo, commit, path] = m;
  const p = path.split('/').map(encodeURIComponent).join('/');
  return [`${GITHUB_RAW}/${owner}/${repo}/${commit}/${p}`, `${JSDELIVR}/${owner}/${repo}@${commit}/${p}`];
}

/** A file's bytes from GitHub, exactly as stored (its sha), or null when neither host has them so. */
export async function sourceBytes(source: string, sha: string): Promise<Uint8Array | null> {
  for (const url of sourceUrls(source)) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(60_000), headers: { 'user-agent': `Orb (+${SITE})` } });
      if (!res.ok) continue;
      const bytes = new Uint8Array(await res.arrayBuffer());
      if (sha256(bytes) === sha) return bytes;
    } catch {
      /* the next host */
    }
  }
  return null;
}

export async function getText(db: Db, sha: string): Promise<string | null> {
  const b = await getBlob(db, sha);
  return b ? new TextDecoder().decode(b) : null;
}

export async function blobSizes(db: Db, shas: string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  const unique = [...new Set(shas)];
  for (let i = 0; i < unique.length; i += 1000) {
    const rows = await db.query<{ sha: string; size: number }>(`select sha, size from orb_blobs where sha = any($1::text[])`, [unique.slice(i, i + 1000)]);
    for (const r of rows) out.set(r.sha, Number(r.size));
  }
  return out;
}

// -- trees --------------------------------------------------------------------------------------

export class FileError extends Error {}

function canonical(tree: Tree): string {
  const sorted: Tree = {};
  for (const k of Object.keys(tree).sort()) sorted[k] = tree[k];
  return JSON.stringify(sorted);
}

/** Store a manifest (its blobs must exist) and return its sha. Enforces the size limits. */
export async function putTree(db: Db, tree: Tree): Promise<string> {
  const paths = Object.keys(tree);
  if (paths.length > FILE_LIMITS.files) throw new FileError(`Too many files (max ${FILE_LIMITS.files}).`);
  const json = canonical(tree);
  const sha = sha256(json);
  if (storedLately(`t:${sha}`)) return sha;
  // Stored before: it counts as new again (pruneFiles keeps it).
  const exists = await db.query(`update orb_trees set created_at = now() where sha = $1 returning sha`, [sha]);
  if (!exists.length) {
    // One size per blob: a file at two paths is stored once.
    const sizes = await blobSizes(db, Object.values(tree));
    for (const [p, b] of Object.entries(tree)) if (!sizes.has(b)) throw new Error(`missing blob for ${p}`);
    const total = [...sizes.values()].reduce((n, size) => n + size, 0);
    if (total > FILE_LIMITS.total) throw new FileError(`This world would be too big (over ${Math.round(FILE_LIMITS.total / 1e6)} MB of files).`);
    await db.query(`insert into orb_trees (sha, files, size, count) values ($1, $2::jsonb, $3, $4) on conflict (sha) do update set created_at = now()`, [sha, json, total, paths.length]);
  }
  treeCache.set(sha, JSON.parse(json) as Tree, 1);
  markStored(`t:${sha}`);
  return sha;
}

/** What points at trees: worlds, their kept versions, builds and GitHub syncs. */
const LIVE_TREES = `select tree as sha from orb_worlds where tree is not null
  union select tree from orb_world_versions where tree is not null
  union select unnest(array[base_tree, tree, committed_tree, saved_tree]) from orb_agent_jobs
  union select synced_tree from orb_world_repos where synced_tree is not null`;

/** What pruneFiles would forget now: trees nothing points at, and files only such trees have (both two days old). */
export async function unusedFiles(db: Db): Promise<{ trees: string[]; blobs: Array<[string, number]> }> {
  const trees = await db.query<{ sha: string }>(
    `select t.sha from orb_trees t where t.created_at < now() - interval '2 days' and not exists (select 1 from (${LIVE_TREES}) l where l.sha = t.sha) order by t.sha`,
  );
  const blobs = await db.query<{ sha: string; size: number }>(
    `with dead as (select unnest($1::text[]) as sha),
       used as (select distinct f.value as sha from orb_trees t, jsonb_each_text(t.files) as f where not exists (select 1 from dead d where d.sha = t.sha))
     select b.sha, b.size from orb_blobs b where b.created_at < now() - interval '2 days' and not exists (select 1 from used u where u.sha = b.sha) order by b.sha`,
    [trees.map((t) => t.sha)],
  );
  return { trees: trees.map((t) => t.sha), blobs: blobs.map((b) => [b.sha, Number(b.size)]) };
}

/** Forget exactly these trees and files (a backup has them), those still unused (as pruneFiles judges). */
export async function pruneListed(db: Db, trees: string[], blobs: string[]): Promise<{ trees: number; blobs: number; bytes: number }> {
  const t = trees.length
    ? await db.query(
        `delete from orb_trees t where t.sha = any($1::text[]) and t.created_at < now() - interval '2 days' and not exists (select 1 from (${LIVE_TREES}) l where l.sha = t.sha) returning t.sha`,
        [trees],
      )
    : [];
  const b = blobs.length
    ? await db.query<{ sha: string; size: number; source: string | null }>(
        `with used as (select distinct f.value as sha from orb_trees t, jsonb_each_text(t.files) as f)
         delete from orb_blobs b where b.sha = any($1::text[]) and b.created_at < now() - interval '2 days' and not exists (select 1 from used u where u.sha = b.sha) returning b.sha, b.size, b.source`,
        [blobs],
      )
    : [];
  await forgetStored(b);
  return { trees: t.length, blobs: b.length, bytes: b.reduce((n, r) => n + Number(r.size), 0) };
}

// -- giving the files table's free space back on a small disk ----------------------------------------
// VACUUM FULL copies a table in one go and writes the copy through the write-ahead log, which on the
// free plan's 2 GB disk can't fit next to the old copy. The same in pieces: copy what the table keeps
// a few MB at a time (the log is recycled between pieces), put the copy in its place under a short
// lock with whatever changed meanwhile, then drop the old one (src/app/lab/[key]/space).

/** Start the copy (same columns, keys and defaults; row-level security on, as for every table). */
export async function rebuildStart(db: Db): Promise<void> {
  await db.query(`create table if not exists orb_blobs_next (like orb_blobs including all)`);
  await db.query(`alter table orb_blobs_next enable row level security`);
}

/** Copy the next rows, about `maxBytes` of bytes kept here (a file on GitHub or in the file store counts for none). */
export async function rebuildCopy(db: Db, maxBytes: number): Promise<{ rows: number; bytes: number; left: number }> {
  const rows = await db.query<{ sha: string; n: number }>(
    `select b.sha, (case when b.source is null then b.size else 0 end)::float8 as n from orb_blobs b
     where not exists (select 1 from orb_blobs_next x where x.sha = b.sha) order by b.sha limit 5000`,
  );
  let bytes = 0;
  const take: string[] = [];
  for (const r of rows) {
    if (take.length && bytes + Number(r.n) > maxBytes) break;
    take.push(r.sha);
    bytes += Number(r.n);
  }
  if (take.length) await db.query(`insert into orb_blobs_next select * from orb_blobs where sha = any($1::text[]) on conflict (sha) do nothing`, [take]);
  const [left] = await db.query<{ n: number }>(`select count(*)::int as n from orb_blobs b where not exists (select 1 from orb_blobs_next x where x.sha = b.sha)`);
  return { rows: take.length, bytes, left: Number(left.n) };
}

/** Put the copy in the table's place, with what changed meanwhile, in one statement under a lock. */
export async function rebuildSwap(db: Db): Promise<void> {
  await db.query(`do $$ begin
    lock table orb_blobs in access exclusive mode;
    insert into orb_blobs_next select * from orb_blobs b where not exists (select 1 from orb_blobs_next n where n.sha = b.sha);
    update orb_blobs_next n set created_at = b.created_at, source = b.source, data = case when b.source is null then n.data else ''::bytea end
      from orb_blobs b where b.sha = n.sha and (n.created_at is distinct from b.created_at or n.source is distinct from b.source);
    delete from orb_blobs_next n where not exists (select 1 from orb_blobs b where b.sha = n.sha);
    alter table orb_blobs rename to orb_blobs_old;
    alter table orb_blobs_next rename to orb_blobs;
  end $$`);
}

/** Drop the old table once the copy is in its place (that gives its space back). */
export async function rebuildDrop(db: Db): Promise<void> {
  await db.query(`drop table if exists orb_blobs_old`);
}

/**
 * Forget trees nothing points at and files no tree has, two days after they were last stored (a
 * build in progress points at its own; an upload goes in a world within minutes). At most `limit`
 * of each per call. The age is checked on the row itself, so one stored again meanwhile stays.
 */
export async function pruneFiles(db: Db, limit = 1000): Promise<{ trees: number; blobs: number; bytes: number }> {
  const trees = await db.query(
    `delete from orb_trees t where t.created_at < now() - interval '2 days' and t.sha in (
       select x.sha from orb_trees x where x.created_at < now() - interval '2 days' and not exists (select 1 from (${LIVE_TREES}) l where l.sha = x.sha) limit $1)
     returning t.sha`,
    [limit],
  );
  const blobs = await db.query<{ sha: string; size: number; source: string | null }>(
    `with used as (select distinct f.value as sha from orb_trees t, jsonb_each_text(t.files) as f)
     delete from orb_blobs b where b.created_at < now() - interval '2 days' and b.sha in (
       select x.sha from orb_blobs x where x.created_at < now() - interval '2 days' and not exists (select 1 from used u where u.sha = x.sha) limit $1)
     returning b.sha, b.size, b.source`,
    [limit],
  );
  await forgetStored(blobs);
  return { trees: trees.length, blobs: blobs.length, bytes: blobs.reduce((n, r) => n + Number(r.size), 0) };
}

export async function getTree(db: Db, sha: string): Promise<Tree | null> {
  if (!isSha(sha)) return null;
  const hit = treeCache.get(sha);
  if (hit) return hit;
  const rows = await db.query<{ files: Tree }>(`select files from orb_trees where sha = $1`, [sha]);
  if (!rows[0]) return null;
  const files = rows[0].files;
  treeCache.set(sha, files, 1);
  return files;
}

/** A one-file tree holding a single-file world's page. */
export async function treeFromCode(db: Db, code: string): Promise<string> {
  const { sha } = await putBlob(db, code);
  return putTree(db, { [ENTRY]: sha });
}

/** The entry page of a tree (empty if it has none). */
export async function entryOf(db: Db, tree: Tree): Promise<string> {
  const sha = tree[ENTRY];
  return sha ? ((await getText(db, sha)) ?? '') : '';
}

/**
 * Three-way merge by file: the changes from `base` to `ours` applied on top of `theirs` (the
 * world's tree now, which may have moved on while an agent worked). A file both sides changed
 * takes our version.
 */
export function mergeTrees(base: Tree, ours: Tree, theirs: Tree): Tree {
  const out: Tree = { ...theirs };
  for (const p of new Set([...Object.keys(base), ...Object.keys(ours)])) {
    if (base[p] === ours[p]) continue;
    if (ours[p] === undefined) delete out[p];
    else out[p] = ours[p];
  }
  return out;
}
