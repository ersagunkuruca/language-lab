// Six edits of a body one after another, each recompile's JavaScript
// against a fresh compile's (C415): what an answer kept from an earlier
// edit says must not depend on the edits before it. One edit alone finds
// none of what these programs did.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { loadProgram } from "../../ters/src/lang/load.ts";
import { parentOf, type Code } from "../../ters/src/model.ts";
import { forgetKept } from "../../ters/src/kept.ts";
import { bodyEdited, compile, literalEdits } from "../../ters/bench/edits.ts";

const PROGRAMS: [string, string][] = [
  // A function nothing calls any more holds an expression a live one does.
  ["compiler/gaps/greenhouse", "who holds a value is said of each function's own"],
  // Whether its walks end, and that its divisions have an answer.
  ["compiler/gaps/typeset", "what is known to end or to have an answer stays known"],
  // Whether an operation of the library's has an answer.
  ["compiler/gaps/flock", "an answer doesn't come and go with a check made for something else"],
];

for (const [name, what] of PROGRAMS) test(`${name.split("/").pop()}, six edits in a row: ${what}`, () => {
  const p = loadProgram(join(import.meta.dirname, "../..", name)), main = p.named("main"), own = p.own.defs;
  const sites = literalEdits(p.code, own).filter((l) => parentOf(p.code, l));
  forgetKept();
  let code = p.code, last = compile(code, p.pres.names, p.options, main, own);
  const made: [Code, string][] = [];
  for (const at of [0.05, 0.2, 0.3, 0.45, 0.6, 0.8]) {
    const next = bodyEdited(code, sites[Math.floor(sites.length * at)], `z${at * 100}`);
    last = compile(next, p.pres.names, p.options, main, own, { code, info: last.info });
    made.push([next, last.text]);
    code = next;
  }
  made.forEach(([c, text], i) => { forgetKept(); assert.ok(text === compile(c, p.pres.names, p.options, main, own).text, `edit ${i + 1} prints something else than a fresh compile`); });
});
