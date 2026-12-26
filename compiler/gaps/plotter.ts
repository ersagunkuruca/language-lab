// plotter (GAPS.md round 30), filled outlines on Fixed numbers written as
// a PNG, in three ways in one process: the evaluator, the module printed
// from the core IR (`ters compile`) and the hand-written ideal
// (plotter.ideal.js).
// Each gets the same arguments and a world whose files are in memory, and
// the comparison is what it printed, how it exited and the bytes it
// wrote. Used by bench-plotter.ts and test/plotter.test.ts.

import { join } from "node:path";
import { runProgram, type World } from "../../ters/src/lang/run.ts";
import { loadProgram } from "../../ters/src/lang/load.ts";
import { infer } from "../../ters/src/lang/infer.ts";
import { representationsIn } from "../../ters/src/lang/represent.ts";
import { represented } from "../../ters/cli/represented.ts";
import { coreMain, lowerCore } from "../src/core-js.ts";
import { plotter as ideal } from "./plotter.ideal.js";

// `wrote`: each file written, by path, as hex.
export interface Run { out: string[]; err: string[]; code: number; wrote: Record<string, string> }
export type Way = (args: string[], files: Record<string, string>) => Run;
export type Name = "evaluator" | "core" | "ideal";
export const folder = join(import.meta.dirname, "plotter");

function reader(files: Record<string, string>) {
  return (p: string) => {
    if (!(p in files)) throw new Error(`no such file or folder: ${p}`);
    return files[p];
  };
}
const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");
const world = (files: Record<string, string>, err: string[], wrote: Record<string, string>): World => ({
  error: (l) => err.push(l), log: (l) => err.push(l), input: () => "", readLine: () => null,
  readFile: reader(files), writeFile: () => { throw new Error("plotter writes no text"); }, appendFile: () => { throw new Error("plotter writes no text"); },
  writeBytes: (p, b) => { wrote[p] = hex(b); },
  fileExists: (p) => p in files, listFolder: () => [],
});

// The program with its types stored the way `ters run` and `ters compile`
// choose (ters/cli/represented.ts), or as `held` holds them (by type id,
// a row's name: bench-regret.ts).
export function program(held?: ReadonlyMap<string, string>) {
  const p = loadProgram(folder);
  const info = infer(p.code, p.pres.names, undefined, p.options);
  if (info.errors.length) throw new Error(`plotter has errors: ${info.errors.map((e) => e.message).join("; ")}`);
  const own = p.own.defs;
  const main = own.find((d) => p.pres.names[d] === "main")!;
  const plain = { title: "plotter", code: p.code, own, names: p.pres.names, info, reps: representationsIn(p.code, info, p.pres.names, own), options: p.options, ...(held ? { held } : {}) };
  const r = represented(plain, main, true);
  return { code: r.code, info: r.info, names: r.names, main };
}

export async function ways(held?: ReadonlyMap<string, string>): Promise<Record<Name, Way>> {
  const p = program(held);
  const rt: { print: (s: string) => void; world?: World } = { print: () => {} };
  const fromCore = coreMain(lowerCore(p.code, p.info, p.names, [p.main]), "main", rt);
  return {
    evaluator: (args, files) => {
      const out: string[] = [], err: string[] = [], wrote: Record<string, string> = {};
      const code = runProgram(p.code, p.info, p.main, args, { print: (s) => out.push(s), names: p.names, world: world(files, err, wrote) });
      return { out, err, code, wrote };
    },
    core: (args, files) => {
      const out: string[] = [], err: string[] = [], wrote: Record<string, string> = {};
      rt.print = (s) => out.push(s);
      rt.world = world(files, err, wrote);
      return { out, err, code: fromCore(args), wrote };
    },
    ideal: (args, files) => {
      const out: string[] = [], err: string[] = [], wrote: Record<string, string> = {};
      const code = ideal(args, { readFile: reader(files), writeBytes: (q: string, b: Uint8Array) => { wrote[q] = hex(b); }, print: (s: string) => out.push(s), printError: (s: string) => err.push(s) });
      return { out, err, code, wrote };
    },
  };
}

// A made-up scene of `shapes` shapes on a canvas `width` × `height`
// (height three quarters of width): fills by both rules of lines, curves
// and several outlines, circles and rectangles, in colours some
// see-through, with corners on fractions of a pixel and some past the
// canvas's edges.
export function scene(width: number, shapes: number, seed = 1): string {
  let r = seed;
  const rnd = (n: number) => (r = (r * 48271) % 2147483647) % n;
  const height = Math.max(1, Math.floor(width * 3 / 4));
  // A coordinate in quarters of a pixel, from one pixel before 0 to one past the limit.
  const num = (limit: number) => { const v = rnd(limit * 4 + 8) - 4, q = Math.abs(v); return `${v < 0 ? "-" : ""}${Math.floor(q / 4)}${q % 4 ? "." + ["25", "5", "75"][q % 4 - 1] : ""}`; };
  const x = () => num(width), y = () => num(height);
  const out = [`# a made-up scene, seed ${seed}`, `size ${width} ${height}`, `background ${rnd(256)} ${rnd(256)} ${rnd(256)}`];
  const names = ["ink", "sky", "leaf", "rust", "sand", "plum"];
  for (const n of names) out.push(`colour ${n} ${rnd(256)} ${rnd(256)} ${rnd(256)} ${[255, 255, 200, 128, 60][rnd(5)]}`);
  for (let s = 0; s < shapes; s++) {
    const name = names[rnd(names.length)];
    switch (rnd(4)) {
      case 0: out.push(`circle ${name} ${x()} ${y()} ${1 + rnd(Math.max(2, width / 4))}.${rnd(10)}`); break;
      case 1: out.push(`rect ${name} ${x()} ${y()} ${1 + rnd(width / 2)} ${1 + rnd(height / 2)}`); break;
      default: {
        out.push(`fill ${name} ${rnd(2) ? "nonzero" : "evenodd"}`);
        for (let o = 0, no = 1 + rnd(2); o < no; o++) {
          out.push(`  move ${x()} ${y()}`);
          for (let k = 0, nk = 2 + rnd(5); k < nk; k++) out.push(rnd(2) ? `  line ${x()} ${y()}` : `  curve ${x()} ${y()} ${x()} ${y()}`);
          if (rnd(2)) out.push("  close");
        }
        out.push("end");
      }
    }
  }
  return out.join("\n") + "\n";
}
