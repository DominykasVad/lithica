import { useCallback, useEffect, useRef, useState } from "react";
import { BLURRED, NsfwCover, useNsfwHidden } from "@/app/nsfw";
import { cn } from "@/lib/utils";
import type { Post } from "./queries";

const SITE = new URL(import.meta.env.BASE_URL, document.baseURI);
const siteUrl = (url: string) => new URL(url, SITE).href;

export interface PictureMetrics {
  /** True when the picture is more than twice as tall as wide. */
  veryLong: boolean;
  /** True when clicking shows the picture larger than its fitted size. */
  canZoom: boolean;
}

/**
 * Decide zoom availability and very-long behavior from the loaded picture's
 * own natural dimensions and the free box available to it.
 */
export function pictureMetrics(
  naturalWidth: number,
  naturalHeight: number,
  availWidth: number,
  availHeight: number,
): PictureMetrics {
  if (naturalWidth <= 0 || naturalHeight <= 0 || availWidth <= 0 || availHeight <= 0) {
    return { veryLong: false, canZoom: false };
  }
  const veryLong = naturalHeight > naturalWidth * 2;
  const fitScale = Math.min(1, availWidth / naturalWidth, availHeight / naturalHeight);
  const fittedWidth = naturalWidth * fitScale;
  const fittedHeight = naturalHeight * fitScale;
  if (veryLong) {
    const fullWidth = Math.min(naturalWidth, availWidth);
    const fullHeight = naturalHeight * (fullWidth / naturalWidth);
    return {
      veryLong: true,
      canZoom: fullWidth > fittedWidth + 1 || fullHeight > fittedHeight + 1,
    };
  }
  return {
    veryLong: false,
    canZoom: naturalWidth > fittedWidth + 1 || naturalHeight > fittedHeight + 1,
  };
}

function measureAvail(el: HTMLElement | null) {
  const width = el?.clientWidth || window.innerWidth;
  // Document-relative top of the picture section stays stable while scrolling.
  const top = el ? el.getBoundingClientRect().top + window.scrollY : 0;
  const height = Math.max(240, window.innerHeight - top - 16);
  return { width, height };
}

/**
 * Picture or video on the media post page.
 *
 * Fitted: shown in its own shape, no frame or cropping, bounded by the free
 * width and window height and never enlarged beyond its own size. A click
 * toggles full size only when that is larger than what is shown; very long
 * pictures (>2:1 tall) expand to the free width (never enlarged) so the page
 * scrolls vertically without sideways scrolling.
 */
export function MediaPicture({
  post,
  title,
  onFullSizeChange,
  onLoaded,
}: {
  post: Post;
  title: string;
  onFullSizeChange?(full: boolean): void;
  onLoaded?(): void;
}) {
  const boxRef = useRef<HTMLElement>(null);
  const [avail, setAvail] = useState(() => measureAvail(null));
  const [natural, setNatural] = useState<{
    src: string;
    width: number;
    height: number;
  } | null>(null);
  const [full, setFull] = useState(false);
  const { hidden, reveal } = useNsfwHidden(post);

  const isVideo = Boolean(post.type === "video" && post.contentUrl);
  const isPicture = Boolean(
    (post.type === "image" || post.type === "animation") && post.contentUrl,
  );
  const source = isPicture ? post.contentUrl : post.thumbnailUrl;
  const src = source ? siteUrl(source) : null;

  useEffect(() => {
    const update = () => {
      const next = measureAvail(boxRef.current);
      setAvail((current) =>
        current.width === next.width && current.height === next.height ? current : next,
      );
    };
    update();
    const observer = new ResizeObserver(update);
    if (boxRef.current) {
      observer.observe(boxRef.current);
    }
    window.addEventListener("resize", update);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", update);
    };
  }, []);

  const loadedRef = useRef<string | null>(null);
  const recordLoaded = useCallback(
    (img: HTMLImageElement) => {
      if (!src) {
        return;
      }
      if (img.naturalWidth > 0 && img.naturalHeight > 0) {
        setNatural((current) =>
          current?.src === src &&
          current.width === img.naturalWidth &&
          current.height === img.naturalHeight
            ? current
            : { src, width: img.naturalWidth, height: img.naturalHeight },
        );
      }
      if (loadedRef.current !== src) {
        loadedRef.current = src;
        onLoaded?.();
      }
    },
    [src, onLoaded],
  );

  const imgRef = useCallback(
    (img: HTMLImageElement | null) => {
      if (img?.complete && img.naturalWidth > 0) {
        recordLoaded(img);
      }
    },
    [recordLoaded],
  );

  const dims = natural?.src === src ? natural : null;
  const metrics =
    isPicture && dims
      ? pictureMetrics(dims.width, dims.height, avail.width, avail.height)
      : { veryLong: false, canZoom: false };
  const isFull = full && metrics.canZoom;

  useEffect(() => {
    onFullSizeChange?.(isFull);
    return () => onFullSizeChange?.(false);
  }, [isFull, onFullSizeChange]);

  if (hidden) {
    return (
      <section aria-label="Picture" ref={boxRef} className="min-w-0 flex-1">
        <div className="relative aspect-square w-full max-w-md overflow-hidden rounded-md border bg-muted">
          {post.thumbnailUrl ? (
            <img
              src={siteUrl(post.thumbnailUrl)}
              alt=""
              className={cn("size-full object-cover", BLURRED)}
            />
          ) : null}
          <NsfwCover onReveal={reveal} />
        </div>
      </section>
    );
  }

  if (isVideo && post.contentUrl) {
    const videoSrc = siteUrl(post.contentUrl);
    return (
      <section aria-label="Picture" ref={boxRef} className="min-w-0 flex-1">
        {/* biome-ignore lint/a11y/useMediaCaption: the site has no captions for its videos */}
        <video
          controls
          preload="metadata"
          src={videoSrc}
          poster={post.thumbnailUrl ? siteUrl(post.thumbnailUrl) : undefined}
          onLoadedMetadata={() => {
            if (loadedRef.current !== videoSrc) {
              loadedRef.current = videoSrc;
              onLoaded?.();
            }
          }}
          style={{ maxHeight: avail.height }}
          className="block h-auto w-auto max-w-full rounded-md bg-muted"
        />
      </section>
    );
  }

  if (!src) {
    return <section aria-label="Picture" ref={boxRef} className="min-w-0 flex-1" />;
  }

  const image = (
    <img
      ref={imgRef}
      src={src}
      alt={title}
      onLoad={(event) => recordLoaded(event.currentTarget)}
      style={isFull ? undefined : { maxHeight: avail.height }}
      className={cn(
        "block h-auto w-auto rounded-md",
        isFull && !metrics.veryLong ? "max-w-none" : "max-w-full",
      )}
    />
  );

  return (
    <section
      aria-label="Picture"
      ref={boxRef}
      className={cn("min-w-0 flex-1", isFull && !metrics.veryLong && "overflow-x-auto")}
    >
      {isPicture && metrics.canZoom ? (
        <button
          type="button"
          aria-label={
            isFull ? "Fit the picture to the page" : "Show the picture at full size"
          }
          aria-pressed={isFull}
          onClick={() => setFull((now) => !now)}
          className={cn(
            "block rounded-md focus-visible:outline-2 focus-visible:outline-ring",
            isFull && !metrics.veryLong ? "max-w-none" : "max-w-full",
            isFull ? "cursor-zoom-out" : "cursor-zoom-in",
          )}
        >
          {image}
        </button>
      ) : (
        image
      )}
    </section>
  );
}
