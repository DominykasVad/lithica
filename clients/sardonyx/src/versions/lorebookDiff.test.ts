import { describe, expect, it } from "vitest";
import { comparedBook } from "@/card/bookEditing";
import type { Json } from "@/card/rawJson";
import { diffLorebooks, hasDifferences } from "./lorebookDiff";

const diff = (before: Json, after: Json) =>
  diffLorebooks(comparedBook(before), comparedBook(after));
const entries = (before: Json, after: Json) =>
  diff({ entries: [before] }, { entries: [after] }).entries;

describe("what differs of an entry", () => {
  it.each<[string, Json, Json, string, string, string]>([
    [
      "the position by its name",
      { position: "after_char", extensions: { position: 1 } },
      { position: "after_char", extensions: { position: 4 } },
      "Position",
      "After character",
      "At depth",
    ],
    [
      "its own position alone",
      { position: "before_char" },
      { position: "after_char" },
      "Position",
      "before_char",
      "after_char",
    ],
    ["the role", {}, { extensions: { role: 2 } }, "Role", "unset", "Assistant"],
    [
      "the logic",
      { extensions: { selectiveLogic: 0 } },
      { extensions: { selectiveLogic: 3 } },
      "Secondary key logic",
      "Any (AND ANY)",
      "All (AND ALL)",
    ],
    [
      "sticky",
      { extensions: { sticky: null } },
      { extensions: { sticky: 3 } },
      "Sticky",
      "unset",
      "3",
    ],
    [
      "a regular expression",
      {},
      { use_regex: true },
      "Regular expressions",
      "unset",
      "yes",
    ],
    [
      "the case once",
      { case_sensitive: null, extensions: { case_sensitive: null } },
      { case_sensitive: true, extensions: { case_sensitive: true } },
      "Case sensitive",
      "unset",
      "yes",
    ],
  ])("is %s", (_name, before, after, label, from, to) => {
    expect(entries(before, after)).toMatchObject([
      { status: "changed", flags: [{ label, before: from, after: to }], other: [] },
    ]);
  });

  it("is other data, without what has a setting", () => {
    expect(
      entries(
        { x: 1, extensions: { depth: 4, y: 1 } },
        { x: 2, extensions: { depth: 4, y: 2 } },
      ),
    ).toMatchObject([
      {
        flags: [],
        other: [
          { label: "extensions", oldText: '{\n  "y": 1\n}', newText: '{\n  "y": 2\n}' },
          { label: "x", oldText: "1", newText: "2" },
        ],
      },
    ]);
  });

  it("is nothing where a missing setting is null", () => {
    expect(entries({}, { extensions: { sticky: null }, case_sensitive: null })).toEqual(
      [],
    );
  });
});

it("tells other data of the book, and another order", () => {
  const [one, two] = [{ id: 1 }, { id: 2 }];
  const book = { entries: [one, two], extensions: { a: 1 } };
  expect(hasDifferences(diff(book, { ...book }))).toBe(false);
  expect(diff(book, { ...book, extensions: {}, odd: 1 }).bookFields).toEqual([
    { label: "extensions", oldText: '{\n  "a": 1\n}', newText: "{}" },
    { label: "odd", oldText: "", newText: "1" },
  ]);
  const moved = diff(book, { ...book, entries: [two, one] });
  expect(moved).toMatchObject({ reordered: true, entries: [] });
  expect(hasDifferences(moved)).toBe(true);
  // one more is not another order
  expect(diff(book, { ...book, entries: [{ id: 3 }, one, two] }).reordered).toBe(false);
});
