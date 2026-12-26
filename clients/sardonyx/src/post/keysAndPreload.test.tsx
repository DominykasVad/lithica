import { fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { CARD } from "@/card/fixtures";
import { fakeSite, INFO, renderApp } from "@/test-utils";
import { CATEGORIES, POST } from "./fixtures";
import { MAX_PRELOAD_BYTES, preloadUrl } from "./neighbours";

beforeAll(() => import("./PostPage"));

const TOKEN = "f5a2c0de-0000-4000-8000-000000000001";

function setNatural(img: HTMLImageElement, width: number, height: number) {
  Object.defineProperty(img, "naturalWidth", { value: width, configurable: true });
  Object.defineProperty(img, "naturalHeight", { value: height, configurable: true });
  fireEvent.load(img);
}

function mediaSite(
  current: Record<string, unknown>,
  slice: Record<string, unknown>[],
  extra: Record<string, unknown> = {},
) {
  const routes: Record<string, unknown> = {
    "GET /info": {
      body: {
        ...INFO,
        config: {
          ...INFO.config,
          privileges: {
            "shareLinks:create": "regular",
            "shareLinks:list:self": "regular",
            "posts:delete": "regular",
          },
        },
      },
    },
    "GET /user/ada": { body: { name: "ada", rank: "regular" } },
    "GET /tag-categories": { body: CATEGORIES },
    "GET /post/5": { body: { ...POST, id: 5, ...current } },
    "GET /post/4": { body: { ...POST, id: 4 } },
    "GET /post/6": { body: { ...POST, id: 6 } },
    "GET /post/5/share-links": { body: { results: [] } },
    "GET /posts": { body: { total: slice.length, results: slice } },
    ...extra,
  };
  return fakeSite(routes as never);
}

describe("arrow key guards", () => {
  it("ignores arrow keys when a video has focus", async () => {
    mediaSite({ type: "video", contentUrl: "data/posts/5.mp4" }, [
      {
        id: 4,
        type: "image",
        fileSize: 1000,
        contentUrl: "data/posts/4.png",
        nsfw: false,
      },
      {
        id: 5,
        type: "video",
        fileSize: 1000,
        contentUrl: "data/posts/5.mp4",
        nsfw: false,
      },
      {
        id: 6,
        type: "image",
        fileSize: 1000,
        contentUrl: "data/posts/6.png",
        nsfw: false,
      },
    ]);
    const view = renderApp("/posts/5?pos=1");
    await screen.findByRole("link", { name: "Next" });
    const video = screen
      .getByRole("region", { name: "Picture" })
      .querySelector("video") as HTMLVideoElement;
    video.tabIndex = 0;
    video.focus();
    fireEvent.keyDown(video, { key: "ArrowRight" });
    fireEvent.keyDown(document.body, { key: "ArrowLeft" });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(view.router.state.location.pathname).toBe("/posts/5");

    // Blurring the video restores arrow navigation
    video.blur();
    fireEvent.keyDown(document.body, { key: "ArrowRight" });
    await waitFor(() => expect(view.router.state.location.pathname).toBe("/posts/6"));
  });

  it("ignores arrow keys while a dialog or alertdialog is open", async () => {
    sessionStorage.setItem(
      "sardonyx.session",
      JSON.stringify({ user: "ada", token: TOKEN }),
    );
    mediaSite({}, [
      {
        id: 4,
        type: "image",
        fileSize: 1000,
        contentUrl: "data/posts/4.png",
        nsfw: false,
      },
      {
        id: 5,
        type: "image",
        fileSize: 1000,
        contentUrl: "data/posts/5_abc.png",
        nsfw: false,
      },
      {
        id: 6,
        type: "image",
        fileSize: 1000,
        contentUrl: "data/posts/6.png",
        nsfw: false,
      },
    ]);
    const view = renderApp("/posts/5?pos=1");
    await screen.findByRole("link", { name: "Next" });
    const user = userEvent.setup();

    // Open Share links modal dialog
    await user.click(await screen.findByRole("button", { name: "Share" }));
    await screen.findByRole("dialog");
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "ArrowRight" });
    fireEvent.keyDown(document.body, { key: "ArrowLeft" });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(view.router.state.location.pathname).toBe("/posts/5");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    // Open Delete alertdialog
    await user.click(await screen.findByRole("button", { name: "Delete post" }));
    await screen.findByRole("alertdialog");
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "ArrowRight" });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(view.router.state.location.pathname).toBe("/posts/5");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());

    // Closing the dialog restores arrow navigation
    fireEvent.keyDown(document.body, { key: "ArrowRight" });
    await waitFor(() => expect(view.router.state.location.pathname).toBe("/posts/6"));
  });

  it("ignores arrow keys at full size and restores them when fitted again", async () => {
    mediaSite({}, [
      {
        id: 4,
        type: "image",
        fileSize: 1000,
        contentUrl: "data/posts/4.png",
        nsfw: false,
      },
      {
        id: 5,
        type: "image",
        fileSize: 1000,
        contentUrl: "data/posts/5_abc.png",
        nsfw: false,
      },
      {
        id: 6,
        type: "image",
        fileSize: 1000,
        contentUrl: "data/posts/6.png",
        nsfw: false,
      },
    ]);
    const view = renderApp("/posts/5?pos=1");
    await screen.findByRole("link", { name: "Next" });
    const img = screen
      .getByRole("region", { name: "Picture" })
      .querySelector("img") as HTMLImageElement;
    setNatural(img, 2400, 1600);

    const user = userEvent.setup();
    await user.click(
      await screen.findByRole("button", { name: "Show the picture at full size" }),
    );
    fireEvent.keyDown(document.body, { key: "ArrowRight" });
    fireEvent.keyDown(document.body, { key: "ArrowLeft" });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(view.router.state.location.pathname).toBe("/posts/5");

    // Fit back to the page -> arrows work again
    await user.click(
      screen.getByRole("button", { name: "Fit the picture to the page" }),
    );
    fireEvent.keyDown(document.body, { key: "ArrowRight" });
    await waitFor(() => expect(view.router.state.location.pathname).toBe("/posts/6"));
  });
});

