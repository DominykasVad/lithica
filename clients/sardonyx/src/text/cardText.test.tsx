import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CardImageMapProvider,
  CardText,
  COPY_FEEDBACK_MS,
  CopyTextButton,
  examples,
  TextModeProvider,
} from "./CardText";
import { decodeEntities, htmlToText } from "./htmlText";

function readable(text: string) {
  return render(<CardText text={text} />).container;
}

function source(text: string) {
  return render(
    <TextModeProvider mode="source">
      <CardText text={text} />
    </TextModeProvider>,
  ).container;
}

// What the creator notes of a card from Chub look like: a style sheet and
// nested blocks with classes, an image, entities.
const STYLED_NOTES = `<div class="am-wrap"><style>.am-wrap{max-width:1100px;background:linear-gradient(135deg,#120d10,#1b1216)}
.am-title{font-size:17px}</style>
<div class="am-hero"><img src="https://files.example/hero.png" alt="Amelia"></div>
<div class="am-section"><div class="am-title">About   Amelia</div>
<div class="am-text">Bookstore manager &amp; writer &mdash; she loves &quot;slow&quot; mornings.<br>Second line&nbsp;here.</div></div>
<ul><li>Coffee</li><li>Books &#x2764;</li></ul><script>alert(1)</script></div>`;

describe("card text, readable", () => {
  it("is Markdown", () => {
    const shown = readable("*She smiles.* **Loudly.**\n\n- one\n- two");
    expect(shown.querySelector("em")).toHaveTextContent("She smiles.");
    expect(shown.querySelector("strong")).toHaveTextContent("Loudly.");
    expect(shown.querySelectorAll("li")).toHaveLength(2);
  });

  it("shows the text of HTML, not its markup: no CSS, no script, blocks as lines", () => {
    const shown = readable(STYLED_NOTES);
    const block = shown.querySelector("[data-text=readable]") as HTMLElement;
    const lines = (block.textContent ?? "").split("\n").filter(Boolean);
    expect(lines).toEqual([
      "About Amelia",
      'Bookstore manager & writer — she loves "slow" mornings.',
      "Second line\u00a0here.",
      "Coffee",
      "Books ❤",
    ]);
    // nothing of the markup, the style sheet or the script is left
    for (const gone of ["<", "am-wrap", "{", "max-width", "alert"]) {
      expect(block.textContent).not.toContain(gone);
    }
    // nor drawn: no element of the card's, and no image
    expect(block.querySelector("div, style, script, img, ul")).toBeNull();
  });

  it("keeps HTML among Markdown as text, a block tag as a line break", () => {
    const shown = readable(
      'Before <span class="x" onclick="alert(1)">inside</span> after<br>next\n\n<script>\nalert(2)\n\nmore()\n</script>\n\n*still Markdown*',
    );
    const paragraphs = [...shown.querySelectorAll("[data-text] p")].map(
      (p) => p.textContent,
    );
    expect(paragraphs).toEqual(["Before inside after\nnext", "still Markdown"]);
    expect(shown.querySelector("em")).toHaveTextContent("still Markdown");
    expect(
      shown.querySelector("[data-text] span:not([data-macro]), [data-text] br"),
    ).toBeNull();
  });

  it("does not load images: it names them", () => {
    const shown = readable(
      "![a red door](https://example.com/door.png) and ![](https://example.com/x.png)",
    );
    expect(shown.querySelector("img")).toBeNull();
    expect(shown).toHaveTextContent("[image: a red door] and [image]");
    expect(shown.innerHTML).not.toContain("example.com");
  });

  it("shows archived images and lithica:post references from the map with safe attributes only", () => {
    const map = new Map([
      [
        "https://cdn.example/door.png",
        "/data/posts/41_abc.png?e=1799999999&s=signed_token",
      ],
      ["lithica:post/42", "/data/posts/42_def.webp?e=1799999999&s=other_token"],
    ]);
    const shown = render(
      <CardImageMapProvider images={map}>
        <CardText
          text={
            '![a red door](https://cdn.example/door.png "extra title") ' +
            "![ref pic](lithica:post/42) " +
            "![unmapped](https://cdn.example/other.png) " +
            "![missing ref](lithica:post/99)"
          }
        />
      </CardImageMapProvider>,
    ).container;

    const imgs = [...shown.querySelectorAll("img")];
    expect(imgs).toHaveLength(2);
    expect(imgs[0]).toHaveAttribute(
      "src",
      "/data/posts/41_abc.png?e=1799999999&s=signed_token",
    );
    expect(imgs[0]).toHaveAttribute("alt", "a red door");
    expect(imgs[0]).toHaveAttribute("loading", "lazy");
    expect(imgs[0]).toHaveAttribute("decoding", "async");
    expect(imgs[0]).toHaveAttribute("referrerpolicy", "no-referrer");
    expect(imgs[0]?.hasAttribute("title")).toBe(false);
    expect(imgs[0]?.hasAttribute("data-archived")).toBe(false);
    expect(imgs[0]?.hasAttribute("width")).toBe(false);
    expect(imgs[0]?.hasAttribute("srcset")).toBe(false);

    expect(imgs[1]).toHaveAttribute(
      "src",
      "/data/posts/42_def.webp?e=1799999999&s=other_token",
    );
    expect(imgs[1]).toHaveAttribute("alt", "ref pic");
    expect(shown).toHaveTextContent("[image: unmapped]");
    expect(shown).toHaveTextContent("[image: missing ref]");
    expect(shown.innerHTML).not.toContain("cdn.example");
  });

  it("links only to http(s), opening apart, and shows where a link goes", () => {
    const shown = readable(
      "[the wiki](https://example.com/wiki) [mail](mailto:a@b.c) [run](javascript:alert(1)) [here](/posts/1) <https://example.org>",
    );
    const links = screen.getAllByRole("link");
    expect(links.map((link) => link.getAttribute("href"))).toEqual([
      "https://example.com/wiki",
      "https://example.org",
    ]);
    for (const link of links) {
      expect(link).toHaveAttribute("rel", "noopener noreferrer nofollow ugc");
      expect(link).toHaveAttribute("target", "_blank");
    }
    expect(shown).toHaveTextContent(
      "the wiki (https://example.com/wiki) mail (mailto:a@b.c) run (javascript:alert(1)) here (/posts/1) https://example.org",
    );
  });

  it("styles macros as written, also inside Markdown, and replaces none", () => {
    const shown = readable("{{char}} looks at *{{user}}*.\n\n- {{random:a,b}}");
    const styled = [...shown.querySelectorAll("[data-macro]")];
    expect(styled.map((one) => one.textContent)).toEqual([
      "{{char}}",
      "{{user}}",
      "{{random:a,b}}",
    ]);
    expect(styled[1]?.closest("em")).not.toBeNull();
    expect(shown).toHaveTextContent("{{char}} looks at {{user}}.");
  });
});

