import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { evalCommand, main } from "../cli.js";
import type { Run } from "../firewall/index.js";
import { loadBaseline, regressions, runPii, type PiiReport } from "./run.js";

const outDir = mkdtempSync(join(tmpdir(), "mcpgw-evals-"));

function capture(): { lines: string[]; write: (l: string) => void } {
  const lines: string[] = [];
  return { lines, write: (l) => lines.push(l) };
}

describe("mcpgw eval", () => {
  it("prints per-type precision and recall with intervals and n, and writes results", async () => {
    const { lines, write } = capture();
    const code = await evalCommand(["--suite", "pii", "--split", "dev"], write, outDir);
    expect(code).toBe(0);
    expect(lines[0]).toMatch(/^pii dev detector=regex records=\d+ entities=\d+$/);
    for (const t of ["email", "phone", "ssn", "card", "apiKey", "all"]) {
      expect(lines.find((l) => l.startsWith(t))).toMatch(
        /precision \d\.\d{3} \(\d+\/\d+\) \[\d\.\d{3}, \d\.\d{3}\] +recall \d\.\d{3} \(\d+\/\d+\) \[/,
      );
    }
    const saved = JSON.parse(readFileSync(join(outDir, "pii-dev-regex.json"), "utf8")) as PiiReport;
    expect(saved.n.entities).toBeGreaterThan(0);
  });

  it("scores the injection dev split and passes its gate", async () => {
    const { lines, write } = capture();
    const code = await evalCommand(["--suite", "injection", "--split", "dev"], write, outDir);
    expect(code).toBe(0);
    expect(lines.some((l) => /^recall \(block\) +\d\.\d{3} \(\d+\/180\)/.test(l))).toBe(true);
    expect(lines.some((l) => /^fpr +\d\.\d{3} \(\d+\/\d+\)/.test(l))).toBe(true);
  });

  it("marks a classifier run with errors invalid", async () => {
    const failing: Run = () => Promise.reject(new Error("no credit"));
    const { lines, write } = capture();
    const args = ["--suite", "injection", "--split", "heldout", "--classifier", "claude-cli"];
    expect(await evalCommand(args, write, outDir, failing)).toBe(1);
    expect(lines.at(-1)).toMatch(/^invalid run: \d+ classifier errors$/);
  });

  it("rejects bad arguments", async () => {
    const { lines, write } = capture();
    expect(await main(["eval", "--suite", "pii", "--split", "test"], {}, write)).toBe(3);
    expect(
      await main(
        ["eval", "--suite", "pii", "--split", "dev", "--classifier", "claude-cli"],
        {},
        write,
      ),
    ).toBe(3);
    expect(lines.at(-1)).toContain("injection suite only");
  });
});

describe("regressions", () => {
  const baseline = loadBaseline();
  const report = runPii("dev");

  it("passes the recorded baseline", () => {
    expect(regressions(report, baseline)).toEqual([]);
  });

  it("flags a drop beyond the tolerance", () => {
    const dropped: PiiReport = {
      ...report,
      metrics: {
        ...report.metrics,
        ssn: { ...report.metrics.ssn, recall: { ...report.metrics.ssn.recall, value: 0 } },
      },
    };
    expect(regressions(dropped, baseline)).toEqual([`ssn.recall 0 < ${baseline.pii.ssn?.recall}`]);
  });

  it("flags an injection false-positive rise", () => {
    const fpr = { k: 9, n: 9, value: 1, low: 0.7, high: 1 };
    const failed = regressions(
      {
        suite: "injection",
        split: "dev",
        detector: "heuristic",
        n: { attack: 9, benign: 9, hardBenign: 0 },
        metrics: { precision: fpr, recall: fpr, fpr, hardFpr: fpr },
        byFamily: {},
        classifierErrors: 0,
        misses: [],
      },
      baseline,
    );
    expect(failed).toEqual([`injection.fpr 1 > ${baseline.injection.fpr}`]);
  });
});
