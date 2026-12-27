import { describe, expect, it } from "vitest";
import {
  type Choice,
  fieldsOf,
  isNsfw,
  makeChoice,
  matching,
  move,
  showCard,
  showTogether,
  skipped,
  type TagLookupResult,
} from "./tagChoice";

const has = (name: string, usages: number, names = [name]): TagLookupResult => ({
  name,
  sources: [name],
  tag: { names, category: "default", usages },
  fixed: false,
});
const lacks = (name: string): TagLookupResult => ({
  name,
  sources: [name],
  tag: null,
  fixed: false,
});
const RESULTS = [
  has("fantasy", 5),
  has("sea", 9),
  lacks("zeal"),
  lacks("oc"),
  { ...has("nsfw", 7), fixed: true },
];
const CARDS = [
  { id: 1, tags: ["fantasy", "zeal", "oc"] },
  { id: 2, tags: ["sea", "oc", "nsfw"] },
  { id: 3, tags: ["fantasy", "zeal", "sea", "oc"] },
];

function choiceOf(...args: Parameters<typeof makeChoice>): Choice {
  const choice = makeChoice(...args);
  if (!choice) {
    throw new Error("nothing to choose");
  }
  return choice;
}
const key = (choice: Choice, name: string) =>
  [...choice.tags.values()].find((tag) => tag.name === name)?.key ?? "";
const put = (choice: Choice, name: string, on: boolean) =>
  move(choice, [key(choice, name)], on);
const names = (choice: Choice) => {
  const { on, out } = fieldsOf(choice);
  return { on: on.map((tag) => tag.name), out: out.map((tag) => tag.name) };
};
const skips = (choice: Choice) => Object.fromEntries(skipped(choice));

describe("the choice to start with", () => {
  it("has the site's tags on the cards and new ones left out, in order", () => {
    const choice = choiceOf(CARDS, RESULTS);
    // existing by use, new by number of cards
    expect(names(choice)).toEqual({
      on: ["sea", "nsfw", "fantasy"],
      out: ["oc", "zeal"],
    });
    expect(fieldsOf(choice).out.map((tag) => tag.cards)).toEqual([3, 2]);
    expect(skips(choice)).toEqual({ 1: ["zeal", "oc"], 2: ["oc"], 3: ["zeal", "oc"] });
  });

  it("is none where no card has a tag to choose", () => {
    expect(makeChoice([], RESULTS)).toBeNull();
    expect(makeChoice([{ id: 1, tags: [] }], RESULTS)).toBeNull();
    // only fixed ones: the NSFW tag, and one typed for all files
    const cards = [{ id: 1, tags: ["nsfw", "sea"] }];
    expect(makeChoice(cards, RESULTS, ["Sea"])).toBeNull();
    // the site takes no such name for a tag: no result for it
    expect(makeChoice([{ id: 1, tags: ["x".repeat(500)] }], RESULTS)).toBeNull();
  });

  it("leaves cards without tags to choose out of it, and their tags", () => {
    const choice = choiceOf(
      [
        { id: 1, tags: ["nsfw"] },
        { id: 2, tags: ["sea"] },
      ],
      RESULTS,
    );
    expect(choice.cards.map((card) => card.id)).toEqual([2]);
    expect(names(choice)).toEqual({ on: ["sea"], out: [] });
  });

  it("takes two names of one tag for one, shown as the site names it", () => {
    const alias = { ...has("ocean", 9, ["Sea", "ocean"]), sources: ["ocean", "sea"] };
    const choice = choiceOf(
      [
        { id: 1, tags: ["sea", "ocean"] },
        { id: 2, tags: ["ocean"] },
      ],
      [alias],
    );
    expect(names(choice)).toEqual({ on: ["Sea"], out: [] });
    expect(fieldsOf(choice).on[0]).toMatchObject({ cards: 2, names: ["ocean", "sea"] });
    expect(skips(put(choice, "Sea", false))).toEqual({ 1: ["ocean"], 2: ["ocean"] });
    // the same tag in the answers of two requests
    const split = choiceOf(
      [{ id: 1, tags: ["sea", "ocean"] }],
      [has("ocean", 9, ["Sea", "ocean"]), has("sea", 9, ["Sea", "ocean"])],
    );
    expect(names(split)).toEqual({ on: ["Sea"], out: [] });
  });
});

