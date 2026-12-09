import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { TextDiff } from "./TextDiff";

describe("TextDiff", () => {
  it("marks added and removed lines with +/- signs and screen-reader text", () => {
    render(
      <TextDiff
        oldText={"line one\nold line\nline three\n"}
        newText={"line one\nnew line\nline three\n"}
      />,
    );

    const removed = screen.getByText("old line").parentElement;
    expect(removed).toHaveTextContent("\u2212");
    expect(removed).toHaveTextContent("removed");

    const added = screen.getByText("new line").parentElement;
    expect(added).toHaveTextContent("+");
    expect(added).toHaveTextContent("added");

    const unchanged = screen.getByText("line one").parentElement;
    expect(unchanged).not.toHaveTextContent("added");
    expect(unchanged).not.toHaveTextContent("removed");
  });

  it("does not collapse unchanged runs of 6 or fewer lines", () => {
    const unchanged = Array.from({ length: 6 }, (_, i) => `same ${i + 1}`).join("\n");
    render(
      <TextDiff
        oldText={`old start\n${unchanged}\nold end\n`}
        newText={`new start\n${unchanged}\nnew end\n`}
      />,
    );

    for (let i = 1; i <= 6; i++) {
      expect(screen.getByText(`same ${i}`)).toBeInTheDocument();
    }
    expect(screen.queryByRole("button", { name: /unchanged/ })).not.toBeInTheDocument();
  });

  it("collapses unchanged runs longer than 6 lines to 3 lines either side and expands on click", async () => {
    const user = userEvent.setup();
    const middle = Array.from({ length: 10 }, (_, i) => `mid ${i + 1}`).join("\n");
    render(
      <TextDiff
        oldText={`old top\n${middle}\nold bottom\n`}
        newText={`new top\n${middle}\nnew bottom\n`}
      />,
    );

    // First 3 and last 3 of the 10 unchanged lines stay visible; middle 4 are collapsed.
    expect(screen.getByText("mid 1")).toBeInTheDocument();
    expect(screen.getByText("mid 3")).toBeInTheDocument();
    expect(screen.queryByText("mid 4")).not.toBeInTheDocument();
    expect(screen.queryByText("mid 7")).not.toBeInTheDocument();
    expect(screen.getByText("mid 8")).toBeInTheDocument();
    expect(screen.getByText("mid 10")).toBeInTheDocument();

    const expand = screen.getByRole("button", { name: "4 unchanged lines" });
    await user.click(expand);

    expect(screen.getByText("mid 4")).toBeInTheDocument();
    expect(screen.getByText("mid 7")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /unchanged/ })).not.toBeInTheDocument();
  });

  it("collapses leading and trailing unchanged runs to 3 lines next to the change", async () => {
    const user = userEvent.setup();
    const leading = Array.from({ length: 8 }, (_, i) => `head ${i + 1}`).join("\n");
    const trailing = Array.from({ length: 8 }, (_, i) => `tail ${i + 1}`).join("\n");
    render(
      <TextDiff
        oldText={`${leading}\nold\n${trailing}\n`}
        newText={`${leading}\nnew\n${trailing}\n`}
      />,
    );

    expect(screen.queryByText("head 5")).not.toBeInTheDocument();
    expect(screen.getByText("head 6")).toBeInTheDocument();
    expect(screen.getByText("tail 3")).toBeInTheDocument();
    expect(screen.queryByText("tail 4")).not.toBeInTheDocument();

    const buttons = screen.getAllByRole("button", { name: "5 unchanged lines" });
    expect(buttons).toHaveLength(2);
    const first = buttons[0];
    if (!first) {
      throw new Error("Expected leading collapse button");
    }
    await user.click(first);
    expect(screen.getByText("head 1")).toBeInTheDocument();
  });

  it("renders HTML as plain text without executing or parsing it", () => {
    const { container } = render(
      <TextDiff
        oldText="<script>alert(1)</script>"
        newText='<img src="x" onerror="alert(2)">'
      />,
    );

    expect(container.querySelector("script")).toBeNull();
    expect(container.querySelector("img")).toBeNull();
    expect(screen.getByText("<script>alert(1)</script>")).toBeInTheDocument();
    expect(screen.getByText('<img src="x" onerror="alert(2)">')).toBeInTheDocument();
  });
});
