// A stand-in for Vercel Blob (Orb's file store, src/server/store.ts) for the tests: the API that
// @vercel/blob calls (put, delete) under /blob-api, and the public address each stored copy
// is then read at, under /blob-files/. Point the SDK at it with
//   VERCEL_BLOB_API_URL=<origin>/blob-api  BLOB_READ_WRITE_TOKEN=<fakeBlob().token>  VERCEL_BLOB_RETRIES=0

export function fakeBlob() {
  const blob = {
    /** A read-write token it takes (Vercel's are "vercel_blob_rw_<store id>_<secret>"). */
    token: 'vercel_blob_rw_teststore_secret',
    /** The stored copies by pathname ("ab/<sha>.<key>.glb"): { data, type, maxAge }. */
    objects: new Map(),
    /** What it was asked: "PUT <pathname>", "GET <pathname>", "DELETE <n>". */
    asked: [],
    /** Whether it fails everything (503). */
    down: false,
    /** Called with the pathname when a copy has arrived, before the answer goes out. */
    onPut: null,
    /** Answer `req` if it is for the store (`raw`: its body); false when it is someone else's. */
    async handle(req, res, raw) {
      const origin = `http://${req.headers.host}`;
      const url = new URL(req.url, origin);
      const p = url.pathname;
      const send = (status, v) => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(v));
        return true;
      };
      if (p === '/blob-api' || p.startsWith('/blob-api/')) {
        if (blob.down) return send(503, { error: { code: 'service_unavailable', message: 'down' } });
        if (req.headers.authorization !== `Bearer ${blob.token}`) return send(403, { error: { code: 'forbidden', message: 'no' } });
        const op = p.slice('/blob-api'.length) || '/';
        if (req.method === 'PUT' && op === '/') {
          const pathname = url.searchParams.get('pathname') ?? '';
          if (req.headers['x-vercel-blob-access'] !== 'public') return send(400, { error: { code: 'bad_request', message: 'This store is public' } });
          if (blob.objects.has(pathname) && req.headers['x-allow-overwrite'] !== '1') return send(400, { error: { code: 'bad_request', message: 'This blob already exists' } });
          const type = req.headers['x-content-type'] || 'application/octet-stream';
          blob.objects.set(pathname, { data: raw, type, maxAge: Number(req.headers['x-cache-control-max-age']) || 2_592_000 });
          blob.asked.push(`PUT ${pathname}`);
          await blob.onPut?.(pathname);
          const at = `${origin}/blob-files/${pathname}`;
          return send(200, { url: at, downloadUrl: `${at}?download=1`, pathname, contentType: type, contentDisposition: `attachment; filename="${pathname.split('/').pop()}"`, etag: '"fake"' });
        }
        if (req.method === 'POST' && op === '/delete') {
          const { urls } = JSON.parse(raw.toString());
          for (const u of urls) blob.objects.delete(new URL(u).pathname.slice('/blob-files/'.length));
          blob.asked.push(`DELETE ${urls.length}`);
          return send(200, {});
        }
        return send(404, { error: { code: 'not_found', message: `fake blob: no route ${req.method} ${op}` } });
      }
      if (p.startsWith('/blob-files/')) {
        const pathname = decodeURIComponent(p.slice('/blob-files/'.length));
        blob.asked.push(`GET ${pathname}`);
        const o = blob.objects.get(pathname);
        const headers = { 'access-control-allow-origin': '*', 'x-content-type-options': 'nosniff' };
        if (blob.down || !o) {
          res.writeHead(blob.down ? 503 : 404, { ...headers, 'content-type': 'text/plain' });
          res.end(blob.down ? 'Unavailable' : 'Not found');
          return true;
        }
        // Like the real one: the kind it was stored as, kept by browsers and the CDN, and parts on request.
        Object.assign(headers, { 'content-type': o.type, 'cache-control': `public, max-age=${o.maxAge}`, 'accept-ranges': 'bytes' });
        const m = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? '');
        if (m) {
          const start = Number(m[1]);
          const end = m[2] ? Math.min(Number(m[2]), o.data.length - 1) : o.data.length - 1;
          res.writeHead(206, { ...headers, 'content-range': `bytes ${start}-${end}/${o.data.length}` });
          res.end(o.data.subarray(start, end + 1));
          return true;
        }
        res.writeHead(200, headers);
        res.end(o.data);
        return true;
      }
      return false;
    },
  };
  return blob;
}
