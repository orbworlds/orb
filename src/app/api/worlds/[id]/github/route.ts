// The GitHub repository a world is kept in sync with (src/server/reposync.ts); its owner only.
// POST /api/worlds/:id/github { action: 'sync' } — bring in the branch's new commits now, and send
//   Orb's new versions there → { world }
// POST /api/worlds/:id/github { action: 'create' } — put the world in a new private repository of
//   the owner's GitHub account (their token kept on Orb), linked from now on → { world }
// POST /api/worlds/:id/github { action: 'link', url } — a world on another site whose code is in a
//   repository its owner can push to (their token kept on Orb): the files come in and it becomes a
//   world made on Orb, in place, synced both ways with that branch from now on → { world, warning? }
// DELETE /api/worlds/:id/github — stop syncing (nothing is deleted on GitHub) → { world }

import { getViewer } from '@/server/auth';
import { FileError } from '@/server/files';
import { GitHubError } from '@/server/github';
import { clientIp, fail, handle, json, readJson } from '@/server/http';
import { importRepo, parseRepoUrl, repoPage } from '@/server/importer';
import { canPush, getLink, keepOnGitHub, linkRepo, pullRepo, pushRepo, remoteHead, SyncError, tokenOf, unlinkRepo } from '@/server/reposync';
import { ready } from '@/server/schema';
import { actorKey, adoptTree, getWorldForViewer, limitOrThrow, worldIdParam, type IdContext } from '@/server/worlds';
import type { Db } from '@/server/db';
import type { Viewer } from '@/server/auth';

export const maxDuration = 120;

async function ownWorld(db: Db, viewer: Viewer, id: string, kind: 'native' | 'external' = 'native') {
  const world = await getWorldForViewer(db, viewer, id);
  if (!world) fail(404, 'not_found', 'This world does not exist.');
  if (!world.canEdit || world.invited) fail(403, 'forbidden', 'Only the owner can change this world.');
  if (world.kind !== kind) fail(400, 'bad_request', kind === 'native' ? 'Only worlds made on Orb can be kept on GitHub.' : 'This world’s code is on Orb already.');
  return world;
}

/** Bring a world on another site's code in from its repository (`link`); returns the import's warning. */
async function linkExisting(db: Db, viewer: Viewer, id: string, url: unknown): Promise<string | undefined> {
  const ref = typeof url === 'string' ? parseRepoUrl(url) : null;
  if (!ref) fail(400, 'bad_request', 'Paste a link to a GitHub repository, like https://github.com/owner/repo.');
  const token = await tokenOf(db, viewer.userId, viewer.deviceHash);
  if (!token) fail(400, 'github_required', 'Connect GitHub first, so what changes here can go to your repository.');
  const full = `${ref.owner}/${ref.repo}`;
  const push = await canPush(full, token);
  if (push === null) fail(400, 'github_failed', `GitHub shows no repository ${full} to your token. Check the link, or connect a token that can see it.`);
  if (!push) fail(400, 'github_failed', `Your GitHub account can’t change ${full}, so changes made here couldn’t go there.`);
  const head = await remoteHead(full, ref.ref, token);
  if (!head) fail(400, 'github_failed', ref.ref ? `${full} has no branch ${ref.ref}.` : `${full} has no commits yet.`);
  const imp = await importRepo(db, { ...ref, ref: head.sha }, { token });
  const sourceUrl = repoPage(ref);
  await adoptTree(db, id, imp.tree, { sourceUrl, license: imp.license, prompt: `Brought in from ${sourceUrl}` });
  await linkRepo(db, id, { repo: full, branch: head.branch, root: imp.root, sha: head.sha, tree: imp.tree });
  return imp.warning;
}

export const POST = handle(async (req: Request, ctx: IdContext) => {
  const id = await worldIdParam(ctx);
  const viewer = getViewer(req);
  const body = await readJson<{ action?: unknown; url?: unknown }>(req, 4000);
  const db = await ready();
  await limitOrThrow(db, `github:${actorKey(viewer, clientIp(req))}`, 20, 600, 'That was a lot of GitHub at once — try again in a few minutes.');
  await ownWorld(db, viewer, id, body?.action === 'link' ? 'external' : 'native');
  let warning: string | undefined;
  try {
    if (body?.action === 'sync') {
      if (!(await getLink(db, id))) fail(400, 'bad_request', 'This world isn’t linked to a GitHub repository.');
      await pullRepo(db, id, { force: true });
      await pushRepo(db, id);
    } else if (body?.action === 'create') {
      if (await getLink(db, id)) fail(409, 'conflict', 'This world is already kept on GitHub.');
      const token = await tokenOf(db, viewer.userId, viewer.deviceHash);
      if (!token) fail(400, 'github_required', 'Connect GitHub first, in You → GitHub.');
      await keepOnGitHub(db, id, token);
    } else if (body?.action === 'link') {
      warning = await linkExisting(db, viewer, id, body.url);
    } else fail(400, 'bad_request', 'Expected { action: "sync" | "create" | "link" }.');
  } catch (e) {
    if (e instanceof SyncError || e instanceof GitHubError || e instanceof FileError) fail(400, 'github_failed', e.message);
    throw e;
  }
  return json({ world: await getWorldForViewer(db, viewer, id), ...(warning ? { warning } : {}) });
});

export const DELETE = handle(async (req: Request, ctx: IdContext) => {
  const id = await worldIdParam(ctx);
  const viewer = getViewer(req);
  const db = await ready();
  await ownWorld(db, viewer, id);
  await unlinkRepo(db, id);
  return json({ world: await getWorldForViewer(db, viewer, id) });
});
