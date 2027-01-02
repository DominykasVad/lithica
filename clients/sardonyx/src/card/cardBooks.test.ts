import { describe, expect, it, vi } from "vitest";
import type { Post } from "@/post/queries";
import { type BookBase, bookDraftsOf, storedBookDraft } from "./bookDrafts";
import { bookDraftOf, type EntryDraft, withFields } from "./bookEditing";
import {
  alsoSet,
  bookParts,
  linkBook,
  lorebookSearch,
  MAX_BOOKS,
  moveBook,
  problemOfBooks,
  restoredBooks,
  unedited,
  unlinkBook,
  withBook,
} from "./cardBooks";
import { type Drafts, draftsOf } from "./drafts";
import type { Json } from "./rawJson";

const POST: Post = { id: 5, version: 3, safety: "safe", tags: [] };
// 90 is one the user can't see: it is an id as the others are
const DRAFT: Drafts = draftsOf({
  post: POST,
  document: { version: 7, card: {}, lorebooks: [12, 90, 13] },
});

const bookBase = (name: string, entries: unknown[] = []): BookBase => ({
  post: { ...POST, id: 12 },
  document: { version: 5, book: { name, entries } },
});

function named(name: string) {
  const book = unedited(bookBase("Old"));
  const own = book.draft.book;
  return {
    ...book,
    draft: { ...book.draft, book: own && { ...own, fields: { ...own.fields, name } } },
  };
}

describe("the list", () => {
  it("moves books past each other, unseen ones too, and not past its ends", () => {
    expect(moveBook(DRAFT, 13, -1).lorebooks).toEqual([12, 13, 90]);
    expect(moveBook(DRAFT, 90, -1).lorebooks).toEqual([90, 12, 13]);
    expect(moveBook(DRAFT, 12, 1).lorebooks).toEqual([90, 12, 13]);
    expect(moveBook(DRAFT, 12, -1).lorebooks).toEqual([12, 90, 13]);
    expect(moveBook(DRAFT, 13, 1).lorebooks).toEqual([12, 90, 13]);
  });

  it("unlinks without forgetting what was typed, which then isn't saved", () => {
    const edited = withBook(DRAFT, 12, named("New"));
    expect(bookParts(edited, []).map(({ book }) => book)).toEqual([12]);
    const unlinked = unlinkBook(edited, 12);
    expect(unlinked.lorebooks).toEqual([90, 13]);
    expect(unlinked.books.get(12)).toBe(edited.books.get(12));
    expect(bookParts(unlinked, [])).toEqual([]);
  });

  it("links at the end, each once, and reads one again that was unlinked", () => {
    expect(linkBook(DRAFT, 14).lorebooks).toEqual([12, 90, 13, 14]);
    expect(linkBook(DRAFT, 12)).toBe(DRAFT);
    const again = linkBook(unlinkBook(withBook(DRAFT, 12, named("New")), 12), 12);
    expect(again.lorebooks).toEqual([90, 13, 12]);
    expect(again.books.size).toBe(0);
  });

  it("links 100 and no more", () => {
    const ids = Array.from({ length: MAX_BOOKS - 1 }, (_, i) => i + 100);
    const full = linkBook({ ...DRAFT, lorebooks: ids }, 1);
    expect(full.lorebooks).toHaveLength(100);
    expect(linkBook(full, 2)).toBe(full);
  });
});

it("has nothing to save of a book set back to what it was", () => {
  expect(bookParts(withBook(DRAFT, 12, named("Old")), [])).toEqual([]);
});

describe("why a book can't be saved", () => {
  const entries = [{ comment: "One" }, { comment: "Tide", insertion_order: 1 }];
  const base = bookBase("Old", entries);
  const problemWith = (change: (book: ReturnType<typeof bookDraftOf>) => object) => {
    const draft = bookDraftsOf(base);
    const book = draft.book && { ...draft.book, ...change(draft.book) };
    const all = withBook(DRAFT, 12, { ...unedited(base), draft: { ...draft, book } });
    return problemOfBooks(all, bookParts(all, []));
  };

  it("names the entry and its place", () => {
    const found = problemWith(({ entries }) => ({
      entries: entries?.map((one, i) =>
        i === 1 ? withFields(one, { order: "x" }) : one,
      ),
    }));
    expect(found).toMatchObject({
      book: 12,
      tab: "entries",
      index: 1,
      entry: { title: "Tide" },
    });
  });

  it("names the tab for what is the book's own", () => {
    const found = problemWith(({ fields }) => ({
      fields: { ...fields, scanDepth: "x" },
    }));
    expect(found).toMatchObject({ book: 12, tab: "lorebook", entry: null });
  });
});

describe("the books of a kept draft", () => {
  const base = bookBase("Old");
  const stored = storedBookDraft(base, named("New").draft, 1000);
  const readVersion = vi.fn();

  it("come back, without one whose draft is gone or that can't be read", async () => {
    const books = await restoredBooks([12, 13, 14], {
      kept: (id) => (id === 13 ? null : stored),
      read: async (id) => (id === 14 ? null : base),
      readVersion,
    });
    expect([...books.keys()]).toEqual([12]);
    expect(books.get(12)?.draft.book?.fields.name).toBe("New");
  });

  it("go back onto the version they were edited in", async () => {
    const now = { ...base, document: { version: 6, book: { name: "Theirs" } } };
    readVersion.mockResolvedValue(base.document?.book);
    const books = await restoredBooks([12], {
      kept: () => stored,
      read: async () => now,
      readVersion,
    });
    expect(readVersion).toHaveBeenCalledWith(12, 5);
    expect(books.get(12)?.base.document?.version).toBe(5);
  });
});

describe("what else is set in an entry", () => {
  const line = (raw: Json) =>
    alsoSet(bookDraftOf({ entries: [raw] }).entries?.[0] as EntryDraft);

  it.each<[string, Json]>([
    ["", { keys: ["a"], content: "b", constant: true, use_regex: true }],
    ["", { insertion_order: 100, extensions: { position: 1, depth: 4, role: 0 } }],
    [
      "Also set: at depth 4 as system, probability 80 %, sticky 3.",
      { extensions: { position: 4, depth: 4, role: 0, probability: 80, sticky: 3 } },
    ],
    [
      "Also set: before character, order 7.",
      { position: "before_char", insertion_order: 7 },
    ],
    ["Also set: before author’s note.", { extensions: { position: 2 } }],
    ["Also set: another position.", { extensions: { position: 99 } }],
    [
      "Also set: 2 secondary keys (not all), cooldown 2, delay 5, group “sea”, group weight 50, not case sensitive.",
      {
        secondary_keys: ["a", "b"],
        selective: true,
        extensions: {
          selectiveLogic: 1,
          sticky: 0,
          cooldown: 2,
          delay: 5,
          group: "sea",
          group_weight: 50,
        },
        case_sensitive: false,
      },
    ],
    ["Also set: 1 secondary key (not used).", { secondary_keys: ["a"] }],
    [
      "Also set: probability 30 % (not used).",
      { extensions: { probability: 30, useProbability: false } },
    ],
  ])("reads %s", (text, raw) => expect(line(raw)).toBe(text));
});

it("searches each word of a name as it is written", () => {
  expect(lorebookSearch("  ")).toBe("kind:lorebook listed:any");
  expect(lorebookSearch("Sea: a*b, -x..y")).toBe(
    "kind:lorebook listed:any lorebook-name:*Sea\\:* lorebook-name:*a\\*b\\,* lorebook-name:*\\-x\\.\\.y*",
  );
});
