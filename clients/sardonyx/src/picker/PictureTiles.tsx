import { useRef } from "react";
import { flushSync } from "react-dom";
import { BLURRED, NsfwCover, useNsfwHidden } from "@/app/nsfw";
import { cn } from "@/lib/utils";
import type { Picture } from "./pictures";

const SITE = new URL(import.meta.env.BASE_URL, document.baseURI);

function Tile({
  picture,
  chosen,
  onChoose,
}: {
  picture: Picture;
  chosen: boolean;
  onChoose(picture: Picture): void;
}) {
  const { hidden, reveal } = useNsfwHidden(picture);
  const button = useRef<HTMLButtonElement>(null);
  return (
    <li className="relative aspect-square min-w-0 overflow-hidden rounded-md">
      <button
        ref={button}
        type="button"
        aria-label={`#${picture.id}`}
        aria-pressed={chosen}
        disabled={hidden}
        onClick={() => onChoose(picture)}
        className="relative block size-full cursor-pointer overflow-hidden rounded-md border border-border bg-card outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset disabled:cursor-default"
      >
        {picture.thumbnailUrl ? (
          <img
            src={new URL(picture.thumbnailUrl, SITE).href}
            alt=""
            loading="lazy"
            className={cn("size-full object-contain", hidden && BLURRED)}
          />
        ) : null}
        <span
          aria-hidden
          className={cn(
            "absolute bottom-1 left-1 rounded px-1.5 py-0.5 text-[11px] leading-tight",
            chosen
              ? "bg-primary font-semibold text-primary-foreground"
              : "bg-background/90 text-foreground",
          )}
        >
          #{picture.id}
        </span>
        {chosen ? (
          <span
            aria-hidden
            className="absolute inset-0 rounded-md border-4 border-primary"
          />
        ) : null}
      </button>
      {hidden ? (
        <NsfwCover
          compact
          onReveal={() => {
            // the cover had the focus, and goes
            flushSync(reveal);
            button.current?.focus();
          }}
          className="rounded-md"
        />
      ) : null}
    </li>
  );
}

/** Pictures to choose one of. */
export function PictureTiles({
  label,
  pictures,
  chosen,
  onChoose,
}: {
  label: string;
  pictures: readonly Picture[];
  chosen: number | null;
  onChoose(picture: Picture): void;
}) {
  return (
    <ul
      aria-label={label}
      className="grid grid-cols-[repeat(auto-fill,minmax(104px,1fr))] gap-1.5 md:grid-cols-[repeat(auto-fill,minmax(132px,1fr))]"
    >
      {pictures.map((picture) => (
        <Tile
          key={picture.id}
          picture={picture}
          chosen={picture.id === chosen}
          onChoose={onChoose}
        />
      ))}
    </ul>
  );
}
