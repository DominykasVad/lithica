import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import type { ReactNode, RefObject } from "react";
import { NSFW_LOREBOOK_NAME, useNsfwHidden, useNsfwNamesHidden } from "@/app/nsfw";
import { formatNumber } from "@/card/lorebook";
import { categoriesQuery } from "@/post/queries";
import type { PostSearch } from "@/post/search";
import { CREATOR_CATEGORY, inOrder, type TagCategory } from "@/tags/categories";
import type { Post } from "./posts";
import type { LibrarySearch } from "./search";

const SHORT_DATE = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
});

/** Format an ISO timestamp as a short date (`21 Dec 2026`), or empty if absent. */
export function formatShortDate(iso: string | null | undefined): string {
  if (!iso) {
    return "";
  }
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : SHORT_DATE.format(date);
}

/**
 * Primary tag names of a post ordered by the site's tag category order (the
 * same order as the tag menu), omitting `creator` tags when `hideCreators` is
 * true.
 */
export function orderedTagNames(
  tags: Post["tags"],
  categories: readonly TagCategory[] | undefined,
  hideCreators: boolean,
): string[] {
  if (!tags?.length) {
    return [];
  }
  const known = inOrder(categories);
  const categoryOrder = [
    ...known.map((category) => category.name ?? ""),
    ...new Set(tags.map((tag) => tag.category ?? "")),
  ].filter((name, i, all) => all.indexOf(name) === i);
  const rank = new Map(categoryOrder.map((name, i) => [name, i]));

  const visible = tags
    .map((tag, index) => ({
      name: tag.names?.[0] ?? "",
      category: tag.category ?? "",
      index,
    }))
    .filter(
      (one) =>
        Boolean(one.name) &&
        !(hideCreators && one.category.toLowerCase() === CREATOR_CATEGORY),
    );

  visible.sort(
    (a, b) =>
      (rank.get(a.category) ?? Number.MAX_SAFE_INTEGER) -
        (rank.get(b.category) ?? Number.MAX_SAFE_INTEGER) || a.index - b.index,
  );
  return visible.map((one) => one.name);
}

function rowSearch(
  from: LibrarySearch | undefined,
  pos: number | undefined,
): PostSearch {
  if (pos === undefined) {
    return from ?? {};
  }
  return { ...(from ?? {}), pos };
}

/**
 * The Lorebooks results table: Name, Entries, Tags and Edited from md up;
 * below md two lines per row (Name + Entries, then Tags) with no Edited column.
 */
export function LorebookTable({
  tbodyRef,
  testId,
  rowCount,
  children,
}: {
  tbodyRef?: RefObject<HTMLTableSectionElement | null>;
  testId?: string;
  /** total row count including header row (for virtualized auto load) */
  rowCount?: number;
  children: ReactNode;
}) {
  return (
    <table
      aria-rowcount={rowCount}
      className="w-full table-fixed border-collapse"
      style={{ overflowAnchor: "none" }}
    >
      <thead>
        <tr
          aria-rowindex={rowCount !== undefined ? 1 : undefined}
          className="text-left text-muted-foreground"
        >
          <th
            scope="col"
            className="whitespace-nowrap px-2.5 py-1.5 font-normal md:w-[32%]"
          >
            Name
          </th>
          <th
            scope="col"
            className="w-20 whitespace-nowrap px-2.5 py-1.5 text-right font-normal"
          >
            Entries
          </th>
          <th
            scope="col"
            className="hidden whitespace-nowrap px-2.5 py-1.5 font-normal md:table-cell"
          >
            Tags
          </th>
          <th
            scope="col"
            className="hidden w-[116px] whitespace-nowrap px-2.5 py-1.5 font-normal md:table-cell"
          >
            Edited
          </th>
        </tr>
      </thead>
      <tbody ref={tbodyRef} data-testid={testId}>
        {children}
      </tbody>
    </table>
  );
}

