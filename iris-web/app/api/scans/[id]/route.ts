import { db, errorResponse } from "@/lib/server/db";
import { getSessionUserId } from "@/lib/server/session";
import { cleanMetrics, rateScan } from "@/lib/scan-rating";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function DELETE(request: Request, ctx: RouteContext<"/api/scans/[id]">) {
  const userId = await getSessionUserId(request);
  if (!userId) return Response.json({ error: "Please sign in." }, { status: 401 });
  const { id } = await ctx.params;
  if (!UUID.test(id)) return Response.json({ error: "Scan not found." }, { status: 404 });
  try {
    const deleted = await db.deleteScan(userId, id);
    return deleted ? Response.json({ deleted: true }) : Response.json({ error: "Scan not found." }, { status: 404 });
  } catch (e) {
    return errorResponse(e);
  }
}

// Adds a photo match that finished after the scan was saved. The phone sends the scan's full measurements; the
// server checks them and works out the ratings again, as it does when a scan is first saved.
export async function PATCH(request: Request, ctx: RouteContext<"/api/scans/[id]">) {
  const userId = await getSessionUserId(request);
  if (!userId) return Response.json({ error: "Please sign in." }, { status: 401 });
  const { id } = await ctx.params;
  if (!UUID.test(id)) return Response.json({ error: "Scan not found." }, { status: 404 });
  const body = (await request.json().catch(() => ({}))) as { metrics?: unknown };
  const metrics = cleanMetrics(body.metrics);
  if (Object.keys(metrics).length === 0) return Response.json({ error: "That update didn't include any measurements." }, { status: 400 });
  try {
    const scan = await db.updateScan(userId, id, { ...rateScan(metrics), metrics });
    return scan ? Response.json(scan) : Response.json({ error: "Scan not found." }, { status: 404 });
  } catch (e) {
    return errorResponse(e);
  }
}
