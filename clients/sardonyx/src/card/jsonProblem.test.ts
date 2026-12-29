import { expect, it } from "vitest";
import { jsonProblem } from "./jsonProblem";

it.each([
  ["", "Line 1, column 1: a value is expected."],
  [
    '{\n  "a": 1,\n  "b": 2\n  "c": 3\n}',
    "Line 4, column 3: a comma or } is expected.",
  ],
  ['{\n  "a": [1, 2,]\n}', "Line 2, column 14: a value is expected."],
  ['{"a": 1,}', "Line 1, column 9: a name in double quotes is expected."],
  ["{a: 1}", "Line 1, column 2: a name in double quotes is expected."],
  ['{"a" 1}', "Line 1, column 6: a colon is expected after the name."],
  ["[1 2]", "Line 1, column 4: a comma or ] is expected."],
  ["[01]", "Line 1, column 3: a comma or ] is expected."],
  ["[1.]", "Line 1, column 3: a comma or ] is expected."],
  ["[1", "Line 1, column 3: a comma or ] is expected."],
  ["{} {}", "Line 1, column 4: nothing may follow the value."],
  ["['a']", "Line 1, column 2: a value is expected."],
  ["[undefined]", "Line 1, column 2: a value is expected."],
  ['["😀", x]', "Line 1, column 7: a value is expected."],
  ['["open]', "Line 1, column 2: this text has no closing quote."],
  [
    '["a\nb"]',
    "Line 1, column 4: the line ends inside a text (a line break is written \\n).",
  ],
  [
    '["a\tb"]',
    "Line 1, column 4: a character that has to be escaped, like a tab (\\t).",
  ],
  ['["C:\\dir"]', "Line 1, column 5: an unknown escape (a backslash is written \\\\)."],
  ['["\\u12"]', "Line 1, column 3: an unknown escape (a backslash is written \\\\)."],
])("says where %j stops being JSON", (text, problem) => {
  expect(() => JSON.parse(text)).toThrow();
  expect(jsonProblem(text)).toBe(problem);
});

it.each([
  "{}",
  "[]",
  ' {"a": [1, -2.5e+3, {}, [], "\\u00e9\\n\\\\", true, false, null]} \n',
  '"text"',
  "0",
])("finds nothing in %j, which is JSON", (text) => {
  JSON.parse(text);
  expect(jsonProblem(text)).toBe("This is not JSON.");
});

it("doesn't run out of stack in a deep one", () => {
  expect(jsonProblem("[".repeat(200_000))).toBe(
    "Line 1, column 200001: a value is expected.",
  );
});
