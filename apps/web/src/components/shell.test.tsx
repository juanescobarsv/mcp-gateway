import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DataTable } from "./ui/data-table";
import { Kbd } from "./ui/kbd";
import { PageHeader } from "./ui/page-header";
import { Panel } from "./ui/panel";
import { Skeleton } from "./ui/skeleton";
import { Stat, StatGroup } from "./ui/stat";
import { buttonClass, EmptyState, ErrorState } from "./ui/states";
import { StatusPill } from "./ui/status-pill";
import { GoShortcuts } from "./shell/go-shortcuts";
import { applyThemePref, parseThemePref, THEME_STORAGE_KEY } from "./shell/theme";
import { ThemeToggle } from "./shell/theme-toggle";
import { Nav, NAV_LINKS } from "./nav";
import { StubPage } from "./stub-page";

const push = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push }),
  usePathname: () => "/policies",
}));

afterEach(() => {
  cleanup();
  delete document.documentElement.dataset.theme;
  localStorage.clear();
  push.mockClear();
});

describe("ui primitives", () => {
  it("Panel is a region named by its h2", () => {
    render(<Panel title="Recent calls">body</Panel>);
    const region = screen.getByRole("region", { name: "Recent calls" });
    expect(within(region).getByRole("heading", { level: 2 })).toHaveTextContent("Recent calls");
  });

  it("DataTable renders header, rows and numeric mono cells", () => {
    render(
      <DataTable
        caption="Calls"
        rowKey={(r: { id: string; n: number }) => r.id}
        rows={[{ id: "a", n: 7 }]}
        columns={[
          { key: "id", header: "Id", cell: (r) => r.id, rowHeader: true },
          { key: "n", header: "Count", cell: (r) => r.n, numeric: true },
        ]}
      />,
    );
    expect(screen.getByRole("columnheader", { name: "Count" })).toBeInTheDocument();
    expect(screen.getByRole("cell", { name: "7" }).className).toContain("font-mono");
    expect(screen.getByRole("rowheader", { name: "a" })).toBeInTheDocument();
  });

  it("StatusPill shows an icon and a label", () => {
    render(<StatusPill tone="good" icon="✓" label="Allowed" />);
    expect(screen.getByText("Allowed")).toBeInTheDocument();
    expect(screen.getByText("✓")).toHaveAttribute("aria-hidden", "true");
  });

  it("Stat renders its label and mono value", () => {
    render(
      <StatGroup label="Totals">
        <Stat label="Calls" value="12" testId="calls" />
      </StatGroup>,
    );
    expect(screen.getByRole("term")).toHaveTextContent("Calls");
    expect(screen.getByTestId("calls").className).toContain("font-mono");
  });

  it("Kbd, Skeleton, PageHeader and buttonClass render", () => {
    render(
      <>
        <Kbd>G</Kbd>
        <Skeleton label="Loading calls" />
        <PageHeader title="Calls" meta="live" />
      </>,
    );
    expect(screen.getByText("G").tagName).toBe("KBD");
    expect(screen.getByRole("status", { name: "Loading calls" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1, name: "Calls" })).toBeInTheDocument();
    expect(buttonClass("primary")).toContain("bg-accent");
    expect(buttonClass()).not.toContain("bg-accent");
  });

  it("EmptyState is a status and ErrorState an alert with an icon", () => {
    render(
      <>
        <EmptyState title="Nothing here">help</EmptyState>
        <ErrorState title="Sign-in failed">try again</ErrorState>
      </>,
    );
    expect(screen.getByRole("status")).toHaveTextContent("Nothing here");
    expect(screen.getByRole("alert")).toHaveTextContent("Sign-in failed");
    expect(screen.getByText("✕")).toBeInTheDocument();
  });
});

describe("shell", () => {
  it("Nav renders 5 links with kbd hints and marks the current page", () => {
    render(<Nav operator={<p>op</p>} />);
    const main = screen.getByRole("navigation", { name: "Main" });
    const links = within(main).getAllByRole("link");
    expect(links).toHaveLength(5);
    expect(NAV_LINKS).toHaveLength(5);
    for (const [i, link] of links.entries()) {
      expect(link).toHaveAttribute("aria-keyshortcuts", `g ${NAV_LINKS[i].key}`);
      expect(within(link).getAllByText(/^[A-Z]$/)).toHaveLength(2);
    }
    expect(within(main).getByRole("link", { name: /Policies/ })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(within(main).getByRole("link", { name: /Calls/ })).not.toHaveAttribute("aria-current");
  });

  it("go shortcuts navigate on g then a key, and ignore the key alone", () => {
    render(<GoShortcuts links={NAV_LINKS} />);
    fireEvent.keyDown(window, { key: "a" });
    expect(push).not.toHaveBeenCalled();
    fireEvent.keyDown(window, { key: "g" });
    fireEvent.keyDown(window, { key: "a" });
    expect(push).toHaveBeenCalledWith("/approvals");
  });

  it("theme toggle pins and clears the theme", () => {
    render(<ThemeToggle />);
    fireEvent.click(screen.getByRole("button", { name: /Light/ }));
    expect(document.documentElement.dataset.theme).toBe("light");
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe("light");
    applyThemePref("system");
    expect(parseThemePref(document.documentElement.dataset.theme)).toBe("system");
  });

  it("stub page shows the Sample data label and a designed empty state", () => {
    render(
      <StubPage title="Calls" meta="m" empty="No calls yet">
        help
      </StubPage>,
    );
    expect(screen.getByText("Sample data")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("No calls yet");
  });
});
