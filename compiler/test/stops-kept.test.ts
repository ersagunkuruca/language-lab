// Places where a compiler pass once did work the program doesn't do, or lost
// how it ended: found by fuzz-stops.test.ts, and kept here.

import { test } from "node:test";
import assert from "node:assert/strict";
import { skip } from "./c-harness.ts";
import { differing } from "./fuzz-stops-run.ts";

const CASES: [kind: string, text: string][] = [
  // A second side of and / or that stops, when the first decides.
  ["I3023", "(if z = 1 and y * y < 1.0 then 2 else 5)"],
  ["I3023", "(if z = 1 and compared(y) = 1 then 2 else 5)"],
  ["I3023", "(if z = 1 and length(show(y * y)) = 1 then 2 else 5)"],
  ["I3023", "(if z = 0 or y * y < 1.0 or w < 1.0 then 2 else 5)"],
  ["I3023", "(a = y * y; if z = 1 and a < 1.0 then 2 else if z = 0 or a < 2.0 then 3 else 4)"],
  ["I3023", "counted(0, (if z = 1 and y * y < 1.0 then 2 else 5), 1)"],
  ["I3023", "(if z = 1 and told(z) = 1 then 2 else 5)"],
  ["I3023", "(if z = 0 or told(z) = 1 then 2 else 5)"],
  ["I3023", "(if z = 1 and (if z = 0 then stop with(\"here\") else 4) = 1 then 2 else 5)"],
  ["I3023", "(if z = 0 or (if w < 1.0 then 3 else compared(y)) = 1 then 1 else 2)"],
  ["I3023", "first((if z = 0 or first(missing(z), else missing(z)) = 1 then 1 else 2), else 0 - 9)"],
  ["I3023", "first(sum(map([z, 4], (v1) => v1 + (if z = 0 or first(missing(z), else missing(z)) = 1 then length(ws) else 2))), else 0 - 9)"],
  ["I3023", "(if z = 1 and map size(put(put(empty map, 1, (if z = 0 then stop with(\"here\") else 4)), 1, (z + 9))) = 1 then 2 else 5)"],
  ["I3023", "(if z = 1 and told(z) = 1 and told(z) = 2 then 2 else 5)"],
  ["I3023", "((if z = 0 or (z = 1 and told(z) = 1) then told(z + 2) else 4) + 1)"],
  // A budget's calls counted once where a function goes on in its copy.
  ["I3024", "length(show(map(range(5), (k) => first(with fuel(as float64(k), () => steps(z + 1)), else 0 - 9))))"],
  ["I3024", "length(show(map(range(7), (k) => first(with fuel(as float64(k), () => (if z = 0 then steps(z + 1) else 4)), else 0 - 9))))"],
  ["I3024", "length(show(map(range(7), (k) => first(with fuel(as float64(k), () => (v = steps(z + 1); 5)), else 0 - 9))))"],
  ["I3024", "first(with fuel(as float64(z + 2), () => steps(z + 1)), else 0 - 9)"],
  ["I3024", "first(with fuel(as float64(z + 1), () => steps(z + 1)), else 0 - 9)"],
  ["I3024", "first(with fuel(as float64(z + 1), () => steps(z)), else 0 - 9)"],
  ["I3024", "first(with fuel(as float64(z), () => steps(z)), else 0 - 9)"],
  ["I3024", "length(show(map(range(7), (k) => first(with fuel(as float64(k + z), () => (if z = 0 then steps(z + 1) else 4)), else 0 - 9))))"],
  ["I3024", "length(show(map([0, 1, 2, 3], (k) => first(with fuel(as float64(k), () => (if z = 0 then steps(z + 1) else 4)), else 0 - 9))))"],
  ["I3024", "(if z = 0 then first(with fuel(as float64(z + 2), () => steps(z + 1)), else 0 - 9) else 7)"],
  // A budget that runs out inside an inner first ends the whole action.
  ["I3025", "length(show(map(range(7), (k) => first(with fuel(as float64(k), () => first((v0 = steps(z + 1); fail()), else 5)), else 0 - 9))))"],
  ["I3025", "length(show(map(range(9), (k) => first(with fuel(as float64(k), () => tried(z + 1) + tried(z + 2)), else 0 - 9))))"],
  ["I3025", "length(show(map(range(24), (k) => first(with fuel(as float64(k), () => length(all((v = one of([1, 2, 3]); steps(z + v); if v > z then v else fail())))), else 0 - 9))))"],
  // An abort in what keep asks of each item.
  ["I3026", "length(show(attempt(() => length(keep([z, 4], (v0) => v0 < refused(z))))))"],
  ["I3026", "length(show(attempt(() => refused(z))))"],
  ["I3026", "length(show(attempt(() => sum(map([z, 4], (v0) => v0 + refused(z))))))"],
  ["I3026", "length(show(attempt(() => length(keep([z, 4], (v0) => refused(z) < v0)))))"],
  ["I3026", "length(show(attempt(() => (if any pass([z, 4], (v0) => v0 < refused(z)) then 1 else 2))))"],
  ["I3026", "length(show(attempt(() => first((v0 = refused(z); if v0 < 3 then v0 else fail()), else 5))))"],
  ["I3026", "length(show(attempt(() => first(refused(z), else 5))))"],
  ["I3026", "length(show(attempt(() => length(keep(range(z + 2), (v0) => v0 < refused(z))))))"],
  ["I3026", "length(show(attempt(() => sum(map(keep([z, 4], (v0) => v0 < refused(z)), (q) => q + 1)))))"],
  // The else of a first around something run backwards, whose Choice the
  // check drops for what it is given.
  ["I3027", "sum(map(range(z + 3), (v1) => first(inverse((v0) => v0 + 4, 9), else 5) + v1))"],
  ["I3027", "sum(map(range(z + 3), (v1) => first(inverse((v0) => v0 + 4.0, 9.0), else 5.0)))"],
  ["I3027", "first(inverse((v0) => v0 + compared(y), 9), else 5)"],
  ["I3027", "map size(put(put(empty map, 1, (v1 = (q) => q + first(inverse((v0) => v0 + compared(y), 9), else length(ws)); v1(1) + v1(2))), 1, (z + 9)))"],
  // The lowest terms of two zeros, which are zeros: JavaScript divided them by 0.
  ["I3039", "length(show(lowest terms(z, z * 4)))"],
  ["I3039", "(match lowest terms(0 - z, z)\n  (p, q) → p + q + 3)"],
  // The stand-in of an item read, where the list has no such item.
  ["I3028", "item at([z, 4], 0, compared(y))"],
  ["I3028", "item at(range(z + 3), 0, shown(y))"],
  ["I3028", "sum(map(range(z + 3), (v) => item at(range(z + 3), v, compared(y))))"],
  // An item replaced where the list has none.
  ["I3029", "sum(map(numbered(range(z + 2)), (p) => if p.first = 7 then told(z) else p.second))"],
  ["I3029", "sum(map(numbered(range(z + 2)), (p) => if p.first = 7 then compared(y) else p.second))"],
  ["I3029", "sum(map(numbered(range(z)), (p) => if p.first = told(z) then 1 else p.second))"],
  // An abort with an array lent to the loop it is met in.
  ["I3030", "length(show(attempt(() => map size(tallied(range(z + 3))))))"],
  ["I3030", "length(show(attempt(() => map size(tallied(range(z + 3000))))))"],
  // Actions side by side among with state's operations.
  ["I3031", "with state(0, () => (put state(1); length(together([() => z, () => length(ws)])))).second"],
  ["I3031", "with state(0, () => (n = get state(); length(together([() => z, () => n])))).second"],
  ["I3031", "length(show(attempt(() => with state(0, () => (put state(get state() + length(together([() => refused(z), () => length(ws)]))); 5)).second)))"],
];

test("work that isn't to be done isn't, and how the rest ends isn't lost (I3023 to I3039)", { skip }, async () => {
  // A program for each row: what a pass finds goes by all a program's cases.
  const differ: string[] = [];
  for (const id of new Set(CASES.map(([id]) => id))) differ.push(...await differing(CASES.filter(([of]) => of === id).map(([kind, text]) => ({ kind, text })), `kept, ${id}`));
  assert.deepEqual(differ, []);
});