/** The blocks of the text shown: each one's element and text. */
function blocks(text: string) {
  const block = readable(text).querySelector("[data-text=readable]");
  return [...(block?.children ?? [])].map((one) => [
    one.tagName.toLowerCase(),
    one.textContent,
  ]);
}

describe("card text, readable, with made-up tags", () => {
  it("shows them as written, with and without empty lines around them", () => {
    expect(blocks("<Nora>\n\nTall.\n\n</Nora>")).toEqual([
      ["p", "<Nora>"],
      ["p", "Tall."],
      ["p", "</Nora>"],
    ]);
    expect(blocks("<Nora>\nTall.\nQuiet.\n</Nora>")).toEqual([
      ["p", "<Nora>\nTall.\nQuiet.\n</Nora>"],
    ]);
  });

  it("reads the Markdown directly under them", () => {
    const shown = readable(
      "<Nora>\n- *tall*\n- quiet\n\n</Nora>\n**Loud** &amp; so on",
    );
    expect([...shown.querySelectorAll("li")].map((li) => li.textContent)).toEqual([
      "tall",
      "quiet",
    ]);
    expect(shown.querySelector("li em")).toHaveTextContent("tall");
    expect(shown.querySelector("strong")).toHaveTextContent("Loud");
    expect(shown.querySelector("[data-text]")?.lastElementChild?.textContent).toBe(
      "</Nora>\nLoud & so on",
    );
    expect(blocks("<setting>\n# Harbour\ntext")).toEqual([
      ["p", "<setting>"],
      ["h1", "Harbour"],
      ["p", "text"],
    ]);
  });

  it.each([
    ["in a sentence", "Ask <USER> about <my-note>it</my-note>."],
    ["never closed", "<Nora>\nTall."],
    ["self-closing", "<Nora/> and <Nora />"],
    ["with attributes", '<Nora age="30" mood=\'*sad* &amp;  "low" {{x}}\'>'],
    ["with a > in an attribute", '<Nora says="a > b">hi</Nora>'],
    ["over two lines", '<Nora age="30"\nmood="low">'],
    ["nested", "<Nora><looks>\ntall\n</looks></Nora>"],
    ["named like the start of HTML", "<title-card>a</title-card> <p-note>b"],
  ])("shows one %s", (_name, text) => {
    expect(blocks(text)).toEqual([["p", text]]);
  });

  it("shows one in a list item and in a quote", () => {
    const shown = readable("- <Nora>\n  *tall*\n- b\n\n> <USER>\n> **c**");
    expect(shown.querySelector("li")).toHaveTextContent("<Nora> tall");
    expect(shown.querySelector("li em")).toHaveTextContent("tall");
    expect(shown.querySelector("blockquote")).toHaveTextContent("<USER> c");
    expect(shown.querySelector("blockquote strong")).toHaveTextContent("c");
  });

  it("hides real HTML beside them, in blocks and in sentences", () => {
    expect(
      blocks(
        '<div class="x">\n<Nora  mood="a  b &amp;">\n<b>Tall</b> &amp; quiet</Nora><br>\nmore\n</div>',
      ),
    ).toEqual([["p", '<Nora  mood="a  b &amp;"> Tall & quiet</Nora>\nmore']]);
    expect(blocks("<Nora>\n<FONT color=red>red</FONT> <b>bold</b>")).toEqual([
      ["p", "<Nora>\nred bold"],
    ]);
    // names writers also use as structure stay HTML
    expect(blocks("<summary>short</summary>\n\n<circle>c</circle>")).toEqual([
      ["p", "short"],
      ["p", "c"],
    ]);
    // HTML alone on its line starts a block, but does not cut a paragraph
    expect(blocks("<b>\n*as HTML*\n</b>")).toEqual([["p", "*as HTML*"]]);
    expect(blocks("one\n<b>\n*two*\n</b>")).toEqual([["p", "one\n\ntwo\n"]]);
  });

  it("makes no element of them and runs nothing", () => {
    const tag = '<Nora onclick="alert(1)">';
    const shown = readable(
      `${tag}hi</Nora>\n\n<nora><script>alert(2)</script></nora>\n\n<nora>\n<style>p{}</style>\n</nora>`,
    );
    const block = shown.querySelector("[data-text]") as HTMLElement;
    expect([...block.children].map((one) => one.textContent)).toEqual([
      `${tag}hi</Nora>`,
      "<nora></nora>",
      "<nora>",
      "</nora>",
    ]);
    expect(block.querySelector(":not(p)")).toBeNull();
    expect(block.querySelector("[onclick]")).toBeNull();
  });

  it("keeps the text after an inline script that is never closed", () => {
    expect(blocks("a <script>b *c*")).toEqual([["p", "a b c"]]);
  });

  it("shows code as written", () => {
    const shown = readable('`<Nora>` \\<USER>\n\n```\n<Nora a="&lt;">\n</Nora>\n```');
    expect([...shown.querySelectorAll("code")].map((one) => one.textContent)).toEqual([
      "<Nora>",
      '<Nora a="&lt;">\n</Nora>\n',
    ]);
    expect(shown.querySelector("p")?.textContent).toBe("<Nora> <USER>");
  });

  it("shows a text with no other markup the same in Styled", () => {
    const text = "<Nora>\n- tall\n\n</Nora>";
    const styled = render(
      <TextModeProvider mode="styled">
        <CardText text={text} />
      </TextModeProvider>,
    ).container;
    expect(styled.querySelector("iframe")).toBeNull();
    expect(styled.innerHTML).toBe(readable(text).innerHTML);
  });
});

