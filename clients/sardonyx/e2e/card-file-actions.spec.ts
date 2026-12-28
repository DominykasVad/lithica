/** Browser tests for card export, file replacement and original file deletion. */
import { randomInt } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { picture, pngCard, v3Card } from "./cards.ts";
import { ADMIN, api, logIn, scrollsSideways, upload } from "./support.ts";

const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

function readPngChunk(pngBytes: Buffer, keyword: string): Record<string, unknown> {
  expect(pngBytes.subarray(0, 8)).toEqual(PNG_SIGNATURE);
  let offset = 8;
  while (offset + 12 <= pngBytes.length) {
    const length = pngBytes.readUInt32BE(offset);
    const type = pngBytes.subarray(offset + 4, offset + 8).toString("latin1");
    const data = pngBytes.subarray(offset + 8, offset + 8 + length);
    if (type === "tEXt") {
      const nul = data.indexOf(0);
      if (nul !== -1 && data.subarray(0, nul).toString("latin1") === keyword) {
        const b64 = data.subarray(nul + 1).toString("ascii");
        return JSON.parse(Buffer.from(b64, "base64").toString("utf8")) as Record<
          string,
          unknown
        >;
      }
    }
    if (type === "IEND") {
      break;
    }
    offset += 12 + length;
  }
  throw new Error(`PNG chunk ${keyword} not found`);
}

test("export PNG, CHARX and JSON through the export dialog", async ({
  page,
  request,
}, testInfo) => {
  const seed = randomInt(1_000_000_000);
  const tag = `e2e_export_${testInfo.project.name}_${seed}`;
  const name = `Exportable ${seed}`;
  const card = v3Card({ name, creator: "e2e_author", tags: [tag] });
  const post = await upload(request, `${tag}.png`, pngCard(card, seed), [tag]);
  const id = post.id as number;

  await logIn(page);
  await page.goto(`/posts/${id}`);
  await expect(page.getByRole("heading", { name, level: 1 })).toBeVisible();

  // PNG (default: V3 + V2)
  await page.getByRole("button", { name: "Export…" }).click();
  let dialog = page.getByRole("dialog", { name: "Export card" });
  await expect(dialog).toBeVisible();
  const [pngDownload] = await Promise.all([
    page.waitForEvent("download"),
    dialog.getByRole("button", { name: "Export" }).click(),
  ]);
  expect(pngDownload.suggestedFilename()).toMatch(/\.png$/);
  const pngBytes = await readFile((await pngDownload.path()) as string);
  const ccv3 = readPngChunk(pngBytes, "ccv3");
  const chara = readPngChunk(pngBytes, "chara");
  expect((ccv3.data as { name: string }).name).toBe(name);
  expect((chara.data as { name: string }).name).toBe(name);
  await expect(dialog).toBeHidden();

  // CHARX (V3 only)
  await page.getByRole("button", { name: "Export…" }).click();
  dialog = page.getByRole("dialog", { name: "Export card" });
  await dialog.getByRole("radio", { name: "CHARX" }).click();
  const [charxDownload] = await Promise.all([
    page.waitForEvent("download"),
    dialog.getByRole("button", { name: "Export" }).click(),
  ]);
  expect(charxDownload.suggestedFilename()).toMatch(/\.charx$/);
  const charxBytes = await readFile((await charxDownload.path()) as string);
  expect(charxBytes.subarray(0, 2).toString("ascii")).toBe("PK");
  expect(charxBytes.includes(Buffer.from("card.json"))).toBe(true);
  await expect(dialog).toBeHidden();

  // JSON (V3 default)
  await page.getByRole("button", { name: "Export…" }).click();
  dialog = page.getByRole("dialog", { name: "Export card" });
  await dialog.getByRole("radio", { name: "JSON" }).click();
  const [jsonDownload] = await Promise.all([
    page.waitForEvent("download"),
    dialog.getByRole("button", { name: "Export" }).click(),
  ]);
  expect(jsonDownload.suggestedFilename()).toMatch(/\.json$/);
  const jsonBytes = await readFile((await jsonDownload.path()) as string);
  const parsed = JSON.parse(jsonBytes.toString("utf8")) as {
    spec: string;
    data: { name: string };
  };
  expect(parsed.spec).toBe("chara_card_v3");
  expect(parsed.data.name).toBe(name);
});

