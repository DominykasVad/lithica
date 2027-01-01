import { describe, expect, it } from "vitest";
import { draftOf } from "@/post/edit";
import type { Post } from "@/post/queries";
import { type BookBase, bookDraftsOf, type RestoredBook } from "./bookDrafts";
import { bookParts, leftAfter } from "./cardBooks";
import { type Base, type Drafts, draftsOf } from "./drafts";
import {
  type Done,
  isChanged,
  type Part,
  partlyText,
  type SavedStep,
  savedText,
  saveInOrder,
  withStep,
} from "./saving";

const FIELDS = ["tags", "safety", "source", "listed"] as const;
const post = (id: number): Post => ({ id, version: 3, safety: "safe", tags: [] });
const labelOf = (id: number) => `lorebook “Book ${id}”`;

/** A book with its name edited, and its source too where asked. */
function book(id: number, source?: string): RestoredBook {
  const base: BookBase = {
    post: { ...post(id), source: "old" },
    document: { version: 5, book: { name: "Old", entries: [] } },
  };
  const draft = bookDraftsOf(base);
  return {
    base,
    draft: {
      post: { ...draft.post, source: source ?? "old" },
      book: draft.book && {
        ...draft.book,
        fields: { ...draft.book.fields, name: `New ${id}` },
      },
    },
    behind: false,
    gone: false,
  };
}

const BASE: Base = {
  post: post(5),
  document: { version: 7, card: {}, lorebooks: [14, 12, 13] },
};

interface State {
  base: Base;
  draft: Drafts;
}

/** The card's post and list edited, and two of its three books. */
const START: State = {
  base: BASE,
  draft: {
    ...draftsOf(BASE),
    post: { ...draftOf(BASE.post), source: "new" },
    lorebooks: [14, 13, 12],
    books: new Map([
      [12, book(12, "new")],
      [14, book(14)],
      // unlinked since
      [15, book(15)],
    ]),
  },
};

function partsOf({ base, draft }: State): Part[] {
  const own: Part = {
    book: null,
    base,
    post: draft.post.source === base.post.source ? {} : { source: draft.post.source },
    document: { lorebooks: draft.lorebooks },
  };
  return [...bookParts(draft, FIELDS), ...(isChanged(own) ? [own] : [])];
}

/** Saves with a site that refuses the request with this number. */
async function save(
  start: State,
  failing = -1,
  over: { book: number | null } | null = null,
) {
  const requests: string[] = [];
  const request = (name: string) => {
    requests.push(name);
    if (requests.length - 1 === failing) {
      throw new Error("refused");
    }
  };
  let left = start;
  let done: Done[] = [];
  let at: number | null | undefined;
  const error = await saveInOrder(
    partsOf(start),
    {
      read: async (id) => ({
        post: { ...post(id ?? 5), version: 30 },
        document: { version: 50 },
      }),
      putPost: async (part, version) => {
        request(`post ${part.book ?? "card"} on ${version}`);
        return { ...part.base.post, ...part.post, tags: [], version: version + 1 };
      },
      putDocument: async (part, _document, version) => {
        request(`document ${part.book ?? "card"} on ${version}`);
        return { version: version + 1 };
      },
    },
    {
      over,
      ontoNewest: (_part, document) => document,
      onPart: (part) => {
        at = part.book;
      },
      onSaved: (step: SavedStep) => {
        done = withStep(done, step);
        left =
          step.book === null && step.what === "post"
            ? {
                base: { ...left.base, post: step.post },
                draft: { ...left.draft, post: draftOf(step.post) },
              }
            : { ...left, draft: leftAfter(left.draft, step) };
      },
    },
  ).then(
    () => null,
    (error: Error) => error.message,
  );
  return { requests, left, done, at, error };
}

const ALL = [
  "document 14 on 5",
  "post 12 on 3",
  "document 12 on 5",
  "post card on 3",
  "document card on 7",
];

describe("a save", () => {
  it("sends the edited books in the order of the links, then the post, then the card", async () => {
    const { requests, done, error } = await save(START);
    expect(error).toBeNull();
    expect(requests).toEqual(ALL);
    expect(savedText(done, labelOf)).toBe(
      "Saved as version 8. Lorebook “Book 14” saved as version 6. Lorebook “Book 12” saved as version 6.",
    );
  });

  it.each([
    [0, 14, "Not saved: lorebook “Book 14”, lorebook “Book 12”, source and the card."],
    [
      1,
      12,
      "Saved: lorebook “Book 14”. Not saved: lorebook “Book 12”, source and the card.",
    ],
    [
      2,
      12,
      "Saved: lorebook “Book 14” and source of lorebook “Book 12”. Not saved: lorebook “Book 12”, source and the card.",
    ],
    [
      3,
      null,
      "Saved: lorebook “Book 14” and lorebook “Book 12”. Not saved: source and the card.",
    ],
    [
      4,
      null,
      "Saved: lorebook “Book 14”, lorebook “Book 12” and source. Not saved: the card.",
    ],
  ])(
    "that fails at request %i leaves it and what comes after",
    async (failing, at, text) => {
      const first = await save(START, failing);
      expect(first).toMatchObject({ error: "refused", at });
      expect(first.requests).toEqual(ALL.slice(0, failing + 1));
      expect(partlyText(first.done, partsOf(first.left), "card", labelOf)).toBe(
        `${text} What you typed is still here.`,
      );
      const second = await save(first.left);
      expect(second.requests).toEqual(ALL.slice(failing));
      // what was unlinked is neither sent nor dropped
      expect(second.left.draft.books.has(15)).toBe(true);
    },
  );

  it("goes over the newest version only for the part it is told", async () => {
    expect((await save(START, -1, { book: 12 })).requests).toEqual(
      ALL.with(1, "post 12 on 30").with(2, "document 12 on 50"),
    );
    expect((await save(START, -1, { book: null })).requests).toEqual(
      ALL.with(3, "post card on 30").with(4, "document card on 50"),
    );
  });
});

describe("the messages", () => {
  const own: Part = { book: null, base: BASE, post: {}, document: {} };

  it("say nothing of parts when there is only one and none of it got through", () => {
    expect(partlyText([], [own], "card", labelOf)).toBeNull();
  });

  it("name the post's fields of a document that then failed", () => {
    const done = [{ book: null, fields: ["tags", "safety"], whole: false }];
    expect(partlyText(done, [own], "lorebook", labelOf)).toBe(
      "Saved: tags and safety. Not saved: the lorebook. What you typed is still here.",
    );
  });

  it("leave the card out when only a book changed", () => {
    const done = [{ book: 12, fields: [], whole: true, version: 6 }];
    expect(savedText(done, labelOf)).toBe("Lorebook “Book 12” saved as version 6.");
    expect(savedText([{ book: null, fields: ["tags"], whole: true }], labelOf)).toBe(
      "Saved.",
    );
  });
});
