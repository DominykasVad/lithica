import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useRef } from "react";
import type { Section } from "@/app/sections";
import { useTileLayout, withCaptions } from "./layout";
import { Paging } from "./Paging";
import { PostTile, TilePlaceholder } from "./PostTile";
import type { PerPage } from "./perPage";
import { fetchPosts } from "./posts";
import { Failed, NoResults, PastTheEnd, ResultsBar } from "./ResultsBar";
import { type ListSection, librarySearch } from "./search";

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
}: {
  section: ListSection;
  q: string;
  apiQuery: string;
  others: readonly Section[];
  at: number;
  size: 50 | 100;
  fields: string;
  onPerPage(next: PerPage): void;
}) {
  const navigate = useNavigate();
  const grid = useRef<HTMLDivElement>(null);
  const layout = useTileLayout(grid);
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

  return (
    <>
      <ResultsBar
        total={total}
        perPage={size}
        onPerPage={onPerPage}
        q={q}
        others={others}
      />
      {page.isError ? (
        <Failed error={page.error} onRetry={() => page.refetch()} />
      ) : null}
      <div
        ref={grid}
        className="grid items-start justify-start"
        style={{
          gridTemplateColumns: `repeat(auto-fill, ${layout.tileWidth}px)`,
          gap: 20,
        }}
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
                // each tile as high as its caption: a row is as high as its
                // highest, so a row without cards is lower
                layout={withCaptions(
                  layout,
                  post.card || post.lorebook ? "card" : "plain",
                )}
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
