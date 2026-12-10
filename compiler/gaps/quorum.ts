// quorum (GAPS.md round 27), a replicated store whose clients read and
// write through quorums in a simulated world, in three ways in one process:
// the evaluator, the module printed from the core IR (`ters compile`) and
// the hand-written ideal (quorum.ideal.js).
// Each gets the same arguments and a world whose files are in memory, and
// the comparison is what it printed and how it exited. Used by
// bench-quorum.ts and test/quorum.test.ts.

import { join } from "node:path";
import { runProgram, type World } from "../../ters/src/lang/run.ts";
import { loadProgram } from "../../ters/src/lang/load.ts";
import { infer } from "../../ters/src/lang/infer.ts";
import { representationsIn } from "../../ters/src/lang/represent.ts";
import { represented } from "../../ters/cli/represented.ts";
import { coreMain, lowerCore } from "../src/core-js.ts";
import { quorum as ideal } from "./quorum.ideal.js";

export interface Run { out: string[]; err: string[]; code: number }
export type Way = (args: string[], files: Record<string, string>) => Run;
export type Name = "evaluator" | "core" | "ideal";
export const folder = join(import.meta.dirname, "quorum");

function reader(files: Record<string, string>) {
  return (p: string) => {
    if (!(p in files)) throw new Error(`no such file or folder: ${p}`);
    return files[p];
  };
}
const world = (files: Record<string, string>, err: string[]): World => ({
  error: (l) => err.push(l), log: (l) => err.push(l), input: () => "", readLine: () => null,
  readFile: reader(files), writeFile: () => { throw new Error("quorum writes no files"); }, appendFile: () => { throw new Error("quorum writes no files"); },
  fileExists: (p) => p in files, listFolder: () => [],
});

// The program with its types stored the way `ters run` and `ters compile`
// choose (ters/cli/represented.ts). `asDefined` keeps maps, sets and lists
// as they are defined.
export function program(asDefined = false) {
  const p = loadProgram(folder);
  const info = infer(p.code, p.pres.names, undefined, p.options);
  if (info.errors.length) throw new Error(`quorum has errors: ${info.errors.map((e) => e.message).join("; ")}`);
  const own = p.own.defs;
  const main = own.find((d) => p.pres.names[d] === "main")!;
  const plain = { title: "quorum", code: p.code, own, names: p.pres.names, info, reps: representationsIn(p.code, info, p.pres.names, own), options: p.options };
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

// A made-up cluster: five replicas (one far and lossy), quorums of three,
// and `clients` clients of `ops` ops each over twenty keys: about half
// reads, a third writes and the rest pauses.
export function cluster(clients: number, ops: number, seed = 1): string {
  let r = seed;
  const rnd = (n: number) => (r = (r * 48271) % 2147483647) % n;
  const out = ["# a made-up cluster", "replica a 4 0.01", "replica b 6 0.02", "replica c 9 0.02", "replica d 12 0.05", "replica e 30 0.15", "quorum 3 3", "timeout 60", "retries 2", "backoff 10"];
  for (let c = 0; c < clients; c++) {
    for (let k = 0; k < ops; k++) {
      const x = rnd(12), key = `k${rnd(20)}`;
      out.push(`op c${c} ` + (x < 6 ? `get ${key}` : x < 10 ? `put ${key} v${rnd(1000)}` : `pause ${5 + rnd(40)}`));
    }
  }
  return out.join("\n") + "\n";
}
