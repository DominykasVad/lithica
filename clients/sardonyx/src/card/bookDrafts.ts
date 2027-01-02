/**
 * Unsaved changes of the lorebook editor, kept in this browser as those of
 * the card editor are (`drafts.ts`): what differs from the version edited,
 * not the book.
 */
import type { Draft } from "@/post/edit";
import { draftOf } from "@/post/edit";
import type { Post } from "@/post/queries";
import {
  addedEntry,
  type BookDraft,
  type BookFields,
  bookDraftOf,
  bookOtherEdit,
  type EntryDraft,
  type EntryFields,
  editedBook,
  entryFields,
  isEntry,
  withEntryOther,
  withFields,
} from "./bookEditing";
import {
  differing,
  isCount,
  isFlag,
  isStoredPost,
  isText,
  isTime,
  keptAt,
  listOf,
  nullOr,
  optional,
  postOf,
  type StoredPost,
  shape,
  storedPost,
  versionOf,
} from "./drafts";
import { type Json, parseExact } from "./rawJson";

/** What an edit is made on: the post, and the raw book with its version. */
export interface BookBase {
  post: Post;
  /** null: this user may not edit the book */
  document: { version: number; book: Json } | null;
}

/** What the editor's fields hold. */
export interface BookDrafts {
  post: Draft;
  book: BookDraft | null;
}

export const bookDraftsOf = ({ post, document }: BookBase): BookDrafts => ({
  post: draftOf(post),
  book: document ? bookDraftOf(document.book) : null,
});

/** The book to save, or null when nothing of it changed. */
export const changedBook = ({ document }: BookBase, { book }: BookDrafts) =>
  document && book ? editedBook(document.book, book) : null;

const FORMAT = 1;
const KIND = "lorebook";

/** What an entry is found by in a version where its place says nothing. */
interface Hint {
  place: number;
  /** its `id` as JSON; null without one */
  id: string | null;
  name: string;
}

interface StoredEdit {
  fields: Partial<EntryFields>;
  /** Other data: the names of the fields, and what was typed */
  other: [string, string][];
  /** the `display_index` a move gave it, as JSON */
  moved?: string;
}

interface StoredBook {
  fields: Partial<BookFields>;
  other: [string, string][];
  /** the edited entries of the book */
  edited: (StoredEdit & Hint)[];
  /** the added ones, and what each started as, as JSON */
  added: (StoredEdit & { raw: string })[];
  removed: Hint[];
  /**
   * The list, when it isn't the book's own with the added at the end: the
   * places in the book, and -1, -2, … for the added.
   */
  order?: number[];
}

export interface StoredBookDraft {
  format: typeof FORMAT;
  kind: typeof KIND;
  time: number;
  post: StoredPost | null;
  document: { version: number; book: StoredBook } | null;
}

const typedOther = (other: BookDraft["other"]): [string, string][] =>
  [...other]
    .filter(([, { changed }]) => changed)
    .map(([name, { text }]) => [name, text]);

const storedEdit = (entry: EntryDraft): StoredEdit => ({
  fields: entry.edits,
  other: typedOther(entry.other),
  ...(entry.displayIndex === undefined
    ? {}
    : { moved: JSON.stringify(entry.displayIndex) }),
});

const isEdited = ({ fields, other, moved }: StoredEdit) =>
  Object.keys(fields).length > 0 || other.length > 0 || moved !== undefined;

const idText = (entry: EntryDraft): string | null => {
  const id = isEntry(entry) ? (entry.raw as Json).id : undefined;
  return id === undefined || id === null || id === "" ? null : JSON.stringify(id);
};

const nameOf = (entry: EntryDraft) => entryFields({ ...entry, edits: {} }).name;

const hintOf = (entry: EntryDraft): Hint => ({
  place: entry.place ?? 0,
  id: idText(entry),
  name: nameOf(entry),
});

