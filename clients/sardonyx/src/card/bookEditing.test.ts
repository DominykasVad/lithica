import { describe, expect, it } from "vitest";
import {
  addEntry,
  type BookDraft,
  bookDraftOf,
  bookNumberProblem,
  bookOtherEdit,
  bookOtherNames,
  bookProblem,
  comparedBook,
  duplicateEntry,
  type EntryDraft,
  type EntryFields,
  editedBook,
  entryFields,
  entryOtherNames,
  entryOtherText,
  entryValue,
  listedEntry,
  moveEntry,
  withEntryOther,
  withFields,
} from "./bookEditing";
import { type Json, parseExact } from "./rawJson";

const bookOf = (...entries: unknown[]): Json => ({ name: "Tides", entries });

function first(draft: BookDraft, at = 0): EntryDraft {
  const entry = draft.entries?.[at];
  if (!entry) {
    throw new Error("an entry");
  }
  return entry;
}

const entryOf = (raw: Json) => first(bookDraftOf(bookOf(raw)));
const edit = (raw: Json, part: Partial<EntryFields>) =>
  entryValue(withFields(entryOf(raw), part));

/** The book with its entries changed, as it would be saved. */
const saved = (book: Json, entries: readonly EntryDraft[] | null) =>
  editedBook(book, { ...bookDraftOf(book), entries });

/** An entry as SillyTavern exports it, with what Lithica doesn't know. */
const ENTRY: Json = {
  id: 3,
  keys: ["sea"],
  secondary_keys: [],
  comment: "Sea",
  content: "Deep.\r\nCold.",
  constant: false,
  selective: true,
  insertion_order: 100,
  enabled: true,
  position: "after_char",
  use_regex: true,
  unknown: { a: [1] },
  extensions: {
    position: 1,
    exclude_recursion: false,
    display_index: 0,
    probability: 100,
    useProbability: true,
    depth: 4,
    selectiveLogic: 0,
    group: "",
    group_weight: 100,
    role: 0,
    sticky: 0,
    cooldown: 0,
    delay: 0,
    case_sensitive: null,
    vectorized: false,
  },
};

describe("reading an entry", () => {
  it.each<[string, Json, Partial<EntryFields>]>([
    ["the name", { name: "A", comment: "B" }, { name: "A" }],
    ["the comment without a name", { name: "", comment: "B" }, { name: "B" }],
    ["on", { enabled: true }, { enabled: true }],
    ["off", { enabled: false }, { enabled: false }],
    ["always", { constant: true }, { constant: true }],
    ["the keys, texts only", { keys: ["a", 1, " b "] }, { keys: ["a", " b "] }],
    ["not selective", { selective: false }, { secondaryLogic: "off" }],
    ["selective alone", { selective: true }, { secondaryLogic: "0" }],
    [
      "and all",
      { selective: true, extensions: { selectiveLogic: 3 } },
      { secondaryLogic: "3" },
    ],
    [
      "a logic that is none",
      { selective: true, extensions: { selectiveLogic: 9 } },
      { secondaryLogic: "other" },
    ],
    [
      "the position of the extensions first",
      { position: "before_char", extensions: { position: 4 } },
      { position: "4" },
    ],
    ["its own position", { position: "before_char" }, { position: "0" }],
    ["a position only kept", { extensions: { position: 5 } }, { position: "5" }],
    [
      "a position that is none",
      { extensions: { position: "x" } },
      { position: "other" },
    ],
    [
      "depth and role",
      { extensions: { depth: 0, role: 2 } },
      { depth: "0", role: "2" },
    ],
    ["the order", { insertion_order: -5 }, { order: "-5" }],
    ["the probability", { extensions: { probability: 0 } }, { probability: "0" }],
    [
      "sticky, cooldown and delay",
      { extensions: { sticky: 1, cooldown: 2, delay: null } },
      { sticky: "1", cooldown: "2", delay: "" },
    ],
    [
      "the group",
      { extensions: { group: "g", group_weight: 7 } },
      { group: "g", groupWeight: "7" },
    ],
    [
      "the case of the extensions first",
      { case_sensitive: true, extensions: { case_sensitive: false } },
      { caseSensitive: "no" },
    ],
    [
      "its own case",
      { case_sensitive: true, extensions: { case_sensitive: null } },
      { caseSensitive: "yes" },
    ],
    ["regular expressions", { use_regex: true }, { regex: true }],
  ])("shows %s", (_name, raw, fields) => {
    expect(entryFields(entryOf(raw))).toMatchObject(fields);
  });

  it("shows what SillyTavern takes for what is missing", () => {
    expect(entryFields(entryOf({}))).toEqual({
      name: "",
      enabled: true,
      constant: false,
      keys: [],
      secondaryKeys: [],
      secondaryLogic: "off",
      content: "",
      position: "1",
      depth: "4",
      role: "0",
      order: "100",
      probability: "100",
      sticky: "",
      cooldown: "",
      delay: "",
      group: "",
      groupWeight: "100",
      caseSensitive: "",
      regex: false,
    });
  });
});

