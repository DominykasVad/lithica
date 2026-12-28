/**
 * Choosing a card's tags before it is uploaded: the dialog of the upload
 * page against the real site, and what the posts then have.
 */
import { type APIRequestContext, expect, type Page, test } from "@playwright/test";
import { charxCard, picture, pngCard, v2Card, v3Card } from "./cards.ts";
import { ADMIN, api, logIn, scrollsSideways, upload } from "./support.ts";

// new on every run and in every browser, as are the files made of it
let run = "";
let seed = 0;
test.beforeEach(({ browserName }) => {
  seed = Date.now() % 1_000_000_000;
  run = `${browserName}_${seed}`;
});

// the site is shared: more cards would push those of other tests out of view
test.afterEach(async ({ request }) => {
  await expect(async () => {
    const found = await api(
      request,
      "GET",
      "/posts?query=e2e_tagger&limit=100&fields=id,version",
      { user: ADMIN },
    );
    const posts = (found.body.results ?? []) as { id: number; version: number }[];
    for (const { id, version } of posts) {
      const gone = await api(request, "DELETE", `/post/${id}`, {
        user: ADMIN,
        data: { version },
      });
      // the version moves while the site works on a card's pictures
      expect(gone.status).toBe(200);
    }
  }).toPass({ timeout: 20_000 });
});

interface TestCard {
  name: string;
  tags: string[];
  description?: string;
}

const png = ({ name, tags, description }: TestCard) => ({
  name: `${name}.png`,
  mimeType: "image/png",
  buffer: pngCard(v2Card({ name, creator: "e2e_tagger", tags, description }), seed++),
});
const charx = ({ name, tags, description }: TestCard) => ({
  name: `${name}.charx`,
  mimeType: "application/zip",
  buffer: charxCard(v3Card({ name, creator: "e2e_tagger", tags, description }), seed++),
});

const dialog = (page: Page) => page.getByRole("dialog");
const field = (page: Page, name: "On the card" | "Left out") =>
  dialog(page).getByRole("region", { name });

async function press(page: Page, files: ReturnType<typeof png>[]) {
  await page.goto("/upload");
  await page.locator('input[type="file"]').setInputFiles(files);
  await page
    .getByRole("button", { name: /^Upload \d+ files?$/ })
    .click({ timeout: 30_000 });
  await expect(dialog(page)).toBeVisible();
}

/** The tags of the posts just made, by the card's name. */
async function madeTags(
  page: Page,
  request: APIRequestContext,
  names: string[],
): Promise<string[][]> {
  const made: string[][] = [];
  for (const name of names) {
    const link = page.getByRole("link", { name, exact: true });
    await expect(link).toBeVisible({ timeout: 60_000 });
    const id = (await link.getAttribute("href"))?.split("/").pop();
    const post = await api(request, "GET", `/post/${id}`, { user: ADMIN });
    const tags = post.body.tags as { names: string[] }[];
    made.push(tags.map((tag) => tag.names[0] ?? "").sort());
  }
  return made;
}

async function siteHas(request: APIRequestContext, tag: string) {
  const answer = await api(request, "GET", `/tag/${tag}`, { user: ADMIN });
  return answer.status === 200;
}

/** Pictures in view that are drawn. */
const drawn = (page: Page) =>
  dialog(page)
    .getByRole("img", { includeHidden: true })
    .or(dialog(page).locator("img"))
    .evaluateAll(
      (all) => all.filter((one) => (one as HTMLImageElement).naturalWidth > 0).length,
    );

