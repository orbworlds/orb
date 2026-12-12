// GET /api/blob/<sha>.<ext> — a world's file at an address of its own: the hash of its bytes, and
// the kind of file to serve it as. Where a world's own addresses (/api/tree/<tree>/<path>) change
// with every version, this one never does, so browsers and the CDN keep the file for good: a model
// is downloaded once, whichever version or remix of a world asks next. The world's address of a
// file that isn't text and isn't small sends the browser here (src/app/api/tree); when the file
// store keeps the file, both send it on to the store.
//
// Only kinds that aren't text are served (text has no address here: a page or a module belongs to
// its world's address), with the same headers as a world's other files (src/server/sendfile.ts).

import { blobPlace, contentType, getBlob, isTextType, storedAs } from '@/server/files';
import { ready } from '@/server/schema';
import { fileNotFound, fileOptions, ridingOut, sendFile, sendOn } from '@/server/sendfile';

export function GET(req: Request, ctx: { params: Promise<{ name: string }> }): Promise<Response> {
  return ridingOut(async () => {
    const m = /^([a-f0-9]{64})(\.[a-z0-9]{1,12})?$/.exec((await ctx.params).name);
    const type = m ? contentType(m[2] ?? '') : '';
    if (!m || isTextType(type)) return fileNotFound();
    const db = await ready();
    const place = await blobPlace(db, m[1]);
    if (!place) return fileNotFound();
    const stored = storedAs(place.stored, type);
    if (stored) return sendOn(stored, false);
    const bytes = await getBlob(db, m[1]);
    return bytes ? sendFile(req, bytes, type, m[1]) : fileNotFound();
  });
}

export const OPTIONS = fileOptions;
