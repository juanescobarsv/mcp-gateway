import { spawn, type ChildProcess } from "node:child_process";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, dbAvailable } from "./test-db.js";

const TIMEOUT = 60_000;
const SLOW_MS = 300;

describe.skipIf(!dbAvailable)("createTestDb teardown", () => {
  const original = process.env.DATABASE_URL ?? "";
  const errors: unknown[] = [];
  const onError = (e: unknown) => errors.push(e);
  let proxy: ChildProcess | undefined;

  const nextLine = () =>
    new Promise<string>((resolve, reject) => {
      proxy?.once("error", reject);
      proxy?.stdout?.once("data", (d: Buffer) => resolve(d.toString().trim()));
    });

  const terminations = async () => {
    const line = nextLine();
    proxy?.stdin?.write("count\n");
    return Number((await line).split(" ")[1]);
  };

  beforeAll(async () => {
    const upstream = new URL(original);
    const script = fileURLToPath(new URL("./slow-proxy.mjs", import.meta.url));
    proxy = spawn(
      process.execPath,
      [script, upstream.hostname, upstream.port || "5432", String(SLOW_MS)],
      { stdio: ["pipe", "pipe", "inherit"] },
    );
    const port = await nextLine();
    const proxied = new URL(original);
    proxied.hostname = "127.0.0.1";
    proxied.port = port;
    process.env.DATABASE_URL = proxied.toString();
    process.on("uncaughtException", onError);
  }, TIMEOUT);

  afterAll(() => {
    process.off("uncaughtException", onError);
    process.env.DATABASE_URL = original;
    proxy?.kill();
  });

  it(
    "drop() raises no uncaught pg error while pool sockets are still closing",
    async () => {
      const t = await createTestDb();
      const held = await Promise.all(Array.from({ length: 3 }, () => t.owner.pool.connect()));
      for (const c of held) c.release();
      await t.app.pool.query("select 1");
      await t.drop();
      await new Promise((r) => setTimeout(r, SLOW_MS * 3));
      expect(await terminations()).toBe(0);
      expect(errors).toEqual([]);
    },
    TIMEOUT,
  );
});
