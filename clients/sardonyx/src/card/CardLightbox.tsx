import { Link } from "@tanstack/react-router";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import {
  type KeyboardEvent,
  type MouseEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { BLURRED, NsfwCover, useNsfwHidden } from "@/app/nsfw";
import {
  Dialog,
  DialogDescription,
  DialogFullscreenContent,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import type { Card, Post, TypedRelation } from "@/post/queries";
import type { PostSearch } from "@/post/search";
import { cardMainMedia } from "./CardPictures";

const SITE = new URL(import.meta.env.BASE_URL, document.baseURI);
const siteUrl = (url: string) => new URL(url, SITE).href;

export type LightboxState = { kind: "main" } | { kind: "gallery"; index: number };

interface ResolvedItem {
  label: string;
  alt: string;
  isVideo: boolean;
  contentUrl: string | null;
  thumbnailUrl: string | null;
  libraryPostId: number | null;
  nsfwTarget: { id?: number; nsfw?: boolean } | undefined;
}

function resolveMain(
  post: Post,
  avatar: Card["avatar"] | undefined,
  title: string,
): ResolvedItem {
  const media = cardMainMedia(post, avatar);
  return {
    label: title,
    alt: title,
    isVideo: media.isVideo,
    contentUrl: media.contentUrl ? siteUrl(media.contentUrl) : null,
    thumbnailUrl:
      (media.thumbnailUrl ?? post.thumbnailUrl)
        ? siteUrl((media.thumbnailUrl ?? post.thumbnailUrl) as string)
        : null,
    libraryPostId: avatar?.id != null && avatar.listed === true ? avatar.id : null,
    nsfwTarget: post,
  };
}

function resolveGallery(
  relation: TypedRelation,
  index: number,
  total: number,
): ResolvedItem {
  const related = relation.post;
  const label = `Gallery picture ${index + 1} of ${total}`;
  const isVideo = Boolean(
    (related?.type === "video" || related?.mimeType?.startsWith("video/")) &&
      related?.contentUrl,
  );
  return {
    label,
    alt: relation.label || label,
    isVideo,
    contentUrl: related?.contentUrl ? siteUrl(related.contentUrl) : null,
    thumbnailUrl: related?.thumbnailUrl ? siteUrl(related.thumbnailUrl) : null,
    libraryPostId: related?.id ?? null,
    nsfwTarget: related,
  };
}

function isMediaOrInputFocused(target: EventTarget | null): boolean {
  const active = document.activeElement;
  if (active instanceof HTMLElement && active.tagName === "VIDEO") {
    return true;
  }
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  return (
    target.isContentEditable ||
    ["INPUT", "TEXTAREA", "SELECT", "VIDEO"].includes(target.tagName) ||
    target.closest("video") !== null
  );
}

/**
 * Full-screen dark enlarged picture viewer for a card's main picture or
 * gallery-of pictures. Built on Radix Dialog for focus trapping, scroll lock
 * and Esc dismissal; returns focus to the button that opened it.
 */
export function CardLightbox({
  state,
  post,
  avatar,
  title,
  gallery,
  pictureSearch,
  opener,
  onChange,
  onClose,
}: {
  state: LightboxState | null;
  post: Post;
  avatar: Card["avatar"] | undefined;
  title: string;
  gallery: readonly TypedRelation[];
  pictureSearch?: PostSearch;
  opener: HTMLElement | null;
  onChange(next: LightboxState): void;
  onClose(): void;
}) {
  const stageRef = useRef<HTMLDivElement>(null);
  const lastOpenerRef = useRef<HTMLElement | null>(null);
  if (opener) {
    lastOpenerRef.current = opener;
  }
  const [natural, setNatural] = useState<{
    src: string;
    width: number;
    height: number;
  } | null>(null);

  const isGallery = state?.kind === "gallery";
  const safeIndex =
    isGallery && gallery.length > 0
      ? Math.max(0, Math.min(state.index, gallery.length - 1))
      : 0;
  const currentRelation = isGallery ? gallery[safeIndex] : undefined;
  const open = state !== null && (!isGallery || currentRelation !== undefined);

  const item: ResolvedItem =
    isGallery && currentRelation
      ? resolveGallery(currentRelation, safeIndex, gallery.length)
      : resolveMain(post, avatar, title);

  const { hidden, reveal } = useNsfwHidden(item.nsfwTarget);

  const recordLoaded = useCallback((img: HTMLImageElement, src: string) => {
    if (img.naturalWidth > 0 && img.naturalHeight > 0) {
      setNatural((current) =>
        current?.src === src &&
        current.width === img.naturalWidth &&
        current.height === img.naturalHeight
          ? current
          : { src, width: img.naturalWidth, height: img.naturalHeight },
      );
    }
  }, []);

  const src = item.contentUrl ?? item.thumbnailUrl;
  const imgRef = useCallback(
    (img: HTMLImageElement | null) => {
      if (img && src && img.complete && img.naturalWidth > 0) {
        recordLoaded(img, src);
      }
    },
    [recordLoaded, src],
  );

  // Reset stage scroll when switching between gallery pictures.
  // biome-ignore lint/correctness/useExhaustiveDependencies: reset scroll on picture change
  useEffect(() => {
    if (stageRef.current) {
      stageRef.current.scrollTop = 0;
    }
  }, [state?.kind, safeIndex]);

  const canPrev = isGallery && safeIndex > 0;
  const canNext = isGallery && safeIndex + 1 < gallery.length;

  const stepPrev = useCallback(() => {
    if (canPrev) {
      onChange({ kind: "gallery", index: safeIndex - 1 });
    }
  }, [canPrev, onChange, safeIndex]);

  const stepNext = useCallback(() => {
    if (canNext) {
      onChange({ kind: "gallery", index: safeIndex + 1 });
    }
  }, [canNext, onChange, safeIndex]);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (
      !isGallery ||
      event.defaultPrevented ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      isMediaOrInputFocused(event.target)
    ) {
      return;
    }
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      stepPrev();
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      stepNext();
    }
  };

  const onBackdropClick = (event: MouseEvent<HTMLDivElement>) => {
    if (event.target === event.currentTarget) {
      onClose();
    }
  };

  const dims = src && natural?.src === src ? natural : null;
  const veryLong = dims !== null && dims.height > dims.width * 2;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          onClose();
        }
      }}
    >
      <DialogFullscreenContent
        onKeyDown={onKeyDown}
        onCloseAutoFocus={(event) => {
          const target = lastOpenerRef.current;
          lastOpenerRef.current = null;
          if (target?.isConnected) {
            event.preventDefault();
            target.focus();
          }
        }}
        className="flex flex-col bg-[#0c0c0c]/95 text-[#f2f2f2]"
      >
        <DialogTitle className="sr-only">
          {isGallery ? item.label : `Enlarged picture: ${item.label}`}
        </DialogTitle>
        <DialogDescription className="sr-only">
          {isGallery
            ? "Use the left and right arrows to move between gallery pictures, or press Escape to close."
            : "Press Escape or click outside the picture to close."}
        </DialogDescription>

        {/* Top bar: stays reachable while a long picture scrolls */}
        <div className="flex shrink-0 items-center gap-3 px-4 py-1">
          <span className="min-w-0 flex-1 truncate text-[#a8a8a8] text-xs">
            {item.label}
          </span>
          {item.libraryPostId !== null ? (
            <Link
              to="/posts/$id"
              params={{ id: String(item.libraryPostId) }}
              search={pictureSearch}
              onClick={onClose}
              className="inline-flex min-h-11 shrink-0 items-center px-1 text-[#8fb8d3] text-xs underline-offset-4 hover:text-[#f2f2f2] hover:underline focus-visible:outline-2 focus-visible:outline-[#f2f2f2]"
            >
              Open in Library
            </Link>
          ) : null}
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="flex size-11 shrink-0 cursor-pointer items-center justify-center border-0 bg-transparent p-0 text-[#f2f2f2] hover:text-white focus-visible:outline-2 focus-visible:outline-[#f2f2f2]"
          >
            <X className="size-5" strokeWidth={1.75} aria-hidden />
          </button>
        </div>

        {/* Fixed edge arrows for gallery navigation: stay reachable while scrolling */}
        {isGallery ? (
          <>
            <button
              type="button"
              aria-label="Previous picture"
              disabled={!canPrev}
              onClick={stepPrev}
              className="fixed top-1/2 left-1 z-10 flex h-16 w-11 -translate-y-1/2 cursor-pointer items-center justify-center border-0 bg-transparent p-0 text-[#f2f2f2] hover:text-white focus-visible:outline-2 focus-visible:outline-[#f2f2f2] disabled:pointer-events-none disabled:opacity-25"
            >
              <ChevronLeft className="size-7" strokeWidth={1.75} aria-hidden />
            </button>
            <button
              type="button"
              aria-label="Next picture"
              disabled={!canNext}
              onClick={stepNext}
              className="fixed top-1/2 right-1 z-10 flex h-16 w-11 -translate-y-1/2 cursor-pointer items-center justify-center border-0 bg-transparent p-0 text-[#f2f2f2] hover:text-white focus-visible:outline-2 focus-visible:outline-[#f2f2f2] disabled:pointer-events-none disabled:opacity-25"
            >
              <ChevronRight className="size-7" strokeWidth={1.75} aria-hidden />
            </button>
          </>
        ) : null}

        {/* Scrollable picture stage */}
        {/* biome-ignore lint/a11y/noStaticElementInteractions: backdrop click beside the picture dismisses the dialog alongside Esc and the Close button */}
        {/* biome-ignore lint/a11y/useKeyWithClickEvents: keyboard dismissal is handled by Esc on Dialog */}
        <div
          ref={stageRef}
          data-slot="lightbox-stage"
          onClick={onBackdropClick}
          className={cn(
            "min-h-0 flex-1 overflow-y-auto overflow-x-hidden pb-4",
            isGallery ? "px-12" : "px-4",
          )}
        >
          {/* biome-ignore lint/a11y/noStaticElementInteractions: click beside the picture dismisses the dialog */}
          {/* biome-ignore lint/a11y/useKeyWithClickEvents: keyboard dismissal is handled by Esc on Dialog */}
          <div
            onClick={onBackdropClick}
            className={cn(
              "flex min-h-full w-full justify-center",
              veryLong ? "items-start" : "items-center",
            )}
          >
            {hidden ? (
              <div className="relative aspect-[3/4] w-[min(360px,80vw)] overflow-hidden rounded border border-white/15 bg-[#1c1c1c]">
                {item.thumbnailUrl ? (
                  <img
                    src={item.thumbnailUrl}
                    alt=""
                    className={cn("size-full object-cover", BLURRED)}
                  />
                ) : null}
                <NsfwCover onReveal={reveal} />
              </div>
            ) : item.isVideo && item.contentUrl ? (
              // biome-ignore lint/a11y/useMediaCaption: the site has no captions for its videos
              <video
                key={item.contentUrl}
                controls
                preload="metadata"
                src={item.contentUrl}
                poster={item.thumbnailUrl ?? undefined}
                className="block max-h-[calc(100vh-4.5rem)] max-w-full rounded bg-black"
              />
            ) : src ? (
              <img
                key={src}
                ref={imgRef}
                src={src}
                alt={item.alt}
                onLoad={(event) => recordLoaded(event.currentTarget, src)}
                className={cn(
                  "block h-auto w-auto max-w-full rounded",
                  !veryLong && "max-h-[calc(100vh-4.5rem)] object-contain",
                )}
              />
            ) : null}
          </div>
        </div>
      </DialogFullscreenContent>
    </Dialog>
  );
}
