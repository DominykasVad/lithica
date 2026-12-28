/** The card editor: what is saved, what stays, a conflict, and a small screen. */
import { randomInt } from "node:crypto";
import { type APIRequestContext, expect, type Page, test } from "@playwright/test";
import { pngCard, v3Card } from "./cards.ts";
import { ADMIN, api, logIn, scrollsSideways, upload } from "./support.ts";

const EXTENSIONS = { fav: true, "e2e/tool": { nested: [1, null, "x"] } };
const UNKNOWN = { kept: ["as", { it: "is" }] };

/** A card of its own, with data Lithica doesn't know. */
async function makeCard(
  request: APIRequestContext,
): Promise<{ id: number; name: string }> {
  const seed = randomInt(1_000_000_000);
  const name = `Edited Card ${seed}`;
  const card = v3Card({ name, creator: "e2e_author", tags: [] });
  Object.assign(card.data, { extensions: EXTENSIONS, x_unknown: UNKNOWN });
  const post = await upload(request, `edit_${seed}.png`, pngCard(card, seed));
  return { id: post.id as number, name };
}

interface Doc {
  version: number;
  data: { card: { data: Record<string, unknown> } };
}

async function readDocument(request: APIRequestContext, id: number): Promise<Doc> {
  const answer = await api(request, "GET", `/post/${id}/document`, { user: ADMIN });
  return answer.body as unknown as Doc;
}

const tab = (page: Page, name: string | RegExp) =>
  page.getByRole("tab", { name }).click();

test("edits several fields and keeps what it doesn't know", async ({
  page,
  request,
}) => {
  const { id, name } = await makeCard(request);
  const before = await readDocument(request, id);
  await logIn(page);
  await page.goto(`/posts/${id}`);
  await page.getByRole("link", { name: "Edit", exact: true }).click();
  await page.getByRole("textbox", { name: "Creator notes" }).fill("Edited *notes*.");
  await expect(
    page.getByRole("region", { name: "Preview of Creator notes" }).locator("em"),
  ).toHaveText("notes");
  await tab(page, "Details");
  await page.getByRole("textbox", { name: "Name", exact: true }).fill(`${name} II`);
  await page.getByRole("radio", { name: "Sketchy" }).click();
  await tab(page, /^Greetings/);
  await page.getByRole("button", { name: "Add greeting" }).click();
  await page.getByRole("textbox", { name: "Greeting #4" }).fill("A new greeting.");
  await page.getByRole("button", { name: "Save" }).click();

  await expect(page.getByText("Saved as version 1.")).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/posts/${id}$`));
  await expect(page.getByRole("heading", { name: `${name} II` })).toBeVisible();
  await expect(page.getByText("Edited notes.")).toBeVisible();
  await expect(page.getByText("sketchy")).toBeVisible();
  await expect(page.getByRole("tab", { name: "Versions (2)" })).toBeVisible();

  const after = await readDocument(request, id);
  expect(after.version).toBe(1);
  expect(after.data.card.data).toEqual({
    ...before.data.card.data,
    name: `${name} II`,
    creator_notes: "Edited *notes*.",
    alternate_greetings: [
      ...(before.data.card.data.alternate_greetings as string[]),
      "A new greeting.",
    ],
  });
  expect(after.data.card.data).toMatchObject({
    extensions: EXTENSIONS,
    x_unknown: UNKNOWN,
  });

  // said once
  await page.reload();
  await expect(page.getByRole("heading", { name: `${name} II` })).toBeVisible();
  await expect(page.getByText("Saved as version 1.")).toHaveCount(0);
});

test("saves mine over a version made meanwhile", async ({ page, request }) => {
  const { id } = await makeCard(request);
  await logIn(page);
  await page.goto(`/posts/${id}/edit?tab=description`);
  await page.getByRole("textbox", { name: "Description" }).fill("Mine.");
  const { version, data } = await readDocument(request, id);
  const theirs = await api(request, "PUT", `/modules/cards/post/${id}`, {
    user: ADMIN,
    data: {
      version,
      card: { ...data.card, data: { ...data.card.data, description: "Theirs." } },
    },
  });
  expect(theirs.status).toBe(200);

  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText(
    "Everything you typed is still here.",
  );
  await page.getByRole("button", { name: "Save mine as the newest version" }).click();
  await expect(page.getByText("Saved as version 2.")).toBeVisible();
  expect((await readDocument(request, id)).data.card.data.description).toBe("Mine.");
});

test("fits a phone at 390 px", async ({ page, request }) => {
  const { id } = await makeCard(request);
  await page.setViewportSize({ width: 390, height: 844 });
  await logIn(page);
  await page.goto(`/posts/${id}/edit`);
  for (const name of [
    "Creator notes",
    "Details",
    "Description",
    /^Greetings/,
    "Examples",
    "Prompts",
  ]) {
    await tab(page, name);
    expect(await scrollsSideways(page), String(name)).toBe(false);
    const controls = await page
      .getByRole("main")
      .locator(
        "input:not([type=radio]), textarea, select, button:not([role=radio]):not([role=switch])",
      )
      .evaluateAll((all) =>
        all
          .filter((one) => (one as HTMLElement).offsetParent !== null)
          .map((one) => ({
            what: `${one.tagName} ${one.id || one.textContent}`,
            field: one.tagName !== "BUTTON",
            size: Number.parseFloat(getComputedStyle(one).fontSize),
            height: one.getBoundingClientRect().height,
          })),
      );
    expect(controls.length).toBeGreaterThan(8);
    for (const { what, field, size, height } of controls) {
      expect(height, what).toBeGreaterThanOrEqual(40);
      if (field) {
        expect(size, what).toBeGreaterThanOrEqual(16);
      }
    }
  }
  // the bar stays in view
  await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
  await expect(page.getByRole("button", { name: "Save" })).toBeInViewport();
});
