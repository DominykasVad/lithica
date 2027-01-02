/** The dialog around the editor. What CodeMirror does is in the browser tests. */
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SettingsProvider } from "@/app/settings";
import type { EditorOptions, TextEditor } from "./codeMirror";
import { LargeEditor, useLargeEditor } from "./LargeEditor";
import { loadEditor } from "./load";

vi.mock("./load");
const wide = vi.hoisted(() => ({ is: true }));
vi.mock("@/lib/wide", () => ({ useWide: () => wide.is }));

/** In CodeMirror's place: remembers what it is asked. */
function fakeEditor() {
  const calls: unknown[][] = [];
  const made: EditorOptions[] = [];
  let open = false;
  const note =
    (name: string) =>
    (...args: unknown[]) => {
      calls.push([name, ...args]);
    };
  const createEditor = (options: EditorOptions): TextEditor => {
    made.push(options);
    const field = document.createElement("div");
    field.tabIndex = 0;
    field.setAttribute("role", "textbox");
    field.setAttribute("aria-label", options.label);
    options.parent.append(field);
    const find = (what: "find" | "replace" | null) => {
      open = what !== null;
      calls.push(["find", what]);
      options.onStatus({ canUndo: true, canRedo: false, finding: what });
    };
    return {
      focus: () => field.focus(),
      undo: note("undo"),
      redo: note("redo"),
      find,
      insertMacro: note("insertMacro"),
      insertPicture: note("insertPicture"),
      setText: note("setText"),
      escape: () => {
        const was = open;
        if (was) {
          find(null);
        }
        return was;
      },
      destroy: () => field.remove(),
    };
  };
  vi.mocked(loadEditor).mockResolvedValue({ createEditor } as never);
  return { calls, made };
}

function Field({ start = "One two" }: { start?: string }) {
  const [text, setText] = useState(start);
  const { shown, onBlur, large } = useLargeEditor(text);
  return (
    <>
      <textarea
        aria-label="Plain"
        value={shown}
        onBlur={onBlur}
        onChange={(event) => setText(event.target.value)}
      />
      <button type="button" onClick={() => setText((now) => now.replace("two", "2"))}>
        Change outside
      </button>
      <LargeEditor
        {...large}
        name="Scenario"
        kind="text"
        onChange={setText}
        preview={(one) => <p>Previewed: {one}</p>}
        pickPicture={({ onInsert, onClose, returnFocus }) => (
          <button
            type="button"
            onClick={() => {
              onInsert("![a](lithica:post/7)");
              onClose();
              returnFocus();
            }}
          >
            Picture 7
          </button>
        )}
      />
    </>
  );
}

const opener = () =>
  screen.getByRole("button", { name: "Open Scenario in the large editor" });
const tool = (name: string) => screen.getByRole("button", { name });

async function open(start?: string) {
  render(
    <SettingsProvider>
      <Field start={start} />
    </SettingsProvider>,
  );
  const user = userEvent.setup();
  await user.click(opener());
  return user;
}

let fake: ReturnType<typeof fakeEditor>;
beforeEach(() => {
  fake = fakeEditor();
  wide.is = true;
});

