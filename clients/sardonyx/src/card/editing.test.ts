import { describe, expect, it } from "vitest";
import {
  addGreeting,
  type CardDraft,
  cardDraftOf,
  cardProblem,
  comparedCard,
  editedCard,
  moveGreeting,
  needsV3,
  otherEdit,
  otherField,
  otherFields,
  otherNames,
  parseExact,
  TEXT_FIELDS,
  type TextField,
  withAssetsOf,
} from "./editing";
import { greetingName, groupGreetingName } from "./greetings";

type Json = Record<string, unknown>;

const DATA = {
  name: "Mira Vell",
  description: "Keeper of the light.",
  personality: "Dry.",
  scenario: "",
  first_mes: "One",
  mes_example: "<START>\nHello",
  creator_notes: "Notes",
  system_prompt: "",
  post_history_instructions: "",
  alternate_greetings: ["Two", "Three"],
  tags: ["fantasy"],
  creator: "Ann",
  character_version: "1",
  extensions: { talkativeness: "0.5", fav: false, other: { deep: [1, null] } },
  "x-unknown": { kept: ["as", 1, null, { it: "is" }] },
  avatar: { embedded: { type: "image/png", name: null, size: 12 } },
};

const V1 = {
  name: "Old",
  description: "d",
  personality: "p",
  scenario: "s",
  first_mes: "f",
  mes_example: "m",
  metadata: { tool: "x" },
};
const V2 = { spec: "chara_card_v2", spec_version: "2.0", data: DATA, name: "stale" };
const V3 = {
  spec: "chara_card_v3",
  spec_version: "3.1",
  data: {
    ...DATA,
    nickname: "Mi",
    group_only_greetings: ["Group one"],
    assets: [{ type: "icon", uri: "ccdefault:", name: "main", ext: "png" }],
  },
};

/** The card after an edit of its draft; it was read as JSON, never touched. */
function edit(card: Json, change: (draft: CardDraft) => Partial<CardDraft>) {
  const before = JSON.stringify(card);
  const draft = cardDraftOf(card);
  const result = editedCard(card, { ...draft, ...change(draft) });
  expect(JSON.stringify(card)).toBe(before);
  return result;
}

const text = (name: TextField, value: string) => (draft: CardDraft) => ({
  texts: { ...draft.texts, [name]: value },
});

const withData = (data: Json) => ({ ...V2, data: { ...DATA, ...data } });

const retyped = (draft: CardDraft, at: number, value: string) => ({
  greetings: draft.greetings.map((one, i) =>
    i === at ? { ...one, text: value } : one,
  ),
});

describe("the texts", () => {
  it.each([
    ["V1", V1],
    ["V2", V2],
    ["V3", V3],
  ])("finds nothing changed in a %s card as it is", (_name, card) => {
    expect(edit(card, () => ({}))).toBeNull();
  });

  it.each(TEXT_FIELDS)("replaces %s alone", (name) => {
    expect(edit(V3, text(name, "new"))).toEqual({
      ...V3,
      data: { ...V3.data, [name]: "new" },
    });
  });

  it("keeps a V2 card V2, with what is unknown beside its fields", () => {
    expect(edit(V2, text("description", "new"))).toEqual({
      ...V2,
      data: { ...DATA, description: "new" },
    });
  });

  it("saves a V1 card as V3, with all its fields", () => {
    expect(edit(V1, text("description", "new"))).toEqual({
      spec: "chara_card_v3",
      spec_version: "3.0",
      data: { ...V1, description: "new" },
    });
  });

  it("shows what is no text as empty and leaves it unless edited", () => {
    const odd = withData({
      personality: 7,
      scenario: null,
      tags: "x",
      extensions: null,
    });
    expect(cardDraftOf(odd).texts).toMatchObject({ personality: "", scenario: "" });
    expect(edit(odd, () => ({}))).toBeNull();
    expect(edit(odd, text("scenario", "new"))).toEqual(
      withData({ personality: 7, scenario: "new", tags: "x", extensions: null }),
    );
  });

  it("fills in no field that is missing", () => {
    const bare = { ...V2, data: { name: "Bare" } };
    expect(edit(bare, () => ({}))).toBeNull();
    expect(edit(bare, text("creator", "Ann"))).toEqual({
      ...V2,
      data: { name: "Bare", creator: "Ann" },
    });
  });
});

