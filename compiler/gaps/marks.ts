// marks (GAPS.md round 29), Markdown to HTML, in three ways in one process:
// the evaluator, the module printed from the core IR (`ters compile`) and
// the hand-written ideal (marks.ideal.js).
// Each gets the same arguments and a world whose files are in memory, and
// the comparison is what it printed and how it exited. Used by
// bench-marks.ts and test/marks.test.ts.

import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { MessageChannel, Worker, receiveMessageOnPort } from "node:worker_threads";
import { runProgram, type World } from "../../ters/src/lang/run.ts";
import { loadProgram } from "../../ters/src/lang/load.ts";
import { infer } from "../../ters/src/lang/infer.ts";
import { representationsIn } from "../../ters/src/lang/represent.ts";
import { represented } from "../../ters/cli/represented.ts";
import { coreMain, lowerCore } from "../src/core-js.ts";
import { marks as ideal } from "./marks.ideal.js";

export interface Run { out: string[]; err: string[]; code: number }
export type Way = (args: string[], files: Record<string, string>) => Run;
export type Name = "evaluator" | "core" | "ideal";
export const folder = join(import.meta.dirname, "marks");

function reader(files: Record<string, string>) {
  return (p: string) => {
    if (!(p in files)) throw new Error(`no such file or folder: ${p}`);
    return files[p];
  };
}
const world = (files: Record<string, string>, err: string[]): World => ({
  error: (l) => err.push(l), log: (l) => err.push(l), input: () => "", readLine: () => null,
  readFile: reader(files), writeFile: () => { throw new Error("marks writes no files"); }, appendFile: () => { throw new Error("marks writes no files"); },
  fileExists: (p) => p in files, listFolder: () => [],
});

// The program with its types stored the way `ters run` and `ters compile`
// choose (ters/cli/represented.ts).
export function program(dir = folder) {
  const p = loadProgram(dir);
  const info = infer(p.code, p.pres.names, undefined, p.options);
  if (info.errors.length) throw new Error(`marks has errors: ${info.errors.map((e) => e.message).join("; ")}`);
  const own = p.own.defs;
  const main = own.find((d) => p.pres.names[d] === "main")!;
  const plain = { title: "marks", code: p.code, own, names: p.pres.names, info, reps: representationsIn(p.code, info, p.pres.names, own), options: p.options };
  const r = represented(plain, main, true);
  return { code: r.code, info: r.info, names: r.names, main };
}

// The core way. Lowering marks overflows Node's default stack in the
// compiler (GAPS.md round 29 MK1), so unless `inHere` (with node's
// --stack-size raised) the core way lowers and runs on a worker with a
// 64 MB stack, and each run waits for the worker's answer (Atomics.wait),
// so a way stays a plain call. A run's time is taken on the worker.
// Every run calls the same module's functions, as a page runs main again:
// what one run keeps must not change what the next prints (GAPS.md round
// 29 MK2, I1401: the empty List Toc reverse filled in place was kept).
type Rt = { print: (s: string) => void; world?: World };
export function coreRun(fromCore: (args: string[]) => number, rt: Rt, args: string[], files: Record<string, string>): Run {
  const out: string[] = [], err: string[] = [];
  rt.print = (s) => out.push(s);
  rt.world = world(files, err);
  return { out, err, code: fromCore(args) };
}
export let coreMs = 0;
async function coreWay(inHere: boolean): Promise<Way> {
  if (inHere) {
    const p = program(), rt: Rt = { print: () => {} };
    const ir = lowerCore(p.code, p.info, p.names, [p.main]);
    const f = coreMain(ir, "main", rt);
    return (args, files) => { const t = performance.now(), r = coreRun(f, rt, args, files); coreMs = performance.now() - t; return r; };
  }
  const here = (f: string) => JSON.stringify(pathToFileURL(join(import.meta.dirname, f)).href);
  const src = `
    import { workerData } from "node:worker_threads";
    import { program, coreRun } from ${here("marks.ts")};
    import { coreMain, lowerCore } from ${here("../src/core-js.ts")};
    const { port, flag } = workerData, rt = { print: () => {} };
    const p = program();
    const ir = lowerCore(p.code, p.info, p.names, [p.main]);
    const f = coreMain(ir, "main", rt);
    port.on("message", ({ args, files }) => {
      let r;
      const t = performance.now();
      try { r = { run: coreRun(f, rt, args, files) }; } catch (e) { r = { error: String(e?.stack ?? e) }; }
      r.ms = performance.now() - t;
      port.postMessage(r);
      Atomics.store(flag, 0, 1);
      Atomics.notify(flag, 0);
    });
    port.postMessage("ready");`;
  const { port1, port2 } = new MessageChannel();
  const flag = new Int32Array(new SharedArrayBuffer(4));
  const w = new Worker(new URL("data:text/javascript," + encodeURIComponent(src)), { workerData: { port: port2, flag }, transferList: [port2], resourceLimits: { stackSizeMb: 64 } });
  await new Promise((resolve, reject) => { port1.once("message", resolve); w.once("error", reject); });
  w.unref(); port1.unref();
  return (args, files) => {
    Atomics.store(flag, 0, 0);
    port1.postMessage({ args, files });
    Atomics.wait(flag, 0, 0);
    const r = receiveMessageOnPort(port1)!.message as { run?: Run; error?: string; ms: number };
    coreMs = r.ms;
    if (r.error) throw new Error(r.error);
    return r.run!;
  };
}

