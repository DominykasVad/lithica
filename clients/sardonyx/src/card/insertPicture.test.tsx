/** Pictures put into the card editor's texts. The dialog itself: src/picker. */
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import type { EditorOptions } from "@/editor/codeMirror";
import { loadEditor } from "@/editor/load";
import { POST } from "@/post/fixtures";
import { INFO, renderApp, type Sent } from "@/test-utils";
import { FakeXhr } from "@/upload/fixtures";
import { file } from "@/upload/uploadSite";
import { cardSite } from "./fixtures";

vi.mock("@/editor/load");
beforeAll(() => Promise.all([import("./EditCardPage"), import("@/post/PostPage")]));
afterEach(() => vi.unstubAllGlobals());

const RAW = {
  spec: "chara_card_v3",
  spec_version: "3.0",
  data: {
    name: "Mira Vell",
    creator_notes: "Notes.",
    first_mes: "Hello there.\r\n\r\nSit down.",
    group_only_greetings: ["All"],
  },
};
const picture = (id: number, more: Record<string, unknown> = {}) => ({
  id,
  kind: "media",
  mimeType: "image/png",
  contentUrl: `data/posts/${id}.png`,
  thumbnailUrl: `data/generated-thumbnails/${id}.jpg`,
  nsfw: false,
  ...more,
});

let made: EditorOptions[] = [];
beforeEach(() => {
  made = [];
  vi.mocked(loadEditor).mockResolvedValue({
    createEditor: (options: EditorOptions) => {
      made.push(options);
      const nothing = () => {};
      return {
        focus: nothing,
        destroy: nothing,
        escape: () => false,
        insertPicture: (one: string) => options.onChange(`${options.text}\n\n${one}`),
      };
    },
  } as never);
});

function site(routes: Record<string, unknown> = {}) {
  sessionStorage.setItem(
    "sardonyx.session",
    JSON.stringify({ user: "ada", token: "f5a2c0de" }),
  );
  const privileges = {
    "posts:edit:document": "regular",
    "posts:edit:tags": "regular",
    "posts:edit:safety": "regular",
    "uploads:create": "regular",
    "posts:create:identified": "regular",
  };
  const post = {
    ...POST,
    kind: "card",
    version: 3,
    nsfw: false,
    safety: "safe",
    card: { name: "Mira Vell", creator: "", spec: "v3", format: "png" },
  };
  return cardSite({
    info: { nsfwTag: "lewd", config: { ...INFO.config, privileges } },
    routes: {
      "GET /user/ada": { body: { name: "ada", rank: "regular" } },
      "GET /user/ada/settings": {
        body: { values: { "sardonyx.tagField": "text" } },
      },
      "GET /post/5": { body: post },
      "GET /post/5/document": {
        body: {
          kind: "card",
          version: 7,
          data: { spec: "v3", card: RAW, lorebooks: [], avatar: null },
        },
      },
      "GET /posts": { body: { total: 1, results: [picture(41)] } },
      "GET /tags": { body: { total: 0, results: [] } },
      "POST /modules/cards/post/5/image-links": (one: Sent) => ({
        body: {
          links: [],
          references: [{ id: 41, post: picture(41), originalUrls: [] }],
          untrackedLinks: 0,
          texts: (one.body as { texts: string[] }).texts,
          replaced: 0,
        },
      }),
      "PUT /modules/cards/post/5": { body: { post, version: 8, changed: true } },
      ...routes,
    },
  });
}

const field = (name: string) =>
  screen.findByRole<HTMLTextAreaElement>("textbox", { name });
const button = (name: string) => screen.getByRole("button", { name });
const tab = (name: string | RegExp) => screen.getByRole("tab", { name });
const preview = (name: string) =>
  screen.findByRole("region", { name: `Preview of ${name}` });
const inserts = () =>
  screen
    .queryAllByRole("button", { name: "Insert picture…" })
    .map((one) => one.closest("section")?.getAttribute("aria-label"));
const asked = (sent: Sent[]) =>
  sent.filter((one) => one.path.endsWith("/image-links")).length;