function storedBook(book: Json, now: BookDraft): StoredBook | null {
  const before = bookDraftOf(book);
  const own = before.entries ?? [];
  const entries = now.entries ?? [];
  const added: StoredBook["added"] = [];
  const edited: StoredBook["edited"] = [];
  const order = entries.map((entry) => {
    const edit = storedEdit(entry);
    if (entry.place === null) {
      added.push({ ...edit, raw: JSON.stringify(entry.raw) });
      return -added.length;
    }
    if (isEdited(edit)) {
      edited.push({ ...edit, ...hintOf(entry) });
    }
    return entry.place;
  });
  const left = new Set(order);
  const removed = own.filter(({ place }) => !left.has(place ?? 0)).map(hintOf);
  const usual = [...own.keys(), ...added.map((_, i) => -i - 1)];
  const stored: StoredBook = {
    fields: differing(before.fields, now.fields),
    other: typedOther(now.other),
    edited,
    added,
    removed,
    ...(order.length === usual.length && order.every((one, i) => one === usual[i])
      ? {}
      : { order }),
  };
  return Object.keys(stored.fields).length > 0 ||
    stored.other.length + edited.length + added.length > 0 ||
    stored.order
    ? stored
    : null;
}

/** The draft to store: only what differs from the base. */
export function storedBookDraft(
  base: BookBase,
  draft: BookDrafts,
  time: number,
): StoredBookDraft {
  const book =
    base.document && draft.book ? storedBook(base.document.book, draft.book) : null;
  return {
    format: FORMAT,
    kind: KIND,
    time,
    post: storedPost(base.post, draft.post),
    document: base.document && book ? { version: base.document.version, book } : null,
  };
}

function withEdit(entry: EntryDraft, { fields, other, moved }: StoredEdit): EntryDraft {
  const placed =
    moved === undefined ? entry : { ...entry, displayIndex: parseExact(moved) };
  return other.reduce(
    (now, [name, text]) => withEntryOther(now, name, text),
    withFields(placed, fields),
  );
}

/** Finds entries in another version of the book: by their id, else by their name. */
function finder(
  entries: readonly EntryDraft[],
): (hint: Hint) => EntryDraft | undefined {
  const listed = (nameIt: (entry: EntryDraft) => string | null) => {
    const found = new Map<string, EntryDraft | undefined>();
    for (const entry of entries.filter(isEntry)) {
      const name = nameIt(entry);
      if (name) {
        // one that is there twice names neither
        found.set(name, found.has(name) ? undefined : entry);
      }
    }
    return found;
  };
  const ids = listed(idText);
  const names = listed(nameOf);
  return ({ id, name }) => (id === null ? names.get(name) : ids.get(id));
}

/**
 * The edit on another version than its own, where places say nothing: its
 * order stays, an edited entry it no longer has is added with what was
 * edited of it.
 */
function onOtherVersion(book: Json, stored: StoredBook): EntryDraft[] {
  const own = bookDraftOf(book).entries ?? [];
  const find = finder(own);
  const removed = new Set(stored.removed.map(find));
  const edits = new Map<EntryDraft, StoredEdit>();
  const lost: StoredEdit[] = [];
  for (const one of stored.edited) {
    const entry = find(one);
    const { moved: _moved, ...edit } = one;
    if (entry) {
      edits.set(entry, edit);
    } else {
      lost.push(edit);
    }
  }
  const entries = own
    .filter((entry) => !removed.has(entry))
    .map((entry) => {
      const edit = edits.get(entry);
      return edit ? withEdit(entry, edit) : entry;
    });
  for (const { raw, ...edit } of stored.added) {
    entries.push(withEdit(addedEntry(book, entries, parseExact(raw) as Json), edit));
  }
  for (const edit of lost) {
    entries.push(withEdit(addedEntry(book, entries), edit));
  }
  return entries;
}

