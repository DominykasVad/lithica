import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { SettingsProvider } from "@/app/settings";
import { CATEGORIES } from "@/post/fixtures";
import { fakeSite, type Sent } from "@/test-utils";
import { type KnownTag, TagField } from "./TagField";

const ALL_TAGS = [
  { names: ["lighthouse"], category: "default", usages: 12 },
  { names: ["lightning"], category: "character", usages: 4 },
  { names: ["coastal"], category: "default", usages: 8 },
  { names: ["cove"], category: "default", usages: 3 },
];

function setupSite() {
  fakeSite({
    "GET /tag-categories": { body: CATEGORIES },
    "GET /tags": (one: Sent) => {
      const query = new URLSearchParams(one.path.split("?")[1]).get("query") ?? "";
      const prefix = query.split("*")[0]?.toLowerCase() ?? "";
      const results = ALL_TAGS.filter((tag) =>
        tag.names[0]?.toLowerCase().startsWith(prefix),
      );
      return { body: { total: results.length, results } };
    },
  } as never);
}

function Harness({
  initial = "",
  knownTags,
  onSubmit,
  onEscape,
}: {
  initial?: string;
  knownTags?: readonly KnownTag[];
  onSubmit?(value: string): void;
  onEscape?(): void;
}) {
  const [value, setValue] = useState(initial);
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit?.(value);
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape" && !event.defaultPrevented) {
          event.preventDefault();
          onEscape?.();
        }
      }}
    >
      <TagField
        id="test-tags"
        value={value}
        onChange={setValue}
        knownTags={knownTags}
      />
      <button type="submit">Submit</button>
      <div data-testid="value">{value}</div>
    </form>
  );
}

function renderField(props: Parameters<typeof Harness>[0] = {}) {
  setupSite();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <SettingsProvider>
      <QueryClientProvider client={client}>
        <Harness {...props} />
      </QueryClientProvider>
    </SettingsProvider>,
  );
}

