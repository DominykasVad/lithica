import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { CARD, cardSite } from "@/card/fixtures";
import { POST } from "@/post/fixtures";
import { renderApp } from "@/test-utils";
import { charxCard, FakeXhr, pngCard } from "@/upload/fixtures";
import { lookupOf } from "@/upload/uploadSite";

const TOKEN = "f5a2c0de-0000-4000-8000-000000000001";

beforeAll(async () => {
  await import("./PostPage");
}, 15_000);

const AVATAR = {
  id: 91,
  contentUrl: "data/posts/91.png",
  thumbnailUrl: "data/generated-thumbnails/91.jpg",
  mimeType: "image/png",
};

const REPLACE_PRIVILEGES = {
  "posts:edit:content": "power",
  "uploads:create": "regular",
};

function setup({
  rank = "power",
  privileges = REPLACE_PRIVILEGES,
  post = {},
  card = { ...CARD, avatar: AVATAR },
  routes = {},
}: {
  rank?: string;
  privileges?: Record<string, string>;
  post?: Record<string, unknown>;
  card?: Record<string, unknown>;
  routes?: Record<string, unknown>;
} = {}) {
  sessionStorage.setItem(
    "sardonyx.session",
    JSON.stringify({ user: "ada", token: TOKEN }),
  );
  return cardSite({
    post: { ...POST, version: 3, ...post },
    card,
    info: {
      maxUploadSize: 10_000,
      config: { name: "My cards", privileges },
    },
    routes: {
      "GET /user/ada": { body: { name: "ada", rank } },
      ...routes,
    },
  });
}

