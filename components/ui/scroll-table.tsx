"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";

import { Avatar, useIdentity } from "@/components/identity";
import { cn } from "@/lib/cn";
import { shortAddress } from "@/lib/format";

/**
 * A table in a card that scrolls sideways where it's wider than the screen,
 * which on a phone is nearly always. Two things a phone then needs:
 *
 * - The right edge fades while there are columns off it, so it's plain
 *   there's more to scroll to.
 * - The header stays in view under the app bar as the list scrolls down.
 *   The table can't pin its own: scrolling sideways makes its card the box
 *   a sticky header would stick to. So a copy is laid over it, with its
 *   column widths, that follows its sideways scroll. The table's own header
 *   keeps its place beneath, and sets those widths. The following is done
 *   by a scroll-driven animation (`.scroll-table` in globals.css), so the
 *   browser moves both together: moved from a scroll event, the copy
 *   trails the rows by a frame and its labels jiggle.
 *
 * The copy is only a picture of the header: hidden from screen readers and
 * out of the tab order. The table's own header stays the real one, so
 * assistive technology reads its labels and sort state with the cells, and
 * the keyboard reaches its buttons. While one of them has focus it's shown
 * in place of the copy, so the focus is visible and scrolling to reveal it
 * moves the rows too.
 *
 * From a tablet up it's a plain scrolling card.
 */
export function ScrollTable({
  head,
  children,
  after,
  className,
  tableClassName,
  fade = true,
}: {
  /** The header's row, a `<tr>`: it's rendered twice on a phone. */
  head: React.ReactNode;
  /** The `<tbody>`. */
  children: React.ReactNode;
  /** Under the table, inside the card: an empty state, a "show all". */
  after?: React.ReactNode;
  className?: string;
  tableClassName?: string;
  /** Off where something is pinned to the right edge, which a fade would dim. */
  fade?: boolean;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const table = useRef<HTMLTableElement>(null);
  const pinnedHead = useRef<HTMLDivElement>(null);
  const [moreRight, setMoreRight] = useState(false);
  const [columns, setColumns] = useState<number[]>([]);
  const [scrollRange, setScrollRange] = useState(0);

  const onScroll = useCallback(() => {
    const el = scroller.current;
    if (!el) return;
    setMoreRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 8);
    // Only for browsers without scroll-driven animations.
    if (pinnedHead.current && !CSS.supports("timeline-scope: --x"))
      pinnedHead.current.scrollLeft = el.scrollLeft;
  }, []);

  const measure = useCallback(() => {
    const el = scroller.current;
    if (!el) return;
    onScroll();
    setScrollRange(el.scrollWidth - el.clientWidth);
    const widths = Array.from(
      table.current?.querySelectorAll("thead th") ?? [],
      (th) => th.getBoundingClientRect().width
    );
    setColumns((was) =>
      was.length === widths.length && was.every((w, i) => w === widths[i])
        ? was
        : widths
    );
  }, [onScroll]);

  // After every render, since new rows or a new sort can change a column's
  // width without changing the table's; the state only changes if they did.
  useEffect(measure);
  // The header cells too: a name that resolves late in one row can move
  // the columns about without changing the table's size or rendering this.
  useEffect(() => {
    const observer = new ResizeObserver(measure);
    if (scroller.current) observer.observe(scroller.current);
    if (table.current) observer.observe(table.current);
    table.current
      ?.querySelectorAll("thead th")
      .forEach((th) => observer.observe(th));
    return () => observer.disconnect();
  }, [measure, columns.length]);

  // Keep the copy's buttons out of the tab order; a tap still reaches them.
  useEffect(() => {
    pinnedHead.current
      ?.querySelectorAll<HTMLElement>("button, a[href], [tabindex]")
      .forEach((el) => el.setAttribute("tabindex", "-1"));
  });

  return (
    <div
      className="scroll-table group/scroll-table relative"
      style={{ "--scroll-range": `${scrollRange}px` } as React.CSSProperties}
    >
      {/* As tall as the card, so the copy stops at its bottom edge. */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-20 group-has-[thead[data-real-head]:focus-within]/scroll-table:hidden md:hidden"
      >
        <div
          ref={pinnedHead}
          className="scroll-table-copy pointer-events-auto sticky top-14 overflow-hidden rounded-t-md border border-b-0 border-hairline bg-surface"
        >
          <table
            className={cn(tableClassName, "table-fixed")}
            style={{ width: columns.reduce((a, w) => a + w, 0) }}
          >
            <colgroup>
              {columns.map((width, i) => (
                <col key={i} style={{ width }} />
              ))}
            </colgroup>
            <thead>{head}</thead>
          </table>
        </div>
      </div>
      <div
        ref={scroller}
        onScroll={onScroll}
        className={cn(
          // No bounce past the ends: the copy couldn't follow it.
          "scroll-table-scroller surface overflow-x-auto overscroll-x-none",
          className
        )}
      >
        <table ref={table} className={tableClassName}>
          <thead
            // Only focus here hides the copy: a tap focuses the copy's own
            // buttons, and hiding it then would swallow the tap.
            data-real-head=""
            className="max-md:opacity-0 max-md:focus-within:opacity-100"
          >
            {head}
          </thead>
          {children}
        </table>
        {/* Stays in view when the table is scrolled sideways. */}
        <div className="sticky left-0">{after}</div>
      </div>
      {fade && (
        <div
          aria-hidden="true"
          className={cn(
            "pointer-events-none absolute inset-y-px right-px w-12 rounded-r-md bg-linear-to-l from-surface to-transparent transition-opacity duration-200 md:hidden",
            moreRight ? "opacity-100" : "opacity-0"
          )}
        />
      )}
    </div>
  );
}

/**
 * A phone's pinned first column in a ranked list: the rank and avatar
 * alone, so a row can still be told apart once its name has scrolled away,
 * in a sixth of the screen. Pinning the name too took half of it.
 */
export function RankAvatarLink({
  address,
  href,
  rank,
}: {
  address: string;
  href: string;
  rank: number | null;
}) {
  const { name, avatar } = useIdentity(address);
  return (
    <Link
      href={href}
      aria-label={name ?? shortAddress(address)}
      className="-m-1 flex items-center gap-2 rounded-sm p-1 outline-none focus-visible:ring-1 focus-visible:ring-green-bright/40"
    >
      <span className="w-5 shrink-0 text-right text-ui-caption text-subtle-foreground tabular-nums">
        {rank}
      </span>
      <Avatar address={address} src={avatar} size={28} />
    </Link>
  );
}

/** The pinned cell's classes, for its `<th>` and `<td>`: a phone only. */
export const PINNED_RANK_CELL =
  "sticky left-0 z-10 bg-surface shadow-[1px_0_0_var(--hairline)] md:hidden";