function onOwnVersion(book: Json, stored: StoredBook): EntryDraft[] {
  const own = bookDraftOf(book).entries ?? [];
  const edits = new Map(stored.edited.map((one) => [one.place, one]));
  const entries = own.map((entry) => {
    const edit = edits.get(entry.place ?? -1);
    return edit ? withEdit(entry, edit) : entry;
  });
  const added = stored.added.map(({ raw, ...edit }, i) =>
    withEdit(
      {
        key: own.length + i,
        raw: parseExact(raw),
        place: null,
        edits: {},
        other: new Map(),
      },
      edit,
    ),
  );
  return stored.order
    ? stored.order.flatMap((one) => (one < 0 ? added[-one - 1] : entries[one]) ?? [])
    : [...entries, ...added];
}

function restoredBook(book: Json, stored: StoredBook, sameBook: boolean): BookDraft {
  const read = bookDraftOf(book);
  return {
    fields: { ...read.fields, ...stored.fields },
    entries: read.entries && (sameBook ? onOwnVersion : onOtherVersion)(book, stored),
    other: new Map(
      stored.other.map(([name, text]) => [name, bookOtherEdit(book, name, text)]),
    ),
  };
}

export interface RestoredBook {
  base: BookBase;
  draft: BookDrafts;
  /** the base is older than what the site has now */
  behind: boolean;
  /** the version the book was edited in is gone: the base is the newest one */
  gone: boolean;
}

/** The edit on the versions it was made on; see `restored` in `drafts.ts`. */
export async function restoredBookDraft(
  stored: StoredBookDraft,
  now: BookBase,
  readVersion: (version: number) => Promise<Json | null>,
): Promise<RestoredBook> {
  const { document, gone } = await versionOf(
    now.document && stored.document ? stored.document.version : null,
    now.document,
    async (version) => {
      const book = await readVersion(version);
      return book && { version, book };
    },
  );
  const post = postOf(now.post, stored.post);
  const base = { post, document };
  const read = bookDraftsOf(base);
  return {
    base,
    draft: {
      post: stored.post?.edited ?? read.post,
      book:
        document && stored.document
          ? restoredBook(document.book, stored.document.book, !gone)
          : read.book,
    },
    behind: post !== now.post || document !== now.document,
    gone,
  };
}

const isOther = listOf(shape({ 0: isText, 1: isText }));
const EDIT = {
  fields: shape({
    ...Object.fromEntries(
      [
        "name",
        "secondaryLogic",
        "content",
        "position",
        "depth",
        "role",
        "order",
        "probability",
        "sticky",
        "cooldown",
        "delay",
        "group",
        "groupWeight",
        "caseSensitive",
      ].map((name) => [name, optional(isText)]),
    ),
    enabled: optional(isFlag),
    constant: optional(isFlag),
    regex: optional(isFlag),
    keys: optional(listOf(isText)),
    secondaryKeys: optional(listOf(isText)),
  }),
  other: isOther,
  moved: optional(isText),
};
const HINT = { place: isCount, id: nullOr(isText), name: isText };
const isStoredBookDraft = shape({
  format: (value) => value === FORMAT,
  kind: (value) => value === KIND,
  time: isTime,
  post: nullOr(isStoredPost),
  document: nullOr(
    shape({
      version: isCount,
      book: shape({
        fields: shape({
          name: optional(isText),
          description: optional(isText),
          scanDepth: optional(isText),
          tokenBudget: optional(isText),
          recursive: optional(isFlag),
        }),
        other: isOther,
        edited: listOf(shape({ ...EDIT, ...HINT })),
        added: listOf(shape({ ...EDIT, raw: isText })),
        removed: listOf(shape(HINT)),
        order: optional(listOf(Number.isSafeInteger)),
      }),
    }),
  ),
});

/** The lorebook draft kept under the key, unless there is none that can be read. */
export const keptBookDraft = (key: string) =>
  keptAt<StoredBookDraft>(key, isStoredBookDraft);
