// The examples through JavaScript printed from the core IR (C137c4,
// docs/design/targets/CORE-IR.md): every example whose main lowers to the
// core IR runs there and in the evaluator, with the same files and
// arguments in a world in memory, and must print, write to standard error,
// write files and exit the same. A sweep (T14): a slice per change, all of
// them with SWEEP=all. In a file of its own, apart from core-js.test.ts,
// whose other tests it took past its time limit on a loaded runner.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Runtime, World } from "../../ters/src/lang/run.ts";
import { makeRunner, runProgram } from "../../ters/src/lang/run.ts";
import { loadCoreJs, lowerCore, runCoreMain } from "../src/core-js.ts";
import { examples } from "../src/program.ts";
import { book as chaptersBook } from "../gaps/chapters.ts";
import { book as ledgerBook } from "../gaps/ledger.ts";
import { sweep } from "../../ters/test/helpers.ts";
import { sized } from "./sized-examples.ts";

// What an example is given: its arguments and the files they name.
const inputs: Record<string, () => [string[], Record<string, string>]> = {
  chapters: () => [["book.md", "out"], { "book.md": chaptersBook(3, 5) }],
  ledger: () => [["book.csv"], { "book.csv": ledgerBook(60, 6) }],
  notebook: () => [["notes.txt"], { "notes.txt": readFileSync(join(examples, "notebook/notes.txt"), "utf8") }],
  routes: () => [["roads.txt"], { "roads.txt": readFileSync(join(examples, "routes/roads.txt"), "utf8") }],
  wc: () => [["a.txt"], { "a.txt": "two words\nand three more\n" }],
  swarm: () => [["20", "10"], {}],
  // Their defaults are sized for compiled code (I202).
  "swarm-pool": () => [["20", "10"], {}],
  herd: () => [["20", "10"], {}],
  langford: () => [["7"], {}],
  "queens-first": () => [["8"], {}],
  tally: () => [["3000"], {}],
};

// A world in memory: files in a map, everything written collected.
function world(files: Record<string, string>): { rt: Runtime; out: { printed: string[]; errors: string[]; files: Record<string, string> } } {
  const out = { printed: [] as string[], errors: [] as string[], files: { ...files } };
  const w: Partial<World> = {
    error: (l) => out.errors.push(l), log: (l) => out.printed.push(l), input: () => "", readLine: () => null,
    readFile: (p) => { if (!(p in out.files)) throw new Error(`no such file: ${p}`); return out.files[p]; },
    writeFile: (p, t) => { out.files[p] = t; }, appendFile: (p, t) => { out.files[p] = (out.files[p] ?? "") + t; },
    fileExists: (p) => p in out.files, listFolder: () => Object.keys(out.files).sort(),
  };
  return { rt: { print: (s) => out.printed.push(s), world: w }, out };
}

test("the examples whose main lowers to the core IR say the same in JavaScript printed from it as in the evaluator (C137c4)", () => {
  const ran: string[] = [], refused: string[] = [];
  for (const name of sweep(readdirSync(examples, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort())) {
    const p = sized(name);
    const main = p.code.defs.find((d) => p.pres.names[d] === "main" && p.own.defs.includes(d));
    if (!main) continue;
    const l = lowerCore(p.code, p.info, p.pres.names, p.own.defs);
    if (l.refused.has(main)) { refused.push(`${name}: ${l.refused.get(main)}`); continue; }
    const mt = p.info.typeOf.get(main);
    if (mt && p.info.subst.zonk(mt).t !== "fn") {
      // A main that is a value (lockstep-text's Text): the same value.
      const fi = l.funcs.findIndex((g) => g.name === "main" && !g.inner && !g.budgeted);
      assert.deepEqual(loadCoreJs(l)[fi](), makeRunner(p.code, p.info, { print: () => {}, names: p.pres.names }).value(main), name);
      ran.push(name);
      continue;
    }
    const [args, files] = inputs[name]?.() ?? [[], {}];
    const want = world(files), got = world(files);
    const exit = runProgram(p.code, p.info, main, args, { ...want.rt, names: p.pres.names });
    assert.deepEqual([runCoreMain(l, "main", args, got.rt), got.out], [exit, want.out], name);
    ran.push(name);
  }
  console.log(`ran ${ran.join(", ")}`);
  assert.deepEqual(refused, [], "every example lowers since C137c24");
});
