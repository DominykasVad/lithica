/** No page of the app scrolls sideways on narrow or wide viewports (375, 640, 768, 1280, 2560 px). */
import { expect, test } from "@playwright/test";
import {
  BULK_TAG,
  cardLorebook,
  cardPost,
  ensureUser,
  LARGE_LOREBOOK,
  logIn,
  postId,
  scrollsSideways,
} from "./support.ts";

const LONG_USER = {
  name: "e2e_user_whose_name_is_31_chars",
  password: "e2e-long-user-pass",
};

test("the main pages do not scroll sideways at 375 px", async ({ page, request }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const card = await cardPost(request, "Harbour Keeper");
  const archive = await cardPost(request, LARGE_LOREBOOK);
  const archiveBook = await cardLorebook(request, archive);
  const picture = await postId(request, BULK_TAG);
  await logIn(page);
  for (const path of [
    "/",
    "/posts",
    "/library",
    "/cards",
    "/lorebooks",
    `/posts?q=${BULK_TAG}`,
    `/posts/${card}`,
    `/posts/${card}?tab=lorebook`,
    `/posts/${archiveBook}`,
    `/posts/${picture}`,
    "/upload",
    "/tags",
    "/account",
  ]) {
    await page.goto(path);
    await page.waitForLoadState("networkidle");
    expect(await scrollsSideways(page), path).toBe(false);
  }
  // and those of a visitor who is not logged in
  await page.getByRole("banner").getByRole("button", { name: "e2e_admin" }).click();
  await page.getByRole("menuitem", { name: "Log out" }).click();
  for (const path of ["/login", "/password-reset"]) {
    await page.goto(path);
    await page.waitForLoadState("networkidle");
    expect(await scrollsSideways(page), path).toBe(false);
  }
});

test("the header and sections do not scroll sideways at 375, 640, 768, 1280 and 2560 px with a 31-letter user name", async ({
  page,
  request,
}) => {
  await ensureUser(request, LONG_USER);
  await logIn(page, LONG_USER);
  for (const width of [375, 640, 768, 1280, 2560]) {
    await page.setViewportSize({ width, height: 812 });
    for (const path of ["/", "/library", "/cards", "/lorebooks"]) {
      await page.goto(path);
      await page.waitForLoadState("networkidle");
      expect(await scrollsSideways(page), `${width}px ${path}`).toBe(false);
    }
  }
});

test("inputs and selects in Library and Cards are at least 16 px at 390 px", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await logIn(page);
  for (const path of ["/library", "/cards"]) {
    await page.goto(path);
    await page.getByRole("button", { name: /^Filters and tags/ }).click();
    const sizes = await page
      .locator("main input:not([type=checkbox]):not([type=radio]), main select")
      .evaluateAll((elements) =>
        elements.map((el) => ({
          tag: el.tagName.toLowerCase(),
          id: el.id,
          size: Number.parseFloat(getComputedStyle(el).fontSize),
        })),
      );
    expect(sizes.length, path).toBeGreaterThanOrEqual(5);
    for (const one of sizes) {
      expect(one.size, `${path} ${one.tag}#${one.id}`).toBeGreaterThanOrEqual(16);
    }
  }
});

test("phone results bar fits in two rows without sideways scrolling and NSFW reveal button is >= 40 px", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await logIn(page);

  for (const path of [
    "/library",
    "/library?q=sort%3Aedit-date",
    "/library?q=sort%3Ascore",
    "/cards?q=sort%3Aedit-date",
    "/cards?q=sort%3Ascore",
  ]) {
    await page.goto(path);
    await page.waitForLoadState("networkidle");
    expect(await scrollsSideways(page), path).toBe(false);
  }

  // On /library without "Same search in", the bar is two rows:
  // row 1 = result count + Tiles, row 2 = Sort + Per page
  await page.goto("/library");
  await page.waitForLoadState("networkidle");
  const results = page.getByRole("region", { name: "Results" });
  const countBox = await results.locator("p").first().boundingBox();
  const tilesBox = await results
    .getByRole("group", { name: "Tile size" })
    .boundingBox();
  const sortBox = await results.getByLabel("Sort").boundingBox();
  const perPageBox = await results.getByLabel("Per page").boundingBox();
  expect(countBox && tilesBox && sortBox && perPageBox).toBeTruthy();
  if (countBox && tilesBox && sortBox && perPageBox) {
    // count and Tiles on row 1 (overlapping vertically)
    expect(
      Math.abs(countBox.y + countBox.height / 2 - (tilesBox.y + tilesBox.height / 2)),
    ).toBeLessThan(12);
    // Sort and Per page on row 2 (same row, below row 1)
    expect(Math.abs(sortBox.y - perPageBox.y)).toBeLessThan(4);
    expect(sortBox.y).toBeGreaterThanOrEqual(tilesBox.y + tilesBox.height);
    // total bar height stays compact (two rows, well below 120 px)
    expect(sortBox.y + sortBox.height - tilesBox.y).toBeLessThan(110);
  }

  // Hidden NSFW tile in Small (3 cols on 375 px -> ~109 px wide):
  // "Show this post" button is >= 40 px high and stays inside the tile
  await page.goto("/cards?q=nsfw");
  await page
    .getByRole("group", { name: "Tile size" })
    .getByRole("button", { name: "Small" })
    .click();
  const reveal = results.getByRole("button", { name: "Show this post" }).first();
  await expect(reveal).toBeVisible();
  const revealBox = await reveal.boundingBox();
  const tileBox = await reveal.locator("xpath=..").boundingBox();
  expect(revealBox && tileBox).toBeTruthy();
  if (revealBox && tileBox) {
    expect(revealBox.height).toBeGreaterThanOrEqual(40);
    expect(revealBox.width).toBeLessThanOrEqual(tileBox.width);
  }
  expect(await scrollsSideways(page)).toBe(false);
});
