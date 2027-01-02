import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { CATEGORIES, POST } from "@/post/fixtures";
import { fakeSite, INFO, renderApp } from "@/test-utils";
import { FRAME_SANDBOX, HEIGHT_MESSAGE, imageHosts } from "@/text/styled";
import { buildCardImageMap } from "./CardViewer";
import { CARD } from "./fixtures";
import { cardTexts } from "./lorebook";

const NOTES =
  '<div class="sx-test-notes"><style>.sx-test-notes{color:red}</style><b>Made</b> with <img src="https://cdn.example/banner.png"></div>';

/** Two card posts: 5 with styled notes and pictures, 6 with another picture. */
function site(notes = NOTES, greeting = "Look: ![sea](https://img.example/sea.jpg)") {
  const card = (id: number, extra: Record<string, unknown>) => ({
    ...CARD,
    postId: id,
    ...extra,
  });
  const summary = {
    name: "Mira",
    creator: null,
    spec: "v3",
    format: "png",
    greetingCount: 1,
    lorebookEntryCount: 0,
  };
  return fakeSite({
    "GET /info": { body: INFO },
    "GET /post/5": { body: { ...POST, card: summary } },
    "GET /post/6": { body: { ...POST, id: 6, card: summary } },
    "GET /post/5/around": { body: { prev: null, next: { id: 6 } } },
    "GET /post/6/around": { body: { prev: { id: 5 }, next: null } },
    "GET /tag-categories": { body: CATEGORIES },
    "GET /modules/cards/post/5": {
      body: card(5, {
        creatorNotes: notes,
        alternateGreetings: [greeting],
        lorebook: null,
      }),
    },
    "GET /modules/cards/post/6": {
      body: card(6, {
        creatorNotes: '<img src="https://other.example/x.png">',
        lorebook: null,
      }),
    },
  } as never);
}

const frames = () => [...document.querySelectorAll("iframe")];

async function styled(path = "/posts/5") {
  localStorage.setItem("sardonyx.cardText", "styled");
  const sent = site();
  const view = renderApp(path);
  await screen.findByRole("tabpanel");
  await waitFor(() => expect(frames().length).toBeGreaterThan(0));
  return { sent, view };
}