describe("replacing a card's file", () => {
  let blobCount: number;

  beforeEach(() => {
    FakeXhr.all = [];
    vi.stubGlobal("XMLHttpRequest", FakeXhr);
    blobCount = 0;
    URL.createObjectURL = vi.fn(() => `blob:test/pic-${blobCount++}`);
    URL.revokeObjectURL = vi.fn();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    sessionStorage.clear();
  });

  it("hides the control without posts:edit:content or uploads:create", async () => {
    // Missing posts:edit:content (regular < power)
    setup({ rank: "regular" });
    const first = renderApp("/posts/5");
    await screen.findByRole("heading", { name: "Mira Vell", level: 1 });
    expect(screen.queryByRole("button", { name: /Replace file/ })).toBeNull();
    first.unmount();

    // Missing uploads:create
    setup({
      rank: "power",
      privileges: { "posts:edit:content": "power", "uploads:create": "administrator" },
    });
    const second = renderApp("/posts/5");
    await screen.findByRole("heading", { name: "Mira Vell", level: 1 });
    expect(screen.queryByRole("button", { name: /Replace file/ })).toBeNull();
    second.unmount();

    // File-less card with privileges -> "Add a file…"
    setup({
      post: { type: null, contentUrl: null, thumbnailUrl: null },
    });
    renderApp("/posts/5");
    expect(
      await screen.findByRole("button", { name: "Add a file…" }),
    ).toBeInTheDocument();
  });

  it("uploads, compares, shows pictures and similarity, sends version and keepOldPicture, and links kept post", async () => {
    const sent = setup({
      routes: {
        "POST /modules/cards/post/5/file/compare": {
          body: {
            samePixels: false,
            similarity: 0.87,
            oldPicture: true,
            newPicture: true,
          },
        },
        "POST /modules/cards/file-picture": {
          body: null,
          raw: new Uint8Array([137, 80, 78, 71]),
          headers: { "Content-Type": "image/png" },
        },
        "PUT /modules/cards/post/5/file": {
          body: {
            post: { ...POST, version: 4 },
            keptPostId: 99,
            samePicture: false,
          },
        },
      },
    });
    renderApp("/posts/5");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Replace file…" }));
    const dialog = await screen.findByRole("dialog", { name: "Replace the file" });

    const input = within(dialog).getByLabelText("Card file (PNG or CHARX)");
    const file = new File([new Uint8Array([1, 2, 3])], "new-card.png", {
      type: "image/png",
    });
    fireEvent.change(input, { target: { files: [file] } });

    expect(FakeXhr.all).toHaveLength(1);
    expect(FakeXhr.all[0]?.url).toMatch(/\/uploads$/);
    act(() => FakeXhr.all[0]?.respond(200, { token: "tok-abc" }));

    expect(await within(dialog).findByText(/Similarity 87%/)).toBeInTheDocument();
    expect(dialog).toHaveTextContent("rough guide");
    expect(within(dialog).getByAltText("Current")).toBeInTheDocument();
    expect(within(dialog).getByAltText("New")).toHaveAttribute(
      "src",
      "blob:test/pic-0",
    );

    // Checkbox is checked by default; uncheck it to verify its value is sent
    const checkbox = within(dialog).getByRole("checkbox", {
      name: /Keep the old picture/,
    });
    expect(checkbox).toBeChecked();
    await user.click(checkbox);
    expect(checkbox).not.toBeChecked();

    await user.click(within(dialog).getByRole("button", { name: "Replace the file" }));

    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Replace the file" })).toBeNull(),
    );

    const compareReq = sent.find(
      (one) => one.path === "/modules/cards/post/5/file/compare",
    );
    expect(compareReq?.body).toEqual({ contentToken: "tok-abc" });

    const picReq = sent.find((one) => one.path === "/modules/cards/file-picture");
    expect(picReq?.body).toEqual({ contentToken: "tok-abc" });

    const putReq = sent.find(
      (one) =>
        one.method === "PUT" && one.path.startsWith("/modules/cards/post/5/file"),
    );
    expect(putReq?.body).toEqual({
      contentToken: "tok-abc",
      version: 3,
      keepOldPicture: false,
    });

    // Blob URL revoked when dialog closes
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:test/pic-0");

    // Kept post link shown in the aside
    const status = await screen.findByRole("status");
    expect(status).toHaveTextContent("Old picture kept as post #99");
    expect(within(status).getByRole("link", { name: "post #99" })).toHaveAttribute(
      "href",
      "/posts/99",
    );
  });

  it("hides the keep checkbox for identical pixels and sends keepOldPicture true", async () => {
    const sent = setup({
      routes: {
        "POST /modules/cards/post/5/file/compare": {
          body: {
            samePixels: true,
            similarity: 1,
            oldPicture: true,
            newPicture: true,
          },
        },
        "POST /modules/cards/file-picture": {
          body: null,
          raw: new Uint8Array([137, 80, 78, 71]),
          headers: { "Content-Type": "image/png" },
        },
        "PUT /modules/cards/post/5/file": {
          body: { post: { ...POST, version: 4 }, keptPostId: null, samePicture: true },
        },
      },
    });
    renderApp("/posts/5");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Replace file…" }));
    const dialog = await screen.findByRole("dialog", { name: "Replace the file" });

    const input = within(dialog).getByLabelText("Card file (PNG or CHARX)");
    fireEvent.change(input, {
      target: { files: [new File(["x"], "same.png", { type: "image/png" })] },
    });
    act(() => FakeXhr.all[0]?.respond(200, { token: "tok-same" }));

    expect(await within(dialog).findByText("Same picture")).toBeInTheDocument();
    expect(within(dialog).queryByRole("checkbox")).toBeNull();

    await user.click(within(dialog).getByRole("button", { name: "Replace the file" }));
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Replace the file" })).toBeNull(),
    );

    const putReq = sent.find(
      (one) =>
        one.method === "PUT" && one.path.startsWith("/modules/cards/post/5/file"),
    );
    expect(putReq?.body).toEqual({
      contentToken: "tok-same",
      version: 3,
      keepOldPicture: true,
    });
  });

  it("hides the keep checkbox when oldPicture is false and warns when newPicture is false", async () => {
    setup({
      card: { ...CARD, avatar: null },
      routes: {
        "POST /modules/cards/post/5/file/compare": {
          body: {
            samePixels: false,
            similarity: null,
            oldPicture: false,
            newPicture: false,
          },
        },
        "POST /modules/cards/file-picture": {
          status: 404,
          body: {
            name: "CardNotFoundError",
            title: "Not found",
            description: "The file has no picture.",
          },
        },
      },
    });
    renderApp("/posts/5");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Replace file…" }));
    const dialog = await screen.findByRole("dialog", { name: "Replace the file" });

    const input = within(dialog).getByLabelText("Card file (PNG or CHARX)");
    fireEvent.change(input, {
      target: { files: [new File(["x"], "nopic.charx")] },
    });
    act(() => FakeXhr.all[0]?.respond(200, { token: "tok-nopic" }));

    expect(
      await within(dialog).findByText(
        "The card will have no avatar; PNG export needs one.",
      ),
    ).toBeInTheDocument();
    expect(dialog).toHaveTextContent("No avatar");
    expect(dialog).toHaveTextContent("No picture in this file");
    expect(dialog).toHaveTextContent("Similarity unknown");
    expect(within(dialog).queryByRole("checkbox")).toBeNull();
  });

  it("shows Conflict with Reload on 409", async () => {
    setup({
      routes: {
        "POST /modules/cards/post/5/file/compare": {
          body: {
            samePixels: false,
            similarity: 0.5,
            oldPicture: true,
            newPicture: true,
          },
        },
        "POST /modules/cards/file-picture": {
          body: null,
          raw: new Uint8Array([1, 2, 3]),
          headers: { "Content-Type": "image/png" },
        },
        "PUT /modules/cards/post/5/file": {
          status: 409,
          body: {
            name: "IntegrityError",
            title: "Conflict",
            description: "Someone else edited this post.",
          },
        },
      },
    });
    renderApp("/posts/5");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Replace file…" }));
    const dialog = await screen.findByRole("dialog", { name: "Replace the file" });

    const input = within(dialog).getByLabelText("Card file (PNG or CHARX)");
    fireEvent.change(input, {
      target: { files: [new File(["x"], "card.png", { type: "image/png" })] },
    });
    act(() => FakeXhr.all[0]?.respond(200, { token: "tok-409" }));

    await within(dialog).findByText(/Similarity 50%/);
    await user.click(within(dialog).getByRole("button", { name: "Replace the file" }));

    const alert = await within(dialog).findByRole("alert");
    expect(alert).toHaveTextContent("Changed meanwhile by someone else");
    expect(within(alert).getByRole("button", { name: "Reload" })).toBeInTheDocument();
  });

  it("renders a video preview as a blurred video under the NSFW cover, never an img", async () => {
    setup({
      post: { nsfw: true },
      routes: {
        "POST /modules/cards/post/5/file/compare": {
          body: {
            samePixels: false,
            similarity: 0.75,
            oldPicture: true,
            newPicture: true,
          },
        },
        "POST /modules/cards/file-picture": {
          body: null,
          raw: new Uint8Array([0, 0, 0, 24]),
          headers: { "Content-Type": "video/mp4" },
        },
      },
    });
    renderApp("/posts/5");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Replace file…" }));
    const dialog = await screen.findByRole("dialog", { name: "Replace the file" });

    const input = within(dialog).getByLabelText("Card file (PNG or CHARX)");
    fireEvent.change(input, {
      target: { files: [new File(["x"], "card.charx")] },
    });
    act(() => FakeXhr.all[0]?.respond(200, { token: "tok-vid" }));

    await within(dialog).findByText(/Similarity 75%/);
    expect(within(dialog).queryByAltText("New")).toBeNull();
    const video = dialog.querySelector("video");
    expect(video).not.toBeNull();
    expect(video).toHaveAttribute("src", "blob:test/pic-0");
    expect(video?.muted).toBe(true);
    expect(video).toHaveAttribute("playsinline");
    expect(video).not.toHaveAttribute("controls");
    expect(video).not.toHaveAttribute("autoplay");
    expect(video?.className).toContain("blur");
    expect(
      within(dialog).getAllByRole("button", { name: "Show this post" }),
    ).toHaveLength(2);
  });
});