describe("writing an entry", () => {
  const cases: [string, Partial<EntryFields>, Json, Json][] = [
    ["name", { name: "N" }, { comment: "N" }, {}],
    ["enabled", { enabled: false }, { enabled: false }, {}],
    ["constant", { constant: true }, { constant: true }, {}],
    ["keys", { keys: ["x", "y z"] }, { keys: ["x", "y z"] }, {}],
    [
      "the first secondary key",
      { secondaryKeys: ["s"] },
      { secondary_keys: ["s"], selective: true },
      { selectiveLogic: 0 },
    ],
    ["all", { secondaryLogic: "3" }, { selective: true }, { selectiveLogic: 3 }],
    ["content", { content: "New" }, { content: "New" }, {}],
    ["before", { position: "0" }, { position: "before_char" }, { position: 0 }],
    ["at depth", { position: "4" }, { position: "after_char" }, { position: 4 }],
    ["role", { role: "1" }, {}, { role: 1 }],
    [
      "depth",
      { position: "4", depth: "2" },
      { position: "after_char" },
      { position: 4, depth: 2 },
    ],
    ["order", { order: "7" }, { insertion_order: 7 }, {}],
    [
      "probability",
      { probability: "50" },
      {},
      { probability: 50, useProbability: true },
    ],
    ["sticky", { sticky: "2" }, {}, { sticky: 2 }],
    ["cooldown", { cooldown: "3" }, {}, { cooldown: 3 }],
    ["delay", { delay: "4" }, {}, { delay: 4 }],
    ["group", { group: "g" }, {}, { group: "g" }],
    ["weight", { groupWeight: "5" }, {}, { group_weight: 5 }],
    [
      "case",
      { caseSensitive: "yes" },
      { case_sensitive: true },
      { case_sensitive: true },
    ],
    ["regex", { regex: true }, { use_regex: true }, {}],
  ];

  it.each(cases)("writes only %s into an empty one", (_name, part, own, extensions) => {
    expect(edit({}, part)).toEqual({
      ...own,
      ...(Object.keys(extensions).length > 0 ? { extensions } : {}),
    });
  });

  it.each(cases)("writes %s and keeps the rest", (_name, part, own, extensions) => {
    const raw: Json = { ...ENTRY, selective: false, use_regex: false };
    expect(edit(raw, part)).toEqual({
      ...raw,
      ...own,
      extensions: { ...(raw.extensions as Json), ...extensions },
    });
  });

  it.each(cases)("is the book's own once %s is set back", (_name, part) => {
    for (const raw of [{}, { ...ENTRY, selective: false, use_regex: false }]) {
      const entry = entryOf(raw);
      const read = entryFields(entry);
      const changed = withFields(entry, part);
      const back = Object.fromEntries(
        Object.keys(changed.edits).map((name) => [
          name,
          read[name as keyof EntryFields],
        ]),
      );
      expect(entryValue(withFields(changed, back))).toBe(raw);
    }
  });

  it("writes the name where the entry has one", () => {
    expect(edit({ name: "A", comment: "B" }, { name: "C" })).toEqual({
      name: "C",
      comment: "C",
    });
    expect(edit({ name: null }, { name: "C" })).toEqual({ name: null, comment: "C" });
  });

  it("empties the case and the messages as null", () => {
    expect(
      edit(
        { case_sensitive: true, extensions: { sticky: 3 } },
        { caseSensitive: "", sticky: "" },
      ),
    ).toEqual({
      case_sensitive: null,
      extensions: { sticky: null, case_sensitive: null },
    });
  });

  it("keeps a position it can't choose, through other edits", () => {
    const raw = { position: "after_char", extensions: { position: 5 } };
    expect(edit(raw, { order: "3" })).toEqual({ ...raw, insertion_order: 3 });
    expect(edit(raw, { position: "0" })).toEqual({
      position: "before_char",
      extensions: { position: 0 },
    });
  });

  it("goes back to not used when the first secondary key goes again", () => {
    const raw = { selective: false };
    const some = withFields(entryOf(raw), { secondaryKeys: ["n"] });
    expect(entryValue(withFields(some, { secondaryKeys: [] }))).toBe(raw);
  });

  it("keeps what is no text among the keys in its place", () => {
    expect(edit({ keys: ["a", 7, "b"] }, { keys: ["a", "b", "c"] })).toEqual({
      keys: ["a", 7, "b", "c"],
    });
  });

  it("gives a text its \\r\\n back", () => {
    expect(edit(ENTRY, { content: "Deep.\nWarm." })).toMatchObject({
      content: "Deep.\r\nWarm.",
    });
  });
});

