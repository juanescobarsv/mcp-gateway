import { afterEach, describe, expect, it, vi } from "vitest";

const requireOperator = vi.fn();
const listRedactions = vi.fn(async () => []);
const getRedaction = vi.fn(async () => null);
vi.mock("@/lib/auth", () => ({ requireOperator: () => requireOperator() }));
vi.mock("@/lib/db", () => ({ getDb: () => ({}) }));
vi.mock("@/lib/redactions", async (orig) => ({
  ...(await orig<object>()),
  listRedactions: () => listRedactions(),
  getRedaction: () => getRedaction(),
}));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));

const ID = "11111111-1111-4111-8111-111111111111";

afterEach(() => vi.clearAllMocks());

describe("redaction loaders", () => {
  it("redirect before reading data when unauthenticated", async () => {
    const { RedactionLoader, RedactionsLoader } = await import("./loaders");
    requireOperator.mockRejectedValue(new Error("REDIRECT /login"));
    await expect(RedactionsLoader()).rejects.toThrow("REDIRECT /login");
    await expect(RedactionLoader({ params: Promise.resolve({ id: ID }) })).rejects.toThrow(
      "REDIRECT /login",
    );
    expect(listRedactions).not.toHaveBeenCalled();
    expect(getRedaction).not.toHaveBeenCalled();
  });

  it("read data once an operator is present", async () => {
    const { RedactionLoader, RedactionsLoader } = await import("./loaders");
    requireOperator.mockResolvedValue({ role: "viewer" });
    await RedactionsLoader();
    expect(listRedactions).toHaveBeenCalledTimes(1);
    await expect(RedactionLoader({ params: Promise.resolve({ id: ID }) })).rejects.toThrow(
      "NOT_FOUND",
    );
    expect(getRedaction).toHaveBeenCalledTimes(1);
  });
});
