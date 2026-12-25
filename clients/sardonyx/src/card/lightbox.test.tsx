import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { POST } from "@/post/fixtures";
import { renderApp, type Sent } from "@/test-utils";
import { CARD, cardSite } from "./fixtures";

const TOKEN = "f5a2c0de-0000-4000-8000-000000000001";

function galleryRel(
  id: number,
  postId: number,
  opts: {
    type?: string;
    mimeType?: string;
    nsfw?: boolean;
    label?: string | null;
  } = {},
) {
  const isVideo = opts.type === "video" || opts.mimeType?.startsWith("video/");
  return {
    id,
    type: "gallery-of",
    label: opts.label ?? null,
    direction: "in",
    post: {
      id: postId,
      kind: "media",
      type: opts.type ?? (isVideo ? "video" : "image"),
      mimeType: opts.mimeType ?? (isVideo ? "video/mp4" : "image/png"),
      safety: opts.nsfw ? "unsafe" : "safe",
      nsfw: opts.nsfw ?? false,
      contentUrl: isVideo ? `data/posts/${postId}.mp4` : `data/posts/${postId}.png`,
      thumbnailUrl: `data/generated-thumbnails/${postId}.jpg`,
    },
  };
}

describe("card enlarged picture lightbox", () => {
  afterEach(() => {
    sessionStorage.clear();
  });

  it("opens the main picture alone without arrows, showing Open in Library only when listed", async () => {
    const user = userEvent.setup();

    // Unlisted avatar -> no Open in Library
    cardSite({
      card: {
        ...CARD,
        avatar: {
          id: 91,
          contentUrl: "data/posts/91.png",
          thumbnailUrl: "data/generated-thumbnails/91.jpg",
          mimeType: "image/png",
          listed: false,
        },
      },
    });
    const unlistedView = renderApp("/posts/5");
    const openBtn = await screen.findByRole("button", { name: "Enlarge the picture" });
    await user.click(openBtn);

    const dialog = await screen.findByRole("dialog");
    expect(
      within(dialog).queryByRole("button", { name: "Previous picture" }),
    ).toBeNull();
    expect(within(dialog).queryByRole("button", { name: "Next picture" })).toBeNull();
    expect(within(dialog).queryByRole("link", { name: "Open in Library" })).toBeNull();
    expect(within(dialog).getByRole("img", { name: "Mira Vell" })).toHaveAttribute(
      "src",
      expect.stringMatching(/\/data\/posts\/91\.png$/),
    );

    // Close with Esc and verify focus returns to the trigger button
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(openBtn).toHaveFocus();
    unlistedView.unmount();

    // Listed avatar -> Open in Library links to /posts/91
    cardSite({
      card: {
        ...CARD,
        avatar: {
          id: 91,
          contentUrl: "data/posts/91.png",
          thumbnailUrl: "data/generated-thumbnails/91.jpg",
          mimeType: "image/png",
          listed: true,
        },
      },
    });
    renderApp("/posts/5");
    await user.click(
      await screen.findByRole("button", { name: "Enlarge the picture" }),
    );
    const listedDialog = await screen.findByRole("dialog");
    expect(
      within(listedDialog).getByRole("link", { name: "Open in Library" }),
    ).toHaveAttribute("href", "/posts/91");
  });

  it("navigates gallery pictures with arrows and keys, stops at ends, closes on backdrop click and returns focus", async () => {
    const user = userEvent.setup();
    cardSite({
      relations: [galleryRel(1, 201), galleryRel(2, 202), galleryRel(3, 203)],
    });
    renderApp("/posts/5");

    const thumb2 = await screen.findByRole("button", {
      name: "Enlarge gallery picture 2",
    });
    await user.click(thumb2);

    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("Gallery picture 2 of 3");
    expect(
      within(dialog).getByRole("link", { name: "Open in Library" }),
    ).toHaveAttribute("href", "/posts/202");

    // ArrowLeft -> 1 of 3, Previous disabled and ArrowLeft stops at first
    await user.keyboard("{ArrowLeft}");
    expect(dialog).toHaveTextContent("Gallery picture 1 of 3");
    expect(
      within(dialog).getByRole("button", { name: "Previous picture" }),
    ).toBeDisabled();
    await user.keyboard("{ArrowLeft}");
    expect(dialog).toHaveTextContent("Gallery picture 1 of 3");

    // Next button -> 2 of 3, ArrowRight -> 3 of 3, Next disabled and ArrowRight stops at last
    await user.click(within(dialog).getByRole("button", { name: "Next picture" }));
    expect(dialog).toHaveTextContent("Gallery picture 2 of 3");
    await user.keyboard("{ArrowRight}");
    expect(dialog).toHaveTextContent("Gallery picture 3 of 3");
    expect(within(dialog).getByRole("button", { name: "Next picture" })).toBeDisabled();
    await user.keyboard("{ArrowRight}");
    expect(dialog).toHaveTextContent("Gallery picture 3 of 3");
    expect(
      within(dialog).getByRole("link", { name: "Open in Library" }),
    ).toHaveAttribute("href", "/posts/203");

    // Clicking the image itself does NOT close the lightbox
    await user.click(within(dialog).getByRole("img"));
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    // Clicking beside the picture (the stage backdrop) closes it and returns focus to thumb2
    const stage = dialog.querySelector("[data-slot=lightbox-stage]") as HTMLElement;
    fireEvent.click(stage);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(thumb2).toHaveFocus();
  });

  it("handles long pictures without max-height clamping and lets gallery video keep arrow keys", async () => {
    const user = userEvent.setup();
    cardSite({
      relations: [
        galleryRel(1, 201),
        galleryRel(2, 202, { type: "video", mimeType: "video/mp4" }),
      ],
    });
    renderApp("/posts/5");
    await user.click(
      await screen.findByRole("button", { name: "Enlarge gallery picture 1" }),
    );
    const dialog = await screen.findByRole("dialog");
    const img = within(dialog).getByRole("img") as HTMLImageElement;
    // Normal initially -> has max-h constraint
    expect(img.className).toContain("max-h-");
    Object.defineProperty(img, "naturalWidth", { value: 600, configurable: true });
    Object.defineProperty(img, "naturalHeight", { value: 3600, configurable: true });
    fireEvent.load(img);
    // Long picture (> 2:1 tall) -> no max-h constraint so stage scrolls down
    expect(img.className).not.toContain("max-h-");

    // Step to video item
    await user.keyboard("{ArrowRight}");
    expect(dialog).toHaveTextContent("Gallery picture 2 of 2");
    const video = dialog.querySelector("video") as HTMLVideoElement;
    expect(video).toHaveAttribute("controls");
    expect(video).toHaveAttribute(
      "src",
      expect.stringMatching(/\/data\/posts\/202\.mp4$/),
    );
    video.tabIndex = 0;
    video.focus();
    fireEvent.keyDown(video, { key: "ArrowLeft" });
    expect(dialog).toHaveTextContent("Gallery picture 2 of 2");
  });

  it("keeps hidden NSFW gallery pictures covered until revealed without requesting their full file", async () => {
    const user = userEvent.setup();
    cardSite({
      relations: [galleryRel(1, 201), galleryRel(2, 202, { nsfw: true })],
    });
    renderApp("/posts/5");
    await user.click(
      await screen.findByRole("button", { name: "Enlarge gallery picture 1" }),
    );
    const dialog = await screen.findByRole("dialog");
    await user.keyboard("{ArrowRight}");
    expect(dialog).toHaveTextContent("Gallery picture 2 of 2");

    // Full image file NOT rendered while hidden; only blurred thumbnail
    const img = dialog.querySelector("img") as HTMLImageElement;
    expect(img).toHaveAttribute(
      "src",
      expect.stringMatching(/\/data\/generated-thumbnails\/202\.jpg$/),
    );
    expect(img).toHaveClass("blur-2xl");

    await user.click(within(dialog).getByRole("button", { name: "Show this post" }));
    const revealed = dialog.querySelector("img") as HTMLImageElement;
    expect(revealed).toHaveAttribute(
      "src",
      expect.stringMatching(/\/data\/posts\/202\.png$/),
    );
    expect(revealed).not.toHaveClass("blur-2xl");
  });

  it("blocks post Previous/Next arrow keys while open and restores them after closing", async () => {
    const user = userEvent.setup();
    cardSite({
      routes: {
        "GET /post/5/around": { body: { prev: { id: 6 }, next: { id: 4 } } },
        "GET /post/4": { body: { ...POST, id: 4 } },
        "GET /post/6": { body: { ...POST, id: 6 } },
      },
    });
    const view = renderApp("/posts/5");
    await screen.findByRole("link", { name: "Next" });
    await user.click(screen.getByRole("button", { name: "Enlarge the picture" }));
    await screen.findByRole("dialog");

    fireEvent.keyDown(document.body, { key: "ArrowRight" });
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(view.router.state.location.pathname).toBe("/posts/5");

    await user.click(screen.getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    fireEvent.keyDown(document.body, { key: "ArrowRight" });
    await waitFor(() => expect(view.router.state.location.pathname).toBe("/posts/4"));
  });

  it("updates Open in Library after listing the avatar post and removes a deleted gallery picture without reload", async () => {
    sessionStorage.setItem(
      "sardonyx.session",
      JSON.stringify({ user: "ada", token: TOKEN }),
    );
    let avatarListed = false;
    let galleryPresent = true;
    const avatarPost = {
      ...POST,
      id: 91,
      kind: "media",
      version: 2,
      listed: false,
      card: null,
      contentUrl: "data/posts/91.png",
      thumbnailUrl: "data/generated-thumbnails/91.jpg",
    };
    const galleryPost = {
      ...POST,
      id: 202,
      kind: "media",
      version: 1,
      listed: true,
      card: null,
      contentUrl: "data/posts/202.png",
      thumbnailUrl: "data/generated-thumbnails/202.jpg",
    };
    cardSite({
      info: {
        config: {
          name: "My cards",
          privileges: {
            "posts:edit:listed": "regular",
            "posts:delete": "regular",
          },
        },
      },
      routes: {
        "GET /user/ada": { body: { name: "ada", rank: "regular" } },
        "GET /modules/cards/post/5": () => ({
          body: {
            ...CARD,
            avatar: {
              id: 91,
              contentUrl: "data/posts/91.png",
              thumbnailUrl: "data/generated-thumbnails/91.jpg",
              mimeType: "image/png",
              listed: avatarListed,
            },
          },
        }),
        "GET /post/5/typed-relations": () => ({
          body: {
            results: [
              {
                id: 1,
                type: "avatar-of",
                label: null,
                direction: "in",
                post: {
                  id: 91,
                  kind: "media",
                  type: "image",
                  mimeType: "image/png",
                  safety: "safe",
                  nsfw: false,
                  contentUrl: "data/posts/91.png",
                  thumbnailUrl: "data/generated-thumbnails/91.jpg",
                },
              },
              ...(galleryPresent ? [galleryRel(2, 202)] : []),
            ],
          },
        }),
        "GET /post/91": () => ({
          body: { ...avatarPost, listed: avatarListed },
        }),
        "GET /post/91/around": { body: { prev: null, next: null } },
        "GET /post/91/typed-relations": { body: { results: [] } },
        "PUT /post/91": (sent: Sent) => {
          avatarListed = Boolean((sent.body as { listed?: boolean }).listed);
          return {
            body: { ...avatarPost, listed: avatarListed, version: 3 },
          };
        },
        "GET /post/202": () => ({ body: galleryPost }),
        "GET /post/202/around": { body: { prev: null, next: null } },
        "GET /post/202/typed-relations": { body: { results: [] } },
        "DELETE /post/202": () => {
          galleryPresent = false;
          return { body: {} };
        },
      },
    });

    const user = userEvent.setup();
    const view = renderApp("/posts/5");

    // 1) Main picture initially unlisted -> no Open in Library
    await user.click(
      await screen.findByRole("button", { name: "Enlarge the picture" }),
    );
    expect(screen.queryByRole("link", { name: "Open in Library" })).toBeNull();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    // 2) Go to avatar post via Images tab, list it, return to card -> Open in Library appears!
    await user.click(screen.getByRole("tab", { name: "Images (2)" }));
    await user.click(screen.getByRole("link", { name: "Post 91" }));
    await screen.findByRole("heading", { name: "Post 91" });
    await user.click(screen.getByRole("button", { name: "Edit listed" }));
    await user.click(screen.getByRole("switch", { name: "Listed" }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.queryByRole("form")).toBeNull());

    await view.router.navigate({ to: "/posts/$id", params: { id: "5" } });
    await user.click(
      await screen.findByRole("button", { name: "Enlarge the picture" }),
    );
    expect(
      await screen.findByRole("link", { name: "Open in Library" }),
    ).toHaveAttribute("href", "/posts/91");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    // 3) Open gallery picture, follow Open in Library to post 202, delete it, return -> gallery gone!
    await user.click(
      await screen.findByRole("button", { name: "Enlarge gallery picture 1" }),
    );
    await user.click(await screen.findByRole("link", { name: "Open in Library" }));
    await screen.findByRole("heading", { name: "Post 202" });
    await user.click(screen.getByRole("button", { name: "Delete post" }));
    await user.click(
      within(screen.getByRole("alertdialog")).getByRole("button", {
        name: "Delete post 202",
      }),
    );
    await waitFor(() => expect(view.router.state.location.pathname).toBe("/library"));

    await view.router.navigate({ to: "/posts/$id", params: { id: "5" } });
    await screen.findByRole("heading", { name: "Mira Vell", level: 1 });
    await waitFor(() =>
      expect(screen.queryByRole("heading", { name: "Gallery" })).toBeNull(),
    );
  });
});
