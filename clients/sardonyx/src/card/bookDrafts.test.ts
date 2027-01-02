import { describe, expect, it } from "vitest";
import type { Post } from "@/post/queries";
import {
  type BookBase,
  type BookDrafts,
  bookDraftsOf,
  keptBookDraft,
  restoredBookDraft,
  storedBookDraft,
} from "./bookDrafts";
import {
  addEntry,
  type BookDraft,
  bookOtherEdit,
  duplicateEntry,
  type EntryDraft,
  editedBook,
  moveEntry,
  withEntryOther,
  withFields,
} from "./bookEditing";
import { draftKey, draftsOf, keepDraft, keptDraft, storedDraft } from "./drafts";
import { type Json, parseExact } from "./rawJson";

const KEY = draftKey(12, "ada");
const POST: Post = { id: 12, version: 3, safety: "safe", listed: true, tags: [] };

const BOOK = parseExact(`{
  "name": "Tides", "description": "a", "extensions": {"x": 1}, "entries": [
    {"id": 1, "comment": "One", "keys": ["a"], "n": 12345678901234567890,
     "extensions": {"display_index": 0, "b": 1}},
    "no entry",
    {"id": 2, "comment": "Two", "extensions": {"display_index": 1}},
    {"id": 3, "comment": "Three"}
  ]}`) as Json;

const baseOf = (book: Json, version = 7): BookBase => ({
  post: POST,
  document: { version, book },
});
const never = () => Promise.reject(new Error("no version is read"));

type Entries = readonly EntryDraft[];
const list =
  (change: (entries: Entries) => Entries) =>
  (book: BookDraft): Partial<BookDraft> => ({ entries: change(book.entries ?? []) });
const one = (key: number, change: (entry: EntryDraft) => EntryDraft) =>
  list((entries) =>
    entries.map((entry) => (entry.key === key ? change(entry) : entry)),
  );

function edited(
  base: BookBase,
  change: (book: BookDraft) => Partial<BookDraft>,
): BookDrafts {
  const draft = bookDraftsOf(base);
  return { ...draft, book: draft.book && { ...draft.book, ...change(draft.book) } };
}

const sent = (base: BookBase, draft: BookDrafts) =>
  base.document && draft.book
    ? JSON.stringify(editedBook(base.document.book, draft.book))
    : null;

/** Stored, read again, and put back onto what the site has now. */
async function kept(
  base: BookBase,
  draft: BookDrafts,
  now = base,
  readVersion: (version: number) => Promise<Json | null> = never,
) {
  expect(keepDraft(KEY, storedBookDraft(base, draft, 1000))).toBe(true);
  const stored = keptBookDraft(KEY);
  if (!stored) {
    throw new Error("nothing kept");
  }
  return restoredBookDraft(stored, now, readVersion);
}

const EDITS: [string, (book: BookDraft) => Partial<BookDraft>][] = [
  ["the name", ({ fields }) => ({ fields: { ...fields, name: "Ebb" } })],
  [
    "a wrong number",
    ({ fields }) => ({ fields: { ...fields, scanDepth: "x", recursive: true } }),
  ],
  [
    "other data",
    () => ({
      other: new Map([["extensions", bookOtherEdit(BOOK, "extensions", "{")]]),
    }),
  ],
  [
    "an entry",
    one(0, (entry) => withFields(entry, { keys: ["b", "c d"], order: "x" })),
  ],
  ["an entry's other data", one(0, (entry) => withEntryOther(entry, "n", "5"))],
  ["an added one left empty", list((entries) => addEntry(BOOK, entries))],
  [
    "a filled one",
    list((entries) =>
      addEntry(BOOK, entries).map((entry) =>
        entry.place === null ? withFields(entry, { content: "x" }) : entry,
      ),
    ),
  ],
  ["a copy", list((entries) => duplicateEntry(BOOK, entries, 0))],
  ["a removed one", list((entries) => entries.filter(({ key }) => key !== 2))],
  ["a moved one", list((entries) => moveEntry(entries, 0, 1))],
  [
    "all of it",
    list((entries) =>
      moveEntry(
        duplicateEntry(
          BOOK,
          addEntry(BOOK, entries).filter(({ key }) => key !== 3),
          2,
        ).map((entry) => withFields(entry, { enabled: false })),
        2,
        -1,
      ),
    ),
  ],
];

