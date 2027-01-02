/** A new picture put into a card's text from the card editor, on a phone. */
import { randomInt } from "node:crypto";
import { expect, test } from "@playwright/test";
import { picture, pngCard, v3Card } from "./cards.ts";
import { ADMIN, api, logIn, scrollsSideways, upload } from "./support.ts";

test("uploads a picture into the first message at 390 px", async ({
  page,
  request,
}) => {
  const seed = randomInt(1_000_000_000);
  const name = `Pictured Card ${seed}`;
  const card = v3Card({ name, creator: "e2e_author", tags: [] });
  card.data.first_mes = "Hello.";
  const { id } = await upload(request, `pictured_${seed}.png`, pngCard(card, seed));

  await page.setViewportSize({ width: 390, height: 844 });
  await logIn(page);
  await page.goto(`/posts/${id}/edit?tab=greetings`);
  const text = page.getByRole("textbox", { name: "Greeting #1 (Main)" });
  await expect(text).toHaveValue("Hello.");
  expect(await scrollsSideways(page)).toBe(false);
  await page.getByRole("button", { name: "Insert picture…" }).click();

  const dialog = page.getByRole("dialog", { name: "Insert a picture" });
  await expect(dialog).toHaveCSS("width", "390px");
  await expect(dialog).toHaveCSS("height", "844px");
  // the newest pictures of the Library, and below them what is always seen
  await expect(dialog.getByRole("button", { name: /^#\d+$/ }).first()).toBeVisible();
  const insert = dialog.getByRole("button", { name: "Insert", exact: true });
  await expect(insert).toBeInViewport({ ratio: 1 });
  await expect(insert).toBeDisabled();
  expect(await dialog.evaluate((one) => one.scrollWidth <= one.clientWidth)).toBe(true);

  await dialog.getByRole("button", { name: "Upload" }).click();
  const chooser = page.waitForEvent("filechooser");
  await dialog.getByRole("button", { name: "Choose a file" }).click();
  await (await chooser).setFiles({
    name: `lamp_${seed}.png`,
    mimeType: "image/png",
    buffer: picture(seed + 1),
  });
  const added = dialog.getByText(/^Added as #\d+\.$/);
  await expect(added).toBeVisible();
  const number = Number((await added.textContent())?.match(/\d+/)?.[0]);
  await expect(dialog.getByRole("button", { name: `#${number}` })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  for (const control of await dialog
    .locator("button:visible, input:visible")
    .evaluateAll((all) =>
      all.map((one) => ({
        height: one.getBoundingClientRect().height,
        text: one.tagName === "INPUT" ? getComputedStyle(one).fontSize : "16px",
      })),
    )) {
    expect(control.height).toBeGreaterThanOrEqual(40);
    expect(control.text).toBe("16px");
  }
  await dialog.getByRole("textbox", { name: /^Description/ }).fill("A [lamp]");
  await expect(insert).toBeInViewport({ ratio: 1 });
  await insert.click();

  const written = `Hello.\n\n![A \\[lamp\\]](lithica:post/${number})`;
  await expect(text).toHaveValue(written);
  await expect(text).toBeFocused();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Saved as version 1.")).toBeVisible();
  await expect(page.getByRole("heading", { name })).toBeVisible();

  // the card page knows the picture from the site, which related it on save
  await page.goto(`/posts/${id}?tab=greetings`);
  const shown = page.getByRole("img", { name: "A [lamp]" });
  await expect(shown).toBeVisible();
  await expect
    .poll(() => shown.evaluate((one) => (one as HTMLImageElement).naturalWidth))
    .toBeGreaterThan(0);

  const document = await api(request, "GET", `/post/${id}/document`, { user: ADMIN });
  expect(document.body).toMatchObject({
    data: { card: { data: { first_mes: written } } },
  });
  const related = await api(
    request,
    "GET",
    `/post/${id}/typed-relations?direction=in`,
    { user: ADMIN },
  );
  expect(related.body.results).toContainEqual(
    expect.objectContaining({
      type: "embedded-in",
      post: expect.objectContaining({ id: number }),
    }),
  );
});
