import type { ReactNode } from "react";
import { cardDiffSections, LinkedBooksSection, Section } from "@/versions/CardCompare";
import { TextDiff } from "@/versions/TextDiff";
import type { Base, RawCard } from "./drafts";
import { asJson, comparedCard, otherFields, ownTags, withAssetsOf } from "./editing";
import {
  type PostChanges,
  postSections,
  sameNames,
  TagsSection,
} from "./postDifferences";
import { sameList } from "./rawJson";
import { useLinkedBooks } from "./useLinkedBooks";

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

function ListDifference({
  before,
  after,
}: {
  before: readonly number[];
  after: readonly number[];
}) {
  const { name } = useLinkedBooks([...before, ...after]);
  const named = (ids: readonly number[]) => ids.map((id) => ({ id, name: name(id) }));
  return <LinkedBooksSection before={named(before)} after={named(after)} />;
}

/** What saving mine would change of the newest version. */
export function cardDifferences(
  newest: Base,
  mine: { card?: RawCard; lorebooks?: readonly number[]; post: PostChanges },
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
  // the list only when it was changed here: else the newest one stays
  const books = newest.document?.lorebooks;
  if (mine.lorebooks && books && !sameList(books, mine.lorebooks)) {
    sections.push(
      <ListDifference key="lorebooks" before={books} after={mine.lorebooks} />,
    );
  }
  return sections;
}