test("one card: what was chosen is what the post has", async ({ page, request }) => {
  const [known, taken, left] = [`known_${run}`, `taken_${run}`, `left_${run}`];
  await upload(request, "known.png", picture(seed++), [known, "e2e_tagger"]);
  await logIn(page);
  const name = `Tagged ${run}`;
  await press(page, [charx({ name, tags: [known, taken, left, "NSFW"] })]);
  await expect(dialog(page)).toContainText(name);
  await expect(dialog(page)).toContainText("by e2e_tagger");
  await expect(field(page, "On the card")).toContainText(known);
  await expect(field(page, "On the card")).toContainText("the site keeps this tag");
  await expect(field(page, "Left out")).toContainText(taken);
  // its icon, out of the archive, and covered: the card is NSFW
  await expect(dialog(page).locator("img")).toHaveClass(/blur/);
  await expect.poll(() => drawn(page)).toBe(1);
  await dialog(page)
    .getByRole("button", { name: `Put ${taken} on the card` })
    .click();
  await dialog(page).getByRole("button", { name: "Upload" }).click();
  const [tags] = await madeTags(page, request, [name]);
  expect(tags).toEqual(["e2e_tagger", known, "nsfw", taken].sort());
  expect(await siteHas(request, taken)).toBe(true);
  expect(await siteHas(request, left)).toBe(false);
});

test("two cards together, with the keyboard only", async ({
  page,
  request,
  browserName,
}) => {
  const [both, own] = [`both_${run}`, `own_${run}`];
  const names = [`First ${run}`, `Second ${run}`];
  await logIn(page);
  await page.goto("/upload");
  await page
    .locator('input[type="file"]')
    .setInputFiles([
      png({ name: names[0] as string, tags: [both, own] }),
      charx({ name: names[1] as string, tags: [both] }),
    ]);
  const press = page.getByRole("button", { name: "Upload 2 files" });
  await press.focus();
  await page.keyboard.press("Enter");
  await expect(dialog(page)).toHaveAccessibleName("Tags of 2 cards");
  // closed, the focus is back where it was
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toHaveCount(0);
  await expect(press).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(dialog(page)).toBeVisible();

  const put = dialog(page).getByRole("button", { name: `Put ${both} on the card` });
  // Safari's Tab passes over buttons, as macOS has it; with Option it does not
  const tab = browserName === "webkit" ? "Alt+Tab" : "Tab";
  const tabTo = async (target: typeof put) => {
    for (let i = 0; i < 20; i++) {
      if (await target.evaluate((one) => one === document.activeElement)) {
        return;
      }
      await page.keyboard.press(tab);
    }
    await expect(target).toBeFocused();
  };
  await tabTo(put);
  await page.keyboard.press("Enter");
  await expect(field(page, "On the card")).toContainText(both);
  // the next tag has the focus
  await expect(
    dialog(page).getByRole("button", { name: `Put ${own} on the card` }),
  ).toBeFocused();
  await tabTo(dialog(page).getByRole("button", { name: "Upload" }));
  await page.keyboard.press("Enter");
  expect(await madeTags(page, request, names)).toEqual([
    [both, "e2e_tagger"].sort(),
    [both, "e2e_tagger"].sort(),
  ]);
  expect(await siteHas(request, own)).toBe(false);
});

