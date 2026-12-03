import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { DemoBanner } from "@/components/shell/demo-banner";
import { THEME_INIT_SCRIPT } from "@/components/shell/theme";
import { siteUrl } from "@/lib/site-url";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  metadataBase: siteUrl(),
  title: { default: "MCP Gateway", template: "%s · MCP Gateway" },
  description: "Governance layer between AI agents and company tools",
  openGraph: {
    title: "MCP Gateway",
    description: "Governance layer between AI agents and company tools",
    type: "website",
  },
  robots:
    process.env.PUBLIC_DEMO === "1"
      ? { index: true, follow: true }
      : { index: false, follow: false },
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body className="min-h-full bg-bg text-fg">
        <DemoBanner />
        {children}
      </body>
    </html>
  );
}