describe("styled card text", () => {
  it("is a third mode, kept per browser", async () => {
    site();
    renderApp("/posts/5");
    const user = userEvent.setup();
    const modes = within(await screen.findByRole("group", { name: "Card text" }));
    expect(modes.getAllByRole("button").map((one) => one.textContent)).toEqual([
      "Readable",
      "Styled",
      "Source",
    ]);
    await user.click(modes.getByRole("button", { name: "Styled" }));
    expect(localStorage.getItem("sardonyx.cardText")).toBe("styled");
    expect(modes.getByRole("button", { name: "Styled" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("shows HTML in a sandboxed frame, never in the page", async () => {
    await styled();
    const [frame] = frames();
    expect(frame?.getAttribute("sandbox")).toBe(FRAME_SANDBOX);
    expect(FRAME_SANDBOX).toBe(
      "allow-scripts allow-popups allow-popups-to-escape-sandbox",
    );
    expect(frame?.getAttribute("src")).toBe("/frame/card-text.html");
    expect(frame?.getAttribute("referrerpolicy")).toBe("no-referrer");
    // the scheme the framed page says too: a frame of another is painted opaque
    expect(frame?.style.colorScheme).toBe("light");
    // nothing of the card's HTML is in the app's own document
    expect(
      document.querySelector(".sx-test-notes, img[src*='cdn.example']"),
    ).toBeNull();
  });

  it("sends the card's HTML to the frame when it has loaded", async () => {
    await styled();
    const [frame] = frames() as [HTMLIFrameElement];
    const post = vi.spyOn(frame.contentWindow as Window, "postMessage");
    fireEvent.load(frame);
    expect(post).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "sardonyx-card-text",
        html: expect.stringContaining(NOTES),
      }),
      "*",
    );
  });

  it("takes the height the frame reports, up to most of the window, and no other's", async () => {
    await styled();
    const [frame] = frames() as [HTMLIFrameElement];
    const report = (height: unknown, source: unknown = frame.contentWindow) =>
      act(() => {
        window.dispatchEvent(
          new MessageEvent("message", {
            data: { type: HEIGHT_MESSAGE, height },
            source: source as Window,
          }),
        );
      });
    report(300);
    expect(frame.style.height).toBe("300px");
    // another window's message, or not a number: nothing changes
    report(50, window);
    report("50");
    expect(frame.style.height).toBe("300px");
    // 80% of the 768 px window at most; the frame scrolls inside
    report(5000);
    expect(frame.style.height).toBe(`${Math.round(768 * 0.8)}px`);
  });

  it("shows text without HTML or pictures as Readable, without a frame", async () => {
    localStorage.setItem("sardonyx.cardText", "styled");
    site();
    renderApp("/posts/5?tab=overview");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /^Description/ }));
    const section = screen
      .getByRole("heading", { name: /^Description/ })
      .closest("section");
    expect(section?.querySelector("em")).toHaveTextContent("Gullrock");
    expect(section?.querySelector("iframe")).toBeNull();
  });

  it("makes no frame for a folded text before it is opened; another card starts folded", async () => {
    localStorage.setItem("sardonyx.cardText", "styled");
    const summary = { name: "Mira", creator: null, spec: "v3", format: "png" };
    const card = {
      ...CARD,
      description: '<b>Bold</b> <img src="https://cdn.example/a.png">',
      lorebook: null,
    };
    fakeSite({
      "GET /info": { body: INFO },
      "GET /post/5": { body: { ...POST, card: summary } },
      "GET /post/6": { body: { ...POST, id: 6, card: summary } },
      "GET /post/5/around": { body: { prev: null, next: { id: 6 } } },
      "GET /post/6/around": { body: { prev: { id: 5 }, next: null } },
      "GET /tag-categories": { body: CATEGORIES },
      "GET /modules/cards/post/5": { body: { ...card, creatorNotes: "Plain." } },
      "GET /modules/cards/post/6": {
        body: { ...card, postId: 6, creatorNotes: "Plain." },
      },
    } as never);
    const view = renderApp("/posts/5");
    const user = userEvent.setup();
    const description = await screen.findByRole("button", { name: /^Description/ });
    expect(frames()).toHaveLength(0);
    // allowing the card's pictures doesn't open it either
    await user.click(
      screen.getByRole("button", { name: "Load images from cdn.example" }),
    );
    expect(frames()).toHaveLength(0);
    await user.click(description);
    expect(frames()).toHaveLength(1);

    await user.click(screen.getByRole("link", { name: "Next" }));
    await waitFor(() => expect(view.router.state.location.pathname).toBe("/posts/6"));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /^Description/ })).toHaveAttribute(
        "aria-expanded",
        "false",
      ),
    );
    expect(frames()).toHaveLength(0);
  });

  it("asks for the pictures of group-only greetings and the Character's Note too", () => {
    const texts = {
      groupOnlyGreetings: ["![all](https://group.example/all.jpg)"],
      characterNote: {
        prompt: '<img src="https://note.example/n.png">',
        depth: 4,
        role: "system" as const,
      },
    };
    expect(imageHosts(cardTexts(texts), new Map()).hosts).toEqual([
      "group.example",
      "note.example",
    ]);
  });

  it("loads a card's pictures only when asked, from the hosts it names, for that card only", async () => {
    const { view } = await styled();
    const user = userEvent.setup();
    const ask = screen.getByRole("button", {
      name: "Load images from img.example, cdn.example",
    });
    expect(
      frames().every((one) => one.getAttribute("src") === "/frame/card-text.html"),
    ).toBe(true);

    await user.click(ask);
    await waitFor(() =>
      expect(frames().map((one) => one.getAttribute("src"))).toEqual([
        "/frame/card-text-images.html",
      ]),
    );
    expect(
      screen.getByText("Images from img.example, cdn.example are shown for this card."),
    ).toBeInTheDocument();
    // the greetings of the same card too
    await user.click(screen.getByRole("tab", { name: /Greetings/ }));
    await user.click(await screen.findByRole("button", { name: "Next greeting" }));
    await waitFor(() =>
      expect(frames().map((one) => one.getAttribute("src"))).toEqual([
        "/frame/card-text-images.html",
      ]),
    );

    // another card starts without
    await user.click(screen.getByRole("link", { name: "Next" }));
    await waitFor(() => expect(view.router.state.location.pathname).toBe("/posts/6"));
    expect(
      await screen.findByRole("button", { name: "Load images from other.example" }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("tab", { name: "Overview" }));
    await waitFor(() =>
      expect(frames().map((one) => one.getAttribute("src"))).toEqual([
        "/frame/card-text.html",
      ]),
    );
  });

  const FONT =
    "<style>@font-face{font-family:F;src:url(https://font.example/f.woff2)}</style><b>Made</b>";

  it("offers nothing for an imported stylesheet: the frame never loads one", async () => {
    localStorage.setItem("sardonyx.cardText", "styled");
    site(
      "<style>@import url('https://fonts.googleapis.com/css2?family=Lora');</style><b>Made</b>",
      "Hello.",
    );
    renderApp("/posts/5");
    await waitFor(() => expect(frames()).toHaveLength(1));
    expect(screen.queryByText(/from other sites/)).toBeNull();
    expect(screen.queryByRole("button", { name: /^Load / })).toBeNull();
  });

  it.each([
    [
      "Hello.",
      "This card uses fonts from other sites. They are not loaded until you ask.",
      "Load fonts from font.example",
      "Fonts from font.example are shown for this card.",
    ],
    [
      "![sea](https://img.example/sea.jpg)",
      "This card shows pictures and fonts from other sites. They are not loaded until you ask.",
      "Load images and fonts from img.example, font.example",
      "Images and fonts from img.example, font.example are shown for this card.",
    ],
  ])(
    "says when fonts are among what it loads: %s",
    async (greeting, told, ask, shown) => {
      localStorage.setItem("sardonyx.cardText", "styled");
      site(FONT, greeting);
      renderApp("/posts/5");
      const user = userEvent.setup();
      const button = await screen.findByRole("button", { name: ask });
      expect(screen.getByText(told)).toBeInTheDocument();
      await user.click(button);
      expect(screen.getByText(shown)).toBeInTheDocument();
    },
  );

  it("does not change Readable or Source: no frame, no offer of pictures", async () => {
    for (const mode of ["readable", "source"]) {
      localStorage.setItem("sardonyx.cardText", mode);
      site();
      const view = renderApp("/posts/5");
      const panel = await screen.findByRole("tabpanel");
      expect(panel.querySelector("iframe")).toBeNull();
      expect(screen.queryByRole("button", { name: /Load images/ })).toBeNull();
      expect(panel.querySelector("[data-text]")?.textContent).toBe(
        mode === "source" ? NOTES : "Made with",
      );
      view.unmount();
    }
  });
});

