// How each program's time and memory grow with its input, natively, as
// compiled JavaScript and on WebAssembly (Node's WASI): work that grows
// faster than it should is slow only past the sizes the other tables use
// (kernels-nbody's shared arrays, I3020, and Sheet's rows, I3022, were).
// Each program runs at its size times 1, 4, 16, … until a run takes over
// SECONDS (1) or a limit is met (LIMIT seconds, 30; 6 GB), and the last three
// sizes give the power p: work as size^p, what the smallest of them took
// taken away first. Sizes are made so that the work as written grows by 4
// each time (a grid's side by 2), so p is 1, or about 1.1 where it sorts.
// A line is marked where a power is over 1.3, or 0.3 over another target's.
//
// Run: node compiler/gaps/growth.ts <folder for what is built> [program …]
// (from the repository's folder; a second run uses what was built before,
// so give a new folder after a change). TARGETS=native,compile,wasi.

import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { wasiImportsSource } from "../src/wasi-imports.ts";

type Files = Record<string, string | Uint8Array>;
interface Row { name: string; at: string; run: (k: number) => Promise<[string[], Files?]> }
const top = resolve(import.meta.dirname, "../.."), g = "compiler/gaps/", x = "ters/examples/";
const rows: Row[] = [];
const args = (name: string, size: (k: number) => number[], at = g + name.replace(/ .*/, "")) => rows.push({ name, at, run: async (k) => [size(k).map((n) => String(Math.round(n)))] });
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const file = (name: string, text: (m: any, k: number) => string, more: string[] = [], at = g + name.replace(/ .*/, "")) =>
  rows.push({ name, at, run: async (k) => [["in.txt", ...more], { "in.txt": text(await import(`./${name.replace(/ .*/, "")}.ts`), k) }] });
const side = Math.sqrt;

for (const [name, chapters, lines] of [["chapters", 50, 0], ["chapters lines", 0, 200]] as const)
  rows.push({ name, at: x + "chapters", run: async (k) => [["in.txt", "out"], { "in.txt": (await import("./chapters.ts")).book(chapters * k || 5, lines * k || undefined), "out/kept": "" }] });
file("crew", (m, k) => m.plan(200 * k));
file("crew workers", (m, k) => m.plan(1000, 4 * k));
file("depot", (m, k) => m.city(20 * k));
file("distances", (m, k) => m.texts(Math.round(12 * side(k)), 1, 0));
file("fit", (m, k) => m.measurements(200 * k));
file("larder", (m, k) => m.book(8 * k));
file("ledger", (m, k) => m.book(1000 * k), [], x + "ledger");
file("machine", (m, k) => m.sized("primes", 1000 * k));
file("machine collatz", (m, k) => m.sized("collatz", 25 * k));
file("marks", (m, k) => m.document(50 * k));
args("mini", (k) => [200 * k]);
args("pack", (k) => [200 * k]);
args("scan", (k) => [200 * k]);
args("strings", (k) => [2 * k]);
args("typeset", (k) => [200 * k, 300]);
args("bazaar", (k) => [5000 * k]);
rows.push({ name: "clinic", at: g + "clinic", run: async (k) => [[], { "clinic.txt": `hours ${20 * k}\n` }] });
file("notebook", (m, k) => m.notes(200 * k), [], x + "notebook");
file("notebook questions", (m, k) => m.notes(200, 100 * k), [], x + "notebook");
file("plotter pixels", (m, k) => m.scene(Math.round(64 * side(k)), 8), ["out.png"]);
file("plotter shapes", (m, k) => m.scene(64, 20 * k), ["out.png"]);
file("quorum clients", (m, k) => m.cluster(5 * k, 10), ["1"]);
file("quorum operations", (m, k) => m.cluster(5, 10 * k), ["1"]);
file("rebuild modules", (m, k) => m.project(50 * k, 5));
file("rebuild steps", (m, k) => m.project(50, 10 * k));
file("routes", (m, k) => m.country(100 * k), [], x + "routes");
file("sheet", (m, k) => m.sheetText(100 * k), [], x + "sheet");
file("trek", (m, k) => m.track(1000 * k));
for (const kind of ["text", "noise", "mixed"]) rows.push({ name: `satchel ${kind}`, at: g + "satchel", run: async (k) => [["pack", "out.zip", "in"], { in: (await import("./satchel.ts")).data(kind as "text", 10000 * k) }] });
rows.push({ name: "related-posts", at: g + "related-posts", run: async (k) => [["in.json", "out.json"], { "in.json": JSON.stringify((await import("./related-posts.ts")).posts(200 * k)) }] });
args("order-book", (k) => [2000 * k]);
args("kernels-nbody", (k) => [2000 * k]);
args("kernels-nbody-map", (k) => [1000 * k]);
args("kernels-spectral-norm", (k) => [50 * side(k)]);
args("kernels-mandelbrot", (k) => [100 * side(k)]);
args("kernels-binary-trees", (k) => [8 + Math.log2(k)]);
for (const [n, frames, many] of [["flock", 5, 100], ["hail", 5, 100], ["moths", 5, 100], ["pond", 5, 100]] as const) {
  args(`${n} frames`, (k) => [frames * k, many]);
  args(`${n} many`, (k) => [frames, many * k]);
}
args("glider", (k) => [50 * k]);
args("greenhouse frames", (k) => [10 * k, 2000]); // a night is 2,700 ticks
args("greenhouse many", (k) => [50, 20 * k]);

