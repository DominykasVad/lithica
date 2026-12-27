import { EyeOff, ImageOff } from "lucide-react";
import { useEffect, useState } from "react";
import { BLURRED } from "@/app/nsfw";
import { cn } from "@/lib/utils";
import { inTurn } from "./askTags";
import { smallPicture } from "./smallPicture";

/** Pictures made small at the same time: only so many are held decoded. */
const AT_ONCE = 2;

/**
 * Small pictures of card files, by the file's id, each there once it is
 * ready. `files` has to stay the same list. Their URLs are released with
 * the component.
 */
export function useCardPictures(
  files: readonly { id: number; file: File }[],
): ReadonlyMap<number, string> {
  const [urls, setUrls] = useState<ReadonlyMap<number, string>>(new Map());
  useEffect(() => {
    let gone = false;
    const made: string[] = [];
    inTurn(files, AT_ONCE, async ({ id, file }) => {
      const small = gone ? null : await smallPicture(file);
      if (small && !gone) {
        const url = URL.createObjectURL(small);
        made.push(url);
        setUrls((current) => new Map(current).set(id, url));
      }
    });
    return () => {
      gone = true;
      made.forEach((url) => {
        URL.revokeObjectURL(url);
      });
      setUrls(new Map());
    };
  }, [files]);
  return urls;
}

/** A card's picture, a plain placeholder until or unless there is one. */
export function CardPicture({
  url,
  covered,
  className,
}: {
  url: string | undefined;
  /** NSFW and not to be shown: blurred, as elsewhere */
  covered: boolean;
  className?: string;
}) {
  return (
    <span
      data-testid="card-picture"
      className={cn(
        "relative flex shrink-0 items-center justify-center overflow-hidden rounded bg-muted text-muted-foreground",
        className,
      )}
    >
      {url ? (
        <img
          src={url}
          alt=""
          className={cn("size-full object-cover", covered && BLURRED)}
        />
      ) : (
        <ImageOff aria-hidden className="size-4" />
      )}
      {covered ? (
        <span className="absolute inset-0 flex items-center justify-center bg-background/40 text-foreground">
          <EyeOff aria-hidden className="size-4" />
          <span className="sr-only">NSFW picture, hidden</span>
        </span>
      ) : null}
    </span>
  );
}
