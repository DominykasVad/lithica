import { useEffect, useRef, useState } from "react";
import { BLURRED, NsfwCover, useNsfwHidden } from "@/app/nsfw";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { Card, Post, TypedRelation } from "@/post/queries";

const SITE = new URL(import.meta.env.BASE_URL, document.baseURI);
const siteUrl = (url: string) => new URL(url, SITE).href;

const MIN_TILE_PX = 80;
const GALLERY_GAP_PX = 6;
const COLLAPSED_ROWS = 3;

/** Columns produced by `repeat(auto-fill, minmax(80px, 1fr))` with a 6 px gap. */
export function galleryColumns(width: number): number {
  if (width <= 0) {
    return 4;
  }
  return Math.max(
    1,
    Math.floor((width + GALLERY_GAP_PX) / (MIN_TILE_PX + GALLERY_GAP_PX)),
  );
}

export interface CardMainMedia {
  isVideo: boolean;
  isPicture: boolean;
  contentUrl: string | null | undefined;
  thumbnailUrl: string | null | undefined;
}

/** Resolve the card's main picture/video/thumbnail from its avatar or post file. */
export function cardMainMedia(
  post: Post,
  avatar: Card["avatar"] | undefined,
): CardMainMedia {
  if (avatar) {
    return {
      isVideo: Boolean(avatar.mimeType?.startsWith("video/") && avatar.contentUrl),
      isPicture: Boolean(avatar.mimeType?.startsWith("image/") && avatar.contentUrl),
      contentUrl: avatar.contentUrl,
      thumbnailUrl: avatar.thumbnailUrl,
    };
  }
  return {
    isVideo: Boolean(post.type === "video" && post.contentUrl),
    isPicture: Boolean(
      (post.type === "image" || post.type === "animation") && post.contentUrl,
    ),
    contentUrl: post.contentUrl,
    thumbnailUrl: post.thumbnailUrl,
  };
}

/** Whether the card has a main picture, video or thumbnail to draw. */
export function hasCardMainMedia(
  post: Post,
  avatar: Card["avatar"] | undefined,
): boolean {
  const media = cardMainMedia(post, avatar);
  return Boolean(media.isVideo || media.isPicture || media.thumbnailUrl);
}

/**
 * The card's main picture: width set by its column/window, never by the
 * picture. Taller than 3:4 grows down uncropped; shorter than 3:4 centres on a
 * plain surface with a 3:4 floor (except in the one-column phone layout);
 * smaller than the column stays at its own size, never enlarged.
 */
function CardMainPicture({
  post,
  avatar,
  title,
  onOpen,
}: {
  post: Post;
  avatar: Card["avatar"] | undefined;
  title: string;
  onOpen?(opener: HTMLButtonElement): void;
}) {
  const { hidden, reveal } = useNsfwHidden(post);
  const media = cardMainMedia(post, avatar);

  if (!hasCardMainMedia(post, avatar)) {
    return null;
  }

  if (hidden) {
    const thumb = media.thumbnailUrl ?? post.thumbnailUrl;
    return (
      <div className="relative grid w-full grid-cols-[100%] overflow-hidden rounded border bg-muted">
        <span aria-hidden className="col-start-1 row-start-1 aspect-[3/4] w-full" />
        {thumb ? (
          <img
            src={siteUrl(thumb)}
            alt=""
            className={cn("col-start-1 row-start-1 size-full object-cover", BLURRED)}
          />
        ) : null}
        <NsfwCover onReveal={reveal} />
      </div>
    );
  }

  if (media.isVideo && media.contentUrl) {
    return (
      <div className="grid w-full grid-cols-[100%] items-center justify-items-center overflow-hidden rounded bg-card">
        <span
          aria-hidden
          className="col-start-1 row-start-1 hidden aspect-[3/4] w-full lg:block"
        />
        {/* biome-ignore lint/a11y/useMediaCaption: the site has no captions for its videos */}
        <video
          controls
          preload="metadata"
          src={siteUrl(media.contentUrl)}
          poster={media.thumbnailUrl ? siteUrl(media.thumbnailUrl) : undefined}
          className="col-start-1 row-start-1 block h-auto w-full bg-muted"
        />
      </div>
    );
  }

  const source = media.isPicture ? media.contentUrl : media.thumbnailUrl;
  if (!source) {
    return null;
  }

  const floor = (
    <span
      aria-hidden
      data-slot="picture-floor"
      className="col-start-1 row-start-1 hidden aspect-[3/4] w-full lg:block"
    />
  );

  const picture = (
    <img
      src={siteUrl(source)}
      alt={title}
      className="col-start-1 row-start-1 block h-auto w-auto max-w-full"
    />
  );

  if (!media.isPicture) {
    return (
      <div className="grid w-full grid-cols-[100%] items-center justify-items-center overflow-hidden rounded bg-card">
        {floor}
        {picture}
      </div>
    );
  }

  return (
    <button
      type="button"
      aria-label="Enlarge the picture"
      onClick={(event) => onOpen?.(event.currentTarget)}
      className="grid w-full cursor-zoom-in grid-cols-[100%] items-center justify-items-center overflow-hidden rounded border-0 bg-card p-0 focus-visible:outline-2 focus-visible:outline-ring"
    >
      {floor}
      {picture}
    </button>
  );
}

