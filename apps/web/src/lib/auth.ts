import { cookies } from "next/headers";
import { connection } from "next/server";
import { redirect } from "next/navigation";
import { SESSION_COOKIE, sessionSecret, verifySession, type Session } from "./session";

export class ForbiddenError extends Error {
  constructor() {
    super("approver role required");
    this.name = "ForbiddenError";
  }
}

export async function getSession(): Promise<Session | null> {
  await connection();
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  return verifySession(token, sessionSecret());
}

export async function requireOperator(): Promise<Session> {
  const session = await getSession();
  if (!session) redirect("/login");
  return session;
}

export async function requireApprover(): Promise<Session> {
  const session = await requireOperator();
  if (session.role !== "approver") throw new ForbiddenError();
  return session;
}
