// Where a Float32 leaves compiled code for the runtime (C373a,
// FLOAT32-UNBOXED.md): the runtime calls given a value whose type holds a
// Float32. C373 makes a Float32 its number in compiled JavaScript, and each
// call here must take the number, or be given the value boxed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { loadProgram } from "../../ters/src/lang/load.ts";
import { infer } from "../../ters/src/lang/infer.ts";
import { representationsIn } from "../../ters/src/lang/represent.ts";
import { represented, type Program } from "../../ters/cli/represented.ts";
import { emitCoreJs, lowerCore } from "../src/core-js.ts";
import { execFileSync } from "node:child_process";
import { isFloat32, kids, type CoreIR, type LType, type SExpr, type SFunc } from "../src/scalar.ts";
// Whether a type holds a Float32: itself, a field, an item, an input or answer.
const has = (t: LType | null | undefined, seen = new Set<object>()): boolean => {
  if (!t || typeof t !== "object" || seen.has(t)) return false; seen.add(t);
  if (isFloat32(t)) return true;
  if ("fields" in t && "variant" in t) return t.fields.some((f) => has(f.t, seen));
  if ("cases" in t) return t.cases.some((c) => c.fields.some((f) => has(f.t, seen)));
  if ("item" in t) return has(t.item, seen);
  if ("keyT" in t) return has(t.keyT, seen) || has(t.value, seen);
  if ("result" in t) return t.params.some((p) => has(p, seen)) || has(t.result, seen);
  return false;
};

// The runtime calls given a Float32 anywhere in an argument's type, by name
// (a cell's deep path left out).
function irOf(at: string): CoreIR {
  const p = loadProgram(at), names = p.pres.names, main = p.own.defs.find((d) => names[d] === "main")!;
  const info = infer(p.code, names, undefined, p.options);
  const given: Program = { title: at, code: p.code, own: p.own.defs, names, info, reps: representationsIn(p.code, info, names, p.own.defs), options: p.options };
  const r = represented(given, main, true);
  return lowerCore(r.code, r.info, r.names, [main]);
}
function into(at: string): string[] {
  const ir = irOf(at);
  const typeOf = (e: SExpr, f: SFunc): LType | null => {
    switch (e.k) {
      case "local": return f.locals[e.i] ?? null;
      case "cap": return ir.shapes[e.shape].caps[e.i];
      case "field": return e.t.cases[e.c].fields[e.i].t;
      case "get": return e.t.fields[e.i].t;
      case "make": case "new": case "list": return e.t;
      case "let": return typeOf(e.body, f);
      case "call": return ir.funcs[e.fn].result;
      case "rt": return e.host?.t ?? null;
      default: return null;
    }
  };
  const out = new Set<string>();
  for (const f of ir.funcs) {
    const walk = (e: SExpr): void => {
      // (A record's parts given back in the module's registers stay in
      // compiled code: call-parts.ts.)
      if (e.k === "rt" && !e.fn.startsWith("parts.") && e.args.some((a) => has(typeOf(a, f)))) out.add(e.fn.replace(/:deep:.*$/, ":deep"));
      kids(e).forEach(walk);
    };
    walk(f.body);
  }
  return [...out].sort();
}

const at = (p: string) => fileURLToPath(new URL(p, import.meta.url));
test("where a Float32 meets the runtime: rain's cells, its frame's draw and its slide's map (C373a)", () => {
  const rain = ["host:builtin.cells.cell:deep", "host:builtin.cells.write:deep", "host:builtin.frame.draw", "map.worth"];
  assert.deepEqual(into(at("../../ters/examples/rain-page")), rain);
  assert.deepEqual(into(at("../gaps/rain")), rain);
});
test("where a Float32 meets the runtime: arrays of them, and mnist's cells (C373a)", () => {
  assert.deepEqual(into(at("../../ters/examples/sparks")), ["array.cget0.a1", "array.cget1.a1", "array.cget2.a1", "array.cget3.a1", "array.clength.a1", "array.cset0_1_2_3.a1", "array.get.a1", "array.length.a1", "array.pushFrontOwned.a1"]);
  // (array.push.a0: the generic `filled`, which nothing calls once its
  // copies take their closures' captures, C398, no longer written in place.)
  // (array.first, get, pushFrontOwned and rest: the drawing pad's lists of
  // Float32s, its ten scores and the drawing as the network reads it.)
  assert.deepEqual(into(at("../../ters/examples/mnist-page")), ["array.at.a0", "array.first.a0", "array.get.a0", "array.length.a0", "array.of.a0", "array.push.a0", "array.pushFrontOwned.a0", "array.pushOwned.a0", "array.rest.a0", "array.slice.a0", "host:builtin.cells.cell", "host:builtin.cells.write"]);
});

// A record class with a number field (C374): V8 holds a field as its first
// value was, so drops made with a whole 0 and then one with a fraction
// retired the drop's hidden class, and every drop made before migrated
// when the first frame packed it (rain at 2,000,000 drops: 30 ms became
// 800 to 1,200). Each such class is made once with fractions where it is
// defined, that record kept, so a later record with a 0 shares its hidden
// class with one with a fraction, a collection between them too.
test("a drop's class starts its numbers as fractions, its first record kept (C374)", () => {
  const { head } = emitCoreJs(irOf(at("../gaps/rain")));
  const drop = head.find((h) => h.includes("this.f4 = x4;") && !h.includes("this.f5"));
  assert.ok(drop, "rain has a class of five fields");
  const c = /^class (\w+)/.exec(drop)![1];
  assert.ok(drop.includes(`${c}.$first = new ${c}(0.5, 0.5, 0.5, 0.5, undefined);`), drop);
  const same = execFileSync(process.execPath, ["--allow-natives-syntax", "--expose-gc", "-e", `${drop}
gc(); const a = new ${c}(0, 0, 0, 0, 1); gc(); const b = new ${c}(0.25, 0.5, 0.75, 1, 2);
console.log(%HaveSameMap(a, b));`], { encoding: "utf8" }).trim();
  assert.equal(same, "true");
});

// A class no record of which is written in place holds its numbers tagged
// (C407): made first with a text, so a number read from it where it leaves
// (pond's `food at`, a Patch's food from a table, given back by a call)
// is the box already made, not a new one each read (40% of pond's bytes).
// Its hidden class stays one for a whole 0 and a fraction alike.
test("a pond Patch's class holds its food tagged, one hidden class (C407)", () => {
  const { head } = emitCoreJs(irOf(at("../gaps/pond")));
  const patch = head.find((h) => /^class \w+ \{ constructor\(x0\) \{ this\.f0 = x0; \}/.test(h) && h.includes(".$first"));
  assert.ok(patch, head.filter((h) => h.startsWith("class")).join("\n"));
  const c = /^class (\w+)/.exec(patch)![1];
  assert.ok(patch.includes(`${c}.$first = new ${c}("");`), patch);
  const same = execFileSync(process.execPath, ["--allow-natives-syntax", "--expose-gc", "-e", `${patch}
gc(); const a = new ${c}(0); gc(); const b = new ${c}(0.25);
console.log(%HaveSameMap(a, b));`], { encoding: "utf8" }).trim();
  assert.equal(same, "true");
});
