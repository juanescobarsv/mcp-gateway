import { Suspense } from "react";
import { getSession } from "@/lib/auth";
import { logout } from "@/lib/actions";
import { isDemo } from "@/lib/demo";
import { buttonClass } from "@/components/ui/states";

async function Signed() {
  const session = await getSession();
  if (!session) return null;
  if (isDemo()) return <p className="text-xs text-fg-2">Demo visitor · read-only</p>;
  return (
    <div className="flex flex-col gap-2 text-xs">
      <p className="min-w-0 truncate text-fg-2">
        <span className="font-mono">{session.email}</span> · {session.role}
      </p>
      <form action={logout}>
        <button type="submit" className={buttonClass()}>
          Sign out
        </button>
      </form>
    </div>
  );
}

export function OperatorBadge() {
  return (
    <Suspense fallback={<p className="text-xs text-fg-3">Loading operator</p>}>
      <Signed />
    </Suspense>
  );
}
