# Running Orb

What the README leaves out: configuration, money, the lab, backups, the GitHub org and moving to
a new address. SPEC.md is the contract for how things behave; this is how to run them.

## Configuration

Everything is set in Vercel's environment for the project `orb`.

| Variable | Purpose |
|---|---|
| `POSTGRES_URL`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Set by the Supabase integration (database + realtime) |
| `BLOB_READ_WRITE_TOKEN` (or `BLOB_STORE_ID`) | Set by Vercel when a Blob store is connected to the project: the file store for big files (see [Database space](#database-space)) |
| `ORB_SECRET` | Session signing secret (set) |
| `ORB_ADMIN_TOKEN` | Admin API: `POST /api/admin/worlds/<id>` with header `x-admin-token` and `{"verified": true, "featured": 50}` |
| `ANTHROPIC_API_KEY` | Optional. Without it, free building uses the Vercel AI Gateway (needs AI Gateway credits or a card on file) |
| `ORB_MODEL` | Optional gateway model id (default `anthropic/claude-opus-5.5`; one model for everyone, Free and Pro) |
| `ORB_AI_EFFORT` | Optional reasoning effort of Orb's AI: `medium` (default), `low`, `high` or `xhigh` — thinking is most of what a build costs |
| `ORB_WEB_ASSETS` | Optional: `0` keeps builds from finding models, textures and sounds on the web and copying them into worlds (web search, `add_asset`) |
| `ORB_CURSOR_KEY` | Optional Cursor API key (`crsr_…`, Cursor dashboard → Integrations). Without `ANTHROPIC_API_KEY`, free builds then run as Cursor agents on it (see [Free builder budget](#free-builder-budget)) |
| `ORB_CURSOR_MODEL`, `ORB_CURSOR_EFFORT` | Optional Cursor model of those builds (default `claude-opus-5-5`; `claude-sonnet-5-5` costs half as much) and its effort (default `medium`) |
| `ORB_FREE_DAILY_PER_ACCOUNT` | Optional daily free build units per account (default 30, or 25 on Cursor; a unit is a build with up to 100k characters of input) |
| `ORB_FREE_DAILY_PER_DEVICE`, `ORB_FREE_DAILY_PER_IP` | Optional daily free build units without an account, per device (default 12, or 10 on Cursor) and per IP address (default 40, or 25 on Cursor; an IP's accounts together get three times that) |
| `ORB_LIGHT_USD_PER_HOUR` | Optional: US$ an hour for builds on the lighter model, when an account's credits are used up (default 2; `0` turns it off). `ORB_LIGHT_MODEL` picks another model (default Claude Haiku 5.5) |
| `ORB_FREE_DAILY_USD` | Optional budget in US$ for all free builds together per UTC day (default 20; `0` turns free building off). Once it's spent, the free builder is back tomorrow (see [Free builder budget](#free-builder-budget)) |
| `ORB_FREE_DAILY_USD_ANON` | Optional part of that budget for builds without an account (default half): once it's spent, their builds go on with the lighter model (below), and those signed in keep building |
| `ORB_GUEST_LIGHT_USD_PER_HOUR` | Optional: US$ an hour for builds without an account on the lighter model, once their part of the budget is spent (default 0.25; `0` asks them to sign in instead) |
| `ORB_FREE_MAX_OUTPUT_TOKENS` | Optional longest reply of one free build (default 12000) |
| `STRIPE_SECRET_KEY` | Optional Stripe secret key: Pro and credit packs can be bought (see [Plans and credits](#plans-and-credits)). Without it, Pro says "Coming soon" and credits still apply |
| `ORB_STRIPE_SECRET_KEY` | Optional Stripe secret key that wins over `STRIPE_SECRET_KEY` (which Vercel's Stripe integration manages and may overwrite): set it to sell through a Stripe account of your choosing, e.g. for Production only while previews keep the sandbox |
| `STRIPE_WEBHOOK_SECRET` | Optional signing secret of a webhook endpoint you made yourself in Stripe; without it Orb registers its own |
| `ORB_STRIPE_TEST_ACCOUNTS` | Optional usernames (comma-separated) that may check out on the live site while `STRIPE_SECRET_KEY` is a sandbox's (`sk_test_…`); everyone else sees Pro as "Coming soon", as a test card would get them Pro for free. With a live key, everyone can pay |
| `ORB_GUEST_CREDITS`, `ORB_FREE_CREDITS` | Optional credits a week per device without an account (default 25) and per free account (default 70) |
| `ORB_PRO_CREDITS`, `ORB_PRO_USD` | Optional Pro credits a week (default 460) and its price in US$ a month (default 20) |
| `ORB_TOPUPS` | Optional credit packs any account can buy, `usd:credits` (default `10:800,25:2100,50:4200`) |
| `ORB_SHOP_SHARE`, `ORB_SHOP_DAILY` | Optional: makers' part of the paid credits spent in their worlds' shops (default 1: all of it), and the credits an account may spend in worlds a day (default 2000) |
| `ORB_PAYOUTS`, `ORB_PAYOUT_HOLD_DAYS`, `ORB_PAYOUT_MIN`, `ORB_PAYOUT_BUYERS`, `ORB_PAYOUT_REVIEW`, `ORB_USD_PER_EUR` | Optional cash payouts of makers' earnings (see [Shops in worlds](#shops-in-worlds)): `0` keeps them closed (they open by themselves once the Stripe account has Connect); days before a sale's earnings can be cashed out (default 30); fewest credits per cash-out (default 10000: US$100); fewest different players behind them (default 10); `0` sends cash-outs without Orb's check (default: every one is a request Orb approves on Pulse); a fixed US$-per-euro rate instead of the ECB's |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | Optional GitHub OAuth app (callback `/api/github/callback`); without it users paste a token |
| `ORB_TRACE_DAYS` | Optional: forget build traces older than this many days (default: keep them forever) |
| `ORB_LAB_KEY` | Secret path of the lab pages, `/lab/<key>`: Pulse, Analytics, traces and the hidden worlds. Without it, production has no lab (`dev-lab` locally) |
| `ORB_APP_ID`, `ORB_APP_KEY` | The orbworlds org's GitHub App (its id and private key): Orb reads its Originals' repositories with it while they're private (a contents-only token). Set by `scripts/setup-org.mjs`; without them, only public repositories |
| `NEXT_PUBLIC_SITE_URL` | Optional. Orb's address (default `https://orbworld.vercel.app`): links in metadata, sitemap and robots.txt, and where former addresses send people |
| `ORB_FORMER_ORIGINS` | Optional. Addresses Orb used to live at, comma- or space-separated (see [Moving to a new domain](#moving-to-a-new-domain)) |
| `ORB_PASSKEY_RP_ID` | Optional. The hostname every passkey belongs to (default `orbworld.vercel.app`). Never change it: passkeys made so far would stop working |
| `ORB_ORIGINS` | Optional. Other addresses that serve this same Orb as they are (not redirected); passkeys work there too |

## Free builder budget

Like chatgpt.com, the free builder needs no account and doesn't stop for everyone when someone
abuses it. Each person has quotas of their own: per account, or per device and IP address without
one (an IPv6 address counts as its /64, which one home or phone has all of). [Vercel
BotID](https://vercel.com/docs/botid) keeps scripts out of free builds, signing up and signing in
([`src/server/botid.ts`](../src/server/botid.ts): on in builds made on Vercel; requests go on if the
check itself fails, as the quotas still hold), and an IP makes at most 50 accounts a day, so
accounts can't be farmed for their quotas. BotID's stronger **Deep Analysis** (Vercel's Firewall →
Configure; paid per check) is off for now. A script that gets past it and builds as a new guest
each time, through a VPN's addresses, gives itself away by sending the very same request from many
devices: from the 4th device in a day it's turned away and its worlds are hidden from Explore
([`scripted`](../src/server/buildlimits.ts)). That's what happened on 5 November 2026: 32 "Gray
Room" worlds, each the start of a chat that used Orb as a free translation service.

The hard cap on money is the free builder's daily budget in US dollars (`ORB_FREE_DAILY_USD`, $20
by default; [`src/server/budget.ts`](../src/server/budget.ts)), as Cursor can't limit one API key's
spend. Every free build is charged to it as it goes, at the model's list price: exactly where the
provider reports usage, and estimated for Cursor agents (their stream counts the tokens the model
writes; what it reads is estimated generously) and for a model call cut short (Stop, a time limit:
the prompt it read and what it wrote by then). Once the day's money is spent, running builds
pause at their next model call and new ones hear that the free builder is back tomorrow (UTC). Builds
without an account may spend half of it (`ORB_FREE_DAILY_USD_ANON`); once it's spent, theirs go on
with the lighter model within a tight hour of its own (`ORB_GUEST_LIGHT_USD_PER_HOUR`, $0.25 by
default), so an attack without accounts neither stops people building nor touches what accounts
get, and those signed in keep the full model. Pulse shows each day's spend against
the budget, and each Cursor build's trace its estimated cost (`costUsd`): compare them with the
Cursor dashboard's Usage now and then. Builds paid for with bought credits (Pro, packs) are outside
the budget and the daily caps; how much each person builds in a week is their
[credits](#plans-and-credits). An account whose credits are used up keeps building on the lighter
model (Claude Haiku 5.5) for free; those builds have their own cap, `ORB_LIGHT_USD_PER_HOUR` ($2
an hour by default, in 5-minute windows: when a window is spent, builds wait for the next), shown
on Pulse beside the budget.

Worlds that shouldn't be in Explore (a script's, say) are hidden from the lab's first page
(`/lab/<key>`): paste their links and **Hide from Explore**; **Back into Explore** undoes it. They
still play by link. A world made on Orb stays out only while it's very poor (under 2 plays and 5
changes since it began), listed under "N hidden worlds" after everything else; curated worlds hidden in
`seeds.json` are listed only in the lab.

With the AI Gateway, also cap it there: buy credits with auto top-up off, and give the project a daily budget with
spend alerts (AI Gateway → Budgets → Projects, or
`vercel ai-gateway budgets set project orb --limit 10 --refresh-period daily`). A used-up budget
makes the free builder say it is back tomorrow; a gateway without credits or a card is logged as
`[orb] free builder DOWN`. Every free build logs its token usage as `[orb] build usage`.

With `ORB_CURSOR_KEY` the free builder is a Cursor Cloud Agent on that key, so builds use the
key owner's Cursor usage (Cursor dashboard → Usage; a spend limit there covers the whole account,
not just this key, hence Orb's own budget). No GitHub is needed:
the agent downloads the world's files from Orb and saves each improvement back through a link that
only works for that build while it runs (`/api/agent/jobs/<id>/files`, see
[`src/server/agent/sync.ts`](../src/server/agent/sync.ts)). Each edit the agent makes shows up in the
world at once, read from its stream ([`src/server/agent/mirror.ts`](../src/server/agent/mirror.ts)), and each save becomes a version.
It sees the world it makes, like the in-house agent: `sh .orb/look` runs its files in the person's
browser (without saving them), plays the world if asked, and gives the agent what the page saw —
errors, console, frame rate, the text on screen and screenshots
([`src/server/agent/look.ts`](../src/server/agent/look.ts)). It needs the world open in a browser,
which it is while someone watches their build.
A build has no time limit, like a Cursor agent's: it goes on until it's done (each Cursor run
stops after 30 minutes, and a follow-up run carries on where it left off), or until the person's
credits or the day's budget run out, when it pauses and keeps what it made. Orb asks its agent to
be quick (most builds take a minute or two) and only to take longer for big requests. The daily
caps above apply, with smaller defaults (25 builds a day per account; without one, 10 per device
and 25 per IP). A key
Cursor refuses shows up in Pulse → Problems as `Cursor builds refused`.

## Database space

Supabase's free plan counts 500 MB of database (the average over its billing period; over it, it
can restrict the project and answer 402). Pulse's **Database** card shows the size and the biggest
tables, and `/lab/<key>/space` where it goes: world files still used and not, traces by age, and
which worlds' files take the most. Most of a world's room is its pictures, models and sounds.

- **Big files have an address of their own, and belong in a file store.** A file of 64 KB and up
  that isn't text (models, pictures, sounds, video) is served at `/api/blob/<hash>.<ext>`
  ([`src/app/api/blob`](../src/app/api/blob)), which never changes: a browser downloads it once,
  whichever version or remix of a world asks next. A world's own addresses change with every
  version, so before, each version a builder saved reloaded all of the world in the preview: one
  person building a 120 MB world moved 4.6 GB through the app in a day.
  The bytes are still read from the database, because **no file store is connected**. With one,
  such files of 1 MB and up (63 files, 296 MB of the database's 540 MB in December 2026) leave
  the database and the app: a browser asking for one is sent on to its address in the store,
  which serves it however big it is (the CDN keeps the app's own responses only up to 10 MB, and
  only until the next deployment). [`src/server/store.ts`](../src/server/store.ts) is written
  for a public Vercel Blob store, each copy at an address that can't be guessed; text and files
  under 1 MB stay in the database, and so does a file the store doesn't take (it is logged).
  To set that one up: Vercel → the project → Storage → Create → Blob, access **Public**, connected
  to the project for all environments (or `vercel blob create-store orb-files --access public`),
  then deploy. `POST /lab/<key>/space {"do":"store"}` says whether the store takes a file (it
  sends the store's `robots.txt`, which keeps search engines out) and how much the database still
  keeps that could move (text counts there but stays);
  `{"do":"store","move":true,"after":"<next>"}` moves the next 60 MB or so of what worlds use,
  with the same disk check and pace as a move to GitHub (below), and its answer's `next` is where
  the following call goes on (`null`: done).
  That store's own limits: on Vercel's Hobby plan 1 GB kept, 10 GB sent and 2,000 uploads a month,
  and over any of them Blob stops for 30 days (big files of people's worlds then don't load); on
  Pro it is billed by use, cents at this size. What Supabase sends out (queries, files the
  database keeps, multiplayer) counts against its own 5 GB a month: over it, Supabase restricts
  the project until its next billing period, and multiplayer rooms stop (Realtime answers 402).
- **Games imported from GitHub keep their files on GitHub.** A curated open-source game's files
  that GitHub serves exactly as Orb stores them are read from the repository at the commit Orb
  imported (GitHub's file host, then jsDelivr; checked against their hash), and neither the database
  nor the file store keeps them: only pages, rewritten modules and small files stay
  ([`src/server/ghfiles.ts`](../src/server/ghfiles.ts)).
  New curated games move when they're imported; `POST /lab/<key>/space {"do":"github"}` lists the
  ones that could, and `{"do":"github","world":"<id>"}` moves one, about 60 MB per call (`more`
  says some are left). A file's old bytes pass through Postgres's write-ahead log first, and the
  free plan's 2 GB disk turns the database read-only at 95% (it did once, moving 133 MB at a time):
  so a call is refused while the database and its log hold over 1.6 GB, and calls should be a few
  minutes apart (`{"do":"disk"}` shows both). If a repository disappears, its game stops loading
  files: hide it, or switch it back to its own site.
- **Traces are saved to GitHub before they go.** The nightly backup copies every trace with its
  files to the private orbworlds/orb-backups; `{"do":"trace-index"}` lists what the database has,
  to check the backup against, and `{"do":"clear-traces"}` empties the trace tables once it does.
- **What nothing uses can go, once it's saved.** Files and trees no world, kept version, build or
  GitHub sync points at (two days after they were last stored) are copied to the backup repository
  first: `{"do":"unused"}` lists them, `GET /lab/<key>/space?blob=<sha>` and `?tree=<sha>` give
  each, and `{"do":"prune-listed","trees":[…],"blobs":[…]}` forgets exactly those (with the same
  disk check as moving). `{"do":"prune"}` forgets all of them, and traces older than `days`, without
  asking whether a backup has them.
- **The database's scheduler keeps a day of its own log.** pg_cron writes a row for every run of
  every job and never deletes one: the every-minute backstop for builds had left 65,000 rows and
  35 MB. `POST /api/admin/agent-cron` (admin token) schedules a daily job that keeps one day of
  them, next to the backstop and the call that keeps Orb ready (Hosting plans, below).
- **Giving space back.** Postgres reuses freed space but doesn't shrink by itself: `{"do":"vacuum",
  "table":"orb_blobs"}` (or `orb_trace_blobs`, `orb_trace_events`, `orb_trees`, `orb_traces`,
  `cron.job_run_details`) runs
  `VACUUM FULL`, which locks the table for its seconds and copies what's left, through the
  write-ahead log too, before the old copy goes: it is refused unless the database, the log and
  twice what the table keeps stay under 1.7 GB (the free plan's disk turned read-only at about
  1.86 GB). Run it once moving and pruning are done and the log has shrunk back (`{"do":"disk"}`).
  When that's still too much, the files table can be copied in pieces instead:
  `{"do":"rebuild","step":"start"}`, then `"copy"` (about 30 MB of kept bytes a call, refused while
  the database and its log hold over 1.7 GB) until nothing is left, `"swap"` (the copy takes the
  table's place, with what changed meanwhile, under a short lock) and `"drop"` (the old one goes,
  and its space with it).

## Hosting plans

Orb runs on Vercel's Pro plan and Supabase's free plan, and is being fitted into Vercel's free
plan (Hobby). What that takes, as measured in December 2026 (a handful of visitors a day, one or
two people building):

- **Hobby's limits are for the whole account, a month, and going over one stops every project on
  it** (for up to 30 days): 4 hours of function CPU, 360 GB-hours of function memory, 10 GB sent
  through functions (*Fast Origin Transfer*), a million requests. The bill is the measure (Vercel
  → Usage; the charges export, `GET /v1/billing/charges`, names the project on every line). In the
  two weeks to December 11 the account was on pace for 3.1 CPU hours a month (2.7 of them Orb's),
  190 GB-hours and 13.5 GB; in the six days from December 13, on the code described here, for 2.0
  CPU hours (Orb 1.1, the account's other projects 0.9), 26 GB-hours and 4.7 GB, with 0.2 of a
  million function requests and 0.3 of a million CDN requests. So CPU and what functions send are
  the two to watch.
- **What the CPU meter counts is being awake.** *Active CPU* is the processor time of the whole
  machine an instance runs on, not of Orb's code: at least 10 ms each time it wakes, and about 8
  to 15 ms for every second it stays awake, whatever it does; memory is 2 GB for each of those
  seconds. An instance is awake until its last response is sent and the work left for after it
  is done. Half of Orb's 121 awake hours a month were instances waiting 5.5 s for database
  connections to time out, so now they close half a second after the last answer
  ([`src/server/db.ts`](../src/server/db.ts)): a lone request keeps an instance awake 0.6 s where
  it was 5.6 s. A request right behind another still finds them open; one that comes later
  connects again (75 ms).
- **The bill counts more CPU than Vercel's own request records show.** The records and the
  Observability charts (`function_cpu_time_ms`) reported 0.14 CPU hours for the six days from
  December 13 and the bill counted 0.22, 1.6 times as much; on the old code, with instances awake
  for longer, it was two to nearly three times. Plan with the bill. By the bill a request costs
  Orb about 55 ms on average where it cost about 100.
- **A world's files are the rest.** Every file is a request to the app unless the CDN has it, and
  the CDN starts empty at each deployment (it keeps the app's responses per deployment, and none
  over 10 MB). A first visit to a 70-file world was 98 requests and 4 s of CPU, 1.6 s of it in
  five instances started at once for the burst; a second visit costs next to nothing (the browser
  has the files). Builders cost the most: every version they save has new addresses for all of
  its files but the big ones (Database space, above). A file store that serves files without the
  app would take all of this away; none is connected.
- **Starts.** A request that finds no instance waits about a second for its answer (0.36 s to
  start one, the rest its first request's work), and 0.7 s even for an instance Pro started ahead
  of time; a ready one answers in 10 to 100 ms. Hobby starts none ahead. So the database's
  scheduler calls [`/api/ping`](../src/app/api/ping/route.ts) every four minutes
  (`POST /api/admin/agent-cron` schedules it), which keeps one instance started and ready for
  about 0.07 billed CPU hours a month. In the six days from December 13, 94% of requests found a
  ready instance, and 78% of the first requests after a quiet minute (72% before; 15% took one Pro
  had started, 7% started one). What still starts instances is requests arriving together: each
  needs an instance of its own and only one is kept ready. The app asks for five things at once
  when it opens (the account, the plan, three lists of worlds) and a world for dozens of files, so
  a third of the app's openings wait about a second for part of what they asked, on either plan.
  The pages (`/<handle>`, `/explore`; a world's own page is kept by the CDN and rebuilt behind
  it) run in a function of their own, which the call doesn't reach: on Pro they mostly found an
  instance started ahead.
- **What grows with players.** A world's shared store is a request for every save
  (`/api/worlds/<id>/store`, about 37 ms of billed CPU each). Orbcraft saves what a builder changes
  every 1.5 to 2 seconds: about 1,500 requests and 55 s of CPU for an hour of one person building,
  a quarter of Orb's CPU in that week. On Hobby that is the number to watch when a game gets
  popular (it is set in the game: `saveEveryMs` in orbworlds/orbcraft).
- **What else Hobby changes**: logs are kept for an hour, functions run 300 s at most and crons
  once a day (Orb's already do), and it is for non-commercial sites only, while Orb takes
  payments. A deployment's size no longer stands in the way (Scripts, below: 23 MB of source).
- **Before switching** (Vercel → Settings → Billing), move the big files out of the database
  (Database space, above). The six days from December 13 came to half of Hobby's CPU with the
  account's other projects counted, and to under half of its 10 GB through functions; but 96% of
  those gigabytes are big files read out of the database for `/api/blob` (one visit to a heavy
  world is 0.2 GB, and a builder moved 4.7 GB in a day before those files had addresses of their
  own), and the same bytes count against Supabase's 5 GB: at 0.15 GB a day they use nearly all of
  it. A big file read that way also takes up to 14 s to start arriving.
- **Supabase: free**, which holds as long as the database stays under 500 MB and sends out under
  5 GB a month. It is at 562 MB (19 December, growing about 3 MB a day), and what it sent out in
  the billing period to mid-December went over: multiplayer rooms were off until the next period
  began, around 16 December. The big files have to leave it for a file store (Database space, above),
  next to a curated game's files living on GitHub and traces and unused files being backed up and
  then let go.

## Plans and credits

Building with Orb's AI costs credits; a credit is a cent of what the AI costs Orb at the model's
list price (what the [free builder budget](#free-builder-budget) counts), and a typical build
uses about 30 (the median free build on Sonnet 5.5 was 15; Orb's AI is Claude Opus 5.5 for
everyone now, at twice the price per token). [`src/server/credits.ts`](../src/server/credits.ts)
keeps everyone's wallet, [`src/server/billing.ts`](../src/server/billing.ts) and
[`src/server/stripe.ts`](../src/server/stripe.ts) sell Pro and the packs; people see it all at
`/pricing` and in *You → Plan*.

| | Price | Credits a week | Also |
|---|---|---|---|
| Free | $0 | 70 (about 2 builds) | |
| Pro | $20 a month | 460 (about 15 builds) | the same builder as Free; never paused by the free builder's budget or daily caps |

Plan credits refresh every Monday at 00:00 UTC, like Claude's weekly limits; a month holds about
4.35 weeks, so Free is about 300 a month and Pro about 2,000. Without an account a device gets a
small allowance to try Orb (`ORB_GUEST_CREDITS`, 25 a week by default). The app never says how much, so it can change (say, when it's abused); running out
asks people to make a free account.

Credit packs (any account): $10 for 800, $25 for 2,100, $50 for 4,200. Pro is Orb's cost if a member
uses every credit (Stripe's fee aside); the packs also cover Stripe's fee; Free is what Orb gives.
Packs give a little less per dollar than what Pro adds over Free (85 credits a dollar), so Pro is
the better deal for regular builders, but not by enough that a second account with a second
subscription would pay off.
A week's plan credits don't carry over, on any plan (Pro is paid by the month, but its credits
refresh weekly too); pack credits stay until used, also after leaving Pro, and are spent after the
plan's. Going Pro mid-week adds the difference to what's left of the week; leaving it, what was
used this week stays used. Builds with people's own keys use no credits.

### Shops in worlds

Credits also buy things inside worlds: a world lists what it sells in its page and calls
`orb.shop.buy(id)`, and Orb's own sheet asks the player at the price in Orb's saved copy of the
page ([`src/server/shop.ts`](../src/server/shop.ts), SPEC §7). Credits people paid for go first in
worlds (a Free account's packs before its week's free credits, which stay for building), and the
world's maker earns all of that paid part (`ORB_SHOP_SHARE`, 1: Orb takes no fee for now; credit
packs sell credits above a cent, which covers Stripe's fees). Free (and bonus) credits buy things
too, and go to the maker as free credits for their week: they build with them until Monday, but
they never become earnings, so making accounts for their free credits pays nobody money (and the
credits can't pile up: they go with the week, and builds with them stay in the free builder's budget). Makers see what they
earned in *You → Plan* and can build with it (it becomes bonus credits, which spent in worlds are no one's earnings, only credits for the maker's week, so earnings can't be passed to another account to be cashed out there) or **cash it out**
([`src/server/payouts.ts`](../src/server/payouts.ts)), on the lines of Roblox's Developer Exchange.
Only credits earned from **other players** count: what a maker's own accounts buy (sharing a device
or a card with them) earns credits to build with but never cash, and so do purchases of a payer whose
payment was refunded or disputed, which also takes back what their purchases earned. Sales clear
after 30 days, a cash-out needs at least 10,000 credits (US$100; Roblox asks 30,000 Robux, about
US$114) earned from at least 10 different players, and every one is a request Orb checks on the
lab's **Pulse** (who bought, how many players, the biggest buyer's part) and approves with the admin
token before Stripe pays it, in euros at the ECB's rate of the day. Stripe Connect onboards each
maker once (an Express account in their bank's country). Payouts open by themselves once Orb's
Stripe account has Connect: in Stripe's dashboard, Connect → Get started, choose "Platform" with
Express accounts, and fill in the platform profile (Orb pays the fees and takes the losses of
connected accounts). Stripe charges per active Express account and per payout; those fees are
Orb's. Keep a little money in the Stripe balance for payouts (a payout that finds too little
fails, and the earnings stay the maker's). Orb's own worlds (VampireZ, Bed Wars, Orbcraft) sell looks and a season pass this way, next to
what players earn there by playing.
Each account spends at most 2,000 credits a day in worlds (`ORB_SHOP_DAILY`).

There is one kind of build, an agent job on Orb's server, and it is charged live. Builds check
the credits before they start (402 `out_of_credits`, and the chat offers what next: an account,
Pro, a pack or one's own key) and are charged as they go, like the budget: a build that runs out
pauses at its next model call and keeps what it saved (its last step may take the balance a
little below zero). Stopping a build charges what it used up to then, the model call it cut short
included. Builds have no time limit, so the credits are what ends a long one. A build that fails
without saving anything is refunded, unless it ran out of credits. Each build in the chat shows
what it used, as it goes, also when it was stopped or only answered a question.

**Selling it (Stripe).** Orb needs only a secret key; it makes the Pro price, the customer
portal's settings and its webhook endpoint (`/api/billing/webhook`, from the production
deployment) itself, the first time someone checks out.

1. **Vercel → project `orb` → Integrations → Stripe** (or `vercel integration add stripe`): it
   makes a Stripe sandbox and sets `STRIPE_SECRET_KEY`. Redeploy (`npm run deploy`).
2. Try it on the site with an account named in `ORB_STRIPE_TEST_ACCOUNTS` (a sandbox's key only
   lets those pay on the live site): *You → Plan → See plans → Go Pro*, pay with the test card
   `4242 4242 4242 4242` (any future date and CVC), and *You → Plan* says Pro. *Manage billing*
   opens Stripe's portal (cancel at the period's end, card, invoices).
3. Going live: in the integration, **Import Existing Stripe Account** (or set
   `ORB_STRIPE_SECRET_KEY` for Production to the live account's key, best a restricted one with
   write access to Products, Prices, Checkout Sessions, Customers, Customer portal and Webhook
   Endpoints and read access to Subscriptions) and redeploy; Orb sets up the live account by itself
   as well, and everyone can go Pro. To check a new key right away, `POST /api/admin/stripe` with
   the `x-admin-token` header: it says which account the key reaches (the name and statement
   descriptor buyers see), whether it's live, and makes the price, the portal settings and the
   webhook now instead of at the first checkout. Customers of the account used before are
   forgotten when the new one doesn't know them (their next checkout makes a new customer).
   Rolling the key (Stripe → Developers → API keys) is the same: set the new one, redeploy, and
   Orb's webhook made with it replaces the old key's endpoint.

Checkouts also apply when people come back from Stripe (`/api/billing/return`), and a Pro period
that ended is looked up in Stripe, so plans work even while the webhook isn't there yet (Stripe's
dashboard → Developers → Webhooks shows Orb's endpoint and its deliveries). To use your own
endpoint instead, set `STRIPE_WEBHOOK_SECRET` (events: `checkout.session.completed`,
`checkout.session.async_payment_succeeded`, `customer.subscription.created|updated|deleted`,
`invoice.paid`, `invoice.payment_failed`). Refunds and disputes are done in Stripe's dashboard;
they don't take credits back. Prices are in US$ without tax: turn on Stripe Tax for that. Pulse
shows who is on Pro, the packs sold and what paid builds cost each day.

## Forgotten passwords

Accounts have no email, so an admin resets a forgotten password (the person then changes it in You):

```bash
curl -X POST https://orbworld.vercel.app/api/admin/password -H "x-admin-token: $ORB_ADMIN_TOKEN" \
  -H 'content-type: application/json' -d '{"username": "max-builds", "password": "a new password"}'
```

## Build traces

Every AI build is recorded in full, the way Cursor keeps an agent's trace: what it was given (the
system prompt, the chat, the world's files), each model step (thinking, narration, every tool call
with its input and result, tokens and timing), each look at the world with its screenshots,
retries, versions saved and how it ended. That covers every build: Orb's own agent and Cursor
agents, on Orb's AI or the person's own key (older traces also hold single-shot `/api/build`
builds and rounds browsers ran with their own key, from before every build was an agent job).
Traces live in Postgres (`orb_traces`, `orb_trace_events`, `orb_trace_blobs`: payloads
gzipped, prompts, files and screenshots stored once by hash) and are kept until `ORB_TRACE_DAYS`
says otherwise (the nightly backup keeps them all).

To look at them, open the lab's traces page, `/lab/<key>/traces` (the key is `ORB_LAB_KEY`, see
[`src/server/lab.ts`](../src/server/lab.ts)). It lists traces newest first, with filters (status,
kind, provider, words in the prompt) and totals (tokens, storage), and each trace opens on its
whole timeline. **Export JSONL** there downloads them as JSON lines, one trace per line with all
its events: `/lab/<key>/traces/export`, plus `?since=2026-01-31`, `?limit=2000`, `?id=<trace>`, or
`?images=1` to put the screenshots in as data URLs.

## Analytics

Besides Vercel's Web Analytics (page views), Orb keeps its own events in `orb_events` (180 days)
and shows them at `/lab/<ORB_LAB_KEY>/analytics`, linked from Pulse: visitors, visits, how far new
people get (open a world, prompt, build, come back), worlds by opens and play time, sources, phones
and computers, countries, and everyone who came with a timeline of what they did. Tracked: page
views, world opens (and from where) and time in worlds, prompts (with their first 200 characters),
builds, undos, remixes, likes, restores, downloads, Explore (opening, filters, searches),
sharing, imports, accounts, people's own model keys (the provider, never the key) and error toasts.
The full list with props is in [`SPEC.md`](../SPEC.md) §6 "Analytics"; new ones are one call to
`track('snake_case_name', { … })` from `src/lib/analytics.ts`. Bots, headless browsers and the lab
pages aren't counted.

## Backups

Every night at 03:23 UTC, the **Backup** workflow ([`.github/workflows/backup.yml`](../.github/workflows/backup.yml))
copies what the site records about builds and visitors to the private repository `orbworlds/orb-backups`
(`ORB_BACKUP_REPO`), as the org's GitHub App, with
[`scripts/backup.mjs`](../scripts/backup.mjs): every trace with its prompts, files and screenshots,
each day's analytics events, and a daily snapshot of Pulse's numbers and of the recorded problems.
It reads them from the lab with its key (`/lab/<key>/traces/export`, `/traces/blob/<sha>` and
`/lab/<key>/backup`), from the repository secret `ORB_LAB_URL`: `https://<site>/lab/<ORB_LAB_KEY>`. It only adds and refreshes files, never deletes
any, so the backups keep what the database lets go of (analytics after 180 days, problems after 30).
Worlds and accounts aren't in it. Run it any time from the Actions tab (Backup → Run workflow), or
anywhere with `node scripts/backup.mjs <dir> https://<site>/lab/<key>`.

## The org and its games

Every Orb Original is made in a GitHub repository of its own in the `orbworlds` org, and that
repository is the only place its code is. [`src/data/originals.json`](../src/data/originals.json) lists
them (what Orb says about each: name, Explore copy, tags, order, thumbnail, its repository and the
blurb on GitHub), never their code. Orb plays each Original from its repository: it is linked like
any world kept in sync with GitHub (SPEC §2 "GitHub sync"), so a change merged there is live on Orb
within minutes, with no commit or deploy here. The single-file worlds are played from `main`; the
two projects (Wildbrush and Foxfire Fjord) from an `orb` branch their CI packages on every push.

What the repositories share lives once too:

- **The Orb kit** is [`kit/`](../kit/README.md) here, on npm as
  [`@orbworlds/kit`](https://www.npmjs.com/package/@orbworlds/kit): when the kit or Orb's runtime
  changes, [`.github/workflows/kit.yml`](../.github/workflows/kit.yml) publishes the next version
  ([`scripts/publish-kit.mjs`](../scripts/publish-kit.mjs), with the secret `NPM_TOKEN` of the npm account
  `orbworlds`; bump the minor in `kit/package.json` for a change worlds should opt into). Each world's
  `package.json` depends on it (`^0.3.0`, with its lockfile): `npm start` is `orb dev`, and a world
  without a suite of its own tests with `orb test`.
- **Their test** is one workflow in `orbworlds/.github` (`.github/workflows/world.yml`); each
  repository's `.github/workflows/test.yml` only calls it. It runs `npm test` on every pull request
  and push, and packages a project into its `orb` branch.
- **The rest** (README, screenshots in `docs/screenshots/`, the big games' suites in `test/play.mjs`)
  is each repository's own.

[`scripts/sync-org.mjs`](../scripts/sync-org.mjs) keeps what's Orb's about the org: each repository's
description (its blurb and the world's address on Orb), link, topics and visibility, the org's profile
and the shared workflow. [`.github/workflows/org.yml`](../.github/workflows/org.yml) runs it when the
catalog changes. [`scripts/game-shots.mjs`](../scripts/game-shots.mjs) plays each world and commits fresh
screenshots to its repository.

```bash
ORB_APP_ID=… ORB_APP_KEY=… node scripts/sync-org.mjs                    # what the org workflow does
ORB_APP_ID=… ORB_APP_KEY=… node scripts/game-shots.mjs [--only <repo>]  # new screenshots in the worlds' repositories
```

To change a world, open a pull request in its repository. To add one, make its repository (its first
commit is the world), list it in `originals.json`, and ship.

Without the app's key at hand (an agent whose session is signed in to GitHub as a person), a change
goes through the private repository's **World change** workflow instead
([`.github/workflows/world.yml`](../.github/workflows/world.yml),
[`scripts/world-change.mjs`](../scripts/world-change.mjs)): it applies the change to the world's
`main`, runs the world's own test on the result, and only then has the bot commit and push it.
From a checkout of the world with the change made and tested:

```bash
gh api repos/orbworlds/orb-private/actions/workflows/world.yml/dispatches -f ref=main \
  -f "inputs[repo]=orbcraft" -f "inputs[message]=What changed, and why" -f "inputs[patch]=$(git diff | base64 -w0)"
```

Never push to a world's repository, or open a pull request there, from such a session: the
repository's Activity page would show the account.

**Nobody's account appears in the public repositories.** Every repository started with a fresh
history, and Orb works there as its own **GitHub App** (its bot), since a public repository's Activity
page and Actions runs show who pushed. People who review and merge pull requests in the world
repositories do appear: use an account for that which is Orb's (say *orb-team*), not a personal one.

- **Setting it up:**
  1. Make Orb's GitHub App **in the org** (Organization settings → Developer settings → GitHub Apps →
     New), so the org owns it: name *Orbworlds* (its bot is `orbworlds[bot]`), homepage
     https://orbworlds.com, webhook off, repository permissions **Administration**, **Contents** and
     **Workflows**: read and write; only on this account. Generate a private key, then **Install** it
     on the org, all repositories.
  2. Give Cursor's agents `ORB_APP_ID`, `ORB_APP_KEY` (the key file's text), an org owner's
     `ORB_GITHUB_TOKEN` (fine-grained, the org's repositories: Secrets and Variables, read and write)
     and a Vercel token as secrets.
  3. `VERCEL_TOKEN=… node scripts/setup-org.mjs` gives the org workflow the app, and Orb's server too
     (production's `ORB_APP_ID` and `ORB_APP_KEY`), which reads the Originals' repositories with it
     while they're private (contents only).
- **Reviewing pull requests:** once a repository is public, `sync-org` makes its `main` need a reviewed
  pull request whose test passed (GitHub's free plan protects public repositories only); the app goes
  around it.
- **The org's profile** (orbworlds/.github) is written by `sync-org`: the Originals, then worlds people
  made on Orb that it features (`profile.community` in `originals.json`: the world's id, address,
  name, line and maker; its picture is Orb's). A pull request to the profile that Orb takes goes in
  `profile.pulls`: the app merges it (so no person's account shows), then writes the profile as Orb
  has it over it, so add what it proposed to the catalog too.
- **At launch:** set `"public": true` for each world and the profile in `originals.json`, then ship.
  The org workflow makes the repositories public (never the other way: that would lose their stars),
  and Orb's Originals link to them ("Source code · MIT" in the world's menu). In each repository's
  settings, upload a screenshot as the social preview (GitHub has no API for it).

### The code itself

Orb's code is public at [`orbworlds/orb`](https://github.com/orbworlds/orb). Its workflows run
there and only there (each checks `github.repository`): CI on every pull request, the backup, the
GitHub sync, the kit's publishing and the org. Their secrets are that repository's: `ORB_APP_KEY`,
`ORB_LAB_URL`, `NPM_TOKEN`, and the variable `ORB_APP_ID`.

A contributor's pull request there is taken by bringing its change into this repository in a commit
whose message has a line `Public-PR: <number>`: publishing (`scripts/publish-public.mjs`) has the app
merge that pull request there first, so it shows as merged by the bot and no person's account
appears, then publishes over it. Never merge one there by hand: a person shows, and publishing stops
until the change is brought in here.

For now the work itself happens in a private repository, `orbworlds/orb-private`, which keeps the
history and the pull requests: on every push to its `main`, [`public.yml`](../.github/workflows/public.yml)
(the one workflow that runs only there) has [`scripts/publish-public.mjs`](../scripts/publish-public.mjs)
make the files one commit in the public repository, by the org's bot, with the change's title.
`ORB_PUBLIC_REPO` names where it publishes.

## Scouting new worlds

A scheduled agent does this every day; anyone can do it by hand the same way. The bar is high:
add only worlds people would love to step into, beautiful and finished, that play in a browser
(no install, no sign-up, no ads, no tokens, no fan games of someone else's characters).
Recreations of real places are welcome, famous or branded ones too (a theme park, a stadium, a
landmark). Adding none on a quiet day is fine; three great ones beat ten good ones. Every world goes in **fully
packaged**: hosted and remixable whenever it can be, with its picture and its looping video, its
words written, checked inside Orb, and live on orbworlds.com the same day.

1. **Scout** what was made and shared lately: X posts of three.js, WebGL and WebGPU worlds and
   games (many say what AI made them), Hacker News "Show HN", r/threejs and r/webgl, Velven's
   explore page (velven.ai/explore: the worlds it lists are other people's sites), and GitHub
   repositories of browser games and worlds pushed this week. Skip what
   [`src/data/seeds.json`](../src/data/seeds.json) already has (match the site and the repository)
   and what [WORLD_WISHLIST.md](WORLD_WISHLIST.md) "Scouted for Explore" and "Embeds we would add"
   already record as left out. Look for kinds Explore has few of (sports, learning, cozy games
   with goals, places outside Europe and Japan) as much as for beauty.
2. **Make it remixable: always try.** A hosted world is Orb's own copy: it can be remixed, it
   stays when its site goes away, and it plays through Orb's runtime. So for every world:
   - **Find its code**, even when the post doesn't link it: the site's footer and source, the
     maker's GitHub (search their handle and the world's name), a `github.io` address. Note the
     license (none is fine: `native: {}`).
   - **Import it locally** the way Orb will after the deploy: run Orb (`ORB_MOCK_AI=1
     ORB_ADMIN_TOKEN=local npx next dev`), `POST /api/admin/seeds` with header
     `x-admin-token: local` and `{ "again": ["<id>"] }`, then open `/w/<id>` and see it draw. When
     codeload.github.com is out of reach from the machine, `git clone` the repository, pack it as
     codeload does (`<owner>/<repo>/tar.gz/HEAD`) and point `ORB_GITHUB_CODELOAD` at a local file
     server.
   - **If it doesn't run, find out why** (missing files, root-absolute paths, a bundler feature):
     most hosting fixes so far were small, general changes in `src/server/importer.ts`, each with a
     test in `src/lib/engine/__tests__/importer.test.mjs` and SPEC.md updated. Make the fix when it
     is small and general; otherwise say in the wishlist what would unlock it. A repository with
     no page at its top (a Next.js app, or pages in folders) gets a start page in
     `src/data/seed-pages.ts` that boots its own code.
   - Only a world that truly can't be hosted (needs a build server or React/webpack build, over
     200 MB, private code) is embedded by its address, after `node scripts/check-embeds.mjs`
     shows that its site lets Orb frame it. Use the address it ends up at: Orb's frame grants
     fullscreen, sound and gamepads to the origin it is given, so a site that sends the frame on
     (to `www.` or away from it) loses them, and a game that reads its gamepads every frame stops.
3. **Check it inside Orb** (`/w/<id>`): it draws, nothing important is cut off, controls work, no
   errors that matter, and on a phone it either plays or is tagged `keyboard`. Worlds the test
   machine's software GPU can't start (WebGPU) wait in the wishlist for a check on a real GPU.
4. **Package it** in `seeds.json` like the others: an `ext-` or `aw-` id no other world has (two
   worlds can share a name, and seeds are upserted by id: a taken one overwrites that world), its
   name, one plain sentence of Explore copy (what you do there, no hype), tags, `featured` near
   similar worlds, the maker's name as they give it, and `origin` from the post that shared it
   (link, views, likes, date, handle, what it was made with). Then:
   - **Picture**: from inside the world at its most beautiful, `public/seeds/<id>.webp`
     (1280 × 800, webp, no loading screens or menus).
   - **Video**: the looping preview its card plays, recorded the same day:
     `node scripts/previews.mjs <id>` with a shot for it in that script's SHOTS (one line saying
     what it shows; `QUICK=1` first). Look at frames from the start, middle and end of the final
     mp4: the world in motion (a slow camera move, walking, driving), no loading screens, menus or
     overlays, a smooth loop, about 0.5–1.2 MB (raise the shot's `crf` when it is bigger). When the
     recorder can't make a good one, cut it from the maker's own video with
     `scripts/previews-from-post.mjs`. A world with no good video waits for a later day (record
     why in the wishlist) unless it is exceptional.
   - Record one world at a time: the machine is small, and two browsers at once have crashed it.
5. **Record the rest** in WORLD_WISHLIST.md "Scouted for Explore": what was found and why it is not
   in (refuses a frame, needs a real GPU, no good video yet, not good enough), so tomorrow's scout
   doesn't look again.
6. **Ship** as always (AGENTS.md): `npx tsc --noEmit`, `npm run lint`, `npm run test:engine`, push
   to `main`, `npm run deploy` (it hosts the new worlds once the deployment is live: "Hosted curated
   world <id>"; one that fails is tried again by the daily cron). Then on orbworlds.com: each new
   hosted world has become native (`GET /api/worlds/<id>` says `kind: "native"`), opens and draws,
   and its card plays its video.

## Moving to a new domain

Orb can move to a new address (say `https://orb.example`) and everyone keeps their account, worlds,
chats and settings, stays signed in and keeps their passkeys (usernames and passwords work at any
address anyway); old links open the same page at the
new address. Nothing changes until the variables below are set.

1. **Vercel → project `orb` → Settings → Domains:** add `orb.example` and set up its DNS. Keep
   `orbworld.vercel.app` attached and serving production (not *Redirect to another domain*, and
   don't rename the project): old links land there and every passkey belongs to it. Orb does the
   redirecting itself, so that people's things come along.
2. **Settings → Environment Variables (Production):**
   - `NEXT_PUBLIC_SITE_URL` = `https://orb.example`
   - `ORB_FORMER_ORIGINS` = `https://orbworld.vercel.app`
   - leave `ORB_PASSKEY_RP_ID` unset (it is `orbworld.vercel.app`) and never change it.
3. **GitHub sign-in** (only if `GITHUB_CLIENT_ID` is set): in the GitHub OAuth app, change the
   callback URL to `https://orb.example/api/github/callback`.
4. **Redeploy** (`npm run deploy`): the redirects and `NEXT_PUBLIC_SITE_URL` are fixed at build time.
5. **Check:** `https://orbworld.vercel.app/.well-known/webauthn` lists both addresses, and an old
   link opened in a signed-in browser lands on the same page at `orb.example`, still signed in.

Moving again later: add the address you're leaving to `ORB_FORMER_ORIGINS`
(`https://orbworld.vercel.app https://orb.example`), keep every former domain attached, and still
leave `ORB_PASSKEY_RP_ID` alone. Browsers only promise passkeys on five different site names
(`orbworld`, `orb`, …) per RP ID, so keep the list short.

What people see: the first time a browser opens a page at a former address, a small card says
"Taking you to Orb's new home…" for about a second while its Orb storage (device key, chats,
settings, saved games, model keys) and its sign-in travel over and merge with
anything it already had at the new address. They wait on the server under a single-use code only
that browser can pick up, for at most 10 minutes. If a browser holds more than about 4 MB, its
largest chats and saved games stay behind and the card says so. After that the browser goes
straight over with a permanent redirect, as do crawlers and link previews. The API, files and
`/.well-known` keep answering at former addresses, so anything calling them keeps working.

| Browser | Passkeys at the new address |
|---|---|
| Chrome and Edge 128+, Safari 18+ (Mac, iPhone, iPad) | Work directly (Related Origin Requests: `orbworld.vercel.app/.well-known/webauthn` lists the new address) |
| Firefox, older Chrome and Safari | Signing in or up visits `orbworld.vercel.app` for the passkey prompt and comes back signed in (Safari may ask for one more tap) |
| Safari before 16.4 | These don't mark page visits (`Sec-Fetch-Dest`), so old links skip the hand-off: they arrive signed out and sign back in with their passkey; worlds made there without an account can't be edited at the new address |

The passkey prompt names `orbworld.vercel.app` everywhere, since that's where the passkeys belong.

## Scripts

`node scripts/thumb-vampirez.mjs` renders VampireZ's thumbnail (Orb's picture of it, `public/templates/vampirez.webp`) in the game itself, as Orb plays it now or from a checkout (`--game <index.html>`) (the Count on a rooftop in
Hollowmere under a blood moon, staged through the game's `?debug` hooks, with the game's title in its own font)
after changing how Hollowmere, its vampires or its logo look; `node scripts/thumb-bedwars.mjs` does the same for
Bed Wars (Red's champion over Blue's bed on Sunset Mesa), and `node scripts/thumb-craft.mjs` for Orbcraft (Haven's
plaza, its keepers and portals, and the Wilds past the north gate).
`npm run deploy` (`scripts/deploy.mjs`) sends the tracked files to Vercel, which builds them. The preview
clips (`public/previews/`, about 290 MB of the tree's 315) aren't sent again once the site serves them:
the deploy leaves out every clip the site lists with the same sha1 (`/previews/index.json`) and sends
the list of them as `clips.json`; the build (`scripts/clips.mjs`, before `next build`) puts them back
from its cache or else from the site, checks each against its sha1 and fails if one can't be had, so
the site stays as it was. A deployment is then about 25 MB of source plus the clips that are new,
which fits the 100 MB Vercel's free plan takes (a tree whose clips the site doesn't serve yet, as on a
new project, needs a plan that takes them all at once).
`node scripts/previews.mjs [id …]` records the looping video previews that the top worlds' cards play
(`public/previews/`): 4 s loops at 1280×800 (the page drawn at twice its 640×400 size, so they stay sharp on
high-density screens; the two that lead, Orbitfall and Orbcraft, are 1600×1000). How each world is shot is set in the script; `QUICK=1` takes a few stills first, to check a shot.
`node scripts/previews-from-post.mjs <id> <video> [start]` cuts one from its maker's own video instead (the
one in their post; for X, `https://api.fxtwitter.com/<user>/status/<id>` lists its files), for worlds
they filmed better than the recorder can play them here; `SHEET=1` shows stills with their times, to pick the start; `CROP=w:h:x:y` keeps part of the picture (past a video's own buttons), `CRF=vp9,h264` sets its quality and `SIZE=1600x1000` its size (the lead tile's, twice as wide as the others). A trailer that cuts every few seconds can still
give one: join three or four of its clean shots (no text, menus or faces) with ffmpeg's `xfade`
(fade, 0.4 s) into a file of about 6 s and cut the preview from that (Arkenfall, Messenger, Orbitfall).

To see how the builder does on a prompt, `node scripts/build-check.mjs "a cozy snow globe"` builds it
on production the way a visitor would (`--base <url>` for another deployment) and saves screenshots
while it builds, the finished world as a visitor sees it (after a drag and a tap), its files and a
summary under `.data/build-check/`, then deletes the test world (`--keep` keeps it). The build's
full trace is on the lab's traces page.