const FIRST = "Hello\n\n![A \\[lamp\\]](lithica:post/41)\n\nthere.\n\nSit down.";

/** Post 41 put behind "Hello" of the first message. */
async function insertIntoGreeting(
  user: ReturnType<typeof userEvent.setup>,
  description = "A [lamp]",
) {
  await user.click(await screen.findByRole("tab", { name: /^Greetings/ }));
  const greeting = await field("Greeting #1 (Main)");
  await user.click(greeting);
  greeting.setSelectionRange(5, 5);
  await user.click(button("Insert picture…"));
  const dialog = await screen.findByRole("dialog", { name: "Insert a picture" });
  await user.click(await within(dialog).findByRole("button", { name: "#41" }));
  fireEvent.change(within(dialog).getByRole("textbox", { name: /^Description/ }), {
    target: { value: description },
  });
  await user.click(within(dialog).getByRole("button", { name: "Insert" }));
  return greeting;
}

it("goes where the cursor was, is previewed without asking, and is saved", async () => {
  const sent = site();
  renderApp("/posts/5/edit");
  const user = userEvent.setup();
  const greeting = await insertIntoGreeting(user);
  expect(greeting).toHaveValue(FIRST);
  await waitFor(() => expect(greeting).toHaveFocus());
  const behind = FIRST.indexOf(")") + 1;
  expect([greeting.selectionStart, greeting.selectionEnd]).toEqual([behind, behind]);
  expect(
    await within(await preview("Greeting #1 (Main)")).findByRole("img", {
      name: "A [lamp]",
    }),
  ).toHaveAttribute("src", "/data/posts/41.png");
  expect(asked(sent)).toBe(0);
  expect(screen.queryByRole("button", { name: /^Load images/ })).toBeNull();

  await user.click(button("Save"));
  await screen.findByText("Saved as version 8.");
  const put = sent.find((one) => one.method === "PUT")?.body as { card: typeof RAW };
  expect(put.card.data.first_mes).toBe(FIRST.replaceAll("\n", "\r\n"));
});

it("is previewed in Styled too", async () => {
  localStorage.setItem("sardonyx.cardText", "styled");
  site({
    "GET /user/ada/settings": { body: { values: { "sardonyx.cardText": "styled" } } },
  });
  renderApp("/posts/5/edit");
  await insertIntoGreeting(userEvent.setup(), "A lamp");
  const shown = await preview("Greeting #1 (Main)");
  const frame = await waitFor(() => {
    const found = shown.querySelector("iframe");
    if (!found?.contentWindow) {
      throw new Error("no frame yet");
    }
    return found;
  });
  const post = vi.spyOn(frame.contentWindow as Window, "postMessage");
  fireEvent.load(frame);
  expect(post).toHaveBeenCalledWith(
    expect.objectContaining({
      html: expect.stringContaining('src="lithica:post/41"'),
      images: { "lithica:post/41": "/data/posts/41.png" },
    }),
    "*",
  );
  expect(screen.queryByRole("button", { name: /^Load images/ })).toBeNull();
});

it("is known again when a kept draft is gone on with", async () => {
  site();
  const view = renderApp("/posts/5/edit");
  const user = userEvent.setup();
  await insertIntoGreeting(user);
  await waitFor(() =>
    expect(localStorage.getItem("sardonyx.draft.5.ada")).toContain("lithica:post/41"),
  );
  view.unmount();

  const sent = site();
  renderApp("/posts/5/edit?tab=greetings");
  await user.click(await screen.findByRole("button", { name: "Keep editing" }));
  expect(await field("Greeting #1 (Main)")).toHaveValue(FIRST);
  expect(
    await within(await preview("Greeting #1 (Main)")).findByRole("img", {
      name: "A [lamp]",
    }),
  ).toHaveAttribute("src", "/data/posts/41.png");
  expect(asked(sent)).toBe(1);
});

