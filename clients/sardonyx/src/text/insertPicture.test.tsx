import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { CardImageMapProvider, CardText, TextModeProvider } from "./CardText";
import { pictureInsertion, pictureText } from "./insertPicture";
import { styledHtml } from "./styled";

const PICTURE = "![a](lithica:post/7)";

/** `|` is the cursor, two of them a selection; the answer has the cursor too. */
function put(marked: string): string {
  const [before = "", middle = "", after] = marked.split("|");
  const selected = after === undefined ? "" : middle;
  const text = before + selected + (after ?? middle);
  const to = before.length + selected.length;
  const {
    from,
    to: end,
    insert,
    cursor,
  } = pictureInsertion(text, before.length, to, PICTURE);
  const all = text.slice(0, from) + insert + text.slice(end);
  return `${all.slice(0, cursor)}|${all.slice(cursor)}`.replace(PICTURE, "P");
}

describe("where a picture goes", () => {
  it.each([
    ["an empty text", "|", "P|"],
    ["the middle of a line", "One |two", "One\n\nP|\n\ntwo"],
    ["the middle of a word", "On|e", "On\n\nP|\n\ne"],
    ["the beginning", "|One", "P|\n\nOne"],
    ["the end", "One|", "One\n\nP|"],
    ["the end of a line", "One|\nTwo", "One\n\nP|\n\nTwo"],
    ["an empty line", "One\n|\nTwo", "One\n\nP|\n\nTwo"],
    ["between paragraphs", "One\n\n|Two", "One\n\nP|\n\nTwo"],
    ["the end of a paragraph", "One|\n\nTwo", "One\n\nP|\n\nTwo"],
    ["more blank lines than one", "One\n\n|\n\nTwo", "One\n\nP|\n\nTwo"],
    ["a blank line with spaces", "One\n  \n|Two", "One\n  \nP|\n\nTwo"],
    ["an indented line", "One\n\n    |", "One\n\nP|"],
    ["a last line that is empty", "One\n|", "One\n\nP|"],
    ["a text of blank lines", "\n|\n", "\nP|\n"],
    ["a selection", "One |two| three", "One\n\nP|\n\nthree"],
    ["a selection of everything", "|One\n\ntwo|", "P|"],
    ["\\r\\n in a line", "One\r\nTwo |three", "One\r\nTwo\r\n\r\nP|\r\n\r\nthree"],
    ["\\r\\n between", "One\r\n\r\n|\r\nTwo", "One\r\n\r\nP|\r\n\r\nTwo"],
  ])("%s", (_name, text, expected) => {
    expect(put(text)).toBe(expected);
  });

  it("is within the text, whatever place is asked for", () => {
    expect(pictureInsertion("One", 90, 95, PICTURE)).toMatchObject({ from: 3, to: 3 });
  });
});

// the same as written in server/lithica/tests/modules/test_card_image_links.py
const DESCRIPTIONS = [
  ["", "![](lithica:post/7)"],
  ["A lamp, lit", "![A lamp, lit](lithica:post/7)"],
  ["a [b] c", "![a \\[b\\] c](lithica:post/7)"],
  ["]( [", "![\\]( \\[](lithica:post/7)"],
  ["back\\slash\\", "![back\\\\slash\\\\](lithica:post/7)"],
  ["one ` tick", "![one \\` tick](lithica:post/7)"],
  ['<img src="x', '![&lt;img src="x](lithica:post/7)'],
  ["<!-- a", "![&lt;!-- a](lithica:post/7)"],
  ["&lt; & &amp;", "![&amp;lt; & &amp;amp;](lithica:post/7)"],
  ["![x](y)", "![!\\[x\\](y)](lithica:post/7)"],
] as const;

describe("the description", () => {
  it.each(DESCRIPTIONS)("%j is written and read back", (description, written) => {
    expect(pictureText(7, description)).toBe(written);
    // what could pair with it stands after it
    const text = `${written}\n\nAfter \` it > "it" --> it.`;
    render(
      <TextModeProvider mode="readable">
        <CardImageMapProvider
          images={new Map([["lithica:post/7", "/data/posts/7.png"]])}
        >
          <CardText text={text} />
        </CardImageMapProvider>
      </TextModeProvider>,
    );
    const picture = screen.getByAltText(description, { trim: false });
    expect(picture).toHaveAttribute("src", "/data/posts/7.png");
    expect(screen.getByText(/^After/)).toBeInTheDocument();

    const styled = new DOMParser().parseFromString(styledHtml(text), "text/html");
    const image = styled.querySelector("img");
    expect(image?.getAttribute("src")).toBe("lithica:post/7");
    expect(image?.getAttribute("alt")).toBe(description);
  });

  it("is one line, without spaces around it", () => {
    expect(pictureText(7, " a\r\nb\n\nc ")).toBe("![a b c](lithica:post/7)");
  });
});
