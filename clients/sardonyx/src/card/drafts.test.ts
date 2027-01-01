import { describe, expect, it, vi } from "vitest";
import type { Post } from "@/post/queries";
import {
  type Base,
  type Drafts,
  draftKey,
  draftsOf,
  dropDraft,
  keepDraft,
  keptDraft,
  type RawCard,
  restored,
  storedDraft,
} from "./drafts";
import {
  addGreeting,
  type CardDraft,
  editedCard,
  moveGreeting,
  otherEdit,
  parseExact,
} from "./editing";

const KEY = draftKey(5, "ada");

const POST: Post = {
  id: 5,
  version: 3,
  safety: "safe",
  source: "here",
  listed: true,
  tags: [{ names: ["coastal"], category: "place", usages: 2 }, { names: ["old"] }],
};

const FIELDS = {
  name: "Mira",
  description: "a\r\nb",
  first_mes: "One",
  alternate_greetings: ["Two", 3, { odd: true }, "Five\r\nlines"],
  group_only_greetings: ["All", null],
  big: [1],
  extensions: { fav: true, depth_prompt: { prompt: "Calm.", depth: 2, extra: 1 } },
};
// as the page reads it: the number stays a JSON.rawJSON object
const data = parseExact(
  JSON.stringify(FIELDS).replace('"Two",3', '"Two",12345678901234567890'),
) as RawCard;
const CARDS: [string, RawCard][] = [
  ["V1", data],
  ["V2", { spec: "chara_card_v2", spec_version: "2.0", data, beside: 1 }],
  ["V3", { spec: "chara_card_v3", spec_version: "3.0", data }],
];

const baseOf = (
  card: RawCard,
  version = 7,
  lorebooks: readonly number[] = [12, 90],
): Base => ({
  post: POST,
  document: { version, card, lorebooks },
});

const never = () => Promise.reject(new Error("no version is read"));

function edited(base: Base, change: (card: CardDraft) => Partial<CardDraft>): Drafts {
  const draft = draftsOf(base);
  if (!draft.card) {
    throw new Error("a card");
  }
  return { ...draft, card: { ...draft.card, ...change(draft.card) } };
}

const sent = (base: Base, draft: Drafts) =>
  base.document && draft.card
    ? JSON.stringify(editedCard(base.document.card, draft.card))
    : null;

/** Stored, read again, and put back onto what the site has now. */
async function kept(
  base: Base,
  draft: Drafts,
  now = base,
  readVersion: (version: number) => Promise<RawCard | null> = never,
) {
  expect(keepDraft(KEY, storedDraft(base, draft, 1000))).toBe(true);
  const stored = keptDraft(KEY);
  if (!stored) {
    throw new Error("nothing kept");
  }
  return restored(stored, now, async (version) => {
    const card = await readVersion(version);
    return card && { card, lorebooks: [12, 90] };
  });
}

describe.each(CARDS)("a draft of a %s card", (_spec, card) => {
  it.each<[string, (card: CardDraft) => Partial<CardDraft>]>([
    [
      "texts",
      ({ texts }) => ({ texts: { ...texts, description: "a\nc", nickname: "Mi" } }),
    ],
    [
      "a greeting moved, odd ones with it",
      ({ greetings }) => ({
        greetings: moveGreeting(moveGreeting(greetings, 2, 1), 4, -1),
      }),
    ],
    [
      "greetings added, one of them empty",
      ({ greetings, groupGreetings }) => ({
        greetings: addGreeting(greetings, 90).map((one) =>
          one.added ? { ...one, text: "New" } : one,
        ),
        groupGreetings: addGreeting(groupGreetings, 91),
      }),
    ],
    ["a greeting removed", ({ greetings }) => ({ greetings: greetings.slice(0, -1) })],
    [
      "an alternate promoted",
      ({ greetings }) => ({ greetings: moveGreeting(greetings, 0, 1) }),
    ],
    [
      "the greeting with the large number promoted and the last retyped",
      ({ greetings }) => ({
        greetings: greetings
          .slice(2)
          .map((one, i) => (i === 2 ? { ...one, text: "Five\nother" } : one)),
      }),
    ],
    ["group-only ones removed", () => ({ groupGreetings: [] })],
    [
      "other data, the note with it",
      ({ note }) => ({
        note: { ...note, depth: "9" },
        other: new Map([
          ["big", otherEdit(card, "big", "[12345678901234567891]")],
          ["extensions", otherEdit(card, "extensions", '{"fav": false}')],
        ]),
      }),
    ],
    ["the note", ({ note }) => ({ note: { ...note, depth: "9", role: "user" } })],
  ])("sends the same card with %s", async (_name, change) => {
    const base = baseOf(card);
    const draft = edited(base, change);
    const back = await kept(base, draft);
    expect(sent(back.base, back.draft)).toBe(sent(base, draft));
    expect(back).toMatchObject({ behind: false, gone: false });
  });
});

