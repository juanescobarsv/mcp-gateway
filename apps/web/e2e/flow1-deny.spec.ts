import { expect, test } from "@playwright/test";
import { expectChainVerified, runDemo, signIn } from "./support/stack";

test("flow 1: allowed ticket read, then the refund is denied by rule", async ({ page }) => {
  const out = await runDemo("flow1");
  expect(out).toContain("step 2 support billing_refund: denied");
  await signIn(page);

  const feed = page.getByTestId("calls-feed");
  const denied = feed.getByRole("row").filter({ hasText: "support.refund.deny" });
  await expect(denied.first()).toBeVisible();
  await expect(denied.first()).toContainText("billing_refund");
  await expect(denied.first()).toContainText("Deny");

  const allowed = feed.getByRole("row").filter({ hasText: "support.tickets_get" });
  await expect(allowed.first()).toContainText("Allow");

  await page.getByLabel("Effect").selectOption("deny");
  await expect(allowed).toHaveCount(0);
  await expect(denied.first()).toBeVisible();

  await page.goto("/audit");
  const auditRow = page
    .getByTestId("audit-table")
    .getByRole("row")
    .filter({ hasText: "billing_refund" })
    .filter({ hasText: "Deny" });
  await expect(auditRow.first()).toBeVisible();
  await auditRow
    .first()
    .getByRole("link", { name: /View event/ })
    .click();
  await expect(page.getByTestId("event-detail")).toContainText("support.refund.deny");

  await expectChainVerified(page);
});
