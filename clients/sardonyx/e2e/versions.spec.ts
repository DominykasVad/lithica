import { randomInt } from "node:crypto";
import { expect, test } from "@playwright/test";
import { pngCard, v3Card } from "./cards.ts";
import { ADMIN, api, logIn, upload } from "./support.ts";

test("card: restore an older version and see the current view change", async ({
  page,
  request,
}, testInfo) => {
  const seed = randomInt(1000000000);
  const tag = `e2e_ver_card_${testInfo.project.name}_${seed}`;
  const v0Card = v3Card({
    name: `Versioned Card ${seed}`,
    creator: "e2e_author",
    description: `Original description ${seed}.`,
    tags: [tag],
  });
  const post = await upload(request, `${tag}_v0.png`, pngCard(v0Card, seed), [tag]);
  const id = post.id as number;

  // Replace the card file to create version 1
  const v1Card = v3Card({
    name: `Versioned Card ${seed}`,
    creator: "e2e_author",
    description: `Updated description ${seed}.`,
    tags: [tag],
  });
  const replaced = await api(request, "PUT", `/modules/cards/post/${id}/file`, {
    user: ADMIN,
    multipart: {
      metadata: JSON.stringify({
        version: post.version,
        keepOldPicture: false,
      }),
      content: {
        name: `${tag}_v1.png`,
        mimeType: "image/png",
        buffer: pngCard(v1Card, seed + 1),
      },
    },
  });
  expect(replaced.status).toBe(200);

  await logIn(page);
  await page.goto(`/posts/${id}`);
  await page.getByRole("button", { name: /^Description/ }).click();
  await expect(page.getByText(`Updated description ${seed}.`)).toBeVisible();

  await page.getByRole("tab", { name: "Versions (2)" }).click();
  await page.getByRole("button", { name: "Restore" }).click();
  await expect(
    page.getByText(
      "Restore version 0? It becomes a new current version; nothing is lost.",
    ),
  ).toBeVisible();
  await page.getByRole("button", { name: "Confirm restore" }).click();

  // the same card, so its description is still open
  await expect(page.getByText(`Original description ${seed}.`)).toBeVisible();
  await expect(page.getByRole("tab", { name: "Versions (3)" })).toBeVisible();
});

test("lorebook: compare two versions of a book", async ({
  page,
  request,
}, testInfo) => {
  const seed = randomInt(1000000000);
  const name = `Versioned Book ${testInfo.project.name} ${seed}`;
  const extId = `e2e_book_${testInfo.project.name}_${seed}`;

  const created = await api(request, "POST", "/modules/cards/lorebooks", {
    user: ADMIN,
    data: {
      spec: "v3",
      safety: "safe",
      externalIds: [{ host: "e2e", id: extId }],
      note: "Initial book import",
      book: {
        name,
        description: "First draft description",
        entries: [
          {
            id: 1,
            name: "Harbor",
            keys: ["harbor"],
            secondary_keys: [],
            content: "Old harbor lore.",
            enabled: true,
            insertion_order: 1,
          },
        ],
      },
    },
  });
  expect(created.status).toBe(200);
  const post = created.body.post as { id: number };
  const id = post.id;

  const updated = await api(request, "POST", "/modules/cards/lorebooks", {
    user: ADMIN,
    data: {
      spec: "v3",
      externalIds: [{ host: "e2e", id: extId }],
      onExisting: "update",
      version: 0,
      note: "Updated harbor entry",
      book: {
        name,
        description: "Revised description",
        entries: [
          {
            id: 1,
            name: "Harbor",
            keys: ["harbor", "dock"],
            secondary_keys: [],
            content: "New harbor lore.",
            enabled: true,
            insertion_order: 1,
          },
        ],
      },
    },
  });
  expect(updated.status).toBe(200);

  await logIn(page);
  await page.goto(`/posts/${id}`);
  const versions = page.getByRole("region", { name: "Versions" });
  await expect(versions).toContainText("Versions (2)");
  await expect(page.getByText("Source: Initial book import")).toBeVisible();

  await versions.getByRole("button", { name: "Compare with current" }).click();
  await expect(
    page.getByRole("region", { name: "Comparing version 0 with version 1" }),
  ).toBeVisible();
  await expect(page.getByText("First draft description")).toBeVisible();
  await expect(page.getByText("Revised description")).toBeVisible();
  await expect(page.getByText("Old harbor lore.")).toBeVisible();
  await expect(page.getByText("New harbor lore.")).toBeVisible();
});
