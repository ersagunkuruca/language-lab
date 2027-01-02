// Letters typed in an open menu pick an item (editor/typeahead.ts, I4068).
import { test } from "node:test";
import assert from "node:assert/strict";
import { startsAt, typeahead } from "../../editor/typeahead.ts";

const MENU = ["Open larger", "Add dot", "Add value before…", "Replace with…", "Make function", "Make definition", "Delete"];

test("letters go to the item they start, and the same letter to the next", () => {
  assert.equal(startsAt(MENU, "d", 0), 6);
  assert.equal(startsAt(MENU, "make d", 4), 5);
  assert.equal(startsAt(MENU, "a", 0), 1);
  assert.equal(startsAt(MENU, "aa", 1), 2);
  assert.equal(startsAt(MENU, "aaa", 2), 1);
  assert.equal(startsAt(MENU, "val", 0), 2, "a word inside a label");
  assert.equal(startsAt(MENU, "zz", 3), -1);
});

test("a pause starts a new word, and Space is a letter only inside one", () => {
  let t = 5000;
  const typed = typeahead(() => t);
  assert.equal(typed.takes(" "), false);
  let at = -1;
  for (const k of "make d") { assert.ok(typed.takes(k)); at = typed.to(MENU, k, at); t += 100; }
  assert.equal(MENU[at], "Make definition");
  t += 2000;
  assert.equal(typed.takes(" "), false);
  assert.equal(MENU[typed.to(MENU, "r", at)], "Replace with…");
  assert.equal(typed.takes("ArrowDown"), false);
});