const [folder, ...only] = process.argv.slice(2);
if (!folder) throw new Error("give a folder for what is built");
const built = resolve(folder), targets = (process.env.TARGETS ?? "native,compile,wasi").split(",");
const enough = Number(process.env.SECONDS ?? 1), limit = Number(process.env.LIMIT ?? 30), MOST = 6e9, STEPS = 8;
mkdirSync(built, { recursive: true });
const host = join(built, "wasi-host.mjs");
writeFileSync(host, `import { readFileSync } from "node:fs"; import { WASI } from "node:wasi"; ${wasiImportsSource}
const w = new WASI({ version: "preview1", args: ["p", ...process.argv.slice(3)], preopens: { ".": "." }, returnOnExit: true });
process.exitCode = w.start(new WebAssembly.Instance(await WebAssembly.compile(readFileSync(process.argv[2])), wasiImports(w)));
`);

function build(at: string, target: string): string | null {
  const out = join(built, `${at.replace(/.*\//, "")}.${target === "native" ? "exe" : target === "wasi" ? "wasm" : "mjs"}`), failed = `${out}.failed`;
  if (existsSync(out)) return out;
  if (existsSync(failed)) return null;
  const r = spawnSync(process.execPath, [join(top, "ters/cli/ters.ts"), target, join(top, at), "-o", out], { env: { ...process.env, TERS_NO_KEPT_OUTPUT: "1" }, encoding: "utf8" });
  if (r.status) { writeFileSync(failed, r.stderr); return null; }
  return out;
}

// Seconds, and the most memory it held (Linux's own record of it, read
// while it runs), or why it didn't finish.
const timed = (cmd: string[], cwd: string) => new Promise<{ s: number; mb: number; why?: string }>((done) => {
  const from = process.hrtime.bigint(), c = spawn(cmd[0], cmd.slice(1), { cwd, stdio: ["ignore", "ignore", "pipe"] });
  let most = 0, why: string | undefined, err = "";
  c.stderr.setEncoding("utf8").on("data", (t) => { err += t; });
  const look = () => {
    try { most = Math.max(most, 1024 * Number(/VmHWM:\s+(\d+)/.exec(readFileSync(`/proc/${c.pid}/status`, "utf8"))?.[1] ?? 0)); } catch { /* ended */ }
    if (most > MOST) { why = "memory"; c.kill("SIGKILL"); }
  };
  const every = setInterval(look, 5), stop = setTimeout(() => { why = "late"; c.kill("SIGKILL"); }, limit * 1000);
  c.on("close", (code) => { clearInterval(every); clearTimeout(stop); done({ s: Number(process.hrtime.bigint() - from) / 1e9, mb: most / 1e6, why: why ?? (code && err.trim() ? `stopped: ${err.trim().split("\n").at(-1)?.slice(0, 120)}` : undefined) }); });
});

// size^p from three sizes, each 4 times the one before: (c − a) / (b − a)
// is 4^p + 1. Nothing where b is hardly more than a.
const power = ([a, b, c]: number[], least: number) => (c - a < least ? null : b - a <= 0 ? Infinity : Math.max(0, Math.log((c - a) / (b - a) - 1) / Math.log(4)));
const shown = (p: number | null) => (p === null ? "  - " : p === Infinity ? " inf" : p.toFixed(2).padStart(4));
const found: string[] = [];
for (const { name, at, run } of rows) {
  if (only.length && !only.includes(name.replace(/ .*/, "")) && !only.includes(name)) continue;
  const time: (number | null)[] = [], memory: (number | null)[] = [], said: string[] = [];
  for (const target of targets) {
    const out = build(at, target);
    if (!out) { said.push(`${target}: not built`); continue; }
    const got: { s: number; mb: number }[] = [];
    let end = "";
    for (let step = 0, k = 1; step < STEPS; step++, k *= 4) {
      const dir = mkdtempSync(join(tmpdir(), "growth-"));
      const [argv, files] = await run(k);
      for (const [f, t] of Object.entries(files ?? {})) { mkdirSync(dirname(join(dir, f)), { recursive: true }); writeFileSync(join(dir, f), t); }
      const cmd = [...(target === "native" ? [out] : target === "wasi" ? [process.execPath, "--no-warnings", host, out] : [process.execPath, out]), ...argv];
      let r = await timed(cmd, dir);
      if (!r.why && r.s < 5) { const again = await timed(cmd, dir); if (!again.why) r = { s: Math.min(r.s, again.s), mb: Math.min(r.mb, again.mb) }; }
      rmSync(dir, { recursive: true });
      if (r.why) { end = ` then ${r.why} at ${k}`; break; }
      got.push(r);
      if (r.s > enough && got.length >= 3) { end = ` at ${k}`; break; }
    }
    const last = got.slice(-3), t = last.length === 3 ? power(last.map((r) => r.s), 0.1) : null, m = last.length === 3 ? power(last.map((r) => r.mb), 30) : null;
    time.push(t); memory.push(m);
    said.push(`${target} time^${shown(t)} memory^${shown(m)}  ${last.map((r) => `${r.s.toFixed(2)}s/${Math.round(r.mb)}MB`).join(" ")}${end}`);
  }
  const odd = (ps: (number | null)[]) => { const known = ps.filter((p): p is number => p !== null); return known.some((p) => p > 1.3) || Math.max(...known) - Math.min(...known) > 0.3; };
  const mark = `${odd(time) ? " TIME" : ""}${odd(memory) ? " MEMORY" : ""}${said.some((l) => /then (memory|stopped)/.test(l)) ? " STOPPED" : ""}`;
  if (mark) found.push(name + mark);
  console.log(`${name}${mark}\n  ${said.join("\n  ")}`);
}
console.log(`\nmarked: ${found.join("; ") || "none"}`);