describe("choosing tags when replacing a card's file", () => {
  let blobCount: number;

  const COMPARE_OK = {
    "POST /modules/cards/post/5/file/compare": {
      body: {
        samePixels: false,
        similarity: 0.8,
        oldPicture: true,
        newPicture: true,
      },
    },
    "POST /modules/cards/file-picture": {
      body: null,
      raw: new Uint8Array([137, 80, 78, 71]),
      headers: { "Content-Type": "image/png" },
    },
    "PUT /modules/cards/post/5/file": {
      body: { post: { ...POST, version: 4 }, keptPostId: null, samePicture: false },
    },
  };

  function cardFile(
    name: string,
    tags: string[],
    { creator = "Ann Marie" }: { creator?: string } = {},
  ) {
    return new File([pngCard(tags, "chara", { data: { creator } }) as BlobPart], name, {
      type: "image/png",
    });
  }

  async function openAndPick(file: File, token = "tok-1") {
    const user = userEvent.setup();
    await user.click(
      await screen.findByRole("button", { name: /Replace file|Add a file/ }),
    );
    const dialog = await screen.findByRole("dialog");
    const input = within(dialog).getByLabelText("Card file (PNG or CHARX)");
    const before = FakeXhr.all.length;
    fireEvent.change(input, { target: { files: [file] } });
    act(() => FakeXhr.all[before]?.respond(200, { token }));
    await within(dialog).findByText(/Similarity 80%/);
    return { user, dialog, input };
  }

  const field = (dialog: HTMLElement, name: "On the card" | "Left out") =>
    within(dialog).getByRole("region", { name: new RegExp(`^${name}`) });

  const tagsIn = (dialog: HTMLElement, name: "On the card" | "Left out") =>
    within(field(dialog, name))
      .queryAllByRole("listitem")
      .map((item) => item.querySelector("span[title]")?.textContent ?? "");

  beforeEach(() => {
    FakeXhr.all = [];
    vi.stubGlobal("XMLHttpRequest", FakeXhr);
    blobCount = 0;
    URL.createObjectURL = vi.fn(() => `blob:test/pic-${blobCount++}`);
    URL.revokeObjectURL = vi.fn();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    sessionStorage.clear();
  });

  it("shows nothing when all tags of the new file are already on the post or fixed", async () => {
    const sent = setup({
      post: {
        tags: [{ names: ["fantasy"], category: "default", usages: 4 }],
      },
      routes: {
        ...COMPARE_OK,
        "POST /modules/cards/tag-lookup": lookupOf({ fantasy: 4, nsfw: 1 }),
      },
    });
    renderApp("/posts/5");
    // Only fantasy (already on post), creator (fixed by module), and nsfw (fixed by site)
    const { user, dialog } = await openAndPick(
      cardFile("same-tags.png", ["fantasy", "ann_marie", "nsfw"]),
    );

    expect(within(dialog).queryByRole("region", { name: "On the card" })).toBeNull();
    expect(within(dialog).queryByRole("region", { name: "Left out" })).toBeNull();

    await user.click(within(dialog).getByRole("button", { name: "Replace the file" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    const putReq = sent.find(
      (one) =>
        one.method === "PUT" && one.path.startsWith("/modules/cards/post/5/file"),
    );
    expect(putReq?.body).toEqual({
      contentToken: "tok-1",
      version: 3,
      keepOldPicture: true,
    });
  });

  it("starts previously left-out tags in Left out, keeps NSFW fixed, and sends left-out names as skipAutoTags", async () => {
    const sent = setup({
      post: {
        tags: [{ names: ["fantasy"], category: "default", usages: 10 }],
      },
      // Current card names fantasy and slow-burn; post only has fantasy -> slow-burn was left out
      card: { ...CARD, avatar: AVATAR, tags: ["fantasy", "slow-burn"] },
      routes: {
        ...COMPARE_OK,
        "POST /modules/cards/tag-lookup": lookupOf({
          "slow-burn": 5,
          adventure: 3,
          nsfw: 2,
        }),
      },
    });
    renderApp("/posts/5");
    const { user, dialog } = await openAndPick(
      cardFile("v2.png", ["fantasy", "slow-burn", "adventure", "brand_new", "nsfw"]),
    );

    // fantasy is already on the post, so it is not listed at all
    expect(tagsIn(dialog, "On the card")).toEqual(["adventure", "nsfw"]);
    expect(tagsIn(dialog, "Left out")).toEqual(["slow-burn", "brand_new"]);
    // NSFW is fixed and cannot be moved
    expect(field(dialog, "On the card")).toHaveTextContent("the site keeps this tag");
    expect(within(dialog).queryByRole("button", { name: "Leave out nsfw" })).toBeNull();

    // Move brand_new to the card; slow-burn stays left out
    await user.click(
      within(dialog).getByRole("button", { name: "Put brand_new on the card" }),
    );
    expect(tagsIn(dialog, "On the card")).toEqual(["adventure", "nsfw", "brand_new"]);
    expect(tagsIn(dialog, "Left out")).toEqual(["slow-burn"]);

    await user.click(within(dialog).getByRole("button", { name: "Replace the file" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    const putReq = sent.find(
      (one) =>
        one.method === "PUT" && one.path.startsWith("/modules/cards/post/5/file"),
    );
    expect(putReq?.body).toEqual({
      contentToken: "tok-1",
      version: 3,
      keepOldPicture: true,
      skipAutoTags: ["slow-burn"],
    });
  });

  it("shows a one-line notice when tag lookup fails and still allows replacing", async () => {
    const sent = setup({
      post: { tags: [] },
      routes: {
        ...COMPARE_OK,
        "POST /modules/cards/tag-lookup": {
          status: 500,
          body: { name: "Oops", title: "Broken", description: "Down." },
        },
      },
    });
    renderApp("/posts/5");
    const { user, dialog } = await openAndPick(cardFile("v2.png", ["mystery"]));

    expect(dialog).toHaveTextContent(
      "The site couldn't be asked about this file's tags: the site adds the file's tags.",
    );
    expect(within(dialog).queryByRole("region", { name: "On the card" })).toBeNull();

    await user.click(within(dialog).getByRole("button", { name: "Replace the file" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    const putReq = sent.find(
      (one) =>
        one.method === "PUT" && one.path.startsWith("/modules/cards/post/5/file"),
    );
    expect(putReq?.body).toEqual({
      contentToken: "tok-1",
      version: 3,
      keepOldPicture: true,
    });
  });

  it("shows a one-line notice when the file's tags can't be read in the browser and still allows replacing", async () => {
    const sent = setup({
      post: { tags: [] },
      routes: COMPARE_OK,
    });
    renderApp("/posts/5");
    const unreadable = new File(
      [(await charxCard(["sea"], { declaredSize: 1e8 })) as BlobPart],
      "huge.charx",
    );
    const { user, dialog } = await openAndPick(unreadable);

    expect(dialog).toHaveTextContent(
      "This file's tags can't be read here: the site adds the file's tags.",
    );
    expect(within(dialog).queryByRole("region", { name: "On the card" })).toBeNull();

    await user.click(within(dialog).getByRole("button", { name: "Replace the file" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    const putReq = sent.find(
      (one) =>
        one.method === "PUT" && one.path.startsWith("/modules/cards/post/5/file"),
    );
    expect(putReq?.body).toEqual({
      contentToken: "tok-1",
      version: 3,
      keepOldPicture: true,
    });
  });

  it("keeps the tag choice across a 409 conflict and reload", async () => {
    let putCalls = 0;
    let version = 3;
    const sent = setup({
      post: { tags: [] },
      card: { ...CARD, avatar: AVATAR, tags: [] },
      routes: {
        ...COMPARE_OK,
        "GET /post/5": () => ({
          body: {
            ...POST,
            version,
            tags: [],
            card: {
              name: "Mira Vell",
              creator: "Ann Marie",
              spec: "v3",
              format: "charx",
              greetingCount: 3,
              lorebookEntryCount: 25,
            },
          },
        }),
        "POST /modules/cards/tag-lookup": lookupOf({ adventure: 3 }),
        "PUT /modules/cards/post/5/file": () => {
          putCalls++;
          if (putCalls === 1) {
            version = 4;
            return {
              status: 409,
              body: {
                name: "IntegrityError",
                title: "Conflict",
                description: "Someone else edited this post.",
              },
            };
          }
          return {
            body: {
              post: { ...POST, version: 5 },
              keptPostId: null,
              samePicture: false,
            },
          };
        },
      },
    });
    renderApp("/posts/5");
    const { user, dialog } = await openAndPick(
      cardFile("v2.png", ["adventure", "brand_new"]),
    );

    // Move brand_new onto the card, and leave out adventure
    await user.click(
      within(dialog).getByRole("button", { name: "Put brand_new on the card" }),
    );
    await user.click(
      within(dialog).getByRole("button", { name: "Leave out adventure" }),
    );
    expect(tagsIn(dialog, "On the card")).toEqual(["brand_new"]);
    expect(tagsIn(dialog, "Left out")).toEqual(["adventure"]);

    await user.click(within(dialog).getByRole("button", { name: "Replace the file" }));
    const alert = await within(dialog).findByRole("alert");
    expect(alert).toHaveTextContent("Changed meanwhile by someone else");

    // Choice survives 409 and Reload
    await user.click(within(alert).getByRole("button", { name: "Reload" }));
    await waitFor(() => expect(within(dialog).queryByRole("alert")).toBeNull());
    expect(tagsIn(dialog, "On the card")).toEqual(["brand_new"]);
    expect(tagsIn(dialog, "Left out")).toEqual(["adventure"]);

    // Second attempt sends the updated version and the same skipAutoTags
    await user.click(within(dialog).getByRole("button", { name: "Replace the file" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    const puts = sent.filter(
      (one) =>
        one.method === "PUT" && one.path.startsWith("/modules/cards/post/5/file"),
    );
    expect(puts).toHaveLength(2);
    expect(puts[1]?.body).toEqual({
      contentToken: "tok-1",
      version: 4,
      keepOldPicture: true,
      skipAutoTags: ["adventure"],
    });
  });

  it("starts afresh when another file is chosen afterwards", async () => {
    setup({
      post: { tags: [] },
      card: { ...CARD, avatar: AVATAR, tags: [] },
      routes: {
        ...COMPARE_OK,
        "POST /modules/cards/tag-lookup": lookupOf({ alpha: 2, beta: 2 }),
      },
    });
    renderApp("/posts/5");
    const { user, dialog, input } = await openAndPick(
      cardFile("first.png", ["alpha", "new_one"]),
      "tok-1",
    );

    await user.click(
      within(dialog).getByRole("button", { name: "Put new_one on the card" }),
    );
    expect(tagsIn(dialog, "On the card")).toEqual(["alpha", "new_one"]);

    // Pick a second file
    const before = FakeXhr.all.length;
    fireEvent.change(input, {
      target: { files: [cardFile("second.png", ["beta", "new_two"])] },
    });
    act(() => FakeXhr.all[before]?.respond(200, { token: "tok-2" }));

    await waitFor(() => expect(tagsIn(dialog, "On the card")).toEqual(["beta"]));
    expect(tagsIn(dialog, "Left out")).toEqual(["new_two"]);
  });

  it("does not submit on Enter in Find a tag, and Escape empties Find a tag before closing", async () => {
    const many = Array.from({ length: 35 }, (_, i) => `tag_${i}`);
    const sent = setup({
      post: { tags: [] },
      card: { ...CARD, avatar: AVATAR, tags: [] },
      routes: {
        ...COMPARE_OK,
        "POST /modules/cards/tag-lookup": lookupOf({}),
      },
    });
    renderApp("/posts/5");
    const { user, dialog } = await openAndPick(cardFile("many.png", many));

    const search = within(dialog).getByRole("textbox", { name: "Find a tag" });
    await user.click(search);
    await user.type(search, "tag_1{Enter}");

    // Enter in the search box must not submit the replacement PUT
    expect(
      sent.filter(
        (one) =>
          one.method === "PUT" && one.path.startsWith("/modules/cards/post/5/file"),
      ),
    ).toHaveLength(0);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(search).toHaveValue("tag_1");

    // First Escape empties the search box and keeps the dialog open
    await user.keyboard("{Escape}");
    expect(search).toHaveValue("");
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    // Second Escape closes the dialog
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("closes on Escape when a file is chosen and the file input has focus", async () => {
    setup({
      post: { tags: [] },
      card: { ...CARD, avatar: AVATAR, tags: [] },
      routes: {
        ...COMPARE_OK,
        "POST /modules/cards/tag-lookup": lookupOf({ alpha: 2 }),
      },
    });
    renderApp("/posts/5");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Replace file…" }));
    const dialog = await screen.findByRole("dialog");
    const input = within(dialog).getByLabelText<HTMLInputElement>(
      "Card file (PNG or CHARX)",
    );
    await user.upload(input, cardFile("one.png", ["alpha"]));
    act(() => FakeXhr.all[0]?.respond(200, { token: "tok-esc" }));
    await within(dialog).findByText(/Similarity 80%/);

    expect(input).toHaveFocus();
    expect(input.value).not.toBe("");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  const ARCHIVE_PRIVILEGES = {
    ...REPLACE_PRIVILEGES,
    "posts:edit:typedRelations": "power",
  };

  const linkedCardFile = (name: string, tags: string[] = []) =>
    new File(
      [
        pngCard(tags, "ccv3", {
          data: {
            name: "Mira Vell",
            creator: "Ann Marie",
            description: "See ![pic](https://img.example/pic.png)",
          },
        }) as BlobPart,
      ],
      name,
      { type: "image/png" },
    );

  it("shows the download checkbox on by default and queues archiving after replace", async () => {
    const sent = setup({
      privileges: ARCHIVE_PRIVILEGES,
      post: { tags: [] },
      card: { ...CARD, avatar: AVATAR, tags: [] },
      routes: {
        ...COMPARE_OK,
        "POST /modules/cards/post/5/archive": { body: { queued: true } },
      },
    });
    renderApp("/posts/5");
    const { user, dialog } = await openAndPick(linkedCardFile("linked.png"));

    const box = within(dialog).getByRole("checkbox", {
      name: "Download linked pictures into Lithica",
    });
    expect(box).toBeChecked();

    // Pressing Enter on the checkbox must not submit the form
    box.focus();
    await user.keyboard("{Enter}");
    expect(
      sent.filter(
        (one) =>
          one.method === "PUT" && one.path.startsWith("/modules/cards/post/5/file"),
      ),
    ).toHaveLength(0);
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    await user.click(within(dialog).getByRole("button", { name: "Replace the file" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() =>
      expect(
        sent.filter(
          (one) =>
            one.method === "POST" && one.path === "/modules/cards/post/5/archive",
        ),
      ).toHaveLength(1),
    );
  });

  it("sends no archive request when the download checkbox is unchecked", async () => {
    const sent = setup({
      privileges: ARCHIVE_PRIVILEGES,
      post: { tags: [] },
      card: { ...CARD, avatar: AVATAR, tags: [] },
      routes: {
        ...COMPARE_OK,
        "POST /modules/cards/post/5/archive": { body: { queued: true } },
      },
    });
    renderApp("/posts/5");
    const { user, dialog } = await openAndPick(linkedCardFile("linked.png"));

    const box = within(dialog).getByRole("checkbox", {
      name: "Download linked pictures into Lithica",
    });
    await user.click(box);
    expect(box).not.toBeChecked();

    await user.click(within(dialog).getByRole("button", { name: "Replace the file" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(
      sent.filter(
        (one) => one.method === "POST" && one.path === "/modules/cards/post/5/archive",
      ),
    ).toHaveLength(0);
  });

  it("shows a notice on the card page and leaves replacement intact when archive fails", async () => {
    setup({
      privileges: ARCHIVE_PRIVILEGES,
      post: { tags: [] },
      card: { ...CARD, avatar: AVATAR, tags: [] },
      routes: {
        ...COMPARE_OK,
        "POST /modules/cards/post/5/archive": {
          status: 500,
          body: { name: "ServerError", title: "Error", description: "Boom" },
        },
      },
    });
    renderApp("/posts/5");
    const { user, dialog } = await openAndPick(linkedCardFile("linked.png"));
    await user.click(within(dialog).getByRole("button", { name: "Replace the file" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(/Image links tab/);
  });

  it("hides the download checkbox without archive privileges and resets when choosing another file", async () => {
    // Missing posts:edit:typedRelations
    setup({
      privileges: REPLACE_PRIVILEGES,
      post: { tags: [] },
      card: { ...CARD, avatar: AVATAR, tags: [] },
      routes: { ...COMPARE_OK },
    });
    const first = renderApp("/posts/5");
    const { dialog: d1 } = await openAndPick(linkedCardFile("linked.png"));
    expect(
      within(d1).queryByRole("checkbox", {
        name: "Download linked pictures into Lithica",
      }),
    ).toBeNull();
    first.unmount();

    // With privileges: unchecking and picking another file starts afresh
    setup({
      privileges: ARCHIVE_PRIVILEGES,
      post: { type: null, contentUrl: null, thumbnailUrl: null, tags: [] },
      card: { ...CARD, avatar: null, tags: [] },
      routes: { ...COMPARE_OK },
    });
    renderApp("/posts/5");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Add a file…" }));
    const dialog = await screen.findByRole("dialog", { name: "Add a file" });
    const input = within(dialog).getByLabelText("Card file (PNG or CHARX)");

    const firstIdx = FakeXhr.all.length;
    fireEvent.change(input, { target: { files: [linkedCardFile("one.png")] } });
    act(() => FakeXhr.all[firstIdx]?.respond(200, { token: "tok-a" }));
    const box = await within(dialog).findByRole("checkbox", {
      name: "Download linked pictures into Lithica",
    });
    await user.click(box);
    expect(box).not.toBeChecked();

    // Picking a file without linked pictures hides the box
    const secondIdx = FakeXhr.all.length;
    fireEvent.change(input, { target: { files: [cardFile("plain.png", [])] } });
    act(() => FakeXhr.all[secondIdx]?.respond(200, { token: "tok-b" }));
    await waitFor(() =>
      expect(
        within(dialog).queryByRole("checkbox", {
          name: "Download linked pictures into Lithica",
        }),
      ).toBeNull(),
    );

    // Picking a linked file again starts checked
    const thirdIdx = FakeXhr.all.length;
    fireEvent.change(input, { target: { files: [linkedCardFile("two.png")] } });
    act(() => FakeXhr.all[thirdIdx]?.respond(200, { token: "tok-c" }));
    expect(
      await within(dialog).findByRole("checkbox", {
        name: "Download linked pictures into Lithica",
      }),
    ).toBeChecked();
  });
});
