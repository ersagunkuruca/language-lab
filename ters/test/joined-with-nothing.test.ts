// Texts joined with nothing between, run backwards (I2056). join all(xs,
// ", ") backwards is the one list of parts that hold no ", ", and joined
// with "" that said the text whole was the only list, so a row of padded
// numbers had "No answer" for the numbers that printed it. Every way to cut
// the text is a list now, and what reads the list is asked of each part as
// it is cut.
import assert from "node:assert/strict";
import { test } from "node:test";
import { session } from "./text-session.ts";
import { infer } from "../src/lang/infer.ts";
import { LIBRARY } from "../src/lang/library.ts";
import { analyzer } from "../src/lang/modes.ts";
import { relate, showTerm } from "../src/lang/relate.ts";
import { get } from "../src/model.ts";

const { s, fill } = session();
const wrote = (name: string, params: string[], text: string) => assert.doesNotMatch(fill(name, params, text) ?? "", /^refused/, name);
// (only int: its input is an Int.)
wrote("only int", ["n"], "if n < 0 then n else n + first(remainder(0, 7), else 0)");
wrote("cell", ["n"], 'padded start(show(only int(n)), 6, " ")');
wrote("semi", ["n"], 'show(only int(n)) ++ ";"');
wrote("doubled", ["t"], "t ++ t");
wrote("row", ["xs"], '"workers" ++ join all(map(xs, cell), "")');
wrote("line", ["xs"], 'join all(map(xs, semi), "")');
wrote("twice", ["xs"], 'join all(map(xs, doubled), "")');
wrote("parts", ["xs"], 'join all(xs, "")');
wrote("commas", ["xs"], 'join all(xs, ", ")');
wrote("edge", ["a", "b"], 'show(only int(a)) ++ " " ++ show(only int(b))');
wrote("path", ["a", "b", "c", "d"], 'join all([edge(a, b), edge(c, d)], " ")');
wrote("three", ["a", "b", "c"], 'join all([a, b, c], " ")');
wrote("two", ["a", "b"], 'join all([a, b], "aa")');
const { code } = s, names = { ...LIBRARY.names, ...s.names }, info = infer(code, names), def = (n: string) => code.defs.find((d) => names[d] === n)!;
function back(name: string, out: string, most = 6, limit = 3000) {
  const q = def(name), ps = get(code, get(code, q, "def").body!, "lambda").params;
  let steps = 0, ended = true;
  const answers: string[] = [];
  for (const a of relate(code, q, { out }, { names, info, spend: () => (++steps < limit ? true : (ended = false)) })) {
    answers.push(ps.map((p) => showTerm(a.values[p])).join(" | ") + (a.residual.length ? ` where ${a.residual}` : ""));
    if (answers.length === most) { ended = false; break; }
  }
  return { answers, ended };
}

test("a row of padded numbers gives its numbers back, and only those", () => {
  assert.deepEqual(back("row", "workers     1     2     3    40"), { answers: ["[1, 2, 3, 40]"], ended: true });
  assert.deepEqual(back("row", "workers"), { answers: ["[]"], ended: true });
  for (const no of ["workers     1     x", "workers     1    2", "worker     1"]) assert.deepEqual(back("row", no), { answers: [], ended: true }, no);
});

test("a bad cut stops at once: twenty numbers take about a thousand steps", () => {
  const ns = Array.from({ length: 20 }, (_, i) => i + 1);
  assert.deepEqual(back("line", ns.map((n) => `${n};`).join("")), { answers: [`[${ns.join(", ")}]`], ended: true });
});

test("every list of parts is there: the text whole first, and those with empty parts last", () => {
  const all = back("parts", "ab", 7).answers;
  assert.deepEqual(all.slice(0, 2), ['["ab"]', '["a", "b"]']);
  for (const a of all) assert.equal((JSON.parse(a) as string[]).join(""), "ab", a);
  assert.equal(new Set(all).size, all.length);
  assert.ok(back("parts", "ab", 40).answers.includes('["", "a", "", "b"]'));
  assert.deepEqual(back("twice", "aabb", 2).answers, ['["a", "b"]', '["a", "b", ""]']);
});

test("the analysis says a text is cut in many ways, and a list joined with a separator still has one", () => {
  const an = analyzer(code, names), said = (n: string) => { const v = an.ofMode(def(n), ["out"])!; return [v.answers.many, v.ends]; };
  assert.deepEqual(said("parts"), [true, false]);
  assert.deepEqual(said("commas"), [false, true]);
  assert.deepEqual(back("commas", "a, b").answers, ['["a", "b"]']);
});

// A list whose length is known, joined with something its parts may hold
// (I2056): the bounce page's outline joins "M1 2L3 4"s with a space.
test("parts that hold the separator are found where their number is known", () => {
  assert.deepEqual(back("path", "1 2 3 4"), { answers: ["1 | 2 | 3 | 4"], ended: true });
  for (const no of ["1 2 3", "1 2 3 4 5", "1 2  3 4"]) assert.deepEqual(back("path", no), { answers: [], ended: true }, no);
  assert.deepEqual(back("three", "a b c d"), { answers: ['"a" | "b" | "c d"', '"a" | "b c" | "d"', '"a b" | "c" | "d"'], ended: true });
  assert.deepEqual(back("three", "a b c"), { answers: ['"a" | "b" | "c"'], ended: true });
  assert.deepEqual(back("three", "a b"), { answers: [], ended: true });
  // A separator that overlaps itself: "x" and "ab", or "xa" and "b".
  assert.deepEqual(back("two", "xaaab"), { answers: ['"x" | "ab"', '"xa" | "b"'], ended: true });
});
