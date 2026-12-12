// Orb's file store: where a world's big files that aren't text (models, pictures, sounds, video)
// live instead of the database: a public Vercel Blob store connected to the project. Each stored
// copy has an address of its own that can't be guessed (the file's sha and a random key), never
// changes, and is served by Vercel's CDN however big the file is. A browser asking for such a
// file is sent to that address (src/app/api/tree) and keeps what it gets for good, whichever
// version of the world asks next. The app's own responses can't do that: the CDN keeps them only
// up to 10 MB, and a world's own addresses change with every version. The database then holds
// text and files under STORE_MIN only (./files.ts). Without a store connected (BLOB_STORE_ID or
// BLOB_READ_WRITE_TOKEN, which Vercel sets) every file stays in the database.

import { randomBytes } from 'node:crypto';

/** Vercel's client for the store, loaded when a file is stored or forgotten: reading needs none of it, and it is a lot of code to load at every start of the app. */
const client = () => import('@vercel/blob');

/** Files this size and up go to the store when they aren't text (smaller ones load fastest straight from the app). */
export const STORE_MIN = 1_000_000;

const YEAR = 31_536_000;

export const storeOn = (): boolean => !!(process.env.BLOB_STORE_ID || process.env.BLOB_READ_WRITE_TOKEN);

/** Whether a file's `source` is its address in the store (else the database or GitHub has it). */
export const isStored = (source: string | null | undefined): source is string => !!source && /^https?:\/\//.test(source);

const why = (e: unknown): string => (e instanceof Error ? e.message : String(e)).slice(0, 200);

/**
 * Keep a copy of a file's bytes and return its address. Each copy has a key of its own, so
 * forgetting one can never take a file that was stored again meanwhile. `ext` (".glb") and `type`
 * say what it is: the store serves it as that.
 */
export async function storePut(sha: string, bytes: Uint8Array, ext: string, type: string): Promise<string> {
  const path = `${sha.slice(0, 2)}/${sha}.${randomBytes(6).toString('hex')}${ext}`;
  try {
    const { put } = await client();
    const blob = await put(path, Buffer.from(bytes), { access: 'public', addRandomSuffix: false, contentType: type, cacheControlMaxAge: YEAR, abortSignal: AbortSignal.timeout(60_000) });
    return blob.url;
  } catch (e) {
    throw new Error(`The file store didn't take ${sha.slice(0, 12)}: ${why(e)}`);
  }
}

/** A stored copy's bytes, or null when the store has none at that address. */
export async function storeGet(url: string): Promise<Uint8Array | null> {
  const res = await fetch(url, { signal: AbortSignal.timeout(120_000) });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`The file store didn't send ${new URL(url).pathname.slice(4, 16)}: ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
}

/** Forget stored copies, by address (ones the store doesn't have are fine). */
export async function storeDelete(urls: string[]): Promise<void> {
  for (let i = 0; i < urls.length; i += 100) {
    try {
      const { del } = await client();
      await del(urls.slice(i, i + 100), { abortSignal: AbortSignal.timeout(60_000) });
    } catch (e) {
      throw new Error(`The file store didn't forget its files: ${why(e)}`);
    }
  }
}

/**
 * For the lab: whether a store is connected and takes a file. The file it sends is the store's
 * robots.txt, which keeps search engines out (a stored copy's address is only ever given to a
 * world's own page, but an address can travel).
 */
export async function storeStatus(): Promise<{ on: boolean; ok?: boolean; error?: string }> {
  if (!storeOn()) return { on: false };
  try {
    const { put } = await client();
    await put('robots.txt', 'User-agent: *\nDisallow: /\n', { access: 'public', addRandomSuffix: false, allowOverwrite: true, contentType: 'text/plain', abortSignal: AbortSignal.timeout(30_000) });
    return { on: true, ok: true };
  } catch (e) {
    return { on: true, ok: false, error: why(e) };
  }
}