it("goes at the end of a text that was not in use, and nowhere on Cancel", async () => {
  site();
  renderApp("/posts/5/edit");
  const user = userEvent.setup();
  const notes = await field("Creator notes");
  await user.click(button("Insert picture…"));
  await user.click(await screen.findByRole("button", { name: "Cancel" }));
  expect(notes).toHaveValue("Notes.");
  await waitFor(() => expect(button("Insert picture…")).toHaveFocus());
  expect(screen.getByText("No changes")).toBeInTheDocument();
  await user.click(button("Insert picture…"));
  await user.click(await screen.findByRole("button", { name: "#41" }));
  await user.click(button("Insert"));
  expect(notes).toHaveValue("Notes.\n\n![](lithica:post/41)");
});

it("can be put in from the large editor, which stays open", async () => {
  site();
  renderApp("/posts/5/edit");
  const user = userEvent.setup();
  await field("Creator notes");
  await user.click(button("Open Creator notes in the large editor"));
  await waitFor(() => expect(made).not.toHaveLength(0));
  const large = screen.getByRole("dialog", { name: "Creator notes" });
  await user.click(within(large).getByRole("button", { name: "Insert picture…" }));
  await user.click(await screen.findByRole("button", { name: "#41" }));
  await user.click(button("Insert"));
  expect(screen.queryByRole("dialog", { name: "Insert a picture" })).toBeNull();
  await user.click(within(large).getByRole("button", { name: "Preview" }));
  await waitFor(() =>
    expect(large.querySelector("img")).toHaveAttribute("src", "/data/posts/41.png"),
  );
  await user.click(button("Back to the field"));
  expect(await field("Creator notes")).toHaveValue("Notes.\n\n![](lithica:post/41)");
});

it("is offered at each text with a preview, and not in Preview alone", async () => {
  site();
  renderApp("/posts/5/edit");
  const user = userEvent.setup();
  await field("Creator notes");
  expect(inserts()).toEqual(["Creator notes"]);
  await user.click(tab("Details"));
  expect(inserts()).toEqual([]);
  await user.click(tab("Description"));
  expect(inserts()).toEqual(["Description", "Personality", "Scenario"]);
  await user.click(tab(/^Greetings/));
  await user.click(button("Group greeting #1"));
  expect(inserts()).toEqual(["Group greeting #1"]);
  await user.click(tab("Examples"));
  expect(inserts()).toEqual(["Example messages"]);
  await user.click(tab("Prompts"));
  expect(inserts()).toEqual([
    "System prompt",
    "Post-history instructions",
    "Character's Note",
  ]);
  await user.click(button("Preview"));
  expect(inserts()).toEqual([]);
});

it("gives an uploaded picture the draft's safety and the NSFW tag", async () => {
  FakeXhr.all = [];
  vi.stubGlobal("XMLHttpRequest", FakeXhr);
  const sent = site({
    "POST /posts": { body: { id: 42, type: "image" } },
    "GET /post/42": { body: picture(42, { nsfw: true }) },
  });
  renderApp("/posts/5/edit?tab=details");
  const user = userEvent.setup();
  fireEvent.change(await screen.findByRole("textbox", { name: /^Tags/ }), {
    target: { value: "fantasy Lewd" },
  });
  await user.click(screen.getByRole("radio", { name: "Unsafe" }));
  await user.click(tab("Creator notes"));
  await user.click(button("Insert picture…"));
  await user.click(await screen.findByRole("button", { name: "Upload" }));
  fireEvent.change(screen.getByTestId("picture-file"), {
    target: { files: [file("lamp.png")] },
  });
  await waitFor(() => expect(FakeXhr.all).toHaveLength(1));
  act(() => FakeXhr.all[0]?.respond(200, { token: "t1" }));
  await screen.findByText("Added as #42.");
  expect(sent.find((one) => one.method === "POST")?.body).toEqual({
    safety: "unsafe",
    tags: ["lewd"],
    contentToken: "t1",
  });
  await user.click(button("Insert"));
  expect(await field("Creator notes")).toHaveValue("Notes.\n\n![](lithica:post/42)");
});
