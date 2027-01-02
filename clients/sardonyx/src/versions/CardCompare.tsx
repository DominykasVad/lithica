import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { greetingName, groupGreetingName } from "@/card/greetings";
import { notePlacement } from "@/card/lorebook";
import { ApiErrorMessage } from "@/components/ApiErrorMessage";
import { Button } from "@/components/ui/button";
import {
  type CardAvatar,
  type CardVersion,
  cardDocumentVersionQuery,
} from "@/post/queries";
import { CompareBar } from "./CompareBar";
import { CardPicturesKnown } from "./LinePictures";
import { TextDiff } from "./TextDiff";

const SITE = new URL(import.meta.env.BASE_URL, document.baseURI);
const siteUrl = (url: string) => new URL(url, SITE).href;

function AvatarBox({
  label,
  avatar,
}: {
  label: string;
  avatar: CardAvatar | null | undefined;
}) {
  return (
    <div className="flex flex-col items-start gap-1.5">
      <span className="text-muted-foreground text-xs">{label}</span>
      {avatar?.thumbnailUrl ? (
        <img
          src={siteUrl(avatar.thumbnailUrl)}
          alt={label}
          className="size-24 rounded-xl border object-cover"
        />
      ) : (
        <span className="flex size-24 items-center justify-center rounded-xl border bg-muted text-muted-foreground text-xs">
          None
        </span>
      )}
    </div>
  );
}

/** What was added to and removed from a list of names. */
export function ListDiff({ added, removed }: { added: string[]; removed: string[] }) {
  return (
    <ul className="flex flex-col gap-1 rounded-xl border bg-background p-2 font-mono text-sm">
      {removed.map((item) => (
        <li
          key={`rem-${item}`}
          className="flex gap-2 rounded border-destructive border-l-2 bg-destructive/15 px-2.5 py-1"
        >
          <span
            aria-hidden="true"
            className="select-none font-semibold text-destructive"
          >
            {"\u2212"}
          </span>
          <span className="sr-only">removed </span>
          <span>{item}</span>
        </li>
      ))}
      {added.map((item) => (
        <li
          key={`add-${item}`}
          className="flex gap-2 rounded border-ok border-l-2 bg-ok/15 px-2.5 py-1"
        >
          <span aria-hidden="true" className="select-none font-semibold text-ok">
            +
          </span>
          <span className="sr-only">added </span>
          <span>{item}</span>
        </li>
      ))}
    </ul>
  );
}

/** One part of a comparison under its name. */
export function Section({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className="font-semibold text-xl">{title}</h2>
      {children}
    </section>
  );
}

/** Greetings compared by their place; added and removed ones whole. */
function greetingSections(
  oldTexts: string[],
  newTexts: string[],
  nameOf: (place: number) => string,
): React.ReactNode[] {
  const sections: React.ReactNode[] = [];
  for (let i = 0; i < Math.max(oldTexts.length, newTexts.length); i++) {
    const oldText = oldTexts[i];
    const newText = newTexts[i];
    if (oldText === newText) {
      continue;
    }
    const change =
      oldText === undefined ? " (added)" : newText === undefined ? " (removed)" : "";
    const title = `${nameOf(i)}${change}`;
    sections.push(
      <Section key={title} title={title}>
        <TextDiff oldText={oldText ?? ""} newText={newText ?? ""} />
      </Section>,
    );
  }
  return sections;
}

export interface LinkedBook {
  id?: number;
  name?: string;
}

const sameBooks = (before: readonly LinkedBook[], after: readonly LinkedBook[]) =>
  before.length === after.length &&
  before.every((book, i) => (book.id ?? 0) === (after[i]?.id ?? 0));

/** The linked lorebooks as added and removed, or the new order of the same ones. */
export function LinkedBooksSection({
  before,
  after,
}: {
  before: readonly LinkedBook[];
  after: readonly LinkedBook[];
}) {
  const labelOf = (book: LinkedBook) =>
    `${book.name || "Unnamed lorebook"} (#${book.id ?? "?"})`;
  const without = (books: readonly LinkedBook[], others: readonly LinkedBook[]) => {
    const ids = new Set(others.map((book) => book.id ?? 0));
    return books.filter((book) => !ids.has(book.id ?? 0)).map(labelOf);
  };
  const removed = without(before, after);
  const added = without(after, before);
  return (
    <Section title="Linked lorebooks">
      <p className="text-muted-foreground text-sm">
        Linked books show their current content in every version.
      </p>
      {added.length > 0 || removed.length > 0 ? (
        <ListDiff added={added} removed={removed} />
      ) : (
        <TextDiff
          oldText={before.map(labelOf).join("\n")}
          newText={after.map(labelOf).join("\n")}
        />
      )}
    </Section>
  );
}