describe("numbers", () => {
  it.each<[Partial<EntryFields>, string | null]>([
    [{ order: "x" }, "Order has to be a whole number."],
    [{ order: "" }, "Order has to be a whole number."],
    [{ order: "-3" }, null],
    [{ probability: "101" }, "Probability has to be a whole number from 0 to 100."],
    [{ sticky: "-1" }, "Sticky has to be a whole number from 0, or empty."],
    [{ groupWeight: "1.5" }, "Group weight has to be a whole number from 0."],
    [{ position: "4", depth: "deep" }, "Depth has to be a whole number from 0."],
    // out of sight, and not saved
    [{ depth: "deep" }, null],
  ])("%o", (part, problem) => {
    const book = bookOf({ comment: "Sea" });
    const draft = bookDraftOf(book);
    const entries = [withFields(first(draft), part)];
    const found = bookProblem(book, { ...draft, entries });
    expect(found).toEqual(
      problem && { text: problem, entry: { key: 0, title: "Sea" } },
    );
    if (problem) {
      // not saved, but a change
      expect(saved(book, entries)).not.toBeNull();
    }
  });

  it("asks nothing of an odd number that isn't edited", () => {
    const book = {
      ...bookOf({ insertion_order: "last", extensions: { depth: 1.5 } }),
      scan_depth: "deep",
    };
    expect(bookProblem(book, bookDraftOf(book))).toBeNull();
    expect(editedBook(book, bookDraftOf(book))).toBeNull();
  });
});

describe("the book", () => {
  const BOOK = parseExact(
    `{"name":"Tides","description":"a\\r\\nb","scan_depth":4,"big":12345678901234567890,
      "__proto__":{"odd":1},"extensions":{"x":1},
      "entries":[{"id":1,"comment":"One"},"no entry",null,12345678901234567890,{"id":2,"comment":"Two","n":12345678901234567890}]}`,
  ) as Json;
  const draft = bookDraftOf(BOOK);
  const written = (part: Partial<BookDraft>) =>
    JSON.stringify(editedBook(BOOK, { ...draft, ...part }));

  it("is not changed by reading it", () => {
    expect(editedBook(BOOK, draft)).toBeNull();
  });

  it("changes only the edited fields", () => {
    expect(
      written({
        fields: { ...draft.fields, name: "Ebb", scanDepth: "", tokenBudget: "9" },
      }),
    ).toBe(
      JSON.stringify(BOOK)
        .replace("Tides", "Ebb")
        .replace('"scan_depth":4,', "")
        .replace(/}$/, ',"token_budget":9}'),
    );
    expect(written({ fields: { ...draft.fields, recursive: true } })).toBe(
      JSON.stringify(BOOK).replace(/}$/, ',"recursive_scanning":true}'),
    );
  });

  it("keeps what is no entry in its place, and large numbers to the digit", () => {
    const entries = moveEntry(draft.entries ?? [], 0, 1);
    expect(written({ entries })).toContain(
      '"entries":[{"id":2,"comment":"Two","n":12345678901234567890},"no entry",null,12345678901234567890,{"id":1,"comment":"One"}]',
    );
    expect(written({ entries: moveEntry(entries, 0, -1) })).toBe("null");
  });

  it("says why its numbers can't be saved", () => {
    const wrong = { ...draft, fields: { ...draft.fields, scanDepth: "-1" } };
    expect(bookNumberProblem(BOOK, wrong, "scanDepth")).toMatch(/^Scan depth has/);
    expect(bookProblem(BOOK, wrong)?.entry).toBeNull();
    expect(editedBook(BOOK, wrong)).not.toBeNull();
  });

  it("has every other field under Other data", () => {
    expect(bookOtherNames(BOOK, new Map())).toEqual(["big", "__proto__", "extensions"]);
    const other = new Map([
      ["extensions", bookOtherEdit(BOOK, "extensions", '{"x":2}')],
    ]);
    expect(written({ other })).toBe(JSON.stringify(BOOK).replace('{"x":1}', '{"x":2}'));
  });

  it("without a list of entries keeps what it has instead", () => {
    const odd = { name: "A", entries: { 0: { comment: "x" } } };
    const read = bookDraftOf(odd);
    expect(read.entries).toBeNull();
    expect(bookOtherNames(odd, new Map())).toEqual(["entries"]);
    expect(editedBook(odd, { ...read, fields: { ...read.fields, name: "B" } })).toEqual(
      { ...odd, name: "B" },
    );
  });

  it("without any entries takes new ones", () => {
    const empty = { name: "A" };
    expect(editedBook(empty, bookDraftOf(empty))).toBeNull();
    const [added] = addEntry(empty, []) as [EntryDraft];
    expect(saved(empty, [withFields(added, { keys: ["k"] })])).toMatchObject({
      name: "A",
      entries: [{ keys: ["k"] }],
    });
  });
});

