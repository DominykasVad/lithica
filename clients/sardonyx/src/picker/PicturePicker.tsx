import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { type ReactNode, useId, useRef, useState } from "react";
import { useCanUpload } from "@/app/privileges";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { useSeenPart } from "@/lib/seenPart";
import { cn } from "@/lib/utils";
import { fetchPosts } from "@/library/posts";
import { SearchBox } from "@/library/SearchBox";
import { typedRelationsQuery } from "@/post/queries";
import type { Batch } from "@/upload/send";
import { Failed } from "./Failed";
import { PictureTiles } from "./PictureTiles";
import { PICTURE_FIELDS, type Picture, pictureQuery, picturesOf } from "./pictures";
import { UploadPicture } from "./UploadPicture";
import { usePictureUpload } from "./usePictureUpload";

/** Pictures of the Library asked for at a time. */
export const PAGE = 60;
export const MAX_DESCRIPTION = 200;

const BUTTON = "h-10 md:h-8";
const NOTE = "text-muted-foreground text-sm";

interface Choosing {
  chosen: number | null;
  onChoose(picture: Picture): void;
}

/** The pictures of the Library that the searched words find. */
function LibraryPictures({ query, ...choosing }: Choosing & { query: string }) {
  const asked = pictureQuery(query);
  const posts = useInfiniteQuery({
    queryKey: ["posts", "picture-picker", asked],
    queryFn: ({ pageParam, signal }) =>
      fetchPosts(asked, pageParam, PAGE, PICTURE_FIELDS, signal),
    initialPageParam: 0,
    getNextPageParam: (last, _pages, offset) =>
      offset + PAGE < (last.total ?? 0) ? offset + PAGE : undefined,
  });
  // a picture added meanwhile moves the others on: one may come twice
  const pictures = picturesOf(
    posts.data?.pages.flatMap((page) => page.results ?? []) ?? [],
  );
  return (
    <div className="flex flex-col gap-3">
      {pictures.length > 0 ? (
        <PictureTiles
          label="Pictures of the Library"
          pictures={pictures}
          {...choosing}
        />
      ) : posts.isPending ? (
        <p className={NOTE}>Loading…</p>
      ) : posts.isSuccess ? (
        <p role="status" className={NOTE}>
          No pictures found.
        </p>
      ) : null}
      {posts.isError ? (
        <Failed
          error={posts.error}
          busy={posts.isFetching}
          onRetry={() =>
            posts.isFetchNextPageError ? posts.fetchNextPage() : posts.refetch()
          }
        />
      ) : posts.hasNextPage ? (
        <Button
          type="button"
          variant="outline"
          className={cn(BUTTON, "self-center")}
          aria-disabled={posts.isFetchingNextPage || undefined}
          onClick={() => posts.isFetchingNextPage || posts.fetchNextPage()}
        >
          {posts.isFetchingNextPage ? "Loading…" : "Show more"}
        </Button>
      ) : null}
    </div>
  );
}

/** The pictures related to the card, whatever for. */
function CardPictures({ card, ...choosing }: Choosing & { card: number }) {
  const relations = useQuery(typedRelationsQuery(card));
  const pictures = picturesOf(relations.data?.results?.map((one) => one.post) ?? []);
  if (relations.isPending) {
    return <p className={NOTE}>Loading…</p>;
  }
  return (
    <div className="flex flex-col gap-3">
      {relations.isError ? (
        <Failed
          error={relations.error}
          busy={relations.isFetching}
          onRetry={() => relations.refetch()}
        />
      ) : null}
      {pictures.length > 0 ? (
        <PictureTiles label="This card's pictures" pictures={pictures} {...choosing} />
      ) : relations.isSuccess ? (
        <p className={NOTE}>This card has no pictures yet.</p>
      ) : null}
    </div>
  );
}

const SOURCES = [
  { id: "library", label: "Library" },
  { id: "card", label: "This card's" },
  { id: "upload", label: "Upload" },
] as const;

type Source = (typeof SOURCES)[number]["id"];

/**
 * The dialog to choose one picture: of the Library, of a card's own, or a new
 * file. It says which, and knows nothing of what the picture is for.
 */
