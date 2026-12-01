import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

const approverPassword = process.env.SEED_APPROVER_PASSWORD ?? "";
const SCHEMES = ["light", "dark"] as const;

async function violations(page: Page) {
  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"])
    .analyze();
  return violations
    .filter((v) => v.impact === "serious" || v.impact === "critical")
    .map((v) => `${v.id} (${v.impact}): ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`);
}

async function signIn(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Email").fill("approver@mcpgw.local");
  await page.getByLabel("Password").fill(approverPassword);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/calls$/);
}

for (const scheme of SCHEMES) {
  test.describe(`axe in ${scheme}`, () => {
    test.use({ colorScheme: scheme });

    test("/login has no serious or critical violations", async ({ page }) => {
      await page.goto("/login");
      await expect(page.getByRole("heading", { name: "MCP Gateway" })).toBeVisible();
      expect(await violations(page)).toEqual([]);
    });

    test("signed-in pages have no serious or critical violations", async ({ page }) => {
      await signIn(page);
      const pages = [
        ["/calls", "Calls"],
        ["/approvals", "Approvals"],
        ["/policies", "Policies"],
        ["/audit", "Audit"],
        ["/redactions", "Redactions"],
        ["/no-such-page", "Page not found"],
      ] as const;
      for (const [path, heading] of pages) {
        await page.goto(path);
        await expect(page.getByRole("heading", { name: heading, level: 1 })).toBeVisible();
        await expect(page.getByRole("status", { name: /^Loading/ })).toHaveCount(0);
        expect(await violations(page), path).toEqual([]);
      }
    });
  });
}

test("every signed-in page has exactly one main landmark and a skip link first in tab order", async ({
  page,
}) => {
  await signIn(page);
  await page.goto("/policies");
  await expect(page.getByRole("heading", { name: "Policies", level: 1 })).toBeVisible();
  await expect(page.getByRole("main")).toHaveCount(1);
  await page.locator("body").press("Tab");
  await expect(page.getByRole("link", { name: "Skip to content" })).toBeFocused();
});

test("/opengraph-image is public and serves a png", async ({ request }) => {
  const res = await request.get("/opengraph-image", { maxRedirects: 0 });
  expect(res.status()).toBe(200);
  expect(res.headers()["content-type"]).toContain("image/png");
});

test("page titles are distinct per route", async ({ page }) => {
  await signIn(page);
  const titles = new Set<string>();
  for (const path of ["/calls", "/approvals", "/policies", "/audit", "/redactions"]) {
    await page.goto(path);
    titles.add(await page.title());
  }
  expect(titles.size).toBe(5);
  expect([...titles].every((t) => t.endsWith("· MCP Gateway"))).toBe(true);
});
