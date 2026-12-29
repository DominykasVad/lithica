import { describe, expect, it } from "vitest";
import { hasLinkedImage } from "@/text/styled";
import { cardPicture, MAX_PICTURE_BYTES, readCard, tagName } from "./cardTags";
import { cardText, charxCard, deflate, joined, PICTURE, pngCard } from "./fixtures";

const blob = (data: Uint8Array | string) => new Blob([data as BlobPart]);
const icon = (uri: string, name = "main") => ({ type: "icon", uri, name, ext: "png" });
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);

async function read(data: Uint8Array) {
  const reading = await readCard(blob(data));
  return reading.kind === "card" ? reading.card : reading.kind;
}

async function picture(data: Uint8Array) {
  const found = await cardPicture(blob(data));
  return found && { type: found.type, size: found.size };
}

describe("a card's name, creator and tags", () => {
  const data = { name: " Mira ", creator: "Ann B" };

  it("are read from a PNG and from a CHARX", async () => {
    const card = {
      name: "Mira",
      creator: "Ann B",
      tags: ["slow_burn", "sea"],
      creatorTag: "ann_b",
      hasLinkedPictures: false,
    };
    const tags = ["Slow  Burn", "sea", "SEA", " ", 7];
    expect(await read(pngCard(tags, "chara", { data }))).toEqual(card);
    expect(await read(pngCard(tags, "ccv3", { data }))).toEqual(card);
    expect(await read(await charxCard(tags, { data }))).toEqual(card);
  });

  it("are texts as written, HTML in them too, and cut when long", async () => {
    const name = "<img src=x onerror=alert(1)>";
    expect(await read(pngCard([], "chara", { data: { name } }))).toMatchObject({
      name,
      creator: "",
    });
    const long = { name: "x".repeat(5000), creator: { not: "a text" } };
    expect(await read(pngCard([], "chara", { data: long }))).toMatchObject({
      name: "x".repeat(200),
      creator: "",
    });
  });

  it("are at most the 99 tags the site takes of a card", async () => {
    const card = await read(pngCard(Array.from({ length: 120 }, (_, i) => `t${i}`)));
    expect(card).toHaveProperty("tags.length", 99);
  });

  it("come from the first readable chunk, V3 first, compressed or not", async () => {
    const text = (keyword: string, tag: string, spec: "v2" | "v3" = "v2") => ({
      type: "tEXt",
      data: joined(keyword, [0], cardText([tag], spec)),
    });
    const tagsBehind = async (...before: { type: string; data: Uint8Array }[]) => {
      const card = await read(pngCard(["last"], "chara", { before }));
      return typeof card === "string" ? card : card.tags;
    };
    expect(await tagsBehind(text("chara", "first"))).toEqual(["first"]);
    expect(await tagsBehind(text("chara", "v2"), text("ccv3", "v3", "v3"))).toEqual([
      "v3",
    ]);
    // `ccv3` holds V3 cards only
    expect(await tagsBehind(text("ccv3", "posing"))).toEqual(["last"]);
    // one that is not base64 is passed over
    expect(
      await tagsBehind({ type: "tEXt", data: joined("chara", [0], "%%%") }),
    ).toEqual(["last"]);
    const packed = await deflate(cardText(["packed"]), "deflate");
    expect(
      await tagsBehind({ type: "zTXt", data: joined("chara", [0, 0], packed) }),
    ).toEqual(["packed"]);
    expect(
      await tagsBehind({
        type: "iTXt",
        data: joined("chara", [0, 1, 0], "en", [0], "karte", [0], packed),
      }),
    ).toEqual(["packed"]);
    expect(
      await tagsBehind({
        type: "iTXt",
        data: joined("chara", [0, 0, 0, 0, 0], cardText(["plain"])),
      }),
    ).toEqual(["plain"]);
  });

  it("are told apart: not a card, and one that cannot be read", async () => {
    expect(await read(joined("a video"))).toBe("none");
    expect(await read(PICTURE)).toBe("none");
    expect(await read(joined("PK not a zip"))).toBe("none");
    // damaged: a chunk or an archive of a card without the card
    const damaged = pngCard([]);
    damaged.fill(33, damaged.length - 40, damaged.length - 20);
    expect(await read(damaged)).toBe("unreadable");
    const charx = await charxCard(["sea"]);
    expect(await read(charx.slice(0, -30))).toBe("unreadable");
    // too large
    expect(await read(await charxCard(["sea"], { declaredSize: 100_000_000 }))).toBe(
      "unreadable",
    );
    expect(await read(pngCard(["sea"], "chara", { padding: 10_000 }))).toBe(
      "unreadable",
    );
  }, 20_000);

  it("makes tag names as the site does", () => {
    expect(tagName("  Slow \t Burn\n")).toBe("slow_burn");
    expect(tagName("a\0b\ud800")).toBe("ab\ufffd");
  });
});

