/** Which fields of the card editor can be opened large. */
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, beforeEach, expect, it, vi } from "vitest";
import type { EditorOptions } from "@/editor/codeMirror";
import { loadEditor } from "@/editor/load";
import { POST } from "@/post/fixtures";
import { INFO, renderApp } from "@/test-utils";
import { cardSite } from "./fixtures";

vi.mock("@/editor/load");
beforeAll(() => import("./EditCardPage"));

const RAW = {
  spec: "chara_card_v2",
  spec_version: "2.0",
  data: {
    name: "Mira Vell",
    creator_notes: "Notes.",
    first_mes: "One",
    alternate_greetings: ["Two"],
    group_only_greetings: ["All"],
    source: ["https://example.com/mira"],
    extensions: { fav: true },
    assets: [{ type: "icon" }],
  },
};

let made: EditorOptions[] = [];
beforeEach(() => {
  made = [];
  vi.mocked(loadEditor).mockResolvedValue({
    createEditor: (options: EditorOptions) => {
      made.push(options);
      const nothing = () => {};
      return { focus: nothing, destroy: nothing, escape: () => false };
    },
  } as never);
  sessionStorage.setItem(
    "sardonyx.session",
    JSON.stringify({ user: "ada", token: "f5a2c0de" }),
  );
  cardSite({
    info: {
      config: { ...INFO.config, privileges: { "posts:edit:document": "regular" } },
    },
    routes: {
      "GET /user/ada": { body: { name: "ada", rank: "regular" } },
      "GET /post/5": {
        body: {
          ...POST,
          kind: "card",
          version: 3,
          nsfw: false,
          card: { name: "Mira Vell", creator: "", spec: "v2", format: "png" },
        },
      },
      "GET /post/5/document": {
        body: {
          kind: "card",
          version: 7,
          data: { spec: "v2", card: RAW, lorebooks: [], avatar: null },
        },
      },
    },
  });
});

const openers = () =>
  screen
    .queryAllByRole("button", { name: /in the large editor$/ })
    .map((one) => one.getAttribute("aria-label")?.slice(5, -20));

it("are the long texts, in Preview too, and no one-line field", async () => {
  renderApp("/posts/5/edit");
  const user = userEvent.setup();
  const tab = (name: string | RegExp) => user.click(screen.getByRole("tab", { name }));
  await screen.findByRole("textbox", { name: "Creator notes" });
  expect(openers()).toEqual(["Creator notes"]);
  await tab("Details");
  expect(openers()).toEqual([]);
  await tab("Description");
  expect(openers()).toEqual(["Description", "Personality", "Scenario"]);
  await user.click(screen.getByRole("button", { name: "Preview" }));
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(openers()).toEqual(["Description", "Personality", "Scenario"]);
  await tab(/^Greetings/);
  expect(openers()).toEqual(["Greeting #1 (Main)"]);
  await user.click(screen.getByRole("button", { name: "Group greeting #1" }));
  expect(openers()).toEqual(["Group greeting #1"]);
  await tab("Examples");
  expect(openers()).toEqual(["Example messages"]);
  await tab("Prompts");
  expect(openers()).toEqual([
    "System prompt",
    "Post-history instructions",
    "Character's Note",
  ]);
});

it("take what is typed into the draft at once", async () => {
  renderApp("/posts/5/edit");
  const user = userEvent.setup();
  await user.click(
    await screen.findByRole("button", {
      name: "Open Creator notes in the large editor",
    }),
  );
  await waitFor(() => expect(made).not.toHaveLength(0));
  const dialog = screen.getByRole("dialog", { name: "Creator notes" });
  act(() => made.at(-1)?.onChange("Typed *large*."));
  await user.click(within(dialog).getByRole("button", { name: "Preview" }));
  await waitFor(() => expect(dialog.querySelector("em")).toHaveTextContent("large"));
  expect(screen.getByText("Unsaved changes")).toBeInTheDocument();
  await user.keyboard("{Escape}");
  expect(screen.getByRole("textbox", { name: "Creator notes" })).toHaveValue(
    "Typed *large*.",
  );
});

it("are the unlocked JSON fields of Other data, not the links", async () => {
  renderApp("/posts/5/edit?tab=other");
  const user = userEvent.setup();
  const region = (name: string) => screen.getByRole("region", { name });
  await screen.findByRole("region", { name: "extensions" });
  expect(openers()).toEqual([]);
  for (const name of ["source", "extensions"]) {
    await user.click(
      within(region(name)).getByRole("button", { name: "Unlock editing" }),
    );
  }
  expect(openers()).toEqual(["extensions"]);
  expect(within(region("assets")).queryByRole("button")).toBeNull();

  await user.click(
    screen.getByRole("button", { name: "Open extensions in the large editor" }),
  );
  await waitFor(() => expect(made).not.toHaveLength(0));
  expect(made.at(-1)).toMatchObject({ kind: "json", text: '{\n  "fav": true\n}' });
  const dialog = screen.getByRole("dialog", { name: "extensions" });
  expect(within(dialog).queryByRole("button", { name: "Insert macro" })).toBeNull();
  expect(within(dialog).queryByRole("button", { name: "Preview" })).toBeNull();
  // an error without a place in the text
  act(() => made.at(-1)?.onChange('{"depth_prompt": {}}'));
  await waitFor(() =>
    expect(within(dialog).getByRole("status")).toHaveTextContent(
      /^depth_prompt can.t be set here/,
    ),
  );
});