describe("line breaks", () => {
  it("shows them as a textarea does, which is no change", () => {
    const card = withData({ description: "a\r\nb\rc\nd", name: "Two\nlines" });
    expect(cardDraftOf(card).texts.description).toBe("a\nb\nc\nd");
    expect(cardDraftOf(card).texts.name).toBe("Twolines");
    expect(edit(card, () => ({}))).toBeNull();
  });

  it("gives an edited text its \\r\\n back when it had no others", () => {
    const card = withData({ description: "a\r\nb", first_mes: "x\r\ny" });
    expect(edit(card, text("description", "a\nb\nc"))).toEqual(
      withData({ description: "a\r\nb\r\nc", first_mes: "x\r\ny" }),
    );
    expect(edit(card, (draft) => retyped(draft, 0, "x\ny\nz"))).toEqual(
      withData({ description: "a\r\nb", first_mes: "x\r\ny\r\nz" }),
    );
  });

  it("leaves mixed ones as typed once edited", () => {
    expect(
      edit(withData({ description: "a\r\nb\nc" }), text("description", "a\nb\nc\nd")),
    ).toEqual(withData({ description: "a\nb\nc\nd" }));
  });
});

describe("greetings", () => {
  it("adds one at the end, and leaves an empty one out", () => {
    const added = (value: string) => (draft: CardDraft) => {
      const greetings = addGreeting(draft.greetings, 99);
      return retyped({ ...draft, greetings }, 3, value);
    };
    expect(edit(V2, added("Four"))).toEqual(
      withData({ alternate_greetings: ["Two", "Three", "Four"] }),
    );
    expect(edit(V2, added(" \n"))).toBeNull();
  });

  it("swaps the first message with #2 moved up, and back is no change", () => {
    expect(
      edit(V2, (draft) => ({ greetings: moveGreeting(draft.greetings, 1, -1) })),
    ).toEqual(withData({ first_mes: "Two", alternate_greetings: ["One", "Three"] }));
    expect(
      edit(V2, (draft) => ({
        greetings: moveGreeting(moveGreeting(draft.greetings, 1, -1), 0, 1),
      })),
    ).toBeNull();
  });

  it("moves nothing past either end", () => {
    const { greetings } = cardDraftOf(V2);
    expect(moveGreeting(greetings, 0, -1)).toEqual(greetings);
    expect(moveGreeting(greetings, 2, 1)).toEqual(greetings);
  });

  it("makes #2 the first message when #1 is removed", () => {
    expect(edit(V2, (draft) => ({ greetings: draft.greetings.slice(1) }))).toEqual(
      withData({ first_mes: "Two", alternate_greetings: ["Three"] }),
    );
  });

  it("leaves an empty first message when all are removed", () => {
    expect(edit(V2, () => ({ greetings: [] }))).toEqual(
      withData({ first_mes: "", alternate_greetings: [] }),
    );
  });

  it("keeps one that was there and is emptied", () => {
    expect(edit(V2, (draft) => retyped(draft, 1, ""))).toEqual(
      withData({ alternate_greetings: ["", "Three"] }),
    );
  });

  it("keeps values that are no text in their places", () => {
    const odd = withData({ alternate_greetings: [null, "Two", 3] });
    expect(edit(odd, () => ({}))).toBeNull();
    expect(edit(odd, (draft) => retyped(draft, 2, "2"))).toEqual(
      withData({ alternate_greetings: [null, "2", 3] }),
    );
  });

  it("puts an empty text where a missing first message is moved to", () => {
    const { first_mes: _first, ...data } = DATA;
    const card = { ...V2, data };
    expect(edit(card, () => ({}))).toBeNull();
    expect(
      edit(card, (draft) => ({ greetings: moveGreeting(draft.greetings, 0, 1) })),
    ).toEqual({
      ...V2,
      data: { ...data, first_mes: "Two", alternate_greetings: ["", "Three"] },
    });
  });

  it("keeps the group-only ones apart", () => {
    expect(edit(V3, () => ({ groupGreetings: [] }))).toEqual({
      ...V3,
      data: { ...V3.data, group_only_greetings: [] },
    });
  });

  it("names them by place", () => {
    expect([0, 1, 2].map(greetingName)).toEqual([
      "Greeting #1 (Main)",
      "Greeting #2",
      "Greeting #3",
    ]);
    expect(groupGreetingName(0)).toBe("Group greeting #1");
  });
});

