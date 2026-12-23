import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CARD, cardSite } from "@/card/fixtures";
import { POST } from "@/post/fixtures";
import { renderApp } from "@/test-utils";
import { FakeXhr } from "@/upload/fixtures";

const TOKEN = "f5a2c0de-0000-4000-8000-000000000001";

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
    expect(screen.queryByRole("button", { name: /Replace the file/ })).toBeNull();
    first.unmount();

    // Missing uploads:create
    setup({
      rank: "power",
      privileges: { "posts:edit:content": "power", "uploads:create": "administrator" },
    });
    const second = renderApp("/posts/5");
    await screen.findByRole("heading", { name: "Mira Vell", level: 1 });
    expect(screen.queryByRole("button", { name: /Replace the file/ })).toBeNull();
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
    await user.click(await screen.findByRole("button", { name: "Replace the file…" }));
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
    await user.click(await screen.findByRole("button", { name: "Replace the file…" }));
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
    await user.click(await screen.findByRole("button", { name: "Replace the file…" }));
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
    await user.click(await screen.findByRole("button", { name: "Replace the file…" }));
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
    await user.click(await screen.findByRole("button", { name: "Replace the file…" }));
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
