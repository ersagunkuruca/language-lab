// A map runs its function on the items in order, first to last, on every
// backend (C408). With the list chosen an array, `array map` folded from
// the back, so a function that acts (here asks for the next number) ran
// on the last item first: a#30 b#20 c#10 where the evaluator printed
// a#10 b#20 c#30. The map from the back still stands in where the
// function only computes, since there the order can't be seen.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call } from "../../ters/mcp/server.ts";
import { load } from "../src/program.ts";
import { represented } from "../../ters/cli/represented.ts";
import { representationsIn } from "../../ters/src/lang/represent.ts";
import { lowerCore } from "../src/core-js.ts";
import { kids, type SExpr } from "../src/scalar.ts";
import { PRELUDE_DEFS } from "../../ters/src/lang/prelude-ids.ts";

const lab = join(import.meta.dirname, "../../ters/cli/ters.ts");
const env = { ...process.env, TERS_NO_KEPT_OUTPUT: "1" };

// `drop` makes the list an array (the chooser's pick), as in the program
// this was found in.
const MAIN = '{ print(show(drop([1, 2], 1))); c = cell(0); print(join all((handle ids(["a", "b", "c"]); next() → { write(c, read(c) + 1); read(c) * 10 }), " ")) }';
const WANT = "[2]\na#10 b#20 c#30";

function program(): string {
  const dir = join(mkdtempSync(join(tmpdir(), "map-order-")), "p");
  mkdirSync(dir);
  writeFileSync(join(dir, "code.json"), JSON.stringify({ nodes: {}, defs: [] }) + "\n");
  writeFileSync(join(dir, "names.default.json"), "{}\n");
  const ask = (name: string, args: Record<string, unknown>) => { const r = call(name, args); assert.ok(!r.error, r.text); };
  ask("open", { path: dir });
  ask("define", { name: "Next", kind: "effect", first: "next() returns Int" });
  ask("define", { name: "ids", kind: "function", params: ["xs"] });
  ask("replace", { at: "ids", find: "□", text: 'map(xs, (x) => x ++ "#" ++ show(next()))' });
  ask("define", { name: "main", kind: "function", params: [] });
  ask("replace", { at: "main", find: "□", text: MAIN });
  return dir;
}

const ran = (r: ReturnType<typeof spawnSync>, what: string) => {
  assert.equal(r.status, 0, `${what}: ${String(r.stderr).slice(-800)}`);
  return String(r.stdout).trim();
};

test("a map that acts runs on the items in order: evaluator, JavaScript, native and WASI (C408)", () => {
  const dir = program();
  assert.equal(ran(spawnSync(process.execPath, [lab, "run", dir, "--evaluator"], { encoding: "utf8", env }), "evaluator"), WANT);
  const js = join(dir, "..", "p.mjs");
  ran(spawnSync(process.execPath, [lab, "compile", dir, "-o", js], { encoding: "utf8", env }), "compile");
  assert.equal(ran(spawnSync(process.execPath, [js], { encoding: "utf8", env }), "js"), WANT);
  const nat = join(dir, "..", "nat");
  ran(spawnSync(process.execPath, [lab, "native", dir, "-o", nat], { encoding: "utf8", env }), "native build");
  assert.equal(ran(spawnSync(nat, [], { encoding: "utf8" }), "native"), WANT);
  const wasm = join(dir, "..", "p.wasm");
  ran(spawnSync(process.execPath, [lab, "wasi", dir, "-o", wasm], { encoding: "utf8", env }), "wasi build");
  const w = spawnSync(process.execPath, ["--no-warnings", "--input-type=module", "-e", `import { WASI } from "node:wasi"; import { readFileSync } from "node:fs"; import { wasiImports } from ${JSON.stringify(join(import.meta.dirname, "../src/wasi-imports.ts"))}; const w = new WASI({ version: "preview1", args: ["p"], returnOnExit: true }); process.exitCode = w.start(new WebAssembly.Instance(new WebAssembly.Module(readFileSync(process.argv[1])), wasiImports(w)));`, wasm], { encoding: "utf8" });
  assert.equal(ran(w, "wasi"), WANT);
});

test("a map whose function only computes is still the map from the back, written in place (C408)", () => {
  const p = load("../../compiler/gaps/strings"), main = p.named("main");
  const r = represented({ title: "strings", code: p.code, own: p.own.defs, names: p.pres.names, info: p.info, reps: representationsIn(p.code, p.info, p.pres.names, p.own.defs), options: p.options }, main, true);
  const ir = lowerCore(r.code, r.info, r.names, [main]);
  const back = ir.funcs.filter((f) => f.def === PRELUDE_DEFS["array map"]);
  assert.ok(back.length > 0, ir.funcs.map((f) => f.name).join(", "));
  // (owned-arrays.ts: its push in front became a replace in place.)
  const rts = (e: SExpr): string[] => [...(e.k === "rt" ? [e.fn] : []), ...kids(e).flatMap(rts)];
  const ops = back.flatMap((f) => rts(f.body.k === "call" ? ir.funcs[f.body.fn].body : f.body));
  assert.ok(ops.some((op) => /^array\.replace(Owned|At)\./.test(op)), ops.join(", "));
});
