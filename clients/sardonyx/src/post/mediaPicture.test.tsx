import { fireEvent, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, describe, expect, it } from "vitest";
import { fakeSite, INFO, renderApp } from "@/test-utils";
import { CATEGORIES, POST } from "./fixtures";
import { pictureMetrics } from "./MediaPicture";

beforeAll(() => import("./PostPage"));

function setNatural(img: HTMLImageElement, width: number, height: number) {
  Object.defineProperty(img, "naturalWidth", { value: width, configurable: true });
  Object.defineProperty(img, "naturalHeight", { value: height, configurable: true });
  fireEvent.load(img);
}

describe("pictureMetrics", () => {
  it("detects when full size is larger than fitted for normal shapes", () => {
    // Large landscape in 1000x750 box -> fitted 1000x667, zoomable
    expect(pictureMetrics(3000, 2000, 1000, 750)).toEqual({
      veryLong: false,
      canZoom: true,
    });
    // Large portrait (2:3) -> fitted 500x750, zoomable
    expect(pictureMetrics(1600, 2400, 1000, 750)).toEqual({
      veryLong: false,
      canZoom: true,
    });
    // Small picture -> fits at natural size, never zoomable
    expect(pictureMetrics(200, 150, 1000, 750)).toEqual({
      veryLong: false,
      canZoom: false,
    });
    // Exact 2:1 tall is NOT "more than twice as tall as wide"
    expect(pictureMetrics(600, 1200, 1000, 750)).toEqual({
      veryLong: false,
      canZoom: true,
    });
  });

  it("treats >2:1 tall pictures as very long and expands to free width without enlarging", () => {
    // 1:6 wider than column -> full is 1000x6000 > fitted 125x750
    expect(pictureMetrics(1200, 7200, 1000, 750)).toEqual({
      veryLong: true,
      canZoom: true,
    });
    // 1:6 narrower than column -> full is 400x2400 > fitted 125x750
    expect(pictureMetrics(400, 2400, 1000, 750)).toEqual({
      veryLong: true,
      canZoom: true,
    });
    // Tiny 1:6 that already fits height -> not zoomable
    expect(pictureMetrics(100, 600, 1000, 750)).toEqual({
      veryLong: true,
      canZoom: false,
    });
  });
});

describe("media post layout and picture zoom", () => {
  it("renders Post title as h1 in the breadcrumb and offers no zoom for small pictures", async () => {
    fakeSite({
      "GET /info": { body: INFO },
      "GET /post/5": { body: { ...POST, canvasWidth: 200, canvasHeight: 150 } },
      "GET /post/5/around": { body: { prev: null, next: null } },
      "GET /tag-categories": { body: CATEGORIES },
    });
    renderApp("/posts/5");
    const nav = await screen.findByRole("navigation", { name: "Breadcrumb" });
    const h1 = screen.getByRole("heading", { level: 1, name: "Post 5" });
    expect(nav.contains(h1)).toBe(true);

    const picture = screen.getByRole("region", { name: "Picture" });
    const img = picture.querySelector("img") as HTMLImageElement;
    // Never trusts canvasWidth/canvasHeight as HTML width/height attributes
    expect(img).not.toHaveAttribute("width");
    expect(img).not.toHaveAttribute("height");
    setNatural(img, 200, 150);
    expect(
      screen.queryByRole("button", { name: "Show the picture at full size" }),
    ).toBeNull();
  });

  it("expands very long pictures to free width without sideways scroll, and resets to fitted on Next", async () => {
    fakeSite({
      "GET /info": { body: INFO },
      "GET /post/5": {
        body: { ...POST, id: 5, canvasWidth: 7200, canvasHeight: 1200 },
      },
      "GET /post/6": {
        body: { ...POST, id: 6, contentUrl: "data/posts/6.png" },
      },
      "GET /posts": {
        body: {
          total: 2,
          results: [
            {
              id: 5,
              type: "image",
              fileSize: 500_000,
              contentUrl: "data/posts/5_abc.png",
              nsfw: false,
            },
            {
              id: 6,
              type: "image",
              fileSize: 500_000,
              contentUrl: "data/posts/6.png",
              nsfw: false,
            },
          ],
        },
      },
      "GET /tag-categories": { body: CATEGORIES },
    });
    renderApp("/posts/5?pos=0");
    await screen.findByRole("heading", { level: 1, name: "Post 5" });
    const picture = screen.getByRole("region", { name: "Picture" });
    const img = picture.querySelector("img") as HTMLImageElement;
    // Swapped canvasWidth/canvasHeight on server, real natural dims are 1:6 very long
    setNatural(img, 1200, 7200);

    const user = userEvent.setup();
    const zoom = await screen.findByRole("button", {
      name: "Show the picture at full size",
    });
    await user.click(zoom);
    expect(
      screen.getByRole("button", { name: "Fit the picture to the page" }),
    ).toHaveAttribute("aria-pressed", "true");
    // Very long full view stays within free width (max-w-full, no max-w-none, no horizontal overflow)
    const zoomedImg = picture.querySelector("img") as HTMLImageElement;
    expect(zoomedImg).toHaveClass("max-w-full");
    expect(zoomedImg).not.toHaveClass("max-w-none");
    expect(picture).not.toHaveClass("overflow-x-auto");
    expect(zoomedImg.style.maxHeight).toBe("");

    // Moving to Next resets back to fitted
    await user.click(await screen.findByRole("link", { name: "Next" }));
    await screen.findByRole("heading", { level: 1, name: "Post 6" });
    const nextImg = screen
      .getByRole("region", { name: "Picture" })
      .querySelector("img") as HTMLImageElement;
    setNatural(nextImg, 2400, 1600);
    expect(
      await screen.findByRole("button", { name: "Show the picture at full size" }),
    ).toHaveAttribute("aria-pressed", "false");
  });

  it("keeps hidden NSFW media file unloaded until revealed", async () => {
    fakeSite({
      "GET /info": { body: INFO },
      "GET /post/5": { body: { ...POST, nsfw: true } },
      "GET /post/5/around": { body: { prev: null, next: null } },
      "GET /tag-categories": { body: CATEGORIES },
    });
    renderApp("/posts/5");
    const reveal = await screen.findByRole("button", { name: "Show this post" });
    const picture = screen.getByRole("region", { name: "Picture" });
    expect(picture.querySelector("img")?.getAttribute("src")).toMatch(
      /generated-thumbnails/,
    );
    await userEvent.setup().click(reveal);
    expect(picture.querySelector("img")?.getAttribute("src")).toMatch(
      /\/data\/posts\/5_abc\.png$/,
    );
  });
});
