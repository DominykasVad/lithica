import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SettingsProvider } from "@/app/settings";
import { KeysField } from "./KeysField";
import { keysIn, splitKeys } from "./keys";

describe("splitting keys", () => {
  it.each<[string, string[]]>([
    ["sea, Deep Blue ,", ["sea", "Deep Blue"]],
    ["/a,b/i, c", ["/a,b/i", "c"]],
    ["/a{1,2}\\/,x/, c", ["/a{1,2}\\/,x/", "c"]],
    ["one\ntwo\r\nthree", ["one", "two", "three"]],
    [", ,", []],
    // never closed: it can't be told where it ends
    ["/a, b", ["/a, b"]],
    ["a/b, c/d", ["a/b", "c/d"]],
  ])("%j", (text, keys) => {
    expect(keysIn(text)).toEqual(keys);
  });

  it("leaves what has not ended", () => {
    expect(splitKeys("a, b c")).toEqual({ keys: ["a"], rest: "b c" });
    expect(splitKeys("/a,b")).toEqual({ keys: [], rest: "/a,b" });
  });
});

const onChange = vi.fn();

function Field({ start }: { start: string[] }) {
  const [keys, setKeys] = useState(start);
  return (
    <SettingsProvider>
      <KeysField
        id="keys"
        label="Keys"
        value={keys}
        onChange={(next) => {
          onChange(next);
          setKeys(next);
        }}
      />
      <button type="button" onClick={() => setKeys(["reset"])}>
        Reset
      </button>
    </SettingsProvider>
  );
}

const input = () => screen.getByRole("textbox", { name: /^Keys/ });
const clouds = () =>
  within(screen.getByRole("list", { name: "Selected keys" }))
    .queryAllByRole("button")
    .map((one) => one.getAttribute("aria-label")?.replace("Remove ", ""));

beforeEach(() => onChange.mockClear());

describe("keys as clouds", () => {
  it("adds by Enter and comma, but not inside a regular expression", async () => {
    render(<Field start={["sea"]} />);
    const user = userEvent.setup();
    await user.type(input(), "Deep Blue{Enter}wave,");
    expect(clouds()).toEqual(["sea", "Deep Blue", "wave"]);
    await user.type(input(), "/a,b/");
    expect(clouds()).toHaveLength(3);
    await user.type(input(), ",");
    expect(clouds()).toEqual(["sea", "Deep Blue", "wave", "/a,b/"]);
    expect(onChange).toHaveBeenLastCalledWith(["sea", "Deep Blue", "wave", "/a,b/"]);
    // twice is once, but capitals count
    await user.type(input(), "sea,Sea,");
    expect(clouds()).toEqual(["sea", "Deep Blue", "wave", "/a,b/", "Sea"]);
  });

  it("splits what is pasted", async () => {
    render(<Field start={[]} />);
    const user = userEvent.setup();
    await user.click(input());
    await user.paste("one, /x,y/i\ntwo words");
    expect(clouds()).toEqual(["one", "/x,y/i", "two words"]);
    await user.paste("no comma");
    expect(input()).toHaveValue("no comma");
  });

  it("counts what is half-typed, and makes it a cloud after the click that left", async () => {
    render(<Field start={["sea"]} />);
    await userEvent.type(input(), "half");
    expect(onChange).toHaveBeenLastCalledWith(["sea", "half"]);
    expect(clouds()).toEqual(["sea"]);
    const other = screen.getByRole("button", { name: "Reset" });
    fireEvent.pointerDown(other);
    input().blur();
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(clouds()).toEqual(["sea"]);
    fireEvent.pointerUp(other);
    await waitFor(() => expect(clouds()).toEqual(["sea", "half"]));
    // a tap: the pointer is up before the field is left
    await userEvent.type(input(), "tap");
    input().blur();
    expect(clouds()).toHaveLength(2);
    await waitFor(() => expect(clouds()).toEqual(["sea", "half", "tap"]));
  });

  it("removes by its button and by Backspace, and the focus stays in the field", async () => {
    render(<Field start={["a", "b", "c"]} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Remove a" }));
    expect(screen.getByRole("button", { name: "Remove b" })).toHaveFocus();
    await user.click(screen.getByRole("button", { name: "Remove c" }));
    expect(input()).toHaveFocus();
    await user.keyboard("{Backspace}");
    expect(clouds()).toEqual([]);
    expect(onChange).toHaveBeenLastCalledWith([]);
  });

  it("follows a change from outside", async () => {
    render(<Field start={["a"]} />);
    await userEvent.click(screen.getByRole("button", { name: "Reset" }));
    expect(clouds()).toEqual(["reset"]);
  });
});

describe("keys as text", () => {
  beforeEach(() => localStorage.setItem("sardonyx.tagField", "text"));

  it("has one to a line, commas and all", async () => {
    render(<Field start={["a, b", " two\nlines "]} />);
    expect(input()).toHaveValue("a, b\ntwo lines");
    await userEvent.type(input(), "\n/x{{1,2}/\n");
    // the lines that were there are the keys that were there
    expect(onChange).toHaveBeenLastCalledWith(["a, b", " two\nlines ", "/x{1,2}/"]);
    await userEvent.click(screen.getByRole("button", { name: "Keys" }));
    expect(clouds()).toHaveLength(3);
    expect(localStorage.getItem("sardonyx.tagField")).toBeNull();
  });
});
