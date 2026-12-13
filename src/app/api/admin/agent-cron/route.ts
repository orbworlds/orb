// POST /api/admin/agent-cron — (admin) schedule what the database does for Orb by the clock
// (pg_cron, calling Orb through pg_net). Idempotent; GET shows the schedule.
// - The backstop for agent jobs: every minute it looks for a build that needs it (running, but no
//   tick holds it) and only then calls /api/cron/agent, so long jobs keep going with no page open
//   (see the note in that route) and Orb isn't woken for nothing.
// - Keeping Orb ready: every four minutes it calls /api/ping, so a visitor doesn't wait for the
//   app to start (see that route).
// - Forgetting the scheduler's own log of runs, once a day.

import { isAdmin } from '@/server/auth';
import { error, json } from '@/server/http';
import { ready } from '@/server/schema';

const JOB = 'orb-agent-backstop';
const READY = 'orb-keep-ready';
const TIDY = 'orb-cron-tidy';
/**
 * pg_cron writes down every run and never forgets one: 65,000 rows and 35 MB after six weeks of
 * the job above, of the 500 MB Supabase's free plan counts. A day of them shows that it runs.
 */
const FORGET = `delete from cron.job_run_details where end_time < now() - interval '1 day'`;

export async function POST(req: Request): Promise<Response> {
  if (!isAdmin(req)) return error(401, 'unauthorized', 'Admin token required.');
  const db = await ready();
  const url = `${new URL(req.url).origin}/api/cron/agent`;
  const steps: Array<[string, string]> = [
    ['pg_net', `create extension if not exists pg_net with schema extensions`],
    ['pg_cron', `create extension if not exists pg_cron with schema pg_catalog`],
  ];
  const log: Record<string, string> = {};
  for (const [name, sql] of steps) {
    try {
      await db.query(sql);
      log[name] = 'ok';
    } catch (e) {
      log[name] = (e as Error).message;
    }
  }
  try {
    // Only when there is something to do (each call is a function run, and those cost): a running
    // job that no tick holds (as idleJobs finds them), or one past the two weeks idleJobs stops.
    const command = `select net.http_get(url := '${url.replace(/'/g, "''")}', timeout_milliseconds := 60000)
      where exists (select 1 from orb_agent_jobs where status = 'running' and (
        ((lease_until is null or lease_until < now()) and updated_at < now() - interval '20 seconds')
        or created_at < now() - interval '14 days'))`;
    const rows = await db.query<{ id: number }>(`select cron.schedule($1, '* * * * *', $2) as id`, [JOB, command]);
    log.schedule = `ok (job ${rows[0]?.id})`;
  } catch (e) {
    log.schedule = (e as Error).message;
  }
  try {
    const ping = `select net.http_get(url := '${new URL(req.url).origin.replace(/'/g, "''")}/api/ping', timeout_milliseconds := 10000)`;
    const rows = await db.query<{ id: number }>(`select cron.schedule($1, '*/4 * * * *', $2) as id`, [READY, ping]);
    log.ready = `ok (job ${rows[0]?.id})`;
  } catch (e) {
    log.ready = (e as Error).message;
  }
  try {
    const rows = await db.query<{ id: number }>(`select cron.schedule($1, '23 4 * * *', $2) as id`, [TIDY, FORGET]);
    await db.query(FORGET);
    log.tidy = `ok (job ${rows[0]?.id})`;
  } catch (e) {
    log.tidy = (e as Error).message;
  }
  return json({ url, ...log });
}

export async function GET(req: Request): Promise<Response> {
  if (!isAdmin(req)) return error(401, 'unauthorized', 'Admin token required.');
  const db = await ready();
  try {
    const jobs = await db.query(`select jobid, jobname, schedule, command, active from cron.job where jobname in ($1, $2, $3) order by jobid`, [JOB, READY, TIDY]);
    const runs = await db.query(
      `select status, return_message, start_time from cron.job_run_details where jobid in (select jobid from cron.job where jobname = $1) order by start_time desc limit 5`,
      [JOB],
    );
    return json({ jobs, runs });
  } catch (e) {
    return json({ error: (e as Error).message });
  }
}
