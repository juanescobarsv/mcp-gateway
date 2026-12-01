import { execFile } from "node:child_process";
import { resolve } from "node:path";
import { expect, type Page } from "@playwright/test";
import { Pool } from "pg";

const bin = resolve(__dirname, "../../../../packages/gateway/dist/bin.js");

type Flow = "flow1" | "flow2" | "flow3";

export interface DemoResult {
  code: number;
  out: string;
}

export function startDemo(script: Flow): Promise<DemoResult> {
  return new Promise((done) => {
    execFile(
      process.execPath,
      [bin, "demo", "--provider", "replay", "--script", script],
      { env: process.env, timeout: 90_000 },
      (error, stdout, stderr) => {
        const code = error ? (typeof error.code === "number" ? error.code : 1) : 0;
        done({ code, out: `${stdout}${stderr}` });
      },
    );
  });
}

export async function runDemo(script: Flow): Promise<string> {
  const { code, out } = await startDemo(script);
  expect(out).toContain(`${script}: pass`);
  expect(code).toBe(0);
  return out;
}

export async function refundSideEffects(): Promise<number> {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  try {
    const { rows } = await pool.query<{ n: string }>(
      "select count(*)::text as n from fake.side_effects where kind = 'refund'",
    );
    return Number(rows[0]?.n);
  } finally {
    await pool.end();
  }
}

export async function signIn(page: Page): Promise<void> {
  await page.goto("/login");
  await page.getByLabel("Email").fill("approver@mcpgw.local");
  await page.getByLabel("Password").fill(process.env.SEED_APPROVER_PASSWORD ?? "");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/calls$/);
}

export async function expectChainVerified(page: Page): Promise<void> {
  await page.goto("/audit");
  await page.getByRole("button", { name: "Verify chain" }).click();
  await expect(page.getByText("Chain verified")).toBeVisible();
  await expect(page.getByText("Chain broken")).toHaveCount(0);
}
