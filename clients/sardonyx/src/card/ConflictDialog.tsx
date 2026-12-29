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
import { type changes, tagNames } from "@/post/edit";
import { SAFETY_LABELS } from "@/post/PostFields";
import type { Post } from "@/post/queries";
import { cardDiffSections, ListDiff, Section } from "@/versions/CardCompare";
import { CardPicturesKnown } from "@/versions/LinePictures";
import { TextDiff } from "@/versions/TextDiff";
import type { Base, RawCard } from "./drafts";
import { asJson, comparedCard, otherFields, ownTags, withAssetsOf } from "./editing";

type PostChanges = ReturnType<typeof changes>;

/** What a list of tags lost and gained; the site's names ignore case. */
function TagsSection({
  title,
  before,
  after,
}: {
  title: string;
  before: string[];
  after: string[];
}) {
  const without = (names: string[], others: string[]) => {
    const known = new Set(others.map((name) => name.toLowerCase()));
    return names.filter((name) => !known.has(name.toLowerCase()));
  };
  return (
    <Section title={title}>
      <ListDiff added={without(after, before)} removed={without(before, after)} />
    </Section>
  );
}

const sameNames = (left: string[], right: string[]) => {
  const key = (names: string[]) =>
    names
      .map((name) => name.toLowerCase())
      .sort()
      .join("\n");
  return key(left) === key(right);
};

/** The post's fields that the edit changes, where the newest has others. */
function postSections(newest: Post, mine: PostChanges): ReactNode[] {
  const sections: ReactNode[] = [];
  const tags = tagNames(newest);
  if (mine.tags && !sameNames(tags, mine.tags)) {
    sections.push(
      <TagsSection key="tags" title="Tags" before={tags} after={mine.tags} />,
    );
  }
  const listed = (value: boolean) => (value ? "Listed" : "Not listed");
  const safety = newest.safety ?? "safe";
  const texts: [string, string, string | undefined][] = [
    [
      "Safety",
      SAFETY_LABELS[safety as keyof typeof SAFETY_LABELS] ?? safety,
      mine.safety && SAFETY_LABELS[mine.safety],
    ],
    ["Source", newest.source ?? "", mine.source],
    [
      "Listed",
      listed(newest.listed ?? true),
      mine.listed === undefined ? undefined : listed(mine.listed),
    ],
  ];
  for (const [title, before, after] of texts) {
    if (after !== undefined && after !== before) {
      sections.push(
        <Section key={`post-${title}`} title={title}>
          <TextDiff oldText={before} newText={after} />
        </Section>,
      );
    }
  }
  return sections;
}

/** The fields no comparison of versions shows, as JSON. */
function otherSections(newest: RawCard, mine: RawCard): ReactNode[] {
  const before = new Map(otherFields(newest));
  const after = new Map(otherFields(mine));
  const json = (fields: Map<string, unknown>, name: string) =>
    fields.has(name) ? asJson(fields.get(name)) : "";
  return [...new Set([...before.keys(), ...after.keys()])]
    .map((name) => [name, json(before, name), json(after, name)] as const)
    .filter(([, old, now]) => old !== now)
    .map(([name, old, now]) => (
      <Section key={`other-${name}`} title={name}>
        <TextDiff oldText={old} newText={now} />
      </Section>
    ));
}

/** What saving mine would change of the newest version. */
function differences(
  newest: Base,
  mine: { card: RawCard | null; post: PostChanges },
): ReactNode[] {
  const sections = postSections(newest.post, mine.post);
  if (mine.card && newest.document) {
    const theirs = newest.document.card;
    // as it would be saved
    const card = withAssetsOf(mine.card, theirs);
    sections.push(...cardDiffSections(comparedCard(theirs), comparedCard(card)));
    const [before, after] = [ownTags(theirs), ownTags(card)];
    if (!sameNames(before, after)) {
      sections.push(
        <TagsSection
          key="own-tags"
          title="Tags in the original file"
          before={before}
          after={after}
        />,
      );
    }
    sections.push(...otherSections(theirs, card));
  }
  return sections;
}

const BUTTON = "h-auto min-h-10 whitespace-normal md:min-h-8";

/** The site has a newer version than the one edited: how it differs from mine. */
export function ConflictDialog({
  id,
  attempt,
  readNewest,
  mine,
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
  readNewest(signal: AbortSignal): Promise<Base>;
  /** what is left to save */
  mine: { card: RawCard | null; post: PostChanges };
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
    queryKey: ["edit-card-newest", id, attempt],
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

  const sections = newest.data && !hidden ? differences(newest.data, mine) : [];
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
          {saved} The other version stays in the card&rsquo;s history.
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
              <CardPicturesKnown postId={id}>{sections}</CardPicturesKnown>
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
