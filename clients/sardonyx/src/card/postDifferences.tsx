import type { ReactNode } from "react";
import { type changes, tagNames } from "@/post/edit";
import { SAFETY_LABELS } from "@/post/PostFields";
import type { Post } from "@/post/queries";
import { ListDiff, Section } from "@/versions/CardCompare";
import { TextDiff } from "@/versions/TextDiff";

export type PostChanges = ReturnType<typeof changes>;

/** What a list of tags lost and gained; the site's names ignore case. */
export function TagsSection({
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

export const sameNames = (left: string[], right: string[]) => {
  const key = (names: string[]) =>
    names
      .map((name) => name.toLowerCase())
      .sort()
      .join("\n");
  return key(left) === key(right);
};

/** The post's fields that the edit changes, where the newest has others. */
export function postSections(newest: Post, mine: PostChanges): ReactNode[] {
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
