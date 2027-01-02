import { Link } from "@tanstack/react-router";
import { useEffect, useRef } from "react";
import { BLURRED, NsfwCover, useNsfwHidden } from "@/app/nsfw";
import { cn } from "@/lib/utils";
import { librarySearch } from "@/library/search";
import type { TypedRelation, TypedRelationPost } from "@/post/queries";
import type { PostSearch } from "@/post/search";
import { writeLibraryFilter } from "@/search/libraryFilters";
import { clearReturnImage, peekReturnImage } from "./returnImage";

const SITE = new URL(import.meta.env.BASE_URL, document.baseURI);

export interface ImageGroup {
  key: string;
  title: string;
  showLabel: boolean;
  items: TypedRelation[];
}

const KNOWN_ROLES: readonly { type: string; title: string; showLabel?: boolean }[] = [
  { type: "gallery-of", title: "Gallery" },
  { type: "expression-of", title: "Expressions", showLabel: true },
  { type: "embedded-in", title: "Embedded in the file" },
  { type: "archived-from", title: "Archived from the text" },
];

const KNOWN_TYPES = new Set(["avatar-of", ...KNOWN_ROLES.map((role) => role.type)]);

/**
 * Group incoming typed relations by role in display order, and count distinct
 * related posts. A post with several roles appears in each matching group.
 */
export function groupImages(
  relations: readonly TypedRelation[],
  avatarId: number | null | undefined,
): { groups: ImageGroup[]; count: number } {
  const distinct = new Set<number>();
  const avatar: TypedRelation[] = [];
  const alternates: TypedRelation[] = [];
  const byKnown = new Map<string, TypedRelation[]>(
    KNOWN_ROLES.map((role) => [role.type, []]),
  );
  const unknown = new Map<string, TypedRelation[]>();

  for (const relation of relations) {
    const postId = relation.post?.id;
    if (postId !== undefined) {
      distinct.add(postId);
    }
    const type = relation.type ?? "";
    if (type === "avatar-of") {
      if (avatarId != null && postId === avatarId) {
        avatar.push(relation);
      } else {
        alternates.push(relation);
      }
    } else if (KNOWN_TYPES.has(type)) {
      byKnown.get(type)?.push(relation);
    } else if (type) {
      const list = unknown.get(type);
      if (list) {
        list.push(relation);
      } else {
        unknown.set(type, [relation]);
      }
    }
  }

  const groups: ImageGroup[] = [];
  if (avatar.length > 0) {
    groups.push({ key: "avatar", title: "Avatar", showLabel: false, items: avatar });
  }
  if (alternates.length > 0) {
    groups.push({
      key: "alternate-avatars",
      title: "Alternate avatars",
      showLabel: false,
      items: alternates,
    });
  }
  for (const role of KNOWN_ROLES) {
    const items = byKnown.get(role.type) ?? [];
    if (items.length > 0) {
      groups.push({
        key: role.type,
        title: role.title,
        showLabel: role.showLabel === true,
        items,
      });
    }
  }
  for (const [type, items] of unknown) {
    groups.push({ key: `unknown:${type}`, title: type, showLabel: false, items });
  }

  return { groups, count: distinct.size };
}

/** Distinct related posts in the order the Images tab shows them, each post once. */
export function orderedImagePosts(
  relations: readonly TypedRelation[],
  avatarId: number | null | undefined,
): TypedRelationPost[] {
  const { groups } = groupImages(relations, avatarId);
  const seen = new Set<number>();
  const posts: TypedRelationPost[] = [];
  for (const group of groups) {
    for (const item of group.items) {
      const post = item.post;
      if (post?.id != null && !seen.has(post.id)) {
        seen.add(post.id);
        posts.push(post);
      }
    }
  }
  return posts;
}

function ImageTile({
  relation,
  showLabel,
  pictureSearch,
}: {
  relation: TypedRelation;
  showLabel: boolean;
  pictureSearch?: PostSearch;
}) {
  const post = relation.post;
  const { hidden, reveal } = useNsfwHidden(post);
  if (!post?.id) {
    return null;
  }
  return (
    <div className="flex flex-col gap-1.5">
      <div className="relative aspect-[3/4] overflow-hidden rounded-xl border bg-muted">
        <Link
          to="/posts/$id"
          params={{ id: String(post.id) }}
          search={pictureSearch}
          data-post-id={post.id}
          aria-label={relation.label || `Post ${post.id}`}
          className="block size-full outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {post.thumbnailUrl ? (
            <img
              src={new URL(post.thumbnailUrl, SITE).href}
              alt=""
              loading="lazy"
              className={cn("size-full object-cover", hidden && BLURRED)}
            />
          ) : null}
        </Link>
        {hidden ? <NsfwCover compact onReveal={reveal} className="rounded-xl" /> : null}
      </div>
      {showLabel && relation.label ? (
        <span className="truncate text-center text-muted-foreground text-xs">
          {relation.label}
        </span>
      ) : null}
    </div>
  );
}

/** Related images of a card, grouped by role. */
export function CardImagesTab({
  groups,
  cardId,
  pictureSearch,
}: {
  groups: readonly ImageGroup[];
  cardId?: number;
  pictureSearch?: PostSearch;
}) {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (cardId == null || groups.length === 0) {
      return;
    }
    const targetId = peekReturnImage(cardId);
    if (targetId == null) {
      return;
    }
    const link = containerRef.current?.querySelector<HTMLAnchorElement>(
      `a[data-post-id="${targetId}"]`,
    );
    if (link) {
      link.scrollIntoView?.({ block: "nearest" });
      link.focus({ preventScroll: true });
    }
    clearReturnImage(cardId);
  }, [cardId, groups]);

  return (
    <div ref={containerRef} className="flex flex-col gap-7">
      {cardId != null && groups.length > 0 ? (
        <Link
          to="/library"
          search={librarySearch(writeLibraryFilter("", "card", cardId))}
          className="-mb-5 inline-flex min-h-10 items-center self-end text-link underline-offset-4 hover:underline md:min-h-0"
        >
          View in Library
        </Link>
      ) : null}
      {groups.map((group) => (
        <section
          key={group.key}
          aria-label={group.title}
          className="flex flex-col gap-3"
        >
          <h2 className="font-semibold text-xl">{group.title}</h2>
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4">
            {group.items.map((relation) => (
              <ImageTile
                key={
                  relation.id ??
                  `${group.key}-${relation.post?.id}-${relation.label ?? ""}`
                }
                relation={relation}
                showLabel={group.showLabel}
                pictureSearch={pictureSearch}
              />
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
