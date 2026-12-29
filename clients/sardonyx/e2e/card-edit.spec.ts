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
  const dialog = page.getByRole("dialog", {
    name: "Changed meanwhile by someone else",
  });
  await expect(dialog).toContainText("Everything you typed is still here.");
  await expect(dialog.getByRole("button", { name: "Keep editing" })).toBeFocused();
  const difference = dialog.locator("section", {
    has: page.getByRole("heading", { name: "Description", exact: true }),
  });
  await expect(difference.last()).toContainText("removed Theirs.");
  await expect(difference.last()).toContainText("added Mine.");

  // on a phone it fills the screen, with its buttons in view
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(dialog).toHaveCSS("width", "390px");
  await expect(dialog).toHaveCSS("height", "844px");
  expect(await dialog.evaluate((one) => one.scrollWidth <= one.clientWidth)).toBe(true);
  for (const button of await dialog.getByRole("button").all()) {
    await expect(button).toBeInViewport({ ratio: 1 });
  }
  await page.getByRole("button", { name: "Save mine as the newest version" }).click();
  await expect(page.getByText("Saved as version 2.")).toBeVisible();
  expect((await readDocument(request, id)).data.card.data.description).toBe("Mine.");
});

test("keeps a draft through a reload, and saves it", async ({ page, request }) => {
  const { id } = await makeCard(request);
  await logIn(page);
  await page.goto(`/posts/${id}/edit?tab=other`);
  const extensions = page.getByRole("region", { name: "extensions" });
  await extensions.getByRole("button", { name: "Unlock editing" }).click();
  await extensions.getByRole("textbox").fill('{"fav": false}');
  await tab(page, "Description");
  await page.getByRole("textbox", { name: "Description" }).fill("From a draft.");
  // at once, not when the typing has rested; and the tab doesn't ask
  page.on("dialog", (dialog) => {
    throw new Error(`asked: ${dialog.message()}`);
  });
  await page.reload();
  await expect(page.getByText(/^You have unsaved changes from/)).toBeVisible();
  await expect(page.getByRole("textbox")).toHaveCount(0);
  await page.getByRole("button", { name: "Keep editing" }).click();
  await expect(page.getByRole("textbox", { name: "Description" })).toHaveValue(
    "From a draft.",
  );
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Saved as version 1.")).toBeVisible();
  expect((await readDocument(request, id)).data.card.data).toMatchObject({
    description: "From a draft.",
    extensions: { fav: false },
    x_unknown: UNKNOWN,
  });
  await page.goto(`/posts/${id}/edit`);
  await expect(page.getByText("No changes")).toBeVisible();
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
    "Other data",
  ]) {
    await tab(page, name);
    if (name === "Other data") {
      await page.getByRole("button", { name: "Unlock editing" }).first().click();
    }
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

test("writes a text in the large editor", async ({ page, request }) => {
  const { id } = await makeCard(request);
  // what the page's policy refuses, as the page itself is told
  const refused: string[] = [];
  await page.exposeFunction("policyRefused", (what: string) => refused.push(what));
  await page.addInitScript(() =>
    document.addEventListener("securitypolicyviolation", (event) =>
      Reflect.get(
        window,
        "policyRefused",
      )(`${event.violatedDirective} ${event.blockedURI}`),
    ),
  );
  page.on("console", (message) => {
    if (/content.security.policy/i.test(message.text())) {
      refused.push(message.text());
    }
  });
  await logIn(page);
  await page.goto(`/posts/${id}/edit?tab=description`);
  const plain = page.getByRole("textbox", { name: "Description" });
  await plain.fill("Keeper of the light.");
  const opener = page.getByRole("button", {
    name: "Open Description in the large editor",
  });
  await opener.click();
  const dialog = page.getByRole("dialog", { name: "Description" });
  const text = dialog.getByRole("textbox", { name: "Description" });
  await expect(text).toBeFocused();
  // where the cursor was, and the bracket closes itself
  await page.keyboard.type(" She waves (twice");
  await expect(text).toHaveText("Keeper of the light. She waves (twice)");
  await dialog.getByRole("button", { name: "Insert macro" }).click();
  await dialog.getByRole("button", { name: "{{user}}", exact: true }).click();
  await expect(text).toHaveText("Keeper of the light. She waves (twice{{user}})");
  await dialog.getByRole("button", { name: "Undo" }).click();
  await expect(text).toHaveText("Keeper of the light. She waves (twice)");
  // the macros first, then the dialog
  await page.keyboard.press("Escape");
  await expect(dialog.getByRole("group", { name: "Macros" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(opener).toBeFocused();
  await expect(plain).toHaveValue("Keeper of the light. She waves (twice)");

  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Saved as version 1.")).toBeVisible();
  await page.getByRole("button", { name: /^Description/ }).click();
  await expect(page.getByText("She waves (twice)")).toBeVisible();
  expect(refused).toEqual([]);
});

test("marks a JSON error in the large editor at 390 px", async ({ page, request }) => {
  const { id } = await makeCard(request);
  await page.setViewportSize({ width: 390, height: 844 });
  await logIn(page);
  await page.goto(`/posts/${id}/edit?tab=other`);
  const extensions = page.getByRole("region", { name: "extensions" });
  await extensions.getByRole("button", { name: "Unlock editing" }).click();
  await extensions.getByRole("textbox").fill('{\n  "a": 1\n  "b": 2\n}');
  await extensions
    .getByRole("button", { name: "Open extensions in the large editor" })
    .click();
  const dialog = page.getByRole("dialog", { name: "extensions" });
  await expect(
    dialog.locator(".cm-line", { has: page.locator(".cm-lintRange-error") }),
  ).toHaveText('  "b": 2');
  await expect(dialog.getByRole("status")).toHaveText(
    "Line 3, column 3: a comma or } is expected.",
  );
  await expect(dialog).toHaveCSS("width", "390px");
  await expect(dialog).toHaveCSS("height", "844px");
  await expect(dialog.getByRole("textbox")).toHaveCSS("font-size", "16px");
  expect(await dialog.evaluate((one) => one.scrollWidth <= one.clientWidth)).toBe(true);
  for (const button of await dialog.getByRole("button").all()) {
    expect((await button.boundingBox())?.height).toBeGreaterThanOrEqual(40);
  }
});
