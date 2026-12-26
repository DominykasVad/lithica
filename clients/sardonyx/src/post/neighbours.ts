import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useRef } from "react";
import { useIsNsfwHidden } from "@/app/nsfw";
import { type LibrarySearch, librarySearch } from "@/library/search";
import { hasRandomSort } from "@/search/sort";
import {
  aroundQuery,
  cardQuery,
  lorebookQuery,
  neighboursQuery,
  type Post,
  postQuery,
} from "./queries";
import type { PostSearch } from "./search";

/** Largest neighbour image preloaded in the background (10 MiB). */
export const MAX_PRELOAD_BYTES = 10 * 1024 * 1024;

export interface Neighbour {
  post: Post;
  /** The neighbour's 0-based position in the search, when navigating by position. */
  pos?: number;
}

/**
 * Returns the relative content URL to preload for a neighbour post, or null if
 * it should not be preloaded (video/non-image, > 10 MiB, unknown size, or
 * hidden NSFW).
 */
export function preloadUrl(
  post: Post | null | undefined,
  isHidden: (post: { id?: number; nsfw?: boolean }) => boolean,
): string | null {
  if (!post?.contentUrl) {
    return null;
  }
  if (post.kind && post.kind !== "media") {
    return null;
  }
  if (post.type !== "image" && post.type !== "animation") {
    return null;
  }
  if (post.fileSize == null || post.fileSize > MAX_PRELOAD_BYTES) {
    return null;
  }
  if (isHidden(post)) {
    return null;
  }
  return post.contentUrl;
}

/**
 * Prefetch the Previous/Next posts' JSON data as soon as the neighbours are
 * known, for every post kind (including hidden NSFW, since no media file is
 * fetched), plus the card or lorebook document for neighbours of those kinds
 * so Next/Previous render at once without flashing loading text.
 */
export function usePrefetchNeighbourPosts(
  prev: Neighbour | null,
  next: Neighbour | null,
  fields: string,
  hasCards = false,
): void {
  const client = useQueryClient();
  const prevId = prev?.post.id;
  const prevKind = hasCards ? prev?.post.kind : undefined;
  const nextId = next?.post.id;
  const nextKind = hasCards ? next?.post.kind : undefined;

  useEffect(() => {
    for (const [neighbourId, kind] of [
      [prevId, prevKind],
      [nextId, nextKind],
    ] as const) {
      if (neighbourId !== undefined) {
        void client.prefetchQuery({
          ...postQuery(neighbourId, fields),
          staleTime: 60_000,
        });
        if (kind === "card") {
          void client.prefetchQuery(cardQuery(neighbourId));
        } else if (kind === "lorebook") {
          void client.prefetchQuery(lorebookQuery(neighbourId));
        }
      }
    }
  }, [client, prevId, prevKind, nextId, nextKind, fields]);
}

/**
 * Preload eligible Previous/Next pictures once the current post's media has
 * loaded. Never preloads videos, images over 10 MiB, or hidden NSFW posts.
 */
export function usePreloadNeighbours(
  ready: boolean,
  prev: Neighbour | null,
  next: Neighbour | null,
  resolveUrl: (url: string) => string,
): void {
  const isHidden = useIsNsfwHidden();
  const prevUrl = ready ? preloadUrl(prev?.post, isHidden) : null;
  const nextUrl = ready ? preloadUrl(next?.post, isHidden) : null;
  const preloaded = useRef(new Set<string>());

  useEffect(() => {
    for (const url of [prevUrl, nextUrl]) {
      if (!url) {
        continue;
      }
      const href = resolveUrl(url);
      if (preloaded.current.has(href)) {
        continue;
      }
      preloaded.current.add(href);
      const img = new Image();
      img.src = href;
    }
  }, [prevUrl, nextUrl, resolveUrl]);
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
