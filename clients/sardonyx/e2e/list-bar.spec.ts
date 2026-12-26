/** The bar above the lists: Show NSFW, and the keyboard focus of its controls. */
import { type APIRequestContext, expect, type Page, test } from "@playwright/test";
import { picture } from "./cards.ts";
import { ADMIN, api, logIn, scrollsSideways, upload } from "./support.ts";

const TAG = "e2e_list_bar";
// more rows than the window is high, also on wide windows
const COUNT = 24;

/** NSFW pictures enough to scroll, made once per stack. */
async function nsfwPictures(request: APIRequestContext) {
  const found = await api(request, "GET", `/posts?query=${TAG}&limit=1&fields=id`, {
    user: ADMIN,
  });
  for (let i = Number(found.body.total ?? 0); i < COUNT; i++) {
    await upload(request, `list-bar-${i}.png`, picture(7000 + i, 48, 64), [
      TAG,
      "nsfw",
    ]);
  }
}

/** The one Show NSFW switch in sight. */
const nsfwSwitch = (page: Page) =>
  page.getByRole("main").getByRole("switch", { name: "Show NSFW" });

for (const width of [390, 1440]) {
  test(`Show NSFW above the list uncovers the tiles in place at ${width} px`, async ({
    page,
    request,
  }) => {
    await nsfwPictures(request);
    await page.setViewportSize({ width, height: 844 });
    await logIn(page);
    await page.goto(`/library?q=${TAG}`);
    const covers = page.getByRole("button", { name: "Show this post" });
    await expect(covers.first()).toBeVisible();
    await expect(nsfwSwitch(page)).toHaveCount(1);
    await expect(nsfwSwitch(page)).not.toBeChecked();
    if (width < 768) {
      // in the row of the filters' button, at its right end; 40 px to touch
      const target = await page
        .getByRole("search")
        .locator("label", { hasText: "Show NSFW" })
        .boundingBox();
      const button = await page
        .getByRole("button", { name: /^Filters and tags/ })
        .boundingBox();
      expect(target && button).toBeTruthy();
      if (target && button) {
        expect(target.height).toBeGreaterThanOrEqual(40);
        expect(Math.abs(target.y - button.y)).toBeLessThan(2);
        expect(target.x + target.width).toBeGreaterThan(width - 24);
      }
    }

    // a little down, with the switch still in sight
    await page.evaluate(() => window.scrollTo({ top: 40 }));
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(40);
    const url = page.url();
    const asked: string[] = [];
    page.on("request", (one) => {
      if (one.url().includes("/api/posts")) {
        asked.push(one.url());
      }
    });
    await nsfwSwitch(page).click();
    await expect(nsfwSwitch(page)).toBeChecked();
    await expect(covers).toHaveCount(0);
    // longer than auto load waits before it writes the place or asks
    await page.waitForTimeout(500);
    expect(await page.evaluate(() => window.scrollY)).toBe(40);
    expect(page.url()).toBe(url);
    expect(asked).toEqual([]);
    expect(await scrollsSideways(page)).toBe(false);
    await nsfwSwitch(page).click();
    await expect(covers.first()).toBeVisible();
  });
}

for (const perPage of ["auto", "50"]) {
  test(`the bar's controls keep the focus, per page ${perPage}`, async ({ page }) => {
    await logIn(page);
    for (const path of ["/library", "/cards", "/lorebooks"]) {
      await page.goto(path);
      const results = page.getByRole("region", { name: "Results" });
      await results.getByLabel("Per page").selectOption(perPage);
      const sort = results.getByLabel("Sort");
      await sort.focus();
      await sort.selectOption({ index: 1 });
      await expect(page).toHaveURL(/[?&]q=sort/);
      await expect(results.getByText(/^\d+ results?$/)).toBeVisible();
      await expect(sort).toBeFocused();

      const other = results.getByLabel("Per page");
      await other.focus();
      await other.selectOption("100");
      await expect(results.getByText(/^\d+ results?$/)).toBeVisible();
      await expect(other).toBeFocused();

      const nsfw = nsfwSwitch(page);
      await nsfw.focus();
      await page.keyboard.press("Space");
      await expect(nsfw).toBeFocused();
      if (path !== "/lorebooks") {
        const small = results.getByRole("button", { name: "Small" });
        await small.focus();
        await page.keyboard.press("Enter");
        await expect(small).toHaveAttribute("aria-pressed", "true");
        await expect(small).toBeFocused();
      }
    }
  });
}

test("the results bar is one line from 1024 px", async ({ page }) => {
  await logIn(page);
  for (const width of [1024, 1440, 2560]) {
    await page.setViewportSize({ width, height: 844 });
    for (const path of ["/library", "/cards", "/lorebooks"]) {
      await page.goto(path);
      const results = page.getByRole("region", { name: "Results" });
      await expect(results.getByText(/^\d+ results?$/)).toBeVisible();
      const middles: number[] = [];
      for (const one of [
        results.getByText(/^\d+ results?$/),
        nsfwSwitch(page),
        results.getByLabel("Sort"),
        results.getByLabel("Per page"),
        ...(path === "/lorebooks"
          ? []
          : [results.getByRole("group", { name: "Tile size" })]),
      ]) {
        const box = await one.boundingBox();
        middles.push(box ? box.y + box.height / 2 : Number.NaN);
      }
      expect(
        Math.max(...middles) - Math.min(...middles),
        `${width}px ${path}`,
      ).toBeLessThan(6);
    }
  }
});
