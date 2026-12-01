import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const alias = {
  "@": fileURLToPath(new URL("./src", import.meta.url)),
  "@mcpgw/test-db": fileURLToPath(
    new URL("../../packages/gateway/src/audit/test-db.ts", import.meta.url),
  ),
};

export default defineConfig({
  resolve: { alias },
  test: {
    coverage: { provider: "v8", include: ["src/lib/**"] },
    projects: [
      {
        extends: true,
        test: { name: "node", environment: "node", include: ["src/**/*.test.ts"] },
      },
      {
        extends: true,
        test: {
          name: "jsdom",
          environment: "jsdom",
          include: ["src/components/**/*.test.{ts,tsx}"],
          setupFiles: ["./vitest.setup.ts"],
        },
      },
    ],
  },
});
