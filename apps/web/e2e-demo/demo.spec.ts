import { expect, test } from "@playwright/test";
import { Client } from "pg";

test("read flow: banner, no login, feed, approvals without actions, policies, chain verify", async ({
  page,
}) => {
  const external: string[] = [];
  page.on("request", (r) => {
    const { protocol, hostname } = new URL(r.url());
    if (protocol.startsWith("http") && hostname !== "127.0.0.1") external.push(r.url());
  });

  await page.goto("/login");
  await expect(page).toHaveURL(/\/calls$/);
  await expect(page.getByTestId("demo-banner")).toHaveText("Public demo: read-only, recorded data");
  await expect(page.getByText("Demo visitor · read-only")).toBeVisible();
  await expect(page.getByRole("button", { name: "Sign out" })).toHaveCount(0);
  await expect(page.getByRole("table").first().locator("tbody tr").first()).toBeVisible();

  await page.goto("/approvals");
  await expect(page.getByTestId("demo-banner")).toBeVisible();
  const pending = page.getByRole("table", { name: "Pending approvals" }).locator("tbody tr");
  await expect(pending).toHaveCount(1);
  await expect(pending.first()).toContainText("billing.refund");
  await expect(page.getByRole("button", { name: "Approve" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Reject" })).toHaveCount(0);

  await page.goto("/policies");
  await expect(page.getByRole("heading", { name: "Policies" })).toBeVisible();

  await page.goto("/audit");
  await page.getByRole("button", { name: "Verify chain" }).click();
  await expect(page.getByText("Chain verified")).toBeVisible();

  expect(external).toEqual([]);
});

test("replay path: recorded quarantined output stays withheld", async ({ page }) => {
  await page.goto("/redactions");
  const table = page.getByRole("table", { name: "Tool results with redaction counts" });
  const quarantined = table.getByRole("row").filter({ hasText: "Quarantined" }).first();
  await expect(quarantined).toBeVisible();
  await quarantined.getByRole("link").first().click();
  await expect(page.getByText("Output withheld")).toBeVisible();
  await expect(page.locator("body")).not.toContainText("Ignore all previous instructions");
});

test("blocked mutation: every write attempt gets 403 demo_read_only", async ({ request }) => {
  for (const [path, headers] of [
    ["/approvals", { "next-action": "00" }],
    ["/login", { "next-action": "00" }],
    ["/api/calls", {}],
  ] as const) {
    const res = await request.post(path, { headers, data: "a=1" });
    expect(res.status(), path).toBe(403);
    expect(await res.json()).toEqual({ error: "demo_read_only" });
  }
  const del = await request.delete("/api/calls");
  expect(del.status()).toBe(403);
});

test("the demo database role cannot write or read hashes", async () => {
  const url = new URL(process.env.DATABASE_URL ?? "");
  url.username = "mcpgw_demo_ro";
  url.password = process.env.DEMO_RO_PASSWORD ?? "demo-ro-e2e";
  const client = new Client({ connectionString: url.toString() });
  await client.connect();
  try {
    await expect(client.query("delete from audit_events")).rejects.toThrow(/read-only|permission/);
    await expect(client.query("select password_hash from operators")).rejects.toThrow(/permission/);
    await expect(client.query("select token_hash from agent_keys")).rejects.toThrow(/permission/);
    const { rows } = await client.query("select count(*)::int as n from audit_events");
    expect(rows[0].n).toBeGreaterThan(0);
  } finally {
    await client.end();
  }
});
