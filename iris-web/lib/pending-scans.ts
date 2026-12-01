// Scans that couldn't be saved because the database was offline wait in this browser and are saved to the
// dashboard the next time it loads. Only the numbers are kept, never images, and nothing here leaves the device
// except to the person's own account.
const KEY = "iris-pending-scans";
const MAX = 10;

export type PendingScan = { body: { source: string; metrics: Record<string, unknown> }; at: number };

export function readPending(): PendingScan[] {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(list) ? list.filter((s) => s && typeof s === "object" && s.body && typeof s.at === "number") : [];
  } catch {
    return [];
  }
}

function write(list: PendingScan[]) {
  try {
    if (list.length) localStorage.setItem(KEY, JSON.stringify(list.slice(-MAX)));
    else localStorage.removeItem(KEY);
  } catch {
    // Storage can be full or blocked (private mode); the scan then just isn't kept.
  }
}

// Returns false when the browser wouldn't store it, so the caller can say the scan wasn't kept.
export function queueScan(body: PendingScan["body"]): boolean {
  const at = Date.now();
  write([...readPending(), { body, at }]);
  return readPending().some((s) => s.at === at);
}

// Sends each waiting scan; keeps the ones that still fail. Returns how many were saved.
export async function flushPending(send: (body: PendingScan["body"]) => Promise<boolean>): Promise<number> {
  const list = readPending();
  if (!list.length) return 0;
  const left: PendingScan[] = [];
  let saved = 0;
  for (const scan of list) {
    let ok = false;
    try {
      ok = await send(scan.body);
    } catch {
      ok = false;
    }
    if (ok) saved++;
    else left.push(scan);
  }
  // Another tab may have queued a scan meanwhile; keep anything new.
  const added = readPending().filter((s) => !list.some((o) => o.at === s.at));
  write([...left, ...added]);
  return saved;
}
