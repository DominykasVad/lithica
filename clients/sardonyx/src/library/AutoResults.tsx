import { useQueries } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useWindowVirtualizer } from "@tanstack/react-virtual";
import { ArrowUp } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Section } from "@/app/sections";
import { Button } from "@/components/ui/button";
import type { SortOption, SortState, SortValue } from "@/search/sort";
import {
  LorebookRow,
  LorebookRowPlaceholder,
  LorebookSpacerRow,
  LorebookTable,
} from "./LorebookTable";
import { useTileLayout } from "./layout";
import { PostTile, TilePlaceholder } from "./PostTile";
import type { PerPage } from "./perPage";
import { BATCH, fetchPosts, type Post } from "./posts";
import { Failed, NoResults, ResultsBar } from "./ResultsBar";
import { librarySearch } from "./search";
import type { TileSize } from "./tileSize";

const PLACEHOLDERS = 12;
// how long scrolling rests before the position is written into the URL
const SETTLE_MS = 300;
// how long it rests before the batches in view are asked for: a drag
// across the list asks only for where it stops
const ASK_MS = 150;
// batches asked beyond those in view, each way
const AHEAD = 1;

function documentTop(el: HTMLElement | null): number {
  if (!el) {
    return 0;
  }
  const rect = el.getBoundingClientRect();
  if (rect.width > 0 || rect.height > 0) {
    return Math.round(rect.top + window.scrollY);
  }
  let top = 0;
  let node: HTMLElement | null = el;
  while (node) {
    top += node.offsetTop;
    node = node.offsetParent as HTMLElement | null;
  }
  return top;
}

/**
 * The results as one long list, loaded a batch at a time as it is
 * scrolled. Every row of the search has its place from the start (the
 * total is known with the first batch), so a batch that arrives above
 * what is shown moves nothing; only the rows in view are drawn.
 *
 * Each batch is its own query, by its offset: a jump far down asks for
 * the batches there, not for those in between. Rows of a batch not here
 * yet are placeholders.
 *
 * `at` opens the list there. Scrolling writes the first result in view
 * back into the URL without a history entry: back goes to the search
 * before, not to where this one was scrolled.
 */