describe("TagField clouds mode", () => {
  it("shows existing tags as a list of clouds with category colours and label on the input", async () => {
    renderField({
      initial: "mira_vell coastal unknown_tag",
      knownTags: [
        { names: ["mira_vell"], category: "character" },
        { names: ["coastal"], category: "default" },
      ],
    });
    const list = screen.getByRole("list", { name: "Selected tags" });
    const items = within(list).getAllByRole("listitem");
    expect(items).toHaveLength(3);
    expect(items.map((el) => el.textContent)).toEqual([
      "mira_vell",
      "coastal",
      "unknown_tag",
    ]);

    // Label belongs to the input
    const input = screen.getByRole("combobox", { name: "Tags" });
    expect(input).toHaveAttribute("id", "test-tags");

    // Known character tag gets its category's colour; default and unknown stay neutral
    await waitFor(() => expect(items[0]).toHaveAttribute("data-color", "#aa3366"));
    expect(items[1]).not.toHaveAttribute("data-color");
    expect(items[2]).not.toHaveAttribute("data-color");
  });

  it("adds tags on Enter, space and comma without submitting the form", async () => {
    const onSubmit = vi.fn();
    renderField({ onSubmit });
    const user = userEvent.setup();
    const input = screen.getByRole("combobox", { name: "Tags" });

    await user.type(input, "alpha{Enter}");
    await user.type(input, "beta ");
    await user.type(input, "gamma,");

    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByTestId("value")).toHaveTextContent("alpha beta gamma");
    expect(
      within(screen.getByRole("list", { name: "Selected tags" })).getAllByRole(
        "listitem",
      ),
    ).toHaveLength(3);
    expect(screen.getByRole("status")).toHaveTextContent("Added gamma");
  });

  it("never submits the form on Enter even when input is empty", async () => {
    const onSubmit = vi.fn();
    renderField({ initial: "coastal", onSubmit });
    const user = userEvent.setup();
    const input = screen.getByRole("combobox", { name: "Tags" });
    await user.click(input);
    await user.keyboard("{Enter}");
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("adds a tag from suggestions by keyboard or click, takes its colour, and leaves out existing tags", async () => {
    renderField({ initial: "lighthouse" });
    const user = userEvent.setup();
    const input = screen.getByRole("combobox", { name: "Tags" });

    await user.type(input, "light");
    const listbox = await screen.findByRole("listbox", { name: "Tags" });
    // lighthouse is already in the field, so only lightning is offered
    const options = within(listbox).getAllByRole("option");
    expect(options).toHaveLength(1);
    expect(options[0]).toHaveTextContent("lightning");

    await user.keyboard("{ArrowDown}{Enter}");
    expect(screen.getByTestId("value")).toHaveTextContent("lighthouse lightning");
    const items = within(
      screen.getByRole("list", { name: "Selected tags" }),
    ).getAllByRole("listitem");
    expect(items).toHaveLength(2);
    // lightning came from suggestions with category "character"
    await waitFor(() => expect(items[1]).toHaveAttribute("data-color", "#aa3366"));

    // Click to choose another suggestion
    await user.type(input, "cov");
    const coveOption = await screen.findByRole("option", { name: /cove/ });
    await user.click(coveOption);
    expect(screen.getByTestId("value")).toHaveTextContent("lighthouse lightning cove");
    expect(screen.getByRole("status")).toHaveTextContent("Added cove");
  });

  it("ignores duplicates regardless of case", async () => {
    renderField({ initial: "Coastal" });
    const user = userEvent.setup();
    const input = screen.getByRole("combobox", { name: "Tags" });
    await user.type(input, "coastal{Enter}");
    await user.type(input, "COASTAL ");
    expect(screen.getByTestId("value")).toHaveTextContent("Coastal");
    expect(
      within(screen.getByRole("list", { name: "Selected tags" })).getAllByRole(
        "listitem",
      ),
    ).toHaveLength(1);
  });

  it("splits a pasted list on spaces, commas and line breaks", async () => {
    renderField({ initial: "alpha" });
    const user = userEvent.setup();
    const input = screen.getByRole("combobox", { name: "Tags" });
    await user.click(input);
    await user.paste("beta, gamma\ndelta  ALPHA\r\nepsilon");
    expect(screen.getByTestId("value")).toHaveTextContent(
      "alpha beta gamma delta epsilon",
    );
    expect(
      within(screen.getByRole("list", { name: "Selected tags" })).getAllByRole(
        "listitem",
      ),
    ).toHaveLength(5);
    expect(screen.getByRole("status")).toHaveTextContent("Added 4 tags");
  });

  it("commits half-typed text when leaving the field", async () => {
    const onSubmit = vi.fn();
    renderField({ initial: "coastal", onSubmit });
    const user = userEvent.setup();
    const input = screen.getByRole("combobox", { name: "Tags" });
    await user.type(input, "harbor");
    // Leaving the field (e.g. clicking Submit) commits "harbor" into a cloud
    await user.click(screen.getByRole("button", { name: "Submit" }));
    expect(onSubmit).toHaveBeenCalledWith("coastal harbor");
    expect(
      within(screen.getByRole("list", { name: "Selected tags" })).getAllByRole(
        "listitem",
      ),
    ).toHaveLength(2);
  });

  it("removes the last tag on Backspace in an empty input", async () => {
    renderField({ initial: "alpha beta" });
    const user = userEvent.setup();
    const input = screen.getByRole("combobox", { name: "Tags" });
    await user.click(input);
    await user.keyboard("{Backspace}");
    expect(screen.getByTestId("value")).toHaveTextContent("alpha");
    expect(screen.getByRole("status")).toHaveTextContent("Removed beta");
    expect(input).toHaveFocus();
  });

  it("reaches each remove button with Tab and moves focus to next remove button or input", async () => {
    renderField({ initial: "alpha beta gamma" });
    const user = userEvent.setup();

    const removeAlpha = screen.getByRole("button", { name: "Remove alpha" });
    const removeBeta = screen.getByRole("button", { name: "Remove beta" });
    const removeGamma = screen.getByRole("button", { name: "Remove gamma" });
    const input = screen.getByRole("combobox", { name: "Tags" });

    // Remove alpha -> focus goes to Remove beta
    removeAlpha.focus();
    await user.click(removeAlpha);
    expect(screen.getByRole("button", { name: "Remove beta" })).toHaveFocus();
    expect(screen.getByRole("status")).toHaveTextContent("Removed alpha");

    // Tab moves from Remove beta to Remove gamma
    await user.tab();
    expect(removeGamma).toHaveFocus();

    // Remove gamma (last) -> focus goes to the input
    await user.click(removeGamma);
    expect(input).toHaveFocus();
    expect(screen.getByTestId("value")).toHaveTextContent("beta");
    expect(removeBeta).toBeInTheDocument();
  });

  it("closes suggestions on first Escape, then lets Escape bubble to the form", async () => {
    const onEscape = vi.fn();
    renderField({ onEscape });
    const user = userEvent.setup();
    const input = screen.getByRole("combobox", { name: "Tags" });

    await user.type(input, "light");
    await screen.findByRole("listbox", { name: "Tags" });

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("listbox", { name: "Tags" })).toBeNull();
    expect(onEscape).not.toHaveBeenCalled();

    await user.keyboard("{Escape}");
    expect(onEscape).toHaveBeenCalledTimes(1);
  });

  it("switches between Tags and Text, persisting the setting and keeping half-typed tags", async () => {
    renderField({ initial: "alpha beta" });
    const user = userEvent.setup();

    const tagsBtn = screen.getByRole("button", { name: "Tags" });
    const textBtn = screen.getByRole("button", { name: "Text" });
    expect(tagsBtn).toHaveAttribute("aria-pressed", "true");
    expect(textBtn).toHaveAttribute("aria-pressed", "false");

    // Half-type a tag, then switch to Text
    const input = screen.getByRole("combobox", { name: "Tags" });
    await user.type(input, "gam");
    await user.click(textBtn);

    expect(localStorage.getItem("sardonyx.tagField")).toBe("text");
    expect(textBtn).toHaveAttribute("aria-pressed", "true");
    const textarea = screen.getByRole("textbox", { name: /^Tags/ });
    expect(textarea).toHaveValue("alpha beta gam");

    // Edit in Text mode, then switch back to Tags
    await user.type(textarea, "ma delta");
    await user.click(tagsBtn);

    expect(localStorage.getItem("sardonyx.tagField")).toBeNull();
    const items = within(
      screen.getByRole("list", { name: "Selected tags" }),
    ).getAllByRole("listitem");
    expect(items.map((el) => el.textContent)).toEqual([
      "alpha",
      "beta",
      "gamma",
      "delta",
    ]);
  });

  it("leaves Enter, space and comma to the input method while composing", async () => {
    const onSubmit = vi.fn();
    renderField({ initial: "coastal", onSubmit });
    const user = userEvent.setup();
    const input = screen.getByRole("combobox", { name: "Tags" });
    await user.type(input, "nihon");

    for (const key of ["Enter", " ", ","]) {
      const event = new KeyboardEvent("keydown", {
        key,
        bubbles: true,
        cancelable: true,
        isComposing: true,
      });
      input.dispatchEvent(event);
      expect(event.defaultPrevented, `isComposing ${key}`).toBe(false);
    }

    // Still in the input, not turned into a cloud
    expect(input).toHaveValue("nihon");
    expect(
      within(screen.getByRole("list", { name: "Selected tags" })).getAllByRole(
        "listitem",
      ),
    ).toHaveLength(1);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("defers turning typed text into a cloud on pointer blur until after release", async () => {
    renderField({ initial: "coastal" });
    const user = userEvent.setup();
    const input = screen.getByRole("combobox", { name: "Tags" });
    await user.type(input, "harbor");

    // Pointer press blurs the input without creating a cloud yet (no layout shift)
    fireEvent(window, new Event("pointerdown"));
    act(() => input.blur());
    expect(input).toHaveValue("harbor");
    expect(
      within(screen.getByRole("list", { name: "Selected tags" })).getAllByRole(
        "listitem",
      ),
    ).toHaveLength(1);
    expect(screen.getByTestId("value")).toHaveTextContent("coastal harbor");

    // After pointer release and click tick, the cloud is created
    fireEvent(window, new Event("pointerup"));
    await waitFor(() =>
      expect(
        within(screen.getByRole("list", { name: "Selected tags" })).getAllByRole(
          "listitem",
        ),
      ).toHaveLength(2),
    );
    expect(input).toHaveValue("");
  });
});
