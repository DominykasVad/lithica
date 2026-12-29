/**
 * Auto load in a real browser: opening the list at a place, and coming back
 * to it from a post. (jsdom has no layout: the unit tests stand in for the
 * window's scrolling.)
 */
import { expect, type Page, test } from "@playwright/test";
import { BULK_COUNT, BULK_TAG } from "./support.ts";

// a row of Library tiles in default Large at 1280 px: 2 cols across ~1012 px
// (~500 px wide, 667 px tall, + 12 px gap = ~679 px)
const ROW_AT_1280 = 700;

/** The "n of total" of the list, and where the window is. */
async function where(page: Page) {
  const counter = page.getByText(new RegExp(`^\\d+ of ${BULK_COUNT}$`));
  await expect(counter).toBeVisible();
  return {
    counter: await counter.textContent(),
    scrollY: await page.evaluate(() => Math.round(window.scrollY)),
  };
}

test("opens at `at`, and comes back there from a post", async ({ page }) => {
  await page.goto(`/posts?q=${BULK_TAG}&at=120`);
  // the batch that holds 120 (the second), scrolled to: 121 at the top
  await expect(page.getByText(`121 of ${BULK_COUNT}`)).toBeVisible();
  const opened = await where(page);
  expect(opened.scrollY).toBeGreaterThan(0);

  // scroll a little further, let the place settle into the address
  await page.evaluate(() => window.scrollBy(0, 1000));
  await expect(page).not.toHaveURL(/at=120\b/);
  // the place in the address is the first result in view, once scrolling
  // has rested (a scroll may arrive in steps: wait for the last)
  const scrolled = await where(page);
  const first = Number(scrolled.counter?.split(" ")[0]) - 1;
  await expect(page).toHaveURL(new RegExp(`at=${first}$`));

  // a post, then back
  // click via DOM so Playwright does not scroll the tile into view first: at
  // 1280 x 720 a 667 px tile with top >= 0 can extend past the bottom of the
  // viewport, shifting window.scrollY past `scrolled` before navigation
  const tiles = page.getByRole("region", { name: "Results" }).getByRole("link");
  const inView = await tiles.evaluateAll((links) =>
    links.findIndex((link) => link.getBoundingClientRect().top >= 0),
  );
  await tiles.nth(inView).evaluate((link) => (link as HTMLAnchorElement).click());
  await expect(page).toHaveURL(/\/posts\/\d+/);
  await page.goBack();
  await expect(page).toHaveURL(/\/library\?/);
  await expect(page.getByText(scrolled.counter ?? "")).toBeVisible();
  const back = await where(page);
  // the same first result in view, its row at the top: `at` is a result,
  // and the list opens at the start of its row
  expect(back.counter).toBe(scrolled.counter);
  expect(back.scrollY).toBeLessThanOrEqual(scrolled.scrollY);
  expect(scrolled.scrollY - back.scrollY).toBeLessThan(ROW_AT_1280);
});

test("shows the start of the list when scrolled up to it", async ({ page }) => {
  await page.goto(`/posts?q=${BULK_TAG}&at=120`);
  await expect(page.getByText(`121 of ${BULK_COUNT}`)).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(page.getByText(`1 of ${BULK_COUNT}`)).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`\\?q=${BULK_TAG}$`));
  // the first tiles, with their pictures (by their signed links)
  const first = page.getByRole("region", { name: "Results" }).locator("img").first();
  await expect(first).toBeVisible();
  await expect
    .poll(() => first.evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBeGreaterThan(0);
});

/** Indices (0-based in the page's results) of the tiles in the first row currently in view. */
async function firstRowInView(page: Page): Promise<number[]> {
  return page
    .getByRole("region", { name: "Results" })
    .locator('a[href^="/posts/"]')
    .evaluateAll((links) => {
      const boxes = links.map((link, index) => ({
        index,
        rect: link.getBoundingClientRect(),
      }));
      const visible = boxes.filter((one) => one.rect.bottom > 1);
      const first = visible[0];
      if (!first) {
        return [];
      }
      // tiles on the same visual row share the same top (within 2 px)
      return visible
        .filter((one) => Math.abs(one.rect.top - first.rect.top) <= 2)
        .map((one) => one.index);
    });
}

