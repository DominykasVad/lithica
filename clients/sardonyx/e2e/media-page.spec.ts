/**
 * Media post page and list history in a real browser:
 * - History & Back-to-list after Previous/Next (auto load, 100/page including
 *   across a page border, Library, Cards, Lorebooks, browser Back and Back link,
 *   and without Next returning to the old place).
 * - Picture fitting and full-size zoom (landscape, portrait, small, 1:6 very
 *   long, JPEG with EXIF orientation 6) at 375, 1280 and 2560 px.
 * - Field font sizes >= 16 px at 390 px, including in the edit form.
 */
import { expect, type Page, test } from "@playwright/test";
import { jpegOrientation6, picture, pngCard, v3Card } from "./cards.ts";
import { ADMIN, api, BULK_TAG, logIn, postId, scrollsSideways } from "./support.ts";

/** Post IDs of the tiles currently in the first visual row in view. */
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

async function uploadMediaOnce(
  request: Parameters<typeof api>[0],
  name: string,
  mimeType: string,
  buffer: Buffer,
  tag: string,
): Promise<number> {
  const made = await api(request, "POST", "/posts", {
    user: ADMIN,
    multipart: {
      metadata: JSON.stringify({ safety: "safe", tags: [tag] }),
      content: { name, mimeType, buffer },
    },
  });
  if (made.status === 200) {
    return made.body.id as number;
  }
  if (made.body.name !== "PostAlreadyUploadedError") {
    throw new Error(`could not upload ${name}: ${JSON.stringify(made.body)}`);
  }
  return postId(request, tag);
}

async function ensureLorebooks(
  request: Parameters<typeof api>[0],
  tag: string,
  count: number,
): Promise<void> {
  const existing = await api(
    request,
    "GET",
    `/posts?query=${encodeURIComponent(`${tag} kind:lorebook`)}&limit=1&fields=id`,
    { user: ADMIN },
  );
  if (Number(existing.body.total ?? 0) >= count) {
    return;
  }
  for (let i = 0; i < count; i++) {
    const card = v3Card({
      name: `History Book Card ${i + 1}`,
      creator: "e2e_history",
      tags: [tag],
      entries: 2 + i,
    });
    const buf = pngCard(card, 9400 + i);
    const made = await api(request, "POST", "/posts", {
      user: ADMIN,
      multipart: {
        metadata: JSON.stringify({ safety: "safe", tags: [tag] }),
        content: {
          name: `history-book-${i + 1}.png`,
          mimeType: "image/png",
          buffer: buf,
        },
      },
    });
    if (made.status !== 200 && made.body.name !== "PostAlreadyUploadedError") {
      throw new Error(`could not upload card ${i}: ${JSON.stringify(made.body)}`);
    }
  }
  // Wait briefly for card conversion / lorebook extraction if any, then tag the lorebooks
  const cards = await api(
    request,
    "GET",
    `/posts?query=${encodeURIComponent(`${tag} kind:card`)}&limit=20&fields=id`,
    { user: ADMIN },
  );
  const cardRows = (cards.body.results ?? []) as { id: number }[];
  for (const row of cardRows) {
    const detail = await api(request, "GET", `/modules/cards/post/${row.id}`, {
      user: ADMIN,
    });
    const books = (detail.body.lorebooks ?? []) as { id: number }[];
    for (const book of books) {
      const post = await api(
        request,
        "GET",
        `/post/${book.id}?fields=id,version,tags`,
        {
          user: ADMIN,
        },
      );
      const currentTags = ((post.body.tags ?? []) as { names?: string[] }[])
        .map((t) => t.names?.[0] ?? "")
        .filter(Boolean);
      if (!currentTags.includes(tag)) {
        await api(request, "PUT", `/post/${book.id}`, {
          user: ADMIN,
          data: { version: post.body.version, tags: [...currentTags, tag] },
        });
      }
    }
  }
}

