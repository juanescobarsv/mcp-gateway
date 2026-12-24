"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { hashPassword, schema, verifyPassword } from "@mcpgw/shared";
import { assertWritable } from "./demo";
import { getDb } from "./db";
import { clearHits, overLimit } from "./rate-limit";
import {
  SESSION_COOKIE,
  SESSION_TTL_SECONDS,
  SessionSchema,
  sessionSecret,
  signSession,
} from "./session";

const LoginSchema = z.object({
  email: z.string().min(1).max(254),
  password: z.string().min(1).max(256),
});

const LOGIN_ATTEMPTS_PER_MINUTE = 10;

const dummyHash = hashPassword("unknown-operator");

export interface LoginState {
  error: string | null;
}

export async function login(_prev: LoginState, form: FormData): Promise<LoginState> {
  assertWritable();
  const parsed = LoginSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { error: "Enter a valid email and password." };
  const attemptKey = `login:${parsed.data.email}`;
  if (overLimit(attemptKey, LOGIN_ATTEMPTS_PER_MINUTE) !== null) {
    return { error: "Too many attempts. Try again in a minute." };
  }
  const [operator] = await getDb()
    .select()
    .from(schema.operators)
    .where(eq(schema.operators.email, parsed.data.email))
    .limit(1);
  const ok = await verifyPassword(
    parsed.data.password,
    operator?.passwordHash ?? (await dummyHash),
  );
  if (!operator || !ok) return { error: "Email or password is incorrect." };
  clearHits(attemptKey);
  const token = signSession(
    {
      sub: operator.id,
      email: operator.email,
      role: SessionSchema.shape.role.parse(operator.role),
    },
    sessionSecret(),
  );
  (await cookies()).set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: SESSION_TTL_SECONDS,
  });
  redirect("/calls");
}

export async function logout(): Promise<void> {
  assertWritable();
  (await cookies()).delete(SESSION_COOKIE);
  redirect("/login");
}
