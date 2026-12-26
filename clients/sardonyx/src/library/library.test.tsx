import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { fakeSite, INFO, renderApp, type Sent } from "@/test-utils";
import { denseLayoutFor, LOREBOOK_ROW_DESKTOP } from "./layout";

// What the tests' window gives the list: 1024 px wide, 768 px high, Large
// tiles by default (2 columns in Library and Cards; 1-column table in Lorebooks).
const MEDIA_LAYOUT = denseLayoutFor(1024, 1024, "media", "large");
const CARD_LAYOUT = denseLayoutFor(1024, 1024, "card", "large");
const ROW = MEDIA_LAYOUT.rowHeight;
const CARD_ROW = CARD_LAYOUT.rowHeight;
const COLUMNS = MEDIA_LAYOUT.columns;

function params(sent: Sent): URLSearchParams {
  return new URLSearchParams(sent.path.split("?")[1] ?? "");
}

interface SiteOptions {
  /** the posts there are, or a function to change it between requests */
  total?: number | (() => number);
  cards?: boolean;
  /** answer this request for posts with an error */
  fails?: (offset: number, sent: Sent) => boolean;
  tags?: (query: string) => string[] | Promise<string[]>;
  /** answer this request for posts only once the promise is settled */
  hold?: (offset: number) => Promise<void> | null;
  /** whether the posts asked for from this offset on are cards (the odd ones) */
  cardsFrom?: number;
}

/** A site with `total` posts; with cards, each odd one is a card. */
function library({
  total: totalNow = 1000,
  cards = true,
  fails,
  tags,
  hold,
  cardsFrom = 0,
}: SiteOptions = {}) {
  return fakeSite({
    "GET /info": { body: cards ? INFO : { ...INFO, modules: [] } },
    "GET /posts": async (sent: Sent) => {
      const asked = params(sent);
      const offset = Number(asked.get("offset") ?? 0);
      await hold?.(offset);
      const total = typeof totalNow === "function" ? totalNow() : totalNow;
      const limit = Number(asked.get("limit") ?? 100);
      if (fails?.(offset, sent)) {
        return {
          status: 503,
          body: { name: "HttpError", title: "Busy", description: "Try later." },
        };
      }
      const withCard = (asked.get("fields") ?? "").split(",").includes("card");
      const results = [];
      for (let i = offset; i < Math.min(total, offset + limit); i++) {
        results.push({
          id: i + 1,
          type: "image",
          thumbnailUrl: `data/generated-thumbnails/${i + 1}.jpg`,
          ...(withCard
            ? {
                card:
                  i % 2 && i >= cardsFrom
                    ? {
                        name: `Card ${i + 1}`,
                        creator: "ashwyn",
                        spec: "v2",
                        format: "png",
                        greetingCount: 3,
                        lorebookEntryCount: 42,
                      }
                    : null,
              }
            : {}),
        });
      }
      return {
        body: { query: asked.get("query") ?? "", offset, limit, total, results },
      };
    },
    "GET /post/251": {
      body: {
        id: 251,
        kind: "media",
        type: "image",
        safety: "safe",
        tags: [],
        card: null,
      },
    },
    "GET /post/251/around": { body: { prev: null, next: null } },
    "GET /tag-categories": { body: { results: [] } },
    "GET /tags": async (sent: Sent) => {
      const query = params(sent).get("query") ?? "";
      const names = (await tags?.(query)) ?? [];
      return {
        body: {
          query,
          offset: 0,
          limit: 10,
          total: names.length,
          results: names.map((name, i) => ({
            names: [name],
            category: "default",
            usages: 100 - i,
          })),
        },
      };
    },
  } as never);
}

// the list requests the app kept: not aborted ones, and not the tag menu's own request
const postRequests = (sent: Sent[]) =>
  sent.filter(
    (one) =>
      one.method === "GET" &&
      one.path.startsWith("/posts?") &&
      !one.aborted &&
      params(one).get("fields") !== "id,tags,nsfw",
  );

const offsetsAsked = (sent: Sent[]) =>
  postRequests(sent).map((one) => Number(params(one).get("offset")));

const LIST_ROUTES = new Set(["/library", "/cards", "/lorebooks", "/posts"]);

/** The list's search as its route reads it from the URL. */
function search(view: ReturnType<typeof renderApp>) {
  const match = view.router.state.matches.find((one) => LIST_ROUTES.has(one.routeId));
  return (match?.search ?? {}) as { q?: string; at?: number };
}

/** Where the tiles lead, without the search they carry. */
const paths = () => tiles().map((tile) => tile.getAttribute("href")?.split("?")[0]);

function tiles() {
  return within(screen.getByRole("region", { name: "Results" }))
    .queryAllByRole("link")
    .filter((link) => link.getAttribute("href")?.startsWith("/posts/"));
}

async function scrollTo(top: number) {
  await act(async () => {
    window.scrollTo({ top });
  });
}

function pageMode(size: 50 | 100) {
  localStorage.setItem("sardonyx.perPage", String(size));
}

