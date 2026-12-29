import { expect, it } from "vitest";
import { jsonErrors } from "./jsonErrors";

it.each([
  ["a character", '{"a": x}', 6, 7],
  ["a whole emoji", '{"a": 😀}', 6, 8],
  ["the end of a line", '{"a": "x\n}', 8, 8],
  ["the end of the text", '{"a": 1', 7, 7],
  ["an empty text", "", 0, 0],
])("marks %s", (_name, text, from, to) => {
  expect(jsonErrors(text)).toEqual([{ from, to, message: expect.any(String) }]);
});

it("marks nothing in JSON", () => {
  expect(jsonErrors('{"a": [1, null]}')).toEqual([]);
});
