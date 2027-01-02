/**
 * Card page in three columns, picture floor and uncropped tall pictures,
 * enlarged lightbox, kept-answer invalidation on listing, and Source code
 * blocks in a real browser.
 */
import { randomInt } from "node:crypto";
import { expect, test } from "@playwright/test";
import { picture, pngCard, v3Card } from "./cards.ts";
import { ADMIN, api, logIn, scrollsSideways, upload } from "./support.ts";

async function uploadImage(
  request: Parameters<typeof api>[0],
  name: string,
  buffer: Buffer,
  tags: string[] = [],
): Promise<number> {
  const post = await upload(request, name, buffer, tags);
  return post.id as number;
}

async function addGallery(
  request: Parameters<typeof api>[0],
  mediaId: number,
  cardId: number,
): Promise<void> {
  const res = await api(request, "POST", "/typed-relations", {
    user: ADMIN,
    data: { from: mediaId, to: cardId, type: "gallery-of" },
  });
  expect(res.status).toBe(200);
}

test.describe("card page three-column layout and picture shapes", () => {
  test("lays out 1/2/3 columns at 390, 1024, 1399, 1400 and 2560 px with 3:4, landscape and 1:6 pictures and 60-char name/tag", async ({
    page,
    request,
  }, testInfo) => {
    const seed = randomInt(1_000_000_000);
    const prefix = `e2e_c82c_${testInfo.project.name}_${seed}`;
    const longTag = `${prefix}_t`.padEnd(60, "x");
    const longName = `CardName${seed}`.padEnd(60, "Z");
    expect(longTag.length).toBe(60);
    expect(longName.length).toBe(60);

    const portraitCard = v3Card({
      name: longName,
      creator: "e2e_layout",
      tags: [longTag],
    });
    const landscapeCard = v3Card({
      name: `Landscape ${seed}`,
      creator: "e2e_layout",
      tags: [`${prefix}_land`],
    });
    const tallCard = v3Card({
      name: `Tall ${seed}`,
      creator: "e2e_layout",
      tags: [`${prefix}_tall`],
    });

    const portraitPost = await upload(
      request,
      `${prefix}_portrait.png`,
      pngCard(portraitCard, seed, 900, 1200),
      [longTag],
    );
    const landscapePost = await upload(
      request,
      `${prefix}_landscape.png`,
      pngCard(landscapeCard, seed + 1, 1200, 675),
      [`${prefix}_land`],
    );
    const tallPost = await upload(
      request,
      `${prefix}_tall.png`,
      pngCard(tallCard, seed + 2, 400, 2400),
      [`${prefix}_tall`],
    );

    const galleryId = await uploadImage(
      request,
      `${prefix}_gal.png`,
      picture(seed + 3, 300, 300),
      [`${prefix}_gal`],
    );
    for (const cardId of [
      portraitPost.id as number,
      landscapePost.id as number,
      tallPost.id as number,
    ]) {
      await addGallery(request, galleryId, cardId);
    }

    const viewports = [
      { width: 390, height: 844, columns: 1 },
      { width: 1024, height: 800, columns: 2 },
      { width: 1399, height: 800, columns: 2 },
      { width: 1400, height: 800, columns: 3 },
      { width: 2560, height: 1200, columns: 3 },
    ] as const;

    for (const vp of viewports) {
      await page.setViewportSize({ width: vp.width, height: vp.height });

      // 1) 3:4 portrait with 60-char name & 60-char tag
      await page.goto(`/posts/${portraitPost.id}`);
      const pictures = page.getByRole("region", { name: "Pictures" });
      const cardRegion = page.getByRole("region", { name: "Card" });
      const details = page.getByRole("complementary", { name: "Details" });
      await expect(pictures.getByRole("heading", { name: "Gallery" })).toBeVisible();
      await expect(
        cardRegion.getByRole("heading", { name: longName, level: 1 }),
      ).toBeVisible();
      await expect(
        details.getByRole("link", { name: new RegExp(`^${longTag} \\d+$`) }),
      ).toBeVisible();
      expect(await scrollsSideways(page), `${vp.width}px portrait sideways`).toBe(
        false,
      );

      const pBox = await pictures.boundingBox();
      const cBox = await cardRegion.boundingBox();
      const dBox = await details.boundingBox();
      expect(pBox && cBox && dBox).toBeTruthy();
      if (pBox && cBox && dBox) {
        if (vp.columns === 1) {
          expect(pBox.y).toBeLessThan(cBox.y);
          expect(cBox.y).toBeLessThan(dBox.y);
          expect(Math.abs(pBox.x - cBox.x)).toBeLessThan(2);
          expect(Math.abs(cBox.x - dBox.x)).toBeLessThan(2);
        } else if (vp.columns === 2) {
          expect(Math.abs(pBox.x - dBox.x)).toBeLessThan(2);
          expect(pBox.y).toBeLessThan(dBox.y);
          expect(cBox.x).toBeGreaterThan(pBox.x + pBox.width - 1);
          expect(Math.abs(pBox.width - 340)).toBeLessThan(2);
        } else {
          expect(dBox.x).toBeLessThan(pBox.x);
          expect(pBox.x).toBeLessThan(cBox.x);
          expect(Math.abs(dBox.y - pBox.y)).toBeLessThan(2);
          expect(Math.abs(pBox.y - cBox.y)).toBeLessThan(2);
          expect(Math.abs(dBox.width - 240)).toBeLessThan(2);
        }
      }

      // 2) Landscape picture: 3:4 floor on >= lg, no floor on 390 px
      await page.goto(`/posts/${landscapePost.id}`);
      const landBtn = page.getByRole("button", { name: "Enlarge the picture" });
      const landImg = landBtn.locator("img");
      await expect(landImg).toBeVisible();
      await expect
        .poll(() => landImg.evaluate((el: HTMLImageElement) => el.naturalWidth))
        .toBe(1200);
      expect(await scrollsSideways(page), `${vp.width}px landscape sideways`).toBe(
        false,
      );
      const landBtnBox = await landBtn.boundingBox();
      const landImgBox = await landImg.boundingBox();
      expect(landBtnBox && landImgBox).toBeTruthy();
      if (landBtnBox && landImgBox) {
        const expectedFloor = (landBtnBox.width * 4) / 3;
        if (vp.columns === 1) {
          // One column: no 3:4 floor, button wraps the landscape image height
          expect(Math.abs(landBtnBox.height - landImgBox.height)).toBeLessThan(2);
          expect(landBtnBox.height).toBeLessThan(expectedFloor - 40);
        } else {
          // 2 or 3 columns: 3:4 floor keeps gallery from riding up, image centred inside
          expect(landBtnBox.height).toBeGreaterThanOrEqual(expectedFloor - 2);
          expect(landImgBox.y).toBeGreaterThan(landBtnBox.y + 10);
        }
      }

      // 3) 1:6 tall picture: shown whole at column width, uncropped, gallery below
      await page.goto(`/posts/${tallPost.id}`);
      const tallBtn = page.getByRole("button", { name: "Enlarge the picture" });
      const tallImg = tallBtn.locator("img");
      await expect(tallImg).toBeVisible();
      await expect
        .poll(() => tallImg.evaluate((el: HTMLImageElement) => el.naturalHeight))
        .toBe(2400);
      expect(await scrollsSideways(page), `${vp.width}px 1:6 sideways`).toBe(false);
      const tallBtnBox = await tallBtn.boundingBox();
      const tallImgBox = await tallImg.boundingBox();
      const galleryHeadingBox = await page
        .getByRole("region", { name: "Pictures" })
        .getByRole("heading", { name: "Gallery" })
        .boundingBox();
      expect(tallBtnBox && tallImgBox && galleryHeadingBox).toBeTruthy();
      if (tallBtnBox && tallImgBox && galleryHeadingBox) {
        // Aspect ratio preserved (~6:1 tall) and never cropped by the frame
        expect(tallImgBox.height / tallImgBox.width).toBeGreaterThan(5.8);
        expect(tallBtnBox.height).toBeGreaterThanOrEqual(tallImgBox.height - 2);
        expect(tallImgBox.width).toBeLessThanOrEqual(400 + 1);
        expect(galleryHeadingBox.y).toBeGreaterThanOrEqual(
          tallBtnBox.y + tallBtnBox.height - 1,
        );
      }
    }
  });
});