describe("a draft of a lorebook", () => {
  it.each(EDITS)("keeps %s", async (_name, change) => {
    const base = baseOf(BOOK);
    const draft = edited(base, change);
    const back = await kept(base, draft);
    expect(sent(back.base, back.draft)).toBe(sent(base, draft));
    expect(back.draft.book?.fields).toEqual(draft.book?.fields);
    expect(back.draft.book?.entries?.map((entry) => entry.edits)).toEqual(
      draft.book?.entries?.map((entry) => entry.edits),
    );
    expect(back).toMatchObject({ behind: false, gone: false });
  });

  it.each(EDITS)("puts %s back onto its own, older version", async (_name, change) => {
    const base = baseOf(BOOK);
    const draft = edited(base, change);
    const newest = baseOf({ name: "Newest", entries: [] }, 8);
    const back = await kept(base, draft, newest, async (version) =>
      version === 7 ? BOOK : null,
    );
    expect(sent(back.base, back.draft)).toBe(sent(base, draft));
    expect(back).toMatchObject({ behind: true, gone: false });
  });

  it("stores only what differs", () => {
    const base = baseOf(BOOK);
    const draft = edited(
      base,
      one(2, (entry) => withFields(entry, { name: "II" })),
    );
    const stored = storedBookDraft(base, draft, 1000);
    expect(stored.document?.book).toEqual({
      fields: {},
      other: [],
      edited: [{ place: 2, id: "2", name: "Two", fields: { name: "II" }, other: [] }],
      added: [],
      removed: [],
    });
    expect(storedBookDraft(base, bookDraftsOf(base), 1000).document).toBeNull();
  });

  it("finds the entries again when its version is gone", async () => {
    const base = baseOf(BOOK);
    const draft = edited(base, ({ entries }) => ({
      entries: addEntry(BOOK, entries ?? [])
        .filter(({ key }) => key !== 2)
        .map((entry) =>
          entry.key === 0
            ? withFields(entry, { name: "I" })
            : entry.key === 3
              ? withFields(entry, { content: "lost" })
              : entry.place === null
                ? withFields(entry, { keys: ["new"] })
                : entry,
        ),
    }));
    const newest = {
      name: "Newest",
      entries: [{ id: 9 }, { id: 2 }, { id: 1, comment: "One", keys: ["other"] }],
    };
    const back = await kept(base, draft, baseOf(newest, 8), async () => null);
    expect(back).toMatchObject({ behind: false, gone: true });
    expect(back.draft.book && editedBook(newest, back.draft.book)).toMatchObject({
      name: "Newest",
      entries: [
        { id: 9 },
        { id: 1, comment: "I", keys: ["other"] },
        { id: 10, keys: ["new"] },
        { id: 11, content: "lost" },
      ],
    });
  });

  it("keeps the post's fields alone", async () => {
    const base = baseOf(BOOK);
    const draft = {
      ...bookDraftsOf(base),
      post: { ...bookDraftsOf(base).post, tags: "x" },
    };
    const now = { post: { ...POST, version: 4 }, document: { version: 9, book: BOOK } };
    const back = await kept(base, draft, now);
    expect(back.draft.post.tags).toBe("x");
    expect(back.base.post.version).toBe(3);
    expect(back.behind).toBe(true);
  });
});

describe("the kinds of drafts", () => {
  const card = {
    post: POST,
    document: { version: 7, card: { name: "Mira" }, lorebooks: [] },
  };
  const cardDraft = draftsOf(card);
  const stored = storedDraft(
    card,
    { ...cardDraft, post: { ...cardDraft.post, tags: "x" } },
    1000,
  );

  it("are not mixed up", () => {
    keepDraft(KEY, stored);
    expect(keptDraft(KEY)).not.toBeNull();
    expect(keptBookDraft(KEY)).toBeNull();
    keepDraft(KEY, storedBookDraft(baseOf(BOOK), bookDraftsOf(baseOf(BOOK)), 1000));
    expect(keptDraft(KEY)).toBeNull();
    expect(keptBookDraft(KEY)).not.toBeNull();
  });

  it("include the card drafts as they were stored before there were two", () => {
    expect(stored).not.toHaveProperty("kind");
    expect(stored.format).toBe(1);
  });

  it.each([
    ["an order that is none", { order: ["a"] }],
    ["an entry that is none", { edited: [null] }],
    [
      "keys that are none",
      { added: [{ raw: "{}", other: [], fields: { keys: [1] } }] },
    ],
  ])("take %s for no draft", (_name, part) => {
    const draft = storedBookDraft(
      baseOf(BOOK),
      edited(baseOf(BOOK), ({ fields }) => ({ fields: { ...fields, name: "x" } })),
      1000,
    );
    expect(draft.document).not.toBeNull();
    keepDraft(KEY, {
      ...draft,
      document: draft.document && {
        ...draft.document,
        book: { ...draft.document.book, ...part },
      },
    });
    expect(keptBookDraft(KEY)).toBeNull();
  });
});