it("keeps the large number to the digit", async () => {
  const base = baseOf(data);
  const draft = edited(base, ({ greetings }) => ({
    greetings: moveGreeting(greetings, 0, 1),
  }));
  const back = await kept(base, draft);
  expect(sent(back.base, back.draft)).toContain("12345678901234567890");
});

it("stores what changed and not the card", () => {
  const base = baseOf({ ...data, name: "Unchanged name" });
  const draft = edited(base, ({ texts }) => ({ texts: { ...texts, scenario: "s" } }));
  expect(storedDraft(base, draft, 1000)).toEqual({
    format: 1,
    time: 1000,
    post: null,
    document: { version: 7, card: { texts: { scenario: "s" }, note: {}, other: [] } },
  });
});

describe("the linked lorebooks", () => {
  const base = baseOf(data);
  const reordered = { ...draftsOf(base), lorebooks: [90, 12, 13] };

  it("are stored as the whole list, and only when they changed", async () => {
    expect(storedDraft(base, reordered, 1000).document).toEqual({
      version: 7,
      card: null,
      lorebooks: [90, 12, 13],
    });
    const same = { ...draftsOf(base), lorebooks: [12, 90] };
    expect(storedDraft(base, same, 1000).document).toBeNull();
    const back = await kept(base, reordered);
    expect(back.draft.lorebooks).toEqual([90, 12, 13]);
    expect(sent(back.base, back.draft)).toBe("null");
  });

  it("are the newest card's when only its texts were edited", async () => {
    const draft = edited(base, ({ texts }) => ({ texts: { ...texts, scenario: "s" } }));
    const back = await kept(base, draft, baseOf(data, 9, [12]), async () => null);
    expect(back.draft.lorebooks).toEqual([12]);
  });

  it("go back onto the version they were changed in", async () => {
    const back = await kept(base, reordered, baseOf(data, 9, [12]), async () => data);
    expect(back).toMatchObject({ behind: true, gone: false });
    expect(back.base.document?.lorebooks).toEqual([12, 90]);
    expect(back.draft.lorebooks).toEqual([90, 12, 13]);
  });

  it("have a draft of the card when only one of them was edited", () => {
    expect(keepDraft(KEY, storedDraft(base, draftsOf(base), 1000, [12]))).toBe(true);
    expect(keptDraft(KEY)).toMatchObject({ post: null, document: null, books: [12] });
  });
});

it("opens a draft stored before the lorebooks were edited here", async () => {
  localStorage.setItem(
    KEY,
    JSON.stringify({
      format: 1,
      time: 1000,
      post: null,
      document: { version: 7, card: { texts: { scenario: "s" }, note: {}, other: [] } },
    }),
  );
  const stored = keptDraft(KEY);
  const back = stored && (await restored(stored, baseOf(data), never));
  expect(back?.draft.card?.texts.scenario).toBe("s");
  expect(back?.draft.lorebooks).toEqual([12, 90]);
});

it("gives every restored greeting a key of its own", async () => {
  const base = baseOf(data);
  const draft = edited(base, ({ greetings }) => ({
    greetings: addGreeting(greetings, 90),
  }));
  const { card } = (await kept(base, draft)).draft;
  const keys = [...(card?.greetings ?? []), ...(card?.groupGreetings ?? [])].map(
    (one) => one.key,
  );
  expect(new Set(keys).size).toBe(keys.length);
});

it("keeps what is typed though it isn't JSON, and not what changes nothing", async () => {
  const base = baseOf(data);
  const typed = (name: string, text: string) =>
    [name, otherEdit(data, name, text)] as const;
  const draft = edited(base, () => ({
    other: new Map([typed("extensions", '{"fav": '), typed("big", "[ 1 ]")]),
  }));
  const { card } = (await kept(base, draft)).draft;
  expect([...(card?.other ?? [])]).toEqual([typed("extensions", '{"fav": ')]);
});

