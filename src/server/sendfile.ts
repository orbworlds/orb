// Sending one of a world's files to a browser (src/app/api/tree, src/app/api/blob): the headers
// every such answer carries, the bytes whole or in the part a Range request asks for, and a wait
// when the database is busy.
//
// Worlds run in an opaque-origin sandboxed frame, so CORS is open; and a file opened directly (not
// inside the world frame) is still sandboxed by its CSP, so it can never act as Orb's own origin.

const SANDBOX_CSP = 'sandbox allow-scripts allow-pointer-lock allow-popups allow-popups-to-escape-sandbox allow-forms allow-modals allow-downloads';

export const FILE_HEADERS = {
  'access-control-allow-origin': '*',
  'cross-origin-resource-policy': 'cross-origin',
  'x-content-type-options': 'nosniff',
  'content-security-policy': SANDBOX_CSP,
};

/** For what never changes at its address: browsers and Vercel's CDN keep it. */
export const FOREVER = 'public, max-age=31536000, immutable';

/** Vercel buffers a whole response up to 4.5 MB; bigger files (models) go out as a stream. */
const STREAM_OVER = 4_000_000;
function chunked(bytes: Uint8Array): ReadableStream<Uint8Array> {
  let at = 0;
  return new ReadableStream({
    pull(c) {
      c.enqueue(bytes.slice(at, (at += 1_000_000)));
      if (at >= bytes.length) c.close();
    },
  });
}

/** The bytes a `Range: bytes=a-b` header asks for of `size` (null: all of them; 'bad': none can be given). */
function byteRange(header: string | null, size: number): [number, number] | null | 'bad' {
  const m = /^bytes=(\d*)-(\d*)$/.exec(header?.trim() ?? '');
  if (!m || (!m[1] && !m[2])) return null;
  const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
  const end = m[1] && m[2] ? Math.min(size - 1, Number(m[2])) : size - 1;
  return start <= end && start < size ? [start, end] : 'bad';
}

export function fileNotFound(): Response {
  return new Response('Not found', { status: 404, headers: { ...FILE_HEADERS, 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'public, max-age=60' } });
}

/**
 * A file's bytes as `type`, kept for good by browsers and the CDN (the address names the bytes:
 * `sha` is their hash). A Range request gets just those bytes (206): Safari plays a video only so.
 */
export function sendFile(req: Request, bytes: Uint8Array, type: string, sha: string): Response {
  const headers = { ...FILE_HEADERS, 'content-type': type, 'accept-ranges': 'bytes', etag: `"${sha}"` };
  const range = byteRange(req.headers.get('range'), bytes.length);
  if (range === 'bad') return new Response(null, { status: 416, headers: { ...headers, 'content-range': `bytes */${bytes.length}` } });
  if (range) {
    const part = bytes.slice(range[0], range[1] + 1);
    // The browser keeps a part; the CDN only whole files.
    const partHeaders = { ...headers, 'content-range': `bytes ${range[0]}-${range[1]}/${bytes.length}`, 'cache-control': FOREVER, 'cdn-cache-control': 'no-store' };
    return new Response(part.length > STREAM_OVER ? chunked(part) : new Uint8Array(part), { status: 206, headers: partHeaders });
  }
  return new Response(bytes.length > STREAM_OVER ? chunked(bytes) : new Uint8Array(bytes), { headers: { ...headers, 'cache-control': FOREVER, 'cdn-cache-control': FOREVER } });
}

/**
 * Send the browser on to where the file is. `forGood` (308): the address it goes to never changes.
 * Otherwise (307) it is kept for minutes only, by browsers and the CDN: a file's place in the file
 * store can change.
 */
export function sendOn(location: string, forGood: boolean): Response {
  const keep = forGood ? FOREVER : 'public, max-age=300';
  return new Response(null, { status: forGood ? 308 : 307, headers: { ...FILE_HEADERS, location, 'cache-control': keep, 'cdn-cache-control': keep } });
}

/**
 * Answer with `send`, riding out a busy database: a world loads many files at once (dozens of
 * modules), and a single failed one stops the whole world.
 */
export async function ridingOut(send: () => Promise<Response>): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await send();
    } catch (e) {
      if (attempt < 3) {
        await new Promise((r) => setTimeout(r, 250 * 2 ** attempt + Math.random() * 200));
        continue;
      }
      console.error('[orb] world file failed', e);
      return new Response('Unavailable', { status: 503, headers: { ...FILE_HEADERS, 'cache-control': 'no-store', 'retry-after': '1' } });
    }
  }
}

export function fileOptions(): Response {
  return new Response(null, { status: 204, headers: { ...FILE_HEADERS, 'access-control-allow-methods': 'GET, OPTIONS', 'access-control-max-age': '86400' } });
}
