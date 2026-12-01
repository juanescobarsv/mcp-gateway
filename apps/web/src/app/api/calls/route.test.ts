import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const getSession = vi.fn();
const listCallsAfter = vi.fn();
vi.mock("@/lib/auth", () => ({ getSession: () => getSession() }));
vi.mock("@/lib/db", () => ({ getDb: () => "db" }));
vi.mock("@/lib/audit-queries", () => ({
  listCallsAfter: (...a: unknown[]) => listCallsAfter(...a),
}));

import { GET } from "./route";

const get = (qs: string) => GET(new NextRequest(`http://localhost/api/calls${qs}`));

beforeEach(() => {
  getSession.mockReset().mockResolvedValue({ sub: "op" });
  listCallsAfter.mockReset().mockResolvedValue([{ seq: 6 }]);
});

describe("GET /api/calls", () => {
  it("passes the parsed cursor to the query and returns rows", async () => {
    const res = await get("?after=5");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ rows: [{ seq: 6 }] });
    expect(listCallsAfter).toHaveBeenCalledWith("db", { after: 5 });
  });

  it("defaults the cursor to 0", async () => {
    await get("");
    expect(listCallsAfter).toHaveBeenCalledWith("db", { after: 0 });
  });

  it.each(["?after=abc", "?after=-3", "?after=1.5", "?after=1e300", "?after=9007199254740993"])(
    "rejects %s with 400 and does not query",
    async (qs) => {
      const res = await get(qs);
      expect(res.status).toBe(400);
      expect(listCallsAfter).not.toHaveBeenCalled();
    },
  );

  it("returns 401 without a session and does not query", async () => {
    getSession.mockResolvedValue(null);
    const res = await get("?after=1");
    expect(res.status).toBe(401);
    expect(listCallsAfter).not.toHaveBeenCalled();
  });
});
