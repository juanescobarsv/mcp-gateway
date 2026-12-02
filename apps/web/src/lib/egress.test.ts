import { describe, expect, it, vi } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { blockEgress, NO_EGRESS } from "./egress";
import { register } from "../instrumentation";

const HOSTS = [
  "https://api.anthropic.com/v1/messages",
  "https://api.openai.com/v1/chat/completions",
  "https://api.github.com/repos/x/y",
  "https://example.com/",
];

describe("egress block", () => {
  it.each(HOSTS)("rejects fetch to %s without reaching the network", async (url) => {
    const real = vi.fn(() => Promise.resolve(new Response("live")));
    const target = { fetch: real as unknown as typeof fetch };
    blockEgress(target);
    await expect(target.fetch(url)).rejects.toThrow(NO_EGRESS);
    expect(real).not.toHaveBeenCalled();
  });

  it("register() installs the block only in demo mode", async () => {
    const original = globalThis.fetch;
    try {
      register();
      expect(globalThis.fetch).toBe(original);
      vi.stubEnv("PUBLIC_DEMO", "1");
      register();
      await expect(fetch("https://api.anthropic.com/")).rejects.toThrow(NO_EGRESS);
    } finally {
      vi.unstubAllEnvs();
      globalThis.fetch = original;
    }
  });
});

const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });

describe("web source has no model or third-party client", () => {
  const files = walk(join(__dirname, "..")).filter(
    (f) => /\.(ts|tsx)$/.test(f) && !f.endsWith(".test.ts") && !f.endsWith(".test.tsx"),
  );
  const forbidden = [
    /anthropic/i,
    /openai/i,
    /claude-cli/,
    /child_process/,
    /api\.github\.com/,
    /@mcpgw\/gateway\/demo/,
    /https?:\/\/(?!127\.0\.0\.1|localhost)[a-z0-9.-]+\.(com|io|ai|dev)/i,
  ];

  it("scans a non-trivial set of files", () => {
    expect(files.length).toBeGreaterThan(40);
  });

  it.each(forbidden.map((r) => [String(r), r] as const))("no match for %s", (_n, re) => {
    const hits = files.filter((f) => re.test(readFileSync(f, "utf8")));
    expect(hits).toEqual([]);
  });
});