describe("the Character's Note", () => {
  const note = (part: Partial<CardDraft["note"]>) => (draft: CardDraft) => ({
    note: { ...draft.note, ...part },
  });

  it("shows the defaults without writing them", () => {
    expect(cardDraftOf(V2).note).toEqual({ prompt: "", depth: "4", role: "system" });
    expect(edit(V2, note({ prompt: "Stay calm." }))).toEqual(
      withData({
        extensions: { ...DATA.extensions, depth_prompt: { prompt: "Stay calm." } },
      }),
    );
  });

  it("is made where the card has no extensions", () => {
    const { extensions: _extensions, ...data } = DATA;
    expect(edit({ ...V2, data }, note({ depth: "0", role: "user" }))).toEqual({
      ...V2,
      data: { ...data, extensions: { depth_prompt: { depth: 0, role: "user" } } },
    });
  });

  it("changes only its own keys, and nothing when set back", () => {
    const depth_prompt = { prompt: "a", depth: 2, role: "assistant", more: [1] };
    const card = withData({ extensions: { ...DATA.extensions, depth_prompt } });
    expect(edit(card, note({ depth: "2" }))).toBeNull();
    expect(edit(card, note({ depth: "7" }))).toEqual(
      withData({
        extensions: { ...DATA.extensions, depth_prompt: { ...depth_prompt, depth: 7 } },
      }),
    );
  });

  it("leaves odd values as they are", () => {
    const card = withData({
      extensions: { depth_prompt: { prompt: 1, depth: "4", role: "narrator" } },
    });
    expect(cardDraftOf(card).note).toEqual({ prompt: "", depth: "", role: "" });
    expect(cardProblem(card, cardDraftOf(card))).toBeNull();
    expect(edit(card, note({ prompt: "x" }))).toEqual(
      withData({
        extensions: { depth_prompt: { prompt: "x", depth: "4", role: "narrator" } },
      }),
    );
  });

  it.each(["", "-1", "1.5", "x"])("refuses the depth %j", (depth) => {
    const draft = cardDraftOf(V2);
    expect(cardProblem(V2, { ...draft, ...note({ depth })(draft) })).toMatch(/depth/);
  });
});

describe("when V2 becomes V3", () => {
  const groupGreeting = (value: string) => () => ({
    groupGreetings: [{ key: 9, text: value, raw: undefined, place: null, added: true }],
  });

  it("does with a nickname or a group-only greeting that wasn't there", () => {
    expect(edit(V2, text("nickname", "Mi"))).toEqual({
      ...V2,
      spec: "chara_card_v3",
      spec_version: "3.0",
      data: { ...DATA, nickname: "Mi" },
    });
    expect(edit(V2, groupGreeting("Hi all"))).toEqual({
      ...V2,
      spec: "chara_card_v3",
      spec_version: "3.0",
      data: { ...DATA, group_only_greetings: ["Hi all"] },
    });
  });

  it("doesn't with one left empty, or one the card had", () => {
    expect(edit(V2, groupGreeting(""))).toBeNull();
    const card = withData({ nickname: "Mi", group_only_greetings: ["Hi"] });
    expect(edit(card, text("nickname", "Mimi"))).toEqual(
      withData({ nickname: "Mimi", group_only_greetings: ["Hi"] }),
    );
    expect(needsV3(card, cardDraftOf(card))).toEqual({
      nickname: false,
      groupGreetings: false,
    });
  });

  it("leaves a V3 card's own spec_version", () => {
    expect(edit(V3, text("nickname", "x"))).toMatchObject({ spec_version: "3.1" });
  });
});