/** What differs between two cards, a section for each field; the versions name their pictures. */
export function cardDiffSections(
  oldCard: CardVersion,
  newCard: CardVersion,
  left = 0,
  right = 0,
): React.ReactNode[] {
  const sections: React.ReactNode[] = [];

  if ((oldCard.avatar?.id ?? null) !== (newCard.avatar?.id ?? null)) {
    sections.push(
      <Section key="avatar" title="Avatar">
        <div className="flex flex-wrap gap-6">
          <AvatarBox label={`Version ${left}`} avatar={oldCard.avatar} />
          <AvatarBox label={`Version ${right}`} avatar={newCard.avatar} />
        </div>
      </Section>,
    );
  }

  // Fields in the viewer's order: header facts, overview, greetings, examples, notes, prompts.
  const textFields: [string, string, string][] = [
    ["Name", oldCard.name ?? "", newCard.name ?? ""],
    ["Nickname", oldCard.nickname ?? "", newCard.nickname ?? ""],
    ["Creator", oldCard.creator ?? "", newCard.creator ?? ""],
    [
      "Character version",
      oldCard.characterVersion ?? "",
      newCard.characterVersion ?? "",
    ],
    ["Spec", oldCard.spec ?? "", newCard.spec ?? ""],
    ["Description", oldCard.description ?? "", newCard.description ?? ""],
    ["Personality", oldCard.personality ?? "", newCard.personality ?? ""],
    ["Scenario", oldCard.scenario ?? "", newCard.scenario ?? ""],
  ];

  for (const [label, oldVal, newVal] of textFields) {
    if (oldVal !== newVal) {
      sections.push(
        <Section key={label} title={label}>
          <TextDiff oldText={oldVal} newText={newVal} />
        </Section>,
      );
    }
  }

  sections.push(
    ...greetingSections(
      [oldCard.firstMessage ?? "", ...(oldCard.alternateGreetings ?? [])],
      [newCard.firstMessage ?? "", ...(newCard.alternateGreetings ?? [])],
      greetingName,
    ),
    ...greetingSections(
      oldCard.groupOnlyGreetings ?? [],
      newCard.groupOnlyGreetings ?? [],
      groupGreetingName,
    ),
  );

  const afterGreetings: [string, string, string][] = [
    ["Example messages", oldCard.exampleMessages ?? "", newCard.exampleMessages ?? ""],
    ["Creator notes", oldCard.creatorNotes ?? "", newCard.creatorNotes ?? ""],
    ["System prompt", oldCard.systemPrompt ?? "", newCard.systemPrompt ?? ""],
    [
      "Post-history instructions",
      oldCard.postHistoryInstructions ?? "",
      newCard.postHistoryInstructions ?? "",
    ],
  ];

  for (const [label, oldVal, newVal] of afterGreetings) {
    if (oldVal !== newVal) {
      sections.push(
        <Section key={label} title={label}>
          <TextDiff oldText={oldVal} newText={newVal} />
        </Section>,
      );
    }
  }

  const oldNote = oldCard.characterNote?.prompt ?? "";
  const newNote = newCard.characterNote?.prompt ?? "";
  const oldPlacement = notePlacement(oldCard);
  const newPlacement = notePlacement(newCard);
  if (oldNote !== newNote || oldPlacement !== newPlacement) {
    sections.push(
      <Section key="note" title="Character's Note">
        {oldNote !== newNote ? <TextDiff oldText={oldNote} newText={newNote} /> : null}
        {oldPlacement !== newPlacement ? (
          <TextDiff oldText={oldPlacement} newText={newPlacement} />
        ) : null}
      </Section>,
    );
  }

  // Tags as added / removed lists
  const oldTags = oldCard.tags ?? [];
  const newTags = newCard.tags ?? [];
  const oldTagSet = new Set(oldTags);
  const newTagSet = new Set(newTags);
  const removedTags = oldTags.filter((tag) => !newTagSet.has(tag));
  const addedTags = newTags.filter((tag) => !oldTagSet.has(tag));
  if (addedTags.length > 0 || removedTags.length > 0) {
    sections.push(
      <Section key="tags" title="Tags">
        <ListDiff added={addedTags} removed={removedTags} />
      </Section>,
    );
  }

  const oldBooks = oldCard.lorebooks ?? [];
  const newBooks = newCard.lorebooks ?? [];
  if (!sameBooks(oldBooks, newBooks)) {
    sections.push(
      <LinkedBooksSection key="lorebooks" before={oldBooks} after={newBooks} />,
    );
  }

  return sections;
}

export function CardCompare({
  postId,
  a,
  b,
  onBack,
}: {
  postId: number;
  a: number;
  b: number;
  onBack(): void;
}) {
  const [swapped, setSwapped] = useState(false);
  const left = swapped ? b : a;
  const right = swapped ? a : b;

  const leftQuery = useQuery(cardDocumentVersionQuery(postId, left));
  const rightQuery = useQuery(cardDocumentVersionQuery(postId, right));

  if (leftQuery.isError || rightQuery.isError) {
    return (
      <div className="flex flex-col items-start gap-3 rounded-2xl border bg-card p-6">
        <ApiErrorMessage error={leftQuery.error ?? rightQuery.error} />
        <Button type="button" variant="outline" size="sm" onClick={onBack}>
          Back to current
        </Button>
      </div>
    );
  }
  if (!leftQuery.data || !rightQuery.data) {
    return (
      <p className="text-muted-foreground">
        Loading versions {left} and {right}…
      </p>
    );
  }

  const sections = cardDiffSections(
    leftQuery.data.card ?? {},
    rightQuery.data.card ?? {},
    left,
    right,
  );

  return (
    <div>
      <CompareBar
        left={left}
        right={right}
        onSwap={() => setSwapped((now) => !now)}
        onBack={onBack}
      />
      <div className="rounded-2xl border bg-card px-5 py-7 sm:px-9">
        {sections.length === 0 ? (
          <p className="text-muted-foreground">No differences.</p>
        ) : (
          <CardPicturesKnown postId={postId}>
            <div className="flex flex-col gap-7">{sections}</div>
          </CardPicturesKnown>
        )}
      </div>
    </div>
  );
}
