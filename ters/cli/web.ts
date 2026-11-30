// A page as one HTML file (WEB.md): `ters build-web` and editor/build.ts.

import { join } from "node:path";
import { existsSync, readFileSync, statSync } from "node:fs";
import type { Code, Id } from "../src/model.ts";
import { isCall, nodeValues, nodesOfKindIn } from "../src/model.ts";
import type { Names } from "../src/presentation.ts";
import type { Info } from "../src/lang/infer.ts";
import { carrying, pageShell, type SavedScripts } from "../src/lang/page.ts";
import { keptBytes } from "../src/lang/browser.ts";
import { HTML_V, IO, WORLD_OPS } from "../src/lang/std.ts";
import { corePageScript, coreSoundScript, hostOpsOf, lowerCore, scriptSolves } from "../../compiler/src/core-js.ts";

const here = import.meta.dirname;
const esbuild = () => import("esbuild").catch(() => { throw new Error("a page needs esbuild to bundle it (npm install in ters/)"); });

// With forward slashes, as on Windows too: the page's imports beside one
// are worked out by replacing its last part after a `/` (core-js.ts).
const at = (path: string) => JSON.stringify(join(here, path).replaceAll("\\", "/"));
// A page with sound (AUDIO.md, A2) also carries its program bundled for the
// audio thread (core-sound.ts), which runs main again there.
const hasSound = (code: Code) => nodesOfKindIn(code.nodes, "ref").some((n) => n.kind === "ref" && (n.target === HTML_V.listen || n.target === HTML_V.listenStereo));
// The recordings a page plays from files beside it (`recording("strum.wav")`):
// `ters build-web` copies them from the program's folder next to the page.
export function recordings(code: Code): string[] {
  const out = new Set<string>();
  for (const n of nodeValues(code.nodes)) {
    if (!isCall(n)) continue;
    const f = code.nodes[n.fn], a = code.nodes[n.args[0]];
    if (f?.kind === "ref" && f.target === HTML_V.recording && a?.kind === "lit" && typeof a.value === "string" && !/^[a-z]+:|^\/|\.\./i.test(a.value)) out.add(a.value);
  }
  return [...out];
}

// A page (WEB.md) printed from the core IR (C137c9, `ters build-web`),
// which WebAssembly and C print too, bundled by esbuild into one script
// inside one HTML file: core-page.ts draws it, and a page with sound
// plays (C137d4).
// `hosts`: the program's hosts/js.js, bundled in and asked (C137d5).
// `modules`: given, told the files the page's script holds code of (a
// test that the editor's model and the evaluator stay out).
export async function webCorePage(title: string, code: Code, info: Info, names: Names, main: Id, hosts?: string, modules?: string[], files?: Record<string, string>): Promise<string> {
  // Only what main reaches (C168).
  const lowered = lowerCore(code, info, names, [main]);
  const why = lowered.refused.get(main);
  if (why) throw new Error(`${names[main] ?? "main"} isn't compiled through the core IR: it ${why}`);
  const { build } = await esbuild();
  const asked = hosts ? { file: hosts, ops: hostOpsOf(code, names) } : undefined;
  const worklet = hasSound(code) ? await coreSoundWorklet(lowered, names[main] ?? "main", asked) : undefined;
  const script = corePageScript(lowered, names[main] ?? "main", JSON.parse(at("../../compiler/src/core-page.ts")), title, worklet, asked, true);
  const out = await build({
    stdin: { contents: script, resolveDir: here, sourcefile: "page.js", loader: "js" },
    bundle: true, platform: "browser", format: "iife", target: "es2022", minify: true, write: false, logLevel: "warning",
    plugins: carriesProgram(script) ? [] : [withoutSolver], metafile: !!modules,
  });
  if (modules) for (const o of Object.values(out.metafile!.outputs)) for (const [f, i] of Object.entries(o.inputs)) if (i.bytesInOutput) modules.push(f);
  return carrying(pageShell(title, out.outputFiles[0].text), files);
}

