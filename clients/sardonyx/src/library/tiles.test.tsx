import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fakeSite, INFO, renderApp } from "@/test-utils";
import { columnsFor, denseLayoutFor } from "./layout";
import { fillsTile } from "./PostTile";

const DEFAULT_WIDTH = window.innerWidth;

function setWindowWidth(width: number) {
  Object.defineProperty(window, "innerWidth", {
    configurable: true,
    value: width,
  });
  window.dispatchEvent(new Event("resize"));
}

afterEach(() => {
  setWindowWidth(DEFAULT_WIDTH);
  vi.restoreAllMocks();
});

function loadImage(img: HTMLImageElement, width: number, height: number) {
  Object.defineProperty(img, "naturalWidth", { configurable: true, value: width });
  Object.defineProperty(img, "naturalHeight", { configurable: true, value: height });
  fireEvent.load(img);
}

function postsSite(
  results: Record<string, unknown>[],
  options: { nsfwHidesNames?: boolean; total?: number } = {},
) {
  const total = options.total ?? results.length;
  return fakeSite({
    "GET /info": {
      body: { ...INFO, nsfwHidesNames: options.nsfwHidesNames ?? false },
    },
    "GET /posts": (sent) => {
      const asked = new URLSearchParams(sent.path.split("?")[1] ?? "");
      const offset = Number(asked.get("offset") ?? 0);
      const limit = Number(asked.get("limit") ?? 100);
      if (results.length === total) {
        return {
          body: {
            query: asked.get("query") ?? "",
            offset,
            limit,
            total,
            results: results.slice(offset, offset + limit),
          },
        };
      }
      const page = Array.from(
        { length: Math.min(limit, Math.max(0, total - offset)) },
        (_, i) => ({
          id: offset + i + 1,
          kind: "media",
          type: "image",
          thumbnailUrl: `data/generated-thumbnails/${offset + i + 1}.jpg`,
          nsfw: false,
        }),
      );
      return {
        body: { query: asked.get("query") ?? "", offset, limit, total, results: page },
      };
    },
  });
}

describe("columns for all tile sizes", () => {
  // viewport widths: 375 (phone), 768, 1280, 1440, 2560; for md+ subtract
  // page side padding (32) + left column (220) + gap (16) = 268 px
  it.each([
    [375, 343, { small: 3, medium: 2, large: 1 }],
    [768, 500, { small: 3, medium: 2, large: 2 }],
    [1280, 1012, { small: 5, medium: 3, large: 2 }],
    [1440, 1172, { small: 6, medium: 4, large: 3 }],
    [2560, 2292, { small: 12, medium: 8, large: 5 }],
  ] as const)(
    "at %ipx window (%ipx grid) computes expected columns",
    (viewport, gridWidth, expected) => {
      expect(columnsFor(gridWidth, viewport, "small")).toBe(expected.small);
      expect(columnsFor(gridWidth, viewport, "medium")).toBe(expected.medium);
      expect(columnsFor(gridWidth, viewport, "large")).toBe(expected.large);
    },
  );
});

