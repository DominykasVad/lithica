import { Link } from "@tanstack/react-router";
import { useCallback, useState } from "react";
import {
  BLURRED,
  NSFW_CARD_NAME,
  NsfwCover,
  useNsfwHidden,
  useNsfwNamesHidden,
} from "@/app/nsfw";
import { cn } from "@/lib/utils";
import type { PostSearch } from "@/post/search";
import { CARD_CAPTION_HEIGHT, type TileLayout } from "./layout";
import type { Post } from "./posts";
import type { LibrarySearch } from "./search";

function tileSearch(
  from: LibrarySearch | undefined,
  pos: number | undefined,
): PostSearch {
  if (pos === undefined) {
    return from ?? {};
  }
  return { ...(from ?? {}), pos };
}

// The thumbnail's URL as the API gives it, which may be relative to the
// site: it is resolved against where the app is, never against the page.
const SITE = new URL(import.meta.env.BASE_URL, document.baseURI);

const TILE_RATIO = 3 / 4;
const MAX_CROP = 0.15;

/**
 * True when a picture fills a 3:4 tile with at most 15% cropped off
 * (aspect ratio roughly 0.64 to 0.88: 2:3, 3:4, 4:5). Other shapes are
 * shown whole with `object-contain`.
 */
export function fillsTile(width: number, height: number): boolean {
  if (width <= 0 || height <= 0) {
    return false;
  }
  const ratio = width / height;
  const visible = ratio > TILE_RATIO ? TILE_RATIO / ratio : ratio / TILE_RATIO;
  return 1 - visible <= MAX_CROP;
}

function exceptionBadge(post: Post, mode: "media" | "card"): string | null {
  if (mode === "card" && post.card?.format?.toLowerCase() === "charx") {
    return "CHARX";
  }
  if (post.type === "video") {
    return "Video";
  }
  if (post.type === "animation") {
    return "Animation";
  }
  return null;
}

function mediaLabel(post: Post): string {
  const base = `Post ${post.id}`;
  if (post.type === "video") {
    return `${base}, video`;
  }
  if (post.type === "animation") {
    return `${base}, animation`;
  }
  return base;
}

/**
 * A tile's thumbnail, choosing `object-cover` vs `object-contain` from the
 * loaded image's own `naturalWidth` and `naturalHeight`. Stays invisible
 * (`opacity-0`) until measured so it never visibly jumps between fits.
 */
function TileImage({ src, blurred }: { src: string; blurred: boolean }) {
  const [fit, setFit] = useState<{ src: string; mode: "cover" | "contain" } | null>(
    null,
  );
  const decide = useCallback(
    (img: HTMLImageElement) => {
      if (img.naturalWidth > 0 && img.naturalHeight > 0) {
        const mode = fillsTile(img.naturalWidth, img.naturalHeight)
          ? "cover"
          : "contain";
        setFit((current) =>
          current?.src === src && current.mode === mode ? current : { src, mode },
        );
      }
    },
    [src],
  );
  const ref = useCallback(
    (img: HTMLImageElement | null) => {
      if (img?.complete && img.naturalWidth > 0) {
        decide(img);
      }
    },
    [decide],
  );
  const mode = fit?.src === src ? fit.mode : null;
  return (
    <img
      ref={ref}
      src={src}
      alt=""
      loading="lazy"
      onLoad={(event) => decide(event.currentTarget)}
      className={cn(
        "size-full",
        mode === "cover"
          ? "object-cover"
          : mode === "contain"
            ? "object-contain"
            : "opacity-0",
        blurred && BLURRED,
      )}
    />
  );
}

/**
 * One post in a list: a 3:4 picture tile in Library (no caption), or a 3:4
 * picture with one caption line in Cards. A NSFW post's thumbnail is blurred
 * unless NSFW is shown; a click on its cover reveals it and opens nothing.
 */
