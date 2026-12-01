import type { HTMLAttributes, ReactNode } from "react";

export interface Column<T> {
  key: string;
  header: ReactNode;
  cell: (row: T) => ReactNode;
  /** Numbers align right and render in Geist Mono with tabular figures. */
  numeric?: boolean;
  /** Render this column's cells as row headers (`<th scope="row">`). */
  rowHeader?: boolean;
  className?: string;
}

/**
 * Dense table: 34 px rows, hairline separators, sticky-free. Scrolls horizontally inside its own box
 * (focusable, so keyboard users can scroll it) instead of widening the page. The caption is required:
 * visible or `sr-only` via `captionHidden`.
 */
export function DataTable<T>({
  columns,
  rows,
  rowKey,
  caption,
  captionHidden = true,
  rowProps,
  minWidth,
  dense = false,
}: {
  columns: readonly Column<T>[];
  rows: readonly T[];
  rowKey: (row: T) => string;
  caption: string;
  captionHidden?: boolean;
  rowProps?: (row: T) => HTMLAttributes<HTMLTableRowElement> & { "data-testid"?: string };
  minWidth?: string;
  /** Tighter horizontal cell padding (8 px instead of 12 px) for wide tables. */
  dense?: boolean;
}) {
  return (
    <div className="overflow-x-auto" tabIndex={0} role="region" aria-label={caption}>
      <table
        className="w-full border-collapse text-left text-sm"
        style={minWidth ? { minWidth } : undefined}
      >
        <caption className={captionHidden ? "sr-only" : "px-3 py-2 text-left text-xs text-fg-2"}>
          {caption}
        </caption>
        <thead>
          <tr className="border-b border-line">
            {columns.map((c) => (
              <th
                key={c.key}
                scope="col"
                className={`h-8 ${dense ? "px-2" : "px-3"} text-xs font-medium whitespace-nowrap text-fg-2 ${c.numeric ? "text-right" : ""}`}
              >
                {c.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const extra = rowProps?.(row) ?? {};
            return (
              <tr
                key={rowKey(row)}
                {...extra}
                className={`h-[34px] border-b border-line last:border-b-0 ${extra.className ?? ""}`}
              >
                {columns.map((c) => {
                  const cls = `${dense ? "px-2" : "px-3"} py-1.5 ${c.numeric ? "text-right font-mono tabular-nums" : ""} ${c.className ?? ""}`;
                  return c.rowHeader ? (
                    <th key={c.key} scope="row" className={`${cls} font-normal`}>
                      {c.cell(row)}
                    </th>
                  ) : (
                    <td key={c.key} className={cls}>
                      {c.cell(row)}
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