/** One lorebook row of fixed height (30 px from md up, 48 px below). */
export function LorebookRow({
  post,
  rowHeight,
  from,
  pos,
  rowIndex,
}: {
  post: Post;
  rowHeight: number;
  from?: LibrarySearch;
  pos?: number;
  rowIndex?: number;
}) {
  const { reveal } = useNsfwHidden(post);
  const namesHidden = useNsfwNamesHidden(post);
  const categories = useQuery(categoriesQuery);

  const name = namesHidden
    ? NSFW_LOREBOOK_NAME
    : post.lorebook?.name || "Unnamed lorebook";
  const entries = formatNumber(post.lorebook?.entryCount ?? 0);
  const tagLine = orderedTagNames(
    post.tags,
    categories.data?.results,
    namesHidden,
  ).join(", ");
  const edited = formatShortDate(post.lastEditTime || post.creationTime);

  return (
    <tr
      aria-rowindex={rowIndex}
      className="h-12 border-border border-t md:h-[30px]"
      style={{ height: rowHeight }}
    >
      <td className="h-12 overflow-hidden px-2.5 py-0 align-middle md:h-[30px]">
        <div className="flex h-full flex-col justify-center overflow-hidden">
          <div className="flex h-5 min-w-0 items-center gap-1.5 leading-5">
            <Link
              to="/posts/$id"
              params={{ id: String(post.id) }}
              search={rowSearch(from, pos)}
              className="min-w-0 truncate font-semibold text-foreground text-sm leading-5 outline-none hover:text-primary focus-visible:ring-2 focus-visible:ring-ring md:text-[13px]"
            >
              {name}
            </Link>
            {namesHidden ? (
              <button
                type="button"
                onClick={reveal}
                className="inline-flex h-5 shrink-0 cursor-pointer items-center rounded border border-control-border bg-card px-1.5 font-normal text-[11px] text-foreground leading-none hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
              >
                Show
              </button>
            ) : null}
          </div>
          <div className="block h-4 truncate text-muted-foreground text-xs leading-4 md:hidden">
            {tagLine || "\u00A0"}
          </div>
        </div>
      </td>
      <td className="h-12 px-2.5 pt-1.5 pb-0 text-right align-top text-foreground tabular-nums md:h-[30px] md:pt-0 md:align-middle">
        {entries}
      </td>
      <td className="hidden h-[30px] overflow-hidden text-ellipsis whitespace-nowrap px-2.5 py-0 align-middle text-muted-foreground md:table-cell">
        {tagLine}
      </td>
      <td className="hidden h-[30px] whitespace-nowrap px-2.5 py-0 align-middle text-muted-foreground md:table-cell">
        {edited}
      </td>
    </tr>
  );
}

/** Placeholder row of the same fixed height while a batch loads. */
export function LorebookRowPlaceholder({ rowHeight }: { rowHeight: number }) {
  return (
    <tr
      aria-hidden
      data-placeholder=""
      className="h-12 border-border border-t md:h-[30px]"
      style={{ height: rowHeight }}
    >
      <td className="h-12 px-2.5 py-0 align-middle md:h-[30px]">
        <div className="flex flex-col gap-1.5 md:gap-0">
          <div className="h-3.5 w-3/4 animate-pulse rounded bg-muted" />
          <div className="h-3 w-1/2 animate-pulse rounded bg-muted md:hidden" />
        </div>
      </td>
      <td className="h-12 px-2.5 py-0 align-middle md:h-[30px]">
        <div className="ml-auto h-3.5 w-8 animate-pulse rounded bg-muted" />
      </td>
      <td className="hidden h-[30px] px-2.5 py-0 align-middle md:table-cell">
        <div className="h-3.5 w-2/3 animate-pulse rounded bg-muted" />
      </td>
      <td className="hidden h-[30px] px-2.5 py-0 align-middle md:table-cell">
        <div className="h-3.5 w-20 animate-pulse rounded bg-muted" />
      </td>
    </tr>
  );
}

/** Empty spacer row used above and below virtualized rows in auto load. */
export function LorebookSpacerRow({ height }: { height: number }) {
  if (height <= 0) {
    return null;
  }
  return (
    <tr aria-hidden style={{ height }}>
      <td className="border-0 p-0">
        <div style={{ height }} />
      </td>
    </tr>
  );
}
