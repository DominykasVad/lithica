/** The posts the picture picker offers, and how it asks for them. */
import type { components } from "@/api/schema";
import { LIBRARY_SECTION, scopedQuery } from "@/app/sections";

/** What the picker needs of a post; a typed relation's post has it too. */
export type PicturePost = Pick<
  components["schemas"]["Post"],
  "id" | "kind" | "mimeType" | "contentUrl" | "thumbnailUrl" | "nsfw"
>;

/** A picture that can be chosen. */
export type Picture = PicturePost & { id: number; contentUrl: string };

export const PICTURE_FIELDS = "id,kind,mimeType,contentUrl,thumbnailUrl,nsfw";

/** Whether the post is a picture: not a card, whose file may be one, nor a video. */
export function isPicture(post: PicturePost | null | undefined): post is Picture {
  return (
    post?.id !== undefined &&
    Boolean(post.contentUrl) &&
    (post.kind ?? "media") === "media" &&
    Boolean(post.mimeType?.startsWith("image/"))
  );
}

/** The pictures among the posts, each once, in their order. */
export function picturesOf(
  posts: readonly (PicturePost | null | undefined)[],
): Picture[] {
  const byId = new Map<number, Picture>();
  for (const post of posts) {
    if (isPicture(post) && !byId.has(post.id)) {
      byId.set(post.id, post);
    }
  }
  return [...byId.values()];
}

/** The query sent for what was typed: pictures of the Library only. */
export const pictureQuery = (typed: string): string =>
  `${scopedQuery(typed, LIBRARY_SECTION, true)} type:image,animation`;