it("asks for a name", () => {
  const draft = cardDraftOf(V2);
  expect(cardProblem(V2, draft)).toBeNull();
  expect(cardProblem(V2, { ...draft, ...text("name", " ")(draft) })).toMatch(/name/);
});

it("takes the newest assets, or their absence", () => {
  const mine = { ...V3, data: { ...V3.data, name: "Mine" } };
  const newest = { ...V3, data: { ...V3.data, name: "Theirs", assets: [] } };
  expect(withAssetsOf(mine, newest)).toEqual({
    ...V3,
    data: { ...V3.data, name: "Mine", assets: [] },
  });
  expect(withAssetsOf(mine, V2).data).not.toHaveProperty("assets");
});

it("keeps whole numbers JavaScript can't hold to the digit", () => {
  const source = '{"id":12345678901234567890,"small":4,"part":0.5}';
  expect(JSON.stringify(parseExact(source))).toBe(source);
});

describe("for the comparison", () => {
  it("reads what the fields show, and the note", () => {
    const card = withData({
      description: "a\r\nb",
      scenario: 1,
      extensions: { depth_prompt: { prompt: "Calm.", depth: 2 } },
    });
    expect(comparedCard(card)).toMatchObject({
      spec: "v2",
      description: "a\nb",
      scenario: "",
      firstMessage: "One",
      alternateGreetings: ["Two", "Three"],
      groupOnlyGreetings: [],
      characterNote: { prompt: "Calm.", depth: 2, role: "system" },
    });
    expect(comparedCard(V1)).toMatchObject({ spec: "v1", characterNote: null });
  });

  it("leaves the fields that have no place in it to the others, in order", () => {
    const extensions = { depth_prompt: { prompt: "x" }, fav: true };
    expect(otherFields(withData({ extensions, character_book: {} }))).toEqual([
      ["extensions", { fav: true }],
      ["x-unknown", DATA["x-unknown"]],
      ["avatar", DATA.avatar],
    ]);
    expect(otherFields(V1)).toEqual([["metadata", { tool: "x" }]]);
  });
});

