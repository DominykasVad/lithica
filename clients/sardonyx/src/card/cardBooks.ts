/**
 * A card's linked lorebooks in its editor: their order, what is edited of
 * each, what a save sends of them, and what an entry's short form leaves
 * out. The list is the raw document's: it has the ids of lorebooks the user
 * can't see too.
 */
import { changes, draftOf, type EditField } from "@/post/edit";
import { escapeValue } from "@/search/query";
import {
  type BookBase,
  bookDraftsOf,
  changedBook,
  type RestoredBook,
  restoredBookDraft,
  type StoredBookDraft,
} from "./bookDrafts";
import {
  AT_DEPTH,
  type BookProblem,
  bookNumberProblem,
  bookProblem,
  type EntryDraft,
  entryFields,
  isProbabilityOff,
  KEPT_POSITIONS,
  NO_SECONDARY,
  POSITIONS,
  ROLES,
  remembered,
  SECONDARY_LOGIC,
} from "./bookEditing";
import type { Drafts } from "./drafts";
import type { Json } from "./rawJson";
import { isChanged, type Part, type SavedStep } from "./saving";

/** As the server has it. */
export const MAX_BOOKS = 100;

/** The list with a book one place further up or down; the same at its end. */
export function movedBook(
  ids: readonly number[],
  id: number,
  by: -1 | 1,
): readonly number[] {
  const at = ids.indexOf(id);
  const to = at + by;
  return at < 0 || to < 0 || to >= ids.length
    ? ids
    : ids.toSpliced(at, 1).toSpliced(to, 0, id);
}

const withList = (
  draft: Drafts,
  change: (ids: readonly number[]) => readonly number[],
): Drafts =>
  draft.lorebooks ? { ...draft, lorebooks: change(draft.lorebooks) } : draft;

export const moveBook = (draft: Drafts, id: number, by: -1 | 1): Drafts =>
  withList(draft, (ids) => movedBook(ids, id, by));

/**
 * Without the link. What was typed in the book stays in `books`, and so in
 * its own draft, but isn't saved with the card.
 */
export const unlinkBook = (draft: Drafts, id: number): Drafts =>
  withList(draft, (ids) => ids.filter((one) => one !== id));

/** The book at the end of the list, read anew: also after it was unlinked here. */
export function linkBook(draft: Drafts, id: number): Drafts {
  if (
    !draft.lorebooks ||
    draft.lorebooks.includes(id) ||
    draft.lorebooks.length >= MAX_BOOKS
  ) {
    return draft;
  }
  return withList(withoutBook(draft, id), (ids) => [...ids, id]);
}

function withoutBook(draft: Drafts, id: number): Drafts {
  const books = new Map(draft.books);
  books.delete(id);
  return { ...draft, books };
}

export const withBook = (draft: Drafts, id: number, book: RestoredBook): Drafts => ({
  ...draft,
  books: new Map(draft.books).set(id, book),
});

/** A book as it was read, nothing of it edited. */
export const unedited = (base: BookBase): RestoredBook => ({
  base,
  draft: bookDraftsOf(base),
  behind: false,
  gone: false,
});

const changedOf = remembered(({ base, draft }: RestoredBook) =>
  changedBook(base, draft),
);

/** What there is to save of a book. */
export const bookPart = (
  book: number,
  edited: RestoredBook,
  fields: readonly EditField[],
): Part => ({
  book,
  base: edited.base,
  post: changes(edited.base.post, edited.draft.post, fields),
  document: changedOf(edited),
});

/** The linked books with something to save, in the order of the links. */
export const bookParts = (
  { lorebooks, books }: Drafts,
  fields: readonly EditField[],
): Part[] =>
  (lorebooks ?? []).flatMap((id) => {
    const edited = books.get(id);
    const part = edited && bookPart(id, edited, fields);
    return part && isChanged(part) ? [part] : [];
  });

/** What the editor still holds of the books once this went through. */
export function leftAfter(draft: Drafts, step: SavedStep): Drafts {
  const edited = step.book === null ? undefined : draft.books.get(step.book);
  if (step.book === null || !edited) {
    return draft;
  }
  if (step.what === "document" || !step.more) {
    return withoutBook(draft, step.book);
  }
  return withBook(draft, step.book, {
    ...edited,
    base: { ...edited.base, post: step.post },
    draft: { ...edited.draft, post: draftOf(step.post) },
  });
}

/**
 * The books with a draft of their own among these, put back onto the
 * versions they were made on. One whose draft is gone meanwhile, or that
 * can't be read any more (`read` gives null), is not edited.
 */
