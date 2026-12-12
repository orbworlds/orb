// Preview clips a deployment is sent without (scripts/clips.mjs): which ones are left to the
// build, and the build putting them back from its cache or from the site, checked by sha1.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { leaveToBuild, restore } from '../../../../scripts/clips.mjs';

const sha1 = (buf) => createHash('sha1').update(buf).digest('hex');
const clip = (text) => Buffer.from(text.repeat(50));

describe('preview clips', () => {
  const served = new Map();
  let asked = [];
  let server;
  let site;
  before(async () => {
    server = http.createServer((req, res) => {
      const name = decodeURIComponent(req.url.replace('/previews/', ''));
      asked.push(name);
      const buf = served.get(name);
      if (!buf) return void res.writeHead(404).end('no');
      res.writeHead(200).end(buf);
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    site = `http://127.0.0.1:${server.address().port}`;
  });
  after(() => server.close());

  const project = (clips = {}, listed = null) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'orb-clips-'));
    fs.mkdirSync(path.join(root, 'public/previews'), { recursive: true });
    for (const [name, buf] of Object.entries(clips)) fs.writeFileSync(path.join(root, 'public/previews', name), buf);
    if (listed) fs.writeFileSync(path.join(root, 'clips.json'), JSON.stringify(listed));
    return root;
  };
  const list = (root) => JSON.parse(fs.readFileSync(path.join(root, 'public/previews/index.json'), 'utf8'));

  it('leaves to the build only the clips the site serves as they are', () => {
    const files = [
      { file: 'src/app/page.tsx', sha: 'p', size: 10 },
      { file: 'public/previews/a.webm', sha: 'a1', size: 1000 },
      { file: 'public/previews/b.webm', sha: 'b2', size: 1000 },
      { file: 'public/previews/new.mp4', sha: 'n1', size: 1000 },
      { file: 'public/seeds/a.webp', sha: 'a1', size: 100 },
      { file: 'public/previews/.gitkeep', sha: 'e0', size: 0 },
    ];
    const { send, kept } = leaveToBuild(files, { 'a.webm': 'a1', 'b.webm': 'b1', 'gone.webm': 'g1', '.gitkeep': 'e0' });
    assert.deepEqual(kept, { 'a.webm': 'a1' });
    assert.deepEqual(send.map((f) => f.file), ['src/app/page.tsx', 'public/previews/b.webm', 'public/previews/new.mp4', 'public/seeds/a.webp', 'public/previews/.gitkeep']);
  });

  it('sends every clip when the site has no list', () => {
    const files = [{ file: 'public/previews/a.webm', sha: 'a1', size: 1 }];
    assert.deepEqual(leaveToBuild(files, null), { send: files, kept: {} });
    assert.deepEqual(leaveToBuild(files, {}), { send: files, kept: {} });
  });

  it('a build with nothing left out lists its clips and keeps them for the next build', async () => {
    const a = clip('a');
    const root = project({ 'a.webm': a, '.gitkeep': Buffer.alloc(0) });
    assert.deepEqual(await restore({ root, site }), { cached: 0, fetched: 0, clips: 1 });
    assert.deepEqual(list(root), { 'a.webm': sha1(a) });
    assert.deepEqual(fs.readFileSync(path.join(root, '.next/cache/clips', sha1(a))), a);
  });

  it('puts the clips left out back: from the cache, else from the site', async () => {
    const [a, b, c, old] = [clip('a'), clip('b'), clip('c'), clip('old')];
    const root = project({ 'c.mp4': c }, { 'a.webm': sha1(a), 'b.webm': sha1(b) });
    fs.mkdirSync(path.join(root, '.next/cache/clips'), { recursive: true });
    fs.writeFileSync(path.join(root, '.next/cache/clips', sha1(a)), a);
    fs.writeFileSync(path.join(root, '.next/cache/clips', sha1(old)), old);
    served.set('b.webm', b);
    asked = [];
    assert.deepEqual(await restore({ root, site }), { cached: 1, fetched: 1, clips: 3 });
    assert.deepEqual(asked, ['b.webm']);
    assert.deepEqual(fs.readFileSync(path.join(root, 'public/previews/a.webm')), a);
    assert.deepEqual(fs.readFileSync(path.join(root, 'public/previews/b.webm')), b);
    assert.deepEqual(list(root), { 'a.webm': sha1(a), 'b.webm': sha1(b), 'c.mp4': sha1(c) });
    // The cache holds what this build serves, and no more.
    assert.deepEqual(fs.readdirSync(path.join(root, '.next/cache/clips')).sort(), [sha1(a), sha1(b), sha1(c)].sort());
  });

  it('a damaged copy in the cache is not used', async () => {
    const a = clip('a');
    const root = project({}, { 'a.webm': sha1(a) });
    fs.mkdirSync(path.join(root, '.next/cache/clips'), { recursive: true });
    fs.writeFileSync(path.join(root, '.next/cache/clips', sha1(a)), clip('x'));
    served.set('a.webm', a);
    assert.deepEqual(await restore({ root, site }), { cached: 0, fetched: 1, clips: 1 });
    assert.deepEqual(fs.readFileSync(path.join(root, 'public/previews/a.webm')), a);
    assert.deepEqual(fs.readFileSync(path.join(root, '.next/cache/clips', sha1(a))), a);
  });

  it('fails when the site serves another version of a clip, or none', async () => {
    served.set('a.webm', clip('changed'));
    await assert.rejects(restore({ root: project({}, { 'a.webm': sha1(clip('a')) }), site }), /a\.webm.*another version/);
    await assert.rejects(restore({ root: project({}, { 'missing.webm': sha1(clip('m')) }), site }), /missing\.webm.*HTTP 404/);
  });

  it('refuses a list that names anything but a clip', async () => {
    await assert.rejects(restore({ root: project({}, { '../../etc/x': sha1(clip('a')) }), site }), /isn't a clip/);
    await assert.rejects(restore({ root: project({}, { 'index.json': sha1(clip('a')) }), site }), /isn't a clip/);
    await assert.rejects(restore({ root: project({}, { '.gitkeep': sha1(Buffer.alloc(0)) }), site }), /isn't a clip/);
    await assert.rejects(restore({ root: project({}, { 'a.webm': 'nope' }), site }), /isn't a clip/);
  });
});
