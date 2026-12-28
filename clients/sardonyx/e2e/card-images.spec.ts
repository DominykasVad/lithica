/**
 * Archived images in card text (7.6c): archive fixture images through the UI
 * action against share links served by the e2e stack's sardonyx container
 * (with `allow_private_downloads: true` in the e2e config), then verify:
 * - Readable mode shows the archived Markdown image from `/data/posts/`
 * - Styled mode shows both Markdown and HTML images from `/data/posts/`
 *   without clicking "Load images"
 * - Disallowed same-site paths (`/data/generated-thumbnails/…` and `/api/info`)
 *   written in card HTML do not load inside the frame (CSP path limit)
 * - No request leaves the browser for the card's original image URLs
 * - After "Use Lithica references", images still load via `references`
 */
import http from "node:http";
import { expect, test } from "@playwright/test";
import { picture, pngCard, v3Card } from "./cards.ts";
import { ADMIN, api, logIn, SITE, upload } from "./support.ts";

/** Send a raw HTTP GET with an explicit Host header and return its status and CSP. */
function fetchFrameCsp(
  framePath: string,
  hostHeader: string,
): Promise<{ status: number; csp: string }> {
  const target = new URL(SITE);
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: target.hostname,
        port: target.port || 80,
        path: framePath,
        method: "GET",
        headers: { Host: hostHeader },
      },
      (res) => {
        res.resume();
        const raw = res.headers["content-security-policy"];
        resolve({
          status: res.statusCode ?? 0,
          csp: Array.isArray(raw) ? raw.join("; ") : (raw ?? ""),
        });
      },
    );
    req.on("error", reject);
    req.end();
  });
}

function imgSrcOf(csp: string): string | undefined {
  for (const part of csp.split(";")) {
    const trimmed = part.trim();
    if (trimmed.startsWith("img-src ")) {
      return trimmed.slice("img-src ".length).trim();
    }
  }
  return undefined;
}

test("frame CSP validates Host header before putting it in img-src", async () => {
  const normalHost = new URL(SITE).host;

  const normalPlain = await fetchFrameCsp("/frame/card-text.html", normalHost);
  expect(normalPlain.status).toBe(200);
  expect(imgSrcOf(normalPlain.csp)).toBe(`${normalHost}/data/posts/ data:`);

  const normalImages = await fetchFrameCsp("/frame/card-text-images.html", normalHost);
  expect(normalImages.status).toBe(200);
  expect(imgSrcOf(normalImages.csp)).toBe(`${normalHost}/data/posts/ https: data:`);

  for (const badHost of ["*", "evil;img-src"]) {
    const plain = await fetchFrameCsp("/frame/card-text.html", badHost);
    expect(plain.status).toBe(200);
    expect(imgSrcOf(plain.csp)).toBe("data:");

    const withImages = await fetchFrameCsp("/frame/card-text-images.html", badHost);
    expect(withImages.status).toBe(200);
    expect(imgSrcOf(withImages.csp)).toBe("https: data:");
  }
});