/** Wait for two animation frames so React effects and layout have settled. */
async function nextFrames(page: Page): Promise<void> {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
}

/**
 * Scroll to `top` and wait for the browser's `scroll` event to be delivered
 * (after any listener already registered on `window`, such as PagedResults's
 * anchor tracker) and for the next frames to paint.
 */
async function scrollToAndSettle(page: Page, top: number): Promise<void> {
  await page.evaluate(
    (y) =>
      new Promise<void>((resolve) => {
        const finish = () =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
        const maxScroll = Math.max(
          0,
          document.documentElement.scrollHeight - window.innerHeight,
        );
        const clamped = Math.min(y, maxScroll);
        if (Math.abs(window.scrollY - clamped) < 1) {
          finish();
          return;
        }
        window.addEventListener("scroll", finish, { once: true });
        window.scrollTo(0, clamped);
      }),
    top,
  );
}

/**
 * Wait until the grid has reflowed to a different column count with `anchor`
 * still in the first row in view, then let post-paint effects settle.
 */
async function expectAnchorAfterReflow(
  page: Page,
  previousColumns: number,
  anchor: number,
): Promise<number[]> {
  await expect
    .poll(async () => {
      const row = await firstRowInView(page);
      return row.length > 0 && row.length !== previousColumns && row.includes(anchor);
    })
    .toBe(true);
  await nextFrames(page);
  return firstRowInView(page);
}

test("page mode keeps the first post in view across resizes and tile size changes", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/library?q=${BULK_TAG}`);
  await page.getByLabel("Per page").selectOption("100");
  const links = page
    .getByRole("region", { name: "Results" })
    .locator('a[href^="/posts/"]');
  await expect(links).toHaveCount(100);

  // scroll down well into the page and wait for the scroll event to record the anchor
  await scrollToAndSettle(page, 3000);
  const initialRow = await firstRowInView(page);
  expect(initialRow[0] ?? 0).toBeGreaterThan(0);
  const anchorPost = initialRow[0] as number;

  // resize 1440 -> 1000 px: anchor post stays in the first row in view
  await page.setViewportSize({ width: 1000, height: 900 });
  const narrowRow = await expectAnchorAfterReflow(page, initialRow.length, anchorPost);

  // resize back 1000 -> 1440 px: anchor post stays in the first row in view
  await page.setViewportSize({ width: 1440, height: 900 });
  const wideRow = await expectAnchorAfterReflow(page, narrowRow.length, anchorPost);

  // change tile size via the button's click handler (without scrolling up to it)
  await page
    .getByRole("group", { name: "Tile size" })
    .getByRole("button", { name: "Small" })
    .evaluate((button) => (button as HTMLButtonElement).click());
  const smallRow = await expectAnchorAfterReflow(page, wideRow.length, anchorPost);

  // phone portrait -> landscape (390 -> 760 px): wait for the 390 px reflow
  // and anchor restore to finish before scrolling to a new phone anchor
  await page.setViewportSize({ width: 390, height: 844 });
  const phoneInitialRow = await expectAnchorAfterReflow(
    page,
    smallRow.length,
    anchorPost,
  );
  await scrollToAndSettle(page, 2000);
  const phoneRow = await firstRowInView(page);
  expect(phoneRow[0] ?? 0).toBeGreaterThan(0);
  expect(phoneRow.length).toBe(phoneInitialRow.length);
  const phoneAnchor = phoneRow[0] as number;
  await page.setViewportSize({ width: 760, height: 844 });
  await expectAnchorAfterReflow(page, phoneRow.length, phoneAnchor);
});