describe("the library", () => {
  it("is in the header, at /library", async () => {
    library();
    const view = renderApp("/");
    const user = userEvent.setup();
    await user.click(
      within(await screen.findByRole("navigation", { name: "Main" })).getByRole(
        "link",
        {
          name: "Library",
        },
      ),
    );
    await waitFor(() => expect(view.router.state.location.pathname).toBe("/library"));
    expect(await screen.findByRole("search")).toBeInTheDocument();
  });

  it("asks only for what a tile shows, the card where there are cards", async () => {
    const sent = library();
    renderApp("/library");
    await waitFor(() => expect(postRequests(sent)).toHaveLength(1));
    expect(params(postRequests(sent)[0] as Sent).get("fields")).toBe(
      "id,kind,type,thumbnailUrl,nsfw,card,lorebook",
    );
  });

  it("on a site without cards: no card filters and no card field, Library filters still work", async () => {
    const sent = library({ cards: false });
    renderApp("/library");
    await waitFor(() => expect(tiles().length).toBeGreaterThan(0));
    expect(params(postRequests(sent)[0] as Sent).get("fields")).toBe(
      "id,kind,type,thumbnailUrl,nsfw",
    );
    expect(screen.queryByRole("complementary", { name: "Card filters" })).toBeNull();
    expect(
      screen.getByRole("complementary", { name: "Library filters" }),
    ).toBeInTheDocument();
    // a tile in Library: no caption and no image badge; accessible name is its post number
    expect(tiles()[0]).toHaveAccessibleName("Post 1");
    expect(tiles()[0]).not.toHaveTextContent("IMAGE");
  });

  it("shows a card's summary on its tile, and the post without one", async () => {
    library({ total: 4 });
    renderApp("/cards");
    await waitFor(() => expect(tiles()).toHaveLength(4));
    const [plain, card] = tiles();
    expect(plain).toHaveTextContent("Post 1");
    expect(plain).toHaveAttribute("href", "/posts/1?pos=0");
    expect(card).toHaveTextContent("Card 2");
    expect(card).toHaveTextContent("ashwyn");
    expect(card).not.toHaveTextContent("greetings");
    expect(card).not.toHaveTextContent("lorebook");
    expect(card).not.toHaveTextContent("PNG");
    const picture = card?.querySelector("img");
    expect(picture).toHaveAttribute("loading", "lazy");
    expect(picture?.getAttribute("src")).toBe(
      new URL("/data/generated-thumbnails/2.jpg", document.baseURI).href,
    );
  });

  it("shows card avatar thumbnails on Cards and a table on Lorebooks", async () => {
    fakeSite({
      "GET /info": { body: { ...INFO, modules: ["cards"], nsfwHidesNames: true } },
      "GET /tag-categories": { body: { results: [] } },
      "GET /posts": (sent: Sent) => {
        const query = params(sent).get("query") ?? "";
        if (query.includes("kind:lorebook")) {
          return {
            body: {
              query,
              offset: 0,
              limit: 100,
              total: 3,
              results: [
                {
                  id: 11,
                  kind: "lorebook",
                  type: null,
                  thumbnailUrl: null,
                  nsfw: false,
                  card: null,
                  lorebook: { name: "World Atlas", entryCount: 14 },
                  tags: [{ names: ["atlas"], category: "default", usages: 3 }],
                  creationTime: "2026-12-01T10:00:00Z",
                  lastEditTime: "2026-12-15T10:00:00Z",
                },
                {
                  id: 12,
                  kind: "lorebook",
                  type: null,
                  thumbnailUrl: null,
                  nsfw: false,
                  card: null,
                  lorebook: { name: "", entryCount: 0 },
                  tags: [],
                  creationTime: "2026-12-02T10:00:00Z",
                  lastEditTime: null,
                },
                {
                  id: 13,
                  kind: "lorebook",
                  type: null,
                  thumbnailUrl: null,
                  nsfw: true,
                  card: null,
                  lorebook: { name: "Secret Book", entryCount: 7 },
                  tags: [],
                  creationTime: "2026-12-03T10:00:00Z",
                  lastEditTime: null,
                },
              ],
            },
          };
        }
        return {
          body: {
            query,
            offset: 0,
            limit: 100,
            total: 1,
            results: [
              {
                id: 10,
                kind: "card",
                type: null,
                thumbnailUrl: null,
                nsfw: false,
                card: {
                  name: "Fileless Hero",
                  creator: "ashwyn",
                  spec: "v3",
                  format: null,
                  avatar: {
                    id: 99,
                    thumbnailUrl: "data/generated-thumbnails/99.jpg",
                    contentUrl: "data/posts/99.png",
                    mimeType: "image/png",
                  },
                  greetingCount: 1,
                  lorebookEntryCount: 0,
                },
                lorebook: null,
              },
            ],
          },
        };
      },
    });
    const cardsView = renderApp("/cards");
    await waitFor(() => expect(tiles()).toHaveLength(1));
    const [fileless] = tiles();
    expect(fileless).not.toHaveTextContent("CARD");
    expect(fileless).toHaveTextContent("Fileless Hero");
    expect(fileless?.querySelector("img")?.getAttribute("src")).toBe(
      new URL("/data/generated-thumbnails/99.jpg", document.baseURI).href,
    );
    cardsView.unmount();

    renderApp("/lorebooks");
    await waitFor(() => expect(tiles()).toHaveLength(3));
    const rows = within(screen.getByRole("table")).getAllByRole("row").slice(1);
    expect(rows[0]).toHaveTextContent("World Atlas");
    expect(rows[0]).toHaveTextContent("14");
    expect(rows[0]).not.toHaveTextContent("LOREBOOK");
    expect(rows[1]).toHaveTextContent("Unnamed lorebook");
    expect(rows[1]).toHaveTextContent("0");
    expect(rows[2]).toHaveTextContent("NSFW lorebook");
    expect(rows[2]).not.toHaveTextContent("Secret Book");
  });

  it("says so when nothing is found, with the query", async () => {
    library({ total: 0 });
    renderApp("/library?q=nothing");
    expect(await screen.findByText(/Nothing found for/)).toHaveTextContent(
      "Nothing found for nothing.",
    );
  });

  it("reads an at that is not a whole number above 0 as the start", async () => {
    for (const at of ["-5", "abc", "1.5"]) {
      const sent = library();
      const view = renderApp(`/library?at=${at}`);
      await waitFor(() => expect(postRequests(sent)).toHaveLength(1));
      expect(offsetsAsked(sent)).toEqual([0]);
      expect(search(view).at).toBeUndefined();
      view.unmount();
    }
  });

  it("makes a new search a new page of history, and back goes to the one before", async () => {
    pageMode(50);
    library();
    const view = renderApp("/library?q=sea&at=100");
    const user = userEvent.setup();
    const box = await screen.findByRole("combobox", { name: "Search query" });
    expect(box).toHaveValue("sea");
    await user.clear(box);
    await user.type(box, "coast{Enter}");
    await waitFor(() => expect(search(view)).toEqual({ q: "coast" }));
    act(() => view.router.history.back());
    await waitFor(() => expect(search(view)).toEqual({ q: "sea", at: 100 }));
    expect(box).toHaveValue("sea");
  });
});

