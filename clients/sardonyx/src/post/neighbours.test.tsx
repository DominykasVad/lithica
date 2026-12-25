import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, describe, expect, it } from "vitest";
import { CARD } from "@/card/fixtures";
import { fakeSite, INFO, renderApp, type Sent } from "@/test-utils";
import { CATEGORIES, POST } from "./fixtures";
import { NEIGHBOUR_FIELDS } from "./queries";

beforeAll(() => import("./PostPage"));

const TOKEN = "f5a2c0de-0000-4000-8000-000000000001";

function params(sent: Sent): URLSearchParams {
  return new URLSearchParams(sent.path.split("?")[1] ?? "");
}

function makePost(id: number, extra: Record<string, unknown> = {}) {
  return {
    ...POST,
    id,
    kind: "media",
    contentUrl: `data/posts/${id}.png`,
    thumbnailUrl: `data/generated-thumbnails/${id}.jpg`,
    ...extra,
  };
}

/** A site whose search returns `ordered` (list of post ids) in that exact order. */
function orderedSite(
  ordered: number[],
  {
    around = {} as Record<
      number,
      { prev: { id: number } | null; next: { id: number } | null }
    >,
    posts = {} as Record<number, Record<string, unknown>>,
    routes = {} as Record<string, unknown>,
  } = {},
) {
  let listIds = [...ordered];
  const postRoutes: Record<string, unknown> = {};
  const allIds = new Set([...ordered, ...Object.keys(posts).map(Number)]);
  for (const id of allIds) {
    postRoutes[`GET /post/${id}`] = { body: makePost(id, posts[id]) };
    postRoutes[`GET /post/${id}/around`] = {
      body: around[id] ?? { prev: null, next: null },
    };
  }
  const sent = fakeSite({
    "GET /info": { body: INFO },
    "GET /tag-categories": { body: CATEGORIES },
    "GET /posts": (req: Sent) => {
      const asked = params(req);
      const offset = Number(asked.get("offset") ?? 0);
      const limit = Number(asked.get("limit") ?? 100);
      const slice = listIds.slice(offset, offset + limit).map((id) => ({
        id,
        type: "image",
        fileSize: 500_000,
        contentUrl: `data/posts/${id}.png`,
        nsfw: false,
        ...posts[id],
      }));
      return {
        body: {
          query: asked.get("query") ?? "",
          offset,
          limit,
          total: listIds.length,
          results: slice,
        },
      };
    },
    ...postRoutes,
    ...routes,
  } as never);
  return {
    sent,
    setOrder(next: number[]) {
      listIds = [...next];
    },
  };
}