describe("neighbour preloading", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("filters by image type, 10 MiB limit, and hidden NSFW", () => {
    const visible = () => false;
    const hidden = (post: { nsfw?: boolean }) => post.nsfw === true;
    expect(
      preloadUrl(
        {
          id: 1,
          type: "image",
          fileSize: MAX_PRELOAD_BYTES,
          contentUrl: "data/posts/1.png",
          nsfw: false,
        },
        visible,
      ),
    ).toBe("data/posts/1.png");
    expect(
      preloadUrl(
        {
          id: 2,
          type: "animation",
          fileSize: 100_000,
          contentUrl: "data/posts/2.gif",
          nsfw: false,
        },
        visible,
      ),
    ).toBe("data/posts/2.gif");
    // Over 10 MiB
    expect(
      preloadUrl(
        {
          id: 3,
          type: "image",
          fileSize: MAX_PRELOAD_BYTES + 1,
          contentUrl: "data/posts/3.png",
          nsfw: false,
        },
        visible,
      ),
    ).toBeNull();
    // Video
    expect(
      preloadUrl(
        {
          id: 4,
          type: "video",
          fileSize: 100_000,
          contentUrl: "data/posts/4.mp4",
          nsfw: false,
        },
        visible,
      ),
    ).toBeNull();
    // Hidden NSFW
    expect(
      preloadUrl(
        {
          id: 5,
          type: "image",
          fileSize: 100_000,
          contentUrl: "data/posts/5.png",
          nsfw: true,
        },
        hidden,
      ),
    ).toBeNull();
    // Card post (even PNG with type: "image"): never preloaded
    expect(
      preloadUrl(
        {
          id: 6,
          kind: "card",
          type: "image",
          fileSize: 100_000,
          contentUrl: "data/posts/6.png",
          nsfw: false,
        },
        visible,
      ),
    ).toBeNull();
    // Revealed / Show NSFW on
    expect(
      preloadUrl(
        {
          id: 5,
          type: "image",
          fileSize: 100_000,
          contentUrl: "data/posts/5.png",
          nsfw: true,
        },
        visible,
      ),
    ).toBe("data/posts/5.png");
  });

  it("preloads eligible prev/next only after the current image loads, skipping hidden, large and video posts", async () => {
    const srcs: string[] = [];
    vi.stubGlobal(
      "Image",
      class MockImage {
        set src(value: string) {
          srcs.push(value);
        }
      },
    );

    // 1) Eligible prev & next: wait for current image to load first
    mediaSite({}, [
      {
        id: 4,
        type: "image",
        fileSize: 200_000,
        contentUrl: "data/posts/4.png",
        nsfw: false,
      },
      {
        id: 5,
        type: "image",
        fileSize: 200_000,
        contentUrl: "data/posts/5_abc.png",
        nsfw: false,
      },
      {
        id: 6,
        type: "animation",
        fileSize: 500_000,
        contentUrl: "data/posts/6.gif",
        nsfw: false,
      },
    ]);
    const first = renderApp("/posts/5?pos=1");
    await screen.findByRole("link", { name: "Next" });
    expect(srcs).toEqual([]);

    const img = screen
      .getByRole("region", { name: "Picture" })
      .querySelector("img") as HTMLImageElement;
    setNatural(img, 800, 600);
    await waitFor(() => expect(srcs).toHaveLength(2));
    expect(srcs[0]).toMatch(/\/data\/posts\/4\.png$/);
    expect(srcs[1]).toMatch(/\/data\/posts\/6\.gif$/);
    first.unmount();

    // 2) Hidden NSFW prev and oversized / video next: none preloaded
    srcs.length = 0;
    mediaSite({}, [
      {
        id: 4,
        type: "image",
        fileSize: 200_000,
        contentUrl: "data/posts/4.png",
        nsfw: true,
      },
      {
        id: 5,
        type: "image",
        fileSize: 200_000,
        contentUrl: "data/posts/5_abc.png",
        nsfw: false,
      },
      {
        id: 6,
        type: "video",
        fileSize: 200_000,
        contentUrl: "data/posts/6.mp4",
        nsfw: false,
      },
    ]);
    const second = renderApp("/posts/5?pos=1");
    await screen.findByRole("link", { name: "Next" });
    setNatural(
      screen
        .getByRole("region", { name: "Picture" })
        .querySelector("img") as HTMLImageElement,
      800,
      600,
    );
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(srcs).toEqual([]);
    second.unmount();

    // 3) Oversized image (> 10 MiB) is not preloaded
    srcs.length = 0;
    mediaSite({}, [
      {
        id: 4,
        type: "image",
        fileSize: MAX_PRELOAD_BYTES + 1,
        contentUrl: "data/posts/4.png",
        nsfw: false,
      },
      {
        id: 5,
        type: "image",
        fileSize: 200_000,
        contentUrl: "data/posts/5_abc.png",
        nsfw: false,
      },
    ]);
    renderApp("/posts/5?pos=1");
    await screen.findByRole("link", { name: "Previous" });
    setNatural(
      screen
        .getByRole("region", { name: "Picture" })
        .querySelector("img") as HTMLImageElement,
      800,
      600,
    );
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(srcs).toEqual([]);
  });

  it("prefetches neighbour post data as soon as neighbours are known so Next renders immediately without loading text", async () => {
    const srcs: string[] = [];
    vi.stubGlobal(
      "Image",
      class MockImage {
        set src(value: string) {
          srcs.push(value);
        }
      },
    );

    // First fetch of post 6 (the prefetch) succeeds; any subsequent refetch is
    // held so we prove Next renders immediately from the prefetched cache without
    // showing "Loading post 6…".
    let post6Fetches = 0;
    const held = new Promise<never>(() => {});
    const sent = mediaSite(
      {},
      [
        {
          id: 4,
          type: "image",
          fileSize: 200_000,
          contentUrl: "data/posts/4.png",
          nsfw: true,
        },
        {
          id: 5,
          type: "image",
          fileSize: 200_000,
          contentUrl: "data/posts/5_abc.png",
          nsfw: false,
        },
        {
          id: 6,
          type: "image",
          fileSize: 200_000,
          contentUrl: "data/posts/6.png",
          nsfw: false,
        },
      ],
      {
        "GET /post/4": { body: { ...POST, id: 4, nsfw: true } },
        "GET /post/6": async () => {
          post6Fetches += 1;
          if (post6Fetches > 1) {
            await held;
          }
          return { body: { ...POST, id: 6 } };
        },
      },
    );

    renderApp("/posts/5?pos=1");
    await screen.findByRole("link", { name: "Next" });

    // Both prev (hidden NSFW) and next post JSON are prefetched before the current image loads
    await waitFor(() => {
      expect(sent.some((one) => one.path.startsWith("/post/4?"))).toBe(true);
      expect(sent.some((one) => one.path.startsWith("/post/6?"))).toBe(true);
    });
    // No pictures preloaded yet (especially not the hidden NSFW neighbour)
    expect(srcs).toEqual([]);

    // Moving to Next shows Post 6 immediately, never flashing "Loading post 6…"
    fireEvent.keyDown(document.body, { key: "ArrowRight" });
    await waitFor(() =>
      expect(screen.getByRole("heading", { name: "Post 6" })).toBeInTheDocument(),
    );
    expect(screen.queryByText(/Loading post/)).toBeNull();
  });

  it("prefetches neighbouring cards ahead without preloading pictures so Next skips Loading the card", async () => {
    const srcs: string[] = [];
    vi.stubGlobal(
      "Image",
      class MockImage {
        set src(value: string) {
          srcs.push(value);
        }
      },
    );

    const cardSummary = (name: string) => ({
      name,
      creator: "Ann Marie",
      spec: "v3",
      format: "png",
      greetingCount: 1,
      lorebookEntryCount: 0,
    });
    let card6Fetches = 0;
    const held = new Promise<never>(() => {});

    const sent = mediaSite(
      { kind: "card", card: cardSummary("Card Five") },
      [
        {
          id: 5,
          kind: "card",
          type: "image",
          fileSize: 200_000,
          contentUrl: "data/posts/5.png",
          nsfw: false,
        },
        {
          id: 6,
          kind: "card",
          type: "image",
          fileSize: 200_000,
          contentUrl: "data/posts/6.png",
          nsfw: false,
        },
      ],
      {
        "GET /post/5": {
          body: { ...POST, id: 5, kind: "card", card: cardSummary("Card Five") },
        },
        "GET /post/6": {
          body: { ...POST, id: 6, kind: "card", card: cardSummary("Card Six") },
        },
        "GET /post/5/typed-relations": { body: { results: [] } },
        "GET /post/6/typed-relations": { body: { results: [] } },
        "GET /post/5/document-versions": { body: { total: 0, results: [] } },
        "GET /post/6/document-versions": { body: { total: 0, results: [] } },
        "GET /modules/cards/post/5": {
          body: { ...CARD, postId: 5, name: "Card Five" },
        },
        "GET /modules/cards/post/6": async () => {
          card6Fetches += 1;
          if (card6Fetches > 1) {
            await held;
          }
          return { body: { ...CARD, postId: 6, name: "Card Six" } };
        },
      },
    );

    renderApp("/posts/5?pos=0");
    await screen.findByRole("heading", { name: "Card Five", level: 1 });
    await screen.findByRole("link", { name: "Next" });

    // Neighbouring card JSON is prefetched ahead; no card pictures preloaded
    await waitFor(() => {
      expect(sent.some((one) => one.path === "/modules/cards/post/6")).toBe(true);
    });
    expect(srcs).toEqual([]);

    // Moving to Next renders Card Six immediately without flashing "Loading the card…"
    fireEvent.keyDown(document.body, { key: "ArrowRight" });
    await waitFor(() =>
      expect(
        screen.getByRole("heading", { name: "Card Six", level: 1 }),
      ).toBeInTheDocument(),
    );
    expect(screen.queryByText(/Loading the card/)).toBeNull();
  });

  it("prefetches neighbouring lorebooks ahead so Next skips Loading the lorebook", async () => {
    let book6Fetches = 0;
    const held = new Promise<never>(() => {});

    const sent = mediaSite(
      {
        kind: "lorebook",
        type: null,
        contentUrl: null,
        thumbnailUrl: null,
        lorebook: { name: "Book Five", entryCount: 1 },
      },
      [
        {
          id: 5,
          kind: "lorebook",
          type: null,
          fileSize: null,
          contentUrl: null,
          nsfw: false,
        },
        {
          id: 6,
          kind: "lorebook",
          type: null,
          fileSize: null,
          contentUrl: null,
          nsfw: false,
        },
      ],
      {
        "GET /post/5": {
          body: {
            ...POST,
            id: 5,
            kind: "lorebook",
            type: null,
            contentUrl: null,
            thumbnailUrl: null,
            lorebook: { name: "Book Five", entryCount: 1 },
          },
        },
        "GET /post/6": {
          body: {
            ...POST,
            id: 6,
            kind: "lorebook",
            type: null,
            contentUrl: null,
            thumbnailUrl: null,
            lorebook: { name: "Book Six", entryCount: 1 },
          },
        },
        "GET /post/5/document-versions": { body: { total: 0, results: [] } },
        "GET /post/6/document-versions": { body: { total: 0, results: [] } },
        "GET /modules/cards/lorebook/5": {
          body: {
            id: 5,
            spec: "v3",
            name: "Book Five",
            entryCount: 1,
            lorebook: { ...CARD.lorebook, name: "Book Five" },
            cardIds: [],
          },
        },
        "GET /modules/cards/lorebook/6": async () => {
          book6Fetches += 1;
          if (book6Fetches > 1) {
            await held;
          }
          return {
            body: {
              id: 6,
              spec: "v3",
              name: "Book Six",
              entryCount: 1,
              lorebook: { ...CARD.lorebook, name: "Book Six" },
              cardIds: [],
            },
          };
        },
      },
    );

    renderApp("/posts/5?pos=0");
    await screen.findByRole("heading", { name: "Book Five", level: 1 });
    await screen.findByRole("link", { name: "Next" });

    // Neighbouring lorebook JSON is prefetched ahead
    await waitFor(() => {
      expect(sent.some((one) => one.path === "/modules/cards/lorebook/6")).toBe(true);
    });

    // Moving to Next renders Book Six immediately without flashing "Loading the lorebook…"
    fireEvent.keyDown(document.body, { key: "ArrowRight" });
    await waitFor(() =>
      expect(
        screen.getByRole("heading", { name: "Book Six", level: 1 }),
      ).toBeInTheDocument(),
    );
    expect(screen.queryByText(/Loading the lorebook/)).toBeNull();
  });
});