describe("the per page setting", () => {
  it("is auto load unless this browser chose otherwise", async () => {
    const sent = library();
    renderApp("/library");
    await waitFor(() => expect(postRequests(sent)).toHaveLength(1));
    expect(params(postRequests(sent)[0] as Sent).get("limit")).toBe("100");
    expect(screen.getByLabelText("Per page")).toHaveValue("auto");
  });

  it("is kept per browser", async () => {
    library();
    const view = renderApp("/library");
    const user = userEvent.setup();
    await user.selectOptions(await screen.findByLabelText("Per page"), "50");
    expect(localStorage.getItem("sardonyx.perPage")).toBe("50");
    view.unmount();

    const sent = library();
    renderApp("/library");
    await waitFor(() => expect(postRequests(sent)).toHaveLength(1));
    expect(params(postRequests(sent)[0] as Sent).get("limit")).toBe("50");
  });

  it("falls back to auto load when storage is blocked", async () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("Blocked", "SecurityError");
    });
    const sent = library();
    renderApp("/library");
    await waitFor(() => expect(postRequests(sent)).toHaveLength(1));
    expect(params(postRequests(sent)[0] as Sent).get("limit")).toBe("100");
  });

  it("keeps the place when the mode changes", async () => {
    pageMode(50);
    const sent = library();
    const view = renderApp("/library?at=150");
    const user = userEvent.setup();
    await waitFor(() => expect(tiles().length).toBe(50));
    // to auto load: at stays, and the list opens there
    await user.selectOptions(screen.getByLabelText("Per page"), "auto");
    await waitFor(() => expect(offsetsAsked(sent).at(-1)).toBe(100));
    await waitFor(() => expect(window.scrollY).toBeCloseTo((150 / COLUMNS) * ROW, 0));
    expect(search(view).at).toBe(150);
    // to pages of 100: the page that holds it
    await user.selectOptions(screen.getByLabelText("Per page"), "100");
    await waitFor(() => expect(search(view).at).toBe(100));
    expect(offsetsAsked(sent).at(-1)).toBe(100);
  });
});

describe("the results bar", () => {
  it.each(["auto", "50"])(
    "keeps the focus on Sort when an order is chosen, per page %s",
    async (perPage) => {
      localStorage.setItem("sardonyx.perPage", perPage);
      library();
      const view = renderApp("/library");
      await screen.findByText("1000");
      const sort = screen.getByLabelText("Sort");
      await userEvent.setup().selectOptions(sort, "sort:edit-date");
      await waitFor(() => expect(search(view).q).toBe("sort:edit-date"));
      await screen.findByText("1000");
      expect(screen.getByLabelText("Sort")).toBe(sort);
      expect(sort).toHaveFocus();
    },
  );
});

