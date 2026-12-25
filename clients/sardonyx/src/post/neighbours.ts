import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useRef } from "react";
import { type LibrarySearch, librarySearch } from "@/library/search";
import { hasRandomSort } from "@/search/sort";
import { aroundQuery, neighboursQuery, type Post } from "./queries";
import type { PostSearch } from "./search";

export interface Neighbour {
  post: Post;
  /** The neighbour's 0-based position in the search, when navigating by position. */
  pos?: number;
}

/** The search params for moving to a Previous/Next neighbour. */
export function neighbourSearch(
  from: LibrarySearch,
  targetPos: number | undefined,
): PostSearch {
  if (targetPos !== undefined) {
    return { ...librarySearch(from.q ?? "", targetPos), pos: targetPos };
  }
  return from;
}

/**
 * Previous and Next neighbours of a post in the search it was opened from.
 *
 * When `pos` is present and the search is not `sort:random`, asks `GET /posts`
 * for the 2- or 3-post slice around `pos` so `sort:` tokens are respected. If
 * this post shifted by one inside that slice, replaces `pos` in the URL; if it
 * isn't in the slice at all (or without `pos`, or `sort:random`), falls back to
 * `GET /post/{id}/around`.
 */
export function useNeighbours(
  id: number,
  search: PostSearch,
  aroundSearch: string,
): { prev: Neighbour | null; next: Neighbour | null } {
  const navigate = useNavigate();
  const pos = search.pos;
  const usePosition = pos !== undefined && !hasRandomSort(aroundSearch);
  const windowOffset = pos !== undefined && pos > 0 ? pos - 1 : 0;

  const list = useQuery({
    ...neighboursQuery(id, aroundSearch, pos ?? 0),
    enabled: usePosition,
  });

  const results = list.data?.results ?? [];
  const foundIndex = list.isSuccess ? results.findIndex((one) => one.id === id) : -1;
  const actualPos = foundIndex !== -1 ? windowOffset + foundIndex : null;
  const needsCorrection = usePosition && actualPos !== null && actualPos !== pos;

  // Correct `pos` at most once per (id, aroundSearch) so a shifting search can't loop.
  const correctedFor = useRef<string | null>(null);
  const correctionKey = `${id}\n${aroundSearch}`;
  useEffect(() => {
    if (!needsCorrection || actualPos === null) {
      return;
    }
    if (correctedFor.current === correctionKey) {
      return;
    }
    correctedFor.current = correctionKey;
    navigate({
      to: "/posts/$id",
      params: { id: String(id) },
      search: { ...search, pos: actualPos },
      replace: true,
      resetScroll: false,
    });
  }, [needsCorrection, actualPos, correctionKey, id, navigate, search]);

  const fallbackToAround =
    !usePosition || list.isError || (list.isSuccess && foundIndex === -1);
  const around = useQuery({
    ...aroundQuery(id, aroundSearch),
    enabled: fallbackToAround,
  });

  if (usePosition && list.isSuccess && foundIndex !== -1 && actualPos === pos) {
    const prevPost = foundIndex > 0 ? results[foundIndex - 1] : undefined;
    const nextPost =
      foundIndex + 1 < results.length ? results[foundIndex + 1] : undefined;
    return {
      prev: prevPost?.id != null ? { post: prevPost, pos: pos - 1 } : null,
      next: nextPost?.id != null ? { post: nextPost, pos: pos + 1 } : null,
    };
  }
  if (fallbackToAround && around.isSuccess) {
    return {
      prev: around.data.prev?.id != null ? { post: around.data.prev } : null,
      next: around.data.next?.id != null ? { post: around.data.next } : null,
    };
  }
  return { prev: null, next: null };
}
