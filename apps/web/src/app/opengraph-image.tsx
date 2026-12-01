import { ImageResponse } from "next/og";
import { OG_COLORS as c } from "@/lib/og-tokens";

export const alt = "MCP Gateway: policy, approval, redaction and audit for agent tool calls";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

const STEPS = ["Policy", "Approval", "Redaction", "Quarantine", "Audit"];

export default function Image() {
  return new ImageResponse(
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        justifyContent: "center",
        gap: 32,
        padding: 80,
        background: c.bg,
        color: c.text,
      }}
    >
      <div style={{ display: "flex", fontSize: 72, fontWeight: 700 }}>MCP Gateway</div>
      <div style={{ display: "flex", fontSize: 32, color: c["text-2"] }}>
        Governance layer between AI agents and company tools
      </div>
      <div style={{ display: "flex", gap: 16 }}>
        {STEPS.map((s) => (
          <div
            key={s}
            style={{
              display: "flex",
              padding: "10px 20px",
              fontSize: 26,
              background: c.surface,
              border: `2px solid ${c.border}`,
              borderRadius: 8,
              color: c.accent,
            }}
          >
            {s}
          </div>
        ))}
      </div>
    </div>,
    size,
  );
}
