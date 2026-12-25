import { screen, within } from "@testing-library/react";
import { beforeAll, describe, expect, it } from "vitest";
import { fakeSite, INFO, renderApp, type Sent } from "@/test-utils";
import { CATEGORIES, POST } from "./fixtures";
import { groupUsedInCards, MAX_USED_IN_CARDS } from "./UsedIn";

beforeAll(() => import("./PostPage"));

function params(sent: Sent): URLSearchParams {
  return new URLSearchParams(sent.path.split("?")[1] ?? "");
}

function rel(
  id: number,
  targetId: number,
  type: string,
  extra: Record<string, unknown> = {},
) {
  return {
    id,
    type,
    direction: "out" as const,
    post: { id: targetId, kind: "card", nsfw: false, ...extra },
  };
}

describe("groupUsedInCards", () => {
  it("groups multiple uses per card in role order, deduplicates, ignores non-cards, and caps at 100", () => {
    const grouped = groupUsedInCards([
      rel(1, 20, "archived-from"),
      rel(2, 20, "avatar-of"),
      rel(3, 20, "expression-of"),
      rel(4, 20, "expression-of"),
      rel(5, 21, "gallery-of"),
      rel(6, 21, "embedded-in"),
      // non-card target is ignored
      { id: 7, type: "gallery-of", direction: "out", post: { id: 99, kind: "media" } },
    ]);
    expect(grouped).toEqual([
      { id: 20, nsfw: false, uses: ["avatar", "expression", "archived from the text"] },
      { id: 21, nsfw: false, uses: ["gallery", "embedded in the file"] },
    ]);

    const many = Array.from({ length: 120 }, (_, i) =>
      rel(i + 1, 100 + i, "gallery-of"),
    );
    expect(groupUsedInCards(many)).toHaveLength(MAX_USED_IN_CARDS);
  });
});

describe("Used in on the media post page", () => {
  it("lists cards using the picture with all uses on one line, and links to each card", async () => {
    const sent = fakeSite({
      "GET /info": { body: INFO },
      "GET /tag-categories": { body: CATEGORIES },
      "GET /post/5": { body: POST },
      "GET /post/5/around": { body: { prev: null, next: null } },
      "GET /post/5/typed-relations": {
        body: {
          results: [
            rel(1, 31, "gallery-of"),
            rel(2, 31, "avatar-of"),
            rel(3, 32, "expression-of"),
            rel(4, 33, "embedded-in"),
            rel(5, 34, "archived-from"),
          ],
        },
      },
      "GET /posts": {
        body: {
          total: 4,
          results: [
            { id: 31, nsfw: false, card: { name: "Mira Vell" } },
            { id: 32, nsfw: false, card: { name: "Captain Oder" } },
            { id: 33, nsfw: false, card: { name: "Lantern" } },
            { id: 34, nsfw: false, card: { name: "Harbour" } },
          ],
        },
      },
    });
    renderApp("/posts/5");
    const section = await screen.findByRole("region", { name: "Used in" });
    const items = within(section).getAllByRole("listitem");
    expect(items).toHaveLength(4);
    expect(items[0]).toHaveTextContent("Mira Vell avatar, gallery");
    expect(
      within(items[0] as HTMLElement).getByRole("link", { name: "Mira Vell" }),
    ).toHaveAttribute("href", "/posts/31");
    expect(items[1]).toHaveTextContent("Captain Oder expression");
    expect(items[2]).toHaveTextContent("Lantern embedded in the file");
    expect(items[3]).toHaveTextContent("Harbour archived from the text");

    // Verify requests: direction=out and second /posts with id:... listed:any and id,card,nsfw
    const relReq = sent.find(
      (one) => one.path.startsWith("/post/5/typed-relations") && !one.aborted,
    );
    expect(params(relReq as Sent).get("direction")).toBe("out");
    const cardsReq = sent.find((one) => one.path.startsWith("/posts?") && !one.aborted);
    expect(params(cardsReq as Sent).get("query")).toBe("id:31,32,33,34 listed:any");
    expect(params(cardsReq as Sent).get("fields")).toBe("id,card,nsfw");
  });

  it("hides NSFW card names when nsfwHidesNames is on", async () => {
    fakeSite({
      "GET /info": { body: { ...INFO, nsfwHidesNames: true } },
      "GET /tag-categories": { body: CATEGORIES },
      "GET /post/5": { body: POST },
      "GET /post/5/around": { body: { prev: null, next: null } },
      "GET /post/5/typed-relations": {
        body: { results: [rel(1, 41, "avatar-of", { nsfw: true })] },
      },
      "GET /posts": {
        body: {
          total: 1,
          results: [{ id: 41, nsfw: true, card: { name: "Secret Card" } }],
        },
      },
    });
    renderApp("/posts/5");
    const section = await screen.findByRole("region", { name: "Used in" });
    expect(within(section).getByRole("link", { name: "NSFW card" })).toHaveAttribute(
      "href",
      "/posts/41",
    );
    expect(section).not.toHaveTextContent("Secret Card");
  });

  it("does not query or render when the cards module is off", async () => {
    const sent = fakeSite({
      "GET /info": { body: { ...INFO, modules: [] } },
      "GET /tag-categories": { body: CATEGORIES },
      "GET /post/5": { body: POST },
      "GET /post/5/around": { body: { prev: null, next: null } },
    });
    renderApp("/posts/5");
    await screen.findByRole("heading", { name: "Post 5" });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByRole("region", { name: "Used in" })).toBeNull();
    expect(sent.some((one) => one.path.includes("typed-relations"))).toBe(false);
  });

  it("renders nothing and skips the second request when no card uses the picture", async () => {
    const sent = fakeSite({
      "GET /info": { body: INFO },
      "GET /tag-categories": { body: CATEGORIES },
      "GET /post/5": { body: POST },
      "GET /post/5/around": { body: { prev: null, next: null } },
      "GET /post/5/typed-relations": { body: { results: [] } },
    });
    renderApp("/posts/5");
    await screen.findByRole("heading", { name: "Post 5" });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByRole("region", { name: "Used in" })).toBeNull();
    expect(sent.some((one) => one.path.startsWith("/posts?"))).toBe(false);
  });
});
