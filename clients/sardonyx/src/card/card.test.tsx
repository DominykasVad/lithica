import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { POST } from "@/post/fixtures";
import { renderApp } from "@/test-utils";
import { CARD, cardSite } from "./fixtures";

const tabs = () => screen.getAllByRole("tab").map((tab) => tab.textContent);

/** The route's own reading of the URL, as the page sees it. */
function searchOf(view: ReturnType<typeof renderApp>) {
  const match = view.router.state.matches.at(-1);
  return (match?.search ?? {}) as Record<string, unknown>;
}

describe("the card viewer", () => {
  it("shows the card: name, creator, version, spec and file; the post's tags once", async () => {
    cardSite();
    renderApp("/posts/5");
    expect(
      await screen.findByRole("heading", { name: "Mira Vell", level: 1 }),
    ).toBeInTheDocument();
    const cardRegion = screen.getByRole("region", { name: "Card" });
    expect(within(cardRegion).getByRole("link", { name: "Ann Marie" })).toHaveAttribute(
      "href",
      `/cards?q=${encodeURIComponent("card-creator:Ann*Marie")}`,
    );
    expect(cardRegion).toHaveTextContent("version 1.4");
    const aside = screen.getByRole("complementary", { name: "Details" });
    const side = within(aside);
    const fact = (label: string) =>
      side.getByText(label, { selector: "dt" }).nextElementSibling;
    expect(fact("Spec")).toHaveTextContent("V3");
    expect(fact("File")).toHaveTextContent("CHARX");
    expect(fact("Greetings")).toHaveTextContent("3");
    expect(fact("Lorebook")).toHaveTextContent("25 entries");
    // the card's own tag list is not shown: the post's tags are the one list
    expect(side.queryByText("fantasy")).toBeNull();
    expect(await side.findAllByRole("region", { name: /^Tags/ })).toHaveLength(2);
    expect(side.getAllByRole("link", { name: /coastal/ })).toHaveLength(1);
    expect(
      side.getByRole("button", { name: /Download Mira Vell\.charx/ }),
    ).toBeInTheDocument();
  });

  it("has a tab for each part of the card that has something, and none for an empty one", async () => {
    cardSite();
    renderApp("/posts/5");
    await screen.findByRole("tablist", { name: "Card sections" });
    expect(tabs()).toEqual(["Overview", "Greetings (3)", "Examples", "Lorebook (25)"]);
    // the overview leaves out the empty scenario
    const panel = screen.getByRole("tabpanel");
    expect(
      within(panel).getByRole("heading", { name: /^Description/ }),
    ).toBeInTheDocument();
    expect(within(panel).queryByRole("heading", { name: /^Scenario/ })).toBeNull();
  });

  it("keeps the tab in the URL, without a history entry", async () => {
    cardSite();
    const view = renderApp("/posts/5?q=sea");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("tab", { name: "Examples" }));
    await waitFor(() =>
      expect(searchOf(view)).toMatchObject({ q: "sea", tab: "examples" }),
    );
    expect(view.router.history.length).toBe(1);
  });

  it("opens at the tab of the URL; one the card has nothing for is the first", async () => {
    cardSite();
    const first = renderApp("/posts/5?tab=examples");
    expect(await screen.findByRole("tab", { name: "Examples" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    first.unmount();
    cardSite();
    renderApp("/posts/5?tab=prompts");
    expect(await screen.findByRole("tab", { name: "Overview" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  });

  it("switches greetings, round from the last to the first", async () => {
    cardSite();
    renderApp("/posts/5?tab=greetings");
    const user = userEvent.setup();
    const panel = await screen.findByRole("tabpanel");
    expect(panel).toHaveTextContent("Greeting #1 (Main)");
    expect(panel).toHaveTextContent("1 of 3");
    expect(panel).toHaveTextContent("The lamp is already lit.");
    await user.click(screen.getByRole("button", { name: "Next greeting" }));
    expect(panel).toHaveTextContent("Greeting #2");
    expect(panel).toHaveTextContent("2 of 3");
    expect(panel).toHaveTextContent("A knock at four in the morning.");
    await user.click(screen.getByRole("button", { name: "Previous greeting" }));
    await user.click(screen.getByRole("button", { name: "Previous greeting" }));
    // the empty alternate greeting is not one
    expect(panel).toHaveTextContent("3 of 3");
    expect(panel).toHaveTextContent("The supply boat is late.");
  });

  it("names greetings by their place in the card, group-only ones after the others", async () => {
    cardSite({ card: { ...CARD, groupOnlyGreetings: ["", "Hello, all."] } });
    renderApp("/posts/5?tab=greetings");
    const user = userEvent.setup();
    const panel = await screen.findByRole("tabpanel");
    const title = () => within(panel).getByRole("heading", { level: 2 }).textContent;
    expect(screen.getByRole("tab", { name: "Greetings (4)" })).toBeInTheDocument();
    const next = screen.getByRole("button", { name: "Next greeting" });
    await user.click(next);
    expect(title()).toBe("Greeting #2");
    await user.click(next);
    // the third is empty: left out, but counted
    expect(title()).toBe("Greeting #4");
    expect(panel).toHaveTextContent("3 of 4");
    expect(panel).not.toHaveTextContent("Only in group chats");
    await user.click(next);
    expect(title()).toBe("Group greeting #2");
    expect(panel).toHaveTextContent("Only in group chats");
    expect(panel).toHaveTextContent("Hello, all.");
    await user.click(screen.getByRole("button", { name: "Source" }));
    await user.click(
      within(panel).getByRole("button", { name: "Copy Group greeting #2" }),
    );
    expect(await navigator.clipboard.readText()).toBe("Hello, all.");
  });

  it("has a Greetings tab for group-only greetings alone", async () => {
    cardSite({
      card: {
        ...CARD,
        firstMessage: "",
        alternateGreetings: [],
        groupOnlyGreetings: ["Hello, all."],
      },
    });
    renderApp("/posts/5?tab=greetings");
    const panel = await screen.findByRole("tabpanel");
    expect(screen.getByRole("tab", { name: "Greetings (1)" })).toBeInTheDocument();
    expect(panel).toHaveTextContent("Group greeting #1");
  });

  it("has a Prompts tab for the Character's Note alone, with its depth and role", async () => {
    const prompt = "Stay dry, {{char}}.";
    cardSite({
      card: { ...CARD, characterNote: { prompt, depth: 4, role: "system" } },
    });
    renderApp("/posts/5?tab=prompts");
    const panel = await screen.findByRole("tabpanel");
    expect(screen.getByRole("tab", { name: "Prompts" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(within(panel).getAllByRole("heading")).toHaveLength(1);
    expect(
      within(panel).getByRole("heading", { name: "Character's Note" }),
    ).toBeInTheDocument();
    expect(within(panel).getByText("Depth 4, as system")).toBeInTheDocument();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Source" }));
    await user.click(
      within(panel).getByRole("button", { name: "Copy Character's Note" }),
    );
    expect(await navigator.clipboard.readText()).toBe(prompt);
  });

  it("shows the nickname in the details, only when there is one", async () => {
    cardSite({ card: { ...CARD, nickname: "Mira" } });
    const first = renderApp("/posts/5");
    const details = await screen.findByRole("complementary", { name: "Details" });
    expect(
      within(details).getByText("Nickname", { selector: "dt" }).nextElementSibling,
    ).toHaveTextContent("Mira");
    first.unmount();
    cardSite({ card: { ...CARD, nickname: " " } });
    renderApp("/posts/5");
    await screen.findByRole("complementary", { name: "Details" });
    expect(screen.queryByText("Nickname")).toBeNull();
  });

  it("splits example messages on <START>, shown as written", async () => {
    cardSite();
    renderApp("/posts/5?tab=examples");
    const panel = await screen.findByRole("tabpanel");
    expect(within(panel).getAllByText("<START>")).toHaveLength(2);
    expect(panel.querySelectorAll("[data-text]")).toHaveLength(2);
    expect(panel.querySelector("start")).toBeNull();
    expect(
      [...panel.querySelectorAll("[data-macro]")].map((one) => one.textContent),
    ).toEqual(["{{user}}", "{{char}}", "{{char}}"]);
  });

  it("shows the text of HTML in creator notes, not its markup", async () => {
    cardSite();
    renderApp("/posts/5");
    const panel = await screen.findByRole("tabpanel");
    const notes = panel.querySelector("[data-text]");
    expect(notes?.textContent).toBe("Made for the contest. \nRead me\n");
    expect(panel).not.toHaveTextContent("<div");
    expect(panel.querySelector(".note, [data-text] div")).toBeNull();
  });

  it("shows text as written with Source, and keeps the choice", async () => {
    cardSite();
    const first = renderApp("/posts/5");
    const user = userEvent.setup();
    const panel = await screen.findByRole("tabpanel");
    expect(screen.getByRole("button", { name: "Readable" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await user.click(screen.getByRole("button", { name: "Source" }));
    expect(panel.querySelector("[data-text]")?.textContent).toBe(
      'Made for the contest. <div class="note">Read me</div>',
    );
    expect(localStorage.getItem("sardonyx.cardText")).toBe("source");
    first.unmount();

    cardSite();
    renderApp("/posts/5");
    expect(await screen.findByRole("button", { name: "Source" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it.each([
    ["plain", "Source"],
    ["formatted", "Readable"],
    ["something else", "Readable"],
  ])("reads the setting %j, as it was called before, as %s", async (stored, shown) => {
    localStorage.setItem("sardonyx.cardText", stored);
    cardSite();
    renderApp("/posts/5");
    expect(await screen.findByRole("button", { name: shown })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("previews the lorebook: its facts, 20 entries, and the way to all of them", async () => {
    cardSite();
    renderApp("/posts/5?q=sea&tab=lorebook");
    const user = userEvent.setup();
    const panel = await screen.findByRole("tabpanel");
    expect(
      within(panel).getByRole("heading", { name: "The Gullrock Ledger" }),
    ).toBeInTheDocument();
    expect(panel).toHaveTextContent(
      "25 entries · 1 always active · 1 disabled · scan depth 4 · token budget 2048",
    );
    const entries = within(panel).getAllByRole("button", { expanded: false });
    expect(entries).toHaveLength(20);
    await user.click(entries[2] as HTMLElement);
    expect(entries[2]).toHaveAttribute("aria-expanded", "true");
    expect(panel).toHaveTextContent("Content of entry 2.");
    expect(
      within(panel).getByRole("link", { name: "The Gullrock Ledger" }),
    ).toHaveAttribute("href", "/posts/12");
    expect(
      within(panel).getByRole("link", {
        name: "Open the full lorebook (25 entries) →",
      }),
    ).toHaveAttribute("href", "/posts/12");
  });

  it("lists multiple linked lorebooks in order and omits the single-book link", async () => {
    cardSite({
      card: {
        ...CARD,
        lorebooks: [
          { id: 12, name: "The Gullrock Ledger", entryCount: 20 },
          { id: 13, name: "Harbour Notes", entryCount: 5 },
        ],
      },
    });
    renderApp("/posts/5?q=sea&tab=lorebook");
    const panel = await screen.findByRole("tabpanel");
    expect(
      within(panel).getByText("Merged from 2 lorebooks, in this order."),
    ).toBeInTheDocument();
    const links = within(panel).getAllByRole("link");
    expect(links.map((link) => [link.textContent, link.getAttribute("href")])).toEqual([
      ["The Gullrock Ledger", "/posts/12"],
      ["Harbour Notes", "/posts/13"],
    ]);
    expect(
      within(panel).queryByRole("link", { name: /Open the full lorebook/ }),
    ).toBeNull();
  });

  it("is not there on a site without cards, and nothing is asked about cards", async () => {
    const sent = cardSite({ modules: [] });
    renderApp("/posts/5");
    await screen.findByRole("heading", { name: "Post 5" });
    expect(screen.queryByRole("tablist")).toBeNull();
    expect(sent.some((one) => one.path.startsWith("/modules/"))).toBe(false);
    expect(sent.find((one) => one.path.startsWith("/post/5?"))?.path).not.toMatch(
      /card/,
    );
  });

  it("is not there for a post without a card", async () => {
    const sent = cardSite({ summary: null });
    renderApp("/posts/5");
    await screen.findByRole("heading", { name: "Post 5" });
    expect(screen.queryByRole("tablist")).toBeNull();
    expect(sent.some((one) => one.path.startsWith("/modules/"))).toBe(false);
  });

  it("asks for a card once, however often its post is opened", async () => {
    const sent = cardSite();
    const view = renderApp("/posts/5");
    const user = userEvent.setup();
    await screen.findByRole("tablist");
    await user.click(screen.getByRole("tab", { name: "Lorebook (25)" }));
    await user.click(screen.getByRole("link", { name: /Open the full lorebook/ }));
    await screen.findByRole("heading", { name: "The Gullrock Ledger", level: 1 });
    act(() => view.router.history.back());
    await screen.findByRole("tablist");
    expect(
      sent.filter((one) => one.path === "/modules/cards/post/5" && !one.aborted),
    ).toHaveLength(1);
  });

  it("shows the card's avatar as its picture (image, video, other) and falls back when null", async () => {
    const first = cardSite({
      post: { ...POST, type: null, contentUrl: null, thumbnailUrl: null },
      card: {
        ...CARD,
        format: null,
        avatar: {
          id: 91,
          contentUrl: "data/posts/91.png",
          thumbnailUrl: "data/generated-thumbnails/91.jpg",
          mimeType: "image/png",
        },
      },
    });
    void first;
    const view1 = renderApp("/posts/5");
    await screen.findByRole("heading", { name: "Mira Vell", level: 1 });
    const imgBtn = screen.getByRole("button", {
      name: "Enlarge the picture",
    });
    expect(within(imgBtn).getByRole("img").getAttribute("src")).toMatch(
      /\/data\/posts\/91\.png$/,
    );
    view1.unmount();

    cardSite({
      card: {
        ...CARD,
        avatar: {
          id: 92,
          contentUrl: "data/posts/92.mp4",
          thumbnailUrl: "data/generated-thumbnails/92.jpg",
          mimeType: "video/mp4",
        },
      },
    });
    const view2 = renderApp("/posts/5");
    await screen.findByRole("heading", { name: "Mira Vell", level: 1 });
    const video = screen.getByRole("main").querySelector("video");
    expect(video).toHaveAttribute("controls");
    expect(video?.getAttribute("src")).toMatch(/\/data\/posts\/92\.mp4$/);
    view2.unmount();

    cardSite({
      card: {
        ...CARD,
        avatar: {
          id: 93,
          contentUrl: "data/posts/93.swf",
          thumbnailUrl: "data/generated-thumbnails/93.jpg",
          mimeType: "application/x-shockwave-flash",
        },
      },
    });
    const view3 = renderApp("/posts/5");
    await screen.findByRole("heading", { name: "Mira Vell", level: 1 });
    expect(screen.queryByRole("button", { name: "Enlarge the picture" })).toBeNull();
    expect(screen.getByRole("img", { name: "Mira Vell" }).getAttribute("src")).toMatch(
      /\/data\/generated-thumbnails\/93\.jpg$/,
    );
    view3.unmount();

    cardSite({
      card: { ...CARD, avatar: null },
    });
    renderApp("/posts/5");
    await screen.findByRole("heading", { name: "Mira Vell", level: 1 });
    expect(screen.getByRole("img", { name: "Mira Vell" }).getAttribute("src")).toMatch(
      /\/data\/posts\/5_abc\.png$/,
    );
  });

  it("shows related images grouped by role, with expression labels, unknown types last, and NSFW blur", async () => {
    const rel = (
      id: number,
      postId: number,
      type: string,
      opts: { label?: string | null; nsfw?: boolean } = {},
    ) => ({
      id,
      type,
      label: opts.label ?? null,
      direction: "in",
      post: {
        id: postId,
        kind: "media",
        type: "image",
        mimeType: "image/png",
        safety: opts.nsfw ? "unsafe" : "safe",
        nsfw: opts.nsfw ?? false,
        contentUrl: `data/posts/${postId}.png`,
        thumbnailUrl: `data/generated-thumbnails/${postId}.jpg`,
      },
    });
    cardSite({
      card: {
        ...CARD,
        avatar: {
          id: 201,
          contentUrl: "data/posts/201.png",
          thumbnailUrl: "data/generated-thumbnails/201.jpg",
          mimeType: "image/png",
        },
      },
      relations: [
        rel(1, 206, "custom-role"),
        rel(2, 205, "archived-from", { nsfw: true }),
        rel(3, 204, "embedded-in"),
        rel(4, 203, "expression-of", { label: "happy" }),
        rel(5, 202, "gallery-of"),
        // post 202 is in both gallery-of and avatar-of (alternate)
        rel(6, 202, "avatar-of"),
        rel(7, 201, "avatar-of"),
      ],
    });
    renderApp("/posts/5?q=sea");
    const user = userEvent.setup();
    // 6 distinct posts across 7 relations
    const imagesTab = await screen.findByRole("tab", { name: "Images (6)" });
    expect(tabs()).toEqual([
      "Overview",
      "Greetings (3)",
      "Examples",
      "Lorebook (25)",
      "Images (6)",
    ]);
    await user.click(imagesTab);
    const panel = screen.getByRole("tabpanel");
    const headings = within(panel)
      .getAllByRole("heading", { level: 2 })
      .map((heading) => heading.textContent);
    expect(headings).toEqual([
      "Avatar",
      "Alternate avatars",
      "Gallery",
      "Expressions",
      "Embedded in the file",
      "Archived from the text",
      "custom-role",
    ]);

    // above the first group: all of them in the Library, the unlisted ones too
    const inLibrary = within(panel).getByRole("link", { name: "View in Library" });
    expect(
      new URL(inLibrary.getAttribute("href") ?? "", "http://x").searchParams.get("q"),
    ).toBe("card:5 listed:any");
    expect(inLibrary.getAttribute("href")).toMatch(/^\/library\?/);
    expect(
      inLibrary.compareDocumentPosition(
        within(panel).getByRole("region", { name: "Avatar" }),
      ) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    const expressions = within(panel).getByRole("region", { name: "Expressions" });
    expect(within(expressions).getByText("happy")).toBeInTheDocument();
    const exprLink = within(expressions).getByRole("link", { name: "happy" });
    expect(exprLink).toHaveAttribute("href", "/posts/203?q=sea&tab=images&card=5");
    expect(exprLink.querySelector("img")).toHaveAttribute("loading", "lazy");

    // Post 202 appears in both Alternate avatars and Gallery
    const alts = within(panel).getByRole("region", { name: "Alternate avatars" });
    expect(within(alts).getByRole("link", { name: "Post 202" })).toHaveAttribute(
      "href",
      "/posts/202?q=sea&tab=images&card=5",
    );
    const gallery = within(panel).getByRole("region", { name: "Gallery" });
    expect(within(gallery).getByRole("link", { name: "Post 202" })).toHaveAttribute(
      "href",
      "/posts/202?q=sea&tab=images&card=5",
    );

    // NSFW image in Archived from the text is blurred until revealed
    const archived = within(panel).getByRole("region", {
      name: "Archived from the text",
    });
    expect(archived.querySelector("img")).toHaveClass("blur-2xl");
    await user.click(within(archived).getByRole("button", { name: "Show this post" }));
    expect(archived.querySelector("img")).not.toHaveClass("blur-2xl");
  });

  it("has no View in Library without pictures, nor in an old version", async () => {
    cardSite();
    const without = renderApp("/posts/5?tab=images");
    await screen.findByRole("tab", { name: "Overview" });
    expect(screen.queryByRole("link", { name: "View in Library" })).toBeNull();
    without.unmount();

    cardSite({
      relations: [
        {
          id: 1,
          type: "gallery-of",
          label: null,
          direction: "in",
          post: { id: 202, kind: "media", type: "image", nsfw: false },
        },
      ],
      versions: {
        results: [
          { number: 1, creationTime: "2026-10-21T10:00:00Z", note: "Edit 1" },
          { number: 0, creationTime: "2026-10-20T10:00:00Z", note: "Orig" },
        ],
        total: 2,
      },
      routes: {
        "GET /modules/cards/post/5/document-version/0": {
          body: { version: { number: 0 }, card: CARD },
        },
      },
    });
    const now = renderApp("/posts/5?tab=images");
    expect(
      await screen.findByRole("link", { name: "View in Library" }),
    ).toBeInTheDocument();
    now.unmount();
    renderApp("/posts/5?version=0&tab=images");
    await screen.findByRole("region", { name: "Viewing version 0" });
    await screen.findByRole("tab", { name: "Overview" });
    expect(screen.queryByRole("link", { name: "View in Library" })).toBeNull();
  });

  it("orders pictures, text and details in the document and omits the picture column without media", async () => {
    cardSite();
    const withMedia = renderApp("/posts/5");
    const pictures = await screen.findByRole("region", { name: "Pictures" });
    const cardRegion = screen.getByRole("region", { name: "Card" });
    const details = screen.getByRole("complementary", { name: "Details" });
    expect(
      pictures.compareDocumentPosition(cardRegion) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      cardRegion.compareDocumentPosition(details) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    // Text mode switch is above the tabs in the Card section
    expect(
      within(cardRegion).getByRole("group", { name: "Card text" }),
    ).toBeInTheDocument();
    withMedia.unmount();

    // Hidden NSFW card hides the text mode switch
    cardSite({ post: { nsfw: true } });
    const hiddenNsfw = renderApp("/posts/5");
    await screen.findByRole("region", { name: "Card text hidden" });
    expect(screen.queryByRole("group", { name: "Card text" })).toBeNull();
    hiddenNsfw.unmount();

    // Comparing versions hides the text mode switch
    cardSite({
      versions: {
        results: [
          { number: 1, creationTime: "2026-10-21T10:00:00Z", note: "Edit 1" },
          { number: 0, creationTime: "2026-10-20T10:00:00Z", note: "Orig" },
        ],
        total: 2,
      },
      routes: {
        "GET /modules/cards/post/5/document-version/0": {
          body: { version: { number: 0 }, card: CARD },
        },
        "GET /modules/cards/post/5/document-version/1": {
          body: { version: { number: 1 }, card: CARD },
        },
      },
    });
    const comparing = renderApp("/posts/5?compare=0,1");
    await screen.findByRole("region", { name: "Comparing version 0 with version 1" });
    expect(screen.queryByRole("group", { name: "Card text" })).toBeNull();
    comparing.unmount();

    // File-less card with no avatar and no gallery omits the picture column
    cardSite({
      post: { ...POST, type: null, contentUrl: null, thumbnailUrl: null },
      card: { ...CARD, format: null, avatar: null },
    });
    const noPic = renderApp("/posts/5");
    await screen.findByRole("heading", { name: "Mira Vell", level: 1 });
    expect(screen.queryByRole("region", { name: "Pictures" })).toBeNull();
    noPic.unmount();

    // File-less card with no avatar but with gallery-of images shows the gallery without an empty picture frame
    cardSite({
      post: { ...POST, type: null, contentUrl: null, thumbnailUrl: null },
      card: { ...CARD, format: null, avatar: null },
      relations: [
        {
          id: 1,
          type: "gallery-of",
          label: null,
          direction: "in",
          post: {
            id: 301,
            kind: "media",
            type: "image",
            mimeType: "image/png",
            safety: "safe",
            nsfw: false,
            contentUrl: "data/posts/301.png",
            thumbnailUrl: "data/generated-thumbnails/301.jpg",
          },
        },
      ],
    });
    renderApp("/posts/5");
    const picturesOnlyGallery = await screen.findByRole("region", {
      name: "Pictures",
    });
    expect(
      within(picturesOnlyGallery).queryByRole("button", {
        name: "Enlarge the picture",
      }),
    ).toBeNull();
    expect(
      within(picturesOnlyGallery).getByRole("heading", { name: "Gallery" }),
    ).toBeInTheDocument();
    expect(picturesOnlyGallery).toHaveTextContent("1 picture");
  });

  it("shows gallery-of thumbnails under the picture with Show all past three rows, NSFW cover, and hides on versions/compare", async () => {
    const makeGalleryRel = (i: number, nsfw = false) => ({
      id: i + 1,
      type: "gallery-of",
      label: null,
      direction: "in",
      post: {
        id: 400 + i,
        kind: "media",
        type: "image",
        mimeType: "image/png",
        safety: nsfw ? "unsafe" : "safe",
        nsfw,
        contentUrl: `data/posts/${400 + i}.png`,
        thumbnailUrl: `data/generated-thumbnails/${400 + i}.jpg`,
      },
    });
    const versions = [
      { number: 1, creationTime: "2026-10-21T10:00:00Z", note: "Edit 1" },
      { number: 0, creationTime: "2026-10-20T10:00:00Z", note: "Orig" },
    ];
    cardSite({
      relations: Array.from({ length: 14 }, (_, i) => makeGalleryRel(i, i === 1)),
      versions: { results: versions, total: 2 },
      routes: {
        "GET /modules/cards/post/5/document-version/0": {
          body: { version: versions[1], card: CARD },
        },
        "GET /modules/cards/post/5/document-version/1": {
          body: { version: versions[0], card: CARD },
        },
      },
    });
    const user = userEvent.setup();
    const view = renderApp("/posts/5");
    const pictures = await screen.findByRole("region", { name: "Pictures" });
    expect(
      await within(pictures).findByRole("heading", { name: "Gallery" }),
    ).toBeInTheDocument();
    expect(pictures).toHaveTextContent("14 pictures");
    // 4 default columns * 3 rows = 12 thumbnails before Show all
    expect(
      within(pictures).getAllByRole("button", { name: /^Enlarge gallery picture/ }),
    ).toHaveLength(12);
    // Gallery item #2 (index 1) is NSFW -> blurred with Show this post cover
    const galleryRegion = within(pictures).getByRole("region", { name: "Gallery" });
    const galleryImgs = galleryRegion.querySelectorAll("img");
    expect(galleryImgs[1]).toHaveClass("blur-2xl");
    await user.click(within(pictures).getByRole("button", { name: "Show this post" }));
    expect(galleryImgs[1]).not.toHaveClass("blur-2xl");

    await user.click(within(pictures).getByRole("button", { name: "Show all" }));
    expect(
      within(pictures).getAllByRole("button", { name: /^Enlarge gallery picture/ }),
    ).toHaveLength(14);
    expect(within(pictures).queryByRole("button", { name: "Show all" })).toBeNull();
    view.unmount();

    // Historical version hides the gallery
    const hist = renderApp("/posts/5?version=0");
    await screen.findByRole("region", { name: "Viewing version 0" });
    expect(screen.queryByRole("heading", { name: "Gallery" })).toBeNull();
    hist.unmount();

    // Comparing versions hides the gallery
    renderApp("/posts/5?compare=0,1");
    await screen.findByRole("region", { name: "Comparing version 0 with version 1" });
    expect(screen.queryByRole("heading", { name: "Gallery" })).toBeNull();
  });

  it("shows Examples as one whole block in Source mode and provides exact Copy on fields, greetings and lorebook entries", async () => {
    const rawExamples =
      "<START>\n\n{{user}}: Hi\n{{char}}: Hello\n\n<START>\n  {{char}}: Bye\n";
    cardSite({
      card: {
        ...CARD,
        exampleMessages: rawExamples,
      },
    });
    const user = userEvent.setup();
    const cardView = renderApp("/posts/5?tab=examples");
    await screen.findByRole("tabpanel");
    await user.click(screen.getByRole("button", { name: "Source" }));

    const panel = screen.getByRole("tabpanel");
    const blocks = panel.querySelectorAll("[data-text=source]");
    expect(blocks).toHaveLength(1);
    expect(blocks[0]?.textContent).toBe(rawExamples);

    await user.click(
      within(panel).getByRole("button", { name: "Copy Example messages" }),
    );
    expect(await navigator.clipboard.readText()).toBe(rawExamples);

    // Greetings: Copy copies current greeting verbatim
    await user.click(screen.getByRole("tab", { name: "Greetings (3)" }));
    const greetPanel = screen.getByRole("tabpanel");
    await user.click(
      within(greetPanel).getByRole("button", { name: "Copy Greeting #1 (Main)" }),
    );
    expect(await navigator.clipboard.readText()).toBe(CARD.firstMessage);

    // Card's Lorebook tab entry: Source code block + Copy
    await user.click(screen.getByRole("tab", { name: "Lorebook (25)" }));
    const lbPanel = screen.getByRole("tabpanel");
    const entryButtons = within(lbPanel).getAllByRole("button", { expanded: false });
    await user.click(entryButtons[0] as HTMLElement);
    expect(lbPanel.querySelector("[data-text=source]")?.tagName).toBe("PRE");
    await user.click(
      within(lbPanel).getByRole("button", { name: "Copy Entry name 0" }),
    );
    expect(await navigator.clipboard.readText()).toBe("Content of entry 0.");
    cardView.unmount();

    // Standalone lorebook page shares EntryRow Source code block + Copy
    renderApp("/posts/12");
    await screen.findByRole("heading", { name: "The Gullrock Ledger", level: 1 });
    const list = screen.getByTestId("lorebook-entries");
    const firstEntry = within(list).getAllByRole("button", { expanded: false })[0];
    await user.click(firstEntry as HTMLElement);
    expect(list.querySelector("[data-text=source]")?.tagName).toBe("PRE");
    await user.click(within(list).getByRole("button", { name: "Copy Entry name 0" }));
    expect(await navigator.clipboard.readText()).toBe("Content of entry 0.");
  });
});

describe("the card's Overview", () => {
  const text = (name: string) => screen.getByRole("button", { name });
  const DESCRIPTION = "Description 31 chars";
  const PERSONALITY = "Personality 39 chars";
  /** Each folded text's row: its name and whether it is open. */
  const rows = () =>
    [
      ...screen.getByRole("tabpanel").querySelectorAll("h2 > button[aria-expanded]"),
    ].map((row) => [row.textContent, row.getAttribute("aria-expanded")]);
  const shown = () =>
    [...screen.getByRole("tabpanel").querySelectorAll("[data-text]")].map(
      (one) => one.textContent,
    );
  const LONG = "x".repeat(1234);

  it("starts with the creator notes in full, the other texts folded with their size", async () => {
    cardSite({ card: { ...CARD, scenario: LONG } });
    renderApp("/posts/5");
    const panel = await screen.findByRole("tabpanel");
    expect(
      within(panel)
        .getAllByRole("heading", { level: 2 })
        .map((one) => one.textContent),
    ).toEqual(["Creator notes", DESCRIPTION, PERSONALITY, "Scenario 1,234 chars"]);
    expect(rows()).toEqual([
      [DESCRIPTION, "false"],
      [PERSONALITY, "false"],
      ["Scenario 1,234 chars", "false"],
    ]);
    // a folded text is not in the page at all
    expect(shown()).toEqual(["Made for the contest. \nRead me\n"]);
    expect(panel.lastElementChild?.lastElementChild).toHaveTextContent(
      /^Placeholders such as/,
    );
  });

  it.each([
    ["missing", undefined],
    ["only whitespace", " \n\t"],
  ])("opens Description from the start when the notes are %s", async (_, notes) => {
    cardSite({ card: { ...CARD, creatorNotes: notes } });
    renderApp("/posts/5");
    await screen.findByRole("tabpanel");
    expect(screen.queryByRole("heading", { name: "Creator notes" })).toBeNull();
    expect(rows()).toEqual([
      [DESCRIPTION, "true"],
      [PERSONALITY, "false"],
    ]);
    // it folds like the others
    await userEvent.setup().click(text(DESCRIPTION));
    expect(shown()).toEqual([]);
  });

  it("opens the first text there is when there are no notes and no description", async () => {
    cardSite({
      card: {
        ...CARD,
        creatorNotes: "",
        description: " ",
        personality: "",
        scenario: "A storm.",
      },
    });
    renderApp("/posts/5");
    await screen.findByRole("tabpanel");
    expect(rows()).toEqual([["Scenario 8 chars", "true"]]);
    expect(shown()).toEqual(["A storm."]);
  });

  it("is there for creator notes alone, and not without any of the four texts", async () => {
    const none = { description: "", personality: "", scenario: "" };
    cardSite({ card: { ...CARD, ...none } });
    const notesOnly = renderApp("/posts/5");
    await screen.findByRole("tabpanel");
    expect(tabs()[0]).toBe("Overview");
    expect(rows()).toEqual([]);
    expect(shown()).toHaveLength(1);
    notesOnly.unmount();

    cardSite({ card: { ...CARD, ...none, creatorNotes: " " } });
    renderApp("/posts/5");
    await screen.findByRole("tabpanel");
    expect(tabs()).toEqual(["Greetings (3)", "Examples", "Lorebook (25)"]);
  });

  it("is what an old address of the creator notes shows", async () => {
    cardSite();
    renderApp("/posts/5?tab=notes");
    expect(await screen.findByRole("tab", { name: "Overview" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.getByRole("heading", { name: "Creator notes" })).toBeInTheDocument();
  });

  it("keeps several texts open through another text mode and another tab", async () => {
    cardSite();
    renderApp("/posts/5");
    const user = userEvent.setup();
    await screen.findByRole("tabpanel");
    await user.click(text(DESCRIPTION));
    await user.click(text(PERSONALITY));
    const open = [
      [DESCRIPTION, "true"],
      [PERSONALITY, "true"],
    ];
    expect(rows()).toEqual(open);
    expect(shown()).toEqual([
      "Made for the contest. \nRead me\n",
      "Keeper of the Gullrock light.",
      CARD.personality,
    ]);

    await user.click(screen.getByRole("button", { name: "Source" }));
    expect(rows()).toEqual(open);
    expect(shown()).toEqual([CARD.creatorNotes, CARD.description, CARD.personality]);
    for (const [title, written] of [
      ["Creator notes", CARD.creatorNotes],
      ["Description", CARD.description],
      ["Personality", CARD.personality],
    ]) {
      await user.click(screen.getByRole("button", { name: `Copy ${title}` }));
      expect(await navigator.clipboard.readText()).toBe(written);
    }

    await user.click(screen.getByRole("tab", { name: "Examples" }));
    await user.click(screen.getByRole("tab", { name: "Overview" }));
    expect(rows()).toEqual(open);

    await user.click(text(DESCRIPTION));
    expect(rows()).toEqual([
      [DESCRIPTION, "false"],
      [PERSONALITY, "true"],
    ]);
    expect(screen.queryByRole("button", { name: "Copy Description" })).toBeNull();
  });

  it("is the same for an old version of the card", async () => {
    const version = {
      number: 0,
      creationTime: "2026-10-20T10:00:00Z",
      note: "Orig",
    };
    cardSite({
      versions: { results: [{ ...version, number: 1 }, version], total: 2 },
      routes: {
        "GET /modules/cards/post/5/document-version/0": {
          body: { version, card: { ...CARD, creatorNotes: "Older notes." } },
        },
      },
    });
    renderApp("/posts/5?version=0&tab=notes");
    await screen.findByRole("region", { name: "Viewing version 0" });
    await screen.findByRole("tabpanel");
    expect(shown()).toEqual(["Older notes."]);
    expect(rows()).toEqual([
      [DESCRIPTION, "false"],
      [PERSONALITY, "false"],
    ]);
    await userEvent.setup().click(text(DESCRIPTION));
    expect(shown()).toEqual(["Older notes.", "Keeper of the Gullrock light."]);
  });
});
