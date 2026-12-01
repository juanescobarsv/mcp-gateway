import { expect, test, type Locator, type Page } from "@playwright/test";
import { expectChainVerified, refundSideEffects, signIn, startDemo } from "./support/stack";

const pendingRows = (page: Page): Locator =>
  page.getByRole("table", { name: "Pending approvals" }).locator("tbody tr");
const decidedRows = (page: Page): Locator =>
  page.getByRole("table", { name: "Decided approvals" }).locator("tbody tr");

async function nextPending(page: Page): Promise<Locator> {
  await expect(async () => {
    await page.reload();
    await expect(pendingRows(page)).toHaveCount(1, { timeout: 1000 });
  }).toPass({ timeout: 30_000 });
  return pendingRows(page).first();
}

test("flow 2: a refund is approved in the UI and executes once, a second is rejected", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const before = await refundSideEffects();
  await signIn(page);
  const demo = startDemo("flow2");

  await page.goto("/approvals");
  const first = await nextPending(page);
  await expect(first).toContainText("billing.refund");
  await first.getByRole("button", { name: "Approve" }).click();
  await expect(decidedRows(page).filter({ hasText: "Executed" })).toHaveCount(1);
  await expect(pendingRows(page)).toHaveCount(0);

  const second = await nextPending(page);
  await second.getByLabel("Reason (required to reject)").fill("amount not justified");
  await second.getByRole("button", { name: "Reject" }).click();
  await expect(decidedRows(page).filter({ hasText: "Rejected" })).toHaveCount(1);

  const { code, out } = await demo;
  expect(out).toContain("approval executed (expected executed)");
  expect(out).toContain("approval rejected (expected rejected)");
  expect(out).toContain("flow2: pass");
  expect(code).toBe(0);
  expect(await refundSideEffects()).toBe(before + 1);

  await expectChainVerified(page);
});
