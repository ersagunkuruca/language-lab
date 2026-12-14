// The table in GAPS.md round 28: `node compiler/gaps/bench-distances.ts
// [count]` (72 texts by default, distances.ts `texts`). Every way works
// out the same sum of Levenshtein distances over every pair; a way whose
// line differs from the hand JavaScript's is marked.
//
// Ters, as `ters` builds it, each a process with its start-up:
// - js: `ters compile`, its pure map over the pairs shared out to worker
//   threads (TERS_WORKERS=0 for one thread);
// - wasm: `ters wasi`, under Node's WASI;
// - native: `ters native`, the pairs on its pool of threads
//   (TERS_WORKERS=0 for one).
// By hand (distances.ideal.c, .ideal.js), the best of RUNS (default 5)
// in-process times, start-up left out:
// - rows, diagonal, bits, threads: the C ways, `cc -O3 -march=native`;
// - js: two rows of Int32Arrays.
// GPU=1 also runs distances.ideal-gpu.js in headless Chromium. With no GPU
// that is WebGPU on SwiftShader, which runs on the CPU, so it checks the
// sum and says nothing of a GPU's time (CHROMIUM=/path/to/chrome on a
// machine with one).
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { texts } from "./distances.ts";

const count = Number(process.argv[2] ?? 72), runs = Number(process.env.RUNS ?? 5);
const here = import.meta.dirname, ters = join(here, "../../ters/cli/ters.ts"), prog = join(here, "distances");
const dir = mkdtempSync(join(tmpdir(), "distances-"));
const file = join(dir, "texts.txt");
writeFileSync(file, texts(count));

const run = (cmd: string, args: string[], env: Record<string, string> = {}) => {
  const t = performance.now();
  const r = spawnSync(cmd, args, { encoding: "utf8", env: { ...process.env, ...env }, cwd: dir, maxBuffer: 1 << 26 });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(" ")}: ${r.stderr}`);
  return { out: r.stdout.split("\n")[0], err: r.stderr, ms: performance.now() - t };
};
const build = (kind: string, out: string) => run("node", [ters, kind, prog, "-o", join(dir, out)]);
build("compile", "d.mjs"); build("native", "d-native"); build("wasi", "d.wasm");
writeFileSync(join(dir, "wasi.mjs"), `import { WASI } from "node:wasi"; import { readFileSync } from "node:fs";
const w = new WASI({ version: "preview1", args: ["distances", "texts.txt"], preopens: { ".": "." } });
const i = await WebAssembly.instantiate(await WebAssembly.compile(readFileSync("d.wasm")), w.getImportObject());
process.exitCode = w.start(i);`);
run("cc", ["-O3", "-march=native", join(here, "distances.ideal.c"), "-lpthread", "-o", join(dir, "ideal")]);

const rows: [string, string, number][] = [];
const add = (way: string, r: { out: string; ms: number }) => rows.push([way, r.out, r.ms]);
const best = (f: () => { out: string; ms: number }) => { let b = f(); for (let k = 1; k < runs; k++) { const r = f(); if (r.ms < b.ms) b = r; } return b; };
add("ters js (workers)", best(() => run("node", ["d.mjs", "texts.txt"])));
add("ters js (one thread)", best(() => run("node", ["d.mjs", "texts.txt"], { TERS_WORKERS: "0" })));
add("ters wasm (one thread)", best(() => run("node", ["--no-warnings", "wasi.mjs"])));
add("ters native (threads)", best(() => run(join(dir, "d-native"), ["texts.txt"])));
add("ters native (one thread)", best(() => run(join(dir, "d-native"), ["texts.txt"], { TERS_WORKERS: "0" })));
const { distances } = await import("./distances.ideal.js");
const text = readFileSync(file, "utf8");
add("hand js rows", best(() => { let out = ""; const t = performance.now(); distances(["t"], { readFile: () => text, print: (s: string) => { out ||= s; } }); return { out, ms: performance.now() - t }; }));
for (const way of ["rows", "diagonal", "bits", "threads"]) {
  const r = run(join(dir, "ideal"), [way, "texts.txt", String(runs)]);
  add(`hand c ${way}`, { out: r.out, ms: Number(/([\d.]+) ms/.exec(r.err)![1]) });
}
if (process.env.GPU) {
  const { chromium } = await import("../../ters/node_modules/playwright-core/index.mjs");
  const onGpu = !!process.env.CHROMIUM;
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM ?? "/opt/pw-browsers/chromium-1243/chrome-linux64/chrome",
    args: ["--no-sandbox", "--enable-unsafe-webgpu", ...(onGpu ? [] : ["--enable-features=Vulkan", "--use-vulkan=swiftshader", "--use-webgpu-adapter=swiftshader"])],
  });
  const page = await browser.newPage();
  await page.route("https://distances.test/", (r) => r.fulfill({ contentType: "text/html", body: "<!doctype html><title>distances</title>" }));
  await page.goto("https://distances.test/");
  const src = readFileSync(join(here, "distances.ideal-gpu.js"), "utf8").replace(/^export /gm, "");
  const lines = text.split("\n").filter((l) => l !== "");
  const r = await page.evaluate(async ({ src, lines, runs }) => {
    (0, eval)(src + ";globalThis.gpuDistances = gpuDistances;");
    const device = await (await (navigator as any).gpu.requestAdapter()).requestDevice();
    let b = { sum: 0, ms: Infinity };
    for (let k = 0; k < runs; k++) { const r = await (globalThis as any).gpuDistances(device, lines); if (r.ms < b.ms) b = r; }
    return b;
  }, { src, lines, runs: Math.min(runs, 3) });
  await browser.close();
  add(`hand gpu wavefront${onGpu ? "" : " (SwiftShader)"}`, { out: `texts: ${lines.length}, pairs: ${lines.length * (lines.length - 1) / 2}, total distance: ${r.sum}`, ms: r.ms });
}
const want = rows.find(([w]) => w === "hand js rows")![1];
console.log(want);
const c = rows.find(([w]) => w === "hand c rows")![2];
for (const [way, out, ms] of rows) console.log(`${way.padEnd(32)} ${ms.toFixed(1).padStart(9)} ms  ${(ms / c).toFixed(2).padStart(8)}x hand C rows${out === want ? "" : "  (prints differently: " + out + ")"}`);
