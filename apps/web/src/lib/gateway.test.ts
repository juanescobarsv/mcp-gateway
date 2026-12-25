import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const query = vi.fn(async () => ({ rows: [{ role: "mcpgw_app" }] }));
const end = vi.fn(async () => undefined);
const createDb = vi.fn((_url: string) => ({ db: {}, pool: { query, end } }));
const createGateway = vi.fn(async () => ({}));
vi.mock("@mcpgw/shared", async (orig) => ({ ...(await orig<object>()), createDb }));
vi.mock("@mcpgw/gateway", async (orig) => ({
  ...(await orig<object>()),
  createGateway,
  createUpstreams: () => [],
  loadPolicy: () => ({ policy: {}, sha: "s" }),
}));

const ENV = {
  DATABASE_URL: "postgres://owner:ownerpw@localhost:5432/mcpgw",
  APP_DB_PASSWORD: "app-role-pw",
  GATEWAY_HMAC_KEY: "0123456789abcdef0123",
};

beforeEach(() => {
  vi.resetModules();
  for (const [k, v] of Object.entries(ENV)) vi.stubEnv(k, v);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("getGateway", () => {
  it("connects as the mcpgw_app role, not the owner URL", async () => {
    const { getGateway } = await import("./gateway");
    await getGateway();
    const url = new URL(createDb.mock.calls[0]?.[0] ?? "");
    expect(url.username).toBe("mcpgw_app");
    expect(url.password).toBe(ENV.APP_DB_PASSWORD);
    expect(url.pathname).toBe("/mcpgw");
    expect(createGateway).toHaveBeenCalledTimes(1);
  });

  it("refuses a connection that is not the mcpgw_app role", async () => {
    query.mockResolvedValueOnce({ rows: [{ role: "postgres" }] });
    const { getGateway } = await import("./gateway");
    await expect(getGateway()).rejects.toThrow("must connect as mcpgw_app");
    expect(createGateway).not.toHaveBeenCalled();
    expect(end).toHaveBeenCalledTimes(1);
  });

  it("fails without the app role password", async () => {
    vi.stubEnv("APP_DB_PASSWORD", "");
    const { getGateway } = await import("./gateway");
    await expect(getGateway()).rejects.toThrow();
    expect(createDb).not.toHaveBeenCalled();
  });
});
