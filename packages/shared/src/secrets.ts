import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";

export type SecretKind = "aws" | "github" | "api";

const SECRET_SHAPE: Record<SecretKind, { prefix: [string, string]; length: number }> = {
  aws: { prefix: ["AKI", "A"], length: 16 },
  github: { prefix: ["gh", "p_"], length: 36 },
  api: { prefix: ["s", "k-"], length: 32 },
};

export function synthSecret(kind: SecretKind): string {
  const { prefix, length } = SECRET_SHAPE[kind];
  return prefix.join("") + "Q7x".repeat(length).slice(0, length);
}

const KEY_LENGTH = 32;
const COST = 16384;

function derive(password: string, salt: Buffer, cost: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, KEY_LENGTH, { N: cost }, (err, key) =>
      err ? reject(err) : resolve(key),
    );
  });
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await derive(password, salt, COST);
  return `scrypt$${COST}$${salt.toString("base64")}$${key.toString("base64")}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [scheme, cost, salt, key] = stored.split("$");
  if (scheme !== "scrypt" || !cost || !salt || !key) return false;
  const expected = Buffer.from(key, "base64");
  const actual = await derive(password, Buffer.from(salt, "base64"), Number(cost));
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}