describe("page mode", () => {
  it("asks for a page of the chosen size, from the page that holds at", async () => {
    pageMode(50);
    const sent = library();
    const view = renderApp("/library?at=120");
    await waitFor(() => expect(tiles()).toHaveLength(50));
    const [asked] = postRequests(sent);
    expect(params(asked as Sent).get("offset")).toBe("100");
    expect(params(asked as Sent).get("limit")).toBe("50");
    // the URL says which page it is
    expect(search(view).at).toBe(100);
    // the link carries the search, the page and the post's position
    expect(tiles()[0]).toHaveAttribute("href", "/posts/101?at=100&pos=100");
  });

  it("pages with a history entry each, from the top, and back returns", async () => {
    pageMode(100);
    const sent = library({ total: 1000 });
    const view = renderApp("/library?at=300");
    const user = userEvent.setup();
    const pages = await screen.findByRole("navigation", { name: "Pages" });
    // numbered around the current one, and first, previous, next, last
    expect(within(pages).getByRole("link", { name: "Page 4" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    for (const name of ["Page 2", "Page 6", "First page", "Last page"]) {
      expect(within(pages).getByRole("link", { name })).toBeInTheDocument();
    }
    expect(within(pages).queryByRole("link", { name: "Page 7" })).toBeNull();

    await scrollTo(900);
    await user.click(within(pages).getByRole("link", { name: "Next page" }));
    await waitFor(() => expect(search(view).at).toBe(400));
    await waitFor(() => expect(offsetsAsked(sent).at(-1)).toBe(400));
    await waitFor(() => expect(window.scrollY).toBe(0));

    await user.click(screen.getByRole("link", { name: "Last page" }));
    await waitFor(() => expect(search(view).at).toBe(900));

    act(() => view.router.history.back());
    await waitFor(() => expect(search(view).at).toBe(400));
    act(() => view.router.history.back());
    await waitFor(() => expect(search(view).at).toBe(300));
  });

  it("shows a page past the end as such, with a way to the first", async () => {
    pageMode(50);
    library({ total: 120 });
    const view = renderApp("/library?q=sea&at=5000");
    const user = userEvent.setup();
    expect(
      await screen.findByText("This page is past the end of the results."),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("link", { name: "Go to the first page" }));
    await waitFor(() => expect(search(view)).toEqual({ q: "sea" }));
    await waitFor(() => expect(tiles()).toHaveLength(50));
  });

  it("shows a failure, and asks again", async () => {
    pageMode(50);
    let failing = true;
    library({ fails: () => failing });
    renderApp("/library");
    const user = userEvent.setup();
    expect(await screen.findByRole("alert")).toHaveTextContent("Try later.");
    failing = false;
    await user.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(tiles()).toHaveLength(50));
  });
});

describe("auto load", () => {
  it("loads batches of 100 as they are scrolled to, drawing only the rows in view", async () => {
    const sent = library({ total: 1000 });
    renderApp("/library");
    await waitFor(() => expect(tiles().length).toBeGreaterThan(0));
    // the batch in view, then one ahead
    await waitFor(() => expect(offsetsAsked(sent)).toEqual([0, 100]));
    // two rows fill the 768 px window, two more are drawn ahead: 8 of 100
    expect(tiles()).toHaveLength(4 * COLUMNS);
    expect(screen.getByText("1 of 1000")).toBeInTheDocument();

    const rowAt100 = 100 / COLUMNS;
    await scrollTo(rowAt100 * ROW);
    await waitFor(() => expect(offsetsAsked(sent)).toEqual([0, 100, 200]));
    await waitFor(() => expect(paths()).toContain("/posts/101"));
    expect(tiles().length).toBeLessThanOrEqual(7 * COLUMNS);
    expect(screen.getByText(`${rowAt100 * COLUMNS + 1} of 1000`)).toBeInTheDocument();
  });

  it("opens at `at`: that batch first, scrolled to; earlier ones when scrolled up to", async () => {
    const sent = library({ total: 1000 });
    renderApp("/library?at=250");
    await waitFor(() => expect(window.scrollY).toBeCloseTo((250 / COLUMNS) * ROW, 0));
    expect(offsetsAsked(sent)[0]).toBe(200);
    await waitFor(() => expect(paths()).toContain("/posts/251"));
    // then one batch each way, and nothing before the list got there
    await waitFor(() => expect(offsetsAsked(sent)).toEqual([200, 100, 300]));

    await scrollTo(0);
    await waitFor(() => expect(offsetsAsked(sent)).toEqual([200, 100, 300, 0]));
  });

  it("jumps: a drag to far down asks for the batches there, not those between", async () => {
    const sent = library({ total: 10_000 });
    renderApp("/library");
    await waitFor(() => expect(offsetsAsked(sent)).toEqual([0, 100]));

    // the row of result 9,001, at once, as a dragged scrollbar does
    await scrollTo((9000 / COLUMNS) * ROW);
    await waitFor(() => expect(paths()).toContain("/posts/9001"));
    expect(screen.getByText("9001 of 10000")).toBeInTheDocument();
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(offsetsAsked(sent)).toEqual([0, 100, 8900, 9000, 9100]);
  });

  it("shows the rows of a batch not here yet as placeholders", async () => {
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    library({ total: 10_000, hold: (offset) => (offset === 5000 ? held : null) });
    renderApp("/library");
    await waitFor(() => expect(tiles().length).toBeGreaterThan(0));

    await scrollTo((5000 / COLUMNS) * ROW);
    await waitFor(() => expect(screen.getByText("5001 of 10000")).toBeInTheDocument());
    await new Promise((resolve) => setTimeout(resolve, 300));
    const hrefs = paths;
    expect(hrefs()).not.toContain("/posts/5001");
    expect(document.querySelectorAll("[data-placeholder]").length).toBeGreaterThan(0);
    await act(async () => release());
    await waitFor(() => expect(hrefs()).toContain("/posts/5001"));
  });

  it("takes the total of the newest answer, and resizes the list", async () => {
    let total = 1000;
    const sent = library({ total: () => total });
    renderApp("/library");
    await waitFor(() => expect(screen.getByText("1 of 1000")).toBeInTheDocument());
    await waitFor(() => expect(offsetsAsked(sent)).toEqual([0, 100]));
    // posts were added meanwhile: the next batch says so
    total = 1500;
    const rowAt100 = 100 / COLUMNS;
    await scrollTo(rowAt100 * ROW);
    await waitFor(() => expect(offsetsAsked(sent)).toContain(200));
    await waitFor(() =>
      expect(screen.getByText(`${rowAt100 * COLUMNS + 1} of 1500`)).toBeInTheDocument(),
    );
    expect(Number.parseFloat(screen.getByTestId("auto-list").style.height)).toBeCloseTo(
      (1500 / COLUMNS) * ROW,
      0,
    );
  });

  it("writes the place into the URL without a history entry", async () => {
    library({ total: 1000 });
    const view = renderApp("/");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("link", { name: "Library" }));
    await waitFor(() => expect(tiles().length).toBeGreaterThan(0));

    await scrollTo(10 * ROW);
    await waitFor(() => expect(search(view).at).toBe(10 * COLUMNS));
    await scrollTo(12 * ROW);
    await waitFor(() => expect(search(view).at).toBe(12 * COLUMNS));
    // back leaves the library: scrolling made no entries of its own
    act(() => view.router.history.back());
    await waitFor(() => expect(view.router.state.location.pathname).toBe("/"));
  });

  it("keeps the loaded rows when a batch fails, and asks for it again", async () => {
    let failing = true;
    const sent = library({ total: 1000, fails: (offset) => offset === 100 && failing });
    renderApp("/library");
    const user = userEvent.setup();
    await waitFor(() => expect(tiles().length).toBeGreaterThan(0));

    // asked ahead and failed, but not in the window: nothing to say yet
    await waitFor(() => expect(offsetsAsked(sent)).toEqual([0, 100]));
    expect(screen.queryByRole("alert")).toBeNull();
    // the failed batch is in the window from here on (an alert only then)
    const rowAt98 = 98 / COLUMNS;
    await scrollTo(rowAt98 * ROW);
    expect(await screen.findByRole("alert")).toHaveTextContent("Try later.");
    const hrefs = paths;
    // the rows of the first batch are still there
    expect(hrefs()).toContain("/posts/99");
    expect(hrefs()).not.toContain("/posts/101");

    failing = false;
    await user.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(hrefs()).toContain("/posts/101"));
    expect(hrefs()).toContain("/posts/99");
    // asked again, once; the rest as scrolled to
    expect(offsetsAsked(sent).filter((offset) => offset === 100)).toHaveLength(2);
    await waitFor(() =>
      expect([...new Set(offsetsAsked(sent))].sort((x, y) => x - y)).toEqual([
        0, 100, 200,
      ]),
    );
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("goes back to the top", async () => {
    library({ total: 1000 });
    renderApp("/library?at=500");
    const user = userEvent.setup();
    await waitFor(() => expect(window.scrollY).toBeGreaterThan(0));
    await user.click(screen.getByRole("button", { name: "Back to top" }));
    await waitFor(() => expect(window.scrollY).toBe(0));
  });

  it("comes back to the same place from a post", async () => {
    library({ total: 1000 });
    const view = renderApp("/library?at=250");
    const user = userEvent.setup();
    await waitFor(() => expect(paths()).toContain("/posts/251"));
    const tile = tiles().find(
      (one) => one.getAttribute("href") === "/posts/251?at=250&pos=250",
    );
    await user.click(tile as HTMLElement);
    expect(
      await screen.findByRole("heading", { name: "Post 251" }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("link", { name: "Back to Library" }));
    await waitFor(() => expect(view.router.state.location.pathname).toBe("/library"));
    await waitFor(() => expect(search(view).at).toBe(250));
    await waitFor(() => expect(window.scrollY).toBeCloseTo((250 / COLUMNS) * ROW, 0));
  });
});

// the tags the site has for a completion query
const tagsFor = (query: string) =>
  query.startsWith("co*") ? ["coastal", "cozy", "cobalt"] : ["nsfw"];

describe("tag completion", () => {
  async function typeInto(text: string) {
    const user = userEvent.setup();
    const box = await screen.findByRole("combobox", { name: "Search query" });
    await user.type(box, text);
    return { user, box };
  }

  it("asks for the most used tags that start with the token, with the fields shown", async () => {
    const sent = library({ tags: tagsFor });
    renderApp("/library");
    await typeInto("sea co");
    const listbox = await screen.findByRole("listbox", { name: "Tags" });
    expect(
      within(listbox)
        .getAllByRole("option")
        .map((one) => one.textContent),
    ).toEqual(["coastaldefault100", "cozydefault99", "cobaltdefault98"]);
    const asked = sent.filter((one) => one.path.startsWith("/tags?") && !one.aborted);
    // the debounce: one request for what was typed last
    expect(asked).toHaveLength(1);
    expect(params(asked[0] as Sent).get("query")).toBe("co* sort:usages");
    expect(params(asked[0] as Sent).get("limit")).toBe("10");
    expect(params(asked[0] as Sent).get("fields")).toBe("names,category,usages");
  });

  it("takes a tag with the keys, replacing only that token", async () => {
    library({ tags: tagsFor });
    const view = renderApp("/library");
    const { user, box } = await typeInto("sea co");
    await screen.findByRole("listbox", { name: "Tags" });
    await user.keyboard("{ArrowDown}{ArrowDown}");
    expect(box).toHaveAttribute(
      "aria-activedescendant",
      screen.getAllByRole("option")[1]?.id,
    );
    await user.keyboard("{Enter}");
    expect(box).toHaveValue("sea cozy ");
    expect(screen.queryByRole("listbox", { name: "Tags" })).toBeNull();
    // taking a tag is not searching
    expect(search(view).q).toBeUndefined();

    // Tab takes too, in the middle of the text, and keeps a negation
    await user.clear(box);
    await user.type(box, "-ns sort:id");
    await user.keyboard("{ArrowLeft>8}");
    await user.type(box, "f", { initialSelectionStart: 3, initialSelectionEnd: 3 });
    await screen.findByRole("listbox", { name: "Tags" });
    await user.keyboard("{ArrowDown}{Tab}");
    expect(box).toHaveValue("-nsfw sort:id");
  });

  it("takes a tag with the mouse, and closes with Escape", async () => {
    library({ tags: tagsFor });
    renderApp("/library");
    const { user, box } = await typeInto("co");
    await user.click(await screen.findByRole("option", { name: /cobalt/ }));
    expect(box).toHaveValue("cobalt ");
    await user.type(box, "co");
    await screen.findByRole("listbox", { name: "Tags" });
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("listbox", { name: "Tags" })).toBeNull();
    expect(box).toHaveValue("cobalt co");
  });

  it("leaves named tokens alone", async () => {
    const sent = library({ tags: tagsFor });
    renderApp("/library");
    await typeInto("sort:co");
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(sent.filter((one) => one.path.startsWith("/tags?"))).toEqual([]);
  });

  it("does not show the answer for a token as it was before", async () => {
    let slow: (names: string[]) => void = () => {};
    const sent = library({
      tags: (query) =>
        query.startsWith("co*")
          ? new Promise<string[]>((resolve) => {
              slow = resolve;
            })
          : ["coastal"],
    });
    renderApp("/library");
    const { user } = await typeInto("co");
    await waitFor(() =>
      expect(
        sent.filter((one) => one.path.startsWith("/tags?") && !one.aborted),
      ).toHaveLength(1),
    );
    await user.type(screen.getByRole("combobox", { name: "Search query" }), "a");
    expect(await screen.findByRole("option", { name: /coastal/ })).toBeInTheDocument();
    // the answer for "co" comes late, and is not shown
    act(() => slow(["cobalt"]));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByRole("option", { name: /cobalt/ })).toBeNull();
  });
});

describe("card filters", () => {
  it("fold away behind a button below md, which counts them", async () => {
    library();
    renderApp(`/cards?q=${encodeURIComponent("sea card-spec:v2 card-greetings:2..4")}`);
    const user = userEvent.setup();
    const panel = await screen.findByRole("complementary", { name: "Card filters" });
    const sidebar = panel.parentElement as HTMLElement;
    // one set and one custom: both filter
    const button = screen.getByRole("button", { name: "Filters and tags (2)" });
    expect(button).toHaveAttribute("aria-controls", sidebar.id);
    expect(button).toHaveAttribute("aria-expanded", "false");
    // hidden by the stylesheet below md, a side panel from md on
    expect(sidebar).toHaveClass("max-md:hidden");
    expect(button).toHaveClass("md:hidden");

    await user.click(button);
    expect(button).toHaveAttribute("aria-expanded", "true");
    expect(sidebar).not.toHaveClass("max-md:hidden");
    await user.click(button);
    expect(sidebar).toHaveClass("max-md:hidden");
  });

  it("are counted as typed, and the button says none when there are none", async () => {
    library();
    renderApp("/cards?q=sea");
    const user = userEvent.setup();
    expect(
      await screen.findByRole("button", { name: "Filters and tags" }),
    ).toBeInTheDocument();
    await user.type(
      screen.getByRole("combobox", { name: "Search query" }),
      " card-format:png",
    );
    expect(
      screen.getByRole("button", { name: "Filters and tags (1)" }),
    ).toBeInTheDocument();
  });

  it("are read from the query text, custom where they cannot show it", async () => {
    library();
    renderApp(
      `/cards?q=${encodeURIComponent("sea card-spec:v2,v3 card-greetings:2..4 card-lorebook:yes")}`,
    );
    const panel = await screen.findByRole("complementary", { name: "Card filters" });
    expect(within(panel).getByRole("checkbox", { name: "V2" })).toBeChecked();
    expect(within(panel).getByRole("checkbox", { name: "V1" })).not.toBeChecked();
    expect(within(panel).getByLabelText("Lorebook")).toHaveValue("yes");
    const greetings = within(panel).getByLabelText("Greetings");
    expect(greetings).toHaveValue(null);
    expect(greetings.closest("div")).toHaveTextContent("custom");
    // the old Kind control is gone
    expect(within(panel).queryByRole("group", { name: /^Kind/ })).toBeNull();
  });

  it("write into the query text, as a new search from the start", async () => {
    library();
    const view = renderApp(`/cards?q=${encodeURIComponent("sea  -nsfw")}&at=300`);
    const user = userEvent.setup();
    const panel = await screen.findByRole("complementary", { name: "Card filters" });
    await user.click(within(panel).getByRole("checkbox", { name: "CHARX" }));
    await waitFor(() =>
      expect(search(view)).toEqual({ q: "sea  -nsfw card-format:charx" }),
    );
    expect(screen.getByRole("combobox", { name: "Search query" })).toHaveValue(
      "sea  -nsfw card-format:charx",
    );

    await user.type(within(panel).getByLabelText("Creator"), "Ann Marie{Enter}");
    await waitFor(() =>
      expect(search(view).q).toBe(
        "sea  -nsfw card-format:charx card-creator:Ann*Marie",
      ),
    );
    await user.selectOptions(within(panel).getByLabelText("Lorebook"), "no");
    await waitFor(() => expect(search(view).q).toMatch(/card-lorebook:no$/));
    const greetings = within(panel).getByLabelText("Greetings");
    await user.type(greetings, "2");
    fireEvent.blur(greetings);
    await waitFor(() => expect(search(view).q).toMatch(/card-greetings:2\.\.$/));

    // and one taken back off: only its token goes
    await user.click(within(panel).getByRole("checkbox", { name: "CHARX" }));
    await waitFor(() =>
      expect(search(view).q).toBe(
        "sea  -nsfw card-creator:Ann*Marie card-lorebook:no card-greetings:2..",
      ),
    );
  });

  it("show in Cards only, not in Library or Lorebooks", async () => {
    library();
    const lib = renderApp("/library");
    await screen.findByRole("search");
    expect(screen.queryByRole("complementary", { name: "Card filters" })).toBeNull();
    expect(
      screen.getByRole("complementary", { name: "Library filters" }),
    ).toBeInTheDocument();
    lib.unmount();

    library();
    renderApp("/lorebooks");
    await screen.findByRole("search");
    expect(screen.queryByRole("complementary", { name: "Card filters" })).toBeNull();
    expect(screen.queryByRole("complementary", { name: "Library filters" })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Filters/ })).toBeNull();
  });
});

