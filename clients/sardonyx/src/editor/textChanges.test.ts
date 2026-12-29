import { expect, it } from "vitest";
import { keepingCursor, placeAfter, textChanges } from "./textChanges";

const apply = (text: string, changes: ReturnType<typeof textChanges>) =>
  [...changes]
    .reverse()
    .reduce(
      (now, { from, to, insert }) => now.slice(0, from) + insert + now.slice(to),
      text,
    );

const BEFORE =
  "One\n![](https://a.example/1.png) and\nmore\n![](https://a.example/2.png)";
const AFTER = "One\n![](lithica:post/1) and\nmore\n![](lithica:post/2)";

it("finds each changed line's own change", () => {
  const changes = textChanges(BEFORE, AFTER);
  expect(changes).toHaveLength(2);
  expect(apply(BEFORE, changes)).toBe(AFTER);
});

it.each([
  ["one\ntwo", "one\nand\ntwo"],
  ["aa", "aaa"],
  ["aaa", "aa"],
  ["", "x"],
  ["x", ""],
])("leads from %j to %j", (before, after) => {
  expect(apply(before, textChanges(before, after))).toBe(after);
});

it("keeps a place between, before and after the changes", () => {
  const changes = textChanges(BEFORE, AFTER);
  for (const word of ["One", " and", "more"]) {
    expect(placeAfter(changes, BEFORE.indexOf(word))).toBe(AFTER.indexOf(word));
  }
  expect(placeAfter(changes, BEFORE.length)).toBe(AFTER.length);
});

it("gives the field being typed in its cursor back", () => {
  const field = document.createElement("textarea");
  document.body.append(field);
  field.value = BEFORE;
  field.focus();
  const at = BEFORE.indexOf("more") + 2;
  field.setSelectionRange(at, at);
  keepingCursor(() => {
    field.value = AFTER;
  });
  expect(field.selectionStart).toBe(AFTER.indexOf("more") + 2);
  expect(field.selectionEnd).toBe(field.selectionStart);
  field.remove();
});
