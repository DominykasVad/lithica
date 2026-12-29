import { describe, expect, it } from "vitest";
import { MACRO_START, macroRest } from "./macros";
import { textMarks } from "./marks";

const marked = (text: string) =>
  textMarks(text).map(({ from, to, kind }) => [kind, text.slice(from, to)]);

describe("what is coloured", () => {
  it("is macros, emphasis and pictures, and nothing else of Markdown", () => {
    expect(
      marked(
        "# Hi {{char}}\n*waves* and **shouts**\n![a *map*](https://x.example/a.png) <img src='b.png'> `code` [link](https://x.example)",
      ),
    ).toEqual([
      ["macro", "{{char}}"],
      ["em", "*waves*"],
      ["strong", "**shouts**"],
      ["picture", "![a *map*](https://x.example/a.png)"],
      ["picture", "<img src='b.png'>"],
    ]);
  });

  it("is a macro inside emphasis too, the outer mark first", () => {
    expect(marked("*{{user}} nods*")).toEqual([
      ["em", "*{{user}} nods*"],
      ["macro", "{{user}}"],
    ]);
  });

  it("isn't a list, a lone star, or emphasis over a line's end", () => {
    expect(marked("* one\n* two\n2 * 3 * 4\n*open\nclosed*")).toEqual([]);
  });

  it("is found quickly in a long text of nothing but openings", () => {
    const start = performance.now();
    for (const piece of ["*", "{{", "<img ", "**a"]) {
      textMarks(piece.repeat(4_000));
    }
    expect(performance.now() - start).toBeLessThan(1_000);
  });
});

describe("a macro being typed", () => {
  it.each([
    ["{{", true],
    ["Hi {{ch", true],
    ["{{random:a, b", true],
    ["{", false],
    ["{{char}}", false],
    ["{{char\n", false],
  ])("is seen in %j: %s", (before, seen) => {
    expect(MACRO_START.test(before)).toBe(seen);
  });

  it.each([
    // closed by itself
    ["}}", 2],
    ["}", 1],
    // the cursor within its name
    ["ar}} there", 4],
    ["", 0],
    [" and {{user}}", 0],
    ["ar and more", 0],
  ])("takes from %j the first %i characters", (after, length) => {
    expect(macroRest(after)).toBe(length);
  });
});
