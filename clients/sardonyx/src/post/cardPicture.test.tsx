import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { CARD, cardSite } from "@/card/fixtures";
import { clearReturnImage } from "@/card/returnImage";
import { clearReturnAt, peekReturnAt } from "@/library/returnAt";
import { fakeSite, INFO, renderApp, type Sent } from "@/test-utils";
import { CATEGORIES, POST } from "./fixtures";
import { backToCard, forCardPicture, validatePostSearch } from "./search";

beforeAll(() => import("./PostPage"));

const TOKEN = "f5a2c0de-0000-4000-8000-000000000001";

function rel(
  id: number,
  postId: number,
  type: string,
  extra: { label?: string | null; nsfw?: boolean } = {},
) {
  return {
    id,
    type,
    label: extra.label ?? null,
    direction: "in",
    post: {
      id: postId,
      kind: "media",
      type: "image",
      mimeType: "image/png",
      safety: extra.nsfw ? "unsafe" : "safe",
      nsfw: extra.nsfw ?? false,
      contentUrl: `data/posts/${postId}.png`,
      thumbnailUrl: `data/generated-thumbnails/${postId}.jpg`,
    },
  };
}

function mediaPost(id: number, extra: Record<string, unknown> = {}) {
  return {
    ...POST,
    id,
    kind: "media",
    card: null,
    contentUrl: `data/posts/${id}.png`,
    thumbnailUrl: `data/generated-thumbnails/${id}.jpg`,
    ...extra,
  };
}

/** A card (post 5, "Mira Vell") with 4 distinct pictures across 4 groups (202 in two groups). */
function cardWithPictures({
  cardPostExtra = {},
  info = {},
  routes = {},
}: {
  cardPostExtra?: Record<string, unknown>;
  info?: Record<string, unknown>;
  routes?: Record<string, unknown>;
} = {}) {
  const relations = [
    rel(1, 204, "expression-of", { label: "happy" }),
    rel(2, 202, "gallery-of"),
    rel(3, 203, "gallery-of"),
    rel(4, 202, "avatar-of"),
    rel(5, 201, "avatar-of"),
  ];
  const card = {
    ...CARD,
    avatar: {
      id: 201,
      contentUrl: "data/posts/201.png",
      thumbnailUrl: "data/generated-thumbnails/201.jpg",
      mimeType: "image/png",
      listed: true,
    },
  };
  const postRoutes: Record<string, unknown> = {};
  for (const id of [201, 202, 203, 204]) {
    postRoutes[`GET /post/${id}`] = { body: mediaPost(id) };
    postRoutes[`GET /post/${id}/around`] = {
      body: { prev: { id: 901 }, next: { id: 902 } },
    };
    postRoutes[`GET /post/${id}/typed-relations`] = {
      body: {
        results: [
          {
            id: 50 + id,
            type: id === 201 ? "avatar-of" : "gallery-of",
            label: null,
            direction: "out",
            post: { id: 5, kind: "card", nsfw: false },
          },
        ],
      },
    };
  }
  return cardSite({
    card,
    post: { kind: "card", ...cardPostExtra },
    info,
    relations,
    routes: {
      "GET /posts": (req: Sent) => {
        if (req.path.includes("id%3A5") || req.path.includes("id:5")) {
          return {
            body: {
              total: 1,
              results: [
                {
                  id: 5,
                  kind: "card",
                  nsfw: Boolean(cardPostExtra.nsfw),
                  card: { name: "Mira Vell" },
                },
              ],
            },
          };
        }
        return {
          body: {
            total: 2,
            results: [mediaPost(901), mediaPost(902)],
          },
        };
      },
      ...postRoutes,
      ...routes,
    },
  });
}

describe("PostSearch card parameter", () => {
  it("reads positive whole numbers, drops invalid values, and keeps card next to q, at, pos and tab", () => {
    expect(
      validatePostSearch({
        q: "sea",
        at: "20",
        pos: "3",
        tab: "images",
        card: "42",
      }),
    ).toMatchObject({ q: "sea", at: 20, pos: 3, tab: "images", card: 42 });

    expect(validatePostSearch({ card: 7 }).card).toBe(7);

    for (const bad of [0, -1, "0", "-5", "abc", "1.5", "", Number.NaN, null]) {
      expect(validatePostSearch({ card: bad }).card).toBeUndefined();
    }

    const pic = forCardPicture(5, {
      q: "sea",
      at: 10,
      pos: 2,
      tab: "images",
      version: 1,
    });
    expect(pic).toEqual({ q: "sea", at: 10, pos: 2, tab: "images", card: 5 });
    expect(backToCard(pic)).toEqual({ q: "sea", at: 10, pos: 2, tab: "images" });
  });
});