export async function restoredBooks(
  ids: readonly number[],
  {
    kept,
    read,
    readVersion,
  }: {
    kept(id: number): StoredBookDraft | null;
    read(id: number): Promise<BookBase | null>;
    readVersion(id: number, version: number): Promise<Json | null>;
  },
): Promise<Map<number, RestoredBook>> {
  const books = await Promise.all(
    ids.map(async (id): Promise<[number, RestoredBook] | null> => {
      const stored = kept(id);
      const now = stored && (await read(id));
      return now
        ? [id, await restoredBookDraft(stored, now, (one) => readVersion(id, one))]
        : null;
    }),
  );
  return new Map(books.filter((one) => one !== null));
}

export interface ProblemOfBook extends BookProblem {
  book: number;
  /** the entry's place in the list; undefined for the book itself */
  index?: number;
  /** the tab of the lorebook editor that has it */
  tab: "entries" | "lorebook" | "other";
}

const problemOf = remembered(({ base, draft }: RestoredBook) =>
  base.document && draft.book ? bookProblem(base.document.book, draft.book) : null,
);

/** Why the first of the edited books that can't be saved can't be. */
export function problemOfBooks(
  draft: Drafts,
  parts: readonly Part[],
): ProblemOfBook | null {
  for (const { book: id } of parts) {
    const edited = id === null ? undefined : draft.books.get(id);
    const problem = edited ? problemOf(edited) : null;
    const document = edited?.base.document;
    const book = edited?.draft.book;
    if (id === null || !problem || !document || !book) {
      continue;
    }
    if (problem.entry) {
      const { key } = problem.entry;
      const index = (book.entries ?? []).findIndex((one) => one.key === key);
      return { ...problem, book: id, index, tab: "entries" };
    }
    const isNumber = (["scanDepth", "tokenBudget"] as const).some(
      (name) => bookNumberProblem(document.book, book, name) !== null,
    );
    return { ...problem, book: id, tab: isNumber ? "lorebook" : "other" };
  }
  return null;
}

const nameIn = (options: readonly (readonly [string, string])[], value: string) =>
  options.find(([one]) => one === value)?.[1];

const lower = (text: string) => text.slice(0, 1).toLowerCase() + text.slice(1);

const isSet = (number: string) => number !== "" && number !== "0";

/**
 * What an entry has besides its short form, in a line: only what isn't the
 * default. Regular expressions aren't told: SillyTavern's exports have them
 * on in every entry. Empty when there is nothing.
 */
export function alsoSet(entry: EntryDraft): string {
  const fields = entryFields(entry);
  const secondary = fields.secondaryKeys.length;
  const logic =
    fields.secondaryLogic === NO_SECONDARY
      ? "not used"
      : lower(nameIn(SECONDARY_LOGIC, fields.secondaryLogic) ?? "other use").replace(
          / \(.*/,
          "",
        );
  const position = nameIn([...POSITIONS, ...KEPT_POSITIONS], fields.position);
  const role = nameIn(ROLES, fields.role);
  const parts = [
    secondary > 0 &&
      `${secondary} secondary ${secondary === 1 ? "key" : "keys"} (${logic})`,
    fields.position === AT_DEPTH
      ? `at depth ${fields.depth}${role ? ` as ${lower(role)}` : ""}`
      : fields.position !== "1" && lower(position ?? "another position"),
    fields.order !== "100" && `order ${fields.order}`,
    fields.probability !== "100" &&
      `probability ${fields.probability} %${isProbabilityOff(entry) ? " (not used)" : ""}`,
    ...(["sticky", "cooldown", "delay"] as const).map(
      (name) => isSet(fields[name]) && `${name} ${fields[name]}`,
    ),
    fields.group !== "" && `group “${fields.group}”`,
    fields.groupWeight !== "100" && `group weight ${fields.groupWeight}`,
    fields.caseSensitive === "yes" && "case sensitive",
    fields.caseSensitive === "no" && "not case sensitive",
  ].filter(Boolean);
  return parts.length > 0 ? `Also set: ${parts.join(", ")}.` : "";
}

/** What a field of words searches the linkable lorebooks with. */
export const lorebookSearch = (typed: string) =>
  [
    "kind:lorebook",
    "listed:any",
    ...typed
      .split(/\s+/)
      .filter(Boolean)
      .map((word) => `lorebook-name:*${escapeValue(word)}*`),
  ].join(" ");

/** Said where discarding the card's changes takes those of lorebooks with it. */
export const discardNote = (books: number) =>
  books > 0
    ? `Also discards the changes to ${books} ${books === 1 ? "lorebook" : "lorebooks"}.`
    : undefined;
