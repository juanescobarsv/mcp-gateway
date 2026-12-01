import { expect, test } from "@playwright/test";

const approverPassword = process.env.SEED_APPROVER_PASSWORD ?? "";
const sessionCookie = "mcpgw_session";

test("unauthenticated /calls redirects to /login, which is reachable", async ({ page }) => {
  await page.goto("/calls");
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole("heading", { name: "MCP Gateway" })).toBeVisible();
});

test("wrong password shows the error state and sets no cookie", async ({ page, context }) => {
  await page.goto("/login");
  await page.getByLabel("Email").fill("approver@mcpgw.local");
  await page.getByLabel("Password").fill(`${approverPassword}-wrong`);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Sign-in failed" })).toBeVisible();
  expect((await context.cookies()).map((c) => c.name)).not.toContain(sessionCookie);
});

test("right password sets the cookie and lands on /calls with 5 nav links", async ({
  page,
  context,
}) => {
  await page.goto("/login");
  await page.getByLabel("Email").fill("approver@mcpgw.local");
  await page.getByLabel("Password").fill(approverPassword);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/calls$/);
  expect((await context.cookies()).map((c) => c.name)).toContain(sessionCookie);
  await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link")).toHaveCount(5);
  await expect(page.getByRole("heading", { name: "Calls", level: 1 })).toBeVisible();
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/login$/);
  await page.goto("/calls");
  await expect(page).toHaveURL(/\/login$/);
});
