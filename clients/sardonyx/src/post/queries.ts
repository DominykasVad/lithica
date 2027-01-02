import { infiniteQueryOptions, queryOptions } from "@tanstack/react-query";
import { api } from "@/api/client";
import { unwrap } from "@/api/errors";
import type { components } from "@/api/schema";

export type Post = components["schemas"]["Post"];
export type Card = components["schemas"]["Card"];
export type CardAvatar = components["schemas"]["CardAvatar"];
export type CardImagePost = components["schemas"]["CardImagePost"];
export type ArchivedLink = components["schemas"]["ArchivedLink"];
export type ImageReference = components["schemas"]["ImageReference"];
export type ImageLinksAnswer = components["schemas"]["ImageLinksAnswer"];
export type DownloadAttempt = components["schemas"]["DownloadAttempt"];
export type DownloadStep = components["schemas"]["DownloadAttemptStep"];
export type CardVersion = components["schemas"]["CardVersion"];
export type CardDocumentVersion = components["schemas"]["CardDocumentVersion"];
export type LorebookAnswer = components["schemas"]["LorebookAnswer"];
export type LorebookVersion = components["schemas"]["LorebookVersion"];
export type LorebookDocumentVersion = components["schemas"]["LorebookDocumentVersion"];
export type LorebookEntry = components["schemas"]["LorebookEntry"];
export type TypedRelation = components["schemas"]["TypedRelation"];
export type TypedRelationPost = components["schemas"]["TypedRelationPost"];
export type DocumentVersion = components["schemas"]["DocumentVersion"];

/** What the post page shows of a post: its card/lorebook summary only where there are cards. */
export function postFields(hasCards: boolean): string {
  return [
    "id",
    // what an edit or a delete is made on
    "version",
    "kind",
    "type",
    "mimeType",
    "safety",
    "listed",
    "source",
    "fileSize",
    "canvasWidth",
    "canvasHeight",
    "contentUrl",
    "thumbnailUrl",
    "tags",
    // blurred unless NSFW is shown
    "nsfw",
    "user",
    "creationTime",
    "lastEditTime",
    ...(hasCards ? ["card", "lorebook"] : []),
  ].join(",");
}

export function postQuery(id: number, fields: string) {
  return queryOptions({
    queryKey: ["post", id, fields],
    queryFn: ({ signal }) =>
      unwrap(
        api.GET("/post/{post_id}", {
          params: { path: { post_id: String(id) }, query: { fields } },
          signal,
        }),
      ),
  });
}

/** The fields needed to link, prefetch and preload Previous/Next neighbours. */
export const NEIGHBOUR_FIELDS = "id,kind,type,fileSize,contentUrl,nsfw";