describe("archived card image map", () => {
  it("maps archived image links and image references, skipping non-images and version views", () => {
    const cardWithLinks = {
      ...CARD,
      links: [
        {
          url: "https://cdn.example/pic.png",
          status: "archived" as const,
          reason: null,
          attempts: 1,
          lastAttemptTime: null,
          post: {
            id: 10,
            thumbnailUrl: "data/generated-thumbnails/10.jpg",
            contentUrl: "data/posts/10.png",
            mimeType: "image/png",
          },
        },
        {
          url: "https://cdn.example/clip.mp4",
          status: "archived" as const,
          reason: null,
          attempts: 1,
          lastAttemptTime: null,
          post: {
            id: 11,
            thumbnailUrl: "/data/generated-thumbnails/11.jpg",
            contentUrl: "/data/posts/11.mp4",
            mimeType: "video/mp4",
          },
        },
        {
          url: "https://cdn.example/new.png",
          status: "new" as const,
          reason: null,
          attempts: 0,
          lastAttemptTime: null,
          post: null,
        },
      ],
      references: [
        {
          id: 12,
          post: {
            id: 12,
            thumbnailUrl: "/data/generated-thumbnails/12.jpg",
            contentUrl: "/data/posts/12.webp",
            mimeType: "image/webp",
          },
        },
        { id: 13, post: null },
      ],
    };
    const map = buildCardImageMap(cardWithLinks, false);
    expect([...map.entries()]).toEqual([
      ["https://cdn.example/pic.png", "/data/posts/10.png"],
      ["lithica:post/12", "/data/posts/12.webp"],
    ]);
    expect(buildCardImageMap(cardWithLinks, true).size).toBe(0);
  });

  it("hides the Load images bar when every image URL in the card is archived", async () => {
    localStorage.setItem("sardonyx.cardText", "styled");
    fakeSite({
      "GET /info": { body: INFO },
      "GET /post/5": {
        body: {
          ...POST,
          card: {
            name: "Mira",
            creator: null,
            spec: "v3",
            format: "png",
            greetingCount: 1,
            lorebookEntryCount: 0,
          },
        },
      },
      "GET /post/5/around": { body: { prev: null, next: null } },
      "GET /tag-categories": { body: CATEGORIES },
      "GET /modules/cards/post/5": {
        body: {
          ...CARD,
          creatorNotes: NOTES,
          alternateGreetings: [],
          lorebook: null,
          links: [
            {
              url: "https://cdn.example/banner.png",
              status: "archived",
              reason: null,
              attempts: 1,
              lastAttemptTime: null,
              post: {
                id: 10,
                thumbnailUrl: "/data/generated-thumbnails/10.jpg",
                contentUrl: "/data/posts/10.png",
                mimeType: "image/png",
              },
            },
          ],
          references: [],
          untrackedLinks: 0,
        },
      },
    } as never);
    renderApp("/posts/5");
    await screen.findByRole("tabpanel");
    await waitFor(() => expect(frames().length).toBeGreaterThan(0));
    expect(screen.queryByRole("button", { name: /Load images/ })).toBeNull();
  });

  it("maps CHARX embedded images under both spellings, skipping videos and version views", () => {
    const cardWithImages = {
      ...CARD,
      images: [
        {
          uri: "embeded://assets/other/images/1.png",
          assetType: "x_lithica_text",
          relation: "embedded-in",
          label: null,
          post: {
            id: 20,
            thumbnailUrl: "/data/generated-thumbnails/20.jpg",
            contentUrl: "/data/posts/20.png",
            mimeType: "image/png",
          },
        },
        {
          uri: "embedded://assets/other/images/2.webp",
          assetType: "x_lithica_text",
          relation: "embedded-in",
          label: null,
          post: {
            id: 21,
            thumbnailUrl: "/data/generated-thumbnails/21.jpg",
            contentUrl: "data/posts/21.webp",
            mimeType: "image/webp",
          },
        },
        {
          uri: "embeded://assets/other/videos/3.mp4",
          assetType: "x_lithica_text",
          relation: "embedded-in",
          label: null,
          post: {
            id: 22,
            thumbnailUrl: "/data/generated-thumbnails/22.jpg",
            contentUrl: "/data/posts/22.mp4",
            mimeType: "video/mp4",
          },
        },
        {
          uri: "__asset:0",
          assetType: "icon",
          relation: "avatar-of",
          label: "main",
          post: {
            id: 23,
            thumbnailUrl: "/data/generated-thumbnails/23.jpg",
            contentUrl: "/data/posts/23.png",
            mimeType: "image/png",
          },
        },
      ],
    };
    const map = buildCardImageMap(cardWithImages, false);
    expect([...map.entries()]).toEqual([
      ["embeded://assets/other/images/1.png", "/data/posts/20.png"],
      ["embedded://assets/other/images/1.png", "/data/posts/20.png"],
      ["embeded://assets/other/images/2.webp", "/data/posts/21.webp"],
      ["embedded://assets/other/images/2.webp", "/data/posts/21.webp"],
    ]);
    expect(buildCardImageMap(cardWithImages, true).size).toBe(0);
  });

  it("shows CHARX embedded pictures in Readable and Styled without a Load images bar", async () => {
    const embeddedCard = {
      ...CARD,
      creatorNotes:
        "![Scene](embeded://assets/other/images/1.png)\n\n" +
        '<img src="embedded://assets/other/images/1.png" alt="Styled scene">',
      alternateGreetings: [],
      lorebook: null,
      images: [
        {
          uri: "embeded://assets/other/images/1.png",
          assetType: "x_lithica_text",
          relation: "embedded-in",
          label: null,
          post: {
            id: 20,
            thumbnailUrl: "/data/generated-thumbnails/20.jpg",
            contentUrl: "/data/posts/20.png",
            mimeType: "image/png",
          },
        },
      ],
      links: [],
      references: [],
      untrackedLinks: 0,
    };
    const routes = {
      "GET /info": { body: INFO },
      "GET /post/5": {
        body: {
          ...POST,
          card: {
            name: "Mira",
            creator: null,
            spec: "v3",
            format: "charx",
            greetingCount: 1,
            lorebookEntryCount: 0,
          },
        },
      },
      "GET /post/5/around": { body: { prev: null, next: null } },
      "GET /tag-categories": { body: CATEGORIES },
      "GET /modules/cards/post/5": { body: embeddedCard },
    } as never;

    // Readable mode: renders the image directly from /data/posts/20.png.
    localStorage.setItem("sardonyx.cardText", "readable");
    fakeSite(routes);
    const view = renderApp("/posts/5");
    const img = await screen.findByRole("img", { name: "Scene" });
    expect(img).toHaveAttribute("src", "/data/posts/20.png");
    expect(screen.queryByRole("tab", { name: /Image links/ })).toBeNull();
    view.unmount();

    // Styled mode: sends both spellings to the frame, no Load images bar.
    localStorage.setItem("sardonyx.cardText", "styled");
    fakeSite(routes);
    renderApp("/posts/5");
    await screen.findByRole("tabpanel");
    await waitFor(() => expect(frames().length).toBeGreaterThan(0));
    expect(screen.queryByRole("button", { name: /Load images/ })).toBeNull();
    const sent = frames().map((frame) => {
      const postMessage = vi.fn();
      Object.defineProperty(frame, "contentWindow", {
        value: { postMessage },
        configurable: true,
      });
      fireEvent.load(frame);
      return postMessage.mock.calls.at(-1)?.[0] as {
        images: Record<string, string>;
      };
    });
    expect(sent[0]?.images).toEqual({
      "embeded://assets/other/images/1.png": "/data/posts/20.png",
      "embedded://assets/other/images/1.png": "/data/posts/20.png",
    });
  });

  it("resolves non-ASCII, spaced, uppercase-prefix and literal-% CHARX addresses in Readable and Styled", async () => {
    const embeddedCard = {
      ...CARD,
      creatorNotes: [
        "![cyrillic](embeded://assets/other/image/Лампа.png)",
        "![space](<embeded://assets/other/image/a b.png>)",
        "![upper](EMBEDED://assets/other/image/3.png)",
        "![ascii](embeded://assets/other/image/3.png)",
        "![percent](embeded://assets/other/image/50%.png)",
        "![malformed](embeded://assets/other/image/bad%ZZ.png)",
        "![missing](embeded://assets/other/image/none.png)",
      ].join("\n\n"),
      alternateGreetings: [],
      lorebook: null,
      images: [
        {
          uri: "embeded://assets/other/image/Лампа.png",
          assetType: "x_lithica_text",
          relation: "embedded-in",
          label: null,
          post: {
            id: 30,
            thumbnailUrl: "/data/generated-thumbnails/30.jpg",
            contentUrl: "/data/posts/30.png",
            mimeType: "image/png",
          },
        },
        {
          uri: "embeded://assets/other/image/a b.png",
          assetType: "x_lithica_text",
          relation: "embedded-in",
          label: null,
          post: {
            id: 31,
            thumbnailUrl: "/data/generated-thumbnails/31.jpg",
            contentUrl: "/data/posts/31.png",
            mimeType: "image/png",
          },
        },
        {
          uri: "embeded://assets/other/image/3.png",
          assetType: "x_lithica_text",
          relation: "embedded-in",
          label: null,
          post: {
            id: 32,
            thumbnailUrl: "/data/generated-thumbnails/32.jpg",
            contentUrl: "/data/posts/32.png",
            mimeType: "image/png",
          },
        },
        {
          uri: "embeded://assets/other/image/50%.png",
          assetType: "x_lithica_text",
          relation: "embedded-in",
          label: null,
          post: {
            id: 33,
            thumbnailUrl: "/data/generated-thumbnails/33.jpg",
            contentUrl: "/data/posts/33.png",
            mimeType: "image/png",
          },
        },
      ],
      links: [],
      references: [],
      untrackedLinks: 0,
    };
    const routes = {
      "GET /info": { body: INFO },
      "GET /post/5": {
        body: {
          ...POST,
          card: {
            name: "Mira",
            creator: null,
            spec: "v3",
            format: "charx",
            greetingCount: 1,
            lorebookEntryCount: 0,
          },
        },
      },
      "GET /post/5/around": { body: { prev: null, next: null } },
      "GET /tag-categories": { body: CATEGORIES },
      "GET /modules/cards/post/5": { body: embeddedCard },
    } as never;

    // Readable mode: all 5 mapped images render; malformed and missing stay text.
    localStorage.setItem("sardonyx.cardText", "readable");
    fakeSite(routes);
    const view = renderApp("/posts/5");
    expect(await screen.findByRole("img", { name: "cyrillic" })).toHaveAttribute(
      "src",
      "/data/posts/30.png",
    );
    expect(screen.getByRole("img", { name: "space" })).toHaveAttribute(
      "src",
      "/data/posts/31.png",
    );
    expect(screen.getByRole("img", { name: "upper" })).toHaveAttribute(
      "src",
      "/data/posts/32.png",
    );
    expect(screen.getByRole("img", { name: "ascii" })).toHaveAttribute(
      "src",
      "/data/posts/32.png",
    );
    expect(screen.getByRole("img", { name: "percent" })).toHaveAttribute(
      "src",
      "/data/posts/33.png",
    );
    expect(screen.queryByRole("img", { name: "malformed" })).toBeNull();
    expect(screen.queryByRole("img", { name: "missing" })).toBeNull();
    expect(screen.getByText("[image: malformed]")).toBeInTheDocument();
    expect(screen.getByText("[image: missing]")).toBeInTheDocument();
    view.unmount();

    // Styled mode: the frame receives the encoded and uppercase keys, nothing unmapped.
    localStorage.setItem("sardonyx.cardText", "styled");
    fakeSite(routes);
    renderApp("/posts/5");
    await screen.findByRole("tabpanel");
    await waitFor(() => expect(frames().length).toBeGreaterThan(0));
    expect(screen.queryByRole("button", { name: /Load images/ })).toBeNull();
    const sent = frames().map((frame) => {
      const postMessage = vi.fn();
      Object.defineProperty(frame, "contentWindow", {
        value: { postMessage },
        configurable: true,
      });
      fireEvent.load(frame);
      return postMessage.mock.calls.at(-1)?.[0] as {
        images: Record<string, string>;
      };
    });
    const frameImages = sent[0]?.images ?? {};
    expect(
      frameImages["embeded://assets/other/image/%D0%9B%D0%B0%D0%BC%D0%BF%D0%B0.png"],
    ).toBe("/data/posts/30.png");
    expect(frameImages["embeded://assets/other/image/a%20b.png"]).toBe(
      "/data/posts/31.png",
    );
    expect(frameImages["EMBEDED://assets/other/image/3.png"]).toBe(
      "/data/posts/32.png",
    );
    expect(frameImages["embeded://assets/other/image/3.png"]).toBe(
      "/data/posts/32.png",
    );
    expect(frameImages["embeded://assets/other/image/50%25.png"]).toBe(
      "/data/posts/33.png",
    );
    expect(frameImages["embeded://assets/other/image/bad%ZZ.png"]).toBeUndefined();
    expect(frameImages["embeded://assets/other/image/none.png"]).toBeUndefined();
  });
});
