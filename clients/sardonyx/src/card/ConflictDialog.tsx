import { useQuery } from "@tanstack/react-query";
import { type ReactNode, useEffect, useRef } from "react";
import { HiddenText, useNsfwHidden } from "@/app/nsfw";
import { ApiErrorMessage } from "@/components/ApiErrorMessage";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import type { Post } from "@/post/queries";
import { CardPicturesKnown } from "@/versions/LinePictures";

const BUTTON = "h-auto min-h-10 whitespace-normal md:min-h-8";

/** The site has a newer version than the one edited: how it differs from mine. */
export function ConflictDialog<Base extends { post: Post }>({
  id,
  attempt,
  what,
  readNewest,
  differences,
  saved,
  busy,
  canSave,
  error,
  onSave,
  onKeep,
  onDiscard,
  returnFocus,
}: {
  id: number;
  /** counts the conflicts: the newest version is read anew for each */
  attempt: number;
  /** what is edited */
  what: "card" | "lorebook";
  readNewest(signal: AbortSignal): Promise<Base>;
  /** what saving mine would change of the newest version */
  differences(newest: Base): ReactNode[];
  /** what of it was saved, and what wasn't */
  saved: string;
  busy: boolean;
  canSave: boolean;
  /** why discarding failed */
  error: unknown;
  onSave(): void;
  onKeep(): void;
  onDiscard(): void;
  returnFocus(): void;
}) {
  const newest = useQuery({
    queryKey: ["edit-newest", id, attempt],
    queryFn: ({ signal }) => readNewest(signal),
    gcTime: 0,
    staleTime: Number.POSITIVE_INFINITY,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    // compared as it was parsed
    structuralSharing: false,
  });
  const { hidden, reveal } = useNsfwHidden(newest.data?.post);
  const keep = useRef<HTMLButtonElement>(null);
  // again for a further conflict, while the dialog stays open
  // biome-ignore lint/correctness/useExhaustiveDependencies: the attempt is what it follows
  useEffect(() => keep.current?.focus(), [attempt]);

  const sections = newest.data && !hidden ? differences(newest.data) : [];
  return (
    <Dialog open onOpenChange={() => busy || onKeep()}>
      <DialogContent
        showCloseButton={false}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          keep.current?.focus();
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          returnFocus();
        }}
        className="top-0 left-0 flex h-dvh max-w-none translate-x-0 translate-y-0 flex-col gap-3 rounded-none border-0 p-4 sm:max-w-none md:top-[50%] md:left-[50%] md:h-auto md:max-h-[min(90dvh,60rem)] md:max-w-[min(960px,calc(100%-2rem))] md:translate-x-[-50%] md:translate-y-[-50%] md:rounded-lg md:border md:p-6"
      >
        <DialogTitle>Changed meanwhile by someone else</DialogTitle>
        <DialogDescription>
          {saved} The other version stays in the {what}&rsquo;s history.
        </DialogDescription>
        <section
          aria-label="Differences"
          aria-busy={newest.isPending}
          // biome-ignore lint/a11y/noNoninteractiveTabindex: scrolled with the keyboard
          tabIndex={0}
          className="flex min-h-0 min-w-0 flex-1 flex-col gap-5 overflow-y-auto border-border border-y py-3 outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {newest.isError ? (
            <ApiErrorMessage error={newest.error} />
          ) : newest.isPending ? (
            <p className="text-muted-foreground text-sm">Reading the newest version…</p>
          ) : hidden ? (
            <HiddenText onReveal={reveal} />
          ) : sections.length === 0 ? (
            <p className="text-muted-foreground text-sm">No differences.</p>
          ) : (
            <>
              <p className="text-muted-foreground text-sm">
                From the newest version (removed) to mine (added).
              </p>
              {what === "card" ? (
                <CardPicturesKnown postId={id}>{sections}</CardPicturesKnown>
              ) : (
                sections
              )}
            </>
          )}
        </section>
        {error ? <ApiErrorMessage error={error} /> : null}
        <div className="flex flex-wrap gap-2 md:justify-end">
          {newest.isError ? null : (
            <>
              <Button
                type="button"
                variant="outline"
                className={BUTTON}
                disabled={busy || newest.isPending}
                onClick={onDiscard}
              >
                Discard mine
              </Button>
              <Button
                type="button"
                variant="outline"
                className={BUTTON}
                disabled={busy || newest.isPending || !canSave}
                onClick={onSave}
              >
                Save mine as the newest version
              </Button>
            </>
          )}
          {/* never disabled: it holds the focus */}
          <Button
            ref={keep}
            type="button"
            className={BUTTON}
            aria-disabled={busy || undefined}
            onClick={() => busy || onKeep()}
          >
            Keep editing
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
