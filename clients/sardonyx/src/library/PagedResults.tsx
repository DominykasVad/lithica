import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useLayoutEffect, useRef } from "react";
import type { Section } from "@/app/sections";
import type { SortOption, SortState, SortValue } from "@/search/sort";
import { LorebookRow, LorebookRowPlaceholder, LorebookTable } from "./LorebookTable";
import { useTileLayout, withCaptions } from "./layout";
import { Paging } from "./Paging";
import { PostTile, TilePlaceholder } from "./PostTile";
import type { PerPage } from "./perPage";
import { fetchPosts } from "./posts";
import { Failed, NoResults, PastTheEnd, ResultsBar } from "./ResultsBar";
import { librarySearch } from "./search";
import type { TileSize } from "./tileSize";

// how many placeholder tiles stand in for a page while it loads
const PLACEHOLDERS = 12;

/**
 * The results a page at a time: one request per page, from the page that
 * holds `at`. A page is a URL of its own, so the back button goes back a
 * page.
 */
export function PagedResults({
  section,
  q,
  apiQuery,
  others,
  at,
  urlAt = at,
  returnTo = null,
  size,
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
  urlAt?: number;
  returnTo?: number | null;
  size: 50 | 100;
  fields: string;
  onPerPage(next: PerPage): void;
  sort: SortState;
  onSort(next: SortValue): void;
  sortOptions?: readonly SortOption[];
  tileSize?: TileSize;
  onTileSize?(next: TileSize): void;
}) {
  const navigate = useNavigate();
  const box = useRef<HTMLDivElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const tbody = useRef<HTMLTableSectionElement>(null);
  const dense = true;
  const layout = useTileLayout(box, section.kind, tileSize ?? "large");
  const isTable = layout.mode === "table";
  const offset = Math.floor(at / size) * size;

  // Capture a position inside the page (or an explicit return note) before
  // `at` is normalized to `offset`, so once the page renders we scroll to that
  // post's row after router scrollRestoration runs.
  const pendingScroll = useRef<{ offset: number; pos: number } | null>(
    returnTo !== null
      ? { offset: Math.floor(returnTo / size) * size, pos: returnTo }
      : at !== offset
        ? { offset, pos: at }
        : null,
  );
  if (at !== offset) {
    pendingScroll.current = { offset, pos: at };
  }

  // an offset within a page (from auto load, or a link) becomes its page
  useEffect(() => {
    if (offset !== urlAt) {
      navigate({
        to: section.to,
        search: librarySearch(q, offset),
        replace: true,
        resetScroll: false,
      });
    }
  }, [navigate, section.to, q, urlAt, offset]);

  const page = useQuery({
    queryKey: ["posts", "page", section.to, apiQuery, offset, size, fields],
    queryFn: ({ signal }) => fetchPosts(apiQuery, offset, size, fields, signal),
  });
  const total = page.data?.total ?? null;
  const results = page.data?.results ?? [];

  // Remember the first post in view while scrolling with the layout it was
  // seen in, so resizes and tile-size changes restore it even if the browser
  // clamped scrollY when the grid shrank.
  const anchor = useRef(0);
  const expectedY = useRef<number | null>(null);
  const prevLayout = useRef({ columns: layout.columns, rowHeight: layout.rowHeight });

  // biome-ignore lint/correctness/useExhaustiveDependencies: reset scroll anchor on a new page or search
  useEffect(() => {
    anchor.current = 0;
    expectedY.current = null;
  }, [section.to, apiQuery, offset, size]);

  // Scroll to the target post's row after router scrollRestoration has run.
  useEffect(() => {
    const pending = pendingScroll.current;
    if (
      !pending ||
      pending.offset !== offset ||
      !page.isSuccess ||
      results.length === 0
    ) {
      return;
    }
    const targetIndex = Math.max(0, Math.min(pending.pos - offset, results.length - 1));
    const timer = setTimeout(() => {
      pendingScroll.current = null;
      const container = isTable ? tbody.current : grid.current;
      if (!container) {
        return;
      }
      const firstTile = container.children[0] as HTMLElement | undefined;
      const targetTile = container.children[targetIndex] as HTMLElement | undefined;
      let targetY = 0;
      if (targetIndex > 0) {
        if (
          targetTile &&
          firstTile &&
          targetTile.getBoundingClientRect().top >
            firstTile.getBoundingClientRect().top + 1
        ) {
          targetY = Math.max(
            0,
            targetTile.getBoundingClientRect().top + window.scrollY,
          );
        } else if (!targetTile || targetTile.getBoundingClientRect().height === 0) {
          const row = Math.floor(targetIndex / layout.columns);
          if (row > 0) {
            const gridTop = container.getBoundingClientRect().top + window.scrollY;
            targetY = Math.max(0, gridTop + row * layout.rowHeight);
          }
        }
      }
      anchor.current = targetIndex;
      window.scrollTo({ top: targetY });
      expectedY.current = window.scrollY;
    });
    return () => clearTimeout(timer);
  }, [
    isTable,
    offset,
    page.isSuccess,
    results.length,
    layout.columns,
    layout.rowHeight,
  ]);

  useEffect(() => {
    if (!dense || results.length === 0) {
      return;
    }
    const onScroll = () => {
      const el = isTable ? tbody.current : grid.current;
      if (!el) {
        return;
      }
      const measuredWidth = box.current?.clientWidth || window.innerWidth;
      // A resize changed the viewport/grid before React re-rendered: do not
      // overwrite the anchor with a browser-clamped scrollY.
      if (measuredWidth !== layout.gridWidth || window.innerWidth !== layout.viewport) {
        return;
      }
      if (
        expectedY.current !== null &&
        Math.abs(window.scrollY - expectedY.current) < 2
      ) {
        return;
      }
      expectedY.current = null;
      const gridTop = el.getBoundingClientRect().top + window.scrollY;
      const scrolled = Math.max(0, window.scrollY - gridTop);
      if (scrolled <= 0) {
        anchor.current = 0;
        return;
      }
      const row = Math.floor((scrolled + layout.gap + 0.5) / layout.rowHeight);
      anchor.current = Math.min(results.length - 1, row * layout.columns);
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, [
    isTable,
    results.length,
    layout.columns,
    layout.gap,
    layout.rowHeight,
    layout.gridWidth,
    layout.viewport,
  ]);

  useLayoutEffect(() => {
    const prev = prevLayout.current;
    if (prev.columns === layout.columns && prev.rowHeight === layout.rowHeight) {
      return;
    }
    prevLayout.current = { columns: layout.columns, rowHeight: layout.rowHeight };
    const el = isTable ? tbody.current : grid.current;
    if (!dense || !el || results.length === 0) {
      return;
    }
    const targetIndex = Math.min(anchor.current, results.length - 1);
    if (targetIndex <= 0) {
      return;
    }
    const gridTop = el.getBoundingClientRect().top + window.scrollY;
    const newRow = Math.floor(targetIndex / layout.columns);
    const targetY = Math.max(0, gridTop + newRow * layout.rowHeight);
    window.scrollTo({ top: targetY });
    expectedY.current = window.scrollY;
  }, [isTable, layout.columns, layout.rowHeight, results.length]);

  return (
    <>
      <ResultsBar
        total={total}
        perPage={size}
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
      {page.isError ? (
        <Failed error={page.error} onRetry={() => page.refetch()} />
      ) : null}
      <div ref={box} className="w-full">
        {isTable ? (
          page.isPending || results.length > 0 ? (
            <LorebookTable tbodyRef={tbody}>
              {page.isPending
                ? Array.from({ length: PLACEHOLDERS }, (_, i) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: placeholders have nothing else
                    <LorebookRowPlaceholder key={i} rowHeight={layout.rowHeight} />
                  ))
                : results.map((post, index) => (
                    <LorebookRow
                      key={post.id}
                      post={post}
                      rowHeight={layout.rowHeight}
                      from={librarySearch(q, offset)}
                      pos={offset + index}
                    />
                  ))}
            </LorebookTable>
          ) : null
        ) : (
          <div
            ref={grid}
            className={dense ? "grid w-full" : "grid items-start justify-start"}
            style={
              dense
                ? {
                    gridTemplateColumns: `repeat(${layout.columns}, minmax(0, 1fr))`,
                    gap: layout.gap,
                    overflowAnchor: "none",
                  }
                : {
                    gridTemplateColumns: `repeat(auto-fill, ${layout.tileWidth}px)`,
                    gap: layout.gap,
                  }
            }
          >
            {page.isPending
              ? Array.from({ length: PLACEHOLDERS }, (_, i) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: placeholders have nothing else
                  <TilePlaceholder key={i} layout={layout} />
                ))
              : results.map((post, index) => (
                  <PostTile
                    key={post.id}
                    post={post}
                    layout={
                      dense
                        ? layout
                        : withCaptions(
                            layout,
                            post.card || post.lorebook ? "card" : "plain",
                          )
                    }
                    from={librarySearch(q, offset)}
                    pos={offset + index}
                  />
                ))}
          </div>
        )}
      </div>
      {page.isSuccess && results.length === 0 ? (
        total ? (
          <PastTheEnd to={section.to} q={q} />
        ) : (
          <NoResults q={q} />
        )
      ) : null}
      {total ? (
        <Paging
          list={{ to: section.to, searchAt: (at) => librarySearch(q, at) }}
          page={offset / size}
          size={size}
          total={total}
        />
      ) : null}
    </>
  );
}
