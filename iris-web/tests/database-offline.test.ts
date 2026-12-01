import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { flushPending, queueScan, readPending } from "@/lib/pending-scans";
import { db, DbError, errorResponse } from "@/lib/server/db";

process.env.SUPABASE_URL = "https://iris-test.supabase.co";
process.env.SUPABASE_PUBLISHABLE_KEY = "sb_publishable_test";
process.env.IRIS_DB_SECRET = "test";

const realFetch = globalThis.fetch;
let calls = 0;
const failWith = (err: Error) => {
  globalThis.fetch = (async () => {
    calls++;
    throw err;
  }) as typeof fetch;
};
const offline = () => Object.assign(new TypeError("fetch failed"), { cause: { code: "ENOTFOUND" } });

describe("when the database can't be reached", () => {
  beforeEach(() => {
    calls = 0;
  });
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  it("says it's temporarily offline instead of 'something went wrong'", async () => {
    failWith(offline());
    const err = await db.dashboard("user_test").catch((e) => e);
    assert.ok(err instanceof DbError);
    assert.equal(err.code, "unreachable");
    const res = errorResponse(err);
    assert.equal(res.status, 503);
    const body = await res.json();
    assert.equal(body.code, "db_unreachable");
    assert.match(body.error, /temporarily offline/);
  });

  it("tries once more when the request never reached the database", async () => {
    failWith(offline());
    await db.dashboard("user_test").catch(() => {});
    assert.equal(calls, 2);
  });

  it("doesn't retry after a timeout, so a scan is never saved twice", async () => {
    failWith(Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" }));
    const err = await db.addScan("user_test", {} as never).catch((e) => e);
    assert.equal(err.code, "unreachable");
    assert.equal(calls, 1);
  });

  it("still reports real database errors as errors", async () => {
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ code: "22023", message: "bad input" }), { status: 400, headers: { "content-type": "application/json" } })) as typeof fetch;
    const err = await db.dashboard("user_test").catch((e) => e);
    assert.equal(err.code, "22023");
    assert.equal(errorResponse(err).status, 400);
  });
});

describe("scans wait on the phone while the database is offline", () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    globalThis.localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    } as Storage;
  });

  it("keeps a scan and saves it later, once", async () => {
    assert.equal(queueScan({ source: "camera", metrics: { amplitude: 30 } }), true);
    assert.equal(readPending().length, 1);
    assert.equal(await flushPending(async () => false), 0);
    assert.equal(readPending().length, 1, "kept while still offline");
    const sent: unknown[] = [];
    assert.equal(await flushPending(async (b) => (sent.push(b), true)), 1);
    assert.equal(readPending().length, 0);
    assert.equal(await flushPending(async (b) => (sent.push(b), true)), 0);
    assert.equal(sent.length, 1);
  });

  it("says so when the browser won't store it", () => {
    globalThis.localStorage = { getItem: () => null, setItem: () => { throw new Error("full"); }, removeItem: () => {} } as unknown as Storage;
    assert.equal(queueScan({ source: "camera", metrics: {} }), false);
  });
});