describe("adding, copying, removing and moving", () => {
  const NEW = {
    enabled: true,
    keys: ["k"],
    content: "",
    extensions: {},
    insertion_order: 100,
    constant: false,
    selective: false,
    use_regex: false,
    position: "after_char",
  };
  const added = (book: Json) => {
    const entries = addEntry(book, bookDraftOf(book).entries ?? []);
    const last = entries.at(-1) as EntryDraft;
    return saved(book, [...entries.slice(0, -1), withFields(last, { keys: ["k"] })])
      ?.entries as Json[];
  };

  it("fills in a new entry, without an id where none has one", () => {
    expect(added(bookOf({ keys: ["a"] }))[1]).toEqual(NEW);
  });

  it.each([
    ["the largest plus one", [{ id: 4 }, { id: 9 }, {}], 10],
    ["also written as a text", [{ id: "12" }, { id: "x" }], 13],
    ["from 1 where none is a number", [{ id: "x" }], 1],
  ])("gives it an id: %s", (_name, entries, id) => {
    expect(added(bookOf(...entries)).at(-1)).toEqual({ ...NEW, id });
  });

  it("gives an id past the largest number of JavaScript", () => {
    const book = parseExact('{"entries":[{"id":12345678901234567890}]}') as Json;
    expect(JSON.stringify(added(book)[1])).toContain('"id":12345678901234567891');
  });

  it("doesn't reuse the id of a removed or of another new entry", () => {
    const book = bookOf({ id: 1 }, { id: 2 });
    const [one] = bookDraftOf(book).entries as [EntryDraft];
    const entries = addEntry(book, addEntry(book, [one]));
    expect(entries.map((entry) => (entryValue(entry) as Json).id)).toEqual([1, 3, 4]);
  });

  it("doesn't save one left empty", () => {
    const book = bookOf(ENTRY);
    const entries = addEntry(book, bookDraftOf(book).entries ?? []);
    expect(saved(book, entries)).toBeNull();
    const last = entries.at(-1) as EntryDraft;
    const wrong = [entries[0] as EntryDraft, withFields(last, { order: "x" })];
    expect(bookProblem(book, { ...bookDraftOf(book), entries: wrong })).toBeNull();
  });

  it("copies right below, all but the id, edits included", () => {
    const book = bookOf(ENTRY, { id: 8 });
    const [one, two] = bookDraftOf(book).entries as [EntryDraft, EntryDraft];
    const changed = withEntryOther(withFields(one, { name: "Sea 2" }), "id", "20");
    const entries = duplicateEntry(book, [changed, two], one.key);
    expect(new Set(entries.map(({ key }) => key)).size).toBe(3);
    expect(saved(book, entries)?.entries).toEqual([
      { ...ENTRY, comment: "Sea 2", id: 20 },
      { ...ENTRY, comment: "Sea 2", id: 21 },
      { id: 8 },
    ]);
  });

  it("removes, and has it back when undone", () => {
    const book = bookOf(ENTRY, { id: 8 });
    const entries = bookDraftOf(book).entries as readonly EntryDraft[];
    expect(saved(book, entries.slice(1))?.entries).toEqual([{ id: 8 }]);
    expect(saved(book, entries)).toBeNull();
  });

  it("swaps the display index where both have one", () => {
    const at = (display_index: number) => ({ extensions: { display_index } });
    const book = bookOf(at(0), at(1), {});
    const entries = bookDraftOf(book).entries ?? [];
    const down = moveEntry(entries, 0, 1);
    expect(saved(book, down)?.entries).toEqual([at(0), at(1), {}]);
    expect(down.map(({ key }) => key)).toEqual([1, 0, 2]);
    expect(saved(book, moveEntry(down, 0, 1))?.entries).toEqual([at(0), {}, at(1)]);
    // back again: nothing changed
    expect(saved(book, moveEntry(down, 0, -1))).toBeNull();
    // at the end there is nowhere to go
    expect(moveEntry(entries, 2, 1)).toEqual(entries);
  });
});