test.describe("card lightbox, live listed update and Source code blocks", () => {
  test("enlarges main & gallery (long, hidden NSFW), returns focus, updates Open in Library after listing, and copies exact Source", async ({
    page,
    request,
  }, testInfo) => {
    const seed = randomInt(1_000_000_000);
    const tag = `e2e_lb_${testInfo.project.name}_${seed}`;
    const rawExamples =
      "<START>\n\n{{user}}: Keep blank lines\n{{char}}: Exact copy\n<START>\n  {{char}}: Indented";
    const cardData = v3Card({
      name: `Lightbox Card ${seed}`,
      creator: "e2e_lb",
      tags: [tag],
      entries: 2,
      description: `Line one {{user}} ${"w".repeat(120)}`,
    });
    Object.assign(cardData.data, {
      mes_example: rawExamples,
      nickname: `Nick ${seed}`,
      alternate_greetings: ["", "Third of the card."],
      group_only_greetings: ["Hello, all."],
      extensions: { depth_prompt: { prompt: "Stay dry.", depth: 2, role: "user" } },
    });

    const card1 = await upload(
      request,
      `${tag}_1.png`,
      pngCard(cardData, seed, 600, 800),
      [tag],
    );
    const card2Data = v3Card({
      name: `Lightbox Next ${seed}`,
      creator: "e2e_lb",
      tags: [tag],
    });
    const card2 = await upload(
      request,
      `${tag}_2.png`,
      pngCard(card2Data, seed + 1, 600, 800),
      [tag],
    );
    const card1Id = card1.id as number;
    const card2Id = card2.id as number;

    const galNormalId = await uploadImage(
      request,
      `${tag}_gal1.png`,
      picture(seed + 2, 600, 450),
      [`${tag}_gal`],
    );
    const galLongId = await uploadImage(
      request,
      `${tag}_gal2.png`,
      picture(seed + 3, 500, 3000),
      [`${tag}_gal`],
    );
    const galNsfwId = await uploadImage(
      request,
      `${tag}_gal3.png`,
      picture(seed + 4, 400, 400),
      [`${tag}_gal`, "nsfw"],
    );
    // Get the NSFW gallery post's exact contentUrl so we can prove it is not requested while hidden
    const nsfwPostInfo = await api(
      request,
      "GET",
      `/post/${galNsfwId}?fields=id,contentUrl`,
      { user: ADMIN },
    );
    const nsfwContentUrl = String(nsfwPostInfo.body.contentUrl ?? "");
    expect(nsfwContentUrl).not.toBe("");

    await addGallery(request, galNormalId, card1Id);
    await addGallery(request, galLongId, card1Id);
    await addGallery(request, galNsfwId, card1Id);

    const card1Detail = await api(request, "GET", `/modules/cards/post/${card1Id}`, {
      user: ADMIN,
    });
    const avatarId = (card1Detail.body.avatar as { id: number }).id;

    await logIn(page);
    await page.setViewportSize({ width: 1440, height: 900 });

    const requestedUrls: string[] = [];
    page.on("request", (req) => requestedUrls.push(req.url()));

    // Open card1 from a query that has both card1 and card2 so Prev/Next work
    await page.goto(`/cards?q=${tag}`);
    await page.locator(`a[href^="/posts/${card1Id}"]`).first().click();
    await expect(
      page.getByRole("heading", { name: `Lightbox Card ${seed}`, level: 1 }),
    ).toBeVisible();

    // 1) Main picture initially unlisted -> no arrows, no Open in Library, arrow key doesn't switch post
    const mainPicBtn = page.getByRole("button", { name: "Enlarge the picture" });
    await mainPicBtn.click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Previous picture" })).toHaveCount(
      0,
    );
    await expect(dialog.getByRole("button", { name: "Next picture" })).toHaveCount(0);
    await expect(dialog.getByRole("link", { name: "Open in Library" })).toHaveCount(0);

    // Arrow key while lightbox is open must NOT navigate to the neighbouring card
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("ArrowRight");
    expect(page.url()).toContain(`/posts/${card1Id}`);

    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(mainPicBtn).toBeFocused();

    // 2) Gallery lightbox: 1 of 3 -> long 2 of 3 (vertical scroll, fixed controls) -> hidden NSFW 3 of 3
    const thumb1 = page.getByRole("button", { name: "Enlarge gallery picture 1" });
    await thumb1.click();
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText("Gallery picture 1 of 3");
    await expect(dialog.getByRole("link", { name: "Open in Library" })).toHaveAttribute(
      "href",
      new RegExp(`^/posts/${galNormalId}\\?.*card=${card1Id}`),
    );
    await expect(
      dialog.getByRole("button", { name: "Previous picture" }),
    ).toBeDisabled();

    // Step to 2 of 3 (long 1:6 picture)
    await page.keyboard.press("ArrowRight");
    await expect(dialog).toContainText("Gallery picture 2 of 3");
    const longImg = dialog.locator("img");
    await expect
      .poll(() => longImg.evaluate((el: HTMLImageElement) => el.naturalHeight))
      .toBe(3000);
    const longBox = await longImg.boundingBox();
    expect(longBox && longBox.height > 900).toBe(true);
    // Scroll the stage down and confirm Close and Next stay inside the viewport
    const stage = dialog.locator("[data-slot=lightbox-stage]");
    await stage.evaluate((el) => {
      el.scrollTop = 600;
    });
    const closeBox = await dialog.getByRole("button", { name: "Close" }).boundingBox();
    const nextBox = await dialog
      .getByRole("button", { name: "Next picture" })
      .boundingBox();
    expect(closeBox && closeBox.y >= 0 && closeBox.y + closeBox.height <= 900).toBe(
      true,
    );
    expect(nextBox && nextBox.y >= 0 && nextBox.y + nextBox.height <= 900).toBe(true);

    // Step to 3 of 3 (hidden NSFW) -> full file NOT requested yet
    await page.keyboard.press("ArrowRight");
    await expect(dialog).toContainText("Gallery picture 3 of 3");
    await expect(dialog.getByRole("button", { name: "Next picture" })).toBeDisabled();
    expect(requestedUrls.some((u) => u.includes(nsfwContentUrl))).toBe(false);

    await dialog.getByRole("button", { name: "Show this post" }).click();
    await expect
      .poll(() => requestedUrls.some((u) => u.includes(nsfwContentUrl)))
      .toBe(true);

    // Click beside the picture closes the lightbox and returns focus to thumb1
    const stageBox = await stage.boundingBox();
    expect(stageBox).toBeTruthy();
    if (stageBox) {
      await page.mouse.click(stageBox.x + 8, stageBox.y + 8);
    }
    await expect(dialog).toBeHidden();
    await expect(thumb1).toBeFocused();

    // 3) Open avatar via Images tab -> list it -> step Next -> back to card on Images tab -> Open in Library appears without reload!
    await page.getByRole("tab", { name: /^Images/ }).click();
    const avatarLink = page
      .getByRole("region", { name: "Avatar" })
      .locator(`a[href^="/posts/${avatarId}?"]`);
    await expect(avatarLink).toBeVisible();
    await avatarLink.click();
    await expect(page.getByRole("heading", { name: `Post ${avatarId}` })).toBeVisible();
    const backToCardLink = page.getByRole("link", {
      name: `Back to Lightbox Card ${seed} card`,
    });
    await expect(backToCardLink).toBeVisible();
    await page.getByRole("button", { name: /^Edit/ }).click();
    await page.getByRole("switch", { name: "Listed" }).click();
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByRole("form")).toBeHidden();

    // Verify breadcrumb layout without sideways scroll at 390 and 1440 px
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await expect(backToCardLink).toBeVisible();
      expect(await scrollsSideways(page), `${width}px picture-from-card sideways`).toBe(
        false,
      );
    }

    // Step Next to the first gallery picture, then follow breadcrumb back to the card's Images tab
    await page.getByRole("link", { name: "Next" }).click();
    await expect(
      page.getByRole("heading", { name: `Post ${galNormalId}` }),
    ).toBeVisible();
    await expect(backToCardLink).toBeVisible();
    await backToCardLink.click();
    await expect(
      page.getByRole("heading", { name: `Lightbox Card ${seed}`, level: 1 }),
    ).toBeVisible();
    await expect(page.getByRole("tab", { name: /^Images/ })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect(
      page.getByRole("tabpanel").locator(`a[data-post-id="${galNormalId}"]`).first(),
    ).toBeFocused();

    await page.getByRole("button", { name: "Enlarge the picture" }).click();
    await expect(
      page.getByRole("dialog").getByRole("link", { name: "Open in Library" }),
    ).toHaveAttribute("href", new RegExp(`^/posts/${avatarId}\\?.*card=${card1Id}`));
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toBeHidden();

    // 4) Overview: the creator notes in full, the long texts folded below them
    await page.getByRole("tab", { name: "Overview" }).click();
    const overview = page.getByRole("tabpanel");
    await expect(overview.getByText("Made for the browser tests")).toBeVisible();
    await expect(overview.locator("[data-text]")).toHaveCount(1);
    await page.setViewportSize({ width: 390, height: 844 });
    for (const title of ["Description", "Personality", "Scenario"]) {
      const row = overview.getByRole("button", { name: new RegExp(`^${title}`) });
      await expect(row).toHaveAttribute("aria-expanded", "false");
      expect((await row.boundingBox())?.height).toBeGreaterThanOrEqual(40);
      await row.click();
      await expect(row).toHaveAttribute("aria-expanded", "true");
    }
    await expect(overview.locator("[data-text]")).toHaveCount(4);
    expect(await scrollsSideways(page), "390px overview sideways").toBe(false);
    await page.setViewportSize({ width: 1440, height: 900 });
    const dense = await overview
      .getByRole("button", { name: /^Description/ })
      .boundingBox();
    expect(dense?.height).toBeLessThan(40);

    // 5) Source mode: wrapped monospace code block, whole-field Examples with <START>, Copy works
    await page.getByRole("button", { name: "Source", exact: true }).click();
    expect(await scrollsSideways(page)).toBe(false);
    await page.getByRole("tab", { name: "Examples" }).click();
    const pre = page.getByRole("tabpanel").locator("pre[data-text=source]");
    await expect(pre).toHaveCount(1);
    await expect(pre).toHaveText(rawExamples);
    const fontFamily = await pre.evaluate((el) => getComputedStyle(el).fontFamily);
    expect(fontFamily.toLowerCase()).toMatch(/mono|menlo|consolas|courier/);

    // 6) Greetings by their place in the card, the group-only one last; the
    // Character's Note under Prompts; the nickname in the details
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await page.getByRole("tab", { name: "Greetings (3)" }).click();
      const panel = page.getByRole("tabpanel");
      const next = panel.getByRole("button", { name: "Next greeting" });
      await expect(
        panel.getByRole("heading", { name: "Greeting #1 (Main)" }),
      ).toBeVisible();
      await next.click();
      await expect(panel.getByRole("heading", { name: "Greeting #3" })).toBeVisible();
      await next.click();
      await expect(
        panel.getByRole("heading", { name: "Group greeting #1" }),
      ).toBeVisible();
      await expect(panel.getByText("Only in group chats")).toBeVisible();
      await expect(panel.getByText("Hello, all.")).toBeVisible();
      expect(await scrollsSideways(page), `${width}px greetings sideways`).toBe(false);
      await page.getByRole("tab", { name: "Prompts" }).click();
      await expect(
        panel.getByRole("heading", { name: "Character's Note" }),
      ).toBeVisible();
      await expect(panel.getByText("Depth 2, as user")).toBeVisible();
      await expect(panel.getByText("Stay dry.")).toBeVisible();
      expect(await scrollsSideways(page), `${width}px prompts sideways`).toBe(false);
    }
    await expect(
      page.getByRole("complementary", { name: "Details" }).getByText(`Nick ${seed}`),
    ).toBeVisible();

    // 7) Arrow key after closing lightbox (focus outside tablist) navigates to the neighbouring card
    await page.getByRole("button", { name: "Enlarge the picture" }).focus();
    await page.keyboard.press("ArrowLeft");
    await expect(page).toHaveURL(new RegExp(`/posts/${card2Id}\\?`));
  });
});
