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
    await page.goto("/redactions");
    await expect(page.getByRole("heading", { name: "Redactions" })).toBeVisible();
    await expect(page.getByRole("table")).toBeVisible();
    await page.screenshot({ path: `${dir}redactions-${scheme}.png` });
    for (const status of ["Clean", "Quarantined"]) {
      await page.goto("/redactions");
      await page
        .getByRole("row", { name: new RegExp(status) })
        .getByRole("link")
        .first()
        .click();
      await expect(page.getByRole("heading", { name: "Redacted output" })).toBeVisible();
      await page.screenshot({ path: `${dir}redaction-${status.toLowerCase()}-${scheme}.png` });
    }
    for (const [path, heading] of [
      ["/approvals", "Approvals"],
      ["/policies", "Policies"],
    ] as const) {
      await page.goto(path);
      await expect(page.getByRole("heading", { name: heading, level: 1 })).toBeVisible();
      await page.screenshot({ path: `${dir}${heading.toLowerCase()}-${scheme}.png` });
    }
    await page.goto("/audit");
    await expect(page.getByRole("button", { name: "Verify chain" })).toBeVisible();
    await page.screenshot({ path: `${dir}audit-${scheme}.png` });
  });
}
