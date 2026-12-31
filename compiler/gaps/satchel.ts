// satchel (GAPS.md round 31), a ZIP archiver that deflates and inflates, in
// three ways in one process: the evaluator, the module printed from the
// core IR (`ters compile`) and the hand-written ideal (satchel.ideal.js).
// Each gets the same arguments and a world whose files are in memory, and
// the comparison is what it printed, how it exited and the bytes it
// wrote. Used by bench-satchel.ts and test/satchel.test.ts.

import { join } from "node:path";
import { runProgram, type World } from "../../ters/src/lang/run.ts";
import { loadProgram } from "../../ters/src/lang/load.ts";
import { infer } from "../../ters/src/lang/infer.ts";
import { representationsIn } from "../../ters/src/lang/represent.ts";
import { represented } from "../../ters/cli/represented.ts";
import { coreMain, lowerCore } from "../src/core-js.ts";
import { satchel as ideal } from "./satchel.ideal.js";

export type Files = Record<string, Uint8Array>;
// `wrote`: each file written, by path, as hex.
export interface Run { out: string[]; err: string[]; code: number; wrote: Record<string, string> }
export type Way = (args: string[], files: Files) => Run;
export type Name = "evaluator" | "core" | "ideal";
export const folder = join(import.meta.dirname, "satchel");

function reader(files: Files) {
  return (p: string) => {
    if (!(p in files)) throw new Error(`no such file or folder: ${p}`);
    return files[p];
  };
}
const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");
const world = (files: Files, err: string[], wrote: Record<string, string>): World => ({
  error: (l) => err.push(l), log: (l) => err.push(l), input: () => "", readLine: () => null,
  readFile: () => { throw new Error("satchel reads no text"); }, readBytes: reader(files), writeFile: () => { throw new Error("satchel writes no text"); }, appendFile: () => { throw new Error("satchel writes no text"); },
  writeBytes: (p, b) => { wrote[p] = hex(b); },
  fileExists: (p) => p in files, listFolder: () => [],
});

// The program with its types stored the way `ters run` and `ters compile`
// choose (ters/cli/represented.ts), or as `held` holds them (by type id,
// a row's name: bench-regret.ts).
export function program(held?: ReadonlyMap<string, string>) {
  const p = loadProgram(folder);
  const info = infer(p.code, p.pres.names, undefined, p.options);
  if (info.errors.length) throw new Error(`satchel has errors: ${info.errors.map((e) => e.message).join("; ")}`);
  const own = p.own.defs;
  const main = own.find((d) => p.pres.names[d] === "main")!;
  const plain = { title: "satchel", code: p.code, own, names: p.pres.names, info, reps: representationsIn(p.code, info, p.pres.names, own), options: p.options, ...(held ? { held } : {}) };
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
      const code = ideal(args, { readBytes: reader(files), writeBytes: (q: string, b: Uint8Array) => { wrote[q] = hex(b); }, print: (s: string) => out.push(s), printError: (s: string) => err.push(s) });
      return { out, err, code, wrote };
    },
  };
}

// Made-up data of about `size` bytes: `text`, words that come again and
// again; `noise`, any bytes; `mixed`, stretches of both, of zeros and of
// one short pattern, so blocks of each kind are written.
export type Kind = "text" | "noise" | "mixed";
export function data(kind: Kind, size: number, seed = 1): Uint8Array {
  let r = seed;
  const rnd = (n: number) => (r = (r * 48271) % 2147483647) % n;
  const words = Array.from({ length: 400 }, () => Array.from({ length: 2 + rnd(8) }, () => "etaoinshrdlucmfwyp"[Math.min(rnd(18), rnd(18))]).join(""));
  const text = (n: number) => { let t = ""; while (t.length < n) t += words[Math.min(rnd(400), rnd(400))] + (rnd(9) ? " " : rnd(3) ? ", " : ".\n"); return Buffer.from(t.slice(0, n), "latin1"); };
  const noise = (n: number) => Buffer.from(Array.from({ length: n }, () => rnd(65536) >> 8));
  if (kind === "text") return new Uint8Array(text(size));
  if (kind === "noise") return new Uint8Array(noise(size));
  const parts: Buffer[] = [];
  for (let n = 0; n < size;) {
    const k = Math.min(size - n, 1 + rnd(Math.max(8, size >> 2)));
    parts.push([text, noise, (m: number) => Buffer.alloc(m), (m: number) => Buffer.from("abcab".repeat(Math.ceil(m / 5)).slice(0, m))][rnd(4)](k));
    n += k;
  }
  return new Uint8Array(Buffer.concat(parts));
}
