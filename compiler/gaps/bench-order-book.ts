// order-book on every target, timed as a process on one core against the C
// and the JavaScript by hand (order-book.ideal.c, .js) and Blood's engine
// sent the same messages. Every output is checked against the C's.
// Run: BLOOD_BENCHMARKS=<clone> node gaps/bench-order-book.ts [messages, 200000] [runs, 5]
// Needs `blood` on the PATH and the clone for its row, else it's left out.

import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const n = process.argv[2] ?? "200000", runs = Number(process.argv[3] ?? 5), clone = process.env.BLOOD_BENCHMARKS;
const dir = mkdtempSync(join(tmpdir(), "order-book-")), here = import.meta.dirname, at = (name: string) => join(dir, name), node = process.execPath;
const ters = (command: string, to: string) => execFileSync(node, [join(here, "../../ters/cli/ters.ts"), command, join(here, "order-book"), "-o", at(to)], { stdio: "ignore" });
const byHand = join(here, "order-book.ideal.c");
execFileSync("cc", ["-O2", "-o", at("c"), byHand]);
ters("native", "ters");
ters("compile", "ters.mjs");
ters("wasi", "ters.wasm");
writeFileSync(at("run.mjs"), `import { readFileSync } from "node:fs";
import { WASI } from "node:wasi";
const w = new WASI({ version: "preview1", args: ["order-book", ...process.argv.slice(3)], returnOnExit: true });
w.start(new WebAssembly.Instance(await WebAssembly.compile(readFileSync(process.argv[2])), w.getImportObject()));
`);
const blood = !!clone && spawnSync("blood", ["--version"]).status === 0;
if (blood) {
  // Its engine as a library, laid out as its build.sh does. The reports go
  // to our ob_buf_push, so the one it is linked with need only be there.
  const from = join(clone, "benches/order-book");
  mkdirSync(at("b/s/pkg/lib"), { recursive: true });
  cpSync(join(from, "core"), at("b/s/core"), { recursive: true });
  cpSync(join(from, "blood"), at("b/s/pkg"), { recursive: true });
  writeFileSync(at("b/s/workspace.blood"), 'Workspace {\n    members: ["core", "pkg"]\n}\n');
  writeFileSync(at("b/none.c"), "void ob_buf_push(const void *r) { (void)r; }\n");
  execFileSync("cc", ["-shared", "-fPIC", "-o", at("b/libob_buf_sink.so"), at("b/none.c")]);
  cpSync(at("b/libob_buf_sink.so"), at("b/s/pkg/lib/libob_buf_sink.so"));
  execFileSync("blood", ["--db", at("b/db"), "build", "order_book", "--cdylib", "--release", "--emit-header", at("b/order_book.h"), "-o", at("b/liborder_book.so")], { cwd: at("b/s"), env: { ...process.env, BLOOD_CPU: "x86-64-v3" }, stdio: "ignore" });
  execFileSync("cc", ["-O2", "-DBLOOD", `-I${at("b")}`, "-o", at("blood"), byHand, `-L${at("b")}`, "-Wl,--no-as-needed", "-lorder_book", "-lob_buf_sink", `-Wl,-rpath,${at("b")}`]);
}
type Way = [name: string, command: string, args: string[]];
const ways: Way[] = [
  ["C by hand", at("c"), []], ...(blood ? [["Blood", at("blood"), []] as Way] : []), ["Ters native", at("ters"), []],
  ["JavaScript by hand", node, [join(here, "order-book.ideal.js")]], ["Ters in JavaScript", node, [at("ters.mjs")]],
  ["Ters in WebAssembly", node, ["--no-warnings", at("run.mjs"), at("ters.wasm")]],
];
const times = new Map(ways.map(([w]) => [w, [] as number[]]));
let want = "";
for (let r = 0; r < runs; r++) for (const [name, command, args] of ways) {
  const t = performance.now(), out = execFileSync(command, [...args, n], { encoding: "utf8", env: { ...process.env, TERS_WORKERS: "0" } });
  times.get(name)!.push(performance.now() - t);
  want ||= out;
  if (out !== want) throw new Error(`${name} prints ${out}, not ${want}`);
}
console.log(`${want}\n| ${n} messages | time |\n|---|---|`);
for (const [name, ts] of times) console.log(`| ${name} | ${(ts.sort((a, b) => a - b)[ts.length >> 1] / 1000).toFixed(3)} s |`);