/** The posts before and after this one in the search it was opened from (by post id). */
export function aroundQuery(id: number, q: string) {
  return queryOptions({
    queryKey: ["post", id, "around", q],
    queryFn: ({ signal }) =>
      unwrap(
        api.GET("/post/{post_id}/around", {
          params: {
            path: { post_id: String(id) },
            query: { query: q, fields: NEIGHBOUR_FIELDS },
          },
          signal,
        }),
      ),
    staleTime: Number.POSITIVE_INFINITY,
    refetchOnMount: "always",
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
}

/**
 * The slice around `pos` in a search (`pos - 1` .. `pos + 1`, or `0..1` at
 * the start). Uses its own query key prefix (not `["posts"]`) so editing the
 * open post never invalidates or refetches its neighbours.
 */
export function neighboursQuery(id: number, q: string, pos: number) {
  const offset = pos > 0 ? pos - 1 : 0;
  const limit = pos > 0 ? 3 : 2;
  return queryOptions({
    queryKey: ["post-neighbours", id, q, pos],
    queryFn: ({ signal }) =>
      unwrap(
        api.GET("/posts", {
          params: {
            query: { query: q, offset, limit, fields: NEIGHBOUR_FIELDS },
          },
          signal,
        }),
      ),
    staleTime: Number.POSITIVE_INFINITY,
    refetchOnMount: "always",
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
}

/** The site's tag categories, in their order. */
export const categoriesQuery = queryOptions({
  queryKey: ["tag-categories"],
  queryFn: ({ signal }) => unwrap(api.GET("/tag-categories", { signal })),
  staleTime: 5 * 60 * 1000,
});

/** The whole card of a post: one request per post, kept while it is looked at. */
export function cardQuery(id: number) {
  return queryOptions({
    queryKey: ["card", id],
    queryFn: ({ signal }) =>
      unwrap(
        api.GET("/modules/cards/post/{post_id}", {
          params: { path: { post_id: String(id) } },
          signal,
        }),
      ),
    // a card does not change while it is read
    staleTime: 5 * 60 * 1000,
  });
}

/** The whole lorebook of a post: one request per post, kept while it is looked at. */
export function lorebookQuery(id: number) {
  return queryOptions({
    queryKey: ["lorebook", id],
    queryFn: ({ signal }) =>
      unwrap(
        api.GET("/modules/cards/lorebook/{post_id}", {
          params: { path: { post_id: String(id) } },
          signal,
        }),
      ),
    staleTime: 5 * 60 * 1000,
  });
}

/** Incoming typed relations of a post (a card's related images). */
export function typedRelationsQuery(id: number) {
  return queryOptions({
    queryKey: ["post", id, "typed-relations", "in"],
    queryFn: ({ signal }) =>
      unwrap(
        api.GET("/post/{post_id}/typed-relations", {
          params: { path: { post_id: id }, query: { direction: "in" } },
          signal,
        }),
      ),
    staleTime: 5 * 60 * 1000,
  });
}

/** Outgoing typed relations of a post (e.g. cards that use a media picture). */
export function outgoingTypedRelationsQuery(id: number) {
  return queryOptions({
    queryKey: ["post", id, "typed-relations", "out"],
    queryFn: ({ signal }) =>
      unwrap(
        api.GET("/post/{post_id}/typed-relations", {
          params: { path: { post_id: id }, query: { direction: "out" } },
          signal,
        }),
      ),
    staleTime: 5 * 60 * 1000,
  });
}

export const VERSIONS_PAGE_SIZE = 100;

/** Paged document versions of a post, newest first, 100 per page. */
export function documentVersionsInfiniteQuery(id: number) {
  return infiniteQueryOptions({
    queryKey: ["post", id, "document-versions"],
    initialPageParam: 0,
    queryFn: ({ pageParam, signal }) =>
      unwrap(
        api.GET("/post/{post_id}/document-versions", {
          params: {
            path: { post_id: id },
            query: { offset: pageParam, limit: VERSIONS_PAGE_SIZE },
          },
          signal,
        }),
      ),
    getNextPageParam: (lastPage, allPages) => {
      const loaded = allPages.reduce(
        (sum, page) => sum + (page.results?.length ?? 0),
        0,
      );
      const total = lastPage.total ?? 0;
      return loaded < total ? loaded : undefined;
    },
    staleTime: 5 * 60 * 1000,
  });
}

/** Single-entry fetch for the oldest version (version 0) when page 1 doesn't reach it. */
export function oldestDocumentVersionQuery(id: number, total: number) {
  return queryOptions({
    queryKey: ["post", id, "document-versions", "oldest", total],
    queryFn: ({ signal }) =>
      unwrap(
        api.GET("/post/{post_id}/document-versions", {
          params: {
            path: { post_id: id },
            query: { offset: Math.max(0, total - 1), limit: 1 },
          },
          signal,
        }),
      ),
    staleTime: 5 * 60 * 1000,
  });
}

/** A retained version of a card, validated into the card answer's shape. */
export function cardDocumentVersionQuery(id: number, number: number) {
  return queryOptions({
    queryKey: ["card", id, "version", number],
    queryFn: ({ signal }) =>
      unwrap(
        api.GET("/modules/cards/post/{post_id}/document-version/{number}", {
          params: { path: { post_id: String(id), number } },
          signal,
        }),
      ),
    staleTime: 5 * 60 * 1000,
  });
}

/** A retained version of a lorebook, validated into the lorebook answer's shape. */
export function lorebookDocumentVersionQuery(id: number, number: number) {
  return queryOptions({
    queryKey: ["lorebook", id, "version", number],
    queryFn: ({ signal }) =>
      unwrap(
        api.GET("/modules/cards/lorebook/{post_id}/document-version/{number}", {
          params: { path: { post_id: String(id), number } },
          signal,
        }),
      ),
    staleTime: 5 * 60 * 1000,
  });
}