export async function ways(inHere = false): Promise<Record<Name, Way>> {
  const p = program();
  const core = await coreWay(inHere);
  return {
    evaluator: (args, files) => {
      const out: string[] = [], err: string[] = [];
      const code = runProgram(p.code, p.info, p.main, args, { print: (s) => out.push(s), names: p.names, world: world(files, err) });
      return { out, err, code };
    },
    core,
    ideal: (args, files) => {
      const out: string[] = [], err: string[] = [];
      const code = ideal(args, { readFile: reader(files), print: (s: string) => out.push(s), printError: (s: string) => err.push(s) });
      return { out, err, code };
    },
  };
}

// A made-up document of `sections` sections: headings (some the same),
// paragraphs with every inline, lists, quotes, code (one left open at the
// end when `open`), rules, links by every form, footnotes, and definitions
// that are missing, used twice, defined twice or never used.
export function document(sections: number, seed = 1, open = false): string {
  let r = seed;
  const rnd = (n: number) => (r = (r * 48271) % 2147483647) % n;
  const pick = <T,>(xs: T[]) => xs[rnd(xs.length)];
  const words = ["river", "stone", "bridge", "mill", "path", "tide", "café", "lamp", "field", "north", "map", "ferry", "hill", "reed", "salt", "& co", "a<b", "\"quoted\""];
  const names = Array.from({ length: 8 }, (_, i) => `site${i}`);
  const notes = Array.from({ length: 6 }, (_, i) => `n${i}`);
  const phrase = (k: number) => Array.from({ length: k }, () => pick(words)).join(" ");
  const span = (): string => {
    switch (rnd(14)) {
      case 0: return `*${phrase(2)}*`;
      case 1: return `**${phrase(2)}**`;
      case 2: return `\`${phrase(2)} <x>\``;
      case 3: return `[${phrase(2)}](https://example.org/${pick(words)}?a=1&b=${rnd(9)})`;
      case 4: return `[${phrase(1)}][${pick(names).toUpperCase()}]`;
      case 5: return `[${pick(names)}][]`;
      case 6: return `[${pick(names)}]`;
      case 7: return `[^${pick(notes)}]`;
      case 8: return `[${phrase(1)}][missing${rnd(3)}]`;
      case 9: return `\\*${phrase(1)}\\*`;
      case 10: return `**${phrase(1)}`;
      case 11: return `[^gone${rnd(2)}]`;
      default: return phrase(1 + rnd(4));
    }
  };
  const sentence = () => Array.from({ length: 2 + rnd(5) }, span).join(" ") + ".";
  const out: string[] = [];
  for (let s = 0; s < sections; s++) {
    out.push(`${"#".repeat(1 + rnd(3))} ${pick(["Notes", "The *river* walk", "Tides & times", "Section " + rnd(sections), "Mill `road`"])}`, "");
    for (let b = 0, nb = 2 + rnd(5); b < nb; b++) {
      switch (rnd(8)) {
        case 0: case 1: case 2: for (let l = 0, nl = 1 + rnd(3); l < nl; l++) out.push(sentence()); break;
        case 3: for (let l = 0, nl = 1 + rnd(4); l < nl; l++) out.push("- " + sentence()); break;
        case 4: { const at = 1 + rnd(4); for (let l = 0, nl = 1 + rnd(4); l < nl; l++) out.push(`${at + l}. ${sentence()}`); break; }
        case 5: for (let l = 0, nl = 1 + rnd(3); l < nl; l++) out.push("> " + sentence()); break;
        case 6: out.push("```", ...Array.from({ length: 1 + rnd(4) }, () => `  ${phrase(3)} <${pick(words)}> [${pick(names)}]: x`), "```"); break;
        default: out.push("---"); break;
      }
      out.push("");
    }
  }
  for (const n of names) if (rnd(5) > 0) out.push(`[${n}]: https://example.org/${n}?q=${rnd(99)}&r=1`);
  for (const n of notes) if (rnd(5) > 0) out.push(`[^${n}]: ${sentence()}`);
  out.push(`[${pick(names)}]: https://example.org/again`, `[^${pick(notes)}]: again`);
  if (open) out.push("", "```", phrase(4));
  return out.join("\n") + "\n";
}
