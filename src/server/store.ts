// Orb's file store: where big binary world files (models, pictures, sounds, video) live instead
// of the database, each under its sha. It is Supabase Storage, in the project the database is in:
// a private bucket only the server reads and writes, with the key Vercel's Supabase integration
// sets. Files and file storage have their own room on Supabase's plans (1 GB on the free one),
// next to the database's (500 MB), which then holds text and small files only (./files.ts).
// Without the environment for it there is no store and every file stays in the database.

const BASE = (process.env.ORB_STORE_URL || (process.env.SUPABASE_URL ? `${process.env.SUPABASE_URL.replace(/\/+$/, '')}/storage/v1` : '')).replace(/\/+$/, '');
/** The service key, old style or new: whichever the project takes (tried in this order, the one that works is kept). */
const KEYS = [process.env.ORB_STORE_KEY, process.env.SUPABASE_SERVICE_ROLE_KEY, process.env.SUPABASE_SECRET_KEY].filter((k): k is string => !!k);
const BUCKET = process.env.ORB_STORE_BUCKET || 'orb-files';

/** Files this size and up go to the store when they aren't text (smaller ones load fastest from the database). */
export const STORE_MIN = 64_000;

export const storeOn = (): boolean => !!BASE && KEYS.length > 0;

const state = { key: 0, bucket: false };
/** Where a stored copy is: each has its own key (orb_blobs.source is "store:<key>"), so forgetting one can never take a file stored again meanwhile. */
const at = (sha: string, key: string): string => `${sha.slice(0, 2)}/${sha}.${key}`;

/** The key in a file's `source` when the store has it ("store:<key>"), or null (the database or GitHub has it). */
export const storeKey = (source: string | null | undefined): string | null => (source?.startsWith('store:') ? source.slice(6) : null);

async function call(method: string, path: string, init: { body?: BodyInit; type?: string; headers?: Record<string, string>; ms?: number } = {}): Promise<Response> {
  for (;;) {
    const key = KEYS[state.key];
    const res = await fetch(`${BASE}${path}`, {
      method,
      body: init.body,
      headers: { authorization: `Bearer ${key}`, apikey: key, ...(init.type ? { 'content-type': init.type } : {}), ...init.headers },
      signal: AbortSignal.timeout(init.ms ?? 120_000),
    });
    // A key the project doesn't take: the next one, from now on.
    if ((res.status === 401 || res.status === 403) && state.key < KEYS.length - 1) {
      await res.arrayBuffer().catch(() => null);
      state.key++;
      continue;
    }
    return res;
  }
}

const said = async (res: Response): Promise<string> => `${res.status} ${(await res.text().catch(() => '')).slice(0, 200)}`;

/** The bucket, made on first use (private: only the service key reads it). */
async function bucket(): Promise<void> {
  if (state.bucket) return;
  const res = await call('POST', '/bucket', { body: JSON.stringify({ id: BUCKET, name: BUCKET, public: false }), type: 'application/json', ms: 30_000 });
  // Storage answers 400 or 409 for a bucket that's there already.
  if (!res.ok && !/exist|duplicate/i.test(await res.clone().text().catch(() => ''))) throw new Error(`The file store has no bucket: ${await said(res)}`);
  await res.arrayBuffer().catch(() => null);
  state.bucket = true;
}

/** Keep a copy of a file's bytes under a key of its own. */
export async function storePut(sha: string, key: string, bytes: Uint8Array): Promise<void> {
  const send = () => call('POST', `/object/${BUCKET}/${at(sha, key)}`, { body: Buffer.from(bytes), type: 'application/octet-stream', headers: { 'x-upsert': 'true' } });
  let res = await send();
  if (!res.ok && !state.bucket) {
    await res.arrayBuffer().catch(() => null);
    await bucket();
    res = await send();
  }
  if (!res.ok) throw new Error(`The file store didn't take ${sha.slice(0, 12)}: ${await said(res)}`);
  await res.arrayBuffer().catch(() => null);
  state.bucket = true;
}

/** A stored copy's bytes, or null when the store has none there. */
export async function storeGet(sha: string, key: string): Promise<Uint8Array | null> {
  const res = await call('GET', `/object/${BUCKET}/${at(sha, key)}`);
  if (res.status === 404 || (res.status === 400 && /not.?found/i.test(await res.clone().text().catch(() => '')))) return null;
  if (!res.ok) throw new Error(`The file store didn't send ${sha.slice(0, 12)}: ${await said(res)}`);
  return new Uint8Array(await res.arrayBuffer());
}

/** Forget stored copies ([sha, key] each; ones the store doesn't have are fine). */
export async function storeDelete(copies: Array<[string, string]>): Promise<void> {
  for (let i = 0; i < copies.length; i += 500) {
    const res = await call('DELETE', `/object/${BUCKET}`, { body: JSON.stringify({ prefixes: copies.slice(i, i + 500).map(([sha, key]) => at(sha, key)) }), type: 'application/json' });
    if (!res.ok) throw new Error(`The file store didn't forget its files: ${await said(res)}`);
    await res.arrayBuffer().catch(() => null);
  }
}

/** For the lab: whether the store is set up and answers (it makes the bucket if there is none yet). */
export async function storeStatus(): Promise<{ on: boolean; bucket?: string; ok?: boolean; error?: string }> {
  if (!storeOn()) return { on: false };
  try {
    await bucket();
    const res = await call('GET', `/bucket/${BUCKET}`, { ms: 30_000 });
    if (!res.ok) return { on: true, bucket: BUCKET, ok: false, error: await said(res) };
    await res.arrayBuffer().catch(() => null);
    return { on: true, bucket: BUCKET, ok: true };
  } catch (e) {
    return { on: true, bucket: BUCKET, ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}
