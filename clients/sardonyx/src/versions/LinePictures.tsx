import { useQuery } from "@tanstack/react-query";
import { EyeOff } from "lucide-react";
import { createContext, type ReactNode, useContext, useMemo } from "react";
import { BLURRED, useNsfwHidden, useShowNsfw } from "@/app/nsfw";
import { cn } from "@/lib/utils";
import { cardQuery, postQuery } from "@/post/queries";

const SITE = new URL(import.meta.env.BASE_URL, document.baseURI);

/**
 * The thumbnails of the posts a card names, by post ID, as its answer has
 * them: null for a post that is gone or hidden from this user. The whole is
 * null while the card is read.
 */
type Known = ReadonlyMap<number, string | null>;
const KnownContext = createContext<Known | null>(new Map());

/** Comparisons of this card inside: what it tells of its pictures isn't asked again. */
export function CardPicturesKnown({
  postId,
  children,
}: {
  postId: number;
  children: ReactNode;
}) {
  const { data: card, isPending } = useQuery(cardQuery(postId));
  const known = useMemo(() => {
    const map = new Map<number, string | null>();
    for (const { id, post } of card?.references ?? []) {
      if (id != null) {
        map.set(id, post?.thumbnailUrl ?? null);
      }
    }
    for (const { post } of card?.links ?? []) {
      if (post?.id != null) {
        map.set(post.id, post.thumbnailUrl ?? null);
      }
    }
    return map;
  }, [card]);
  return <KnownContext value={isPending ? null : known}>{children}</KnownContext>;
}

function Thumbnail({ id }: { id: number }) {
  const known = useContext(KnownContext);
  const [showNsfw] = useShowNsfw();
  const thumbnail = known?.get(id);
  // the card's answer doesn't say which of its pictures are NSFW: where that
  // matters, the post is asked
  const enough = thumbnail === null || (thumbnail !== undefined && showNsfw);
  const asked = useQuery({
    ...postQuery(id, "id,thumbnailUrl,nsfw"),
    enabled: known !== null && !enough,
    staleTime: 5 * 60 * 1000,
  }).data;
  const { hidden, reveal } = useNsfwHidden(asked);
  const url = enough ? thumbnail : asked?.thumbnailUrl;
  if (!url) {
    return null;
  }
  return (
    <span className="relative block size-10 shrink-0 overflow-hidden rounded-[3px] bg-secondary">
      <img
        src={new URL(url, SITE).href}
        alt={hidden ? "" : `Post ${id}`}
        width={40}
        height={40}
        loading="lazy"
        className={cn("size-full object-cover", hidden && BLURRED)}
      />
      {hidden ? (
        <button
          type="button"
          aria-label="Show this post"
          onClick={reveal}
          className="absolute inset-0 flex cursor-pointer items-center justify-center bg-background/55 text-foreground hover:bg-background/35 focus-visible:outline-2 focus-visible:outline-ring"
        >
          <EyeOff className="size-3.5" aria-hidden />
        </button>
      ) : null}
    </span>
  );
}

/** The posts a line names as pictures, each once. */
export function picturesIn(line: string): number[] {
  const ids = Array.from(line.matchAll(/lithica:post\/(\d+)\b/g), ([, id]) =>
    Number(id),
  );
  return [...new Set(ids)].filter((id) => Number.isSafeInteger(id) && id > 0);
}

/** Small thumbnails of the posts a line names; nothing from other addresses. */
export function LinePictures({ line }: { line: string }) {
  const ids = picturesIn(line);
  return ids.length > 0 ? (
    <span className="flex max-w-[40%] shrink-0 flex-wrap gap-1 empty:hidden">
      {ids.map((id) => (
        <Thumbnail key={id} id={id} />
      ))}
    </span>
  ) : null;
}
