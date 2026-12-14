// distances (GAPS.md round 28), the edit distance of every pair of lines in a
// file added up, in three ways in one process: the evaluator, the module
// printed from the core IR (`ters compile`) and the hand-written ideal
// (distances.ideal.js). Each gets the same arguments and a world whose files
// are in memory. Used by bench-distances.ts and test/distances.test.ts; the other
// targets (wasm, native, the hand C and the GPU) run in bench-distances.ts.

import { join } from "node:path";
import { runProgram, type World } from "../../ters/src/lang/run.ts";
import { loadProgram } from "../../ters/src/lang/load.ts";
import { infer } from "../../ters/src/lang/infer.ts";
import { representationsIn } from "../../ters/src/lang/represent.ts";
import { represented } from "../../ters/cli/represented.ts";
import { coreMain, lowerCore } from "../src/core-js.ts";
import { distances as ideal } from "./distances.ideal.js";

export interface Run { out: string[]; err: string[]; code: number }
export type Way = (args: string[], files: Record<string, string>) => Run;
export type Name = "evaluator" | "core" | "ideal";
export const folder = join(import.meta.dirname, "distances");

function reader(files: Record<string, string>) {
  return (p: string) => {
    if (!(p in files)) throw new Error(`no such file or folder: ${p}`);
    return files[p];
  };
}
const world = (files: Record<string, string>, err: string[]): World => ({
  error: (l) => err.push(l), log: (l) => err.push(l), input: () => "", readLine: () => null,
  readFile: reader(files), writeFile: () => { throw new Error("distances writes no files"); }, appendFile: () => { throw new Error("distances writes no files"); },
  fileExists: (p) => p in files, listFolder: () => [],
});

// The program with its types stored the way `ters run` and `ters compile`
// choose (ters/cli/represented.ts).
export function program() {
  const p = loadProgram(folder);
  const info = infer(p.code, p.pres.names, undefined, p.options);
  if (info.errors.length) throw new Error(`distances has errors: ${info.errors.map((e) => e.message).join("; ")}`);
  const own = p.own.defs;
  const main = own.find((d) => p.pres.names[d] === "main")!;
  const plain = { title: "distances", code: p.code, own, names: p.pres.names, info, reps: representationsIn(p.code, info, p.pres.names, own), options: p.options };
  const r = represented(plain, main, true);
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
      const code = ideal(args, { readFile: reader(files), print: (s: string) => out.push(s) });
      return { out, err, code };
    },
  };
}

// Made-up texts shaped like the word list of the benchmark that prompted
// the round (bddicken/languages' levenshtein, an influence; its list isn't
// copied): mostly short lines of 3 to 100 letters, a few of 150 to 260,
// and `long` of 750, from `letters` lowercase letters. `copies` lines are
// copies of earlier ones with a few letters changed, so some pairs are
// close. Seeded, so every run makes the same file.
export function texts(count = 72, seed = 1, long = 9, letters = 26): string {
  let r = seed;
  const rnd = (n: number) => (r = (r * 48271) % 2147483647) % n;
  const word = (n: number) => Array.from({ length: n }, () => String.fromCharCode(97 + rnd(letters))).join("");
  const out: string[] = [];
  for (let k = 0; k < count; k++) {
    const n = k < long ? 750 : k < long + 4 ? 150 + rnd(110) : 3 + rnd(98);
    if (k % 6 === 5 && out.length) {
      const from = out[rnd(out.length)].split("");
      for (let e = rnd(4); e >= 0; e--) from[rnd(from.length)] = String.fromCharCode(97 + rnd(letters));
      out.push(from.join(""));
    } else out.push(word(n));
  }
  return out.join("\n") + "\n";
}