describe("tile size storage and control", () => {
  it("defaults to Large, persists per browser, and shares across sections", async () => {
    postsSite([], { total: 20 });
    const view = renderApp("/library");
    const user = userEvent.setup();
    const group = await screen.findByRole("group", { name: "Tile size" });
    expect(within(group).getByRole("button", { name: "Large" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    await user.click(within(group).getByRole("button", { name: "Small" }));
    expect(localStorage.getItem("sardonyx.tileSize")).toBe("small");
    expect(within(group).getByRole("button", { name: "Small" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    view.unmount();

    postsSite([], { total: 20 });
    renderApp("/cards");
    const cardsGroup = await screen.findByRole("group", { name: "Tile size" });
    expect(within(cardsGroup).getByRole("button", { name: "Small" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    // choosing the default clears storage
    await user.click(within(cardsGroup).getByRole("button", { name: "Large" }));
    expect(localStorage.getItem("sardonyx.tileSize")).toBeNull();
  });

  it("falls back to Large when storage is blocked and still changes in memory", async () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("Blocked", "SecurityError");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Blocked", "SecurityError");
    });
    postsSite([], { total: 20 });
    renderApp("/library");
    const user = userEvent.setup();
    const group = await screen.findByRole("group", { name: "Tile size" });
    expect(within(group).getByRole("button", { name: "Large" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await user.click(within(group).getByRole("button", { name: "Medium" }));
    expect(within(group).getByRole("button", { name: "Medium" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("is not shown on Lorebooks", async () => {
    postsSite([], { total: 4 });
    renderApp("/lorebooks");
    await screen.findByText("4");
    expect(screen.queryByRole("group", { name: "Tile size" })).toBeNull();
  });

  it("keeps the first post in view when tile size changes and on window resize", async () => {
    postsSite([], { total: 1000 });
    renderApp("/library?at=250");
    const user = userEvent.setup();
    const large = denseLayoutFor(1024, 1024, "media", "large");
    await waitFor(() =>
      expect(window.scrollY).toBeCloseTo(
        Math.floor(250 / large.columns) * large.rowHeight,
        0,
      ),
    );
    await waitFor(() => expect(screen.getByText("251 of 1000")).toBeInTheDocument());

    // switch Large (2 cols) -> Small (5 cols): post 250 stays in the top visible row
    const small = denseLayoutFor(1024, 1024, "media", "small");
    const group = screen.getByRole("group", { name: "Tile size" });
    await user.click(within(group).getByRole("button", { name: "Small" }));
    const expectedRowSmall = Math.floor(250 / small.columns);
    await waitFor(() =>
      expect(window.scrollY).toBeCloseTo(expectedRowSmall * small.rowHeight, 0),
    );
    expect(
      screen.getByText(`${expectedRowSmall * small.columns + 1} of 1000`),
    ).toBeInTheDocument();

    // resize window to 1440 px (7 cols in Small): post stays in view
    const anchorPost = expectedRowSmall * small.columns;
    const wide = denseLayoutFor(1440, 1440, "media", "small");
    await act(async () => {
      setWindowWidth(1440);
    });
    const expectedRowWide = Math.floor(anchorPost / wide.columns);
    await waitFor(() =>
      expect(window.scrollY).toBeCloseTo(expectedRowWide * wide.rowHeight, 0),
    );
    const firstShown = expectedRowWide * wide.columns;
    expect(anchorPost).toBeGreaterThanOrEqual(firstShown);
    expect(anchorPost).toBeLessThan(firstShown + wide.columns);
  });
});

describe("picture shapes in tiles", () => {
  it("fills for portraits near 3:4 and shows other shapes whole", () => {
    // portraits near 3:4 (<= 15% cropped)
    expect(fillsTile(300, 400)).toBe(true); // 3:4
    expect(fillsTile(200, 300)).toBe(true); // 2:3
    expect(fillsTile(400, 500)).toBe(true); // 4:5
    // other shapes shown whole
    expect(fillsTile(1600, 900)).toBe(false); // 16:9
    expect(fillsTile(600, 600)).toBe(false); // 1:1
    expect(fillsTile(2100, 900)).toBe(false); // 21:9
    expect(fillsTile(900, 1600)).toBe(false); // 9:16
    expect(fillsTile(200, 800)).toBe(false); // 1:4
  });

  it.each([
    ["Library", "/library", "media"],
    ["Cards", "/cards", "card"],
  ] as const)(
    "applies object-cover and object-contain from loaded natural dimensions in %s",
    async (_label, path, kind) => {
      const shapes: [number, number, "object-cover" | "object-contain"][] = [
        [300, 400, "object-cover"], // 3:4
        [200, 300, "object-cover"], // 2:3
        [400, 500, "object-cover"], // 4:5
        [1600, 900, "object-contain"], // 16:9
        [600, 600, "object-contain"], // 1:1
        [2100, 900, "object-contain"], // 21:9
        [900, 1600, "object-contain"], // 9:16
        [200, 800, "object-contain"], // 1:4
      ];
      postsSite(
        shapes.map((_, i) => ({
          id: i + 1,
          kind,
          type: "image",
          thumbnailUrl: `data/generated-thumbnails/${i + 1}.jpg`,
          nsfw: false,
          ...(kind === "card"
            ? {
                card: {
                  name: `Card ${i + 1}`,
                  creator: "ashwyn",
                  spec: "v2",
                  format: "png",
                  greetingCount: 1,
                  lorebookEntryCount: 0,
                },
              }
            : {}),
        })),
      );
      renderApp(path);
      const results = await screen.findByRole("region", { name: "Results" });
      await waitFor(() =>
        expect(results.querySelectorAll("img")).toHaveLength(shapes.length),
      );
      const imgs = [...results.querySelectorAll("img")];
      for (const img of imgs) {
        // hidden until measured so it never visibly jumps
        expect(img).toHaveClass("opacity-0");
      }
      for (const [i, [w, h, expectedClass]] of shapes.entries()) {
        const img = imgs[i] as HTMLImageElement;
        loadImage(img, w, h);
        expect(img).toHaveClass(expectedClass);
        expect(img).not.toHaveClass("opacity-0");
      }
    },
  );
});

describe("captions, badges, hidden names, and missing thumbnails", () => {
  it("renders Library tiles with accessible names, exception badges only, and number fallback", async () => {
    postsSite([
      {
        id: 5,
        kind: "media",
        type: "image",
        thumbnailUrl: "data/generated-thumbnails/5.jpg",
        nsfw: false,
      },
      {
        id: 6,
        kind: "media",
        type: "video",
        thumbnailUrl: "data/generated-thumbnails/6.jpg",
        nsfw: false,
      },
      {
        id: 7,
        kind: "media",
        type: "animation",
        thumbnailUrl: "data/generated-thumbnails/7.jpg",
        nsfw: false,
      },
      {
        id: 8,
        kind: "media",
        type: "image",
        thumbnailUrl: null,
        nsfw: false,
      },
    ]);
    renderApp("/library");
    const results = within(await screen.findByRole("region", { name: "Results" }));
    const imageLink = await results.findByRole("link", { name: "Post 5" });
    expect(imageLink).toHaveTextContent("");
    const videoLink = results.getByRole("link", { name: "Post 6, video" });
    expect(videoLink).toHaveTextContent("Video");
    const animLink = results.getByRole("link", { name: "Post 7, animation" });
    expect(animLink).toHaveTextContent("Animation");
    const missingLink = results.getByRole("link", { name: "Post 8" });
    expect(missingLink).toHaveTextContent("Post 8");
    expect(missingLink.querySelector("img")).toBeNull();
  });

  it("renders Cards tiles with one caption line, hides creator on Small, shows CHARX badge only, and hides NSFW names", async () => {
    postsSite(
      [
        {
          id: 1,
          kind: "card",
          type: "image",
          thumbnailUrl: "data/generated-thumbnails/1.jpg",
          nsfw: false,
          card: {
            name: "Mira Vell",
            creator: "ashwyn",
            spec: "v2",
            format: "png",
            greetingCount: 3,
            lorebookEntryCount: 12,
          },
        },
        {
          id: 2,
          kind: "card",
          type: "charx",
          thumbnailUrl: "data/generated-thumbnails/2.jpg",
          nsfw: false,
          card: {
            name: "Wren Ashby",
            creator: "morrowlane",
            spec: "v3",
            format: "charx",
            greetingCount: 5,
            lorebookEntryCount: 40,
          },
        },
        {
          id: 3,
          kind: "card",
          type: "image",
          thumbnailUrl: "data/generated-thumbnails/3.jpg",
          nsfw: true,
          card: {
            name: "Hidden Hero",
            creator: "secretmaker",
            spec: "v2",
            format: "png",
            greetingCount: 1,
            lorebookEntryCount: 0,
          },
        },
        {
          id: 4,
          kind: "card",
          type: null,
          thumbnailUrl: null,
          nsfw: false,
          card: {
            name: "No Thumb",
            creator: "quillan",
            spec: "v3",
            format: null,
            greetingCount: 1,
            lorebookEntryCount: 0,
          },
        },
      ],
      { nsfwHidesNames: true },
    );
    renderApp("/cards");
    const user = userEvent.setup();
    const results = within(await screen.findByRole("region", { name: "Results" }));
    const links = await results.findAllByRole("link");
    const [mira, wren, hidden, noThumb] = links;

    // Large (default): name + creator, CHARX badge only, no greetings/lorebook
    expect(mira).toHaveTextContent("Mira Vell");
    expect(mira).toHaveTextContent("ashwyn");
    expect(mira).not.toHaveTextContent("PNG");
    expect(mira).not.toHaveTextContent("greeting");
    expect(mira).not.toHaveTextContent("lorebook");

    expect(wren).toHaveTextContent("Wren Ashby");
    expect(wren).toHaveTextContent("morrowlane");
    expect(wren).toHaveTextContent("CHARX");

    expect(hidden).toHaveTextContent("NSFW card");
    expect(hidden).not.toHaveTextContent("Hidden Hero");
    expect(hidden).not.toHaveTextContent("secretmaker");

    expect(noThumb).toHaveTextContent("No Thumb");
    expect(noThumb).toHaveTextContent("Post 4");
    expect(noThumb?.querySelector("img")).toBeNull();

    // Small hides the creator
    await user.click(
      within(screen.getByRole("group", { name: "Tile size" })).getByRole("button", {
        name: "Small",
      }),
    );
    expect(mira).toHaveTextContent("Mira Vell");
    expect(mira).not.toHaveTextContent("ashwyn");
    expect(wren).toHaveTextContent("Wren Ashby");
    expect(wren).not.toHaveTextContent("morrowlane");
  });
});
