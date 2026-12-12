// simulated on native programs (C413): simulated(seed, action) runs the
// action on a virtual clock (now and wait read and move it, no real
// sleeping) and settles a together's waiting branches as the evaluator's
// simulated world does: each step is one seeded draw among the branches
// whose tickets are soonest, so ties fall the same way for the same seed,
// nested togethers included. Each program prints, as a native program
// and under Node's WASI, what the evaluator and JavaScript print. On
// WebAssembly the world is a frame on the module's handler stack, and
// together's steps run in its own functions (scalar.ts simBranches): five
// thousand of them don't grow the stack.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call } from "../../ters/mcp/server.ts";
import { wasiImportsSource } from "../src/wasi-imports.ts";

const lab = join(import.meta.dirname, "../../ters/cli/ters.ts");
const env = { ...process.env, TERS_NO_KEPT_OUTPUT: "1" };

const three = (s: number) => `print(show(simulated(${s}, () => together([() => slow("a", 10.0), () => slow("b", 10.0), () => slow("c", 10.0)]))))`;
const nested = (s: number) => `print(show(simulated(${s}, () => together([() => together([() => slow("a", 10.0), () => slow("b", 10.0)]), () => together([() => slow("c", 10.0)]), () => together([() => slow("d", 10.0), () => race([() => slow("e", 10.0), () => slow("f", 10.0)])])]))))`;
const programs: [string, string][] = [
  ["b\nc\na\n[\"a\", \"b\", \"c\"]\n", three(1)],
  ["c\na\nb\n[\"a\", \"b\", \"c\"]\n", three(4)],
  ["(10, 15)\n", "print(show(simulated(2, () => { wait(10.0); a = now(); t = start timer(5.0); await(t); (a, now()) })))"],
  ["a\n\"a\"\nx\nsome(\"x\")\n", "print(show(simulated(3, () => race([() => slow(\"a\", 10.0), () => slow(\"b\", 10.0)])))); print(show(simulated(3, () => within(10.0, () => slow(\"x\", 10.0)))))"],
  ["a\nc\nd\nb\ne\n[[\"a\", \"b\"], [\"c\"], [\"d\", \"e\"]]\n", nested(1)],
  // A world inside a real together, and one inside another's branch: a
  // together outside the world doesn't settle its waits.
  ["a\nb\nreal\n[[\"a\", \"b\"], [\"real\"]]\n", "print(show(together([() => simulated(3, () => together([() => slow(\"a\", 10.0), () => slow(\"b\", 10.0)])), () => [slow(\"real\", 1.0)]])))"],
  ["i1\ni2\no2\no1\n[[\"o1\"], [\"i1\", \"i2\"], [\"o2\"]]\n", "print(show(simulated(4, () => together([() => [slow(\"o1\", 10.0)], () => simulated(6, () => together([() => slow(\"i1\", 5.0), () => slow(\"i2\", 5.0)])), () => [slow(\"o2\", 10.0)]]))))"],
  ["[3000, 2000]\n0\n", "print(show(simulated(7, () => together([() => tick(3000, 1.0), () => tick(2000, 1.5)])))); print(show(simulated(7, () => now())))"],
  ["a\nc\nb\nd\ne\n[[\"a\", \"b\"], [\"c\"], [\"d\", \"e\"]]\n", nested(5)],
  // A branch race or within drops while it waits: on C its fiber's stack
  // (an mmap) was never given back, so 32,000 rounds or so ran out of
  // memory (I750).
  ["0\n", "print(show(simulated(1, () => drops(40000, 0))))"],
  // A timer ticket awaited in a branch counts from when it is made,
  // once (I509: the evaluator and JavaScript gave [30, 10]).
  ["[10, 5]\n", "print(show(simulated(3, () => together([() => { await(timer(10.0, 1)); now() }, () => { await(timer(5.0, 1)); now() }]))))"],
];

test("simulated on C and WebAssembly settles ties by the seed as the evaluator does (C413)", () => {
  for (const [want, text] of programs) {
    const dir = join(mkdtempSync(join(tmpdir(), "simulated-native-")), "p");
    mkdirSync(dir);
    writeFileSync(join(dir, "code.json"), JSON.stringify({ nodes: {}, defs: [] }) + "\n");
    writeFileSync(join(dir, "names.default.json"), "{}\n");
    const ask = (name: string, args: Record<string, unknown>) => { const r = call(name, args); assert.ok(!r.error, r.text); };
    ask("open", { path: dir });
    ask("define", { name: "slow", kind: "function", params: ["n", "ms"] });
    ask("replace", { at: "slow", find: "□", text: "{ t = start timer(ms); await(t); print(n); n }" });
    ask("define", { name: "tick", kind: "function", params: ["n", "ms"] });
    ask("replace", { at: "tick", find: "□", text: "if n = 0 then 0 else { t = start timer(ms); await(t); 1 + tick(n - 1, ms) }" });
    ask("define", { name: "drops", kind: "function", params: ["n", "acc"] });
    ask("replace", { at: "drops", find: "□", text: "if n = 0 then acc else { r = within(1.0, () => { t = start timer(5.0); await(t); 1 }); drops(n - 1, acc + first(value of(r), else 0)) }" });
    ask("define", { name: "main", kind: "function", params: [] });
    ask("replace", { at: "main", find: "□", text });
    const ev = spawnSync(process.execPath, [lab, "run", dir, "--evaluator"], { encoding: "utf8", env });
    assert.equal(ev.stdout, want, ev.stderr);
    const js = join(dir, "..", "p.mjs");
    const cj = spawnSync(process.execPath, [lab, "compile", dir, "-o", js], { encoding: "utf8", env });
    assert.equal(cj.status, 0, cj.stderr);
    assert.equal(spawnSync(process.execPath, [js], { encoding: "utf8" }).stdout, want, text);
    const wasm = join(dir, "..", "p.wasm");
    const made = spawnSync(process.execPath, [lab, "wasi", dir, "-o", wasm], { encoding: "utf8", env });
    assert.equal(made.status, 0, made.stderr);
    writeFileSync(join(dir, "..", "run.cjs"), `const { readFileSync } = require("node:fs"), { WASI } = require("node:wasi"); ${wasiImportsSource}
const w = new WASI({ version: "preview1", args: ["p"], returnOnExit: true });
process.exitCode = w.start(new WebAssembly.Instance(new WebAssembly.Module(readFileSync(${JSON.stringify(wasm)})), wasiImports(w)));
`);
    const r = spawnSync(process.execPath, [join(dir, "..", "run.cjs")], { encoding: "utf8" });
    assert.equal(r.stdout, want, `${text}\n${r.stderr}`);
    const nat = join(dir, "..", "nat");
    const cn = spawnSync(process.execPath, [lab, "native", dir, "-o", nat], { encoding: "utf8", env });
    if (cn.status !== 0 && /no C compiler|cc: not found/.test(cn.stderr)) continue;
    assert.equal(cn.status, 0, cn.stderr);
    assert.equal(spawnSync(nat, [], { encoding: "utf8" }).stdout, want, text);
  }
});
