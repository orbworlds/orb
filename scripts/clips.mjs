#!/usr/bin/env node
// Preview clips (public/previews) are most of what a deployment is made of, and Vercel's free plan
// takes 100 MB of source per deployment. So the deploy script (./deploy.mjs) sends only the clips
// the site doesn't serve yet and lists the others in clips.json (name → sha1). This runs before
// `next build` (package.json "build") and puts the listed clips back into public/previews: from
// the build cache, else from the site, each checked against its sha1. A clip that can't be had as
// listed fails the build, and the site stays as it was. It then writes public/previews/index.json,
// the list of what this deployment serves, which the next deploy reads. A build with no clips.json
// (a local one) only writes that list.

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const CLIPS = 'public/previews/';
const LIST = 'index.json';
/** A clip's file name (the folder holds nothing else that matters). */
const isClip = (name) => /^[\w-][\w.-]*\.(webm|mp4)$/.test(name);

const sha1 = (buf) => createHash('sha1').update(buf).digest('hex');
const readJson = (file) => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
};

/**
 * Split a deployment's files ({ file, sha, size }) into those to send and the clips left to the
 * build: the ones `live` (the site's /previews/index.json, name → sha1) says it serves as they are.
 */
export function leaveToBuild(files, live) {
  const send = [];
  const kept = {};
  for (const f of files) {
    const name = f.file.startsWith(CLIPS) ? f.file.slice(CLIPS.length) : '';
    if (isClip(name) && live && live[name] === f.sha) kept[name] = f.sha;
    else send.push(f);
  }
  return { send, kept };
}

async function fromSite(site, name, sha) {
  let why = '';
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(`${site}/previews/${encodeURIComponent(name)}`, { signal: AbortSignal.timeout(60_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const buf = Buffer.from(await res.arrayBuffer());
      if (sha1(buf) !== sha) throw new Error('the site serves another version of it');
      return buf;
    } catch (e) {
      why = e instanceof Error ? e.message : String(e);
      await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)));
    }
  }
  throw new Error(`Preview clip ${name} is neither in this deployment nor to be had from ${site}: ${why}`);
}

/** Put the clips clips.json lists back, then write the list of all clips. Returns the counts. */
export async function restore({ root, site }) {
  const dir = path.join(root, CLIPS);
  const cache = path.join(root, '.next/cache/clips');
  fs.mkdirSync(dir, { recursive: true });
  fs.mkdirSync(cache, { recursive: true });
  const listed = Object.entries(readJson(path.join(root, 'clips.json')) ?? {});
  for (const [name, sha] of listed) {
    if (!isClip(name) || !/^[0-9a-f]{40}$/.test(String(sha))) throw new Error(`clips.json lists something that isn't a clip: ${name}`);
  }
  const counts = { cached: 0, fetched: 0, clips: 0 };
  const have = new Map();
  const todo = [...listed];
  const worker = async () => {
    for (let next = todo.pop(); next; next = todo.pop()) {
      const [name, sha] = next;
      const kept = path.join(cache, sha);
      let buf = fs.existsSync(kept) ? fs.readFileSync(kept) : null;
      if (buf && sha1(buf) === sha) counts.cached++;
      else {
        buf = await fromSite(site, name, sha);
        fs.writeFileSync(kept, buf);
        counts.fetched++;
      }
      fs.writeFileSync(path.join(dir, name), buf);
      have.set(name, sha);
    }
  };
  await Promise.all(Array.from({ length: 8 }, worker));

  const list = {};
  for (const name of fs.readdirSync(dir).sort()) {
    if (!isClip(name) || !fs.statSync(path.join(dir, name)).isFile()) continue;
    const sha = have.get(name) ?? sha1(fs.readFileSync(path.join(dir, name)));
    list[name] = sha;
    if (!fs.existsSync(path.join(cache, sha))) fs.copyFileSync(path.join(dir, name), path.join(cache, sha));
  }
  const used = new Set(Object.values(list));
  for (const sha of fs.readdirSync(cache)) if (!used.has(sha)) fs.rmSync(path.join(cache, sha), { force: true });
  fs.writeFileSync(path.join(dir, LIST), JSON.stringify(list));
  counts.clips = Object.keys(list).length;
  return counts;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const site = (process.env.ORB_SITE || process.env.NEXT_PUBLIC_SITE_URL || 'https://orbworlds.com').replace(/\/+$/, '');
  try {
    const c = await restore({ root, site });
    console.log(`[orb:clips] ${c.clips} preview clips: ${c.cached} from the build cache, ${c.fetched} from ${site}, ${c.clips - c.cached - c.fetched} sent with this deployment`);
  } catch (e) {
    console.error(`[orb:clips] ${e instanceof Error ? e.message : e}`);
    process.exit(1);
  }
}
