/**
 * The viewer's settings follow the account: chosen in one browser, there
 * in another after logging in; logging out sets the defaults in that
 * browser only.
 */
import { randomInt } from "node:crypto";
import { expect, type Page, test } from "@playwright/test";
import { api, cardPost, ensureUser, logIn } from "./support.ts";

async function display(page: Page) {
  await page.getByRole("banner").getByRole("button", { name: "Display" }).click();
  return page.getByRole("menu");
}

/** What the page shows of the five settings. */
async function expectChosen(page: Page, card: number) {
  await expect(page.locator("html")).toHaveClass(/\bdracula\b/);
  const menu = await display(page);
  await expect(menu.getByRole("menuitemradio", { name: "Dracula" })).toBeChecked();
  await expect(menu.getByRole("menuitemcheckbox", { name: "Show NSFW" })).toBeChecked();
  await page.keyboard.press("Escape");
  await page.goto("/library");
  await expect(page.getByLabel("Per page")).toHaveValue("50");
  await expect(
    page
      .getByRole("group", { name: "Tile size" })
      .getByRole("button", { name: "Small" }),
  ).toHaveAttribute("aria-pressed", "true");
  await page.goto(`/posts/${card}`);
  await expect(
    page
      .getByRole("group", { name: "Card text" })
      .getByRole("button", { name: "Source" }),
  ).toHaveAttribute("aria-pressed", "true");
}

test("the five settings follow the account to another browser", async ({
  browser,
  request,
}) => {
  const user = {
    name: `e2e_settings_${randomInt(1_000_000_000)}`,
    password: "e2e-settings-pass",
  };
  await ensureUser(request, user);
  const card = await cardPost(request, "Harbour Keeper");

  // the first browser chooses all five
  const first = await browser.newContext();
  const one = await first.newPage();
  await logIn(one, user);
  await (await display(one)).getByRole("menuitemradio", { name: "Dracula" }).click();
  await (await display(one))
    .getByRole("menuitemcheckbox", { name: "Show NSFW" })
    .click();
  await one.goto("/library");
  await one.getByLabel("Per page").selectOption("50");
  await one
    .getByRole("group", { name: "Tile size" })
    .getByRole("button", { name: "Small" })
    .click();
  await one.goto(`/posts/${card}`);
  await one
    .getByRole("group", { name: "Card text" })
    .getByRole("button", { name: "Source" })
    .click();
  await expect
    .poll(
      async () =>
        (await api(request, "GET", `/user/${user.name}/settings`, { user })).body,
    )
    .toEqual({
      values: {
        "sardonyx.theme": "dracula",
        "sardonyx.showNsfw": true,
        "sardonyx.perPage": 50,
        "sardonyx.tileSize": "small",
        "sardonyx.cardText": "source",
      },
    });

  // a second browser has them after logging in, and after a reload
  const second = await browser.newContext();
  const two = await second.newPage();
  await logIn(two, user, { keepSettings: true });
  await expectChosen(two, card);
  await two.reload();
  await expectChosen(two, card);

  // logging out there sets the defaults there
  await two.getByRole("banner").getByRole("button", { name: user.name }).click();
  await two.getByRole("menuitem", { name: "Log out" }).click();
  await expect(
    two.getByRole("banner").getByRole("link", { name: "Log in" }),
  ).toBeVisible();
  await expect(two.locator("html")).not.toHaveClass(/\bdracula\b/);
  expect(
    await two.evaluate(() =>
      Object.keys(localStorage).filter(
        (key) => key.startsWith("sardonyx.") && key !== "sardonyx.session",
      ),
    ),
  ).toEqual([]);

  // and not on the account, nor in the first browser
  await one.reload();
  await expectChosen(one, card);
  expect(
    (await api(request, "GET", `/user/${user.name}/settings`, { user })).body.values,
  ).toMatchObject({ "sardonyx.theme": "dracula", "sardonyx.cardText": "source" });

  await first.close();
  await second.close();
});