function GalleryThumb({
  relation,
  index,
  onOpen,
}: {
  relation: TypedRelation;
  index: number;
  onOpen?(index: number, opener: HTMLButtonElement): void;
}) {
  const post = relation.post;
  const { hidden, reveal } = useNsfwHidden(post);
  if (!post?.id) {
    return null;
  }
  const thumb = post.thumbnailUrl
    ? siteUrl(post.thumbnailUrl)
    : !hidden && post.mimeType?.startsWith("image/") && post.contentUrl
      ? siteUrl(post.contentUrl)
      : null;

  return (
    <div className="relative aspect-square overflow-hidden rounded bg-card">
      <button
        type="button"
        aria-label={relation.label || `Enlarge gallery picture ${index + 1}`}
        onClick={(event) => onOpen?.(index, event.currentTarget)}
        className="block size-full cursor-zoom-in border-0 bg-transparent p-0 focus-visible:outline-2 focus-visible:outline-ring"
      >
        {thumb ? (
          <img
            src={thumb}
            alt=""
            loading="lazy"
            className={cn("size-full object-cover", hidden && BLURRED)}
          />
        ) : null}
      </button>
      {hidden ? (
        <NsfwCover compact onReveal={reveal} className="gap-1 rounded p-1" />
      ) : null}
    </div>
  );
}

function CardGallery({
  items,
  onOpen,
}: {
  items: readonly TypedRelation[];
  onOpen?(index: number, opener: HTMLButtonElement): void;
}) {
  const gridRef = useRef<HTMLDivElement>(null);
  const [cols, setCols] = useState(4);
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    const el = gridRef.current;
    if (!el) {
      return;
    }
    const update = () => {
      const next = galleryColumns(el.clientWidth);
      setCols((current) => (current === next ? current : next));
    };
    update();
    if (typeof ResizeObserver === "undefined") {
      return;
    }
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  if (items.length === 0) {
    return null;
  }

  const limit = cols * COLLAPSED_ROWS;
  const shown = expanded || items.length <= limit ? items : items.slice(0, limit);

  return (
    <section aria-label="Gallery" className="flex flex-col gap-1.5">
      <div className="flex items-baseline gap-2">
        <h2 className="font-semibold text-[13px] text-foreground">Gallery</h2>
        <span className="text-muted-foreground">
          {items.length} {items.length === 1 ? "picture" : "pictures"}
        </span>
      </div>
      <div
        ref={gridRef}
        className="grid gap-1.5 [grid-template-columns:repeat(auto-fill,minmax(80px,1fr))]"
      >
        {shown.map((relation, index) => (
          <GalleryThumb
            key={relation.id ?? `${relation.post?.id}-${index}`}
            relation={relation}
            index={index}
            onOpen={onOpen}
          />
        ))}
      </div>
      {shown.length < items.length ? (
        <Button
          type="button"
          variant="outline"
          className="h-10 self-start rounded-md border-control-border text-sm md:h-[26px] md:text-xs"
          onClick={() => setExpanded(true)}
        >
          Show all
        </Button>
      ) : null}
    </section>
  );
}

/** The card page's picture column: main picture (if any) and gallery-of thumbnails. */
export function CardPictures({
  post,
  avatar,
  title,
  gallery,
  onOpenMain,
  onOpenGallery,
}: {
  post: Post;
  avatar: Card["avatar"] | undefined;
  title: string;
  gallery: readonly TypedRelation[];
  onOpenMain?(opener: HTMLButtonElement): void;
  onOpenGallery?(index: number, opener: HTMLButtonElement): void;
}) {
  const hasMain = hasCardMainMedia(post, avatar);
  if (!hasMain && gallery.length === 0) {
    return null;
  }
  return (
    <section
      aria-label="Pictures"
      className="card-col-pictures flex min-w-0 flex-col gap-2.5"
    >
      {hasMain ? (
        <CardMainPicture
          post={post}
          avatar={avatar}
          title={title}
          onOpen={onOpenMain}
        />
      ) : null}
      {gallery.length > 0 ? (
        <CardGallery key={post.id} items={gallery} onOpen={onOpenGallery} />
      ) : null}
    </section>
  );
}
