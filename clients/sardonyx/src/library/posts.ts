import { api } from "@/api/client";
import { unwrap } from "@/api/errors";
import type { components } from "@/api/schema";

export type Post = components["schemas"]["Post"];

/** The API's largest page: what auto load asks for at a time. */
export const BATCH = 100;

/**
 * Only what a tile shows: whether it is NSFW (to blur it), and its card
 * summary only where there are cards.
 */
export function tileFields(hasCards: boolean): string {
  return [
    "id",
    "kind",
    "type",
    "thumbnailUrl",
    "nsfw",
    ...(hasCards ? ["card", "lorebook"] : []),
  ].join(",");
}

/** What the Lorebooks table shows: summary, tags and edit/creation dates. */
export function lorebookListFields(): string {
  return "id,kind,nsfw,lorebook,tags,creationTime,lastEditTime";
}

export function fetchPosts(
  query: string,
  offset: number,
  limit: number,
  fields: string,
  signal?: AbortSignal,
) {
  return unwrap(
    api.GET("/posts", {
      params: { query: { query, offset, limit, fields } },
      signal,
    }),
  );
}