describe("fixed tags", () => {
  it("stay on: the site's NSFW tag, one that does not exist yet too", () => {
    const choice = choiceOf(CARDS, [
      ...RESULTS.slice(0, 4),
      { ...lacks("nsfw"), fixed: true },
    ]);
    expect(names(choice).on).toContain("nsfw");
    expect(names(put(choice, "nsfw", false)).on).toContain("nsfw");
    expect(choice.cards.map((card) => isNsfw(choice, card))).toEqual([
      false,
      true,
      false,
    ]);
  });

  it("typed for all files are on every card, whoever has them", () => {
    const results = [...RESULTS, lacks("mine")];
    let choice = choiceOf(CARDS, results, ["OC", "Mine"]);
    expect(fieldsOf(choice).on.filter((tag) => tag.fixed === "typed")).toMatchObject([
      { name: "Mine", cards: 3 },
      { name: "OC", cards: 3 },
    ]);
    choice = put(choice, "OC", false);
    expect(skips(choice)).toEqual({ 1: ["zeal"], 2: [], 3: ["zeal"] });
    expect(names(showCard(choice, 1)).on).toEqual(["sea", "nsfw", "Mine", "OC"]);
  });
});

describe("all cards together", () => {
  it("moves a tag on every card that has it, and only there", () => {
    let choice = put(choiceOf(CARDS, RESULTS), "zeal", true);
    choice = put(choice, "sea", false);
    expect(names(choice)).toEqual({
      on: ["nsfw", "fantasy", "zeal"],
      out: ["sea", "oc"],
    });
    expect(skips(choice)).toEqual({ 1: ["oc"], 2: ["oc", "sea"], 3: ["oc", "sea"] });
  });

  it("moves all of a field, or the ones given", () => {
    const start = choiceOf(CARDS, RESULTS);
    const all = [...start.tags.keys()];
    expect(names(move(start, all, false)).on).toEqual(["nsfw"]);
    expect(names(move(start, all, true)).out).toEqual([]);
    const some = [key(start, "oc")];
    expect(names(move(start, some, true)).out).toEqual(["zeal"]);
  });
});

describe("a search", () => {
  const choice = choiceOf(
    [{ id: 1, tags: ["slow_burn", "ocean", "burning", "nsfw"] }],
    [
      lacks("slow_burn"),
      lacks("burning"),
      has("ocean", 9, ["Sea", "ocean"]),
      { ...has("nsfw", 7), fixed: true },
    ],
  );
  const found = (text: string) => {
    const { on, out } = fieldsOf(choice);
    return matching([...on, ...out], text).map((tag) => tag.name);
  };

  it("finds a tag by any of its names, a space for `_`", () => {
    expect(found("BURN")).toEqual(["burning", "slow_burn"]);
    expect(found(" slow b")).toEqual(["slow_burn"]);
    expect(found("ocea")).toEqual(["Sea"]);
    expect(found("sea")).toEqual(["Sea"]);
    expect(found("dragon")).toEqual([]);
    expect(found(" ")).toHaveLength(4);
  });

  it("moves only what it found", () => {
    const shown = matching(fieldsOf(choice).out, "slow").map((tag) => tag.key);
    expect(skips(move(choice, shown, true))).toEqual({ 1: ["burning"] });
  });
});

describe("one by one", () => {
  it("shows a card's own tags, and carries what is decided to those not seen", () => {
    let choice = showCard(put(choiceOf(CARDS, RESULTS), "oc", true), 0);
    // what was chosen for all is where every card starts
    expect(names(choice)).toEqual({ on: ["fantasy", "oc"], out: ["zeal"] });
    choice = put(put(choice, "zeal", true), "fantasy", false);
    choice = showCard(choice, 1);
    expect(names(choice)).toEqual({ on: ["sea", "nsfw", "oc"], out: [] });
    choice = showCard(put(choice, "sea", false), 2);
    expect(names(choice)).toEqual({ on: ["oc", "zeal"], out: ["sea", "fantasy"] });
    // back to one before: those already looked at stay as they are
    choice = put(showCard(choice, 0), "zeal", false);
    expect(names(showCard(choice, 2)).on).toEqual(["oc", "zeal"]);
  });

  it("is the same for the rest when it stops there", () => {
    const choice = put(showCard(choiceOf(CARDS, RESULTS), 0), "oc", true);
    expect(skips(choice)).toEqual({ 1: ["zeal"], 2: [], 3: ["zeal"] });
  });

  it("leaves the cards before one chosen from the list alone", () => {
    const choice = put(showCard(choiceOf(CARDS, RESULTS), 1), "oc", true);
    expect(skips(choice)).toEqual({ 1: ["zeal", "oc"], 2: [], 3: ["zeal"] });
  });

  it("goes back to all together with what the first card with a tag says", () => {
    let choice = showCard(choiceOf(CARDS, RESULTS), 0);
    choice = put(choice, "zeal", true);
    choice = put(showCard(choice, 2), "zeal", false);
    choice = put(choice, "sea", false);
    choice = showTogether(choice);
    expect(names(choice)).toEqual({
      on: ["sea", "nsfw", "fantasy", "zeal"],
      out: ["oc"],
    });
    expect(skips(choice)).toEqual({ 1: ["oc"], 2: ["oc"], 3: ["oc"] });
    // and one by one again: no card counts as looked at but the first
    expect([...showCard(choice, 0).seen]).toEqual([1]);
  });
});
