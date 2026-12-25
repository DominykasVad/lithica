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
