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
import { get } from "../src/model.ts";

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
