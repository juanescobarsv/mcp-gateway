import { readFileSync } from "node:fs";
import { join } from "node:path";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { OG_COLORS } from "@/lib/og-tokens";
import GlobalError from "@/app/global-error";
import ErrorBoundary from "@/app/(app)/error";
import NotFound from "@/app/not-found";
import { metadata } from "@/app/layout";

vi.mock("next/font/google", () => ({
  Geist: () => ({ variable: "f1" }),
  Geist_Mono: () => ({ variable: "f2" }),
}));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

afterEach(cleanup);

describe("not-found", () => {
  it("names the problem, has one h1 and a way back to /calls", () => {
    render(<NotFound />);
    expect(screen.getByRole("heading", { level: 1, name: "Page not found" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to calls" })).toHaveAttribute("href", "/calls");
    expect(screen.getByRole("main")).toBeInTheDocument();
  });
});

describe("error boundaries", () => {
  it("segment boundary shows fixed copy, never the raw message, and retries", () => {
    const retry = vi.fn();
    render(<ErrorBoundary error={new Error("db password leaked")} retry={retry} />);
    expect(screen.getByRole("alert")).toHaveTextContent("Something went wrong");
    expect(screen.queryByText(/db password leaked/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it("global boundary shows fixed copy and retries", () => {
    const retry = vi.fn();
    render(<GlobalError error={new Error("boom detail")} retry={retry} />, {
      container: document.documentElement,
    });
    expect(screen.getByRole("alert")).toHaveTextContent("Something went wrong");
    expect(screen.queryByText(/boom detail/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(retry).toHaveBeenCalledTimes(1);
  });
});

describe("metadata and og tokens", () => {
  it("sets a title template, description and openGraph block", () => {
    expect(metadata.title).toEqual({ default: "MCP Gateway", template: "%s · MCP Gateway" });
    expect(metadata.openGraph).toMatchObject({ title: "MCP Gateway", type: "website" });
    expect(metadata.robots).toEqual({ index: false, follow: false });
  });

  it("og colors equal the dark tokens in tokens.css", () => {
    const css = readFileSync(join(__dirname, "../../app/tokens.css"), "utf8");
    const start = css.indexOf(':root, [data-theme="dark"] {');
    const dark = css.slice(start, css.indexOf("}", start));
    for (const [key, value] of Object.entries(OG_COLORS)) {
      expect(dark, key).toContain(`--${key}: ${value}`);
    }
    expect(Object.keys(OG_COLORS).length).toBeGreaterThan(2);
  });
});
