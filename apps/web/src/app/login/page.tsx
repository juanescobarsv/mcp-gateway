import type { Metadata } from "next";

import { redirect } from "next/navigation";
import { isDemo } from "@/lib/demo";
import { Panel } from "@/components/ui/panel";
import { APP_NAME } from "@/lib/version";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Sign in" };

export default function LoginPage() {
  if (isDemo()) redirect("/calls");
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-sm flex-col justify-center gap-4 px-4">
      <h1 className="text-stat font-semibold tracking-tight">{APP_NAME}</h1>
      <Panel title="Operator sign-in" meta="12 h session">
        <LoginForm />
      </Panel>
    </main>
  );
}
