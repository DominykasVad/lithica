import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { api } from "@/api/client";
import { unwrap } from "@/api/errors";
import { NSFW_LOREBOOK_NAME, useIsNsfwNamesHidden } from "@/app/nsfw";
import type { Post } from "@/post/queries";

/** Lorebook posts for a list of them: names and sizes. In `["posts"]`, as every list is. */
export const lorebookPosts = (query: string, limit: number, signal?: AbortSignal) =>
  unwrap(
    api.GET("/posts", {
      params: { query: { query, limit, fields: "id,nsfw,lorebook" } },
      signal,
    }),
  );

// the most the site answers with at once
const PAGE = 100;

/** How a lorebook is called where the user may have NSFW names hidden. */
export function useLorebookName(): (post: Post) => string {
  const isHidden = useIsNsfwNamesHidden();
  return (post) =>
    isHidden(post) ? NSFW_LOREBOOK_NAME : post.lorebook?.name || "Unnamed lorebook";
}

/** What the lorebooks with these ids are called, as far as the user can see them. */
export function useLinkedBooks(ids: readonly number[]) {
  const nameOf = useLorebookName();
  const isHidden = useIsNsfwNamesHidden();
  const wanted = [...new Set(ids)].sort((a, b) => a - b);
  const posts = useQuery({
    queryKey: ["posts", "linked-lorebooks", wanted],
    queryFn: async ({ signal }) => {
      const pages = Array.from({ length: Math.ceil(wanted.length / PAGE) }, (_, i) =>
        wanted.slice(i * PAGE, (i + 1) * PAGE),
      );
      const answers = await Promise.all(
        pages.map((page) =>
          lorebookPosts(`id:${page.join(",")} listed:any`, page.length, signal),
        ),
      );
      return { results: answers.flatMap(({ results }) => results ?? []) };
    },
    enabled: wanted.length > 0,
    // the names stay while a book is linked or unlinked
    placeholderData: keepPreviousData,
  });
  const known = new Map(posts.data?.results.map((post) => [post.id, post]));
  /** the site was asked, and doesn't show it */
  const isUnseen = (id: number) =>
    posts.isSuccess && !posts.isPlaceholderData && !known.get(id)?.lorebook;
  return {
    error: posts.error,
    isUnseen,
    entryCount: (id: number) => known.get(id)?.lorebook?.entryCount,
    name: (id: number) => {
      const post = known.get(id);
      return post?.lorebook
        ? nameOf(post)
        : isUnseen(id)
          ? "A lorebook you can\u2019t see"
          : `Lorebook ${id}`;
    },
    /** in a sentence: `lorebook “Gullrock”` */
    label: (id: number) => {
      const post = known.get(id);
      const name = post?.lorebook?.name;
      return post && isHidden(post)
        ? NSFW_LOREBOOK_NAME
        : name
          ? `lorebook “${name}”`
          : `lorebook ${id}`;
    },
  };
}