describe("card text, source", () => {
  const originalClipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    if (originalClipboard) {
      Object.defineProperty(navigator, "clipboard", originalClipboard);
    } else {
      Reflect.deleteProperty(navigator, "clipboard");
    }
  });

  it("is a monospace full-width wrapped code block with every character and macros styled", () => {
    const written =
      "  *Not italic*\n\n<div>kept</div>  ![x](https://example.com/x.png)\n{{char}}\ttab\n" +
      "a".repeat(200);
    const shown = source(written);
    const block = shown.querySelector("[data-text=source]");
    expect(block?.tagName).toBe("PRE");
    expect(block?.textContent).toBe(written);
    expect(block).toHaveClass(
      "font-mono",
      "text-xs",
      "w-full",
      "whitespace-pre-wrap",
      "wrap-anywhere",
    );
    expect(block).not.toHaveClass("max-w-[75ch]");
    expect(block?.querySelector("em, img, div")).toBeNull();
    expect(shown.querySelector("[data-macro]")).toHaveTextContent("{{char}}");
  });

  it("copies exact text with macros and line ends, announces Copied briefly, and resets", async () => {
    const exact = "Line 1 {{user}}\r\n\r\n<START>\n  {{char}}:\ttab";
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    vi.useFakeTimers({ toFake: ["setTimeout"] });

    render(<CopyTextButton text={exact} label="Copy Description" />);
    const button = screen.getByRole("button", { name: "Copy Description" });
    expect(button).toHaveTextContent("Copy");

    await act(async () => {
      fireEvent.click(button);
      await Promise.resolve();
    });

    expect(writeText).toHaveBeenCalledWith(exact);
    expect(button).toHaveTextContent("Copied");
    expect(screen.getByRole("status")).toHaveTextContent("Copied");

    act(() => {
      vi.advanceTimersByTime(COPY_FEEDBACK_MS);
    });
    expect(button).toHaveTextContent("Copy");
    expect(screen.getByRole("status")).toHaveTextContent("");
  });

  it("reports when clipboard access is refused or unavailable", async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockRejectedValue(new DOMException("Denied"));
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

    const refused = render(<CopyTextButton text="hello" label="Copy field" />);
    await user.click(screen.getByRole("button", { name: "Copy field" }));
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Could not copy to clipboard",
    );
    refused.unmount();

    Object.defineProperty(navigator, "clipboard", {
      value: undefined,
      configurable: true,
    });
    render(<CopyTextButton text="hello" label="Copy field" />);
    await user.click(screen.getByRole("button", { name: "Copy field" }));
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Clipboard unavailable here",
    );
  });
});

