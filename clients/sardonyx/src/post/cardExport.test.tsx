import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CARD, cardSite } from "@/card/fixtures";
import { POST } from "@/post/fixtures";
import { renderApp } from "@/test-utils";

const TOKEN = "f5a2c0de-0000-4000-8000-000000000001";

const AVATAR = {
  id: 91,
  contentUrl: "data/posts/91.png",
  thumbnailUrl: "data/generated-thumbnails/91.jpg",
  mimeType: "image/png",
};

function loginAs(rank = "regular") {
  sessionStorage.setItem(
    "sardonyx.session",
    JSON.stringify({ user: "ada", token: TOKEN }),
  );
  return {
    "GET /user/ada": { body: { name: "ada", rank } },
  };
}

describe("card download area and export dialog", () => {
  let saved: { name: string; blob: Blob | null }[];
  let blobs: Map<string, Blob>;

  beforeEach(() => {
    saved = [];
    blobs = new Map();
    URL.createObjectURL = vi.fn((blob: Blob) => {
      const url = `blob:test/${blobs.size}`;
      blobs.set(url, blob);
      return url;
    });
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      saved.push({ name: this.download, blob: blobs.get(this.href) ?? null });
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    sessionStorage.clear();
  });

  it("hides the original download on a file-less card even when card.format is png", async () => {
    cardSite({
      post: { ...POST, type: null, contentUrl: null, thumbnailUrl: null },
      card: { ...CARD, format: "png", avatar: AVATAR },
    });
    renderApp("/posts/5");
    await screen.findByRole("heading", { name: "Mira Vell", level: 1 });
    expect(screen.queryByRole("button", { name: /Download/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Export…" })).toBeInTheDocument();
  });

  it("shows format and spec choices with defaults, resetting spec when format changes", async () => {
    cardSite({
      card: { ...CARD, avatar: AVATAR },
    });
    renderApp("/posts/5");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Export…" }));

    const dialog = await screen.findByRole("dialog", { name: "Export card" });
    expect(dialog).toHaveTextContent("Built from the current version.");

    // Default with avatar: PNG, V3 + V2
    expect(within(dialog).getByRole("radio", { name: "PNG" })).toBeChecked();
    expect(within(dialog).getByRole("radio", { name: "V3 + V2" })).toBeChecked();
    expect(within(dialog).getByRole("radio", { name: "V3" })).toBeInTheDocument();
    expect(within(dialog).getByRole("radio", { name: "V2" })).toBeInTheDocument();
    expect(within(dialog).getByRole("radio", { name: "Original links" })).toBeChecked();
    expect(within(dialog).queryByRole("radio", { name: "Embedded" })).toBeNull();
    expect(dialog).toHaveTextContent(
      "The file holds the main picture only. Other pictures keep their original web address; those without one aren't included.",
    );

    // Pick V2 on PNG, then switch to JSON -> resets to V3, no V3 + V2 option
    await user.click(within(dialog).getByRole("radio", { name: "V2" }));
    expect(within(dialog).getByRole("radio", { name: "V2" })).toBeChecked();
    await user.click(within(dialog).getByRole("radio", { name: "JSON" }));
    expect(within(dialog).getByRole("radio", { name: "V3" })).toBeChecked();
    expect(within(dialog).queryByRole("radio", { name: "V3 + V2" })).toBeNull();
    expect(within(dialog).getByRole("radio", { name: "V2" })).toBeInTheDocument();
    expect(within(dialog).getByRole("radio", { name: "Embedded" })).toBeChecked();
    expect(within(dialog).queryByRole("radio", { name: "Original links" })).toBeNull();
    expect(dialog).toHaveTextContent(
      "Pictures in the texts keep their original web address. Pictures that are only in Lithica aren't included.",
    );

    // Switch to CHARX -> V3 shown, not a radio choice
    await user.click(within(dialog).getByRole("radio", { name: "CHARX" }));
    expect(within(dialog).queryByRole("radio", { name: "V3" })).toBeNull();
    expect(dialog).toHaveTextContent("V3");
    expect(within(dialog).getByRole("radio", { name: "Embedded" })).toBeChecked();
    expect(dialog).toHaveTextContent(
      "Pictures in the texts are files inside the CHARX. Lumiverse shows them, SillyTavern doesn't.",
    );

    // Switch back to PNG -> resets to V3 + V2 and Original links
    await user.click(within(dialog).getByRole("radio", { name: "PNG" }));
    expect(within(dialog).getByRole("radio", { name: "V3 + V2" })).toBeChecked();
    expect(within(dialog).getByRole("radio", { name: "Original links" })).toBeChecked();
  });

  it("disables PNG without an avatar and defaults to CHARX", async () => {
    cardSite({
      card: { ...CARD, avatar: null },
    });
    renderApp("/posts/5");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Export…" }));

    const dialog = await screen.findByRole("dialog", { name: "Export card" });
    const png = within(dialog).getByRole("radio", { name: /PNG/ });
    expect(png).toBeDisabled();
    expect(dialog).toHaveTextContent("PNG needs an avatar");
    expect(within(dialog).getByRole("radio", { name: "CHARX" })).toBeChecked();
  });

  it("hides Share links without shareLinks:create and disables it for NSFW when shareLinksNsfw is false", async () => {
    // Without privilege: Share links not shown
    cardSite({
      card: { ...CARD, avatar: AVATAR },
      info: {
        config: { name: "My cards", privileges: { "shareLinks:create": "power" } },
        shareLinksNsfw: true,
      },
      routes: loginAs("regular"),
    });
    const first = renderApp("/posts/5");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Export…" }));
    let dialog = await screen.findByRole("dialog", { name: "Export card" });
    expect(within(dialog).queryByRole("radio", { name: /Share links/ })).toBeNull();
    first.unmount();

    // With privilege on an NSFW post when shareLinksNsfw is false: shown but disabled
    cardSite({
      post: { ...POST, nsfw: true },
      card: { ...CARD, avatar: AVATAR },
      info: {
        config: { name: "My cards", privileges: { "shareLinks:create": "regular" } },
        shareLinksNsfw: false,
      },
      routes: loginAs("regular"),
    });
    renderApp("/posts/5");
    await user.click(await screen.findByRole("button", { name: "Export…" }));
    dialog = await screen.findByRole("dialog", { name: "Export card" });
    const links = within(dialog).getByRole("radio", { name: /Share links/ });
    expect(links).toBeDisabled();
    expect(dialog).toHaveTextContent(
      "Share links for NSFW posts are off on this site.",
    );
  });

  it("sends the chosen options, saves the file, and closes when nothing was skipped", async () => {
    const bytes = new Uint8Array([123, 125]);
    const sent = cardSite({
      card: { ...CARD, avatar: AVATAR },
      info: {
        config: { name: "My cards", privileges: { "shareLinks:create": "regular" } },
        shareLinksNsfw: true,
      },
      routes: {
        ...loginAs("regular"),
        "POST /modules/cards/post/5/export": {
          body: null,
          raw: bytes,
          headers: {
            "Content-Disposition": 'attachment; filename="Mira Vell.json"',
            "X-Lithica-Export-Skipped": "0",
          },
        },
      },
    });
    renderApp("/posts/5");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Export…" }));
    const dialog = await screen.findByRole("dialog", { name: "Export card" });

    await user.click(within(dialog).getByRole("radio", { name: "JSON" }));
    await user.click(within(dialog).getByRole("radio", { name: "V2" }));
    await user.click(within(dialog).getByRole("radio", { name: /Share links/ }));
    await user.click(within(dialog).getByRole("button", { name: "Export" }));

    await waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0]?.name).toBe("Mira Vell.json");
    const req = sent.find((one) => one.path === "/modules/cards/post/5/export");
    expect(req?.method).toBe("POST");
    expect(req?.authorization).toMatch(/^Token /);
    expect(req?.body).toEqual({ format: "json", spec: "v2", images: "links" });
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Export card" })).toBeNull(),
    );
  });

  it("keeps the dialog open with a notice when images or references were skipped", async () => {
    cardSite({
      card: { ...CARD, avatar: AVATAR },
      info: {
        config: { name: "My cards", privileges: { "shareLinks:create": "regular" } },
        shareLinksNsfw: true,
      },
      routes: {
        ...loginAs("regular"),
        "POST /modules/cards/post/5/export": {
          body: null,
          raw: new Uint8Array([1, 2, 3]),
          headers: { "X-Lithica-Export-Skipped": "3" },
        },
      },
    });
    renderApp("/posts/5");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Export…" }));
    const dialog = await screen.findByRole("dialog", { name: "Export card" });
    await user.click(within(dialog).getByRole("button", { name: "Export" }));

    await waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0]?.name).toBe("5.png");
    expect(
      await within(dialog).findByText(
        "3 images or references were left out (hidden, missing, or only in Lithica). Export as CHARX to include pictures that are only in Lithica.",
      ),
    ).toBeInTheDocument();

    // JSON with embedded also suggests CHARX.
    await user.click(within(dialog).getByRole("radio", { name: "JSON" }));
    await user.click(within(dialog).getByRole("button", { name: "Export" }));
    expect(
      await within(dialog).findByText(
        "3 images or references were left out (hidden, missing, or only in Lithica). Export as CHARX to include pictures that are only in Lithica.",
      ),
    ).toBeInTheDocument();

    // CHARX does not suggest CHARX.
    await user.click(within(dialog).getByRole("radio", { name: "CHARX" }));
    await user.click(within(dialog).getByRole("button", { name: "Export" }));
    expect(
      await within(dialog).findByText(
        "3 images or references were left out (hidden, missing, or only in Lithica)",
      ),
    ).toBeInTheDocument();

    // PNG with share links does not suggest CHARX either.
    await user.click(within(dialog).getByRole("radio", { name: "PNG" }));
    await user.click(within(dialog).getByRole("radio", { name: /Share links/ }));
    await user.click(within(dialog).getByRole("button", { name: "Export" }));
    expect(
      await within(dialog).findByText(
        "3 images or references were left out (hidden, missing, or only in Lithica)",
      ),
    ).toBeInTheDocument();
  });

  it("shows a server error inside the dialog", async () => {
    cardSite({
      card: { ...CARD, avatar: AVATAR },
      routes: {
        "POST /modules/cards/post/5/export": {
          status: 400,
          body: {
            name: "ValidationError",
            title: "Invalid export",
            description: "Site domain is not configured for share links.",
          },
        },
      },
    });
    renderApp("/posts/5");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Export…" }));
    const dialog = await screen.findByRole("dialog", { name: "Export card" });
    await user.click(within(dialog).getByRole("button", { name: "Export" }));

    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "Site domain is not configured for share links.",
    );
    expect(saved).toHaveLength(0);
  });

  const expression = (id: number, mimeType = "image/png", type = "expression-of") => ({
    id,
    type,
    label: "joy",
    direction: "in",
    post: { id: 200 + id, kind: "media", mimeType },
  });

  async function openDialog(user: ReturnType<typeof userEvent.setup>) {
    renderApp("/posts/5");
    await user.click(await screen.findByRole("button", { name: "Export…" }));
    return screen.findByRole("dialog", { name: "Export card" });
  }

  it("offers no expressions for a card without expression pictures", async () => {
    cardSite({
      card: { ...CARD, avatar: AVATAR },
      relations: [expression(1, "image/png", "gallery-of"), expression(2, "video/mp4")],
    });
    const dialog = await openDialog(userEvent.setup());
    await screen.findByRole("tab", { name: "Images (2)", hidden: true });
    expect(within(dialog).queryByRole("region", { name: /Expressions/ })).toBeNull();
    expect(within(dialog).queryByRole("button", { name: /ZIP/ })).toBeNull();
  });

  it("saves the expressions as a ZIP and leaves the export alone", async () => {
    const sent = cardSite({
      card: { ...CARD, avatar: AVATAR },
      relations: [
        expression(1),
        expression(2, "image/webp"),
        expression(3, "video/mp4"),
      ],
      routes: {
        ...loginAs("regular"),
        "GET /modules/cards/post/5/expressions": {
          body: null,
          raw: new Uint8Array([80, 75]),
          headers: {
            "Content-Disposition": 'attachment; filename="Mira Vell expressions.zip"',
            "X-Lithica-Export-Skipped": "1",
          },
        },
      },
    });
    const user = userEvent.setup();
    const dialog = await openDialog(user);
    const section = await within(dialog).findByRole("region", {
      name: "Expressions 2",
    });
    expect(section).toHaveTextContent(
      "For SillyTavern's sprite pack upload and Lumiverse.",
    );
    expect(section.closest("form")).toBeNull();
    await user.click(
      within(section).getByRole("button", { name: "Download as ZIP (2)" }),
    );

    await waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0]?.name).toBe("Mira Vell expressions.zip");
    const request = sent.find((one) => one.path.endsWith("/expressions"));
    expect(request?.method).toBe("GET");
    expect(request?.authorization).toMatch(/^Token /);
    expect(sent.some((one) => one.path.endsWith("/export"))).toBe(false);
    // the dialog stays, without the export's notice
    expect(dialog).toBeInTheDocument();
    expect(within(dialog).queryByRole("alert")).toBeNull();
  });

  it("shows the expressions' error with them, and the card can still be exported", async () => {
    cardSite({
      card: { ...CARD, avatar: AVATAR },
      relations: [expression(1)],
      routes: {
        "GET /modules/cards/post/5/expressions": {
          status: 400,
          body: {
            name: "ValidationError",
            title: "Validation error",
            description: "The ZIP archive exceeds the 512 MiB size limit.",
          },
        },
      },
    });
    const user = userEvent.setup();
    const dialog = await openDialog(user);
    const section = await within(dialog).findByRole("region", {
      name: "Expressions 1",
    });
    await user.click(within(section).getByRole("button", { name: /ZIP/ }));

    expect(await within(section).findByRole("alert")).toHaveTextContent(
      "The ZIP archive exceeds the 512 MiB size limit.",
    );
    expect(within(dialog).getAllByRole("alert")).toHaveLength(1);
    expect(within(dialog).getByRole("button", { name: "Export" })).toBeEnabled();
    expect(saved).toHaveLength(0);
  });
});
