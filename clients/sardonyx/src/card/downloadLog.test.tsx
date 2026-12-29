import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { CARD, cardSite } from "@/card/fixtures";
import type { DownloadStep } from "@/post/queries";
import { INFO, renderApp, type Sent } from "@/test-utils";
import { logText, stepName, stepNote, stepResult, stepTime } from "./downloadLog";

const step = (name: string, result: string, more: object = {}) =>
  ({ name, result, httpStatus: null, milliseconds: 12, ...more }) as DownloadStep;

describe("the words of the log", () => {
  it.each([
    ["address", "Address"],
    ["connection", "Connection"],
    ["response", "Answer"],
    ["download", "Download"],
    ["content", "File type"],
    ["saving", "Saving"],
    ["teleport", "teleport"],
  ])("names the step %s", (name, words) => {
    expect(stepName(step(name, "ok"))).toBe(words);
  });

  it.each([
    ["ok", "OK"],
    ["not-allowed", "No usable address"],
    ["no-answer", "No answer"],
    ["timed-out", "Timed out"],
    ["too-many-redirects", "Too many redirects"],
    ["too-large", "Too large"],
    ["not-media", "Not a picture or video"],
    ["unavailable", "Unavailable"],
    ["failed", "Failed"],
    ["constructor", "constructor"],
  ])("names the result %s", (result, words) => {
    expect(stepResult(step("download", result))).toBe(words);
  });

  it("gives the site's answer by its number", () => {
    expect(stepResult(step("response", "http-error", { httpStatus: 404 }))).toBe(
      "HTTP 404",
    );
    expect(stepResult(step("response", "http-error"))).toBe("HTTP error");
  });

  it("explains only an address that can't be used", () => {
    expect(stepNote(step("address", "not-allowed"))).toBe(
      "The name isn’t known, or it isn’t a public address.",
    );
    expect(stepNote(step("address", "timed-out"))).toBeNull();
  });

  it("says the time, where there is one", () => {
    expect(stepTime(step("address", "ok"))).toBe("12 ms");
    expect(stepTime(step("address", "ok", { milliseconds: 2345 }))).toBe("2.3 s");
    expect(stepTime(step("address", "ok", { milliseconds: null }))).toBe("");
  });

  it("is plain text to copy, without a log too", () => {
    expect(logText("https://a.example/1.png", [], "too large")).toBe(
      "https://a.example/1.png\n\nToo large.\nNo log from before this version.",
    );
  });
});

const URL_A = "https://files.example.org/a.png";
const FIRST = {
  time: "2026-12-01T10:00:00Z",
  downloader: "direct",
  reason: "failed",
  steps: [
    step("address", "ok"),
    step("connection", "ok"),
    step("response", "http-error", { httpStatus: 404, milliseconds: 90 }),
  ],
};
const SECOND = {
  time: "2026-12-02T10:00:00Z",
  downloader: "reused",
  reason: null,
  steps: [step("saving", "ok")],
};

function site({
  attempts = [FIRST] as unknown[],
  privileges = {
    "posts:edit:typedRelations": "regular",
    "uploads:create": "regular",
  } as Record<string, string>,
  archive = undefined as { status: number; body: unknown } | undefined,
} = {}) {
  sessionStorage.setItem(
    "sardonyx.session",
    JSON.stringify({ user: "ada", token: "f5a2c0de" }),
  );
  let done = false;
  return cardSite({
    info: { config: { ...INFO.config, privileges } },
    routes: {
      "GET /user/ada": { body: { name: "ada", rank: "regular" } },
      "GET /modules/cards/post/5": () => ({
        body: {
          ...CARD,
          links: [
            {
              url: URL_A,
              status: done ? "archived" : "failed",
              reason: done ? null : "failed",
              attempts: 1,
              lastAttemptTime: FIRST.time,
              post: done ? { id: 41 } : null,
            },
          ],
          references: [],
          untrackedLinks: 0,
          archiveQueued: false,
        },
      }),
      "GET /modules/cards/post/5/archived-links/log": () => ({
        body: {
          links: [
            { url: "https://files.example.org/other.png", attempts: [] },
            ...(attempts.length > 0
              ? [{ url: URL_A, attempts: done ? [SECOND, ...attempts] : attempts }]
              : []),
          ],
        },
      }),
      "POST /modules/cards/post/5/archive": () => {
        if (archive) {
          return archive;
        }
        done = true;
        return { body: { queued: true } };
      },
    },
  });
}