describe("card text, source, with HTML", () => {
  it("keeps the markup exactly as written", () => {
    const shown = source(STYLED_NOTES);
    expect(shown.querySelector("[data-text=source]")?.textContent).toBe(STYLED_NOTES);
    expect(shown.querySelector("[data-text] div, img, style, script")).toBeNull();
  });
});

describe("the text of HTML", () => {
  it("drops what style, script and comments hold, even unclosed", () => {
    expect(
      htmlToText("a<style>p{color:red}</style>b<!-- note -->c<script>x()</script>d"),
    ).toBe("abcd");
    expect(htmlToText("kept<style>never closed {")).toBe("kept");
    expect(htmlToText("<STYLE type='text/css'>x</STYLE >y")).toBe("y");
  });

  it("makes block elements lines and leaves inline ones out", () => {
    expect(
      htmlToText(
        "<h1>Title</h1><p>One <b>bold</b> word</p><div>Two</div>three<br/>four",
      ),
    ).toBe("Title\nOne bold word\nTwo\nthree\nfour");
    expect(
      htmlToText("<table><tr><td>a</td><td>b</td></tr><tr><td>c</td></tr></table>"),
    ).toBe("ab\nc");
    // whitespace in HTML is a space; empty blocks make no empty lines
    expect(htmlToText("<p>  a \n  b </p>\n\n<div></div><div></div><p>c</p>")).toBe(
      "a b\nc",
    );
  });

  it("reads a quoted > in an attribute as part of the tag", () => {
    expect(htmlToText('<a title="1 > 0" href="x">link</a>')).toBe("link");
  });

  it("keeps made-up tags as written", () => {
    expect(htmlToText('<p>a <my-note  x="1  2">b</my-note></p><Nora/>')).toBe(
      'a <my-note  x="1  2">b</my-note>\n<Nora/>',
    );
    // but not those in what is dropped
    expect(htmlToText("<!-- <Nora> --><style><USER></style><setting>x")).toBe(
      "<setting>x",
    );
  });

  it("decodes entities, and leaves what is no entity as written", () => {
    expect(
      decodeEntities("&lt;b&gt; &amp;amp; &#39;&#x41;&hellip; &unknown; & &#0;"),
    ).toBe("<b> &amp; 'A… &unknown; & &#0;");
  });
});

describe("example messages", () => {
  it("are split on their <START> lines", () => {
    expect(
      examples(
        "<START>\n{{user}}: hi\n{{char}}: hello\n<START>\n  <start>  \n\nsecond",
      ),
    ).toEqual(["{{user}}: hi\n{{char}}: hello", "second"]);
    expect(examples("no marker")).toEqual(["no marker"]);
    // a <START> inside a line is not a split
    expect(examples("a <START> b")).toEqual(["a <START> b"]);
  });
});