test.describe("history and Back to list after Previous/Next", () => {
  test("auto load: Next three times then Back and Back link land on the last post's row; without Next keeps old place", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`/library?q=${BULK_TAG}`);
    const results = page.getByRole("region", { name: "Results" });
    await expect(results.locator('a[href^="/posts/"]').first()).toBeVisible();

    // 1) Browser Back after Next x3
    await results.locator('a[href^="/posts/"]').first().click();
    await expect(page).toHaveURL(/\/posts\/\d+/);
    const lastId = await stepNext(page, 3);
    await page.goBack();
    await expect(page).toHaveURL(/\/library\?/);
    await expect.poll(() => firstRowPostIds(page)).toContain(lastId);

    // 2) "Back to Library" link after Next x3
    await page.goto(`/library?q=${BULK_TAG}`);
    await expect(results.locator('a[href^="/posts/"]').first()).toBeVisible();
    await results.locator('a[href^="/posts/"]').first().click();
    await expect(page).toHaveURL(/\/posts\/\d+/);
    const lastIdLink = await stepNext(page, 3);
    await page.getByRole("link", { name: "Back to Library" }).click();
    await expect(page).toHaveURL(/\/library\?/);
    await expect.poll(() => firstRowPostIds(page)).toContain(lastIdLink);

    // 3) Without Next: browser Back returns to the old scrolled place
    await page.goto(`/library?q=${BULK_TAG}&at=40`);
    await expect(page.getByText(/41 of/)).toBeVisible();
    const beforeRow = await firstRowPostIds(page);
    // Click via DOM so Playwright does not scroll the tile into view before navigating away.
    await results
      .locator(`a[href^="/posts/${beforeRow[0]}"]`)
      .first()
      .evaluate((link) => (link as HTMLAnchorElement).click());
    await expect(page).toHaveURL(new RegExp(`/posts/${beforeRow[0]}\\?`));
    await page.goBack();
    await expect(page).toHaveURL(/\/library\?/);
    await expect.poll(() => firstRowPostIds(page)).toEqual(beforeRow);
  });

  test("100 per page: Next three times (within page and across page border) then Back and Back link; without Next keeps old place", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`/library?q=${BULK_TAG}`);
    await page.getByLabel("Per page").selectOption("100");
    const results = page.getByRole("region", { name: "Results" });
    const tiles = results.locator('a[href^="/posts/"]');
    await expect(tiles).toHaveCount(100);

    // 1) Within page 1: open tile 0, Next x3 -> pos 3 (row 1 on 2-col Large grid), browser Back
    await tiles.nth(0).click();
    await expect(page).toHaveURL(/\/posts\/\d+/);
    const pos3Id = await stepNext(page, 3);
    await page.goBack();
    await expect(page).toHaveURL(/\/library\?/);
    await expect(tiles).toHaveCount(100);
    await expect.poll(() => firstRowPostIds(page)).toContain(pos3Id);

    // 2) Across page border (pos 98 -> Next x3 -> pos 101, page 2!): browser Back
    await page.goto(`/library?q=${BULK_TAG}`);
    await expect(tiles).toHaveCount(100);
    await tiles.nth(98).scrollIntoViewIfNeeded();
    await tiles.nth(98).click();
    await expect(page).toHaveURL(/\/posts\/\d+/);
    const page2Id = await stepNext(page, 3);
    await page.goBack();
    await expect(page).toHaveURL(/\/library\?.*at=100/);
    await expect.poll(() => firstRowPostIds(page)).toContain(page2Id);

    // 3) Across page border with "Back to Library" link (pos 99 -> Next x3 -> pos 102, row 1 of page 2)
    await page.goto(`/library?q=${BULK_TAG}`);
    await expect(tiles).toHaveCount(100);
    await tiles.nth(99).scrollIntoViewIfNeeded();
    await tiles.nth(99).click();
    await expect(page).toHaveURL(/\/posts\/\d+/);
    const page2Row1Id = await stepNext(page, 3);
    await page.getByRole("link", { name: "Back to Library" }).click();
    await expect(page).toHaveURL(/\/library\?.*at=100/);
    await expect.poll(() => firstRowPostIds(page)).toContain(page2Row1Id);

    // 4) Without Next: browser Back restores the old scrolled place on page 1
    await page.goto(`/library?q=${BULK_TAG}`);
    await expect(tiles).toHaveCount(100);
    await page.evaluate(() => window.scrollTo(0, 2200));
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(2000);
    // Pick a tile in view (top >= 0) and click via DOM so Playwright does not
    // scroll the page before navigating away (a tall tile can extend past the viewport).
    const inViewIndex = await tiles.evaluateAll((links) =>
      links.findIndex((link) => link.getBoundingClientRect().top >= 0),
    );
    expect(inViewIndex).toBeGreaterThan(0);
    const oldRow = await firstRowPostIds(page);
    await tiles
      .nth(inViewIndex)
      .evaluate((link) => (link as HTMLAnchorElement).click());
    await expect(page).toHaveURL(/\/posts\/\d+\?/);
    await page.goBack();
    await expect(page).toHaveURL(/\/library\?/);
    await expect.poll(() => firstRowPostIds(page)).toEqual(oldRow);
  });

  test("Cards and Lorebooks: Next three times then Back and Back link land on the last post's row", async ({
    page,
    request,
  }) => {
    const tag = "e2e_history_book";
    await ensureLorebooks(request, tag, 6);
    await logIn(page);

    // Cards (use 1024 px so Large tiles are 2 columns and pos 3 is on row 1)
    await page.setViewportSize({ width: 1024, height: 800 });
    const results = page.getByRole("region", { name: "Results" });

    for (const via of ["back", "link"] as const) {
      await page.goto(`/cards?q=${tag}`);
      await expect(results.locator('a[href^="/posts/"]').first()).toBeVisible();
      await results.locator('a[href^="/posts/"]').first().click();
      await expect(page).toHaveURL(/\/posts\/\d+/);
      const lastCard = await stepNext(page, 3);
      if (via === "back") {
        await page.goBack();
      } else {
        await page.getByRole("link", { name: "Back to Cards" }).click();
      }
      await expect(page).toHaveURL(/\/cards\?/);
      await expect.poll(() => firstRowPostIds(page)).toContain(lastCard);
    }

    // Lorebooks (1-column table: 30 px rows from md up, 48 px below md;
    // create enough rows so row 3 can scroll to the top of the viewport)
    for (let i = 0; i < 20; i++) {
      await api(request, "POST", "/modules/cards/lorebooks", {
        user: ADMIN,
        data: {
          safety: "safe",
          tags: [tag],
          spec: "v3",
          book: {
            name: `History Table Book ${i + 1}`,
            entries: [
              {
                keys: [`hist_${i}`],
                content: `Table history entry ${i}`,
                enabled: true,
                insertion_order: i,
              },
            ],
          },
        },
      });
    }
    await page.setViewportSize({ width: 1024, height: 500 });
    for (const via of ["back", "link"] as const) {
      await page.goto(`/lorebooks?q=${tag}`);
      await expect(results.locator('a[href^="/posts/"]').first()).toBeVisible();
      await results.locator('a[href^="/posts/"]').first().click();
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
});

test.describe("media picture fit, full size and mobile fields", () => {
  test("fits landscape, portrait, small, 1:6 and EXIF orientation 6 pictures at 375, 1280 and 2560 px", async ({
    page,
    request,
  }) => {
    const landscapeId = await uploadMediaOnce(
      request,
      "e2e-landscape.png",
      "image/png",
      picture(9501, 2400, 1600),
      "e2e_media_landscape",
    );
    const portraitId = await uploadMediaOnce(
      request,
      "e2e-portrait.png",
      "image/png",
      picture(9502, 1600, 2400),
      "e2e_media_portrait",
    );
    const smallId = await uploadMediaOnce(
      request,
      "e2e-small.png",
      "image/png",
      picture(9503, 200, 150),
      "e2e_media_small",
    );
    const longId = await uploadMediaOnce(
      request,
      "e2e-long.png",
      "image/png",
      picture(9504, 800, 4800),
      "e2e_media_long",
    );
    const rotatedId = await uploadMediaOnce(
      request,
      "e2e-orient6.jpg",
      "image/jpeg",
      jpegOrientation6(9505, 1600, 900),
      "e2e_media_orient6",
    );

    const shapes = [
      {
        name: "landscape",
        id: landscapeId,
        expectW: 2400,
        expectH: 1600,
        veryLong: false,
        small: false,
      },
      {
        name: "portrait",
        id: portraitId,
        expectW: 1600,
        expectH: 2400,
        veryLong: false,
        small: false,
      },
      {
        name: "small",
        id: smallId,
        expectW: 200,
        expectH: 150,
        veryLong: false,
        small: true,
      },
      {
        name: "1:6",
        id: longId,
        expectW: 800,
        expectH: 4800,
        veryLong: true,
        small: false,
      },
      {
        name: "orientation 6",
        id: rotatedId,
        expectW: 900,
        expectH: 1600,
        veryLong: false,
        small: false,
      },
    ] as const;

    for (const width of [375, 1280, 2560] as const) {
      const height = width === 375 ? 812 : width === 1280 ? 800 : 1200;
      await page.setViewportSize({ width, height });

      for (const shape of shapes) {
        await page.goto(`/posts/${shape.id}`);
        const pictureRegion = page.getByRole("region", { name: "Picture" });
        const img = pictureRegion.locator("img");
        await expect(img).toBeVisible();
        await expect
          .poll(() =>
            img.evaluate((el: HTMLImageElement) => ({
              nw: el.naturalWidth,
              nh: el.naturalHeight,
            })),
          )
          .toEqual({ nw: shape.expectW, nh: shape.expectH });

        // Fitted: no sideways scrolling, never enlarged beyond natural size
        expect(await scrollsSideways(page), `${width}px ${shape.name} fitted`).toBe(
          false,
        );
        const fittedBox = await img.boundingBox();
        const regionBox = await pictureRegion.boundingBox();
        expect(fittedBox && regionBox).toBeTruthy();
        if (!fittedBox || !regionBox) {
          continue;
        }
        expect(fittedBox.width).toBeLessThanOrEqual(shape.expectW + 1);
        expect(fittedBox.height).toBeLessThanOrEqual(shape.expectH + 1);
        expect(fittedBox.width).toBeLessThanOrEqual(regionBox.width + 1);
        expect(fittedBox.height).toBeLessThanOrEqual(height);

        const zoomBtn = page.getByRole("button", {
          name: "Show the picture at full size",
        });
        if (shape.small) {
          await expect(zoomBtn).toHaveCount(0);
          expect(Math.round(fittedBox.width)).toBe(shape.expectW);
          expect(Math.round(fittedBox.height)).toBe(shape.expectH);
          continue;
        }

        // Larger than fitted at all three viewports -> zoom offered
        await expect(zoomBtn).toBeVisible();
        await zoomBtn.click();
        await expect(
          page.getByRole("button", { name: "Fit the picture to the page" }),
        ).toBeVisible();
        const fullBox = await img.boundingBox();
        expect(fullBox).toBeTruthy();
        if (!fullBox) {
          continue;
        }
        if (shape.veryLong) {
          // 1:6 expands to free width (never enlarged beyond 800 px) with NO sideways scroll
          const expectedW = Math.min(shape.expectW, regionBox.width);
          expect(Math.abs(fullBox.width - expectedW)).toBeLessThan(3);
          expect(fullBox.height).toBeGreaterThan(height);
          expect(
            await scrollsSideways(page),
            `${width}px 1:6 full must not scroll sideways`,
          ).toBe(false);
        } else {
          // Normal shapes expand to full natural size
          expect(Math.abs(fullBox.width - shape.expectW)).toBeLessThan(2);
          expect(Math.abs(fullBox.height - shape.expectH)).toBeLessThan(2);
        }
      }
    }
  });

  test("field text is at least 16 px at 390 px, including in the edit form and share dialog", async ({
    page,
    request,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const id = await postId(request, BULK_TAG);
    await logIn(page);
    await page.goto(`/posts/${id}`);

    await page.getByRole("button", { name: /^Edit/ }).click();
    const form = page.getByRole("form", { name: `Edit post ${id}` });
    await expect(form).toBeVisible();
    const editSizes = await form
      .locator("input:not([type=checkbox]):not([type=radio]), textarea, select")
      .evaluateAll((elements) =>
        elements.map((el) => ({
          tag: el.tagName.toLowerCase(),
          id: el.id,
          size: Number.parseFloat(getComputedStyle(el).fontSize),
        })),
      );
    expect(editSizes.length).toBeGreaterThanOrEqual(2);
    for (const one of editSizes) {
      expect(one.size, `edit ${one.tag}#${one.id}`).toBeGreaterThanOrEqual(16);
    }
    await form.getByRole("button", { name: "Cancel" }).click();

    await page.getByRole("button", { name: "Share" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    const shareSizes = await dialog
      .locator("input:not([type=checkbox]):not([type=radio]), textarea, select")
      .evaluateAll((elements) =>
        elements.map((el) => ({
          tag: el.tagName.toLowerCase(),
          id: el.id,
          size: Number.parseFloat(getComputedStyle(el).fontSize),
        })),
      );
    expect(shareSizes.length).toBeGreaterThanOrEqual(2);
    for (const one of shareSizes) {
      expect(one.size, `share ${one.tag}#${one.id}`).toBeGreaterThanOrEqual(16);
    }
  });

  test("wraps a 60-character tag and a long Used in card name inside the column at 390 and 1440 px", async ({
    page,
    request,
  }) => {
    const longTag = "e2e_very_long_unbroken_tag_name_for_column_wrapping_check_60";
    expect(longTag.length).toBe(60);
    const longCardName =
      "UnbrokenLongCardNameThatMustWrapInsideTheMediaPageColumnWidth";

    const mediaId = await uploadMediaOnce(
      request,
      "e2e-long-tag.png",
      "image/png",
      picture(9506, 1200, 900),
      longTag,
    );
    const cardBuf = pngCard(
      v3Card({ name: longCardName, creator: "e2e_wrap", tags: ["e2e_wrap_card"] }),
      9507,
    );
    const cardUpload = await api(request, "POST", "/posts", {
      user: ADMIN,
      multipart: {
        metadata: JSON.stringify({ safety: "safe", tags: ["e2e_wrap_card"] }),
        content: {
          name: "e2e-wrap-card.png",
          mimeType: "image/png",
          buffer: cardBuf,
        },
      },
    });
    const cardId =
      cardUpload.status === 200
        ? (cardUpload.body.id as number)
        : await postId(request, "e2e_wrap_card kind:card");
    await api(request, "POST", "/typed-relations", {
      user: ADMIN,
      data: { from: mediaId, to: cardId, type: "gallery-of" },
    });

    await logIn(page);
    for (const width of [390, 1440] as const) {
      await page.setViewportSize({ width, height: 844 });
      await page.goto(`/posts/${mediaId}`);
      const details = page.getByRole("complementary", { name: "Details" });
      const tagLink = details.getByRole("link", {
        name: new RegExp(`^${longTag} \\d+$`),
      });
      const cardLink = details.getByRole("link", { name: longCardName });
      await expect(tagLink).toBeVisible();
      await expect(cardLink).toBeVisible();

      expect(await scrollsSideways(page), `${width}px no sideways scroll`).toBe(false);
      const asideBox = await details.boundingBox();
      const tagBox = await tagLink.boundingBox();
      const cardBox = await cardLink.boundingBox();
      expect(asideBox && tagBox && cardBox).toBeTruthy();
      if (asideBox && tagBox && cardBox) {
        expect(tagBox.x, `${width}px tag left`).toBeGreaterThanOrEqual(asideBox.x - 1);
        expect(tagBox.x + tagBox.width, `${width}px tag right`).toBeLessThanOrEqual(
          asideBox.x + asideBox.width + 1,
        );
        expect(
          cardBox.x + cardBox.width,
          `${width}px card name right`,
        ).toBeLessThanOrEqual(asideBox.x + asideBox.width + 1);
      }
    }
  });

  test("tag field clouds and text switch: edits tags, meets mobile sizes, and 99 tags do not scroll sideways at 390 px", async ({
    page,
    request,
    browser,
    baseURL,
  }) => {
    const manyTags = Array.from(
      { length: 99 },
      (_, i) => `e2e_tf_${String(i).padStart(2, "0")}`,
    );
    const made = await api(request, "POST", "/posts", {
      user: ADMIN,
      multipart: {
        metadata: JSON.stringify({ safety: "safe", tags: manyTags }),
        content: {
          name: "e2e-tag-field-99.png",
          mimeType: "image/png",
          buffer: picture(9508, 800, 600),
        },
      },
    });
    const mediaId =
      made.status === 200
        ? (made.body.id as number)
        : await postId(request, "e2e_tf_00");

    await logIn(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/posts/${mediaId}`);
    await page.getByRole("button", { name: /^Edit/ }).click();
    const form = page.getByRole("form", { name: `Edit post ${mediaId}` });
    await expect(form).toBeVisible();

    const list = form.getByRole("list", { name: "Selected tags" });
    await expect(list.getByRole("listitem")).toHaveCount(99);
    expect(await scrollsSideways(page), "99 tags at 390px no sideways scroll").toBe(
      false,
    );

    const input = form.getByRole("combobox", { name: "Tags" });
    const fontSize = await input.evaluate((el) =>
      Number.parseFloat(getComputedStyle(el).fontSize),
    );
    expect(fontSize).toBeGreaterThanOrEqual(16);

    const removeBtn = form.getByRole("button", { name: "Remove e2e_tf_00" });
    const removeBox = await removeBtn.boundingBox();
    expect(removeBox).toBeTruthy();
    if (removeBox) {
      expect(removeBox.height).toBeGreaterThanOrEqual(40);
    }

    // Remove one tag, half-type another, switch to Text and back keeping everything
    await removeBtn.click();
    await input.fill("e2e_tf_added");
    await form.getByRole("button", { name: "Text" }).click();
    const textarea = form.getByRole("textbox", { name: /^Tags/ });
    await expect(textarea).toHaveValue(/e2e_tf_added/);
    await form.getByRole("button", { name: "Tags" }).click();
    await expect(
      form.getByRole("button", { name: "Remove e2e_tf_added" }),
    ).toBeVisible();

    await form.getByRole("button", { name: "Save" }).click();
    await expect(form).toBeHidden();
    await expect(page.getByRole("link", { name: /^e2e_tf_added \d+$/ })).toBeVisible();

    // Long half-typed tag + pointer press/release on Save must not lose the click
    const longHalfTyped = "e2e_tf_long_half_typed_tag_that_wraps_to_a_new_line";
    await page.getByRole("button", { name: /^Edit/ }).click();
    await expect(form).toBeVisible();
    await form.getByRole("combobox", { name: "Tags" }).fill(longHalfTyped);
    const saveBtn = form.getByRole("button", { name: "Save" });
    await saveBtn.scrollIntoViewIfNeeded();
    const saveBox = await saveBtn.boundingBox();
    expect(saveBox).toBeTruthy();
    if (saveBox) {
      await page.mouse.move(
        saveBox.x + saveBox.width / 2,
        saveBox.y + saveBox.height / 2,
      );
      await page.mouse.down();
      await page.mouse.up();
    }
    await expect(form).toBeHidden();
    await expect(
      page.getByRole("link", { name: new RegExp(`^${longHalfTyped} \\d+$`) }),
    ).toBeVisible();

    // Same with a touch tap (hasTouch without isMobile works in Chromium and Firefox)
    const longTouchTag = "e2e_tf_long_touch_half_typed_tag_that_wraps_to_a_line";
    const touchContext = await browser.newContext({
      hasTouch: true,
      viewport: { width: 390, height: 844 },
      baseURL,
    });
    try {
      const touchPage = await touchContext.newPage();
      await logIn(touchPage);
      await touchPage.goto(`/posts/${mediaId}`);
      await touchPage.getByRole("button", { name: /^Edit/ }).click();
      const touchForm = touchPage.getByRole("form", {
        name: `Edit post ${mediaId}`,
      });
      await expect(touchForm).toBeVisible();
      await touchForm.getByRole("combobox", { name: "Tags" }).fill(longTouchTag);
      const touchSave = touchForm.getByRole("button", { name: "Save" });
      await touchSave.scrollIntoViewIfNeeded();
      const touchSaveBox = await touchSave.boundingBox();
      expect(touchSaveBox).toBeTruthy();
      if (touchSaveBox) {
        await touchPage.touchscreen.tap(
          touchSaveBox.x + touchSaveBox.width / 2,
          touchSaveBox.y + touchSaveBox.height / 2,
        );
      }
      await expect(touchForm).toBeHidden();
      await expect(
        touchPage.getByRole("link", { name: new RegExp(`^${longTouchTag} \\d+$`) }),
      ).toBeVisible();
    } finally {
      await touchContext.close();
    }

    // Restore original tags so re-runs stay idempotent
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/posts/${mediaId}`);
    await page.getByRole("button", { name: /^Edit/ }).click();
    await expect(form).toBeVisible();
    const desktopRemove = form
      .getByRole("button", { name: "Remove e2e_tf_added" })
      .first();
    const desktopBox = await desktopRemove.boundingBox();
    expect(desktopBox).toBeTruthy();
    if (desktopBox) {
      expect(desktopBox.height).toBeLessThanOrEqual(28);
    }
    await desktopRemove.click();
    await form.getByRole("button", { name: `Remove ${longHalfTyped}` }).click();
    await form.getByRole("button", { name: `Remove ${longTouchTag}` }).click();
    await form.getByRole("combobox", { name: "Tags" }).fill("e2e_tf_00");
    await form.getByRole("combobox", { name: "Tags" }).press("Enter");
    await form.getByRole("button", { name: "Save" }).click();
    await expect(form).toBeHidden();

    // Same long half-typed tag saved by mouse.down()/mouse.up() in the card editor
    const cardBuf = pngCard(
      v3Card({
        name: "Tag Field Half-Typed Card",
        creator: "e2e_tf_card",
        tags: ["e2e_tf_card_tag"],
      }),
      9509,
    );
    const cardUpload = await api(request, "POST", "/posts", {
      user: ADMIN,
      multipart: {
        metadata: JSON.stringify({ safety: "safe", tags: ["e2e_tf_card_tag"] }),
        content: {
          name: "e2e-tag-field-card.png",
          mimeType: "image/png",
          buffer: cardBuf,
        },
      },
    });
    const cardId =
      cardUpload.status === 200
        ? (cardUpload.body.id as number)
        : await postId(request, "e2e_tf_card_tag kind:card");
    const cardHalfTyped = `e2e_tf_card_long_half_typed_${Date.now()}`;
    await page.goto(`/posts/${cardId}/edit?tab=details`);
    await page.getByRole("combobox", { name: "Tags" }).fill(cardHalfTyped);
    const cardSave = page.getByRole("button", { name: "Save" });
    await cardSave.scrollIntoViewIfNeeded();
    const cardSaveBox = await cardSave.boundingBox();
    expect(cardSaveBox).toBeTruthy();
    if (cardSaveBox) {
      await page.mouse.move(
        cardSaveBox.x + cardSaveBox.width / 2,
        cardSaveBox.y + cardSaveBox.height / 2,
      );
      await page.mouse.down();
      await page.mouse.up();
    }
    await expect(page).toHaveURL(new RegExp(`/posts/${cardId}$`));
    await expect(
      page.getByRole("link", { name: new RegExp(`^${cardHalfTyped} \\d+$`) }),
    ).toBeVisible();
  });
});
