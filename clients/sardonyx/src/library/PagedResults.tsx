import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useLayoutEffect, useRef } from "react";
import type { Section } from "@/app/sections";
import type { SortState, SortValue } from "@/search/sort";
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
  size,
  fields,
  onPerPage,
  sort,
  onSort,
  tileSize,
  onTileSize,
}: {
  section: Section;
  q: string;
  apiQuery: string;
  others: readonly Section[];
  at: number;
  size: 50 | 100;
  fields: string;
  onPerPage(next: PerPage): void;
  sort: SortState;
  onSort(next: SortValue): void;
  tileSize: TileSize;
  onTileSize(next: TileSize): void;
}) {
  const navigate = useNavigate();
  const grid = useRef<HTMLDivElement>(null);
  const dense = section.kind !== "lorebook";
  const layout = useTileLayout(grid, section.kind, tileSize);
  const offset = Math.floor(at / size) * size;

  // an offset within a page (from auto load, or a link) becomes its page
  useEffect(() => {
    if (offset !== at) {
      navigate({
        to: section.to,
        search: librarySearch(q, offset),
        replace: true,
        resetScroll: false,
      });
    }
  }, [navigate, section.to, q, at, offset]);

  const page = useQuery({
    queryKey: ["posts", "page", section.to, apiQuery, offset, size, fields],
    queryFn: ({ signal }) => fetchPosts(apiQuery, offset, size, fields, signal),
  });
  const total = page.data?.total ?? null;
  const results = page.data?.results ?? [];

  const prevLayout = useRef({ columns: layout.columns, rowHeight: layout.rowHeight });
  useLayoutEffect(() => {
    const prev = prevLayout.current;
    if (prev.columns === layout.columns && prev.rowHeight === layout.rowHeight) {
      return;
    }
    prevLayout.current = { columns: layout.columns, rowHeight: layout.rowHeight };
    if (!dense || !grid.current || results.length === 0) {
      return;
    }
    const top = grid.current.offsetTop;
    const scrolled = Math.max(0, window.scrollY - top);
    if (scrolled <= 0) {
      return;
    }
    const oldRow = Math.floor((scrolled + 0.5) / prev.rowHeight);
    const firstIndex = Math.min(results.length - 1, oldRow * prev.columns);
    if (firstIndex <= 0) {
      return;
    }
    const newRow = Math.floor(firstIndex / layout.columns);
    window.scrollTo({ top: top + newRow * layout.rowHeight });
  }, [dense, layout.columns, layout.rowHeight, results.length]);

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
        tileSize={tileSize}
        onTileSize={onTileSize}
      />
      {page.isError ? (
        <Failed error={page.error} onRetry={() => page.refetch()} />
      ) : null}
      <div
        ref={grid}
        className={dense ? "grid w-full" : "grid items-start justify-start"}
        style={
          dense
            ? {
                gridTemplateColumns: `repeat(${layout.columns}, minmax(0, 1fr))`,
                gap: layout.gap,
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
          : results.map((post) => (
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
              />
            ))}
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
