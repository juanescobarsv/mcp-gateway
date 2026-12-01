import { createHmac, timingSafeEqual } from "node:crypto";
import { readEnv, WebEnvSchema } from "@mcpgw/shared";
import { z } from "zod";

export const SESSION_COOKIE = "mcpgw_session";
export const SESSION_TTL_SECONDS = 12 * 60 * 60;

export const SessionSchema = z.object({
  sub: z.string().min(1),
  email: z.string().min(1),
  role: z.enum(["approver", "viewer"]),
  exp: z.number().int(),
});
export type Session = z.infer<typeof SessionSchema>;

export const sessionSecret = (): string => readEnv(WebEnvSchema).SESSION_SECRET;

const mac = (body: string, secret: string) =>
  createHmac("sha256", secret).update(body).digest("base64url");

export function signSession(
  operator: Omit<Session, "exp">,
  secret: string,
  nowMs: number = Date.now(),
): string {
  const exp = Math.floor(nowMs / 1000) + SESSION_TTL_SECONDS;
  const body = Buffer.from(JSON.stringify({ ...operator, exp })).toString("base64url");
  return `${body}.${mac(body, secret)}`;
}

export function verifySession(
  token: string | undefined,
  secret: string,
  nowMs: number = Date.now(),
): Session | null {
  const [body, tag, extra] = (token ?? "").split(".");
  if (!body || !tag || extra !== undefined) return null;
  const expected = Buffer.from(mac(body, secret));
  const actual = Buffer.from(tag);
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;
  let json: unknown;
  try {
    json = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  const parsed = SessionSchema.safeParse(json);
  if (!parsed.success || parsed.data.exp * 1000 <= nowMs) return null;
  return parsed.data;
}