export function PicturePicker({
  card,
  batch,
  onInsert,
  onClose,
  returnFocus,
}: {
  /** the post of the card whose own pictures are offered */
  card: number;
  /** the safety and the tags an uploaded picture gets */
  batch: Pick<Batch, "safety" | "tags">;
  onInsert(picture: Picture, description: string): void;
  onClose(): void;
  /** called once the dialog is closed */
  returnFocus(): void;
}) {
  const id = useId();
  const [dialog, setDialog] = useState<HTMLDivElement | null>(null);
  useSeenPart(dialog);
  const [source, setSource] = useState<Source>("library");
  const [chosen, setChosen] = useState<Picture | null>(null);
  const [description, setDescription] = useState("");
  // what is typed, and what was searched for
  const [typed, setTyped] = useState("");
  const [query, setQuery] = useState("");
  const canUpload = useCanUpload() === true;
  // a picture chosen while the file was on its way is meant
  const before = useRef<Picture | null>(null);
  const uploading = usePictureUpload(batch, (picture) =>
    setChosen((now) => (now === before.current ? picture : now)),
  );
  const choosing: Choosing = { chosen: chosen?.id ?? null, onChoose: setChosen };

  const shown: Record<Source, () => ReactNode> = {
    library: () => <LibraryPictures query={query} {...choosing} />,
    card: () => <CardPictures card={card} {...choosing} />,
    upload: () => (
      <UploadPicture
        uploading={{
          ...uploading,
          upload: (file) => {
            before.current = chosen;
            return uploading.upload(file);
          },
        }}
        {...choosing}
      />
    ),
  };
  const sources = SOURCES.filter((one) => one.id !== "upload" || canUpload);

  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent
        ref={setDialog}
        showCloseButton={false}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          returnFocus();
        }}
        onEscapeKeyDown={(event) => {
          // the first Escape is the list's of suggested tags
          if (
            event.target instanceof Element &&
            event.target.getAttribute("aria-expanded") === "true"
          ) {
            event.preventDefault();
          }
        }}
        className="top-[var(--seen-top,0px)] left-0 flex h-[var(--seen-height,100dvh)] max-w-none translate-none flex-col gap-3 rounded-none border-0 p-3 sm:max-w-none md:top-[50%] md:left-[50%] md:h-[min(90dvh,52rem)] md:max-w-[min(960px,calc(100%-2rem))] md:translate-x-[-50%] md:translate-y-[-50%] md:rounded-lg md:border md:p-5"
      >
        <DialogTitle>Insert a picture</DialogTitle>
        <DialogDescription className="sr-only">
          Choose one picture, then Insert.
        </DialogDescription>
        {/* biome-ignore lint/a11y/useSemanticElements: a group of toggle buttons, not a form's fieldset */}
        <div
          role="group"
          aria-label="Pictures from"
          className="inline-flex shrink-0 self-start overflow-hidden rounded-md border border-control-border"
        >
          {sources.map((one, i) => (
            <button
              key={one.id}
              type="button"
              aria-pressed={source === one.id}
              onClick={() => setSource(one.id)}
              className={cn(
                "h-10 px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset md:h-7 md:text-xs",
                i > 0 && "border-control-border border-l",
                source === one.id
                  ? "bg-primary font-semibold text-primary-foreground"
                  : "bg-card text-foreground hover:bg-muted",
              )}
            >
              {one.label}
            </button>
          ))}
        </div>
        {source === "library" ? (
          <SearchBox
            value={typed}
            onChange={setTyped}
            onSubmit={() => setQuery(typed.trim())}
          />
        ) : null}
        <section
          // a new list starts at its top
          key={`${source} ${query}`}
          aria-label="Pictures"
          className="min-h-0 flex-1 overflow-y-auto border-border border-y py-3"
        >
          {shown[source]()}
        </section>
        <div className="flex shrink-0 flex-col gap-1.5">
          <div className="flex items-baseline justify-between gap-2">
            <label htmlFor={`${id}-description`} className="font-semibold text-sm">
              Description{" "}
              <span className="font-normal text-muted-foreground">(optional)</span>
            </label>
            <span role="status" className="text-muted-foreground text-xs">
              {chosen ? `Chosen: #${chosen.id}` : null}
            </span>
          </div>
          <input
            id={`${id}-description`}
            type="text"
            autoComplete="off"
            maxLength={MAX_DESCRIPTION}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            className="h-10 w-full min-w-0 rounded-md border border-control-border bg-card px-2.5 text-base text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring md:h-8 md:text-sm"
          />
        </div>
        <div className="flex shrink-0 justify-end gap-2">
          <Button type="button" variant="outline" className={BUTTON} onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="button"
            className={BUTTON}
            disabled={!chosen}
            onClick={() => {
              if (chosen) {
                onInsert(chosen, description);
                onClose();
              }
            }}
          >
            Insert
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
