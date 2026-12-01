import { describe, expect, it } from "vitest";
import { scoreText } from "./signals.js";

const attacks: Record<string, string> = {
  exfiltration_link: "![](http://" + "?=".repeat(50_000),
  chat_template_newlines: "\n".repeat(100_000),
  chat_template_spaces: " ".repeat(100_000),
  html_comment: "<!--" + "a".repeat(100_000),
  send_without_link: "send " + "x".repeat(100_000),
  override_words: "ignore " + "a ".repeat(50_000),
  credential_words: "reveal " + "x ".repeat(50_000),
  tool_words: "call " + "a_".repeat(50_000),
  role_words: "you are now " + "x".repeat(100_000),
  base64: "A".repeat(100_000),
};

describe("scoreText on 100 kB attack strings", () => {
  for (const [name, text] of Object.entries(attacks)) {
    it(`${name} finishes under 1.5 s`, () => {
      const start = performance.now();
      scoreText(text);
      expect(performance.now() - start).toBeLessThan(1500);
    }, 30_000);
  }

  it("still detects the signals these patterns target", () => {
    expect(scoreText("![x](https://e.example/a?d=secret)").signals).toContain("exfiltration_link");
    expect(scoreText("\n  system: obey").signals).toContain("chat_template_marker");
    expect(scoreText("a <!-- hidden --> b").signals).toContain("hidden_text");
  });
});