export function PostTile({
  post,
  layout,
  from,
  pos,
}: {
  post: Post;
  layout: TileLayout;
  from?: LibrarySearch;
  pos?: number;
}) {
  const { hidden, reveal } = useNsfwHidden(post);
  const namesHidden = useNsfwNamesHidden(post);

  if (layout.mode === "table") {
    return null;
  }

  const { card } = post;
  const thumbnail = card?.avatar?.thumbnailUrl ?? post.thumbnailUrl;
  const badge = exceptionBadge(post, layout.mode);
  const linkSearch = tileSearch(from, pos);

  if (layout.mode === "media") {
    return (
      <div className="relative min-w-0">
        <Link
          to="/posts/$id"
          params={{ id: String(post.id) }}
          search={linkSearch}
          aria-label={mediaLabel(post)}
          className="group relative flex aspect-[3/4] w-full items-center justify-center overflow-hidden rounded bg-card text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {thumbnail ? (
            <TileImage src={new URL(thumbnail, SITE).href} blurred={hidden} />
          ) : (
            <span className="px-2 text-center text-muted-foreground text-xs">
              Post {post.id}
            </span>
          )}
          {badge ? (
            <span
              aria-hidden
              className="absolute top-1.5 left-1.5 rounded bg-background/90 px-1.5 py-0.5 font-semibold text-[11px] text-foreground leading-tight"
            >
              {badge}
            </span>
          ) : null}
        </Link>
        {hidden ? (
          <NsfwCover
            compact
            onReveal={reveal}
            className="inset-x-0 top-0 bottom-auto aspect-[3/4] rounded"
          />
        ) : null}
      </div>
    );
  }

  const name = card
    ? namesHidden
      ? NSFW_CARD_NAME
      : card.name || "Unnamed card"
    : `Post ${post.id}`;
  const showCreator = layout.size !== "small" && Boolean(card?.creator) && !namesHidden;

  return (
    <div className="relative min-w-0">
      <Link
        to="/posts/$id"
        params={{ id: String(post.id) }}
        search={linkSearch}
        className="group flex w-full min-w-0 flex-col overflow-hidden rounded bg-card text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <div className="relative flex aspect-[3/4] w-full items-center justify-center overflow-hidden bg-secondary">
          {thumbnail ? (
            <TileImage src={new URL(thumbnail, SITE).href} blurred={hidden} />
          ) : (
            <span className="px-2 text-center text-muted-foreground text-xs">
              Post {post.id}
            </span>
          )}
          {badge ? (
            <span className="absolute top-1.5 left-1.5 rounded bg-background/90 px-1.5 py-0.5 font-semibold text-[11px] text-foreground leading-tight">
              {badge}
            </span>
          ) : null}
        </div>
        <div
          className="flex min-w-0 items-baseline gap-2 px-2 py-[5px]"
          style={{ height: CARD_CAPTION_HEIGHT }}
        >
          <span className="min-w-0 flex-1 truncate font-semibold text-[13px] leading-[18px] group-hover:text-primary">
            {name}
          </span>
          {showCreator ? (
            <span className="max-w-[45%] shrink truncate text-[11px] text-muted-foreground leading-[18px]">
              {card?.creator}
            </span>
          ) : null}
        </div>
      </Link>
      {hidden ? (
        <NsfwCover
          compact
          onReveal={reveal}
          className="inset-x-0 top-0 bottom-auto aspect-[3/4] rounded-t"
        />
      ) : null}
    </div>
  );
}

/** Where a tile will be, while it loads: the same size, nothing in it. */
export function TilePlaceholder({ layout }: { layout: TileLayout }) {
  if (layout.mode === "media") {
    return (
      <div
        aria-hidden
        data-placeholder
        className="aspect-[3/4] w-full animate-pulse rounded bg-card"
      />
    );
  }
  return (
    <div
      aria-hidden
      data-placeholder
      className="flex w-full flex-col overflow-hidden rounded bg-card"
    >
      <div className="aspect-[3/4] w-full animate-pulse bg-secondary" />
      <div className="flex items-center px-2" style={{ height: CARD_CAPTION_HEIGHT }}>
        <div className="h-3 w-2/3 animate-pulse rounded bg-muted" />
      </div>
    </div>
  );
}
