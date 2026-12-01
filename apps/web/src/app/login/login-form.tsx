"use client";

import { useActionState } from "react";
import { login, type LoginState } from "@/lib/actions";
import { buttonClass, ErrorState } from "@/components/ui/states";

const initial: LoginState = { error: null };
const FIELD =
  "min-h-11 rounded-control border border-line-strong bg-bg px-3 text-sm text-fg md:min-h-8";

export function LoginForm() {
  const [state, action, pending] = useActionState(login, initial);
  return (
    <form action={action} className="flex flex-col gap-3">
      {state.error ? <ErrorState title="Sign-in failed">{state.error}</ErrorState> : null}
      <label className="flex flex-col gap-1 text-xs text-fg-2">
        Email
        <input name="email" type="email" autoComplete="username" required className={FIELD} />
      </label>
      <label className="flex flex-col gap-1 text-xs text-fg-2">
        Password
        <input
          name="password"
          type="password"
          autoComplete="current-password"
          required
          className={FIELD}
        />
      </label>
      <button type="submit" disabled={pending} className={buttonClass("primary")}>
        {pending ? "Signing in" : "Sign in"}
      </button>
    </form>
  );
}
