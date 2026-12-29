import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, expect, it } from "vitest";
import { CARD, cardSite } from "@/card/fixtures";
import { renderApp } from "@/test-utils";
import { picturesIn } from "./LinePictures";

beforeAll(() => import("@/post/PostPage"));

const thumb = (id: number) => `data/generated-thumbnails/${id}.jpg`;
const post = (id: number, nsfw = false) => ({
  body: { id, thumbnailUrl: thumb(id), nsfw },
});

const KEPT = Array.from({ length: 12 }, (_, i) =>
  i === 6 ? "![](lithica:post/60)" : `line ${i}`,
).join("\n");
const TEXT = [
  "![a](lithica:post/40) and ![b](lithica:post/41) and ![a](lithica:post/40)",
  "![nsfw](lithica:post/42)",
  "![gone](lithica:post/43) ![hidden](lithica:post/44)",
  "![out](https://example.com/x.png)",
  KEPT,
].join("\n");

/** Two versions of card 5: the newer one names pictures. */
function site() {
  const version = (number: number) => ({
    number,
    note: "",
    creationTime: "2026-10-20",
  });
  return cardSite({
    card: {
      ...CARD,
      references: [
        { id: 40, post: { id: 40, thumbnailUrl: thumb(40) } },
        { id: 44, post: null },
      ],
    },
    versions: { results: [version(1), version(0)], total: 2 },
    routes: {
      "GET /modules/cards/post/5/document-version/0": {
        body: { version: version(0), card: { ...CARD, description: KEPT } },
      },
      "GET /modules/cards/post/5/document-version/1": {
        body: {
          version: version(1),
          card: { ...CARD, description: TEXT, scenario: TEXT },
        },
      },
      "GET /post/40": post(40),
      "GET /post/41": post(41),
      "GET /post/42": post(42, true),
    },
  });
}

const askedPosts = (sent: { path: string }[]) =>
  sent
    .map(({ path }) => /^\/post\/(4\d|60)\?/.exec(path)?.[1])
    .filter(Boolean)
    .sort();

const description = async () =>
  (await screen.findByRole("heading", { name: "Description" })).closest(
    "section",
  ) as HTMLElement;

it("finds the posts a line names, each once", () => {
  expect(
    picturesIn("lithica:post/1 lithica:post/20) lithica:post/1 lithica:post/0"),
  ).toEqual([1, 20]);
  expect(picturesIn("https://example.com/post/3 lithica:post/x")).toEqual([]);
});

it("shows the pictures a changed line names, asking once for each", async () => {
  const sent = site();
  renderApp("/posts/5?compare=0,1");
  const section = await description();
  expect(await within(section).findByRole("img", { name: "Post 40" })).toHaveAttribute(
    "src",
    expect.stringMatching(/\/data\/generated-thumbnails\/40\.jpg$/),
  );
  expect(await within(section).findByRole("img", { name: "Post 41" })).toBeVisible();
  // covered as everywhere, until it is shown
  expect(within(section).queryByRole("img", { name: "Post 42" })).toBeNull();
  await userEvent.click(
    within(section).getByRole("button", { name: "Show this post" }),
  );
  expect(within(section).getByRole("img", { name: "Post 42" })).toBeVisible();
  expect(within(section).getAllByRole("img")).toHaveLength(3);
  // not the line that is folded away, nor the one the card says is hidden
  // (the scenario shows all its lines: 60 is asked there)
  expect(new Set(askedPosts(sent))).toEqual(new Set(["40", "41", "42", "43", "60"]));
  expect(
    [...document.querySelectorAll("img")].filter((one) => one.src.includes("example")),
  ).toEqual([]);
});

it("takes them from the card alone where NSFW is shown", async () => {
  localStorage.setItem("sardonyx.showNsfw", "true");
  const sent = site();
  renderApp("/posts/5?compare=0,1");
  const section = await description();
  await waitFor(() => expect(within(section).getAllByRole("img")).toHaveLength(3));
  expect(within(section).queryByRole("button", { name: "Show this post" })).toBeNull();
  expect(askedPosts(sent)).not.toContain("40");
  expect(askedPosts(sent)).not.toContain("44");
});
