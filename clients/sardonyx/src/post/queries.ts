import { queryOptions } from "@tanstack/react-query";
import { api } from "@/api/client";
import { unwrap } from "@/api/errors";
import type { components } from "@/api/schema";

export type Post = components["schemas"]["Post"];
export type Card = components["schemas"]["Card"];
export type LorebookAnswer = components["schemas"]["LorebookAnswer"];
export type LorebookEntry = components["schemas"]["LorebookEntry"];
export type TypedRelation = components["schemas"]["TypedRelation"];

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

/** The posts before and after this one in the search it was opened from. */
export function aroundQuery(id: number, q: string) {
  return queryOptions({
    queryKey: ["post", id, "around", q],
    queryFn: ({ signal }) =>
      unwrap(
        api.GET("/post/{post_id}/around", {
          params: { path: { post_id: String(id) }, query: { query: q, fields: "id" } },
          signal,
        }),
      ),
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
