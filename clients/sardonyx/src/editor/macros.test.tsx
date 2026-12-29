import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { SettingsProvider } from "@/app/settings";
import { fakeSite, INFO, renderApp, type Sent } from "@/test-utils";
import { MacroDialog } from "./MacroDialog";
import { macroName, NO_ROOM, ownMacros, withMacro } from "./macros";

const KEY = "sardonyx.macros";

describe("a macro's name", () => {
  it.each([
    ["scenario", "scenario"],
    ["  {{scenario}} ", "scenario"],
    ["{{ scenario }}", "scenario"],
    ["{scenario}", "scenario"],
    ["{{scenario", "scenario"],
    ["scenario}}", "scenario"],
    ["random:a, b", "random:a, b"],
    ["random:{{char}},b", "random:{{char}},b"],
    ["{{random:{{char}}}}", "random:{{char}}"],
    ["a\u0000b\tc\ud800", "a b c"],
    ["{{}}", ""],
    ["   ", ""],
  ])("in %j is %j", (typed, name) => {
    expect(macroName(typed)).toBe(name);
  });
});

describe("the setting", () => {
  it("is a name per line; the fixed ones, doubles and empty lines are left out", () => {
    expect(ownMacros("a\n\n{{b}}\na\nchar\r\nrandom:x,y")).toEqual([
      "a",
      "b",
      "random:x,y",
    ]);
    expect(ownMacros("")).toEqual([]);
  });

  it("takes names until the server's 256 characters are full", () => {
    const names = ["a".repeat(200)];
    const fits = "b".repeat(55);
    expect(withMacro(names, fits)).toEqual({ names: [...names, fits], problem: null });
    expect(withMacro(names, `${fits}b`)).toEqual({ names, problem: NO_ROOM });
    // counted as the server counts: an emoji is one character
    expect(withMacro([], "😀".repeat(256)).problem).toBeNull();
    expect(withMacro([], "😀".repeat(257)).problem).toBe(NO_ROOM);
  });

  it("isn't read when it is longer than a setting can be", () => {
    localStorage.setItem(KEY, "a".repeat(257));
    render(
      <SettingsProvider>
        <MacroDialog label="Edit" />
      </SettingsProvider>,
    );
    return userEvent.click(screen.getByRole("button", { name: "Edit" })).then(() => {
      expect(screen.getByText("None yet.")).toBeInTheDocument();
    });
  });
});

describe("the dialog", () => {
  async function open(stored = "") {
    if (stored) {
      localStorage.setItem(KEY, stored);
    }
    render(
      <SettingsProvider>
        <MacroDialog label="Edit" />
      </SettingsProvider>,
    );
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Edit" }));
    return { user, field: screen.getByRole("textbox", { name: "Add a macro" }) };
  }
  const listed = () => screen.queryAllByRole("listitem").map((one) => one.textContent);
  const button = (name: string) => screen.getByRole("button", { name });

  it("adds on Enter, not twice, and keeps the list on Save", async () => {
    const { user, field } = await open("first");
    expect(field).toHaveFocus();
    await user.type(field, "{{{{second}}{Enter}");
    await user.type(field, "first{Enter}char{Enter}random:a, b{Enter}");
    expect(listed()).toEqual(["{{first}}", "{{second}}", "{{random:a, b}}"]);
    expect(field).toHaveValue("");
    // only on Save
    expect(localStorage.getItem(KEY)).toBe("first");
    await user.click(button("Save"));
    expect(localStorage.getItem(KEY)).toBe("first\nsecond\nrandom:a, b");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(button("Edit")).toHaveFocus();
  });

  it("removes by button, and the last by Backspace in the empty field", async () => {
    const { user, field } = await open("a\nb\nc");
    await user.click(button("Remove {{a}}"));
    expect(field).toHaveFocus();
    await user.type(field, "x{Backspace}");
    expect(listed()).toEqual(["{{b}}", "{{c}}"]);
    await user.type(field, "{Backspace}");
    expect(listed()).toEqual(["{{b}}"]);
    await user.click(button("Save"));
    expect(localStorage.getItem(KEY)).toBe("b");
  });

  it("adds what is still typed on Save, and nothing on Cancel", async () => {
    const { user, field } = await open("a");
    await user.type(field, "late");
    await user.click(button("Cancel"));
    expect(localStorage.getItem(KEY)).toBe("a");
    await user.click(button("Edit"));
    expect(listed()).toEqual(["{{a}}"]);
    await user.type(screen.getByRole("textbox"), "late");
    await user.click(button("Save"));
    expect(localStorage.getItem(KEY)).toBe("a\nlate");
  });

  it("says when there is no room, keeps the others, and doesn't close", async () => {
    const long = "a".repeat(250);
    const { user, field } = await open(long);
    await user.type(field, "too long");
    await user.click(button("Save"));
    expect(screen.getByRole("alert")).toHaveTextContent("No room for more macros.");
    expect(field).toHaveValue("too long");
    expect(listed()).toEqual([`{{${long}}}`]);
    await user.clear(field);
    await user.type(field, "short{Enter}");
    expect(listed()).toHaveLength(2);
  });
});

describe("the account page", () => {
  const site = (modules: string[]) => {
    sessionStorage.setItem(
      "sardonyx.session",
      JSON.stringify({ user: "ada", token: "f5a2c0de" }),
    );
    return fakeSite({
      "GET /info": { body: { ...INFO, modules } },
      "GET /user/ada": { body: { name: "ada", version: 1, rank: "regular" } },
      "PUT /user/ada/settings": { body: { values: {} } },
    });
  };

  it("opens the same dialog, and saves to the account", async () => {
    const sent: Sent[] = site(["cards"]);
    renderApp("/account");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Edit your macros" }));
    const dialog = screen.getByRole("dialog", { name: "Your macros" });
    await user.type(within(dialog).getByRole("textbox"), "scenario");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(sent.find((one) => one.method === "PUT")?.body).toEqual({
        values: { [KEY]: "scenario" },
      }),
    );
  });

  it("offers no macros on a site without cards", async () => {
    site([]);
    renderApp("/account");
    await screen.findByRole("button", { name: "Change the password" });
    expect(screen.queryByRole("button", { name: "Edit your macros" })).toBeNull();
  });
});
