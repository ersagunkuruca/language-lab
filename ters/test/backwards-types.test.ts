// Functions over an interface run backwards (I4014): break's touch time asks
// when a ball first touches something, and the something's type says how.
// Asked backwards it ran the version that knows no type, and the editor
// showed an operation's id: "4n64mafk… doesn't read as equations".
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { searchBackwards } from "../../editor/backSearch.ts";
import { infer } from "../src/lang/infer.ts";
import { loadProgram } from "../src/lang/load.ts";
import { parseValue } from "../src/lang/values.ts";
import { LIBRARY } from "../src/lang/library.ts";
import { relate, showTerm } from "../src/lang/relate.ts";
import { makeRunner, type Data } from "../src/lang/run.ts";
import { CONS, NIL, PAIR_V } from "../src/lang/std.ts";
import { get } from "../src/model.ts";
import { session } from "./text-session.ts";

const p = loadProgram(join(import.meta.dirname, "../examples/break-page")), { code } = p, names = p.pres.names;
const info = infer(code, names, undefined, p.options);
const O = "ball(0, vec(0.56, 0.57), vec(6, 0))", B = "ball(1, vec(1.68, 0.56), vec(0, 0))";

// Its answers, the inputs given by position and the result as "out".
function asked(name: string, given: Record<string, string>, enough: number) {
  const def = code.defs.find((d) => names[d] === name)!, { params } = get(code, get(code, def, "def").body!, "lambda");
  const known = Object.fromEntries(Object.entries(given).map(([k, text]) => {
    const v = parseValue(text, code, names);
    if ("error" in v) throw new Error(v.error);
    return [params[+k] ?? k, v.value];
  }));
  const until = Date.now() + 20_000;
  let n = 0;
  const { answers, error } = searchBackwards(code, def, known, names, () => ++n > enough || Date.now() > until, info);
  assert.equal(error, undefined);
  return answers.map((a) => ({ of: params.map((x) => a.values[x]), left: a.residual }));
}

test("a function over an interface runs backwards at the types of what is given", () => {
  const found = asked("touch time", { 1: B, out: "0.177675" }, 400);
  assert.ok(found.length);
  // What isn't given is of each type the program uses it at.
  assert.match(found[0].of[0], /^\{?"?ball\(/);
  assert.doesNotMatch(JSON.stringify(found), /[0-9a-z]{26}/);
});

test("with every input given it gives the result, as run forwards", () => {
  const def = code.defs.find((d) => names[d] === "touch time")!, { params } = get(code, get(code, def, "def").body!, "lambda");
  const known = Object.fromEntries([O, B].map((t, i) => [params[i], (parseValue(t, code, names) as { value: unknown }).value]));
  const { answers, error } = searchBackwards(code, def, known, names, () => false, info);
  assert.equal(error, undefined);
  assert.match(answers[0].values.out, /^0\.17767/);
});

// Bounce's pair time is of bodies in the plane or in space: given one in the
// plane it ran at plain numbers, where a vector is no number, and said that
// nothing gives the answer (I2060).
test("a function over a kind of number runs backwards at the kind given", () => {
  const p = loadProgram(join(import.meta.dirname, "../examples/bounce")), { code } = p, names = p.pres.names, info = infer(code, names, undefined, p.options);
  const ported = (name: string) => { const def = code.defs.find((d) => names[d] === name)!; return { def, params: get(code, get(code, def, "def").body!, "lambda").params }; };
  const bodies = makeRunner(code, info, { print: () => {}, names }).value(code.defs.find((d) => names[d] === "flat bodies")!);
  const body = (bodies as Data).fields[0];
  const back = (name: string, given: Record<number, unknown>, out: unknown, enough: number) => {
    const { def, params } = ported(name);
    let n = 0;
    return searchBackwards(code, def, { ...Object.fromEntries(Object.entries(given).map(([i, v]) => [params[+i], v])), out }, names, () => ++n > enough, info);
  };
  for (const other of [0, 1]) {
    const { answers, error } = back("pair time", { [other]: body, 2: 0.5 }, 0.5, 2000);
    assert.equal(error, undefined);
    assert.ok(answers.length && answers.every((a) => a.residual.length));
  }
  // The body itself is one: it never touches itself.
  assert.ok(back("pair time", { 0: body, 1: body, 2: 0.5 }, 0.5, 2000).answers.length);
  assert.equal(back("pair time", { 0: body, 1: body, 2: 0.5 }, 0.25, 2000).answers.length, 0);
  // Stopped is not "no answer".
  assert.ok(back("first impact", { 1: bodies, 2: 0.5 }, 0.5, 300).cut);
});

test("a function nothing uses at pairs or Float64s runs backwards at them", () => {
  const { s, fill } = session();
  fill("f", ["p", "q"], "p + q + q");
  fill("g", ["ps", "q"], "sum(ps) + q");
  const { code } = s, names = { ...LIBRARY.names, ...s.names }, info = infer(code, names);
  const asked = (name: string, known: unknown, out: unknown) => {
    const def = code.defs.find((d) => names[d] === name)!, [k, q] = get(code, get(code, def, "def").body!, "lambda").params;
    return [...relate(code, def, { [k]: known, out }, { names, info })].map((a) => [a.values[q], a.residual.length]);
  };
  const pair = (a: number, b: number) => ({ tag: PAIR_V, fields: [a, b] });
  assert.equal(showTerm(asked("f", pair(1.5, 2), pair(2, 4))[0][0] as never, names), "tuple(0.25, 1)");
  assert.equal(asked("f", 2, 8)[0][0], 3);
  assert.equal(asked("g", { tag: CONS, fields: [0.5, { tag: CONS, fields: [0.25, { tag: NIL, fields: [] }] }] }, 1)[0][0], 0.25);
});
