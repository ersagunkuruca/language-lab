// The library functions relate.ts runs backwards by a rule of its own, each
// with a question that goes wrong without that rule: an answer is missing, a
// wrong one appears, or the search doesn't end (I4002). Random questions
// asked with and without each rule found them (I9093): the 30 test files
// run with all twelve gone had passed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { infer } from "../src/lang/infer.ts";
import { LIBRARY } from "../src/lang/library.ts";
import { relate, showTerm, type Answer } from "../src/lang/relate.ts";
import { makeRunner } from "../src/lang/run.ts";
import { get } from "../src/model.ts";
import { session } from "./text-session.ts";

const MOST_STEPS = 5_000;

// A function of the inputs asked for, what it gives, and the answers wanted:
// the inputs, then what is still to hold. `most`: only the first few answers
// of a search without an end.
type Ask = { rule: string; ask: string; inputs: string[]; gives: string; answers: string[]; most?: number };
const asks: Ask[] = [
  // Missing without the rule.
  { rule: "instant at", ask: "instant at(d, t)", inputs: ["d", "t"], gives: "instant at(date of day number(4256), time of seconds(60860))", answers: ["date(1981, 8, 27) and time of day(60860)"] },
  { rule: "read int", ask: "length(range(first(read number(t), else 0)))", inputs: ["t"], gives: "1", answers: ['"1"'] },
  { rule: "add item", ask: "first(largest item(add item(as set([2]), x)), else 0)", inputs: ["x"], gives: "2", answers: ["2", "x if x < 2, first(largest item(add item(as set([2]), x)), else 0) = 2"] },
  { rule: "copies", ask: "sum(copies(y, 3)) + y", inputs: ["y"], gives: "16", answers: ["4"], most: 1 },
  { rule: "range from", ask: "sum(range from(x, 3))", inputs: ["x"], gives: "0", answers: ["3", "-2"], most: 2 },
  // Never ending without it.
  { rule: "flat map", ask: "length(flat map([x, x], (v) => range(v)))", inputs: ["x"], gives: "8", answers: ["4"] },
  { rule: "flatten", ask: "as set(flatten([[0, 4], [1, 0], [y, y, 1]]))", inputs: ["y"], gives: "as set([0, 1, 3, 4])", answers: ["3"] },
  // Wrong without it: a matrix with more items than its size, a set out of
  // order, or a map with one key twice.
  { rule: "transposed", ask: "transposed(m)", inputs: ["m"], gives: "matrix of rows([[1, 2], [3, 4]])", answers: ["matrix(2, 2, [1, 3, 2, 4])"] },
  { rule: "set difference", ask: "items of(set difference(s, as set([4, 2, 0])))", inputs: ["s"], gives: "[1]", answers: ["s if set difference(s, as set([0, 2, 4])) = as set([1])"] },
  { rule: "set intersection", ask: "items of(set intersection(s, as set([4, 2, 0])))", inputs: ["s"], gives: "[0, 4]", answers: ["s if set intersection(s, as set([0, 2, 4])) = as set([0, 4])"] },
  { rule: "map size", ask: "map size(m)", inputs: ["m"], gives: "2", answers: ["m if map size(m) = 2"] },
  { rule: "smallest key", ask: "first(smallest key(m), else 9) + 4", inputs: ["m"], gives: "4", answers: ["m if smallest key(m) = 0, first(smallest key(m), else 9) = 0"] },
  // Whichever rule finds it, no set or map a program couldn't make: 4 put
  // first or second in the set is none, and the last map says its unknown
  // key can't be any (I4003).
  { rule: "remove item", ask: "remove item(s, 4)", inputs: ["s"], gives: "as set([2, 3])", answers: ["set of([2, 3])", "set of([2, 3, 4])"] },
  { rule: "put", ask: "values of(put(m, 0, 0))", inputs: ["m"], gives: "[0, 1]", answers: ["map of([tuple(a, 1)]) if a > 0", "map of([tuple(0, a), tuple(b, 1)]) if b > 0"] },
];

// One program for them all, as reading and checking it takes the time.
const { s, fill } = session();
asks.forEach(({ ask, inputs, gives }, i) => {
  for (const [name, params, text] of [[`ask ${i}`, inputs, ask], [`gives ${i}`, [], gives]] as const) assert.doesNotMatch(fill(name, [...params], text), /^refused/);
});
const { code } = s, names = { ...LIBRARY.names, ...s.names }, info = infer(code, names);
assert.deepEqual(info.errors.map((e) => e.message), []);
const run = makeRunner(code, info, { print: () => {}, names });
const def = (name: string) => code.defs.find((d) => names[d] === name)!;

asks.forEach(({ rule, ask, gives, answers, most = Infinity }, i) => test(`${rule} run backwards: ${ask} = ${gives}`, () => {
  const [out] = run.call(run.value(def(`gives ${i}`)));
  const ids = get(code, get(code, def(`ask ${i}`), "def").body!, "lambda").params;
  let steps = 0;
  const found: string[] = [];
  for (const a of relate(code, def(`ask ${i}`), { out }, { names, info, spend: () => ++steps < MOST_STEPS })) {
    found.push(shown(a, ids, names));
    if (found.length >= most) break;
  }
  assert.ok(steps < MOST_STEPS, `still searching after ${steps} steps, with ${found.join("; ")}`);
  assert.deepEqual(found, answers);
}));

// Unknowns are called what the answer calls them.
function shown(a: Answer, ids: string[], names: Record<string, string>): string {
  const text = ids.map((i) => showTerm(a.values[i], names)).join(" and ").replace(/_(\d+)/g, (_, n) => a.letter(+n));
  return text + (a.residual.length ? ` if ${a.residual.join(", ")}` : "");
}