describe("pictures opened from a card", () => {
  afterEach(() => {
    sessionStorage.clear();
    clearReturnImage();
    clearReturnAt();
    vi.restoreAllMocks();
  });

  it("opens from the Images tab, keeps q/at/pos/tab, steps Prev/Next once per post with keys, and focuses the last picture on return", async () => {
    const sent = cardWithPictures();
    const scrollIntoView = vi.fn();
    HTMLElement.prototype.scrollIntoView = scrollIntoView;

    const view = renderApp("/posts/5?q=sea&at=1&pos=1&tab=images");
    const user = userEvent.setup();

    const avatarRegion = await screen.findByRole("region", { name: "Avatar" });
    const firstTile = within(avatarRegion).getByRole("link", { name: "Post 201" });
    expect(firstTile).toHaveAttribute(
      "href",
      "/posts/201?q=sea&at=1&pos=1&tab=images&card=5",
    );

    await user.click(firstTile);
    await screen.findByRole("heading", { name: "Post 201" });

    // Breadcrumb: "Back to Mira Vell card" with only the name truncated
    const back = await screen.findByRole("link", { name: "Back to Mira Vell card" });
    expect(back).toHaveAttribute("href", "/posts/5?q=sea&at=1&pos=1&tab=images");
    const spans = back.querySelectorAll("span");
    expect(spans).toHaveLength(3);
    expect(spans[0]).toHaveTextContent("Back to");
    expect(spans[0]).toHaveClass("shrink-0");
    expect(spans[1]).toHaveTextContent("Mira Vell");
    expect(spans[1]).toHaveClass("truncate");
    expect(spans[2]).toHaveTextContent("card");
    expect(spans[2]).toHaveClass("shrink-0");

    // "Used in" stays on the page
    const usedIn = await screen.findByRole("region", { name: "Used in" });
    expect(within(usedIn).getByRole("link", { name: "Mira Vell" })).toBeInTheDocument();

    // First image (201): no Previous, Next is 202 (ordered: 201 -> 202 -> 203 -> 204)
    expect(screen.queryByRole("link", { name: "Previous" })).toBeNull();
    const next = await screen.findByRole("link", { name: "Next" });
    expect(next).toHaveAttribute(
      "href",
      "/posts/202?q=sea&at=1&pos=1&tab=images&card=5",
    );
    // Prefetches next post
    await waitFor(() =>
      expect(sent.some((req) => req.path.startsWith("/post/202?"))).toBe(true),
    );

    // Step Next via click -> 202 (in both Alternate avatars and Gallery, visited once!)
    await user.click(next);
    await screen.findByRole("heading", { name: "Post 202" });
    expect(await screen.findByRole("link", { name: "Previous" })).toHaveAttribute(
      "href",
      "/posts/201?q=sea&at=1&pos=1&tab=images&card=5",
    );
    expect(screen.getByRole("link", { name: "Next" })).toHaveAttribute(
      "href",
      "/posts/203?q=sea&at=1&pos=1&tab=images&card=5",
    );

    // Step Next via ArrowRight -> 203, then ArrowRight -> 204 (last: no Next)
    fireEvent.keyDown(document.body, { key: "ArrowRight" });
    await screen.findByRole("heading", { name: "Post 203" });
    fireEvent.keyDown(document.body, { key: "ArrowRight" });
    await screen.findByRole("heading", { name: "Post 204" });
    expect(screen.queryByRole("link", { name: "Next" })).toBeNull();
    expect(await screen.findByRole("link", { name: "Previous" })).toHaveAttribute(
      "href",
      "/posts/203?q=sea&at=1&pos=1&tab=images&card=5",
    );

    // Step Previous via ArrowLeft -> 203
    fireEvent.keyDown(document.body, { key: "ArrowLeft" });
    await screen.findByRole("heading", { name: "Post 203" });

    // Never wrote Library return position and never asked for search neighbours
    expect(peekReturnAt("/library", "sea")).toBeNull();
    expect(
      sent.some(
        (req) =>
          req.path.includes("/post/201/around") ||
          req.path.includes("/post/202/around") ||
          req.path.includes("/post/203/around") ||
          req.path.includes("/post/204/around") ||
          (req.path.startsWith("/posts?") && req.path.includes("kind%3Amedia")),
      ),
    ).toBe(false);

    // Back to card lands on Images tab with q, at, pos intact and focuses post 203
    await user.click(screen.getByRole("link", { name: "Back to Mira Vell card" }));
    await screen.findByRole("heading", { name: "Mira Vell", level: 1 });
    expect(view.router.state.matches.at(-1)?.search).toEqual({
      q: "sea",
      at: 1,
      pos: 1,
      tab: "images",
    });
    const panel = await screen.findByRole("tabpanel");
    const galleryRegion = within(panel).getByRole("region", { name: "Gallery" });
    const returnedLink = within(galleryRegion).getByRole("link", { name: "Post 203" });
    await waitFor(() => expect(returnedLink).toHaveFocus());
    expect(scrollIntoView).toHaveBeenCalled();
  });

  it("opens from the enlarged view (Open in Library) with card and list place", async () => {
    cardWithPictures();
    const user = userEvent.setup();
    renderApp("/posts/5?q=sea&at=1&pos=1");

    await user.click(
      await screen.findByRole("button", { name: "Enlarge gallery picture 1" }),
    );
    const dialog = await screen.findByRole("dialog");
    const openLink = within(dialog).getByRole("link", { name: "Open in Library" });
    expect(openLink).toHaveAttribute("href", "/posts/202?q=sea&at=1&pos=1&card=5");

    await user.click(openLink);
    await screen.findByRole("heading", { name: "Post 202" });
    const back = await screen.findByRole("link", { name: "Back to Mira Vell card" });
    expect(back).toHaveAttribute("href", "/posts/5?q=sea&at=1&pos=1");
  });

  it("shows 'Back to card' while loading, when NSFW names are hidden, or when the card fails to load", async () => {
    // 1) Hidden NSFW names
    cardWithPictures({
      cardPostExtra: { nsfw: true },
      info: { nsfwHidesNames: true },
    });
    const nsfwView = renderApp("/posts/201?tab=images&card=5");
    await screen.findByRole("heading", { name: "Post 201" });
    const nsfwBack = await screen.findByRole("link", { name: "Back to card" });
    expect(nsfwBack).toHaveAttribute("href", "/posts/5?tab=images");
    expect(await screen.findByRole("link", { name: "Next" })).toHaveAttribute(
      "href",
      "/posts/202?tab=images&card=5",
    );
    nsfwView.unmount();

    // 2) Card fails to load (500): shows "Back to card" and does not ask Library neighbours
    const sent = cardWithPictures({
      routes: {
        "GET /post/5": {
          status: 500,
          body: { name: "ServerError", title: "Error", description: "Boom" },
        },
      },
    });
    const failedView = renderApp("/posts/201?tab=images&card=5");
    await screen.findByRole("heading", { name: "Post 201" });
    expect(await screen.findByRole("link", { name: "Back to card" })).toHaveAttribute(
      "href",
      "/posts/5?tab=images",
    );
    expect(sent.some((req) => req.path.includes("/post/201/around"))).toBe(false);
    failedView.unmount();

    // 3) Card post still loading: shows "Back to card" immediately
    cardWithPictures({
      routes: {
        "GET /post/5": () => new Promise(() => {}),
      },
    });
    renderApp("/posts/201?tab=images&card=5");
    await screen.findByRole("heading", { name: "Post 201" });
    expect(screen.getByRole("link", { name: "Back to card" })).toHaveAttribute(
      "href",
      "/posts/5?tab=images",
    );
  });

  it("returns to the card after deleting the picture", async () => {
    sessionStorage.setItem(
      "sardonyx.session",
      JSON.stringify({ user: "ada", token: TOKEN }),
    );
    cardWithPictures({
      info: {
        config: {
          ...INFO.config,
          privileges: { "posts:delete": "regular" },
        },
      },
      routes: {
        "GET /user/ada": { body: { name: "ada", rank: "regular" } },
        "DELETE /post/202": { body: {} },
      },
    });
    const user = userEvent.setup();
    const view = renderApp("/posts/202?q=sea&at=1&pos=1&tab=images&card=5");
    await screen.findByRole("heading", { name: "Post 202" });
    await screen.findByRole("link", { name: "Back to Mira Vell card" });

    await user.click(screen.getByRole("button", { name: "Delete post" }));
    await user.click(
      within(screen.getByRole("alertdialog")).getByRole("button", {
        name: "Delete post 202",
      }),
    );

    await waitFor(() => expect(view.router.state.location.pathname).toBe("/posts/5"));
    expect(view.router.state.matches.at(-1)?.search).toEqual({
      q: "sea",
      at: 1,
      pos: 1,
      tab: "images",
    });
  });

  it("falls back to Library when card doesn't use the picture, isn't a card, or can't be seen", async () => {
    // 1) Card doesn't use post 299
    cardWithPictures({
      routes: {
        "GET /post/299": { body: mediaPost(299) },
        "GET /post/299/around": { body: { prev: { id: 298 }, next: { id: 300 } } },
        "GET /post/299/typed-relations": { body: { results: [] } },
      },
    });
    const unrelated = renderApp("/posts/299?q=sea&card=5");
    expect(
      await screen.findByRole("link", { name: "Back to Library" }),
    ).toHaveAttribute("href", "/library?q=sea");
    expect(await screen.findByRole("link", { name: "Next" })).toHaveAttribute(
      "href",
      "/posts/300?q=sea",
    );
    unrelated.unmount();

    // 2) `card` is a media post, not a card
    fakeSite({
      "GET /info": { body: INFO },
      "GET /tag-categories": { body: CATEGORIES },
      "GET /post/201": { body: mediaPost(201) },
      "GET /post/201/around": { body: { prev: { id: 200 }, next: { id: 202 } } },
      "GET /post/201/typed-relations": { body: { results: [] } },
      "GET /post/99": { body: mediaPost(99) },
      "GET /post/99/typed-relations": {
        body: { results: [rel(1, 201, "gallery-of")] },
      },
    });
    const notACard = renderApp("/posts/201?card=99");
    expect(
      await screen.findByRole("link", { name: "Back to Library" }),
    ).toHaveAttribute("href", "/library");
    expect(await screen.findByRole("link", { name: "Next" })).toHaveAttribute(
      "href",
      "/posts/202",
    );
    notACard.unmount();

    // 3) `card` can't be seen (404)
    fakeSite({
      "GET /info": { body: INFO },
      "GET /tag-categories": { body: CATEGORIES },
      "GET /post/201": { body: mediaPost(201) },
      "GET /post/201/around": { body: { prev: { id: 200 }, next: { id: 202 } } },
      "GET /post/201/typed-relations": { body: { results: [] } },
      "GET /post/777": {
        status: 404,
        body: { name: "PostNotFoundError", title: "Not found", description: "Gone" },
      },
      "GET /post/777/typed-relations": {
        status: 404,
        body: { name: "PostNotFoundError", title: "Not found", description: "Gone" },
      },
    });
    renderApp("/posts/201?card=777");
    expect(
      await screen.findByRole("link", { name: "Back to Library" }),
    ).toHaveAttribute("href", "/library");
    expect(await screen.findByRole("link", { name: "Next" })).toHaveAttribute(
      "href",
      "/posts/202",
    );
  });

  it("works directly on reload with cold cache", async () => {
    cardWithPictures();
    const scrollIntoView = vi.fn();
    HTMLElement.prototype.scrollIntoView = scrollIntoView;
    const user = userEvent.setup();

    renderApp("/posts/202?q=sea&at=1&pos=1&tab=images&card=5");
    await screen.findByRole("heading", { name: "Post 202" });
    const back = await screen.findByRole("link", { name: "Back to Mira Vell card" });
    expect(back).toHaveAttribute("href", "/posts/5?q=sea&at=1&pos=1&tab=images");
    expect(await screen.findByRole("link", { name: "Previous" })).toHaveAttribute(
      "href",
      "/posts/201?q=sea&at=1&pos=1&tab=images&card=5",
    );
    expect(screen.getByRole("link", { name: "Next" })).toHaveAttribute(
      "href",
      "/posts/203?q=sea&at=1&pos=1&tab=images&card=5",
    );

    await user.click(back);
    const alts = await screen.findByRole("region", { name: "Alternate avatars" });
    const tile = within(alts).getByRole("link", { name: "Post 202" });
    await waitFor(() => expect(tile).toHaveFocus());
    expect(scrollIntoView).toHaveBeenCalled();
  });
});
