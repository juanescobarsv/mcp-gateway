"use client";

import { PageBody, PageHeader } from "@/components/ui/page-header";
import { buttonClass, ErrorState } from "@/components/ui/states";
import { THEME_INIT_SCRIPT } from "@/components/shell/theme";
import "./globals.css";

export default function GlobalError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <html lang="en" suppressHydrationWarning className="h-full antialiased">
      <head>
        <title>Error · MCP Gateway</title>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body className="min-h-full bg-bg text-fg">
        <PageBody>
          <PageHeader title="Error" meta="The app failed to load" />
          <ErrorState
            title="Something went wrong"
            action={
              <button type="button" onClick={() => retry()} className={buttonClass("primary")}>
                Try again
              </button>
            }
          >
            Retry, or reload the page.
          </ErrorState>
        </PageBody>
      </body>
    </html>
  );
}
