import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Dashboard, Profile, Scan } from "@/lib/dashboard-types";

export class DbError extends Error {
  readonly code?: string;
  constructor(message: string, code?: string) {
    super(message);
    this.code = code;
  }
}

let client: SupabaseClient | null = null;

export function dbConfigured() {
  return Boolean(process.env.SUPABASE_URL && process.env.SUPABASE_PUBLISHABLE_KEY && process.env.IRIS_DB_SECRET);
}

// Network failures (the database host can't be reached, e.g. a paused Supabase project, a DNS blip or a timeout)
// are told apart from database errors, so the site can say "temporarily offline" instead of "something went wrong".
const UNREACHABLE = /fetch failed|ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|ETIMEDOUT|UND_ERR|network|timed? ?out|aborted/i;
const NOT_SENT_SAFE = /timed? ?out|aborted|ECONNRESET/i;
const REQUEST_TIMEOUT_MS = 8000;
const RETRY_DELAY_MS = 400;

function timedFetch(input: RequestInfo | URL, init?: RequestInit) {
  return fetch(input, { ...init, signal: init?.signal ?? AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
}

async function callOnce<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  client ??= createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_PUBLISHABLE_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: timedFetch },
  });
  let result;
  try {
    result = await client.rpc(fn, { p_secret: process.env.IRIS_DB_SECRET, ...args });
  } catch (e) {
    throw new DbError(e instanceof Error ? e.message : String(e), "unreachable");
  }
  const { data, error } = result;
  if (error) throw new DbError(error.message, !error.code && UNREACHABLE.test(error.message) ? "unreachable" : error.code);
  return data as T;
}

async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  if (!dbConfigured()) throw new DbError("Database not configured", "not_configured");
  try {
    return await callOnce<T>(fn, args);
  } catch (e) {
    // Retry only when the request can't have reached the database (no address, refused). After a timeout it may
    // have, and saving a scan twice is worse than asking the person to try again.
    if (!(e instanceof DbError) || e.code !== "unreachable" || NOT_SENT_SAFE.test(e.message)) throw e;
    await new Promise((r) => setTimeout(r, RETRY_DELAY_MS));
    return callOnce<T>(fn, args);
  }
}

// A small read that touches the database, used by the health check and the daily keep-alive. Supabase's free plan
// pauses a project after a week without activity, which takes the dashboard offline; a daily read prevents that.
const PING_EMBEDDING = `[${Array(1280).fill("0.01").join(",")}]`;

export const db = {
  dashboard: (userId: string) => rpc<Dashboard>("iris_dashboard", { p_user: userId }),
  updateProfile: (userId: string, profile: Partial<Profile>) => rpc<Profile>("iris_update_profile", { p_user: userId, p_profile: profile }),
  addScan: (userId: string, scan: Omit<Scan, "id" | "created_at"> & { submission_id?: string }) => rpc<Scan>("iris_add_scan", { p_user: userId, p_scan: scan }),
  deleteScan: (userId: string, scanId: string) => rpc<boolean>("iris_delete_scan", { p_user: userId, p_scan_id: scanId }),
  updateScan: (userId: string, scanId: string, scan: Partial<Omit<Scan, "id" | "created_at">>) =>
    rpc<Scan | null>("iris_update_scan", { p_user: userId, p_scan_id: scanId, p_scan: scan }),
  deleteMyData: (userId: string) => rpc<boolean>("iris_delete_my_data", { p_user: userId }),
  matchEye: (embedding: string, k: number) => rpc<{ label: string; similarity: number }[]>("iris_match_eye", { p_embedding: embedding, p_k: k }),
  ping: async () => {
    await rpc<unknown>("iris_match_eye", { p_embedding: PING_EMBEDDING, p_k: 1 });
    return true;
  },
};

export function errorResponse(e: unknown) {
  if (e instanceof DbError) {
    if (e.code === "not_configured") return Response.json({ error: "The database isn't connected yet." }, { status: 503 });
    if (e.code === "unreachable") {
      console.error("database unreachable", e.message);
      return Response.json(
        { error: "Iris's database is temporarily offline. Your checks still work, and scans are kept on this device until it's back.", code: "db_unreachable" },
        { status: 503, headers: { "Retry-After": "30" } },
      );
    }
    if (e.code === "54000") return Response.json({ error: "Too many scans in the last hour. Please try again later." }, { status: 429 });
    if (e.code === "22023" || e.code === "23514") return Response.json({ error: "Some of that information isn't valid." }, { status: 400 });
    // A database function the code expects hasn't been added yet (a migration not applied).
    if (e.code === "PGRST202") return Response.json({ error: "That isn't available yet.", code: "not_available" }, { status: 501 });
  }
  console.error("dashboard api error", e instanceof Error ? e.message : e);
  return Response.json({ error: "Something went wrong. Please try again." }, { status: 500 });
}