describe("sections", () => {
  it("each section sends its own kind: token and hides it from the input, URL and empty message", async () => {
    for (const [path, heading, expectedKind] of [
      ["/library", "Library", "media"],
      ["/cards", "Cards", "card"],
      ["/lorebooks", "Lorebooks", "lorebook"],
    ] as const) {
      const sent = library({ total: 0 });
      const view = renderApp(`${path}?q=sea`);
      expect(await screen.findByText(/Nothing found for/)).toHaveTextContent(
        "Nothing found for sea.",
      );
      expect(
        screen.getByRole("heading", { name: heading, level: 1 }),
      ).toBeInTheDocument();
      expect(screen.getByRole("combobox", { name: "Search query" })).toHaveValue("sea");
      expect(search(view)).toEqual({ q: "sea" });
      expect(params(postRequests(sent)[0] as Sent).get("query")).toBe(
        `sea kind:${expectedKind}`,
      );
      view.unmount();
    }
  });

  it("sends no kind: token in Library when cards is off or GET /info fails", async () => {
    const offSent = library({ cards: false, total: 1 });
    const offView = renderApp("/library?q=sea");
    await waitFor(() => expect(postRequests(offSent)).toHaveLength(1));
    expect(params(postRequests(offSent)[0] as Sent).get("query")).toBe("sea");
    offView.unmount();

    const failSent = fakeSite({
      "GET /info": {
        status: 503,
        body: { name: "HttpError", title: "Busy", description: "Later." },
      },
      "GET /posts": {
        body: { query: "sea", offset: 0, limit: 100, total: 0, results: [] },
      },
    });
    renderApp("/library?q=sea");
    await waitFor(() => expect(postRequests(failSent)).toHaveLength(1));
    expect(params(postRequests(failSent)[0] as Sent).get("query")).toBe("sea");
  });

  it("shows Not found on /cards and /lorebooks when cards is off", async () => {
    for (const path of ["/cards", "/lorebooks"]) {
      const sent = library({ cards: false });
      const view = renderApp(path);
      expect(
        await screen.findByRole("heading", { name: "Not found" }),
      ).toBeInTheDocument();
      expect(postRequests(sent)).toEqual([]);
      view.unmount();
    }
  });

  it("draws nothing and asks for no posts on /cards and /lorebooks while GET /info is pending, and shows Try again on failure", async () => {
    let fail = true;
    let release = () => {};
    const holdInfo = new Promise<void>((resolve) => {
      release = resolve;
    });
    const sent = fakeSite({
      "GET /info": async () => {
        await holdInfo;
        return fail
          ? {
              status: 503,
              body: { name: "HttpError", title: "Busy", description: "Down." },
            }
          : { body: INFO };
      },
      "GET /posts": {
        body: { query: "kind:card", offset: 0, limit: 100, total: 0, results: [] },
      },
    });
    renderApp("/cards");
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(screen.queryByRole("search")).toBeNull();
    expect(screen.queryByRole("heading", { name: "Not found" })).toBeNull();
    expect(postRequests(sent)).toEqual([]);

    release();
    expect(await screen.findByRole("alert")).toHaveTextContent("Down.");
    expect(postRequests(sent)).toEqual([]);

    fail = false;
    await userEvent.setup().click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("search")).toBeInTheDocument();
    await waitFor(() => expect(postRequests(sent).length).toBeGreaterThanOrEqual(1));
  });

  it("shows Same search in links when q is non-empty and >1 section, including on zero results", async () => {
    const sent = library({ total: 0 });
    renderApp("/cards?q=sea&at=50");
    const same = await screen.findByRole("navigation", { name: "Same search in" });
    const links = within(same).getAllByRole("link");
    expect(links.map((one) => [one.textContent, one.getAttribute("href")])).toEqual([
      ["Library", "/library?q=sea"],
      ["Lorebooks", "/lorebooks?q=sea"],
    ]);
    // no extra requests for the other sections
    expect(postRequests(sent)).toHaveLength(1);
  });

  it("hides Same search in when q is empty or cards is off", async () => {
    library({ total: 1 });
    const emptyView = renderApp("/cards");
    await waitFor(() => expect(tiles()).toHaveLength(1));
    expect(screen.queryByRole("navigation", { name: "Same search in" })).toBeNull();
    emptyView.unmount();

    library({ cards: false, total: 1 });
    renderApp("/library?q=sea");
    await waitFor(() => expect(tiles()).toHaveLength(1));
    expect(screen.queryByRole("navigation", { name: "Same search in" })).toBeNull();
  });

  it("redirects to another section when submitting a single positive kind: token, and leaves others as typed", async () => {
    const sent = library({ total: 1 });
    const view = renderApp("/library");
    const user = userEvent.setup();
    const box = await screen.findByRole("combobox", { name: "Search query" });

    await user.type(box, "sea kind:lorebook{Enter}");
    await waitFor(() => expect(view.router.state.location.pathname).toBe("/lorebooks"));
    expect(search(view)).toEqual({ q: "sea" });
    await waitFor(() =>
      expect(params(postRequests(sent).at(-1) as Sent).get("query")).toBe(
        "sea kind:lorebook",
      ),
    );

    // negated or multi-value kind: stays in text and is sent as typed
    const nextBox = screen.getByRole("combobox", { name: "Search query" });
    await user.clear(nextBox);
    await user.type(nextBox, "-kind:media{Enter}");
    await waitFor(() => expect(search(view)).toEqual({ q: "-kind:media" }));
    expect(view.router.state.location.pathname).toBe("/lorebooks");
    await waitFor(() =>
      expect(params(postRequests(sent).at(-1) as Sent).get("query")).toBe(
        "-kind:media kind:lorebook",
      ),
    );
  });

  it("carries over no draft text or open filter panel when switching sections", async () => {
    library({ total: 4 });
    const view = renderApp("/cards");
    const user = userEvent.setup();
    const box = await screen.findByRole("combobox", { name: "Search query" });
    await user.type(box, "unsent draft");
    await user.click(screen.getByRole("button", { name: "Filters and tags" }));
    expect(screen.getByRole("button", { name: "Filters and tags" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );

    await user.click(
      within(screen.getByRole("navigation", { name: "Main" })).getByRole("link", {
        name: "Library",
      }),
    );
    await waitFor(() => expect(view.router.state.location.pathname).toBe("/library"));
    expect(screen.getByRole("combobox", { name: "Search query" })).toHaveValue("");

    await user.click(
      within(screen.getByRole("navigation", { name: "Main" })).getByRole("link", {
        name: "Cards",
      }),
    );
    await waitFor(() => expect(view.router.state.location.pathname).toBe("/cards"));
    expect(screen.getByRole("combobox", { name: "Search query" })).toHaveValue("");
    expect(screen.getByRole("button", { name: "Filters and tags" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
  });

  it("keeps /cards and /library intact with their kind: filter when a background GET /info refresh fails", async () => {
    for (const [path, expectedKind, hasFilters] of [
      ["/cards?q=sea", "card", true],
      ["/library?q=sea", "media", false],
    ] as const) {
      let infoFailing = false;
      const sent = fakeSite({
        "GET /info": () =>
          infoFailing
            ? {
                status: 503,
                body: { name: "HttpError", title: "Busy", description: "Restarting." },
              }
            : { body: INFO },
        "GET /posts": (req: Sent) => ({
          body: {
            query: params(req).get("query") ?? "",
            offset: 0,
            limit: 100,
            total: 2,
            results: [
              {
                id: 1,
                kind: expectedKind,
                type: "image",
                thumbnailUrl: "data/generated-thumbnails/1.jpg",
                nsfw: false,
                card:
                  expectedKind === "card"
                    ? {
                        name: "Card 1",
                        creator: "ashwyn",
                        spec: "v2",
                        format: "png",
                        greetingCount: 1,
                        lorebookEntryCount: 0,
                      }
                    : null,
                lorebook: null,
              },
              {
                id: 2,
                kind: expectedKind,
                type: "image",
                thumbnailUrl: "data/generated-thumbnails/2.jpg",
                nsfw: false,
                card: null,
                lorebook: null,
              },
            ],
          },
        }),
      });

      const view = renderApp(path);
      await waitFor(() => expect(tiles()).toHaveLength(2));
      expect(postRequests(sent).map((one) => params(one).get("query"))).toEqual([
        `sea kind:${expectedKind}`,
      ]);

      infoFailing = true;
      await act(async () => {
        await view.queryClient.refetchQueries({ queryKey: ["info"] });
      });

      expect(screen.queryByRole("alert")).toBeNull();
      expect(screen.getByRole("combobox", { name: "Search query" })).toHaveValue("sea");
      expect(tiles()).toHaveLength(2);
      if (hasFilters) {
        expect(
          screen.getByRole("complementary", { name: "Card filters" }),
        ).toBeInTheDocument();
      }
      expect(
        postRequests(sent).every(
          (one) => params(one).get("query") === `sea kind:${expectedKind}`,
        ),
      ).toBe(true);
      view.unmount();
    }
  });
});

describe("the height of rows", () => {
  it("in Library, comes from the section and tile size, not the first batch", async () => {
    library({ total: 1000 });
    renderApp("/library");
    await waitFor(() => expect(tiles().length).toBeGreaterThan(0));
    const row = screen.getByTestId("auto-list").firstElementChild as HTMLElement;
    expect(Number.parseFloat(row.style.height)).toBeCloseTo(ROW, 1);
    expect(Number.parseFloat(screen.getByTestId("auto-list").style.height)).toBeCloseTo(
      (1000 / COLUMNS) * ROW,
      0,
    );
  });

  it("in Cards, includes the one-line caption height", async () => {
    library({ total: 1000 });
    renderApp("/cards?at=250");
    await waitFor(() =>
      expect(window.scrollY).toBeCloseTo((250 / COLUMNS) * CARD_ROW, 0),
    );
    expect(Number.parseFloat(screen.getByTestId("auto-list").style.height)).toBeCloseTo(
      (1000 / COLUMNS) * CARD_ROW,
      0,
    );
  });

  it("in Lorebooks, uses one-column table rows with spacer rows and aria-rowcount", async () => {
    library({ total: 1000 });
    renderApp("/lorebooks");
    await waitFor(() => expect(tiles().length).toBeGreaterThan(0));
    const table = screen.getByRole("table");
    expect(table).toHaveAttribute("aria-rowcount", "1001");
    const firstRow = within(table).getAllByRole("row")[1] as HTMLElement;
    expect(firstRow).toHaveAttribute("aria-rowindex", "2");
    expect(Number.parseFloat(firstRow.style.height)).toBe(LOREBOOK_ROW_DESKTOP);
  });

  it("on a site without cards, uses the Library tile height", async () => {
    library({ total: 1000, cards: false });
    renderApp("/library");
    await waitFor(() => expect(tiles().length).toBeGreaterThan(0));
    expect(Number.parseFloat(screen.getByTestId("auto-list").style.height)).toBeCloseTo(
      (1000 / COLUMNS) * ROW,
      0,
    );
  });
});
