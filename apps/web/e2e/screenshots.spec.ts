import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test } from "@playwright/test";

const dir = `${resolve(__dirname, "../../../docs/screenshots")}/`;

test.skip(
  !process.env.CAPTURE_SCREENSHOTS,
  "set CAPTURE_SCREENSHOTS=1 to refresh docs/screenshots",
);

for (const scheme of ["light", "dark"] as const) {
  test(`screenshots in ${scheme}`, async ({ page }) => {
    mkdirSync(dir, { recursive: true });
    await page.emulateMedia({ colorScheme: scheme });
    await page.goto("/login");
    await page.screenshot({ path: `${dir}login-${scheme}.png` });
    await page.getByLabel("Email").fill("approver@mcpgw.local");
    await page.getByLabel("Password").fill(process.env.SEED_APPROVER_PASSWORD ?? "");
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page).toHaveURL(/\/calls$/);
    await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();
    await page.screenshot({ path: `${dir}calls-${scheme}.png` });
    await page.goto("/audit");
    await expect(page.getByRole("button", { name: "Verify chain" })).toBeVisible();
    await page.screenshot({ path: `${dir}audit-${scheme}.png` });
  });
}
