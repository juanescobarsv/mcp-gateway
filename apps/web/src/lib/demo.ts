import type { Session } from "./session";

export const DEMO_ERROR = "demo_read_only";
export const DEMO_BANNER = "Public demo: read-only, recorded data";

export const isDemo = (env: Record<string, string | undefined> = process.env): boolean =>
  env.PUBLIC_DEMO === "1";

export class DemoReadOnlyError extends Error {
  constructor() {
    super(DEMO_ERROR);
    this.name = "DemoReadOnlyError";
  }
}

/** Defense in depth for server actions; the proxy already refuses every non-GET in demo mode. */
export function assertWritable(): void {
  if (isDemo()) throw new DemoReadOnlyError();
}

export const DEMO_SESSION: Session = {
  sub: "demo-viewer",
  email: "viewer@demo.invalid",
  role: "viewer",
  exp: Number.MAX_SAFE_INTEGER,
};
