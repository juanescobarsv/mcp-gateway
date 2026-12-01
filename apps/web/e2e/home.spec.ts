import { expect, test } from "@playwright/test";

test("home page renders the gateway title", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "MCP Gateway", exact: true })).toBeVisible();
});
