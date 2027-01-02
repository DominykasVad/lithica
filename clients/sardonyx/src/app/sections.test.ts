import { describe, expect, it } from "vitest";
import {
  availableSections,
  CARDS_SECTION,
  hasCardToken,
  hasLorebookToken,
  kindRedirect,
  LIBRARY_SECTION,
  LOREBOOKS_SECTION,
  SECTIONS,
  scopedQuery,
  sectionByKind,
} from "./sections";

describe("sections", () => {
  it("lists all three sections with cards on, and only Library with cards off", () => {
    expect(availableSections(["cards"]).map((s) => s.name)).toEqual([
      "Library",
      "Cards",
      "Lorebooks",
    ]);
    expect(availableSections([]).map((s) => s.name)).toEqual(["Library"]);
  });

  it("maps post kinds to their section, falling back to Library", () => {
    expect(sectionByKind("media", ["cards"])).toBe(LIBRARY_SECTION);
    expect(sectionByKind("card", ["cards"])).toBe(CARDS_SECTION);
    expect(sectionByKind("lorebook", ["cards"])).toBe(LOREBOOKS_SECTION);
    expect(sectionByKind("other", ["cards"])).toBe(LIBRARY_SECTION);
    expect(sectionByKind("card", [])).toBe(LIBRARY_SECTION);
    expect(sectionByKind("lorebook", [])).toBe(LIBRARY_SECTION);
  });

  it("adds kind:<section> when cards is on, and adds nothing to Library when cards is off", () => {
    expect(scopedQuery("", LIBRARY_SECTION, true)).toBe("kind:media");
    expect(scopedQuery("sea -nsfw", LIBRARY_SECTION, true)).toBe(
      "sea -nsfw kind:media",
    );
    expect(scopedQuery("", CARDS_SECTION, true)).toBe("kind:card");
    expect(scopedQuery("sea", CARDS_SECTION, true)).toBe("sea kind:card");
    expect(scopedQuery("sea", LOREBOOKS_SECTION, true)).toBe("sea kind:lorebook");
    expect(scopedQuery("", LIBRARY_SECTION, false)).toBe("");
    expect(scopedQuery("sea", LIBRARY_SECTION, false)).toBe("sea");
  });
});

describe("kindRedirect (rule 2)", () => {
  it("redirects a single non-negated kind: token naming an available section and strips it", () => {
    expect(kindRedirect("kind:card", SECTIONS)).toEqual({
      section: CARDS_SECTION,
      query: "",
    });
    expect(kindRedirect("sea kind:lorebook -nsfw", SECTIONS)).toEqual({
      section: LOREBOOKS_SECTION,
      query: "sea -nsfw",
    });
    expect(kindRedirect("KIND:MEDIA sea", SECTIONS)).toEqual({
      section: LIBRARY_SECTION,
      query: "sea",
    });
  });

  it("returns null for negated, multi-value, repeated, unknown or unavailable kinds", () => {
    expect(kindRedirect("-kind:card", SECTIONS)).toBeNull();
    expect(kindRedirect("kind:card,lorebook", SECTIONS)).toBeNull();
    expect(kindRedirect("kind:card kind:lorebook", SECTIONS)).toBeNull();
    expect(kindRedirect("kind:card -kind:media", SECTIONS)).toBeNull();
    expect(kindRedirect("kind:card kind:card", SECTIONS)).toBeNull();
    expect(kindRedirect("kind:unknown", SECTIONS)).toBeNull();
    expect(kindRedirect("kind:card*", SECTIONS)).toBeNull();
    expect(kindRedirect("sea", SECTIONS)).toBeNull();
    expect(kindRedirect("kind:card", [LIBRARY_SECTION])).toBeNull();
  });
});

it("hasLorebookToken matches a non-negated lorebook-name token", () => {
  expect(hasLorebookToken("sea lorebook-name:*gull*")).toBe(true);
  expect(hasLorebookToken("-lorebook-name:gull lorebook-name")).toBe(false);
  expect(hasLorebookToken("card-lorebook:yes")).toBe(false);
  expect(hasCardToken("lorebook-name:gull")).toBe(false);
});

it("`card:` finds pictures, not cards", () => {
  expect(hasCardToken("card:12 listed:any")).toBe(false);
  expect(hasLorebookToken("card:12 listed:any")).toBe(false);
});

describe("hasCardToken (rule 3)", () => {
  it("matches any non-negated card-* filter token including -min and -max forms", () => {
    for (const query of [
      "card-name:*ashwyn*",
      "card-creator:ashwyn",
      "sea card-spec:v2",
      "card-format:png,charx",
      "card-lorebook:yes",
      "card-greetings:2..",
      "card-greetings-min:2",
      "card-greetings-max:5",
      "CARD-SPEC:V3",
      "-card-spec:v1 card-format:charx",
    ]) {
      expect(hasCardToken(query), query).toBe(true);
    }
  });

  it("ignores negated tokens, plain tags and unrelated keys", () => {
    for (const query of [
      "",
      "sea -nsfw",
      "-card-creator:ashwyn",
      "-card-spec:v2",
      "-card-format:png",
      "-card-lorebook:yes",
      "-card-greetings:2..",
      "-card-greetings-min:2",
      "-card-greetings-max:5",
      "card-spec",
      "card-other:1",
      "kind:card",
    ]) {
      expect(hasCardToken(query), query).toBe(false);
    }
  });
});