export function AutoResults({
  section,
  q,
  apiQuery,
  others,
  at,
  returnTo = null,
  fields,
  onPerPage,
  sort,
  onSort,
  sortOptions,
  tileSize,
  onTileSize,
}: {
  section: Section;
  q: string;
  apiQuery: string;
  others: readonly Section[];
  at: number;
  returnTo?: number | null;
  fields: string;
  onPerPage(next: PerPage): void;
  sort: SortState;
  onSort(next: SortValue): void;
  sortOptions?: readonly SortOption[];
  tileSize?: TileSize;
  onTileSize?(next: TileSize): void;
}) {
  const navigate = useNavigate();
  const measureRef = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const tbody = useRef<HTMLTableSectionElement>(null);
  const dense = true;
  const layout = useTileLayout(measureRef, section.kind, tileSize ?? "large");
  const isTable = layout.mode === "table";
  const { columns, gap, rowHeight } = layout;

  // loading starts with the batch that holds `at` when the list opens
  const [start] = useState(() => Math.floor(at / BATCH));
  const [asked, setAsked] = useState<number[]>(() => [start]);

  const batches = useQueries({
    queries: asked.map((batch) => ({
      queryKey: ["posts", "auto", section.to, apiQuery, fields, batch * BATCH],
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        fetchPosts(apiQuery, batch * BATCH, BATCH, fields, signal),
      // scrolling back to a batch shows it as it was, without asking again
      staleTime: 60_000,
    })),
  });

  // the total of the newest answer: posts added or removed meanwhile
  // resize the list. Kept while the batches asked are all on their way.
  const known = useRef<{ total: number; updatedAt: number } | null>(null);
  for (const batch of batches) {
    const total = batch.data?.total;
    if (
      total !== undefined &&
      batch.dataUpdatedAt > (known.current?.updatedAt ?? Number.NEGATIVE_INFINITY)
    ) {
      known.current = { total, updatedAt: batch.dataUpdatedAt };
    }
  }
  const total = known.current?.total ?? null;

  const byIndex = useMemo(() => {
    const found = new Map<number, Post>();
    for (const [k, batch] of batches.entries()) {
      const offset = (asked[k] ?? 0) * BATCH;
      for (const [i, post] of (batch.data?.results ?? []).entries()) {
        found.set(offset + i, post);
      }
    }
    return found;
  }, [batches, asked]);

  const rows = total ? Math.ceil(total / columns) : 0;
  const pending = total === null && batches.every((batch) => batch.isPending);

  // Measure the document offset of the list body (for tables, `tbody` below
  // `thead`, since `offsetTop` inside a table counts only from the table).
  const [scrollMargin, setScrollMargin] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-measure when layout or table visibility changes
  useLayoutEffect(() => {
    const el = isTable ? tbody.current : list.current;
    if (!el) {
      return;
    }
    const measure = () => {
      const top = documentTop(el);
      setScrollMargin((current) => (current === top ? current : top));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    const main = measureRef.current?.closest("main");
    if (main) {
      observer.observe(main);
    }
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [isTable, total, pending, layout.viewport, layout.gridWidth, layout.rowHeight]);

  const virtualizer = useWindowVirtualizer({
    count: rows,
    estimateSize: () => rowHeight,
    overscan: 2,
    scrollMargin,
  });

  const items = virtualizer.getVirtualItems();
  const scrolled = Math.max(0, (virtualizer.scrollOffset ?? 0) - scrollMargin);
  const firstVisible =
    rows > 0
      ? Math.min(rows - 1, Math.floor((scrolled + 0.5) / rowHeight)) * columns
      : 0;
  const viewHeight = virtualizer.scrollRect?.height ?? window.innerHeight;
  const lastVisible =
    rows > 0
      ? (Math.min(rows - 1, Math.floor((scrolled + viewHeight) / rowHeight)) + 1) *
          columns -
        1
      : 0;

  // `at` as last written here, or opened; another one is scrolled to
  const written = useRef<number | null>(null);
  // where a scroll to `at` is going, until the window is there: what is in
  // view before then is not where the list is
  const heading = useRef<number | null>(null);
  const scrollOffset = virtualizer.scrollOffset ?? 0;
  if (heading.current !== null && Math.abs(scrollOffset - heading.current) < 1) {
    heading.current = null;
  }

  // Track the layout and anchor post across tile size changes and window resizes.
  const prevLayout = useRef({ columns, rowHeight });
  const anchor = useRef(at);
  const layoutChanged =
    prevLayout.current.columns !== columns ||
    prevLayout.current.rowHeight !== rowHeight;

  useEffect(() => {
    if (layoutChanged) {
      return;
    }
    if (written.current === null) {
      anchor.current = at;
    } else if (heading.current === null) {
      anchor.current = firstVisible;
    }
  }, [at, firstVisible, layoutChanged]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: re-measure and keep the first visible post in view when the layout changes
  useLayoutEffect(() => {
    const prev = prevLayout.current;
    if (prev.columns === columns && prev.rowHeight === rowHeight) {
      return;
    }
    prevLayout.current = { columns, rowHeight };
    virtualizer.measure();
    if (!rows || total === null || written.current === null) {
      return;
    }
    const targetPost = Math.min(anchor.current, total - 1);
    if (targetPost <= 0) {
      return;
    }
    const newRow = Math.floor(targetPost / columns);
    const targetOffset = scrollMargin + newRow * rowHeight;
    if (Math.abs(targetOffset - window.scrollY) < 1) {
      return;
    }
    heading.current = targetOffset;
    virtualizer.scrollToIndex(newRow, { align: "start" });
    heading.current = virtualizer.scrollElement?.scrollY ?? targetOffset;
  }, [virtualizer, rowHeight, columns]);

  const forceScroll = useRef(returnTo !== null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: scrolls once per new `at`
  useEffect(() => {
    if (!rows || total === null || at === written.current) {
      return;
    }
    written.current = at;
    anchor.current = at;
    const row = Math.floor(Math.min(at, total - 1) / columns);
    const target = at > 0 ? scrollMargin + row * rowHeight : 0;
    const mustScroll = forceScroll.current;
    if (!mustScroll && Math.abs(target - scrollOffset) < 1) {
      return;
    }
    heading.current = target;
    // after the router has set the window's scroll for the new page (to
    // the top, or where it was), which it does once the page is drawn
    let done = false;
    const timer = setTimeout(() => {
      done = true;
      forceScroll.current = false;
      if (at === 0) {
        window.scrollTo({ top: 0 });
      } else {
        virtualizer.scrollToIndex(row, { align: "start" });
      }
      // where the window went is where the list was going: the target
      // above came from the render that had the first batch, which may
      // still have measured the list below the placeholders it replaces
      heading.current = virtualizer.scrollElement?.scrollY ?? target;
    });
    return () => {
      clearTimeout(timer);
      if (!done) {
        // not scrolled: the next run of this effect is to do it
        written.current = null;
        heading.current = null;
      }
    };
  }, [at, rows]);

  // the batches the rows in the window need, and one more each way, once
  // scrolling rests and the list is where it is going
  const lastBatch = total ? Math.ceil(total / BATCH) - 1 : 0;
  const firstInView = Math.floor(firstVisible / BATCH);
  const lastInView = Math.floor(lastVisible / BATCH);
  const from = Math.max(0, firstInView - AHEAD);
  const to = Math.min(lastBatch, lastInView + AHEAD);
  useEffect(() => {
    if (!total) {
      return;
    }
    const timer = setTimeout(() => {
      if (written.current === null || heading.current !== null) {
        return;
      }
      const next = Array.from(
        { length: Math.max(0, to - from + 1) },
        (_, i) => from + i,
      );
      setAsked((current) =>
        current.length === next.length && current.every((one, i) => one === next[i])
          ? current
          : next,
      );
    }, ASK_MS);
    return () => clearTimeout(timer);
  }, [total, from, to]);

  useEffect(() => {
    if (
      !total ||
      written.current === null ||
      heading.current !== null ||
      firstVisible === written.current
    ) {
      return;
    }
    const timer = setTimeout(() => {
      written.current = firstVisible;
      navigate({
        to: section.to,
        search: librarySearch(q, firstVisible),
        replace: true,
        resetScroll: false,
      });
    }, SETTLE_MS);
    return () => clearTimeout(timer);
  }, [firstVisible, total, section.to, q, navigate]);

  // a batch in view that could not be loaded; the rows of the others stay
  const failed = batches.filter(
    (batch, k) =>
      batch.isError &&
      (total === null ||
        ((asked[k] ?? 0) >= firstInView && (asked[k] ?? 0) <= lastInView)),
  );
  const firstItem = items[0];
  const lastItem = items[items.length - 1];
  const topSpacer = firstItem ? Math.max(0, firstItem.start - scrollMargin) : 0;
  const bottomSpacer = lastItem
    ? Math.max(0, rows * rowHeight - (lastItem.end - scrollMargin))
    : rows * rowHeight;

  return (
    <>
      <ResultsBar
        total={total}
        perPage="auto"
        onPerPage={onPerPage}
        q={q}
        others={others}
        dense={dense}
        sort={sort}
        onSort={onSort}
        sortOptions={sortOptions}
        tileSize={tileSize}
        onTileSize={onTileSize}
      />
      <div ref={measureRef} className="w-full">
        {total === 0 ? <NoResults q={q} /> : null}
        {isTable ? (
          pending || (total !== null && total > 0) ? (
            <LorebookTable
              tbodyRef={tbody}
              testId="auto-list"
              rowCount={total !== null ? total + 1 : undefined}
            >
              {pending ? (
                Array.from({ length: PLACEHOLDERS }, (_, i) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: placeholders have nothing else
                  <LorebookRowPlaceholder key={i} rowHeight={rowHeight} />
                ))
              ) : (
                <>
                  <LorebookSpacerRow height={topSpacer} />
                  {items.map((item) => {
                    const index = item.index;
                    const post = byIndex.get(index);
                    return post ? (
                      <LorebookRow
                        key={post.id}
                        post={post}
                        rowHeight={rowHeight}
                        from={librarySearch(q, at)}
                        pos={index}
                        rowIndex={index + 2}
                      />
                    ) : (
                      <LorebookRowPlaceholder
                        key={`at-${index}`}
                        rowHeight={rowHeight}
                      />
                    );
                  })}
                  <LorebookSpacerRow height={bottomSpacer} />
                </>
              )}
            </LorebookTable>
          ) : null
        ) : (
          <>
            {pending ? (
              <div
                className={dense ? "grid w-full" : "flex flex-wrap"}
                style={
                  dense
                    ? {
                        gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
                        gap,
                      }
                    : { gap }
                }
              >
                {Array.from({ length: PLACEHOLDERS }, (_, i) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: placeholders have nothing else
                  <TilePlaceholder key={i} layout={layout} />
                ))}
              </div>
            ) : null}
            <div
              ref={list}
              data-testid="auto-list"
              className="relative w-full"
              style={{ height: rows * rowHeight }}
            >
              {items.map((item) => (
                <div
                  key={item.key}
                  className={
                    dense
                      ? "absolute top-0 left-0 grid w-full"
                      : "absolute top-0 left-0 flex w-full"
                  }
                  style={{
                    height: rowHeight,
                    gap,
                    ...(dense
                      ? { gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }
                      : {}),
                    transform: `translateY(${item.start - scrollMargin}px)`,
                  }}
                >
                  {Array.from({ length: columns }, (_, column) => {
                    const index = item.index * columns + column;
                    if (total === null || index >= total) {
                      return null;
                    }
                    const post = byIndex.get(index);
                    return post ? (
                      <PostTile
                        key={post.id}
                        post={post}
                        layout={layout}
                        from={librarySearch(q, at)}
                        pos={index}
                      />
                    ) : (
                      <TilePlaceholder key={`at-${index}`} layout={layout} />
                    );
                  })}
                </div>
              ))}
            </div>
          </>
        )}
      </div>
      {failed[0] ? (
        <Failed
          error={failed[0].error}
          onRetry={() => {
            for (const batch of failed) {
              batch.refetch();
            }
          }}
        />
      ) : null}
      {total ? (
        <div className="sticky bottom-4 ml-auto flex w-fit items-center gap-3 rounded-lg border bg-card px-3 py-2 text-sm shadow-sm">
          <span>
            {firstVisible + 1} of {total}
          </span>
          <Button
            variant="outline"
            size="sm"
            onClick={() => window.scrollTo({ top: 0 })}
          >
            <ArrowUp />
            Back to top
          </Button>
        </div>
      ) : null}
    </>
  );
}
