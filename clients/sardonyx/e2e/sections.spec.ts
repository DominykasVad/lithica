/**
 * Sections in a real browser: Library shows only media, Cards only cards,
 * Lorebooks only lorebooks, and legacy `/posts?q=…` addresses land in the
 * matching section.
 */
import { expect, type Locator, test } from "@playwright/test";
import { picture } from "./cards.ts";
import {
  ADMIN,
  api,
  BULK_TAG,
  cardLorebook,
  cardPost,
  logIn,
  postId,
} from "./support.ts";

const postTile = (results: Locator, id: number) =>
  results.locator(`a[href="/posts/${id}"], a[href^="/posts/${id}?"]`);

test("each section shows only its kind and /posts redirects to the matching section", async ({
  page,
  request,
}) => {
  const card = await cardPost(request, "Harbour Keeper");
  const book = await cardLorebook(request, card);
  const media = await postId(request, BULK_TAG);
  const three = encodeURIComponent(`id:${card},${book},${media}`);
  await logIn(page);

  const results = page.getByRole("region", { name: "Results" });

  // Library shows only media (no cards, no lorebooks, no Card filters)
  await page.goto(`/library?q=${three}`);
  await expect(postTile(results, media)).toBeVisible();
  await expect(postTile(results, card)).toHaveCount(0);
  await expect(postTile(results, book)).toHaveCount(0);
  await expect(page.getByRole("complementary", { name: "Card filters" })).toHaveCount(
    0,
  );

  // Cards shows only cards (and shows Card filters)
  await page.goto(`/cards?q=${three}`);
  await expect(postTile(results, card)).toBeVisible();
  await expect(results.getByText("Harbour Keeper")).toBeVisible();
  await expect(postTile(results, media)).toHaveCount(0);
  await expect(postTile(results, book)).toHaveCount(0);
  await expect(page.getByRole("complementary", { name: "Card filters" })).toBeVisible();

  // Lorebooks shows only lorebooks (no cards, no media, no Card filters)
  await page.goto(`/lorebooks?q=${three}`);
  await expect(postTile(results, book)).toBeVisible();
  await expect(postTile(results, card)).toHaveCount(0);
  await expect(postTile(results, media)).toHaveCount(0);
  await expect(page.getByRole("complementary", { name: "Card filters" })).toHaveCount(
    0,
  );

  // /posts?q=e2e_maker lands in Cards
  await page.goto("/posts?q=e2e_maker");
  await expect(page).toHaveURL(/\/cards\?q=e2e_maker$/);
  await expect(results.getByText("Harbour Keeper")).toBeVisible();

  // /posts?q=e2e_bulk lands in Library
  await page.goto(`/posts?q=${BULK_TAG}`);
  await expect(page).toHaveURL(new RegExp(`/library\\?q=${BULK_TAG}$`));
  await expect(results.locator("a").first()).toBeVisible();

  // Post pages mark their section in the header
  const nav = page.getByRole("navigation", { name: "Main" });
  await page.goto(`/posts/${card}`);
  await expect(nav.getByRole("link", { name: "Cards" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await page.goto(`/posts/${book}`);
  await expect(nav.getByRole("link", { name: "Lorebooks" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await page.goto(`/posts/${media}`);
  await expect(nav.getByRole("link", { name: "Library" })).toHaveAttribute(
    "aria-current",
    "page",
  );
});

async function uploadShape(
  request: Parameters<typeof api>[0],
  name: string,
  seed: number,
  width: number,
  height: number,
  tag: string,
): Promise<number> {
  const made = await api(request, "POST", "/posts", {
    user: ADMIN,
    multipart: {
      metadata: JSON.stringify({ safety: "safe", tags: [tag] }),
      content: {
        name,
        mimeType: "image/png",
        buffer: picture(seed, width, height),
      },
    },
  });
  if (made.status === 200) {
    return made.body.id as number;
  }
  return postId(request, tag);
}

test("portrait pictures fill 3:4 tiles and landscape pictures are shown whole", async ({
  page,
  request,
}) => {
  const tag = "e2e_tile_shapes";
  const portraitId = await uploadShape(
    request,
    "portrait.png",
    9101,
    300,
    400,
    `${tag}_p`,
  );
  const landscapeId = await uploadShape(
    request,
    "landscape.png",
    9102,
    480,
    270,
    `${tag}_l`,
  );
  await logIn(page);
  await page.goto(
    `/library?q=${encodeURIComponent(`id:${portraitId},${landscapeId}`)}`,
  );

  const results = page.getByRole("region", { name: "Results" });
  const portraitImg = postTile(results, portraitId).locator("img");
  const landscapeImg = postTile(results, landscapeId).locator("img");
  await expect(portraitImg).toBeVisible();
  await expect(landscapeImg).toBeVisible();

  await expect
    .poll(() =>
      portraitImg.evaluate((img: HTMLImageElement) => ({
        loaded: img.naturalWidth > 0,
        fit: getComputedStyle(img).objectFit,
        opacity: getComputedStyle(img).opacity,
      })),
    )
    .toEqual({ loaded: true, fit: "cover", opacity: "1" });

  await expect
    .poll(() =>
      landscapeImg.evaluate((img: HTMLImageElement) => ({
        loaded: img.naturalWidth > 0,
        fit: getComputedStyle(img).objectFit,
        opacity: getComputedStyle(img).opacity,
      })),
    )
    .toEqual({ loaded: true, fit: "contain", opacity: "1" });
});
