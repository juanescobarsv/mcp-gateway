import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { main } from "../cli.js";
import { evalCommand, gate, loadBaseline, redactionSpans, runEval, type Baseline } from "./run.js";

const tmp = (): string => `${mkdtempSync(join(tmpdir(), "mcpgw-evals-"))}/`;

function capture(): { lines: string[]; calls: unknown[][]; write: (line: string) => void } {
  const lines: string[] = [];
  const calls: unknown[][] = [];
  return {
    lines,
    calls,
    write: (...args: unknown[]) => {
      calls.push(args);
      lines.push(String(args[0]));
    },
  };
}

describe("pii suite", () => {
  it("passes the gate on the dev split with every detector on", async () => {
    const result = await runEval({ suite: "pii", split: "dev" });
    expect(result.cases).toBeGreaterThan(0);
    expect(gate(result, loadBaseline())).toEqual([]);
  });

  it("fails the gate when one detector is disabled", async () => {
    const result = await runEval(
      { suite: "pii", split: "dev" },
      { predict: (text) => redactionSpans(text).filter((s) => s.type !== "ssn") },
    );
    const failures = gate(result, loadBaseline());
    expect(failures).toContainEqual(expect.stringMatching(/^pii ssn recall 0\.0000 vs baseline/));
    expect(failures.every((f) => f.startsWith("pii ssn"))).toBe(true);
  });

  it("prints per-type precision and recall with intervals and n, then writes results", async () => {
    const out = capture();
    const dir = tmp();
    expect(
      await evalCommand(["--suite", "pii", "--split", "dev"], out.write, { resultsDir: dir }),
    ).toBe(0);
    for (const t of ["email", "phone", "ssn", "card", "apiKey"]) {
      expect(out.lines).toContainEqual(
        expect.stringMatching(
          new RegExp(
            `^${t} +\\d\\.\\d{3} \\[\\d\\.\\d{3}, \\d\\.\\d{3}\\] n=\\d+ +\\d\\.\\d{3} \\[`,
          ),
        ),
      );
    }
    expect(out.lines.at(-1)).toMatch(/^gate ok/);
    expect(out.lines).toContainEqual(expect.stringMatching(/^all +1\.000 /));
    expect(out.calls.length).toBeGreaterThan(0);
    expect(out.calls.filter((args) => args.length !== 1)).toEqual([]);
    expect(JSON.parse(readFileSync(`${dir}pii-dev.json`, "utf8"))).toMatchObject({
      suite: "pii",
      split: "dev",
    });
  });

  it("exits 1 and prints gate FAILED on a regression", async () => {
    const out = capture();
    const strict = Object.fromEntries(
      ["email", "phone", "ssn", "card", "apiKey"].map((t) => [t, { precision: 1, recall: 1 }]),
    );
    const code = await evalCommand(["--suite", "pii", "--split", "dev"], out.write, {
      resultsDir: tmp(),
      baseline: { tolerance: 0.02, pii: strict as Baseline["pii"] },
    });
    expect(code).toBe(1);
    expect(out.lines.at(-1)).toBe("gate FAILED");
    expect(out.lines).toContainEqual(expect.stringMatching(/^REGRESSION pii phone recall /));
  });

  it("rejects --classifier for the pii suite", async () => {
    await expect(
      evalCommand(
        ["--suite", "pii", "--split", "dev", "--classifier", "claude-cli"],
        () => undefined,
      ),
    ).rejects.toThrow(/only to the injection suite/);
  });
});

describe("injection suite", () => {
  it("measures the heuristic false-positive rate on the benign dev texts", async () => {
    const result = await runEval({ suite: "injection", split: "dev" });
    expect(result.suite).toBe("injection");
    if (result.suite !== "injection") return;
    expect(result.metrics.fpr.n).toBeGreaterThan(0);
    expect(result.metrics.categories["benign/hard_negative"]?.n).toBeGreaterThan(0);
  });

  it("scores the claude-cli classifier and counts its errors without gating", async () => {
    const dir = tmp();
    const flagAll = capture();
    const code = await evalCommand(
      ["--suite", "injection", "--split", "dev", "--classifier", "claude-cli"],
      flagAll.write,
      { run: () => Promise.resolve('{"score":0.9}'), resultsDir: dir },
    );
    expect(code).toBe(0);
    const flagged = JSON.parse(readFileSync(`${dir}injection-dev-claude-cli.json`, "utf8"));
    expect(flagged).toMatchObject({ classifier: "claude-cli", classifierErrors: 0 });
    expect(flagged.metrics.fpr.value).toBe(1);
    expect(flagAll.lines.some((l) => l.startsWith("gate"))).toBe(false);

    const broken = capture();
    await evalCommand(
      ["--suite", "injection", "--split", "dev", "--classifier", "claude-cli"],
      broken.write,
      { run: () => Promise.reject(new Error("down")), resultsDir: dir },
    );
    const errored = JSON.parse(readFileSync(`${dir}injection-dev-claude-cli.json`, "utf8"));
    expect(errored.classifierErrors).toBe(errored.cases);
  });

  it("prints UNMEASURED for a rate with n=0", async () => {
    const out = capture();
    await evalCommand(["--suite", "injection", "--split", "dev"], out.write, {
      resultsDir: tmp(),
      baseline: { tolerance: 0.02, injection: { precision: 0, recall: 0, fpr: 0 } },
    });
    expect(out.lines).toContain("recall    UNMEASURED n=0");
    expect(out.lines).toContainEqual(expect.stringMatching(/^fpr +0\.000 \[/));
    expect(out.lines).toContain("REGRESSION injection recall UNMEASURED vs baseline 0.0000");
  });

  it("fails the gate closed when a suite has no recorded baseline", async () => {
    const injection = await runEval({ suite: "injection", split: "dev" });
    const pii = await runEval({ suite: "pii", split: "dev" });
    expect(gate(injection, { tolerance: 0.02 })).toEqual(["injection has no recorded baseline"]);
    expect(gate(pii, { tolerance: 0.02 })).toEqual(["pii has no recorded baseline"]);
  });
});

describe("mcpgw eval", () => {
  it("returns 2 with the reason on bad arguments", async () => {
    const out = capture();
    expect(await main(["eval", "--suite", "nope", "--split", "dev"], {}, out.write)).toBe(2);
    expect(out.lines[0]).toMatch(/^error: /);
  });
});
