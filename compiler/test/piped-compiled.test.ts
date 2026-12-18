// L421: piped (the prelude's pipeline over Send and Receive) and the
// steps of Send driven by hand, compiled to JavaScript, native C and
// WASI, print what the evaluator prints. Send and Receive are the
// program's where its code handles them (scalar.ts `libraryOwn`); piped's
// copy holds the items at the type an open number is made at (arith.ts
// closes an effect's own types); and compiled JavaScript works out a
// function before its inputs (core-js.ts: a rest resumed, then the
// producer run on).

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call } from "../../ters/mcp/server.ts";

const lab = join(import.meta.dirname, "../../ters/cli/ters.ts");
const env = { ...process.env, TERS_NO_KEPT_OUTPUT: "1" };
const total: [string, string[], string] = ["total", ["acc"], "match receive()\n  some(x) → (print(\"got \" ++ show(x)); total(acc + x))\n  none → acc"];
const prod = (a: string, b: string): [string, string[], string] => ["prod", [], `(print("sends 1"); send(${a}); print("sends 2"); send(${b}); print("producer done"))`];
const mid = (send: string): [string, string[], string] => ["mid", [], `match receive()\n  some(x) → (${send}; mid())\n  none → unit`];
const last = (use: string): [string, string[], string] => ["last", [], `match receive()\n  some(x) → (${use}; last())\n  none → unit`];
const steps = (a: string, b: string) => `sends 1\ngot ${a}\nsends 2\ngot ${b}\nproducer done\n`;
// [what each prints, its definitions, main]
const programs: [string, [string, string[], string][], string][] = [
  [`${steps("1", "2")}3\n`, [total, prod("1", "2")], "print(show(piped(prod, () ↦ total(0))))"],
  [`${steps("1.5", "2.25")}3.75\n`, [total, prod("1.5", "2.25")], "print(show(piped(prod, () ↦ total(0))))"],
  ["ab\n", [["total", ["acc"], "match receive()\n  some(x) → total(acc ++ x)\n  none → acc"], ["prod", [], "(send(\"a\"); send(\"b\"))"]], "print(piped(prod, () ↦ total(\"\")))"],
  // The steps of Send driven by hand.
  [`${steps("1", "2")}3\n`, [prod("1", "2"), ["drive", ["s", "acc"], "match s\n  send(x, rest) → (print(\"got \" ++ show(x)); drive(rest(unit), acc + x))\n  done(v) → acc"]], "print(show(drive(steps of Send(prod()), 0)))"],
  // piped written out on them: the rest resumed before the producer goes on.
  [`${steps("1", "2")}3\n`, [total, prod("1", "2"), ["step", ["rest", "s"], "match s\n  send(x, more) → rest(some(x))(more(unit))\n  done(v) → rest(none)(s)"],
    ["pp", ["pr"], "(handle total(0); receive(rest) → (s) ↦ step(rest, s); done(v) → (s) ↦ v)(steps of Send(pr()))"]], "print(show(pp(prod)))"],
  // A pipe inside a pipe: the middle stage receives from the inner one
  // and sends to the outer. The inner piped's row holds the outer's Send,
  // so it is a copy of its own whose receive's rest may take the rest; it
  // was lowered as the outer's, with no Send (JavaScript resumed a rest
  // twice, WebAssembly trapped, C aborted: GAPS round 29 MK4, I1403).
  ["10\n20\n", [mid("send(x * 10)"), last("print(show(x))")], "piped(() ↦ piped(() ↦ for each([1, 2], (x) ↦ send(x)), () ↦ mid()), () ↦ last())"],
  ["10!\n20!\n", [mid("send(show(x * 10) ++ \"!\")"), last("print(x)")], "piped(() ↦ piped(() ↦ for each([1, 2], (x) ↦ send(x)), () ↦ mid()), () ↦ last())"],
  // The middle stage sending once its input has ended: a handler's frame
  // comes off before the code's value goes on, so that send isn't the
  // ended producer's steps' (WebAssembly and C resumed the receive's rest
  // twice: marks' last block, I1403).
  ["10\n20\n99\n", [["mid", [], "match receive()\n  some(x) → (send(x * 10); mid())\n  none → send(99)"], last("print(show(x))")], "piped(() ↦ piped(() ↦ for each([1, 2], (x) ↦ send(x)), () ↦ mid()), () ↦ last())"],
];

const made = (defs: [string, string[], string][], main: string): string => {
  const dir = join(mkdtempSync(join(tmpdir(), "piped-")), "p");
  mkdirSync(dir);
  writeFileSync(join(dir, "code.json"), JSON.stringify({ nodes: {}, defs: [] }) + "\n");
  writeFileSync(join(dir, "names.default.json"), "{}\n");
  const ask = (name: string, args: Record<string, unknown>) => { const r = call(name, args); assert.ok(!r.error, r.text); };
  ask("open", { path: dir });
  for (const [n, ps] of defs) ask("define", { name: n, kind: "function", params: ps });
  for (const [n, , text] of defs) ask("replace", { at: n, find: "□", text });
  ask("define", { name: "main", kind: "function", params: [] });
  ask("replace", { at: "main", find: "□", text: main });
  return dir;
};

test("piped and the steps of Send print the same on the evaluator, JavaScript, native C and WASI (L421)", () => {
  for (const [want, defs, main] of programs) {
    const dir = made(defs, main);
    assert.equal(spawnSync(process.execPath, [lab, "run", dir, "--evaluator"], { encoding: "utf8", env }).stdout, want, main);
    const js = join(dir, "..", "p.mjs"), cj = spawnSync(process.execPath, [lab, "compile", dir, "-o", js], { encoding: "utf8", env });
    assert.equal(cj.status, 0, `${main}\n${cj.stderr}`);
    assert.equal(spawnSync(process.execPath, [js], { encoding: "utf8" }).stdout, want, `JavaScript: ${main}`);
    const nat = join(dir, "..", "nat"), cn = spawnSync(process.execPath, [lab, "native", dir, "-o", nat], { encoding: "utf8", env });
    assert.equal(cn.status, 0, `${main}\n${cn.stderr}`);
    assert.equal(spawnSync(nat, [], { encoding: "utf8" }).stdout, want, `native: ${main}`);
    const wasm = join(dir, "..", "p.wasm"), cw = spawnSync(process.execPath, [lab, "wasi", dir, "-o", wasm], { encoding: "utf8", env });
    assert.equal(cw.status, 0, `${main}\n${cw.stderr}`);
    const run = `import { WASI } from "node:wasi"; import { readFileSync } from "node:fs"; import { wasiImports } from ${JSON.stringify(join(import.meta.dirname, "../src/wasi-imports.ts"))}; const w = new WASI({ version: "preview1", args: ["p"], returnOnExit: true }); process.exitCode = w.start(new WebAssembly.Instance(new WebAssembly.Module(readFileSync(process.argv[1])), wasiImports(w)));`;
    assert.equal(spawnSync(process.execPath, ["--no-warnings", "--input-type=module", "-e", run, wasm], { encoding: "utf8" }).stdout, want, `WASI: ${main}`);
  }
});