for (const [width, height] of [
  [390, 844],
  [1440, 900],
] as const) {
  test(`14 cards at ${width} px: two lines, the grid, one of them`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await logIn(page);
    const cards = Array.from({ length: 14 }, (_, i) => ({
      name: `Card ${i + 1} of a rather long name`,
      tags: [`shared_${run}`, `own_${i + 1}_${run}`],
    }));
    await press(page, cards.map(png));
    const row = dialog(page).getByRole("list", { name: "Cards" });
    const more = row.getByRole("button", { name: /^\d+ more$/ });
    await expect(more).toBeVisible();
    const places = await row.getByRole("listitem").evaluateAll((all) =>
      all.map((one) => {
        const { top, right } = one.getBoundingClientRect();
        return { top: Math.round(top), right: Math.round(right) };
      }),
    );
    expect(new Set(places.map((one) => one.top)).size).toBe(2);
    // the button has the last place, and says how many are not shown
    expect(places.at(-1)?.right).toBe(Math.max(...places.map((one) => one.right)));
    await expect(more).toHaveText(`${14 - (places.length - 1)} more`);
    expect(await scrollsSideways(page)).toBe(false);

    await dialog(page)
      .getByRole("button", { name: `Put own_12_${run} on the card` })
      .click();
    await more.click();
    const all = dialog(page).getByRole("list", { name: "All cards" });
    await expect(all.getByRole("listitem")).toHaveCount(14);
    await expect.poll(() => drawn(page)).toBe(14);
    if (width === 390) {
      const tops = await all
        .getByRole("listitem")
        .evaluateAll((one) => one.map((li) => li.getBoundingClientRect().top));
      expect(tops.filter((top) => top === tops[0])).toHaveLength(3);
    }
    await all.getByRole("button", { name: /^Card 12 / }).click();
    await expect(dialog(page)).toContainText("card 12 of 14");
    await expect(field(page, "On the card")).toContainText(`own_12_${run}`);
    await expect(field(page, "Left out")).toContainText(`shared_${run}`);
    await dialog(page).getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByText("Ready")).toHaveCount(14);
  });

  test(`99 long tags at ${width} px: only the fields scroll`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await logIn(page);
    // as long as the site takes them, near enough
    const long = (i: number) => `${run}_${"long_".repeat(6)}${i}_x`;
    const tags = Array.from({ length: 99 }, (_, i) => long(i));
    await press(page, [
      png({
        name: "N".repeat(150),
        tags,
        description: "See ![pic](https://example.invalid/pic.png)",
      }),
    ]);
    await expect(dialog(page).getByText("99", { exact: true })).toBeVisible();
    await expect(
      dialog(page).getByRole("checkbox", {
        name: "Download linked pictures into Lithica",
      }),
    ).toBeChecked();
    const box = await dialog(page).evaluate((one) => ({
      sideways: one.scrollWidth > one.clientWidth,
      down: one.scrollHeight > one.clientHeight,
      list: [...one.querySelectorAll("ul")].map((ul) => [
        ul.scrollWidth > ul.clientWidth,
        ul.scrollHeight > ul.clientHeight,
      ]),
    }));
    expect(box).toEqual({ sideways: false, down: false, list: [[false, true]] });
    expect(await scrollsSideways(page)).toBe(false);
    await expect(dialog(page).getByRole("button", { name: "Upload" })).toBeInViewport();
    // the list stays where it was scrolled to
    const list = field(page, "Left out").getByRole("list");
    await list.evaluate((one) => one.scrollTo(0, 1000));
    await dialog(page)
      .getByRole("button", { name: `Put ${long(50)} on the card` })
      .click();
    expect(await list.evaluate((one) => one.scrollTop)).toBeGreaterThan(500);
    await dialog(page).getByRole("textbox", { name: "Find a tag" }).fill("50 x");
    await expect(field(page, "Left out")).toContainText("No match here");
    await expect(
      dialog(page).getByRole("button", { name: "Leave these out" }),
    ).toBeVisible();
  });
}

test("linked picture without tags opens the dialog and queues archiving", async ({
  page,
  request,
}) => {
  await logIn(page);
  const name = `Linked ${run}`;
  await press(page, [
    png({
      name,
      tags: [],
      description: "See ![pic](https://example.invalid/pic.png)",
    }),
  ]);
  await expect(dialog(page)).toHaveAccessibleName("Linked pictures");
  await expect(dialog(page)).toContainText(name);
  await expect(
    dialog(page).getByRole("checkbox", {
      name: "Download linked pictures into Lithica",
    }),
  ).toBeChecked();

  const archiveResponse = page.waitForResponse(
    (res) =>
      res.request().method() === "POST" &&
      /\/modules\/cards\/post\/\d+\/archive$/.test(res.url()),
  );
  await dialog(page).getByRole("button", { name: "Upload" }).click();
  const link = page.getByRole("link", { name, exact: true });
  await expect(link).toBeVisible({ timeout: 60_000 });
  const id = (await link.getAttribute("href"))?.split("/").pop();
  const res = await archiveResponse;
  expect(res.status()).toBe(200);
  const body = (await res.json()) as { queued?: boolean };
  expect(typeof body.queued).toBe("boolean");

  const cardRes = await api(request, "GET", `/modules/cards/post/${id}`, {
    user: ADMIN,
  });
  expect(cardRes.status).toBe(200);
  const links = cardRes.body.links as { url: string }[];
  expect(links.map((one) => one.url)).toContain("https://example.invalid/pic.png");
});
