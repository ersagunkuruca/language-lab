// What a search run backwards leaves over, written as the program would
// write it (I4006, left-over.ts): the calls that still wait for a value,
// with the inputs' names. It said "builtin.compare" or "add".
import { test } from "node:test";
import assert from "node:assert/strict";
import { searchBackwards } from "../../editor/backSearch.ts";
import { infer } from "../src/lang/infer.ts";
import { LIBRARY } from "../src/lang/library.ts";
import { makeRunner } from "../src/lang/run.ts";
import { get } from "../src/model.ts";
import { session } from "./text-session.ts";

// A function of the inputs, what it gives, and its first few answers: the
// inputs, then what is left over.
const asks: { what: string; ask: string; inputs: string[]; gives: string; answers: string[] }[] = [
  { what: "a comparison, the number last", ask: "values of(as map([(k, 1), (2, 5)]))", inputs: ["k"], gives: "[1, 5]", answers: ["_ if k < 2"] },
  { what: "an equation", ask: "map size(m) + x", inputs: ["m", "x"], gives: "2", answers: ["_ and _ if map size(m) + x = 2"] },
  { what: "a call whose answer is known", ask: "set intersection(s, as set([4, 3]))", inputs: ["s"], gives: "as set([4])", answers: ["_ if set intersection(s, as set([3, 4])) = as set([4])"] },
  { what: "an answer of false", ask: "has key(merge maps(as map([(0, 2)]), m), 3)", inputs: ["m"], gives: "false", answers: ["_ if has key(merge maps(as map([(0, 2)]), m), 3) = false"] },
  { what: "letters for the unknowns in an answer", ask: "values of(m)", inputs: ["m"], gives: "[1, 2]", answers: ["map of([tuple(a, 1), tuple(b, 2)]) if a < b"] },
  { what: "no letter that is an input's name", ask: "if b = 7 then values of(m) else []", inputs: ["m", "b"], gives: "[1, 2]", answers: ["map of([tuple(a, 1), tuple(c, 2)]) and 7 if a < c"] },
  { what: "a short function written out", ask: "keep(range from(x, x), (v) => v > 1)", inputs: ["x"], gives: "[]", answers: ["_ if keep(range from(x, x), (v) => v > 1) = []"] },
  { what: "a part of an item", ask: "sum(values of(m))", inputs: ["m"], gives: "3", answers: ["map of([tuple(a, 3)])", "map of([a, b]) if a.second + b.second = 3"] },
];

const { s, fill } = session();
asks.forEach(({ ask, inputs, gives }, i) => {
  for (const [name, params, text] of [[`ask ${i}`, inputs, ask], [`gives ${i}`, [], gives]] as const) assert.doesNotMatch(fill(name, [...params], text), /^refused/);
});
const { code } = s, names = { ...LIBRARY.names, ...s.names }, info = infer(code, names);
const run = makeRunner(code, info, { print: () => {}, names }), def = (name: string) => code.defs.find((d) => names[d] === name)!;

asks.forEach(({ what, ask, gives, answers }, i) => test(`left over: ${what}: ${ask} = ${gives}`, () => {
  const [out] = run.call(run.value(def(`gives ${i}`))), until = Date.now() + 20_000;
  const ids = get(code, get(code, def(`ask ${i}`), "def").body!, "lambda").params;
  let n = 0;
  const found = searchBackwards(code, def(`ask ${i}`), { out }, names, () => ++n > 3_000 || Date.now() > until, info).answers;
  const said = found.slice(0, answers.length).map((a) => ids.map((p) => a.values[p].replace(/^_\d+$/, "_")).join(" and ") + (a.residual.length ? ` if ${a.residual.join("; ")}` : ""));
  assert.deepEqual(said, answers);
}));
