import { db, dbConfigured, DbError } from "@/lib/server/db";
import { clientIp, rateLimiter } from "@/lib/server/rate-limit";

const limited = rateLimiter(10, 60_000);

// Says whether the database can be reached. Vercel Cron also calls this once a day (see vercel.json), which keeps
// Supabase's free plan from pausing the project after a week without activity, the cause of "We couldn't load your
// dashboard".
export async function GET(request: Request) {
  const cron = !!process.env.CRON_SECRET && request.headers.get("authorization") === `Bearer ${process.env.CRON_SECRET}`;
  if (!cron && limited(clientIp(request))) return Response.json({ error: "Too many requests." }, { status: 429 });
  if (!dbConfigured()) return Response.json({ database: "not_configured" }, { status: 503 });
  const started = Date.now();
  try {
    await db.ping();
    return Response.json({ database: "ok", ms: Date.now() - started });
  } catch (e) {
    const reason = e instanceof DbError && e.code === "unreachable" ? "unreachable" : "error";
    console.error("health check failed", reason, e instanceof Error ? e.message : e);
    return Response.json({ database: reason }, { status: 503 });
  }
}
