/** A card's lorebooks in its editor: linked, edited and saved with it, and the way to all settings. */
import { type APIRequestContext, expect, type Page, test } from "@playwright/test";
import { v3Card } from "./cards.ts";
import { ADMIN, api, logIn, scrollsSideways } from "./support.ts";

const ENTRIES = [
  { id: 1, comment: "Pier", keys: ["pier"], content: "Old.", unknown: [1] },
  {
    id: 2,
    comment: "Fog",
    keys: ["fog"],
    content: "Thick.",
    extensions: { position: 4, depth: 2, role: 1, sticky: 3 },
  },
];

async function make(
  request: APIRequestContext,
  path: string,
  data: Record<string, unknown>,
): Promise<number> {
  const { status, body } = await api(request, "POST", path, {
    user: ADMIN,
    data: { safety: "safe", tags: [], ...data },
  });
  expect(status, JSON.stringify(body)).toBe(200);
  return (body.post as { id: number }).id;
}

const newBook = (request: APIRequestContext, name: string) =>
  make(request, "/modules/cards/lorebooks", {
    spec: "v3",
    book: { name, entries: ENTRIES },
  });

const newCard = (request: APIRequestContext, name: string, lorebooks: number[]) =>
  make(request, "/modules/cards/cards", {
    card: v3Card({ name, creator: "" }),
    lorebooks,
  });

interface Data {
  card: { data: Record<string, unknown> };
  book: Record<string, unknown>;
  lorebooks: number[];
}

async function dataOf(request: APIRequestContext, id: number): Promise<Data> {
  const { body } = await api(request, "GET", `/post/${id}/document`, { user: ADMIN });
  return body.data as unknown as Data;
}

const save = (page: Page) =>
  page.getByRole("button", { name: "Save", exact: true }).click();

test("links a lorebook, changes an entry of it and the card, and saves both", async ({
  page,
  request,
}) => {
  const name = `Harbour (old): ${Date.now()}`;
  const book = await newBook(request, name);
  const card = await newCard(request, `Keeper ${book}`, []);
  const before = await dataOf(request, card);

  await logIn(page);
  await page.goto(`/posts/${card}/edit?tab=description`);
  await page.getByRole("textbox", { name: "Scenario" }).fill("A storm.");
  await page.getByRole("tab", { name: "Lorebooks (0)" }).click();
  await expect(page.getByText("No lorebook linked.")).toBeVisible();
  await page.getByRole("combobox", { name: "Link a lorebook" }).fill(name);
  await expect(page.getByRole("option")).toHaveCount(1);
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");

  const row = page.getByRole("button", { name: `${name} 2 entries` });
  await expect(row).toBeFocused();
  await page.getByRole("button", { name: /^Pier/ }).click();
  await page.getByRole("textbox", { name: "Content" }).fill("New.");
  await save(page);
  await expect(
    page.getByText(`Saved as version 1. Lorebook “${name}” saved as version 1.`),
  ).toBeInViewport();

  const after = await dataOf(request, card);
  expect(after.lorebooks).toEqual([book]);
  expect(after.card.data).toEqual({ ...before.card.data, scenario: "A storm." });
  expect((await dataOf(request, book)).book).toEqual({
    name,
    entries: [{ ...ENTRIES[0], content: "New." }, ENTRIES[1]],
  });
});

test("goes to all settings of an entry and back with unsaved changes, on a phone", async ({
  page,
  request,
}) => {
  const stamp = Date.now();
  const first = await newBook(request, `First Book ${stamp}`);
  const second = await newBook(request, `Second Book ${stamp}`);
  const card = await newCard(request, `Sailor ${first}`, [first, second]);

  await logIn(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/posts/${card}/edit?tab=lorebooks`);
  await page.getByRole("button", { name: /^Second Book/ }).click();
  await page.getByRole("button", { name: /^Fog/ }).click();
  await expect(page.getByText("Also set: at depth 2 as user, sticky 3.")).toBeVisible();
  await page.getByRole("textbox", { name: "Content" }).fill("Thin.");

  expect(await scrollsSideways(page)).toBe(false);
  const tab = page.getByRole("tabpanel");
  const small = await tab
    .locator("input, textarea, select")
    .evaluateAll((fields) =>
      fields
        .filter((one) => Number.parseFloat(getComputedStyle(one).fontSize) < 16)
        .map((one) => one.id),
    );
  expect(small, "fields with text under 16 px").toEqual([]);
  const low = await tab
    .locator("button, input, select")
    .evaluateAll((controls) =>
      controls
        .filter((one) => one.getBoundingClientRect().height < 39.5)
        .map((one) => one.getAttribute("aria-label") ?? one.textContent),
    );
  expect(low, "controls under 40 px").toEqual([]);

  const list = page.getByRole("list", { name: "Linked lorebooks" });
  await list.getByRole("button", { name: "Move down" }).first().click();
  await page
    .getByTestId("lorebook-entries")
    .getByRole("button", { name: "All settings…" })
    .click();
  await expect(page).toHaveURL(new RegExp(`/posts/${second}/edit`));
  await expect(page.getByRole("textbox", { name: "Content" })).toHaveValue("Thin.");
  await page.getByLabel("Sticky", { exact: true }).fill("5");
  await page.reload();
  await expect(page.getByLabel("Sticky", { exact: true })).toHaveValue("5");
  expect(await scrollsSideways(page)).toBe(false);

  await page.getByRole("link", { name: "Back to card" }).click();
  // the lorebook's editor has a "Fog" too: not that one
  await expect(page.getByRole("tab", { name: "Lorebooks (2)" })).toBeVisible();
  await page.getByRole("button", { name: /^Fog/ }).click();
  await expect(page.getByText("Also set: at depth 2 as user, sticky 5.")).toBeVisible();
  await save(page);
  await expect(
    page.getByText(
      `Saved as version 1. Lorebook “Second Book ${stamp}” saved as version 1.`,
    ),
  ).toBeInViewport();

  expect((await dataOf(request, card)).lorebooks).toEqual([second, first]);
  expect((await dataOf(request, second)).book.entries).toEqual([
    ENTRIES[0],
    {
      ...ENTRIES[1],
      content: "Thin.",
      extensions: { position: 4, depth: 2, role: 1, sticky: 5 },
    },
  ]);
  expect((await dataOf(request, first)).book.entries).toEqual(ENTRIES);
});