describe("other data", () => {
  const typed = (card: Json, texts: Record<string, string>) => () => ({
    other: new Map(
      Object.entries(texts).map(([name, text]) => [name, otherEdit(card, name, text)]),
    ),
  });
  const editOther = (card: Json, texts: Record<string, string>) =>
    edit(card, typed(card, texts));

  it("lists what has no other place, and a V3 card's source always", () => {
    expect(otherNames(V2, new Map())).toEqual(["extensions", "x-unknown", "avatar"]);
    expect(otherNames(V3, new Map())).toEqual([
      "extensions",
      "x-unknown",
      "avatar",
      "assets",
      "source",
    ]);
  });

  it("changes a field alone, and nothing when only written another way", () => {
    expect(editOther(V2, { avatar: '{"a": [1, null]}' })).toEqual(
      withData({ avatar: { a: [1, null] } }),
    );
    expect(editOther(V2, { avatar: JSON.stringify(DATA.avatar) })).toBeNull();
    expect(otherField(V2, "avatar").text).toBe(JSON.stringify(DATA.avatar, null, 2));
  });

  it("keeps large whole numbers, in what is edited and beside it", () => {
    const card = parseExact(
      '{"spec":"chara_card_v2","data":{"name":"x","a":{"id":12345678901234567890}}}',
    ) as Json;
    const { text } = otherField(card, "a");
    expect(text).toContain("12345678901234567890");
    expect(JSON.stringify(editOther(card, { a: text.replace("}", ',"b":2}') }))).toBe(
      '{"spec":"chara_card_v2","data":{"name":"x","a":{"id":12345678901234567890,"b":2}}}',
    );
  });

  it("takes any name for a field's", () => {
    const card = JSON.parse(
      '{"spec":"chara_card_v2","data":{"name":"x","__proto__":1,"constructor":2}}',
    );
    const other = new Map(
      ["__proto__", "constructor"].map((name) => [name, otherEdit(card, name, "3")]),
    );
    expect(JSON.stringify(edit(card, () => ({ other })))).toBe(
      '{"spec":"chara_card_v2","data":{"name":"x","__proto__":3,"constructor":3}}',
    );
  });

  it("writes source as a list, one link per line", () => {
    const v3 = (source?: unknown) => ({
      ...V3,
      data: { ...V3.data, ...(source === undefined ? {} : { source }) },
    });
    expect(otherField(v3(), "source")).toEqual({ text: "", links: true });
    expect(editOther(v3(), { source: "\n" })).toBeNull();
    expect(editOther(v3(), { source: "https://a\n\n https://b\n" })).toEqual(
      v3(["https://a", " https://b"]),
    );
    expect(editOther(v3(["https://a", ""]), { source: "https://a\n" })).toBeNull();
    expect(editOther(v3(["https://a"]), { source: "" })).toEqual(v3([]));
    // anything else is JSON like the rest
    for (const odd of [null, "https://a", ["https://a", 1], ["a\nb"]]) {
      expect(otherField(v3(odd), "source")).toEqual({
        text: JSON.stringify(odd, null, 2),
        links: false,
      });
    }
  });

  it("isn't saved while it isn't JSON, and says why with the field's name", () => {
    const draft = { ...cardDraftOf(V2), ...typed(V2, { avatar: "{\n  x" })() };
    expect(editedCard(V2, draft)).not.toBeNull();
    expect(cardProblem(V2, draft)).toBe(
      "avatar: Line 2, column 3: a name in double quotes is expected.",
    );
  });

  describe("the extensions and the Character's Note", () => {
    const NOTE = { prompt: "Calm.", depth: 2, extra: 1 };
    const card = withData({ extensions: { a: 1, depth_prompt: NOTE, b: 2 } });
    const changes: Record<string, Partial<CardDraft>> = {
      note: { note: { prompt: "Calm.", depth: "7", role: "system" } },
      extensions: {
        other: new Map([["extensions", otherEdit(card, "extensions", '{"a": 5}')]]),
      },
    };

    it("are shown apart", () => {
      expect(JSON.parse(otherField(card, "extensions").text)).toEqual({ a: 1, b: 2 });
    });

    it.each([
      ["neither", {}, null],
      [
        "the note",
        { ...changes.note },
        { a: 1, depth_prompt: { ...NOTE, depth: 7 }, b: 2 },
      ],
      ["the extensions", { ...changes.extensions }, { a: 5, depth_prompt: NOTE }],
      [
        "both",
        { ...changes.note, ...changes.extensions },
        { a: 5, depth_prompt: { ...NOTE, depth: 7 } },
      ],
    ])("save %s changed", (_name, change, extensions) => {
      // as text: the order counts too
      expect(JSON.stringify(edit(card, () => change))).toBe(
        JSON.stringify(extensions && withData({ extensions })),
      );
    });

    it("put a new note into edited extensions, and none where there is none", () => {
      expect(editOther(V2, { extensions: "{}" })).toEqual(withData({ extensions: {} }));
      expect(
        edit(V2, () => ({
          ...changes.note,
          other: new Map([["extensions", otherEdit(V2, "extensions", "{}")]]),
        })),
      ).toEqual(
        withData({ extensions: { depth_prompt: { prompt: "Calm.", depth: 7 } } }),
      );
    });

    it("refuse a depth_prompt typed there, and what is no object", () => {
      expect(otherEdit(card, "extensions", '{"depth_prompt": {}}').problem).toBe(
        "depth_prompt can\u2019t be set here. The Character\u2019s Note is under Prompts.",
      );
      expect(otherEdit(card, "extensions", "[]").problem).toBe(
        "This has to be an object: { \u2026 }.",
      );
    });
  });
});
