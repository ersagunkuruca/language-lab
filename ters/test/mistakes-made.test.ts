// Mistakes made one at a time in the example programs (mistakes-made.ts):
// the checker never stops on one, and those that can't be a right program
// are said, at the mistake. Seeded, so a red one is red again.
import { test } from "node:test";
import assert from "node:assert/strict";
import { makeMistakes, type Found } from "./mistakes-made.ts";

const told = (f: Found) => `${f.program}'s ${f.def}, ${f.was} ${f.now}: ${f.messages.join("; ") || "nothing said"}`;
// Small programs, each checked in a few milliseconds.
const SMALL = ["sort", "pig", "track", "backwards", "fibonacci", "countdown", "queens-first", "tally", "area", "quadratic", "sheet", "turtle"];

test("no mistake stops the checker", () => {
  const found = makeMistakes(2072, 250, undefined, SMALL);
  assert.equal(found.length, 250);
  assert.deepEqual(found.filter((f) => f.said === "crash").map(told), []);
});

test("a name of nothing, and an input too many, are said where they are", () => {
  const found = makeMistakes(2072, 120, ["name", "extra"], SMALL);
  assert.deepEqual(found.filter((f) => f.said !== "there").map(told), []);
});

test("one wrong word is said a few times at most", () => {
  const found = makeMistakes(2072, 150, ["type", "field", "effect"], SMALL);
  const often = found.filter((f) => f.messages.length > 6);
  assert.ok(often.length <= 2, often.map(told).join("\n"));
});
