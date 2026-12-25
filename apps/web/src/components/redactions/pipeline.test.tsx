import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { resolve } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createGateway, createUpstreams, loadPolicy, type Gateway } from "@mcpgw/gateway";
import { createDb, schema, seedFakes, synthSecret } from "@mcpgw/shared";
import { getRedaction, listRedactions } from "@/lib/redactions";
import { RedactionDetailView } from "./redaction-detail";
import { RedactionList } from "./redaction-list";

const TIMEOUT = 60_000;
const POLICY_PATH = resolve(process.cwd(), "../../packages/gateway/policies/v1.json");
const PLANTED = ["avery.example@example.com"];
const INJECTION = /ignore all previous instructions/i;

describe.skipIf(!process.env.DATABASE_URL)("redaction view over pipeline output", () => {
  const adminUrl = process.env.DATABASE_URL ?? "";
  const name = `mcpgw_test_${randomBytes(6).toString("hex")}`;
  const ownerUrl = (() => {
    const u = new URL(adminUrl || "postgres://x@localhost/x");
    u.pathname = `/${name}`;
    return u.toString();
  })();
  let owner: ReturnType<typeof createDb>;
  let gw: Gateway;
  let cleanId = "";
  let quarantinedId = "";

  beforeAll(async () => {
    const admin = new pg.Client({ connectionString: adminUrl });
    await admin.connect();
    await admin.query(`CREATE DATABASE ${name}`);
    await admin.end();
    execFileSync("pnpm", ["--filter", "@mcpgw/shared", "db:setup"], {
      env: { ...process.env, DATABASE_URL: ownerUrl, APP_DB_PASSWORD: synthSecret("api") },
      stdio: "pipe",
    });
    owner = createDb(ownerUrl);
    await seedFakes(owner.db);
    const [key] = await owner.db
      .insert(schema.agentKeys)
      .values({ label: "t13", role: "support", tokenHash: randomBytes(8).toString("hex") })
      .returning();
    const { policy, sha } = loadPolicy(POLICY_PATH);
    gw = await createGateway({
      db: owner.db,
      policy,
      policySha: sha,
      upstreams: createUpstreams(owner.db),
      hmacKey: randomBytes(16).toString("hex"),
    });
    const call = (id: string) =>
      gw.handleCall({
        agentKeyId: key?.id ?? "",
        role: "support",
        tool: "tickets_get",
        args: { id },
      });
    const clean = await call("T-100");
    const quarantined = await call("T-102");
    expect(clean.status).toBe("completed");
    expect(quarantined.status).toBe("quarantined");
    const rows = await owner.db.select().from(schema.toolResults);
    cleanId = rows.find((r) => !r.quarantined)?.id ?? "";
    quarantinedId = rows.find((r) => r.quarantined)?.id ?? "";
  }, TIMEOUT);

  afterAll(async () => {
    await gw.close();
    await owner.pool.end();
    const admin = new pg.Client({ connectionString: adminUrl });
    await admin.connect();
    await admin.query(`DROP DATABASE ${name} WITH (FORCE)`);
    await admin.end();
  }, TIMEOUT);

  it(
    "renders placeholders, counts, fingerprint and audit link, with no planted raw value",
    async () => {
      const detail = await getRedaction(owner.db, cleanId);
      expect(detail).not.toBeNull();
      const html = renderToStaticMarkup(<RedactionDetailView result={detail!} />);
      expect(html).toContain("[EMAIL_1]");
      expect(html).toContain("Undetected ones can remain");
      expect(detail?.counts).toMatchObject({ email: 1 });
      expect(detail?.outputFp).toMatch(/^[0-9a-f]{64}$/);
      expect(html).toContain(detail?.outputFp);
      expect(html).toContain(`/audit?event=${detail?.auditSeq}`);
      for (const raw of PLANTED) expect(html).not.toContain(raw);
    },
    TIMEOUT,
  );

  it(
    "shows the quarantined result as critical with its signal ids",
    async () => {
      const detail = await getRedaction(owner.db, quarantinedId);
      expect(detail?.signalIds.length).toBeGreaterThan(0);
      const html = renderToStaticMarkup(<RedactionDetailView result={detail!} />);
      expect(html).toContain("Quarantined");
      expect(html).toContain("text-critical-fg");
      for (const id of detail?.signalIds ?? []) expect(html).toContain(id);
      expect(html).not.toMatch(INJECTION);
    },
    TIMEOUT,
  );

  it(
    "lists both results newest first without raw values",
    async () => {
      const rows = await listRedactions(owner.db);
      expect(rows.map((r) => r.id)).toEqual([quarantinedId, cleanId]);
      const html = renderToStaticMarkup(<RedactionList rows={rows} />);
      expect(html).toContain("Clean");
      expect(html).toContain("Quarantined");
      for (const raw of PLANTED) expect(html).not.toContain(raw);
    },
    TIMEOUT,
  );
});
