/**
 * What one Save sends: the edited lorebooks one after the other, then the
 * editor's own post and document. Of each the post's fields go first, then
 * the document. What didn't change isn't sent, and the first failure ends it.
 */
import { listed } from "@/post/edit";
import type { Post } from "@/post/queries";
import type { PostChanges } from "./postDifferences";

export interface AnyBase {
  post: Post;
  /** null: this user may not edit it */
  document: { version: number } | null;
}

/** What is to be saved of one post. */
export interface Part {
  /** the lorebook's id; null for what the editor itself is about */
  book: number | null;
  base: AnyBase;
  /** the post's fields that changed */
  post: PostChanges;
  /** the document to save; null when nothing of it changed */
  document: object | null;
}

export const isChanged = ({ post, document }: Omit<Part, "base" | "book">) =>
  document !== null || Object.keys(post).length > 0;

/** One request of a save that went through. */
export type SavedStep = { book: number | null } & (
  | {
      what: "post";
      post: Post;
      changes: PostChanges;
      /** its document is still to be sent */
      more: boolean;
    }
  | { what: "document"; post?: Post; version?: number }
);

export interface Site {
  /** the post and its document as they are now */
  read(book: number | null): Promise<AnyBase>;
  putPost(part: Part, version: number): Promise<Post>;
  putDocument(
    part: Part,
    document: object,
    version: number,
  ): Promise<{ post?: Post; version?: number }>;
}

/**
 * Send the parts in their order. `over`: that part goes over what the site
 * has now, not over what was read. `onPart` says which one is next, and
 * `onSaved` what got through, at once: a failure leaves the rest.
 */
export async function saveInOrder(
  parts: readonly Part[],
  site: Site,
  {
    over,
    ontoNewest,
    onPart,
    onSaved,
  }: {
    over: { book: number | null } | null;
    /** what of the newest version the document has to take along */
    ontoNewest(part: Part, document: object, newest: AnyBase): object;
    onPart(part: Part): void;
    onSaved(step: SavedStep): void;
  },
): Promise<void> {
  for (const part of parts) {
    const { book } = part;
    onPart(part);
    let on = part.base;
    let { document } = part;
    if (over && over.book === book) {
      on = await site.read(book);
      document = document && ontoNewest(part, document, on);
    }
    const sent = on.document ? document : null;
    if (Object.keys(part.post).length > 0) {
      const post = await site.putPost(part, on.post.version ?? 0);
      const more = sent !== null;
      onSaved({ book, what: "post", post, changes: part.post, more });
    }
    if (sent && on.document) {
      const saved = await site.putDocument(part, sent, on.document.version);
      onSaved({ book, what: "document", ...saved });
    }
  }
}

/** What was saved of one post since the editor was opened. */
export interface Done {
  book: number | null;
  /** the post's fields */
  fields: readonly string[];
  /** nothing of it is left to save */
  whole: boolean;
  /** the document's new version */
  version?: number;
}

export function withStep(done: readonly Done[], step: SavedStep): Done[] {
  const { book } = step;
  const before = done.find((one) => one.book === book);
  const now: Done =
    step.what === "post"
      ? { book, fields: Object.keys(step.changes), whole: !step.more }
      : { book, fields: before?.fields ?? [], whole: true, version: step.version };
  return [...done.filter((one) => one.book !== book), now];
}

/** How a lorebook is called in a sentence: `lorebook “Gullrock”`. */
export type LabelOf = (book: number) => string;

const capital = (text: string) => text.slice(0, 1).toUpperCase() + text.slice(1);

/** "Saved as version 4. Lorebook “Gullrock” saved as version 6." */
export function savedText(done: readonly Done[], labelOf: LabelOf): string {
  const whole = done.filter((one) => one.whole);
  const text = ({ version }: Done) =>
    version === undefined ? "saved." : `saved as version ${version}.`;
  return [
    ...whole.filter(({ book }) => book === null).map((one) => capital(text(one))),
    ...whole.flatMap((one) =>
      one.book === null ? [] : [`${capital(labelOf(one.book))} ${text(one)}`],
    ),
  ].join(" ");
}

/**
 * What a failed save did and didn't do, by name; null when there is nothing
 * to tell apart: no part of it got through, and there was only one.
 */
export function partlyText(
  done: readonly Done[],
  left: readonly Part[],
  what: "card" | "lorebook",
  labelOf: LabelOf,
): string | null {
  const saved = done.flatMap(({ book, fields, whole }) =>
    book === null
      ? fields
      : whole
        ? [labelOf(book)]
        : [`${listed(fields)} of ${labelOf(book)}`],
  );
  if (saved.length === 0 && left.every(({ book }) => book === null)) {
    return null;
  }
  const notSaved = left.flatMap(({ book, post, document }) =>
    book === null
      ? [...Object.keys(post), ...(document ? [`the ${what}`] : [])]
      : [labelOf(book)],
  );
  return [
    saved.length > 0 ? `Saved: ${listed(saved)}.` : null,
    `Not saved: ${listed(notSaved)}.`,
    "What you typed is still here.",
  ]
    .filter(Boolean)
    .join(" ");
}
