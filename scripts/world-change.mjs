#!/usr/bin/env node
// Change one of Orb's own worlds in its repository as the org's GitHub App (its bot), for whoever
// works without the app's key at hand: .github/workflows/world.yml runs this in the private
// repository. The change (a git diff of the world's repository) is applied to the branch its code is
// on, the world's own test is run on the result, and only then is it committed by the bot and
// pushed. So no person's account appears in the public repository, and nothing untested reaches
// the world people play.
//
//   WORLD_REPO=orbcraft WORLD_MESSAGE=… WORLD_PATCH=<the diff, base64> node scripts/world-change.mjs [--dry]
//   --dry applies and tests only, in a clone made without the app (a public repository's).

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { appLogin, gitAs } from './org-app.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'src/data/originals.json'), 'utf8'));
const dry = process.argv.includes('--dry');
const { WORLD_REPO: repo = '', WORLD_MESSAGE: message = '', WORLD_PATCH: patch = '' } = process.env;

if (!catalog.worlds.some((w) => w.repo === repo)) throw new Error(`"${repo}" isn't one of Orb's worlds (src/data/originals.json).`);
// As in Orb's own public repository (publish-public.mjs): no line that names a person or a session.
const said = message.split('\n').filter((l) => !/^([\w-]+-by|claude-session|cursor-session):/i.test(l.trim())).join('\n').trim();
if (!said) throw new Error('Needs WORLD_MESSAGE: what the commit says.');
const diff = Buffer.from(patch, 'base64');
if (!diff.includes('diff --git ')) throw new Error('Needs WORLD_PATCH: a git diff of the world’s repository, base64.');

const full = `${catalog.org}/${repo}`;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'orb-world-'));
const dir = path.join(tmp, repo);
const app = dry ? null : await appLogin(catalog.org);
const { git, commit } = app
  ? gitAs(app)
  : { git: (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim(), commit: () => '' };

// The branch people change: main (a project's `orb` branch is what its CI packages from it).
git(tmp, 'clone', '--quiet', '--branch', 'main', `https://github.com/${full}.git`, dir);
const before = git(dir, 'rev-parse', 'HEAD');
fs.writeFileSync(path.join(tmp, 'change.diff'), diff);
git(dir, 'apply', '--index', '--whitespace=nowarn', path.join(tmp, 'change.diff'));
const files = git(dir, 'diff', '--cached', '--name-only').split('\n').filter(Boolean);
if (!files.length) throw new Error('The change changes nothing: is it in the world already?');
console.log(`${full}: ${files.length} file${files.length === 1 ? '' : 's'} changed (${files.join(', ')}) on ${before.slice(0, 7)}.`);

// The world's own test, as its repository runs it. It gets none of the app's credentials.
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(ORB_APP|WORLD_|APP_TOKEN|GITHUB_TOKEN|ACTIONS_)/.test(k)));
const npm = (...a) => {
  try { execFileSync('npm', a, { cwd: dir, env, stdio: 'inherit' }); } catch { console.error(`${full}: \`npm ${a[0]}\` failed with this change, so nothing was pushed.`); process.exit(1); }
};
npm('install', '--no-audit', '--no-fund');
npm('test');
// Whatever testing wrote (a lockfile brought up to date, screenshots) stays out of the change.
const stray = [git(dir, 'diff', '--name-only'), git(dir, 'ls-files', '--others', '--exclude-standard')].join('\n').split('\n').filter(Boolean);
if (stray.length) console.log(`Left out, written by the test: ${stray.join(', ')}`);

if (dry) {
  console.log('Dry run: applied and tested, nothing pushed.');
} else {
  commit(dir, said);
  git(dir, 'push', '--quiet', 'origin', 'HEAD:main');
  console.log(`${full}: pushed ${git(dir, 'rev-parse', '--short', 'HEAD')} to main as ${app.identity.name}. Orb plays it within minutes.`);
}
