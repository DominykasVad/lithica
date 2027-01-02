/**
 * Lorebooks table list and dense lorebook page in a real browser:
 * - Uniform row heights and no sideways scroll at 390, 768, 1440 and 2560 px
 *   with a 60-character name and 50 tags.
 * - Jump far down in auto load (140 books) and scroll-preserving Back.
 * - Next three times then Back by browser Back and "Back to Lorebooks" link
 *   in both auto load and page mode.
 * - Dense lorebook page layout (390, 1440, 2560 px), jump link below lg,
 *   mobile field font size >= 16 px, and 2,500-entry virtualized book.
 * - The lorebook editor: an entry edited and one added, saved into the
 *   document; an entry open at 390 px.
 * - Entries separated: one moved into a new lorebook, and the three
 *   documents it is written in.
 */
import { expect, type Page, test } from "@playwright/test";
import { pngCard, v3Card } from "./cards.ts";
import {
  ADMIN,
  api,
  cardLorebook,
  cardPost,
  LARGE_ENTRIES,
  LARGE_LOREBOOK,
  logIn,
  scrollsSideways,
  upload,
} from "./support.ts";

const TABLE_TAG = "e2e_lb_table";
const BULK_BOOK_TAG = "e2e_lb_bulk";
const BULK_BOOK_COUNT = 140;

async function ensureBook(
  request: Parameters<typeof api>[0],
  name: string,
  tags: string[],
  entryText: string,
): Promise<number> {
  const res = await api(request, "POST", "/modules/cards/lorebooks", {
    user: ADMIN,
    data: {
      safety: "safe",
      tags,
      spec: "v3",
      book: {
        name,
        entries: [
          {
            keys: ["key1", "key2", "key3", "key4", "key5"],
            content: entryText,
            enabled: true,
            insertion_order: 1,
          },
        ],
      },
    },
  });
  if (res.status !== 200) {
    throw new Error(`could not create lorebook ${name}: ${JSON.stringify(res.body)}`);
  }
  const post = res.body.post as { id?: number } | undefined;
  return (post?.id ?? res.body.id) as number;
}

async function ensureBulkBooks(request: Parameters<typeof api>[0]): Promise<void> {
  const existing = await api(
    request,
    "GET",
    `/posts?query=${encodeURIComponent(`${BULK_BOOK_TAG} kind:lorebook`)}&limit=1&fields=id`,
    { user: ADMIN },
  );
  const have = Number(existing.body.total ?? 0);
  if (have >= BULK_BOOK_COUNT) {
    return;
  }
  const missing = BULK_BOOK_COUNT - have;
  const tasks: Promise<number>[] = [];
  for (let i = 0; i < missing; i++) {
    const num = have + i + 1;
    tasks.push(
      ensureBook(
        request,
        `Bulk Lorebook ${String(num).padStart(3, "0")}`,
        [BULK_BOOK_TAG, `e2e_lb_group_${num % 5}`],
        `Bulk lorebook content ${num}.`,
      ),
    );
    if (tasks.length === 10) {
      await Promise.all(tasks.splice(0, tasks.length));
    }
  }
  if (tasks.length > 0) {
    await Promise.all(tasks);
  }
}

async function firstRowPostIds(page: Page): Promise<number[]> {
  return page
    .getByRole("region", { name: "Results" })
    .locator('a[href^="/posts/"]')
    .evaluateAll((links) => {
      const items = links
        .map((link) => {
          const match = link.getAttribute("href")?.match(/^\/posts\/(\d+)/);
          return match
            ? { id: Number(match[1]), rect: link.getBoundingClientRect() }
            : null;
        })
        .filter((one): one is { id: number; rect: DOMRect } => one !== null);
      const visible = items.filter((one) => one.rect.bottom > 1);
      const first = visible[0];
      if (!first) {
        return [];
      }
      return visible
        .filter((one) => Math.abs(one.rect.top - first.rect.top) <= 4)
        .map((one) => one.id);
    });
}