describe("the log of an address", () => {
  afterEach(() => sessionStorage.clear());

  const opener = () => screen.findByRole("button", { name: /^Download failed/ });
  const openLog = async (user: ReturnType<typeof userEvent.setup>) => {
    renderApp("/posts/5?tab=image-links");
    await user.click(await opener());
    return screen.findByRole("dialog", { name: "Download log" });
  };

  it("is only for who may read it", async () => {
    site({ privileges: { "posts:edit:document": "regular" } });
    renderApp("/posts/5?tab=image-links");
    expect(await screen.findByText("Download failed")).toBeInTheDocument();
    await screen.findByRole("link", { name: "Edit" });
    expect(screen.queryByRole("button", { name: /^Download failed/ })).toBeNull();
  });

  it("shows the steps, is copied whole, and gives the focus back", async () => {
    site();
    const user = userEvent.setup();
    const dialog = await openLog(user);
    expect(await within(dialog).findByText(/ · Direct$/)).toBeInTheDocument();
    expect(dialog).toHaveTextContent(URL_A);
    expect(
      within(dialog)
        .getAllByRole("listitem")
        .slice(1)
        .map((one) => one.textContent),
    ).toEqual(["AddressOK12 ms", "ConnectionOK12 ms", "AnswerHTTP 40490 ms"]);

    await user.click(within(dialog).getByRole("button", { name: "Copy log" }));
    const copied = await navigator.clipboard.readText();
    expect(copied.startsWith(`${URL_A}\n`)).toBe(true);
    expect(copied).toContain("Answer: HTTP 404 (90 ms)");

    await user.click(within(dialog).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(await opener()).toHaveFocus();
  });

  it("falls back to the rough reason without a log", async () => {
    site({ attempts: [] });
    const dialog = await openLog(userEvent.setup());
    expect(
      await within(dialog).findByText("No log from before this version."),
    ).toBeInTheDocument();
    expect(dialog).toHaveTextContent("Could not be downloaded.");
  });

  it("tries this address again and shows the new attempt first", async () => {
    const sent = site();
    const user = userEvent.setup();
    const dialog = await openLog(user);
    await within(dialog).findByText(/ · Direct$/);
    await user.click(within(dialog).getByRole("button", { name: "Try again" }));
    await within(dialog).findByText(/ · Reused from another card$/);
    expect(
      within(dialog)
        .getAllByRole("heading", { level: 3 })
        .map((one) => one.textContent?.split(" · ")[1]),
    ).toEqual(["Reused from another card", "Direct"]);
    expect(
      sent.filter((one: Sent) => one.method === "POST").map((one) => one.body),
    ).toEqual([{ urls: [URL_A], retryFailed: true }]);

    // no longer a failed one: the list has the focus in the button's place
    await user.click(within(dialog).getByRole("button", { name: "Close" }));
    await waitFor(() =>
      expect(screen.getByRole("list", { name: "Image links" })).toHaveFocus(),
    );
  });

  it("says in the dialog why trying again was refused", async () => {
    site({
      archive: {
        status: 403,
        body: { name: "AuthError", title: "Not allowed", description: "No." },
      },
    });
    const user = userEvent.setup();
    const dialog = await openLog(user);
    await user.click(within(dialog).getByRole("button", { name: "Try again" }));
    expect(await within(dialog).findByText("Not allowed")).toBeInTheDocument();
  });
});
