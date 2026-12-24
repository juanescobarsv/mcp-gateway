import { defineConfig, devices } from "@playwright/test";

const port = Number(process.env.E2E_WEB_PORT ?? 3107);
const baseURL = `http://127.0.0.1:${port}`;
const roPassword = process.env.DEMO_RO_PASSWORD ?? "demo-ro-e2e";

export default defineConfig({
  testDir: "./e2e-demo",
  globalSetup: "./e2e-demo/setup.ts",
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: process.env.CI ? [["github"], ["list"]] : "list",
  expect: { timeout: 10_000 },
  use: { baseURL, trace: "retain-on-failure" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: `pnpm start --port ${port} --hostname 127.0.0.1`,
    url: baseURL,
    reuseExistingServer: false,
    timeout: 120_000,
    env: {
      PUBLIC_DEMO: "1",
      DATABASE_URL: demoDatabaseUrl(roPassword),
    },
  },
});

function demoDatabaseUrl(password: string): string {
  const url = new URL(process.env.DATABASE_URL ?? "postgres://localhost/unset");
  url.username = "mcpgw_demo_ro";
  url.password = password;
  return url.toString();
}