describe("position-based Previous and Next", () => {
  it("loads neighbours in default and sorted order via GET /posts, replacing history", async () => {
    // Sorted order does not match post IDs
    const { sent } = orderedSite([30, 10, 50, 20]);
    const view = renderApp("/library?q=sea%20sort%3Afile-size");
    const user = userEvent.setup();
    const postTiles = () =>
      within(screen.getByRole("region", { name: "Results" }))
        .queryAllByRole("link")
        .filter((link) => link.getAttribute("href")?.startsWith("/posts/"));
    await waitFor(() => expect(postTiles()).toHaveLength(4));
    // Open the second post (id 10, pos 1)
    await user.click(
      within(screen.getByRole("region", { name: "Results" })).getByRole("link", {
        name: "Post 10",
      }),
    );
    await screen.findByRole("heading", { name: "Post 10" });
    expect(view.router.state.location.searchStr).toBe("?q=sea+sort%3Afile-size&pos=1");

    const prev = await screen.findByRole("link", { name: "Previous" });
    const next = await screen.findByRole("link", { name: "Next" });
    expect(prev).toHaveAttribute("href", "/posts/30?q=sea+sort%3Afile-size&pos=0");
    expect(next).toHaveAttribute("href", "/posts/50?q=sea+sort%3Afile-size&at=2&pos=2");

    // Asked GET /posts with offset=0, limit=3, scoped query and minimal fields; never called /around
    const neighbourReq = sent.find(
      (one) =>
        one.path.startsWith("/posts?") &&
        params(one).get("limit") === "3" &&
        !one.aborted,
    );
    expect(neighbourReq).toBeDefined();
    expect(params(neighbourReq as Sent).get("offset")).toBe("0");
    expect(params(neighbourReq as Sent).get("query")).toBe(
      "sea sort:file-size kind:media",
    );
    expect(params(neighbourReq as Sent).get("fields")).toBe(NEIGHBOUR_FIELDS);
    expect(sent.some((one) => one.path.includes("/around"))).toBe(false);

    // Step forward twice via Next (click, then arrow key)
    await user.click(next);
    await screen.findByRole("heading", { name: "Post 50" });
    expect(view.router.state.location.searchStr).toBe(
      "?q=sea+sort%3Afile-size&at=2&pos=2",
    );
    await screen.findByRole("link", { name: "Next" });
    fireEvent.keyDown(document.body, { key: "ArrowRight" });
    await screen.findByRole("heading", { name: "Post 20" });
    expect(view.router.state.location.searchStr).toBe(
      "?q=sea+sort%3Afile-size&at=3&pos=3",
    );
    // Last item has Previous, no Next
    expect(await screen.findByRole("link", { name: "Previous" })).toHaveAttribute(
      "href",
      "/posts/50?q=sea+sort%3Afile-size&at=2&pos=2",
    );
    expect(screen.queryByRole("link", { name: "Next" })).toBeNull();

    // One browser Back returns straight to /library (Previous/Next replaced history)
    act(() => view.router.history.back());
    await waitFor(() => expect(view.router.state.location.pathname).toBe("/library"));
  });

  it("uses limit=2 at pos=0 and shows only Next", async () => {
    const { sent } = orderedSite([30, 10, 50]);
    renderApp("/posts/30?q=sea&pos=0");
    const next = await screen.findByRole("link", { name: "Next" });
    expect(next).toHaveAttribute("href", "/posts/10?q=sea&at=1&pos=1");
    expect(screen.queryByRole("link", { name: "Previous" })).toBeNull();
    const req = sent.find((one) => one.path.startsWith("/posts?") && !one.aborted);
    expect(params(req as Sent).get("offset")).toBe("0");
    expect(params(req as Sent).get("limit")).toBe("2");
  });

  it("corrects pos when the post moved by one inside the slice", async () => {
    // Post 50 was opened as pos=2, but post 30 was deleted so 50 is now at index 1
    const { sent } = orderedSite([10, 50, 20, 40]);
    const view = renderApp("/posts/50?q=sea&at=2&pos=2");
    await waitFor(() =>
      expect(view.router.state.matches.at(-1)?.search).toEqual({
        q: "sea",
        at: 2,
        pos: 1,
      }),
    );
    expect(await screen.findByRole("link", { name: "Previous" })).toHaveAttribute(
      "href",
      "/posts/10?q=sea&pos=0",
    );
    expect(screen.getByRole("link", { name: "Next" })).toHaveAttribute(
      "href",
      "/posts/20?q=sea&at=2&pos=2",
    );
    // Never fell back to /around
    expect(sent.some((one) => one.path.includes("/around"))).toBe(false);
  });

  it("falls back to around when the post is not in the slice", async () => {
    const { sent } = orderedSite([10, 20, 30, 40, 50], {
      around: { 99: { prev: { id: 98 }, next: { id: 100 } } },
      posts: { 99: {} },
    });
    renderApp("/posts/99?q=sea&at=1&pos=1");
    const prev = await screen.findByRole("link", { name: "Previous" });
    const next = await screen.findByRole("link", { name: "Next" });
    // Around links drop stale pos
    expect(prev).toHaveAttribute("href", "/posts/98?q=sea&at=1");
    expect(next).toHaveAttribute("href", "/posts/100?q=sea&at=1");
    expect(sent.some((one) => one.path.startsWith("/post/99/around?"))).toBe(true);
  });

  it("uses around without pos or with sort:random", async () => {
    const first = orderedSite([10, 20, 30], {
      around: { 20: { prev: { id: 10 }, next: { id: 30 } } },
    });
    const noPos = renderApp("/posts/20?q=sea");
    expect(await screen.findByRole("link", { name: "Next" })).toHaveAttribute(
      "href",
      "/posts/30?q=sea",
    );
    expect(first.sent.some((one) => one.path.startsWith("/posts?"))).toBe(false);
    noPos.unmount();

    const second = orderedSite([10, 20, 30], {
      around: { 20: { prev: { id: 10 }, next: { id: 30 } } },
    });
    renderApp("/posts/20?q=sea%20sort%3Arandom&pos=1");
    expect(await screen.findByRole("link", { name: "Next" })).toHaveAttribute(
      "href",
      "/posts/30?q=sea+sort%3Arandom",
    );
    expect(second.sent.some((one) => one.path.startsWith("/posts?"))).toBe(false);
    expect(second.sent.some((one) => one.path.startsWith("/post/20/around?"))).toBe(
      true,
    );
  });

  it("keeps neighbours while the page is open even after an edit removes the post from the search", async () => {
    sessionStorage.setItem(
      "sardonyx.session",
      JSON.stringify({ user: "ada", token: TOKEN }),
    );
    let currentPost = makePost(10, {
      version: 1,
      tags: [{ names: ["sea"], category: "default", usages: 3 }],
    });
    const site = orderedSite([30, 10, 50], {
      routes: {
        "GET /info": {
          body: {
            ...INFO,
            config: {
              ...INFO.config,
              privileges: { "posts:edit:tags": "regular" },
            },
          },
        },
        "GET /user/ada": { body: { name: "ada", rank: "regular" } },
        "GET /post/10": () => ({ body: currentPost }),
        "PUT /post/10": (req: Sent) => {
          const body = req.body as { tags?: string[] };
          currentPost = makePost(10, {
            version: 2,
            tags: (body.tags ?? []).map((name) => ({
              names: [name],
              category: "default",
              usages: 1,
            })),
          });
          // Post 10 is no longer in the "sea" search on the server
          site.setOrder([30, 50]);
          return { body: currentPost };
        },
      },
    });
    renderApp("/posts/10?q=sea&at=1&pos=1");
    expect(await screen.findByRole("link", { name: "Previous" })).toHaveAttribute(
      "href",
      "/posts/30?q=sea&pos=0",
    );
    expect(screen.getByRole("link", { name: "Next" })).toHaveAttribute(
      "href",
      "/posts/50?q=sea&at=2&pos=2",
    );
    const requestsBefore = site.sent.filter(
      (one) => one.path.startsWith("/posts?") && !one.aborted,
    ).length;

    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /^Edit/ }));
    const tags = screen.getByRole("textbox", { name: /^Tags/ });
    await user.clear(tags);
    await user.type(tags, "mountain");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.queryByRole("form")).toBeNull());

    // Neighbours were NOT refetched and stay intact
    expect(
      site.sent.filter((one) => one.path.startsWith("/posts?") && !one.aborted),
    ).toHaveLength(requestsBefore);
    expect(screen.getByRole("link", { name: "Previous" })).toHaveAttribute(
      "href",
      "/posts/30?q=sea&pos=0",
    );
    expect(screen.getByRole("link", { name: "Next" })).toHaveAttribute(
      "href",
      "/posts/50?q=sea&at=2&pos=2",
    );
  });

  it("handles hidden or unlisted posts cleanly with no neighbours", async () => {
    orderedSite([], {
      posts: { 5: { listed: false } },
      around: { 5: { prev: null, next: null } },
    });
    renderApp("/posts/5?q=sea&pos=0");
    await screen.findByRole("heading", { name: "Post 5" });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByRole("link", { name: "Previous" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Next" })).toBeNull();
  });

  it("keeps pos across card tab, version and compare changes, and omits it from Back and tag links", async () => {
    orderedSite([4, 5, 6], {
      posts: {
        5: {
          kind: "card",
          card: {
            name: "Mira Vell",
            creator: "Ann Marie",
            spec: "v3",
            format: "charx",
            greetingCount: 2,
            lorebookEntryCount: 0,
          },
        },
      },
      routes: {
        "GET /modules/cards/post/5": {
          body: {
            ...CARD,
            postId: 5,
            alternateGreetings: ["Second hello"],
          },
        },
        "GET /post/5/typed-relations": { body: { results: [] } },
        "GET /post/5/document-versions": {
          body: {
            total: 2,
            results: [
              { number: 1, creationTime: "2026-10-21T00:00:00Z", isCurrent: true },
              { number: 0, creationTime: "2026-10-20T00:00:00Z", isCurrent: false },
            ],
          },
        },
        "GET /modules/cards/post/5/document-version/0": {
          body: {
            version: { number: 0, creationTime: "2026-10-20T00:00:00Z" },
            card: CARD,
          },
        },
        "GET /modules/cards/post/5/document-version/1": {
          body: {
            version: { number: 1, creationTime: "2026-10-21T00:00:00Z" },
            card: CARD,
          },
        },
      },
    });
    const view = renderApp("/posts/5?q=sea&at=1&pos=1");
    await screen.findByRole("heading", { name: "Mira Vell" });

    // Back link and tag links omit pos
    expect(screen.getByRole("link", { name: "Back to Cards" })).toHaveAttribute(
      "href",
      "/cards?q=sea&at=1",
    );
    expect(await screen.findByRole("link", { name: /coastal/ })).toHaveAttribute(
      "href",
      "/cards?q=coastal",
    );

    const user = userEvent.setup();
    // Tab change keeps pos
    await user.click(screen.getByRole("tab", { name: /Greetings/ }));
    await waitFor(() =>
      expect(view.router.state.matches.at(-1)?.search).toMatchObject({
        pos: 1,
        tab: "greetings",
      }),
    );

    // Viewing a version keeps pos
    await user.click(screen.getByRole("tab", { name: /Versions/ }));
    const viewButtons = await screen.findAllByRole("button", { name: "View" });
    await user.click(viewButtons[1] as HTMLElement);
    await waitFor(() =>
      expect(view.router.state.matches.at(-1)?.search).toMatchObject({
        pos: 1,
        version: 0,
      }),
    );

    // Comparing versions keeps pos
    await user.click(
      await screen.findByRole("button", { name: "Compare with current" }),
    );
    await waitFor(() =>
      expect(view.router.state.matches.at(-1)?.search).toMatchObject({
        pos: 1,
        compare: "0,1",
      }),
    );
  });

  it("passes pos from Lorebooks tiles in both list modes, and omits pos on LinkedCards", async () => {
    fakeSite({
      "GET /info": { body: INFO },
      "GET /tag-categories": { body: CATEGORIES },
      "GET /posts": (req: Sent) => {
        const query = params(req).get("query") ?? "";
        if (query.includes("id:10")) {
          return {
            body: {
              total: 1,
              results: [
                {
                  id: 10,
                  kind: "card",
                  type: "image",
                  thumbnailUrl: "data/generated-thumbnails/10.jpg",
                  nsfw: false,
                  card: { name: "Linked Card", spec: "v3", format: "png" },
                },
              ],
            },
          };
        }
        return {
          body: {
            total: 2,
            results: [
              {
                id: 11,
                kind: "lorebook",
                type: null,
                thumbnailUrl: null,
                nsfw: false,
                lorebook: { name: "Book One", entryCount: 2 },
              },
              {
                id: 12,
                kind: "lorebook",
                type: null,
                thumbnailUrl: null,
                nsfw: false,
                lorebook: { name: "Book Two", entryCount: 3 },
              },
            ],
          },
        };
      },
      "GET /post/11": {
        body: {
          ...POST,
          id: 11,
          kind: "lorebook",
          type: null,
          contentUrl: null,
          thumbnailUrl: null,
          lorebook: { name: "Book One", entryCount: 2 },
        },
      },
      "GET /post/11/document-versions": { body: { total: 0, results: [] } },
      "GET /modules/cards/lorebook/11": {
        body: {
          id: 11,
          spec: "v3",
          name: "Book One",
          lorebook: { name: "Book One", entries: [] },
          cardIds: [10],
        },
      },
    });
    const listView = renderApp("/lorebooks");
    const results = within(await screen.findByRole("region", { name: "Results" }));
    await waitFor(() => expect(results.getAllByRole("link")).toHaveLength(2));
    expect(results.getAllByRole("link")[0]).toHaveAttribute("href", "/posts/11?pos=0");
    expect(results.getAllByRole("link")[1]).toHaveAttribute("href", "/posts/12?pos=1");
    listView.unmount();

    // LinkedCards on a lorebook page omit pos
    renderApp("/posts/11?pos=0");
    const linked = await screen.findByRole("region", { name: "Linked cards" });
    const cardLink = await within(linked).findByRole("link", { name: /Linked Card/ });
    expect(cardLink).toHaveAttribute("href", "/posts/10");
  });

  it("drops cached neighbours and around entries when a post is deleted so Next skips the deleted post", async () => {
    sessionStorage.setItem(
      "sardonyx.session",
      JSON.stringify({ user: "ada", token: TOKEN }),
    );
    let ids = [1, 2, 3, 4];
    const deleted = new Set<number>();
    const postRoutes: Record<string, unknown> = {};
    for (const id of [1, 2, 3, 4]) {
      postRoutes[`GET /post/${id}`] = () =>
        deleted.has(id)
          ? {
              status: 404,
              body: {
                name: "PostNotFoundError",
                title: "Not found",
                description: `Post ${id} not found.`,
              },
            }
          : { body: makePost(id, { version: 1 }) };
      postRoutes[`DELETE /post/${id}`] = () => {
        deleted.add(id);
        ids = ids.filter((one) => one !== id);
        return { body: {} };
      };
    }
    fakeSite({
      "GET /info": {
        body: {
          ...INFO,
          config: {
            ...INFO.config,
            privileges: { "posts:delete": "regular" },
          },
        },
      },
      "GET /user/ada": { body: { name: "ada", rank: "regular" } },
      "GET /tag-categories": { body: CATEGORIES },
      "GET /posts": (req: Sent) => {
        const asked = params(req);
        const offset = Number(asked.get("offset") ?? 0);
        const limit = Number(asked.get("limit") ?? 100);
        return {
          body: {
            query: asked.get("query") ?? "",
            offset,
            limit,
            total: ids.length,
            results: ids.slice(offset, offset + limit).map((id) => ({
              id,
              kind: "media",
              type: "image",
              fileSize: 500_000,
              contentUrl: `data/posts/${id}.png`,
              thumbnailUrl: `data/generated-thumbnails/${id}.jpg`,
              nsfw: false,
            })),
          },
        };
      },
      ...postRoutes,
    } as never);

    const view = renderApp("/library");
    // Seed an `around` entry for another post to verify deletedPost clears all around caches too
    view.queryClient.setQueryData(["post", 2, "around", "kind:media"], {
      prev: { id: 1 },
      next: { id: 3 },
    });
    const user = userEvent.setup();
    const postTiles = () =>
      within(screen.getByRole("region", { name: "Results" }))
        .queryAllByRole("link")
        .filter((link) => link.getAttribute("href")?.startsWith("/posts/"));
    await waitFor(() => expect(postTiles()).toHaveLength(4));

    // Open first post (1), Next -> 2, Next -> 3
    await user.click(postTiles()[0] as HTMLElement);
    await screen.findByRole("heading", { name: "Post 1" });
    await user.click(await screen.findByRole("link", { name: "Next" }));
    await screen.findByRole("heading", { name: "Post 2" });
    await user.click(await screen.findByRole("link", { name: "Next" }));
    await screen.findByRole("heading", { name: "Post 3" });

    // Delete the third post -> returns to the list
    await user.click(await screen.findByRole("button", { name: "Delete post" }));
    await user.click(
      within(screen.getByRole("alertdialog")).getByRole("button", {
        name: "Delete post 3",
      }),
    );
    await waitFor(() => expect(view.router.state.location.pathname).toBe("/library"));
    await waitFor(() => expect(postTiles()).toHaveLength(3));
    expect(
      view.queryClient.getQueryData(["post", 2, "around", "kind:media"]),
    ).toBeUndefined();

    // Open first post (1) again, Next -> 2, Next -> 4 (never 3 / 404)
    await user.click(postTiles()[0] as HTMLElement);
    await screen.findByRole("heading", { name: "Post 1" });
    await user.click(await screen.findByRole("link", { name: "Next" }));
    await screen.findByRole("heading", { name: "Post 2" });
    await user.click(await screen.findByRole("link", { name: "Next" }));
    await screen.findByRole("heading", { name: "Post 4" });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(await screen.findByRole("link", { name: "Previous" })).toHaveAttribute(
      "href",
      "/posts/2?at=1&pos=1",
    );
  });
});
