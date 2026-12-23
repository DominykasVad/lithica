import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CARD, cardSite } from "@/card/fixtures";
import { POST } from "@/post/fixtures";
import { renderApp } from "@/test-utils";

const TOKEN = "f5a2c0de-0000-4000-8000-000000000001";

const DELETE_PRIVILEGES = {
  "posts:delete:file": "moderator",
  "posts:edit:content": "power",
  "uploads:create": "regular",
};

function setup({
  rank = "moderator",
  privileges = DELETE_PRIVILEGES,
  post = {},
  info = {},
  routes = {},
}: {
  rank?: string;
  privileges?: Record<string, string>;
  post?: Record<string, unknown>;
  info?: Record<string, unknown>;
  routes?: Record<string, unknown>;
} = {}) {
  sessionStorage.setItem(
    "sardonyx.session",
    JSON.stringify({ user: "ada", token: TOKEN }),
  );
  return cardSite({
    post: { ...POST, version: 4, ...post },
    card: { ...CARD, format: "png" },
    info: {
      config: { name: "My cards", privileges },
      ...info,
    },
    routes: {
      "GET /user/ada": { body: { name: "ada", rank } },
      ...routes,
    },
  });
}

describe("deleting a card's original file", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    sessionStorage.clear();
  });

  it("hides the control without posts:delete:file or without a file", async () => {
    setup({ rank: "regular" });
    const first = renderApp("/posts/5");
    await screen.findByRole("heading", { name: "Mira Vell", level: 1 });
    expect(screen.queryByRole("button", { name: /Delete the original/ })).toBeNull();
    first.unmount();

    setup({ post: { type: null, contentUrl: null, thumbnailUrl: null } });
    renderApp("/posts/5");
    await screen.findByRole("heading", { name: "Mira Vell", level: 1 });
    expect(screen.queryByRole("button", { name: /Delete the original/ })).toBeNull();
  });

  it("shows lost items including cardData and files, trims and NFC-normalises the name, and sends the typed body", async () => {
    let deleted = false;
    const sent = setup({
      routes: {
        "GET /post/5": () => ({
          body: deleted
            ? {
                ...POST,
                version: 5,
                type: null,
                mimeType: null,
                contentUrl: null,
                thumbnailUrl: null,
                card: {
                  name: "Mira Vell",
                  creator: "Ann Marie",
                  spec: "v3",
                  format: null,
                  greetingCount: 3,
                  lorebookEntryCount: 25,
                },
              }
            : {
                ...POST,
                version: 4,
                card: {
                  name: "Mira Vell",
                  creator: "Ann Marie",
                  spec: "v3",
                  format: "png",
                  greetingCount: 3,
                  lorebookEntryCount: 25,
                },
              },
        }),
        "GET /modules/cards/post/5/file/deletion": {
          body: {
            format: "png",
            fileSize: 1_572_864,
            version: 4,
            confirmName: "Dina & Simla é",
            blockers: [],
            lost: { cardData: 1, files: 2 },
          },
        },
        "DELETE /modules/cards/post/5/file": () => {
          deleted = true;
          return {
            body: {
              ...POST,
              version: 5,
              type: null,
              mimeType: null,
              contentUrl: null,
              thumbnailUrl: null,
            },
          };
        },
      },
    });
    renderApp("/posts/5");
    const user = userEvent.setup();
    await user.click(
      await screen.findByRole("button", { name: "Delete the original…" }),
    );

    const dialog = await screen.findByRole("alertdialog", {
      name: "Delete the original file?",
    });
    // Focus starts on Cancel
    expect(within(dialog).getByRole("button", { name: "Cancel" })).toHaveFocus();

    expect(
      await within(dialog).findByText(
        "1 other card data in the file (often an older-format copy)",
      ),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByText("2 embedded files that weren’t kept as images"),
    ).toBeInTheDocument();
    expect(within(dialog).getByText("The original file (1.5 MB)")).toBeInTheDocument();

    const confirmBtn = within(dialog).getByRole("button", {
      name: "Delete the original",
    });
    expect(confirmBtn).toBeDisabled();

    // Type with trailing space and decomposed é ("e\u0301")
    const typed = "Dina & Simla e\u0301 ";
    const input = within(dialog).getByRole("textbox");
    await user.type(input, typed);
    expect(confirmBtn).toBeEnabled();

    await user.click(confirmBtn);

    await waitFor(() =>
      expect(
        screen.queryByRole("alertdialog", { name: "Delete the original file?" }),
      ).toBeNull(),
    );

    const req = sent.find(
      (one) =>
        one.method === "DELETE" && one.path.startsWith("/modules/cards/post/5/file"),
    );
    expect(req?.body).toEqual({ version: 4, confirmName: typed });

    expect(await screen.findByRole("status")).toHaveTextContent("Original deleted");
    await waitFor(() => {
      expect(screen.queryByRole("button", { name: /Download/ })).toBeNull();
      expect(screen.queryByRole("button", { name: /Delete the original/ })).toBeNull();
      expect(screen.getByRole("button", { name: "Export…" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Add a file…" })).toBeInTheDocument();
    });
  });

  it("disables deletion while images-not-read blocker is present and allows checking again", async () => {
    let blocked = true;
    setup({
      routes: {
        "GET /modules/cards/post/5/file/deletion": () => ({
          body: {
            format: "charx",
            fileSize: 2048,
            version: 4,
            confirmName: "Mira Vell",
            blockers: blocked ? ["images-not-read"] : [],
            lost: { cardData: 0, files: 0 },
          },
        }),
      },
    });
    renderApp("/posts/5");
    const user = userEvent.setup();
    await user.click(
      await screen.findByRole("button", { name: "Delete the original…" }),
    );
    const dialog = await screen.findByRole("alertdialog", {
      name: "Delete the original file?",
    });

    expect(
      await within(dialog).findByText(
        "The card’s images are still being read from its file.",
      ),
    ).toBeInTheDocument();

    const input = within(dialog).getByRole("textbox");
    await user.type(input, "Mira Vell");
    const confirmBtn = within(dialog).getByRole("button", {
      name: "Delete the original",
    });
    expect(confirmBtn).toBeDisabled();

    blocked = false;
    await user.click(within(dialog).getByRole("button", { name: "Check again" }));
    await waitFor(() => expect(confirmBtn).toBeEnabled());
  });

  it("hides confirmName in the prompt when NSFW names are hidden", async () => {
    setup({
      post: { nsfw: true },
      info: { nsfwHidesNames: true },
      routes: {
        "GET /modules/cards/post/5/file/deletion": {
          body: {
            format: "png",
            fileSize: 1024,
            version: 4,
            confirmName: "Secret Name",
            blockers: [],
            lost: { cardData: 0, files: 0 },
          },
        },
      },
    });
    renderApp("/posts/5");
    const user = userEvent.setup();
    await user.click(
      await screen.findByRole("button", { name: "Delete the original…" }),
    );
    const dialog = await screen.findByRole("alertdialog", {
      name: "Delete the original file?",
    });

    expect(
      await within(dialog).findByLabelText("Type the card's name"),
    ).toBeInTheDocument();
    expect(dialog).not.toHaveTextContent("Secret Name");
  });

  it("shows Conflict with Reload on 409", async () => {
    setup({
      routes: {
        "GET /modules/cards/post/5/file/deletion": {
          body: {
            format: "png",
            fileSize: 1024,
            version: 4,
            confirmName: "Mira Vell",
            blockers: [],
            lost: { cardData: 0, files: 0 },
          },
        },
        "DELETE /modules/cards/post/5/file": {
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
    await user.click(
      await screen.findByRole("button", { name: "Delete the original…" }),
    );
    const dialog = await screen.findByRole("alertdialog", {
      name: "Delete the original file?",
    });

    const input = await within(dialog).findByRole("textbox");
    await user.type(input, "Mira Vell");
    await user.click(
      within(dialog).getByRole("button", { name: "Delete the original" }),
    );

    const alert = await within(dialog).findByRole("alert");
    expect(alert).toHaveTextContent("Changed meanwhile by someone else");
    expect(within(alert).getByRole("button", { name: "Reload" })).toBeInTheDocument();
  });

  it("points aria-describedby at what is lost and what stays once loaded", async () => {
    let release = () => {};
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    setup({
      routes: {
        "GET /modules/cards/post/5/file/deletion": async () => {
          await pending;
          return {
            body: {
              format: "png",
              fileSize: 1024,
              version: 4,
              confirmName: "Mira Vell",
              blockers: [],
              lost: { cardData: 0, files: 0 },
            },
          };
        },
      },
    });
    renderApp("/posts/5");
    const user = userEvent.setup();
    await user.click(
      await screen.findByRole("button", { name: "Delete the original…" }),
    );
    const dialog = await screen.findByRole("alertdialog", {
      name: "Delete the original file?",
    });
    expect(dialog).not.toHaveAttribute("aria-describedby");

    release();
    await waitFor(() => expect(dialog).toHaveAttribute("aria-describedby"));
    const describedId = dialog.getAttribute("aria-describedby") ?? "";
    const description = document.getElementById(describedId);
    expect(description).not.toBeNull();
    expect(description).toHaveTextContent(/What is lost:/);
    expect(description).toHaveTextContent(/What stays:/);
  });
});