// The files a program reads by a name written in it, read file("bird.obj")
// (G11a): those in its folder are carried by its page, as the recordings
// it plays go beside it. Text as text, other bytes as the page's store
// keeps them.
const READS = new Set<Id>([IO.readFile, IO.readBytes, WORLD_OPS[IO.readFile], WORLD_OPS[IO.readFile].replace(/read file$/, "read bytes")]);
export function folderFiles(dir: string, code: Code): Record<string, string> {
  const out: Record<string, string> = {};
  for (const n of nodeValues(code.nodes)) {
    if (!isCall(n)) continue;
    const f = code.nodes[n.fn], a = code.nodes[n.args[0]];
    if (f?.kind !== "ref" || !READS.has(f.target) || a?.kind !== "lit" || typeof a.value !== "string" || /^[a-z]+:|^\/|\.\./i.test(a.value)) continue;
    const path = join(dir, a.value);
    if (!existsSync(path) || !statSync(path).isFile()) continue;
    const bytes = readFileSync(path);
    let text: string | null = null;
    try { text = new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { /* not text */ }
    out[a.value] = text !== null && !text.startsWith("\u0000") ? text : keptBytes(new Uint8Array(bytes));
  }
  return out;
}

// A page with sound's audio thread script from the core IR (C137d4),
// bundled the same way; with the program's
// hosts/js.js, which main asks again there (C137d10).
export async function coreSoundWorklet(lowered: ReturnType<typeof lowerCore>, name: string, hosts?: { file: string; ops: ReturnType<typeof hostOpsOf> }): Promise<string> {
  const { build } = await esbuild();
  const script = coreSoundScript(lowered, name, JSON.parse(at("../../compiler/src/core-sound.ts")), hosts);
  const out = await build({
    stdin: { contents: script, resolveDir: here, sourcefile: "worklet.js", loader: "js" },
    bundle: true, platform: "browser", format: "iife", target: "es2022", minify: true, write: false, logLevel: "warning",
    plugins: carriesProgram(script) ? [] : [withoutSolver],
  });
  return out.outputFiles[0].text;
}

// A printed page that solves nothing and looks inside no function
// (C149): the evaluator's solver, checker and library aren't run, though
// run.ts, which the page's cells and mount share, imports them. They are
// left out, each export a function saying so, so the page is about 75 KB,
// not 3.3 MB (the prelude's and trees' JSON, through arith.ts).
// (The same test as core-js.ts's codeFor, which carries the nodes then.)
const carriesProgram = scriptSolves;
const SOLVER = /[\\/]src[\\/]lang[\\/](arith|relate|solve|modes|directions|derive|pullback)\.ts$/;
// A prebuilt runtime has no script to leave out what it doesn't use, so
// its plain build leaves out core-solve.ts too, which it exports. It
// keeps plan-rt.js and core-floats.ts, which a page that solves nothing
// may run (a third build for those would put another runtime in the
// editor).
const SOLVER_RUNTIME = /([\\/]src[\\/]lang[\\/](arith|relate|solve|modes|directions|derive|pullback)|[\\/]compiler[\\/]src[\\/]core-solve)\.ts$/;
const withoutSolver = stubbing(SOLVER);
function stubbing(filter: RegExp) { return {
  name: "without the solver",
  setup(b: { onLoad(o: { filter: RegExp }, f: (a: { path: string }) => { contents: string; loader: "js" }): void }) {
    b.onLoad({ filter }, (a) => {
      const text = readFileSync(a.path, "utf8");
      const names = [...text.matchAll(/^export (?:function\*?|const|let|class) (\w+)/gm), ...[...text.matchAll(/^export \{([^}]*)\}/gm)].flatMap((m) => m[1].split(",").map((x) => [, x.trim().split(/\s+as\s+/).pop()!] as const))].map((m) => m[1]);
      return { contents: names.map((n) => `export function ${n}() { throw new Error("this page was made without the solver"); }`).join("\n"), loader: "js" };
    });
  },
}; }

// Pages printed from the core IR made without a bundler (C137d6): core-page.ts and
// the solver as one script that sets `$core` (page.ts corePageFile), and
// the audio thread's (page.ts coreWorkletFile).
// `plain`: without the solver, for a page that solves nothing (page.ts
// pageRuntime): 160 KB, not 750, the library's nodes and names left out.
export async function corePageRuntime(plain = false): Promise<string> { return prebuilt("../../compiler/src/core-page-runtime.ts", "$core", plain); }
export async function coreWorkletRuntime(plain = false): Promise<string> { return prebuilt("../../compiler/src/core-worklet-runtime.ts", "$core", plain); }
// Both builds of each, as page.ts's Runtime.
export async function corePageRuntimes(): Promise<{ solving: string; plain: string }> { return { solving: await corePageRuntime(), plain: await corePageRuntime(true) }; }
export async function coreWorkletRuntimes(): Promise<{ solving: string; plain: string }> { return { solving: await coreWorkletRuntime(), plain: await coreWorkletRuntime(true) }; }
async function prebuilt(entry: string, globalName: string, plain: boolean): Promise<string> {
  const { build } = await esbuild();
  const out = await build({
    entryPoints: [join(here, entry)],
    bundle: true, platform: "browser", format: "iife", globalName, target: "es2022", minify: true, write: false, logLevel: "warning",
    plugins: plain ? [stubbing(SOLVER_RUNTIME)] : [],
  });
  return out.outputFiles[0].text;
}

// A saved page's scripts (page.ts savedScripts) minified (C251d), as the
// site's build gives its examples' (editor/prebuild.ts); the editor has no
// esbuild to do it itself. Conjugate's 90 → 55 KB. Its title's and
// worklet's slots stay strings, which page.ts savedPageFile fills.
export async function minifiedScripts(s: SavedScripts): Promise<SavedScripts> {
  const { transform } = await esbuild();
  const min = async (js: string) => (await transform(js, { minify: true, target: "es2022" })).code;
  return s.sound === undefined ? { script: await min(s.script) } : { script: await min(s.script), sound: await min(s.sound) };
}