test("archived card images load from /data/posts/ in Readable and Styled, blocking other paths", async ({
  page,
  request,
}) => {
  const seed = Math.floor(Math.random() * 1_000_000) + 100_000;

  // Upload two synthetic PNGs and create share links the server container can
  // download over the internal Docker network (`http://sardonyx/share/<token>`).
  const mediaA = await upload(request, `e2e-arch-a-${seed}.png`, picture(seed, 64, 48));
  const mediaB = await upload(
    request,
    `e2e-arch-b-${seed}.png`,
    picture(seed + 1, 80, 48),
  );
  const rawThumb = String(mediaA.thumbnailUrl ?? "");
  const thumbPath = rawThumb.startsWith("/") ? rawThumb : `/${rawThumb}`;
  expect(thumbPath).toMatch(/^\/data\/generated-thumbnails\//);

  const shareA = await api(request, "POST", `/post/${mediaA.id}/share-links`, {
    user: ADMIN,
    data: { note: "e2e archive fixture A" },
  });
  const shareB = await api(request, "POST", `/post/${mediaB.id}/share-links`, {
    user: ADMIN,
    data: { note: "e2e archive fixture B" },
  });
  expect(shareA.status).toBe(200);
  expect(shareB.status).toBe(200);

  const pathA = new URL(String(shareA.body.url), "http://sardonyx").pathname;
  const pathB = new URL(String(shareB.body.url), "http://sardonyx").pathname;
  const urlA = `http://sardonyx${pathA}`;
  const urlB = `http://sardonyx${pathB}`;

  const card = v3Card({
    name: `Archived Images ${seed}`,
    creator: "E2E Archivist",
    description: `Markdown picture:\n\n![Markdown pic](${urlA})`,
  });
  card.data.creator_notes =
    `<div class="e2e-box">` +
    `<img src="${urlB}" alt="Html pic">` +
    `<img src="${thumbPath}" alt="Disallowed thumb">` +
    `<img src="/api/info" alt="Disallowed api">` +
    `</div>`;
  const cardPng = pngCard(card, seed + 2);
  const cardPost = await upload(request, `e2e-card-${seed}.png`, cardPng);
  const cardId = Number(cardPost.id);

  // Track requests that leave the browser (finished, or failed for a reason
  // other than CSP). Chromium reports CSP-blocked loads as requestfailed with
  // errorText "csp"; nothing reaches the network.
  const originalRequests: string[] = [];
  const disallowedFrameRequests: string[] = [];
  const thumbFile = thumbPath.split("?")[0] ?? thumbPath;

  const recordRequest = (req: import("@playwright/test").Request) => {
    const url = req.url();
    if (url.includes("http://sardonyx/share/")) {
      originalRequests.push(url);
    }
    if (req.frame() !== page.mainFrame()) {
      if (url.includes(thumbFile) || url.includes("/api/info")) {
        disallowedFrameRequests.push(url);
      }
    }
  };
  page.on("requestfinished", recordRequest);
  page.on("requestfailed", (req) => {
    if (req.failure()?.errorText !== "csp") {
      recordRequest(req);
    }
  });

  await logIn(page, ADMIN);
  await page.goto(`/posts/${cardId}?tab=image-links`);

  // Trigger archiving through the Image links tab and wait for both links to archive.
  await page.getByRole("button", { name: "Archive images" }).click();
  await expect(page.getByText("Archived", { exact: true })).toHaveCount(2, {
    timeout: 30_000,
  });

  // 1) Readable mode: Markdown image loads from /data/posts/.
  await page
    .getByRole("group", { name: "Card text" })
    .getByRole("button", { name: "Readable" })
    .click();
  await page.getByRole("tab", { name: "Overview" }).click();
  const description = page.getByRole("button", { name: /^Description/ });
  await description.click();
  const readableImg = page.locator('[data-text="readable"] img[alt="Markdown pic"]');
  await expect(readableImg).toBeVisible();
  await expect(readableImg).toHaveAttribute("src", /^\/data\/posts\//);
  await expect
    .poll(() =>
      readableImg.evaluate(
        (el: HTMLImageElement) => el.complete && el.naturalWidth > 0,
      ),
    )
    .toBe(true);

  // 2) Styled mode (no "Load images" click): Markdown image loads in the frame.
  await page
    .getByRole("group", { name: "Card text" })
    .getByRole("button", { name: "Styled" })
    .click();
  await expect(page.getByRole("button", { name: /Load images/ })).toHaveCount(0);

  // the creator notes' frame is the first, the opened description's the second
  const overviewFrame = page
    .locator("section")
    .filter({ has: description })
    .last()
    .frameLocator('iframe[title="Card text, styled"]');
  const styledMdImg = overviewFrame.locator('img[alt="Markdown pic"]');
  await expect(styledMdImg).toBeVisible();
  await expect(styledMdImg).toHaveAttribute("src", /^\/data\/posts\//);
  await expect
    .poll(() =>
      styledMdImg.evaluate(
        (el: HTMLImageElement) => el.complete && el.naturalWidth > 0,
      ),
    )
    .toBe(true);

  // 3) Styled mode on Creator notes: archived HTML <img> loads, disallowed
  //    `/data/generated-thumbnails/...` and `/api/info` do NOT load.
  await description.click();
  const notesFrame = page.frameLocator('iframe[title="Card text, styled"]');
  const styledHtmlImg = notesFrame.locator('img[alt="Html pic"]');
  await expect(styledHtmlImg).toBeVisible();
  await expect(styledHtmlImg).toHaveAttribute("src", /^\/data\/posts\//);
  await expect
    .poll(() =>
      styledHtmlImg.evaluate(
        (el: HTMLImageElement) => el.complete && el.naturalWidth > 0,
      ),
    )
    .toBe(true);

  const disallowedThumb = notesFrame.locator('img[alt="Disallowed thumb"]');
  const disallowedApi = notesFrame.locator('img[alt="Disallowed api"]');
  await expect(disallowedThumb).toHaveCount(1);
  await expect(disallowedApi).toHaveCount(1);
  // Give the browser time to attempt (and CSP-block) the disallowed paths.
  await page.waitForTimeout(500);
  expect(
    await disallowedThumb.evaluate((el: HTMLImageElement) => el.naturalWidth),
  ).toBe(0);
  expect(await disallowedApi.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBe(
    0,
  );

  // Neither original URL nor disallowed same-site path reached the network.
  expect(originalRequests).toEqual([]);
  expect(disallowedFrameRequests).toEqual([]);

  // 4) Replace archived links with Lithica references, then verify images still load.
  await page.getByRole("tab", { name: /Image links/ }).click();
  await page.getByRole("button", { name: "Use Lithica references" }).click();
  await page.getByRole("button", { name: "Confirm replace" }).click();
  await expect(page.getByText("Replaced 2 links.")).toBeVisible();

  await page.getByRole("tab", { name: "Overview" }).click();
  const refHtmlImg = page
    .frameLocator('iframe[title="Card text, styled"]')
    .locator('img[alt="Html pic"]');
  await expect(refHtmlImg).toHaveAttribute("src", /^\/data\/posts\//);
  await expect
    .poll(() =>
      refHtmlImg.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0),
    )
    .toBe(true);
  expect(originalRequests).toEqual([]);
});