describe("a card's picture", () => {
  const charx = (assets: unknown, files = {}, sizes = {}) =>
    charxCard([], { data: { assets }, files, sizes }).then(picture);
  const png = { type: "image/png", size: PICTURE.length };

  it("is the file itself for a PNG", async () => {
    const card = pngCard(["sea"]);
    expect(await picture(card)).toEqual({ type: "image/png", size: card.length });
  });

  it("is the icon named main of a CHARX, else its first one", async () => {
    const files = { "a.jpg": JPEG, "b.png": PICTURE };
    expect(
      await charx([icon("embeded://a.jpg", "other"), icon("embeded://b.png")], files),
    ).toEqual(png);
    expect(
      await charx(
        [
          { type: "emotion", uri: "embeded://b.png", name: "main" },
          icon("embedded://a.jpg", "one"),
          icon("embeded://b.png", "two"),
        ],
        files,
      ),
    ).toEqual({ type: "image/jpeg", size: JPEG.length });
    expect(await charx([icon("__asset:b.png")], files)).toEqual(png);
    const inline = btoa(String.fromCharCode(...PICTURE));
    expect(await charx([icon(`data:image/png;base64,${inline}`)])).toEqual(png);
  });

  it("is none without an icon in the file, or one that can be drawn", async () => {
    expect(await charx(undefined)).toBeNull();
    expect(await charx([])).toBeNull();
    expect(await charx([icon("https://example.com/a.png")])).toBeNull();
    expect(await charx([icon("ccdefault:")])).toBeNull();
    expect(await charx([icon("embeded://gone.png")])).toBeNull();
    expect(
      await charx([icon("embeded://a.svg")], { "a.svg": joined("<svg/>") }),
    ).toBeNull();
    expect(await charx([icon("data:image/png;base64,%%%")])).toBeNull();
    // not a card at all
    expect(await picture(joined("a video"))).toBeNull();
  });

  it("is none for an icon that says, or is, more than the limit", async () => {
    const files = { "b.png": PICTURE };
    const assets = [icon("embeded://b.png")];
    expect(await charx(assets, files, { "b.png": MAX_PICTURE_BYTES })).toEqual(png);
    expect(await charx(assets, files, { "b.png": MAX_PICTURE_BYTES + 1 })).toBeNull();
    const large = new Uint8Array(MAX_PICTURE_BYTES + 1);
    large.set(PICTURE);
    expect(await charx(assets, { "b.png": large }, { "b.png": 10 })).toBeNull();
  }, 20_000);

  it("is none for a damaged icon", async () => {
    const data = await charxCard([], {
      data: { assets: [icon("embeded://b.png")] },
      files: { "b.png": new Uint8Array(1000).map((_, i) => i * 7) },
    });
    // the entry's data, after its local header and name
    const name = joined("b.png");
    const at = data.findIndex((_, i) => name.every((byte, j) => data[i + j] === byte));
    data.fill(255, at + name.length, at + name.length + 20);
    expect(await picture(data)).toBeNull();
  });
});

describe("linked pictures in a card", () => {
  const hasLinks = async (data: object) => {
    const card = await read(pngCard([], "ccv3", { data }));
    return typeof card === "string" ? card : card.hasLinkedPictures;
  };

  it("finds http and https pictures in Markdown, HTML, CSS, srcset, greetings and assets", async () => {
    expect(
      await hasLinks({ description: "See ![pic](https://img.example/a.png)" }),
    ).toBe(true);
    expect(await hasLinks({ first_mes: '<img src="http://img.example/a.jpg">' })).toBe(
      true,
    );
    expect(
      await hasLinks({
        scenario: '<div style="background: url(https://img.example/bg.webp)"></div>',
      }),
    ).toBe(true);
    expect(
      await hasLinks({
        creator_notes:
          '<img srcset="https://img.example/1x.png 1x, https://img.example/2x.png 2x">',
      }),
    ).toBe(true);
    expect(
      await hasLinks({
        group_only_greetings: ["Hello ![g](https://img.example/group.png)"],
      }),
    ).toBe(true);
    expect(
      await hasLinks({
        assets: [icon("https://img.example/icon.png")],
      }),
    ).toBe(true);
    expect(
      await hasLinks({
        assets: [icon("http://img.example/icon.png")],
      }),
    ).toBe(true);
  });

  it("finds one in the Character's Note, as the server does", async () => {
    const prompt = "![x](https://img.example/note.png)";
    expect(await hasLinks({ extensions: { depth_prompt: { prompt } } })).toBe(true);
    expect(await hasLinks({ extensions: { depth_prompt: { other: prompt } } })).toBe(
      false,
    );
    expect(await hasLinks({ extensions: { depth_prompt: prompt } })).toBe(false);
  });

  it("ignores data URIs, embedded assets, plain links and extensions", async () => {
    expect(await hasLinks({ description: "Plain text only" })).toBe(false);
    expect(
      await hasLinks({
        description: '<img src="data:image/png;base64,AAAA">',
      }),
    ).toBe(false);
    expect(
      await hasLinks({
        description:
          '[not an image](https://img.example/a.png) <a href="https://img.example/b.png">link</a> https://img.example/c.png',
      }),
    ).toBe(false);
    expect(
      await hasLinks({
        assets: [
          icon("embeded://assets/a.png"),
          icon("ccdefault:"),
          icon("data:image/png;base64,AAAA"),
          icon("lithica:post/42"),
        ],
      }),
    ).toBe(false);
    expect(
      await hasLinks({
        extensions: { note: "![x](https://img.example/ext.png)" },
        character_book: {
          entries: [{ content: "![x](https://img.example/book.png)" }],
        },
      }),
    ).toBe(false);
  });

  it("handles two million characters of unclosed ![ quickly and still finds a picture after them", () => {
    const prefix = "![".repeat(1_000_000);
    const start = performance.now();
    expect(hasLinkedImage([prefix])).toBe(false);
    expect(hasLinkedImage([`${prefix}![pic](https://img.example/after.png)`])).toBe(
      true,
    );
    expect(performance.now() - start).toBeLessThan(2_000);
  });
});