async function stepNext(page: Page, times: number): Promise<number> {
  // the page before stays until the next one is drawn: a list has a "Next page"
  // too, a post its own "Next" and "Back to …"
  await expect(page.getByRole("navigation", { name: "Breadcrumb" })).toBeVisible();
  for (let i = 0; i < times; i++) {
    const before = page.url();
    const next = page.getByRole("link", { name: "Next" });
    await expect(next).toBeVisible();
    await next.click();
    await expect(page).not.toHaveURL(before);
    await expect(page.getByRole("link", { name: "Previous" })).toHaveAttribute(
      "href",
      new RegExp(`${new URL(before).pathname}(\\?|$)`),
    );
  }
  const match = page.url().match(/\/posts\/(\d+)/);
  expect(match).not.toBeNull();
  return Number(match?.[1]);
}

test.describe("Lorebooks table and lorebook page", () => {
  test("renders uniform row heights and no sideways scroll at 390, 768, 1440 and 2560 px with a 60-char name and 50 tags", async ({
    page,
    request,
  }) => {
    const longName = "UnbrokenLorebookTitleWithSixtyCharactersForTableTruncation01";
    expect(longName.length).toBe(60);
    const fiftyTags = Array.from(
      { length: 50 },
      (_, i) => `e2e_lb_tag_${String(i + 1).padStart(2, "0")}`,
    );

    const existing = await api(
      request,
      "GET",
      `/posts?query=${encodeURIComponent(`${TABLE_TAG} kind:lorebook`)}&limit=1&fields=id`,
      { user: ADMIN },
    );
    if (Number(existing.body.total ?? 0) < 4) {
      await ensureBook(
        request,
        longName,
        [TABLE_TAG, ...fiftyTags],
        "Long name and 50 tags.",
      );
      await ensureBook(request, "Short Book", [TABLE_TAG], "Short book.");
      await ensureBook(
        request,
        "Medium Book Name",
        [TABLE_TAG, "e2e_lb_tag_01", "e2e_lb_tag_02"],
        "Medium book.",
      );
      await ensureBook(request, "Minimal", [TABLE_TAG], "Minimal book.");
    }

    await logIn(page);

    for (const width of [390, 768, 1440, 2560] as const) {
      const height = width === 390 ? 844 : width === 2560 ? 1200 : 800;
      await page.setViewportSize({ width, height });
      await page.goto(`/lorebooks?q=${TABLE_TAG}`);

      const table = page.getByRole("table");
      await expect(table.getByRole("link", { name: longName })).toBeVisible();
      expect(await scrollsSideways(page), `${width}px sideways scroll`).toBe(false);

      const heights = await table
        .locator("tbody tr:not([aria-hidden])")
        .evaluateAll((rows) =>
          rows.map((row) => Math.round(row.getBoundingClientRect().height * 10) / 10),
        );
      expect(heights.length).toBeGreaterThanOrEqual(4);
      const firstHeight = heights[0] as number;
      for (const h of heights) {
        expect(
          Math.abs(h - firstHeight),
          `${width}px uniform height`,
        ).toBeLessThanOrEqual(1);
      }
      if (width < 768) {
        expect(firstHeight, `${width}px mobile row >= 44px`).toBeGreaterThanOrEqual(44);
        await expect(table.getByRole("columnheader", { name: "Edited" })).toBeHidden();
        // Entries column reaches the right edge of the table (no phantom hidden columns)
        const tableBox = await table.boundingBox();
        const entriesBox = await table
          .getByRole("columnheader", { name: "Entries" })
          .boundingBox();
        expect(tableBox && entriesBox).toBeTruthy();
        if (tableBox && entriesBox) {
          expect(
            Math.abs(entriesBox.x + entriesBox.width - (tableBox.x + tableBox.width)),
          ).toBeLessThanOrEqual(2);
        }
      } else {
        expect(firstHeight, `${width}px desktop row ~30px`).toBeGreaterThanOrEqual(28);
        expect(firstHeight, `${width}px desktop row ~30px`).toBeLessThanOrEqual(34);
        await expect(table.getByRole("columnheader", { name: "Edited" })).toBeVisible();
      }
    }
  });

  test("jumps far down in auto load and supports Next x3 + Back in both modes", async ({
    page,
    request,
  }) => {
    await ensureBulkBooks(request);
    await logIn(page);
    await page.setViewportSize({ width: 1280, height: 720 });

    // 1) Auto load: jump far down (row 115 of 140), click without scrolling, Back returns
    await page.goto(`/lorebooks?q=${BULK_BOOK_TAG}`);
    const table = page.getByRole("table");
    await expect(page.getByText(`1 of ${BULK_BOOK_COUNT}`)).toBeVisible();
    await expect(table).toHaveAttribute("aria-rowcount", String(BULK_BOOK_COUNT + 1));

    const tbodyTop = await table
      .locator("tbody")
      .evaluate((el) => Math.round(el.getBoundingClientRect().top + window.scrollY));
    await page.evaluate((y) => window.scrollTo(0, y), tbodyTop + 115 * 30);
    await expect(page.getByText(`116 of ${BULK_BOOK_COUNT}`)).toBeVisible();
    await expect(page).toHaveURL(/at=115$/);

    const jumpedRow = await firstRowPostIds(page);
    expect(jumpedRow).toHaveLength(1);
    await table
      .locator(`a[href^="/posts/${jumpedRow[0]}"]`)
      .first()
      .evaluate((link) => (link as HTMLAnchorElement).click());
    await expect(page).toHaveURL(new RegExp(`/posts/${jumpedRow[0]}\\?`));
    await page.goBack();
    await expect(page).toHaveURL(/\/lorebooks\?/);
    await expect.poll(() => firstRowPostIds(page)).toEqual(jumpedRow);

    // 2) Auto load: Next x3 then browser Back and "Back to Lorebooks" link
    for (const via of ["back", "link"] as const) {
      await page.goto(`/lorebooks?q=${BULK_BOOK_TAG}`);
      await expect(table.locator('a[href^="/posts/"]').first()).toBeVisible();
      await table
        .locator('a[href^="/posts/"]')
        .first()
        .evaluate((link) => (link as HTMLAnchorElement).click());
      await expect(page).toHaveURL(/\/posts\/\d+/);
      const lastBook = await stepNext(page, 3);
      if (via === "back") {
        await page.goBack();
      } else {
        await page.getByRole("link", { name: "Back to Lorebooks" }).click();
      }
      await expect(page).toHaveURL(/\/lorebooks\?/);
      await expect.poll(() => firstRowPostIds(page)).toContain(lastBook);
    }

    // 3) Page mode (50 per page): Next x3 then browser Back and "Back to Lorebooks" link
    await page.goto(`/lorebooks?q=${BULK_BOOK_TAG}`);
    await page.getByLabel("Per page").selectOption("50");
    await expect(table.locator('a[href^="/posts/"]')).toHaveCount(50);

    for (const via of ["back", "link"] as const) {
      await page.goto(`/lorebooks?q=${BULK_BOOK_TAG}`);
      await expect(table.locator('a[href^="/posts/"]')).toHaveCount(50);
      await table
        .locator('a[href^="/posts/"]')
        .first()
        .evaluate((link) => (link as HTMLAnchorElement).click());
      await expect(page).toHaveURL(/\/posts\/\d+/);
      const lastBook = await stepNext(page, 3);
      if (via === "back") {
        await page.goBack();
      } else {
        await page.getByRole("link", { name: "Back to Lorebooks" }).click();
      }
      await expect(page).toHaveURL(/\/lorebooks\?/);
      await expect.poll(() => firstRowPostIds(page)).toContain(lastBook);
    }
  });

  test("dense lorebook page layout, jump link and 2500-entry book at 390, 1440 and 2560 px", async ({
    page,
    request,
  }) => {
    const cardId = await cardPost(request, LARGE_LOREBOOK);
    const bookId = await cardLorebook(request, cardId);
    await logIn(page);

    for (const width of [390, 1440, 2560] as const) {
      const height = width === 390 ? 844 : width === 2560 ? 1200 : 900;
      await page.setViewportSize({ width, height });
      await page.goto(`/posts/${bookId}`);

      await expect(
        page.getByRole("heading", { name: LARGE_LOREBOOK, level: 1 }),
      ).toBeVisible();
      await expect(
        page.getByText(
          `Showing ${LARGE_ENTRIES.toLocaleString("en")} of ${LARGE_ENTRIES.toLocaleString("en")} entries`,
        ),
      ).toBeVisible();
      expect(await scrollsSideways(page), `${width}px lorebook page sideways`).toBe(
        false,
      );

      const aside = page.getByRole("complementary", { name: "Details" });
      const bookSection = page.getByRole("region", { name: "Lorebook" });
      const asideBox = await aside.boundingBox();
      const bookBox = await bookSection.boundingBox();
      expect(asideBox && bookBox).toBeTruthy();
      if (asideBox && bookBox) {
        if (width >= 1024) {
          // Left column beside entries
          expect(asideBox.x).toBeLessThan(bookBox.x);
          expect(Math.abs(asideBox.y - bookBox.y)).toBeLessThan(10);
          await expect(
            page.getByRole("link", { name: "Details and linked cards" }),
          ).toBeHidden();
        } else {
          // Entries first, details below, jump link visible
          expect(bookBox.y).toBeLessThan(asideBox.y);
          await expect(
            page.getByRole("link", { name: "Details and linked cards" }),
          ).toBeVisible();
          const filterSize = await page
            .getByRole("searchbox", { name: /Filter entries/ })
            .evaluate((el) => Number.parseFloat(getComputedStyle(el).fontSize));
          expect(filterSize).toBeGreaterThanOrEqual(16);
        }
      }

      // Only entries in view are drawn
      const drawn = await page
        .getByTestId("lorebook-entries")
        .locator("[data-entry]")
        .count();
      expect(drawn).toBeGreaterThan(5);
      expect(drawn).toBeLessThan(80);
    }

    // Open an entry and verify its content and full keys show cleanly
    await page.setViewportSize({ width: 1440, height: 900 });
    const firstEntry = page
      .getByTestId("lorebook-entries")
      .locator("[data-entry]")
      .first();
    const toggle = firstEntry.getByRole("button");
    const rowKeys = firstEntry.locator("[data-slot='entry-row-keys']");
    await expect(rowKeys).toBeVisible();
    // the name, and the mode with the length, as they are in the line
    const placed = () =>
      toggle.evaluate((el) =>
        [el.firstElementChild, el.lastElementChild].map((one) => {
          const box = one?.getBoundingClientRect();
          return [box?.x, box?.y, box?.width];
        }),
      );
    const closed = await placed();
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await expect(firstEntry.locator("[data-slot='entry-all-keys']")).toBeVisible();
    // the keys once, and nothing else in the line moves
    await expect(rowKeys).toBeHidden();
    expect(await placed()).toEqual(closed);
    // on a phone they stay in the line
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(rowKeys).toBeVisible();
    await expect(firstEntry.locator("[data-slot='entry-all-keys']")).toBeHidden();
  });

  test("phone layout at 390 px: single-line breadcrumb with long name, details jump keeps first fact in view, and entry arrow stays beside long name", async ({
    page,
    request,
  }) => {
    const longName = "The Cartographer's Atlas of the Northern Coast";
    const longEntryName =
      "The Cartographer's Atlas of the Northern Coast — Chapter Seven: Harbour Soundings and Tides";
    const cardTag = "e2e_phone_crumb_card";
    const bookTag = "e2e_phone_crumb_book";

    // Create 3 cards so the middle one has both Previous and Next
    const existingCards = await api(
      request,
      "GET",
      `/posts?query=${encodeURIComponent(`${cardTag} kind:card`)}&limit=10&fields=id,card`,
      { user: ADMIN },
    );
    let middleCardId = (
      (existingCards.body.results ?? []) as { id: number; card?: { name?: string } }[]
    ).find((p) => p.card?.name === longName)?.id;
    if (!middleCardId) {
      await upload(
        request,
        "phone-card-1.png",
        pngCard(v3Card({ name: "Phone Card Before", creator: "e2e_phone" }), 9601),
        [cardTag],
      );
      const mid = await upload(
        request,
        "phone-card-2.png",
        pngCard(v3Card({ name: longName, creator: "e2e_phone" }), 9602),
        [cardTag],
      );
      middleCardId = mid.id as number;
      await upload(
        request,
        "phone-card-3.png",
        pngCard(v3Card({ name: "Phone Card After", creator: "e2e_phone" }), 9603),
        [cardTag],
      );
    }

    // Create 3 lorebooks (middle has 200 entries + long entry name) and one hidden NSFW book
    const nsfwTag = "e2e_phone_crumb_nsfw";
    const existingBooks = await api(
      request,
      "GET",
      `/posts?query=${encodeURIComponent(`${bookTag} kind:lorebook`)}&limit=10&fields=id,lorebook,nsfw`,
      { user: ADMIN },
    );
    const existingBookList = (existingBooks.body.results ?? []) as {
      id: number;
      nsfw?: boolean;
      lorebook?: { name?: string };
    }[];
    let middleBookId = existingBookList.find(
      (p) => !p.nsfw && p.lorebook?.name === longName,
    )?.id;
    if (!middleBookId) {
      await ensureBook(request, "Phone Book Before", [bookTag], "Before.");
      const res = await api(request, "POST", "/modules/cards/lorebooks", {
        user: ADMIN,
        data: {
          safety: "safe",
          tags: [bookTag],
          spec: "v3",
          book: {
            name: longName,
            entries: Array.from({ length: 200 }, (_, i) => ({
              name: i === 0 ? longEntryName : `Entry ${i + 1}`,
              keys: i % 3 === 0 ? [`key_${i}`, `harbour_${i}`] : [`key_${i}`],
              content: `Content for entry ${i + 1}.`,
              enabled: true,
              insertion_order: i,
            })),
          },
        },
      });
      expect(res.status).toBe(200);
      middleBookId = (res.body.post as { id: number }).id;
      await ensureBook(request, "Phone Book After", [bookTag], "After.");
    }

    const existingNsfw = await api(
      request,
      "GET",
      `/posts?query=${encodeURIComponent(`${nsfwTag} kind:lorebook`)}&limit=1&fields=id`,
      { user: ADMIN },
    );
    let nsfwBookId = ((existingNsfw.body.results ?? []) as { id: number }[])[0]?.id;
    if (!nsfwBookId) {
      const nsfwBookRes = await api(request, "POST", "/modules/cards/lorebooks", {
        user: ADMIN,
        data: {
          safety: "unsafe",
          tags: ["nsfw", nsfwTag],
          spec: "v3",
          book: {
            name: longName,
            entries: [
              {
                keys: ["secret_phone_crumb"],
                content: "Hidden phone crumb book.",
                enabled: true,
                insertion_order: 1,
              },
            ],
          },
        },
      });
      expect(nsfwBookRes.status).toBe(200);
      nsfwBookId = (nsfwBookRes.body.post as { id: number }).id;
    }

    const largeCardId = await cardPost(request, LARGE_LOREBOOK);
    const largeBookId = await cardLorebook(request, largeCardId);

    await logIn(page);
    await page.setViewportSize({ width: 390, height: 844 });

    // 1a) Card breadcrumb at 390 px with Previous & Next is one row high (<= 48 px)
    await page.goto(`/posts/${middleCardId}?q=${cardTag}&pos=1`);
    await expect(page.getByRole("heading", { name: longName, level: 1 })).toBeVisible();
    await expect(page.getByRole("link", { name: "Previous" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Next" })).toBeVisible();
    const cardCrumbBox = await page
      .getByRole("navigation", { name: "Breadcrumb" })
      .boundingBox();
    expect(cardCrumbBox).toBeTruthy();
    expect(cardCrumbBox?.height, "card breadcrumb <= 48 px").toBeLessThanOrEqual(48);
    expect(await scrollsSideways(page), "card 390px no sideways scroll").toBe(false);

    // 1b) Lorebook breadcrumb at 390 px with Previous & Next is one row high (<= 48 px)
    //     and entry arrow stays on the same line as the long entry name
    await page.goto(`/posts/${middleBookId}?q=${bookTag}&pos=1`);
    await expect(page.getByRole("heading", { name: longName, level: 1 })).toBeVisible();
    await expect(page.getByRole("link", { name: "Previous" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Next" })).toBeVisible();
    const bookCrumbBox = await page
      .getByRole("navigation", { name: "Breadcrumb" })
      .boundingBox();
    expect(bookCrumbBox).toBeTruthy();
    expect(bookCrumbBox?.height, "lorebook breadcrumb <= 48 px").toBeLessThanOrEqual(
      48,
    );
    expect(await scrollsSideways(page), "lorebook 390px no sideways scroll").toBe(
      false,
    );

    // 3) Entry arrow and long entry name stay on one line, name truncated
    const firstEntryBtn = page
      .getByTestId("lorebook-entries")
      .locator("[data-entry='0'] button");
    await expect(firstEntryBtn).toBeVisible();
    const arrowBox = await firstEntryBtn.locator("svg").boundingBox();
    const nameBox = await firstEntryBtn.getByText(longEntryName).boundingBox();
    expect(arrowBox && nameBox).toBeTruthy();
    if (arrowBox && nameBox) {
      const arrowMid = arrowBox.y + arrowBox.height / 2;
      const nameMid = nameBox.y + nameBox.height / 2;
      expect(
        Math.abs(arrowMid - nameMid),
        "arrow and entry name on one line",
      ).toBeLessThanOrEqual(4);
      expect(nameBox.height, "entry name is single line").toBeLessThanOrEqual(26);
    }

    // 2a) "Details and linked cards" jump in 200-entry book keeps first fact in view
    await page.getByRole("link", { name: "Details and linked cards" }).click();
    await page.waitForTimeout(450);
    const firstFact200 = await page
      .getByRole("complementary", { name: "Details" })
      .locator("dt")
      .first()
      .boundingBox();
    expect(firstFact200).toBeTruthy();
    expect(firstFact200?.y, "200-entry first fact top >= 0").toBeGreaterThanOrEqual(0);
    expect(
      (firstFact200?.y ?? 9999) + (firstFact200?.height ?? 0),
      "200-entry first fact in viewport",
    ).toBeLessThanOrEqual(844);

    // 2b) "Details and linked cards" jump in 2500-entry book keeps first fact in view
    await page.goto(`/posts/${largeBookId}`);
    await expect(
      page.getByRole("heading", { name: LARGE_LOREBOOK, level: 1 }),
    ).toBeVisible();
    await page.getByRole("link", { name: "Details and linked cards" }).click();
    await page.waitForTimeout(450);
    const firstFact2500 = await page
      .getByRole("complementary", { name: "Details" })
      .locator("dt")
      .first()
      .boundingBox();
    expect(firstFact2500).toBeTruthy();
    expect(firstFact2500?.y, "2500-entry first fact top >= 0").toBeGreaterThanOrEqual(
      0,
    );
    expect(
      (firstFact2500?.y ?? 9999) + (firstFact2500?.height ?? 0),
      "2500-entry first fact in viewport",
    ).toBeLessThanOrEqual(844);

    // 1c) Hidden NSFW lorebook (no h1): breadcrumb still shows truncated name on one row
    await page.goto(`/posts/${nsfwBookId}?q=${bookTag}`);
    await expect(page.getByRole("region", { name: "Card text hidden" })).toBeVisible();
    const hiddenCrumb = page.getByRole("navigation", { name: "Breadcrumb" });
    await expect(hiddenCrumb.getByText(longName)).toBeVisible();
    const hiddenCrumbBox = await hiddenCrumb.boundingBox();
    expect(hiddenCrumbBox).toBeTruthy();
    expect(
      hiddenCrumbBox?.height,
      "hidden NSFW lorebook breadcrumb <= 48 px",
    ).toBeLessThanOrEqual(48);
    expect(await scrollsSideways(page), "hidden NSFW 390px no sideways scroll").toBe(
      false,
    );
  });
});

test.describe("Lorebook editor", () => {
  async function newBook(request: Parameters<typeof api>[0]): Promise<number> {
    const { status, body } = await api(request, "POST", "/modules/cards/lorebooks", {
      user: ADMIN,
      data: {
        safety: "safe",
        tags: [],
        spec: "v3",
        book: {
          // the site takes the same book only once
          name: `Harbour Notes ${Date.now()}`,
          entries: [
            { id: 1, comment: "Pier", keys: ["pier"], content: "Old.", unknown: [1] },
            { id: 2, comment: "Fog", keys: ["fog", "/a,b/"], content: "Thick." },
          ],
        },
      },
    });
    expect(status).toBe(200);
    return (body.post as { id: number }).id;
  }

  test("edits an entry, adds one and saves both into the document", async ({
    page,
    request,
  }) => {
    const id = await newBook(request);
    await logIn(page);
    await page.goto(`/posts/${id}?filter=pier`);
    await page.getByRole("link", { name: "Edit", exact: true }).click();
    // the lorebook's page stays until the editor is loaded, and has a "Pier" too
    await expect(page.getByRole("button", { name: "Save", exact: true })).toBeVisible();
    await page.getByRole("button", { name: /^Pier/ }).click();
    await page.getByLabel("Position", { exact: true }).selectOption("At depth");
    await page.getByLabel("Depth", { exact: true }).fill("2");
    await page.getByRole("textbox", { name: "Content" }).fill("New.");

    await page.getByRole("button", { name: "Add entry" }).click();
    await expect(page.getByLabel("Name", { exact: true })).toBeFocused();
    await page.keyboard.type("Gull");
    // half-typed as Save is clicked: it is a key all the same
    await page.getByLabel("Keys", { exact: true }).fill("gull");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByText("Saved as version 1.")).toBeInViewport();
    await expect(page.getByRole("button", { name: /^Gull/ })).toBeVisible();

    const { body } = await api(request, "GET", `/post/${id}/document`, { user: ADMIN });
    const { book } = body.data as { book: { entries: unknown[] } };
    expect(book.entries).toEqual([
      {
        id: 1,
        comment: "Pier",
        keys: ["pier"],
        content: "New.",
        unknown: [1],
        position: "after_char",
        extensions: { position: 4, depth: 2 },
      },
      { id: 2, comment: "Fog", keys: ["fog", "/a,b/"], content: "Thick." },
      {
        id: 3,
        enabled: true,
        comment: "Gull",
        keys: ["gull"],
        content: "",
        extensions: {},
        insertion_order: 100,
        constant: false,
        selective: false,
        use_regex: false,
        position: "after_char",
      },
    ]);
  });

  test("moves an entry into a new lorebook, linked to the card of the old one", async ({
    page,
    request,
  }) => {
    const id = await newBook(request);
    const made = await api(request, "POST", "/modules/cards/cards", {
      user: ADMIN,
      data: {
        safety: "safe",
        tags: [],
        card: v3Card({ name: `Harbour Master ${id}`, creator: "" }),
        lorebooks: [id],
      },
    });
    expect(made.status, JSON.stringify(made.body)).toBe(200);
    const cardId = (made.body.post as { id: number }).id;
    const dataOf = async (post: number) => {
      const { body } = await api(request, "GET", `/post/${post}/document`, {
        user: ADMIN,
      });
      return body.data as { lorebooks: number[]; book: Record<string, unknown> };
    };
    const { book: old } = await dataOf(id);
    const [pier, fog] = old.entries as unknown[];

    await logIn(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/posts/${id}/edit`);
    await page.getByRole("button", { name: "Separate entries…" }).click();
    await page.getByText("Pier", { exact: true }).click();
    await expect(page.getByText("1 entry selected")).toBeVisible();
    expect(await scrollsSideways(page)).toBe(false);
    await page.getByRole("button", { name: "Move to new lorebook…" }).click();
    const dialog = page.getByRole("dialog", { name: "Move 1 entry to a new lorebook" });
    await expect(dialog.getByRole("checkbox", { name: /^Link it/ })).toBeChecked();
    await dialog.getByRole("button", { name: "Move", exact: true }).click();
    await expect(page.getByText("1 entry moved to a new lorebook.")).toBeInViewport();
    await expect(page.getByRole("tab", { name: "Entries (1)" })).toBeVisible();

    const link = page.getByRole("link", { name: `${old.name}, part 2` });
    const newId = Number((await link.getAttribute("href"))?.split("/").at(-1));
    expect((await dataOf(newId)).book).toEqual({
      name: `${old.name}, part 2`,
      description: "",
      extensions: {},
      entries: [pier],
    });
    expect((await dataOf(id)).book).toEqual({ ...old, entries: [fog] });
    expect((await dataOf(cardId)).lorebooks).toEqual([id, newId]);
  });

  test("fits a phone with an entry open", async ({ page, request }) => {
    const id = await newBook(request);
    await logIn(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/posts/${id}/edit`);
    await page.getByRole("button", { name: /^Fog/ }).click();
    await page.getByText("More settings").click();
    await page.getByLabel("Position", { exact: true }).selectOption("At depth");
    expect(await scrollsSideways(page)).toBe(false);

    const entries = page.getByTestId("lorebook-entries");
    const small = await entries
      .locator("input, textarea, select")
      .evaluateAll((fields) =>
        fields
          .filter((one) => Number.parseFloat(getComputedStyle(one).fontSize) < 16)
          .map((one) => one.id),
      );
    expect(small, "fields with text under 16 px").toEqual([]);
    const low = await entries
      .locator("button, input, select, summary")
      .evaluateAll((controls) =>
        controls
          // the drawn part of a switch: its label is what is pressed
          .filter((one) => one.getAttribute("data-slot") !== "switch")
          .filter((one) => one.getBoundingClientRect().height < 39.5)
          .map((one) => one.getAttribute("aria-label") ?? one.textContent),
      );
    expect(low, "controls under 40 px").toEqual([]);
  });
});