describe("opening and closing", () => {
  it("takes the text large, sends on what is typed, and gives the focus back", async () => {
    const user = await open();
    const field = await screen.findByRole("textbox", { name: "Scenario" });
    expect(field).toHaveFocus();
    expect(screen.getByRole("dialog", { name: "Scenario" })).toHaveTextContent(
      "7 characters",
    );
    act(() => fake.made[0]?.onChange("One two three"));
    expect(screen.getByRole("dialog")).toHaveTextContent("13 characters");
    await user.click(tool("Back to the field"));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("textbox", { name: "Plain" })).toHaveValue("One two three");
    await waitFor(() => expect(opener()).toHaveFocus());
  });

  it("takes a text that is changed outside, and never gives back what was typed", async () => {
    await open();
    await screen.findByRole("textbox", { name: "Scenario" });
    act(() => fake.made[0]?.onChange("One two three"));
    expect(fake.calls.filter(([name]) => name === "setText")).toEqual([]);
    act(() => screen.getByText("Change outside").click());
    expect(fake.calls.filter(([name]) => name === "setText")).toEqual([
      ["setText", "One 2 three"],
    ]);
  });

  it("starts where the cursor was in the field", async () => {
    render(
      <SettingsProvider>
        <Field />
      </SettingsProvider>,
    );
    const user = userEvent.setup();
    const plain = screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Plain" });
    await user.click(plain);
    plain.setSelectionRange(3, 4);
    await user.click(opener());
    await waitFor(() => expect(fake.made[0]?.selection).toEqual({ from: 3, to: 4 }));
  });

  it("starts at the end when the field was never in use", async () => {
    await open();
    await waitFor(() => expect(fake.made[0]?.selection).toEqual({ from: 7, to: 7 }));
  });

  it("says when it can't be loaded, and tries again", async () => {
    vi.mocked(loadEditor).mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const user = await open();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The large editor could not be loaded. The normal field still works.",
    );
    await user.click(tool("Try again"));
    expect(await screen.findByRole("textbox", { name: "Scenario" })).toHaveFocus();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("the toolbar", () => {
  it("inserts macros, one's own too, from a strip that Find closes", async () => {
    localStorage.setItem("sardonyx.macros", "random:a,b");
    const user = await open();
    await screen.findByRole("textbox", { name: "Scenario" });
    await user.click(tool("Insert macro"));
    expect(tool("Insert macro")).toHaveAttribute("aria-expanded", "true");
    for (const name of ["char", "user", "random:a,b"]) {
      await user.click(tool(`{{${name}}}`));
    }
    expect(fake.calls.filter(([name]) => name === "insertMacro")).toEqual([
      ["insertMacro", "char"],
      ["insertMacro", "user"],
      ["insertMacro", "random:a,b"],
    ]);
    expect(fake.made[0]?.macros()).toEqual(["char", "user", "random:a,b"]);

    await user.click(tool("Find"));
    expect(screen.queryByRole("group", { name: "Macros" })).toBeNull();
    expect(tool("Find")).toHaveAttribute("aria-pressed", "true");
    await user.click(tool("Insert macro"));
    expect(tool("Find")).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("group", { name: "Macros" })).toBeInTheDocument();
  });

  it("puts a picture in, and gives the text the focus back", async () => {
    const user = await open();
    const field = await screen.findByRole("textbox", { name: "Scenario" });
    await user.click(tool("Insert picture…"));
    await user.click(tool("Picture 7"));
    expect(fake.calls).toEqual([["insertPicture", "![a](lithica:post/7)"]]);
    expect(screen.queryByText("Picture 7")).toBeNull();
    expect(field).toHaveFocus();
  });

  it("offers no picture while the preview covers the text", async () => {
    wide.is = false;
    const user = await open();
    await screen.findByRole("textbox", { name: "Scenario" });
    await user.click(tool("Preview"));
    expect(screen.queryByRole("button", { name: "Insert picture…" })).toBeNull();
    await user.click(tool("Preview"));
    expect(tool("Insert picture…")).toBeInTheDocument();
  });

  it("offers a macro just added", async () => {
    const user = await open();
    await screen.findByRole("textbox", { name: "Scenario" });
    await user.click(tool("Insert macro"));
    await user.click(tool("Add your own…"));
    await user.type(screen.getByRole("textbox", { name: "Add a macro" }), "time");
    await user.click(tool("Save"));
    expect(tool("{{time}}")).toBeInTheDocument();
    expect(fake.made).toHaveLength(1);
    expect(fake.made[0]?.macros()).toEqual(["char", "user", "time"]);
  });

  it("closes one thing at a time with Escape", async () => {
    const user = await open();
    await screen.findByRole("textbox", { name: "Scenario" });
    await user.click(tool("Find and replace"));
    await user.keyboard("{Escape}");
    expect(tool("Find and replace")).toHaveAttribute("aria-pressed", "false");
    await user.click(tool("Insert macro"));
    await user.click(tool("Add your own…"));
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: "Your macros" })).toBeNull();
    expect(screen.getByRole("group", { name: "Macros" })).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("group", { name: "Macros" })).toBeNull();
    expect(screen.getByRole("dialog", { name: "Scenario" })).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("shows the preview on request, once the typing rests", async () => {
    const user = await open();
    await screen.findByRole("textbox", { name: "Scenario" });
    expect(screen.queryByText(/^Previewed/)).toBeNull();
    await user.click(tool("Preview"));
    const preview = screen.getByRole("region", { name: "Preview of Scenario" });
    expect(preview).toHaveTextContent("Previewed: One two");
    act(() => fake.made[0]?.onChange("Three"));
    expect(preview).toHaveTextContent("Previewed: One two");
    await waitFor(() => expect(preview).toHaveTextContent("Previewed: Three"));
  });

  it("undoes only when there is something to undo", async () => {
    const user = await open();
    await screen.findByRole("textbox", { name: "Scenario" });
    await user.click(tool("Undo"));
    expect(fake.calls).toEqual([]);
    act(() => fake.made[0]?.onStatus({ canUndo: true, canRedo: false, finding: null }));
    await user.click(tool("Undo"));
    await user.click(tool("Redo"));
    expect(fake.calls).toEqual([["undo"]]);
  });
});