describe("when the card has moved on", () => {
  const base = baseOf(data);
  const draft = edited(base, ({ texts, greetings }) => ({
    texts: { ...texts, scenario: "Mine" },
    greetings: moveGreeting(greetings, 0, 1),
  }));
  const now = baseOf({ ...data, description: "Theirs", first_mes: "Theirs" }, 9);

  it("is put back onto the version it was made on", async () => {
    const back = await kept(base, draft, now, async (version) =>
      version === 7 ? data : null,
    );
    expect(back).toMatchObject({ behind: true, gone: false });
    expect(back.base.document?.version).toBe(7);
    expect(sent(back.base, back.draft)).toBe(sent(base, draft));
  });

  it("goes onto the newest, greetings as texts, when that version is gone", async () => {
    const back = await kept(base, draft, now, async () => null);
    expect(back).toMatchObject({ behind: false, gone: true });
    expect(back.base.document?.version).toBe(9);
    expect(JSON.parse(sent(back.base, back.draft) ?? "").data).toMatchObject({
      description: "Theirs",
      scenario: "Mine",
      first_mes: "Two",
      // what was no text is empty
      alternate_greetings: ["One", "", "", "Five\nlines"],
    });
  });

  it("doesn't read an old version for an edit of the post alone", async () => {
    const post = { ...draftsOf(base).post, source: "mine" };
    const back = await kept(base, { ...draftsOf(base), post }, now);
    expect(back.base).toEqual(now);
    expect(back.draft.post.source).toBe("mine");
  });
});

it("puts the post's edit back onto the post as it was read", async () => {
  const base = { post: POST, document: null };
  const draft = {
    post: { ...draftsOf(base).post, safety: "unsafe" as const },
    card: null,
    lorebooks: null,
    books: new Map(),
  };
  const now = {
    post: { ...POST, version: 4, source: "theirs", tags: POST.tags?.slice(0, 1) },
    document: null,
  };
  const back = await kept(base, draft, now);
  expect(back.behind).toBe(true);
  expect(back.base.post).toEqual(POST);
  expect(back.draft).toEqual(draft);
});

describe("the storage", () => {
  const draft = storedDraft(
    baseOf(data),
    edited(baseOf(data), () => ({ groupGreetings: [] })),
    1000,
  );

  it("keeps accounts and cards apart", () => {
    keepDraft(KEY, draft);
    expect(keptDraft(KEY)).toEqual(JSON.parse(JSON.stringify(draft)));
    expect(keptDraft(draftKey(5, "bea"))).toBeNull();
    expect(keptDraft(draftKey(5, null))).toBeNull();
    expect(keptDraft(draftKey(6, "ada"))).toBeNull();
    dropDraft(KEY);
    expect(keptDraft(KEY)).toBeNull();
  });

  it.each([
    ["no JSON", "{"],
    ["another thing", "[]"],
    ["an unknown format", JSON.stringify({ ...draft, format: 2 })],
    ["no time", JSON.stringify({ ...draft, time: "today" })],
    ["a time that is none", JSON.stringify({ ...draft, time: 1e300 })],
    [
      "a text that is none",
      JSON.stringify({
        ...draft,
        document: { version: 7, card: { texts: { name: 1 }, note: {}, other: [] } },
      }),
    ],
    [
      "a greeting that is none",
      JSON.stringify({
        ...draft,
        document: {
          version: 7,
          card: { texts: {}, note: {}, other: [], greetings: [null] },
        },
      }),
    ],
    [
      "other data that is none",
      JSON.stringify({
        ...draft,
        document: { version: 7, card: { texts: {}, note: {}, other: [["a", 1]] } },
      }),
    ],
    [
      "a list of lorebooks that is none",
      JSON.stringify({
        ...draft,
        document: { version: 7, card: null, lorebooks: ["12"] },
      }),
    ],
    ["half a post", JSON.stringify({ ...draft, post: { version: 1, read: {} } })],
  ])("takes %s for no draft", (_name, stored) => {
    localStorage.setItem(KEY, stored);
    expect(keptDraft(KEY)).toBeNull();
  });

  it("says when it refuses", () => {
    const refuse = () => {
      throw new DOMException("full", "QuotaExceededError");
    };
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(refuse);
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(refuse);
    vi.spyOn(Storage.prototype, "removeItem").mockImplementation(refuse);
    expect(keepDraft(KEY, draft)).toBe(false);
    expect(keptDraft(KEY)).toBeNull();
    dropDraft(KEY);
  });
});