test("replace with a different PNG shows both pictures, similarity, kept post and new version", async ({
  page,
  request,
}, testInfo) => {
  const seed = randomInt(1_000_000_000);
  const tag = `e2e_replace_diff_${testInfo.project.name}_${seed}`;
  const name = `Replaceable ${seed}`;
  const v0 = v3Card({
    name,
    creator: "e2e_author",
    description: `First description ${seed}.`,
    tags: [tag],
  });
  const post = await upload(request, `${tag}_v0.png`, pngCard(v0, seed), [tag]);
  const id = post.id as number;

  const v1 = v3Card({
    name,
    creator: "e2e_author",
    description: `Replaced description ${seed}.`,
    tags: [tag],
  });
  const v1Buffer = pngCard(v1, seed + 1);

  await logIn(page);
  await page.goto(`/posts/${id}`);
  await page.getByRole("button", { name: /^Description/ }).click();
  await expect(page.getByText(`First description ${seed}.`)).toBeVisible();

  await page.getByRole("button", { name: "Replace file…" }).click();
  const dialog = page.getByRole("dialog", { name: "Replace the file" });
  await dialog.getByLabel("Card file (PNG or CHARX)").setInputFiles({
    name: `${tag}_v1.png`,
    mimeType: "image/png",
    buffer: v1Buffer,
  });

  await expect(dialog.getByAltText("Current")).toBeVisible();
  await expect(dialog.getByAltText("New")).toBeVisible();
  await expect(dialog.getByText(/Similarity \d+%/)).toBeVisible();
  await expect(
    dialog.getByRole("checkbox", { name: /Keep the old picture/ }),
  ).toBeChecked();

  await dialog.getByRole("button", { name: "Replace the file" }).click();
  await expect(dialog).toBeHidden();

  await expect(page.getByText(/Old picture kept as post #\d+/)).toBeVisible();
  await expect(page.getByText(`Replaced description ${seed}.`)).toBeVisible();
  await expect(page.getByRole("tab", { name: "Versions (2)" })).toBeVisible();
});

test("replace with a same-pixel PNG hides the keep-old-picture checkbox", async ({
  page,
  request,
}, testInfo) => {
  const seed = randomInt(1_000_000_000);
  const tag = `e2e_replace_same_${testInfo.project.name}_${seed}`;
  const name = `SamePixel ${seed}`;
  const v0 = v3Card({
    name,
    creator: "e2e_author",
    description: `Initial text ${seed}.`,
    tags: [tag],
  });
  const post = await upload(request, `${tag}_v0.png`, pngCard(v0, seed), [tag]);
  const id = post.id as number;

  const v1 = v3Card({
    name,
    creator: "e2e_author",
    description: `Updated text same pixels ${seed}.`,
    tags: [tag],
  });
  // Same pixel seed, different card JSON
  const v1Buffer = pngCard(v1, seed);

  await logIn(page);
  await page.goto(`/posts/${id}`);
  await page.getByRole("button", { name: "Replace file…" }).click();
  const dialog = page.getByRole("dialog", { name: "Replace the file" });
  await dialog.getByLabel("Card file (PNG or CHARX)").setInputFiles({
    name: `${tag}_v1.png`,
    mimeType: "image/png",
    buffer: v1Buffer,
  });

  await expect(dialog.getByText("Same picture")).toBeVisible();
  await expect(dialog.getByRole("checkbox")).toHaveCount(0);

  await dialog.getByRole("button", { name: "Replace the file" }).click();
  await expect(dialog).toBeHidden();
  await page.getByRole("button", { name: /^Description/ }).click();
  await expect(page.getByText(`Updated text same pixels ${seed}.`)).toBeVisible();
});

test("delete the original end to end and verify export still works", async ({
  page,
  request,
}, testInfo) => {
  const seed = randomInt(1_000_000_000);
  const tag = `e2e_del_orig_${testInfo.project.name}_${seed}`;
  const name = `DeleteOrig ${seed}`;
  const card = v3Card({ name, creator: "e2e_author", tags: [tag] });
  const post = await upload(request, `${tag}.png`, pngCard(card, seed), [tag]);
  const id = post.id as number;

  await logIn(page);
  await page.goto(`/posts/${id}`);
  await expect(
    page.getByRole("button", { name: `Download ${name}.png` }),
  ).toBeVisible();

  await page.getByRole("button", { name: "Delete original…" }).click();
  const panel = page.getByRole("alertdialog", { name: "Delete the original file?" });
  await expect(panel).toBeVisible();

  // Wait for background image-reading job to clear the blocker if still running
  await expect(async () => {
    const checkAgain = panel.getByRole("button", { name: "Check again" });
    if (await checkAgain.isVisible()) {
      await checkAgain.click();
    }
    await expect(checkAgain).toBeHidden();
  }).toPass({ timeout: 15_000 });

  await panel.getByRole("textbox").fill(name);
  const confirm = panel.getByRole("button", { name: "Delete the original" });
  await expect(confirm).toBeEnabled();
  await confirm.click();

  await expect(panel).toBeHidden();
  await expect(page.getByText("Original deleted")).toBeVisible();
  await expect(page.getByRole("button", { name: /Download/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Delete original/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Add a file…" })).toBeVisible();

  // Export still works after the original is deleted
  await page.getByRole("button", { name: "Export…" }).click();
  const dialog = page.getByRole("dialog", { name: "Export card" });
  await dialog.getByRole("radio", { name: "JSON" }).click();
  const [jsonDownload] = await Promise.all([
    page.waitForEvent("download"),
    dialog.getByRole("button", { name: "Export" }).click(),
  ]);
  const jsonBytes = await readFile((await jsonDownload.path()) as string);
  const parsed = JSON.parse(jsonBytes.toString("utf8")) as {
    spec: string;
    data: { name: string };
  };
  expect(parsed.spec).toBe("chara_card_v3");
  expect(parsed.data.name).toBe(name);
});

test("no action of the card page is cut at 1400, 1440 and 2560 px", async ({
  page,
  request,
}, testInfo) => {
  const seed = randomInt(1_000_000_000);
  const tag = `e2e_labels_${testInfo.project.name}_${seed}`;
  const card = v3Card({ name: `Labels ${seed}`, creator: "e2e_author", tags: [tag] });
  const post = await upload(request, `${tag}.png`, pngCard(card, seed), [tag]);
  await logIn(page);
  await page.goto(`/posts/${post.id}`);
  const details = page.getByRole("complementary", { name: "Details" });
  for (const width of [1400, 1440, 2560]) {
    await page.setViewportSize({ width, height: 900 });
    for (const name of ["Replace file…", "Delete original…", "Delete post"]) {
      const button = details.getByRole("button", { name });
      await expect(button).toBeVisible();
      const cut = await button.evaluate((el) => {
        const column = el.closest("aside")?.getBoundingClientRect();
        return (
          !column ||
          el.getBoundingClientRect().right > column.right + 0.5 ||
          [el, ...el.querySelectorAll("*")].some(
            (one) => one.clientWidth > 0 && one.scrollWidth > one.clientWidth,
          )
        );
      });
      expect(cut, `${name} at ${width}px`).toBe(false);
    }
  }
});

test("replace a card's file with tag choice: previously left-out tag stays out, chosen new tag is added", async ({
  page,
  request,
}, testInfo) => {
  const seed = randomInt(1_000_000_000);
  const run = `${testInfo.project.name}_${seed}`;
  const kept = `e2e_rt_kept_${run}`;
  const leftOut = `e2e_rt_left_${run}`;
  const added = `e2e_rt_new_${run}`;
  const name = `ReplaceTags ${seed}`;

  // Ensure leftOut already exists on the site so it tests the "previously left out" rule
  await upload(request, `${leftOut}.png`, picture(seed), [leftOut]);

  await logIn(page);
  await page.goto("/upload");
  const v0 = v3Card({
    name,
    creator: "e2e_author",
    description: `First version ${seed}.`,
    tags: [kept, leftOut],
  });
  await page.locator('input[type="file"]').setInputFiles({
    name: `${kept}_v0.png`,
    mimeType: "image/png",
    buffer: pngCard(v0, seed + 1),
  });
  await page.getByRole("button", { name: "Upload 1 file" }).click({ timeout: 30_000 });
  const uploadDialog = page.getByRole("dialog");
  await expect(uploadDialog).toBeVisible();
  await uploadDialog.getByRole("button", { name: `Leave out ${leftOut}` }).click();
  await uploadDialog.getByRole("button", { name: `Put ${kept} on the card` }).click();
  await uploadDialog.getByRole("button", { name: "Upload" }).click();

  const cardLink = page.getByRole("link", { name, exact: true });
  await expect(cardLink).toBeVisible({ timeout: 60_000 });
  const id = Number((await cardLink.getAttribute("href"))?.split("/").pop());
  await cardLink.click();
  await expect(page.getByRole("heading", { name, level: 1 })).toBeVisible();

  await page.getByRole("button", { name: "Replace file…" }).click();
  const dialog = page.getByRole("dialog", { name: "Replace the file" });
  const v1 = v3Card({
    name,
    creator: "e2e_author",
    description: `Second version ${seed}.`,
    tags: [kept, leftOut, added],
  });
  await dialog.getByLabel("Card file (PNG or CHARX)").setInputFiles({
    name: `${kept}_v1.png`,
    mimeType: "image/png",
    buffer: pngCard(v1, seed + 2),
  });

  const leftField = dialog.getByRole("region", { name: /^Left out/ });
  // leftOut was left out at upload so it starts in Left out even though the site has it
  await expect(leftField).toContainText(leftOut);
  await expect(leftField).toContainText(added);
  // kept is already on the post, so it is not listed
  await expect(dialog.getByRole("region", { name: /^On the card/ })).not.toContainText(
    kept,
  );
  await expect(leftField).not.toContainText(kept);

  await dialog.getByRole("button", { name: `Put ${added} on the card` }).click();
  await dialog.getByRole("button", { name: "Replace the file" }).click();
  await expect(dialog).toBeHidden();

  const post = await api(request, "GET", `/post/${id}`, { user: ADMIN });
  const names = (post.body.tags as { names: string[] }[]).map(
    (tag) => tag.names[0] ?? "",
  );
  expect(names).toContain(kept);
  expect(names).toContain(added);
  expect(names).not.toContain(leftOut);
});

for (const [width, height] of [
  [390, 844],
  [1440, 900],
] as const) {
  test(`replace dialog with 99 tags at ${width} px: no horizontal scroll and buttons reachable`, async ({
    page,
    request,
  }, testInfo) => {
    const seed = randomInt(1_000_000_000);
    const run = `${testInfo.project.name}_${seed}`;
    const baseTag = `e2e_r99_base_${run}`;
    const name = `ManyTags ${seed}`;
    const v0 = v3Card({ name, creator: "e2e_author", tags: [baseTag] });
    const post = await upload(request, `${baseTag}_v0.png`, pngCard(v0, seed), [
      baseTag,
    ]);
    const id = post.id as number;

    const manyTags = Array.from(
      { length: 99 },
      (_, i) => `e2e_r99_${run}_${"long_".repeat(4)}${i}`,
    );
    const v1 = v3Card({
      name,
      creator: "e2e_author",
      description: `Many tags ${seed}. ![pic](https://example.invalid/r99.png)`,
      tags: manyTags,
    });

    await page.setViewportSize({ width, height });
    await logIn(page);
    await page.goto(`/posts/${id}`);
    await expect(page.getByRole("heading", { name, level: 1 })).toBeVisible();

    await page.getByRole("button", { name: "Replace file…" }).click();
    const dialog = page.getByRole("dialog", { name: "Replace the file" });
    await dialog.getByLabel("Card file (PNG or CHARX)").setInputFiles({
      name: `${baseTag}_v1.png`,
      mimeType: "image/png",
      buffer: pngCard(v1, seed + 1),
    });

    await expect(dialog.getByText("99", { exact: true })).toBeVisible();
    await expect(
      dialog.getByRole("checkbox", { name: "Download linked pictures into Lithica" }),
    ).toBeChecked();
    expect(await scrollsSideways(page)).toBe(false);
    const dialogOverflowsX = await dialog.evaluate(
      (el) => el.scrollWidth > el.clientWidth,
    );
    expect(dialogOverflowsX).toBe(false);
    await expect(dialog.getByRole("button", { name: "Cancel" })).toBeInViewport();
    await expect(
      dialog.getByRole("button", { name: "Replace the file" }),
    ).toBeInViewport();
  });
}

test("replace with a linked picture queues archiving when checked", async ({
  page,
  request,
}, testInfo) => {
  const seed = randomInt(1_000_000_000);
  const tag = `e2e_replace_link_${testInfo.project.name}_${seed}`;
  const name = `ReplaceLink ${seed}`;
  const v0 = v3Card({
    name,
    creator: "e2e_author",
    description: `Initial ${seed}.`,
    tags: [tag],
  });
  const post = await upload(request, `${tag}_v0.png`, pngCard(v0, seed), [tag]);
  const id = post.id as number;

  const v1 = v3Card({
    name,
    creator: "e2e_author",
    description: `Updated ${seed}. ![pic](https://example.invalid/replaced.png)`,
    tags: [tag],
  });

  await logIn(page);
  await page.goto(`/posts/${id}`);
  await page.getByRole("button", { name: "Replace file…" }).click();
  const dialog = page.getByRole("dialog", { name: "Replace the file" });
  await dialog.getByLabel("Card file (PNG or CHARX)").setInputFiles({
    name: `${tag}_v1.png`,
    mimeType: "image/png",
    buffer: pngCard(v1, seed + 1),
  });

  await expect(
    dialog.getByRole("checkbox", { name: "Download linked pictures into Lithica" }),
  ).toBeChecked();

  const archiveResponse = page.waitForResponse(
    (res) =>
      res.request().method() === "POST" &&
      res.url().endsWith(`/modules/cards/post/${id}/archive`),
  );
  await dialog.getByRole("button", { name: "Replace the file" }).click();
  await expect(dialog).toBeHidden();
  const res = await archiveResponse;
  expect(res.status()).toBe(200);

  const cardRes = await api(request, "GET", `/modules/cards/post/${id}`, {
    user: ADMIN,
  });
  expect(cardRes.status).toBe(200);
  const links = cardRes.body.links as { url: string }[];
  expect(links.map((one) => one.url)).toContain("https://example.invalid/replaced.png");
});
