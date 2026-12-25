import { NextResponse, type NextRequest } from "next/server";
import { clientNetwork } from "@/lib/client-network";
import { isDemo } from "@/lib/demo";
import { demoGuard } from "@/lib/demo-guard";
import { SESSION_COOKIE, sessionSecret, verifySession } from "@/lib/session";

function demoProxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const length = request.headers.get("content-length");
  const verdict = demoGuard({
    method: request.method,
    pathname,
    contentLength: length === null ? null : Number(length),
    ip: clientNetwork(
      request.headers.get("x-real-ip") ??
        request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
        "unknown",
    ),
  });
  if (!verdict.allow) {
    const isPage =
      (request.method === "GET" || request.method === "HEAD") && !pathname.startsWith("/api/");
    if (verdict.status === 404 && isPage) {
      return NextResponse.rewrite(new URL("/not-found-demo", request.url), { status: 404 });
    }
    return NextResponse.json(
      { error: verdict.error },
      {
        status: verdict.status,
        headers: verdict.retryAfter ? { "retry-after": String(verdict.retryAfter) } : {},
      },
    );
  }
  if (pathname === "/login") return NextResponse.redirect(new URL("/calls", request.url));
  return NextResponse.next();
}

export function proxy(request: NextRequest) {
  if (isDemo()) return demoProxy(request);
  if (request.nextUrl.pathname === "/login") return NextResponse.next();
  const session = verifySession(request.cookies.get(SESSION_COOKIE)?.value, sessionSecret());
  if (session) return NextResponse.next();
  if (request.nextUrl.pathname.startsWith("/api/")) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  return NextResponse.redirect(new URL("/login", request.url));
}

export const config = {
  matcher: [
    "/((?!opengraph-image$|_next/static/|_next/image$|favicon\\.ico$|robots\\.txt$|sitemap\\.xml$).*)",
  ],
};
