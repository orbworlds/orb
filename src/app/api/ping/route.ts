// GET /api/ping — says nothing, on purpose. The database's scheduler asks every few minutes
// (/api/admin/agent-cron), which keeps one instance of the app started and ready: a request that
// finds none waits about a second for one to start (0.7 s even where the host starts it ahead of
// time), and this way that request is the scheduler's rather than a visitor's. A call that finds
// the app ready costs a hundredth of a second of server time.

import { ready } from '@/server/schema';

export const dynamic = 'force-dynamic';

export async function GET(): Promise<Response> {
  await ready().catch(() => {}); // a database that is away is for the routes that need it to report
  return new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } });
}
