import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { fakeSite, INFO, renderApp, type Sent } from "@/test-utils";
import { denseLayoutFor } from "./layout";
import { clearReturnAt, peekReturnAt, writeReturnAt } from "./returnAt";

beforeAll(() => import("@/post/PostPage"));

const MEDIA_LAYOUT = denseLayoutFor(1024, 1024, "media", "large");
const ROW = MEDIA_LAYOUT.rowHeight;
const COLUMNS = MEDIA_LAYOUT.columns;

function params(sent: Sent): URLSearchParams {
  return new URLSearchParams(sent.path.split("?")[1] ?? "");
}

function listSite(total = 250) {
  const posts: Record<string, unknown> = {};
  for (let id = 1; id <= total; id++) {
    posts[`GET /post/${id}`] = {
      body: {
        id,
        kind: "media",
        type: "image",
        safety: "safe",
        contentUrl: `data/posts/${id}.png`,
        thumbnailUrl: `data/generated-thumbnails/${id}.jpg`,
        tags: [],
        card: null,
      },
    };
  }
  return fakeSite({
    "GET /info": { body: INFO },
    "GET /tag-categories": { body: { results: [] } },
    "GET /posts": (sent: Sent) => {
      const asked = params(sent);
      const offset = Number(asked.get("offset") ?? 0);
      const limit = Number(asked.get("limit") ?? 100);
      const results = [];
      for (let i = offset; i < Math.min(total, offset + limit); i++) {
        results.push({
          id: i + 1,
          kind: "media",
          type: "image",
          fileSize: 500_000,
          contentUrl: `data/posts/${i + 1}.png`,
          thumbnailUrl: `data/generated-thumbnails/${i + 1}.jpg`,
          nsfw: false,
          card: null,
        });
      }
      return {
        body: { query: asked.get("query") ?? "", offset, limit, total, results },
      };
    },
    ...posts,
  } as never);
}

function tiles() {
  return within(screen.getByRole("region", { name: "Results" }))
    .queryAllByRole("link")
    .filter((link) => link.getAttribute("href")?.startsWith("/posts/"));
}

describe("returnAt storage", () => {
  it("writes, peeks, matches section and trimmed query, and clears", () => {
    writeReturnAt("/library", "  sea  ", 42);
    expect(peekReturnAt("/library", "sea")).toBe(42);
    expect(peekReturnAt("/cards", "sea")).toBeNull();
    expect(peekReturnAt("/library", "coast")).toBeNull();
    // peek does not remove so StrictMode sees the same value
    expect(peekReturnAt("/library", "sea")).toBe(42);
    clearReturnAt();
    expect(peekReturnAt("/library", "sea")).toBeNull();
  });

  it("handles blocked storage without throwing", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("Blocked", "SecurityError");
    });
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("Blocked", "SecurityError");
    });
    vi.spyOn(Storage.prototype, "removeItem").mockImplementation(() => {
      throw new DOMException("Blocked", "SecurityError");
    });
    expect(() => writeReturnAt("/library", "sea", 5)).not.toThrow();
    expect(peekReturnAt("/library", "sea")).toBeNull();
    expect(() => clearReturnAt()).not.toThrow();
  });
});

describe("returning to the list after Previous and Next", () => {
  it("in auto load, browser Back opens at the last viewed post and clears the note", async () => {
    listSite(250);
    const view = renderApp("/library?q=sea");
    const user = userEvent.setup();
    await waitFor(() => expect(tiles().length).toBeGreaterThan(0));

    // Open post 1 (pos 0), press Next three times -> post 4 (pos 3)
    await user.click(tiles()[0] as HTMLElement);
    await screen.findByRole("heading", { name: "Post 1" });
    for (const nextId of [2, 3, 4]) {
      await screen.findByRole("link", { name: "Next" });
      fireEvent.keyDown(document.body, { key: "ArrowRight" });
      await screen.findByRole("heading", { name: `Post ${nextId}` });
    }
    expect(peekReturnAt("/library", "sea")).toBe(3);

    // Browser Back returns to the list at pos 3 (row 1 with 2 columns)
    act(() => view.router.history.back());
    await waitFor(() => expect(view.router.state.location.pathname).toBe("/library"));
    await waitFor(() =>
      expect(window.scrollY).toBeCloseTo(Math.floor(3 / COLUMNS) * ROW, 0),
    );
    // Note has been consumed and removed
    expect(peekReturnAt("/library", "sea")).toBeNull();
  });

  it("in page mode, opens the page holding the last viewed post (including across pages) and scrolls to its row", async () => {
    localStorage.setItem("sardonyx.perPage", "100");
    listSite(250);
    const view = renderApp("/library?q=sea");
    const user = userEvent.setup();
    await waitFor(() => expect(tiles()).toHaveLength(100));

    // Open post 99 (pos 98, end of page 1), step Next 4 times -> post 103 (pos 102, row 1 of page 2)
    await user.click(tiles()[98] as HTMLElement);
    await screen.findByRole("heading", { name: "Post 99" });
    for (const nextId of [100, 101, 102, 103]) {
      await screen.findByRole("link", { name: "Next" });
      fireEvent.keyDown(document.body, { key: "ArrowRight" });
      await screen.findByRole("heading", { name: `Post ${nextId}` });
    }

    // Browser Back lands on page 2 (at=100) scrolled to index 2 (row 1)
    act(() => view.router.history.back());
    await waitFor(() => expect(view.router.state.location.pathname).toBe("/library"));
    await waitFor(() =>
      expect(view.router.state.matches.at(-1)?.search).toEqual({
        q: "sea",
        at: 100,
      }),
    );
    await waitFor(() =>
      expect(window.scrollY).toBeCloseTo(Math.floor(2 / COLUMNS) * ROW, 0),
    );
    expect(peekReturnAt("/library", "sea")).toBeNull();
  });

  it("in page mode, Back to Library link opens the page and scrolls before at becomes the page start", async () => {
    localStorage.setItem("sardonyx.perPage", "100");
    listSite(250);
    const view = renderApp("/posts/103?q=sea&at=102&pos=102");
    const user = userEvent.setup();
    const back = await screen.findByRole("link", { name: "Back to Library" });
    expect(back).toHaveAttribute("href", "/library?q=sea&at=102");
    await user.click(back);
    await waitFor(() => expect(view.router.state.location.pathname).toBe("/library"));
    await waitFor(() =>
      expect(view.router.state.matches.at(-1)?.search).toEqual({
        q: "sea",
        at: 100,
      }),
    );
    await waitFor(() =>
      expect(window.scrollY).toBeCloseTo(Math.floor(2 / COLUMNS) * ROW, 0),
    );
  });

  it("removes a return note meant for another list without applying it", async () => {
    listSite(250);
    writeReturnAt("/library", "sea", 150);
    const view = renderApp("/cards");
    await waitFor(() => expect(tiles().length).toBeGreaterThan(0));
    expect(peekReturnAt("/library", "sea")).toBeNull();
    expect(view.router.state.matches.at(-1)?.search).toEqual({});
    expect(window.scrollY).toBe(0);
  });
});
