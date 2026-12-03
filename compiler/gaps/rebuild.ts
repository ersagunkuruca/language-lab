// rebuild (GAPS.md round 26), an incremental build whose modules are Cells
// formulas, in three ways in one process: the evaluator, the module printed from the
// core IR (`ters compile`) and the hand-written ideal (rebuild.ideal.js).
// Each gets the same arguments and a world whose files are in memory, and
// the comparison is what it printed and how it exited. Used by
// bench-rebuild.ts and test/rebuild.test.ts.

import { join } from "node:path";
import { runProgram, type World } from "../../ters/src/lang/run.ts";
import { loadProgram } from "../../ters/src/lang/load.ts";
import { infer } from "../../ters/src/lang/infer.ts";
import { representationsIn } from "../../ters/src/lang/represent.ts";
import { represented } from "../../ters/cli/represented.ts";
import { coreMain, lowerCore } from "../src/core-js.ts";
import { rebuild as ideal } from "./rebuild.ideal.js";

export interface Run { out: string[]; err: string[]; code: number }
export type Way = (args: string[], files: Record<string, string>) => Run;
export type Name = "evaluator" | "core" | "ideal";
export const folder = join(import.meta.dirname, "rebuild");

function reader(files: Record<string, string>) {
  return (p: string) => {
    if (!(p in files)) throw new Error(`no such file or folder: ${p}`);
    return files[p];
  };
}
const world = (files: Record<string, string>, err: string[]): World => ({
  error: (l) => err.push(l), log: (l) => err.push(l), input: () => "", readLine: () => null,
  readFile: reader(files), writeFile: () => { throw new Error("rebuild writes no files"); }, appendFile: () => { throw new Error("rebuild writes no files"); },
  fileExists: (p) => p in files, listFolder: () => [],
});

// The program with its types stored the way `ters run` and `ters compile`
// choose (ters/cli/represented.ts). `asDefined` keeps maps, sets and lists
// as they are defined.
export function program(asDefined = false) {
  const p = loadProgram(folder);
  const info = infer(p.code, p.pres.names, undefined, p.options);
  if (info.errors.length) throw new Error(`rebuild has errors: ${info.errors.map((e) => e.message).join("; ")}`);
  const own = p.own.defs;
  const main = own.find((d) => p.pres.names[d] === "main")!;
  const plain = { title: "rebuild", code: p.code, own, names: p.pres.names, info, reps: representationsIn(p.code, info, p.pres.names, own), options: p.options };
  const r = asDefined ? plain : represented(plain, main, true);
  return { code: r.code, info: r.info, names: r.names, main };
}

export async function ways(): Promise<Record<Name, Way>> {
  const p = program();
  const rt: { print: (s: string) => void; world?: World } = { print: () => {} };
  const fromCore = coreMain(lowerCore(p.code, p.info, p.names, [p.main]), "main", rt);
  return {
    evaluator: (args, files) => {
      const out: string[] = [], err: string[] = [];
      const code = runProgram(p.code, p.info, p.main, args, { print: (s) => out.push(s), names: p.names, world: world(files, err) });
      return { out, err, code };
    },
    core: (args, files) => {
      const out: string[] = [], err: string[] = [];
      rt.print = (s) => out.push(s);
      rt.world = world(files, err);
      return { out, err, code: fromCore(args) };
    },
    ideal: (args, files) => {
      const out: string[] = [], err: string[] = [];
      const code = ideal(args, { readFile: reader(files), print: (s: string) => out.push(s), printError: (s: string) => err.push(s) });
      return { out, err, code };
    },
  };
}

// A made-up project: `modules` modules, each with a source of `size` words
// (about one in five public), importing one to three modules written
// before it, the last three modules targets, and `steps` steps of one
// edit each: most change a private word, one in four a public one.
export function project(modules: number, steps: number, size = 12, seed = 1): string {
  let r = seed;
  const rnd = (n: number) => (r = (r * 48271) % 2147483647) % n;
  const word = () => (rnd(5) === 0 ? "P" : "w") + rnd(50);
  const srcs: string[][] = [];
  const out = ["# a made-up project"];
  for (let i = 0; i < modules; i++) {
    srcs.push(Array.from({ length: size }, word));
    out.push(`source s${i} ${srcs[i].join(" ")}`);
  }
  for (let i = 0; i < modules; i++) {
    const imps = new Set<number>();
    if (i > 0) { const n = 1 + rnd(3); for (let j = 0; j < n; j++) imps.add(Math.max(0, i - 1 - rnd(Math.min(i, 20)))); }
    out.push(`module m${i} s${i}${[...imps].map((j) => ` m${j}`).join("")}`);
  }
  for (let i = Math.max(0, modules - 3); i < modules; i++) out.push(`target m${i}`);
  for (let k = 0; k < steps; k++) {
    const s = rnd(modules), ws = srcs[s].slice();
    ws[rnd(size)] = (rnd(4) === 0 ? "P" : "w") + rnd(50);
    srcs[s] = ws;
    out.push(`edit s${s} ${ws.join(" ")}`, "build");
  }
  return out.join("\n") + "\n";
}
