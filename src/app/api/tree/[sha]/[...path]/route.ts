// GET /api/tree/:sha/<path> — one file of a multi-file world (see src/server/files.ts).
//
// Worlds run in an opaque-origin sandboxed frame whose page carries <base href="/api/tree/<sha>/">,
// so their relative modules, styles and assets load from here: CORS is open, and responses are
// immutable (a tree never changes). A file opened directly (not inside the world frame) is still
// sandboxed by its CSP, so it can never act as Orb's own origin (src/server/sendfile.ts). A
// folder's address goes on to its index.html (308), where the page's relative links resolve inside
// the folder (see folderPage).
//
// A file that isn't text by its name (a model, a picture, a sound, a video) isn't sent from here
// unless it is small: the browser is sent on to an address that names the file's bytes and stays
// the same from one version of the world to the next, so it is downloaded once, not at every
// change. That is the file store's address of it when the store keeps it (307, src/server/store.ts:
// its CDN serves it whatever the size), else the file's own address here (308, /api/blob).

import { blobPlace, contentType, ENTRY, folderPage, getBlob, getTree, isSha, isTextType, OWN_ADDRESS_MIN, ownAddress, storedAs } from '@/server/files';
import { ready } from '@/server/schema';
import { fileNotFound, fileOptions, ridingOut, sendFile, sendOn } from '@/server/sendfile';

export function GET(req: Request, ctx: { params: Promise<{ sha: string; path: string[] }> }): Promise<Response> {
  return ridingOut(async () => {
    const { sha, path } = await ctx.params;
    if (!isSha(sha)) return fileNotFound();
    const db = await ready();
    const tree = await getTree(db, sha);
    if (!tree) return fileNotFound();
    let p = (path ?? []).map((s) => decodeURIComponent(s)).join('/');
    const page = folderPage(tree, p);
    if (page) return sendOn(`/api/tree/${sha}/${page.split('/').map(encodeURIComponent).join('/')}${new URL(req.url).search}`, true);
    if (!tree[p]) p = p ? `${p.replace(/\/$/, '')}/${ENTRY}` : ENTRY;
    const blobSha = tree[p];
    if (!blobSha) return fileNotFound();
    const type = contentType(p);
    if (!isTextType(type)) {
      const place = await blobPlace(db, blobSha);
      if (!place) return fileNotFound();
      const stored = storedAs(place.stored, type);
      if (stored) return sendOn(stored, false);
      if (place.size >= OWN_ADDRESS_MIN) return sendOn(ownAddress(blobSha, p), true);
    }
    const bytes = await getBlob(db, blobSha);
    return bytes ? sendFile(req, bytes, type, blobSha) : fileNotFound();
  });
}

export const OPTIONS = fileOptions;