describe("the other data of an entry", () => {
  const entry = entryOf(ENTRY);

  it("is what the form doesn't show", () => {
    expect(entryOtherNames(entry)).toEqual(["id", "unknown", "extensions"]);
    expect(JSON.parse(entryOtherText(entry, "extensions"))).toEqual({
      exclude_recursion: false,
      display_index: 0,
      vectorized: false,
    });
  });

  it("goes together with the form", () => {
    const both = withFields(withEntryOther(entry, "extensions", '{"mine":1}'), {
      depth: "2",
      position: "4",
    });
    const kept = Object.fromEntries(
      Object.entries(ENTRY.extensions as Json).filter(
        ([name]) =>
          !["exclude_recursion", "display_index", "vectorized"].includes(name),
      ),
    );
    expect(entryValue(both)).toEqual({
      ...ENTRY,
      extensions: { ...kept, mine: 1, depth: 2, position: 4 },
    });
  });

  it("refuses a key of the form, and what is no JSON", () => {
    const taken = withEntryOther(entry, "extensions", '{"depth":1}');
    expect(taken.other.get("extensions")?.problem).toBe(
      "depth can\u2019t be set here. These settings are in the form above.",
    );
    const book = bookOf(ENTRY);
    const draft = { ...bookDraftOf(book), entries: [taken] };
    expect(bookProblem(book, draft)).toMatchObject({ entry: { title: "Sea" } });
    expect(editedBook(book, draft)).not.toBeNull();
    expect(
      withEntryOther(entry, "unknown", "{").other.get("unknown")?.problem,
    ).toBeTruthy();
  });

  it("is no change once typed back", () => {
    const text = entryOtherText(entry, "unknown");
    const changed = withEntryOther(entry, "unknown", "1");
    expect(entryValue(changed)).toMatchObject({ unknown: 1 });
    expect(entryValue(withEntryOther(changed, "unknown", text))).toBe(ENTRY);
  });

  it("follows a move", () => {
    const book = bookOf(
      { extensions: { display_index: 0, a: 1 } },
      { extensions: { display_index: 1 } },
    );
    const [one, two] = bookDraftOf(book).entries as [EntryDraft, EntryDraft];
    const typed = withEntryOther(one, "extensions", '{"display_index":0,"a":2}');
    const moved = moveEntry([typed, two], one.key, 1);
    expect(saved(book, moved)?.entries).toEqual([
      { extensions: { display_index: 0 } },
      { extensions: { display_index: 1, a: 2 } },
    ]);
    expect(entryOtherText(moved[0] as EntryDraft, "extensions")).toContain(
      '"display_index": 0',
    );
  });
});

it("lists an entry as the site's answer has it, and compares what that leaves out", () => {
  const entry = withFields(entryOf(ENTRY), { secondaryKeys: ["cold"] });
  expect(listedEntry(entry)).toMatchObject({
    keys: ["sea"],
    secondaryKeys: ["cold"],
    comment: "Sea",
    order: 100,
    caseSensitive: null,
    id: 3,
  });
  const book = { ...bookOf(ENTRY, "no entry"), odd: 1 };
  expect(comparedBook(book).lorebook).toMatchObject({
    name: "Tides",
    entries: [{ comment: "Sea", other: { unknown: { a: [1] } } }],
    other: { odd: 1 },
  });
  expect(comparedBook(book).lorebook?.entries).toHaveLength(1);
});
