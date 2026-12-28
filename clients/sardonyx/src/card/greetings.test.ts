import { expect, it } from "vitest";
import { greetingName, groupGreetingName } from "./greetings";

it("names greetings by their place, group-only ones on their own", () => {
  expect([0, 1, 2].map(greetingName)).toEqual([
    "Greeting #1 (Main)",
    "Greeting #2",
    "Greeting #3",
  ]);
  expect([0, 1].map(groupGreetingName)).toEqual([
    "Group greeting #1",
    "Group greeting #2",
  ]);
});
