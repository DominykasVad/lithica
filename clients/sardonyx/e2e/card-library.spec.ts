/** From a card's Images tab to the Library: that card's pictures, and no others. */
import { randomInt } from "node:crypto";
import { expect, test } from "@playwright/test";
import { picture, pngCard, v3Card } from "./cards.ts";
import { ADMIN, api, logIn, upload } from "./support.ts";

test("View in Library shows exactly a card's pictures, the unlisted ones too", async ({
  page,
  request,
}) => {
  const seed = randomInt(1_000_000_000);
  const name = `Library Filter ${seed}`;
  const card = await upload(
    request,
    `e2e-lib-card-${seed}.png`,
    pngCard(v3Card({ name, creator: "E2E", description: "Has pictures." }), seed),
  );
  const cardId = Number(card.id);
  const listed = await upload(request, `e2e-lib-a-${seed}.png`, picture(seed + 1));
  const unlisted = await upload(request, `e2e-lib-b-${seed}.png`, picture(seed + 2));
  // not the card's
  await upload(request, `e2e-lib-c-${seed}.png`, picture(seed + 3));
  const hidden = await api(request, "PUT", `/post/${unlisted.id}`, {
    user: ADMIN,
    data: { version: unlisted.version, listed: false },
  });
  expect(hidden.status).toBe(200);
  // one picture has two roles: it is still shown once
  for (const [from, type] of [
    [listed.id, "gallery-of"],
    [listed.id, "expression-of"],
    [unlisted.id, "gallery-of"],
  ]) {
    const made = await api(request, "POST", "/typed-relations", {
      user: ADMIN,
      data: { from, to: cardId, type },
    });
    expect(made.status).toBe(200);
  }
  const relations = await api(
    request,
    "GET",
    `/post/${cardId}/typed-relations?direction=in`,
    { user: ADMIN },
  );
  // with the avatar the upload made
  const pictures = [
    ...new Set(
      (relations.body.results as { post: { id: number } }[]).map((one) => one.post.id),
    ),
  ].sort((a, b) => b - a);
  expect(pictures).toHaveLength(3);

  await logIn(page);
  await page.goto(`/posts/${cardId}?tab=images`);
  await page.getByRole("link", { name: "View in Library" }).click();

  const filter = page.getByRole("group", { name: "Card filter" });
  await expect(filter.getByRole("link", { name })).toBeVisible();
  expect(new URL(page.url()).pathname).toBe("/library");
  await expect(page.getByRole("search").getByLabel("Search query")).toHaveValue(
    `card:${cardId} listed:any`,
  );
  const tiles = page
    .getByRole("region", { name: "Results" })
    .locator('a[href^="/posts/"]');
  await expect(tiles).toHaveCount(pictures.length);
  const shown = await tiles.evaluateAll((links) =>
    links.map((link) => Number(link.getAttribute("href")?.match(/\d+/)?.[0])),
  );
  expect(shown).toEqual(pictures);

  // opened from there, Previous and Next stay within the card's pictures
  await tiles.nth(1).click();
  await expect(
    page.getByRole("heading", { name: `Post ${pictures[1]}` }),
  ).toBeVisible();
  for (const [link, id] of [
    ["Previous", pictures[0]],
    ["Next", pictures[2]],
  ] as const) {
    await expect(page.getByRole("link", { name: link, exact: true })).toHaveAttribute(
      "href",
      new RegExp(`^/posts/${id}\\?`),
    );
  }
});
