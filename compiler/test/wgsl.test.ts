// The scalar profile printed as WGSL: what it looks like and what it
// refuses. Whether it gives the evaluator's numbers needs a GPU, so that's
// checked by gpu.ts in a browser (npm run gpu, run in CI).

import { test } from "node:test";
import assert from "node:assert/strict";
import { lowerScalar } from "../src/scalar.ts";
import { emitWgsl } from "../src/wgsl.ts";
import { zeroParts } from "../src/zero-parts.ts";
import { examples, load } from "../src/program.ts";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DIVERGE } from "../../ters/src/lang/types.ts";
import { makeRunner } from "../../ters/src/lang/run.ts";
import { area, corners, vectors, within } from "../src/fixtures.ts";
import { Lang } from "../../ters/src/lang/dsl.ts";
import { base, baseNames } from "../../ters/src/lang/load.ts";
import { infer } from "../../ters/src/lang/infer.ts";
import { B } from "../../ters/src/prelude.ts";
import { S } from "../../ters/src/lang/std.ts";
import { expandDerivatives, recordVariant } from "../../ters/src/lang/derive.ts";
import { merge, type Id, type NodeOf, type Call } from "../../ters/src/model.ts";

test("calculus: the same definitions the WASM printer takes, as f32 functions", () => {
  const p = load("calculus");
  const lowered = lowerScalar(p.code, p.info, p.pres.names, p.own.defs);
  const s = emitWgsl(lowered);
  assert.deepEqual(s.funcs.map((f) => f.name), lowered.funcs.map((f) => f.name));
  assert.match(s.wgsl, /fn cubic_0\(p0: f32\) -> f32 \{\n {2}return \(\(\(p0 \* p0\) \* p0\) - p0\) - 1\.0;\n\}/);
  assert.match(s.wgsl, /fn kink_\d+\(p0: f32\) -> f32 \{\n {2}if \(p0 < 0\.0\) \{\n {4}return -p0;/);
  // Names are WGSL identifiers: cubic′ is cubic_5.
  for (const f of s.funcs) assert.match(f.wgsl, /^[A-Za-z][A-Za-z0-9_]*$/);
  assert.match(why(s.refused, p.named("sinc")), /Choice/);
});

test("mandelbrot: a record of no parts (z = 0, both parts known 0) is a struct WGSL takes", () => {
  const p = load("mandelbrot"), colour = p.named("colour");
  const ir = lowerScalar(p.code, p.info, p.pres.names, [colour], { records: true, shader: true });
  const s = emitWgsl(zeroParts(ir, ir.funcs.flatMap((g, i) => (g.def === colour && !g.inner ? [i] : []))).ir, { frame: 2 });
  for (const w of [s.wgsl, s.framed!.wgsl]) assert.doesNotMatch(w, /struct \w+ \{\s*\}/);
  assert.match(s.wgsl, /struct \w+ \{\n {2}none: u32,\n\}/);
});

test("examples/shaders: red, green and blue, and everything they call, go to the GPU", () => {
  const p = load("shaders");
  const s = emitWgsl(lowerScalar(p.code, p.info, p.pres.names, p.own.defs));
  assert.deepEqual([...s.refused.keys()], []);
  for (const c of ["red", "green", "blue"]) assert.deepEqual(s.funcs.find((f) => f.name === c)?.params, ["f64", "f64", "f64"]);
});

test("examples/raymarch: the ray marcher goes to the GPU whole, normals and all", () => {
  const p = load("raymarch");
  // The source has no derivative code, and no code per axis: shade asks
  // unit(gradient((q) ↦ scene(q, time))(p)), and points are Vecs.
  assert.ok(!Object.values(p.pres.names).some((n) => n.includes("∂")), "no ∂ definitions in the source");
  const lowered = lowerScalar(p.code, p.info, p.pres.names, [p.named("colour")], { records: true });
  const s = emitWgsl(lowered);
  assert.deepEqual([...s.refused.keys()], []);
  const funcs = lowered.funcs.map((f) => f.name);
  for (const d of ["march", "shadow", "shade", "trace", "scene", "scale", "unit"]) assert.ok(funcs.includes(d), d);
  // march and shadow count their steps in an Int (L46b), so the checker
  // sees them end: each is a place to start, and so is everything over them.
  assert.deepEqual(s.funcs.map((f) => f.name).filter((n) => ["colour", "trace", "march", "shadow", "shade"].includes(n)), ["colour", "trace", "march", "shade", "shadow"]);
  // march and shadow call themselves last: loops, spending no budget, their
  // count an i32.
  for (const name of ["march", "shadow"]) {
    const body = s.wgsl.slice(s.wgsl.indexOf(`// ${name}\nfn `));
    const loop = body.slice(0, body.indexOf("\n}\n"));
    assert.match(loop, /loop \{[\s\S]*lab_iadd\(p\d, 1i\)[\s\S]*continue;/);
    assert.doesNotMatch(loop, /lab_fuel/);
  }
  // Colours and points are vectors, and the vectors module's operations
  // are the GPU's.
  assert.match(s.wgsl, /\/\/ Colour is a vec3f: red is \.x, green is \.y, blue is \.z\./);
  assert.match(s.wgsl, /fn march_\d+\(a0: vec3f, a1: vec3f, a2: f32, a3: f32, a4: i32\) -> f32/);
  assert.match(s.wgsl, /fn mix_\d+\(p0: vec3f, p1: vec3f, p2: f32\) -> vec3f \{\n {2}return mix\(p0, p1, p2\);/);
  assert.match(s.wgsl, /fn dot_\d+\(p0: vec3f, p1: vec3f\) -> f32 \{\n {2}return dot\(p0, p1\);/);
  assert.match(s.wgsl, /fn magnitude_\d+\(p0: vec3f\) -> f32 \{\n {2}return length\(p0\);/);
  // The one + on two points is the GPU's + on vec3f.
  assert.match(s.wgsl, /shade_\d+\(l\d+ \+ l\d+, p\d\)/);
  // The gradient's per-axis copies share what they have in common (C175):
  // each function works out sin(0.7 · time) once, not once per axis.
  for (const fn of s.wgsl.split(/\n(?=\/\/ )/)) assert.ok((fn.match(/sin\(0\.7 \* p\d\)/g) ?? []).length <= 1, fn.slice(0, 40));
  assert.ok((s.wgsl.match(/sin\(/g) ?? []).length < 12);
  // place of reads 3 of a motor's 16 parts: none is built (C175).
  assert.doesNotMatch(s.wgsl, /Pga_\d+\(/);
  // What depends on the time alone is worked out once a frame (C175):
  // the framed shader has no sine or cosine left per pixel, and reads them
  // from the frame's uniform, which `values` fills for a time.
  const framed = emitWgsl(lowered, { frame: 2 }).framed!;
  assert.ok(framed.count > 0);
  assert.doesNotMatch(framed.wgsl, /\b(sin|cos)\(/);
  assert.match(framed.wgsl, /@group\(1\) @binding\(0\) var<uniform> lab_frame: LabFrame;/);
  assert.match(framed.wgsl, /struct LabFrame \{ v: array<vec4f, \d+> \}/);
  const at = framed.values(1.5);
  assert.equal(at.length, framed.count);
  assert.ok(at.every(Number.isFinite));
  assert.ok(at.some((v) => Math.abs(v - 0.15 * Math.sin(0.7 * 1.5)) < 1e-12), "0.15 · sin(0.7 · t) is one of them");
  assert.deepEqual((new Function("time", framed.js) as (t: number) => number[])(1.5), at, "js is values' body");
  assert.equal(emitWgsl(lowered).wgsl, s.wgsl, "without frame, the shader as it was");
  assert.match(s.wgsl, /fn smaller_\d+\(p0: f32, p1: f32\) -> f32 \{\n {2}return min\(p0, p1\);/);
  // And the normal is the gradient: close to central differences, away
  // from the blend's seams, both from the code the shader gets and from
  // the evaluator's own gradient, taken at run time.
  const k = new Lang(p.code);
  const normal = k.def("normal");
  k.define(normal, k.fn(["p", "time"], (pt, t) => k.call(k.call(S.gradient, k.fn(["q"], (q) => k.call(p.named("scene"), q, t))), pt)));
  const code = merge(p.code, k.code), names = { ...p.pres.names, ...k.names };
  const info = infer(code, names);
  assert.deepEqual(info.errors, []);
  const variant = (call: Id) => {
    const f = info.subst.zonk(info.typeOf.get((code.nodes[call] as Call).args[0])!);
    return f.t === "fn" && f.params[0].t === "con" ? recordVariant(code, f.params[0].id) : null;
  };
  const x = expandDerivatives(code, names, variant);
  assert.equal(x.expanded.length, 2, "shade's gradient and normal's");
  const xi = infer(x.code, x.names);
  assert.deepEqual(xi.errors, []);
  const expanded = makeRunner(x.code, xi, { print: () => {} }), src = makeRunner(code, info, { print: () => {} });
  const vecV = (code.nodes[(code.nodes[p.named("Vec")] as NodeOf<"def">).body!] as NodeOf<"typedef">).variants[0];
  const vec = (xs: number[]) => ({ tag: vecV, fields: xs });
  const first = (run: typeof src, f: Id, ...xs: unknown[]) => { for (const v of run.call(run.value(f), ...(xs as never[]))) return v; return undefined; };
  for (const [px, py, pz, t] of [[0.3, -0.75, -0.2, 1], [0.6, 0.2, 0.3, 2]]) {
    assert.equal(JSON.stringify(first(src, p.named("shade"), vec([px, py, pz]), t)), JSON.stringify(first(expanded, p.named("shade"), vec([px, py, pz]), t)));
  }
  const h = 1e-5;
  for (const [px, py, pz, t] of [[0.3, 0.1, -0.2, 1], [1.2, 0.4, 0.5, 2], [-0.5, -0.3, 0.9, 0], [0.1, 1.5, -1, 3]]) {
    const pt = [px, py, pz];
    const scene = (q: number[]) => first(src, p.named("scene"), vec(q), t) as number;
    for (const run of [src, expanded]) {
      const g = (first(run, normal, vec(pt), t) as { fields: number[] }).fields;
      ["x", "y", "z"].forEach((axis, i) => {
        const numeric = (scene(pt.map((v, j) => (j === i ? v + h : v))) - scene(pt.map((v, j) => (j === i ? v - h : v)))) / (2 * h);
        assert.ok(Math.abs(g[i] - numeric) < 1e-5, `∂scene/∂${axis} at ${pt}`);
      });
    }
  }
});

test("a call to itself as the last step is a loop; the GPU never sees recursion", () => {
  const a = area();
  const s = emitWgsl(lowerScalar(a.code, a.info, a.names, [a.integral]));
  const body = s.wgsl.slice(s.wgsl.indexOf("fn area_1"));
  const fn = body.slice(0, body.indexOf("\n}\n"));
  assert.match(fn, /var p0 = a0;[\s\S]*loop \{[\s\S]*continue;/);
  assert.equal(fn.split("area_1(").length, 2, "area_1 is named once, in its signature");
  // Every new value is computed before any parameter changes.
  assert.match(fn, /let t0 = p0 \+ p1;\n\s*let t1 = p2 - 1\.0;\n\s*let t2 = p3 \+ \(f_2\(p0\) \* p1\);\n\s*p0 = t0;/);
  assert.equal(s.refused.size, 0);
});

test("Diverge is refused outside a budget; under one, each round of the loop spends from it", () => {
  const a = area();
  const s = emitWgsl(lowerScalar(a.code, a.info, a.names, [a.area, a.integral]));
  assert.match(why(s.refused, a.area), /^may not finish \(its type has Diverge\): on a GPU that hangs the page, so run it under a budget/);
  // The loop is printed, for integral, but isn't a place to start.
  assert.deepEqual(s.funcs.map((f) => f.name), ["integral", "f"]);
  assert.match(s.wgsl, /var<private> lab_fuel: f32;/);
  const loop = s.wgsl.slice(s.wgsl.indexOf("fn area_1"));
  assert.match(loop, /loop \{\n {4}lab_fuel = lab_fuel - 1\.0;\n {4}if \(lab_fuel < 0\.0\) \{ return f32\(\); \}/);
  // The budget: the old count kept, a new one set, and the fallback if it ran out.
  assert.match(s.wgsl, /let t0 = lab_fuel;\n {2}lab_fuel = 2000000\.0;\n {2}var t1: f32;\n {2}t1 = area_1\(p0, p1, p2, 0\.0\);\n {2}if \(lab_fuel < 0\.0\) \{\n {4}t1 = -1\.0;\n {2}\}\n {2}lab_fuel = t0;\n {2}return t1;/);
});

test("a budget is first(() => with fuel(n, …), …) with n written down; nothing else made of them", () => {
  const k = new Lang();
  const spin = k.def("spin");
  k.define(spin, k.fn(["x"], (x) => k.if(k.call(S.less, x, k.lit(0)), x, k.call(spin, k.call(B.add, x, k.lit(1))))));
  const computed = k.def("computed budget");
  k.define(computed, k.fn(["x"], (x) => k.call(S.first, k.thunk(() => k.call(S.fuel, x, k.thunk(() => k.call(spin, x)))), k.thunk(() => x))));
  const huge = k.def("huge budget");
  k.define(huge, k.fn(["x"], (x) => within(k, 1e9, () => k.call(spin, x), () => x)));
  const bare = k.def("first alone");
  k.define(bare, k.fn(["x"], (x) => k.call(S.first, k.thunk(() => k.call(spin, x)), k.thunk(() => x))));
  const ok = k.def("fine");
  k.define(ok, k.fn(["x"], (x) => within(k, 0, () => k.call(spin, x), () => x)));
  const code = base(k.code), names = { ...baseNames(), ...k.names };
  const s = emitWgsl(lowerScalar(code, infer(code, names), names, [computed, huge, bare, ok]));
  assert.match(why(s.refused, computed), /a budget that isn't a number written down/);
  assert.match(why(s.refused, huge), /a budget of 1000000000/);
  // first alone doesn't handle Diverge, so spin's reaches the caller.
  assert.match(why(s.refused, bare), /^may not finish/);
  assert.deepEqual(s.funcs.map((f) => f.name), ["fine"]);
});

test("recursion that isn't a loop is refused with the reason, and so is what calls it", () => {
  const c = corners();
  const s = emitWgsl(lowerScalar(c.code, c.info, c.names, Object.values(c.defs)));
  const { fact, even, odd, twice, gcd, gcdOf, factOf, isEven } = c.defs;
  assert.match(why(s.refused, fact), /recursive in a way that isn't a loop/);
  assert.match(why(s.refused, even), /recursive/);
  assert.match(why(s.refused, odd), /recursive/);
  assert.match(why(s.refused, factOf), /^calls fact, which is recursive/);
  assert.match(why(s.refused, isEven), /^calls even, which is recursive/);
  // Outside a budget, the first reason is that it may not finish.
  assert.match(why(s.refused, twice), /^may not finish/);
  assert.match(why(s.refused, gcd), /^may not finish/);
  assert.ok(!s.refused.has(gcdOf));
  assert.ok(!/fact|even|odd/.test(s.wgsl), "nothing refused is printed");
});

test("an if inside an expression is a var set by an if statement; pow of a negative base is JavaScript's", () => {
  const c = corners();
  const s = emitWgsl(lowerScalar(c.code, c.info, c.names, Object.values(c.defs), { shader: true }));
  assert.match(s.wgsl, /var t0: f32;\n {2}if \(p0 < 0\.0\) \{\n {4}t0 = 0\.0;\n {2}\} else \{\n {4}let l1 = p0 \* p0;\n {4}t0 = l1 - p0;\n {2}\}\n {2}return 1\.0 \+ t0;/);
  assert.match(s.wgsl, /fn pick_\d+\(p0: bool, p1: f32\) -> f32/);
  // equal on Float64s is the evaluator's: exact (L197).
  assert.ok(s.wgsl.includes("-> bool {\n  return (p0 == p1) || (abs(p0 - p1) < 0.5);"), s.wgsl);
  // x³ of a variable is a product; of anything else, lab_pow.
  assert.match(s.wgsl, /return \(p0 \* p0 \* p0\) \+ lab_pow\(p0 - 2\.0, 3\.0\);/);
  assert.match(s.wgsl, /fn lab_pow/);
});

test("records are structs (or vectors): built by their case, read by fields or a one-arm match, carried by loops", () => {
  const v = vectors();
  const roots = Object.values(v.defs);
  const s = emitWgsl(lowerScalar(v.code, v.info, v.names, roots, { records: true }));
  // Two to four Float64s are a vector; anything else is a struct.
  assert.match(s.wgsl, /\/\/ Vec is a vec3f: x is \.x, y is \.y, z is \.z\./);
  assert.match(s.wgsl, /struct Ray_1 \{\n {2}origin: vec3f,\n {2}direction: vec3f,\n\}/);
  // A Tuple2, at Float64 and Float64.
  assert.match(s.wgsl, /\/\/ Tuple2 is a vec2f: first is \.x, second is \.y\./);
  // origin + t · direction, written field by field, is one vector expression.
  assert.match(s.wgsl, /let l3 = p0\.origin;\n {2}let l4 = p0\.direction;\n {2}return l3 \+ \(p1 \* l4\);/);
  assert.match(s.wgsl, /fn length_\d+\(p0: vec3f\) -> f32 \{\n {2}return length\(p0\);/);
  assert.match(s.wgsl, /fn unit_\d+\(p0: vec3f\) -> vec3f \{\n {2}return normalize\(p0\);/);
  assert.match(s.wgsl, /fn diagonal_\d+\(p0: f32\) -> vec3f \{\n {2}return vec3f\(p0\);/);
  // Parts that don't do the same thing stay parts.
  assert.match(s.wgsl, /fn walk_(\d+)\(a0: vec3f, a1: f32, a2: f32\) -> vec2f \{\n {2}var p0 = a0;[\s\S]*let t0 = vec3f\(p0\.x \+ p1, p0\.y, p0\.z \+ \(0\.5 \* p1\)\);/);
  // Under a budget whose fallback is a record too.
  assert.match(s.wgsl, /t\d+ = walk_\d+\(vec3f\(p0, 1\.0, 0\.0\), p1, 0\.0\);\n {2}if \(lab_fuel < 0\.0\) \{\n {4}t\d+ = vec2f\(0\.0, -1\.0\);\n {2}\}\n {2}lab_fuel = t\d+;\n {2}return t\d+\.y;/);
  // Linear maps are matrices (C30c): WGSL's matCxR takes columns, so the
  // shear's 0.5 · y in x is column 2's first entry; a move adds a vector.
  assert.match(s.wgsl, /fn shear_\d+\(p0: vec3f\) -> vec3f \{\n {2}return mat3x3f\(1\.0, 0\.0, 0\.0, 0\.5, 1\.0, 0\.0, 0\.0, 0\.0, 1\.0\) \* p0;/);
  assert.match(s.wgsl, /fn lifted_shear_\d+\(p0: vec3f\) -> vec3f \{\n {2}return mat3x3f\(1\.0, 0\.0, 0\.0, 0\.0, 1\.0, 0\.0, 1\.0, 0\.0, 1\.0\) \* p0 \+ vec3f\(0\.0, 0\.0, 2\.0\);/);
  // The turn after the shear is one matrix, cos and sin of 30° folded in,
  // and the vector it takes is built once.
  assert.match(s.wgsl, /fn turned_shear_\d+\(p0: f32, p1: f32, p2: f32\) -> vec3f \{\n {2}return mat3x3f\(0\.866\d*, 0\.49999\d*, 0\.0, \(-0\.0669\d*\), 1\.116\d*, 0\.0, 0\.0, 0\.0, 1\.0\) \* vec3f\(p0, p1, p2\);/);
  // A part that adds a Float64 input isn't one vector's parts times constants.
  const walkText = s.wgsl.slice(s.wgsl.indexOf("fn walk_"));
  assert.doesNotMatch(walkText.slice(0, walkText.indexOf("\n}\n")), /mat3x3f/);
  assert.match(why(s.refused, v.defs.sum), /List, which has 2 cases/);
  assert.match(why(s.refused, v.defs.orZero), /Optional, which has 2 cases/);
  // An input that can be anything is lowered at what each call passes:
  // one copy of twice ignoring takes a Float64 there, one a Vec.
  assert.match(s.wgsl, /fn twice_ignoring_\d+\(p0: f32, p1: f32\) -> f32/);
  assert.match(s.wgsl, /fn twice_ignoring_\d+\(p0: f32, p1: vec3f\) -> f32/);
  assert.ok(!s.refused.has(v.defs.numbers));
  assert.ok(!s.refused.has(v.defs.vecs));
  // Without records (what WebAssembly takes), they're refused as before.
  const plain = lowerScalar(v.code, v.info, v.names, roots);
  assert.match(why(plain.refused, v.defs.length), /other than Float64 or Bool/);
});

test("every example: what a shader can start from has no Diverge, and every loop under a budget spends from it", () => {
  for (const name of readdirSync(examples).filter((n) => existsSync(join(examples, n, "code.json")))) {
    const p = load(name);
    const lowered = lowerScalar(p.code, p.info, p.pres.names, p.own.defs, { records: true });
    const s = emitWgsl(lowered);
    // The lowered program: generated derivatives are in it.
    const info = lowered.info;
    for (const f of s.funcs) {
      const t = info.subst.zonk(info.typeOf.get(f.def)!);
      assert.ok(t.t === "fn" && !info.subst.resolveRow(t.eff).effs.includes(DIVERGE), `${name}: ${f.name} starts a shader and may not finish`);
    }
    for (const f of lowered.funcs) {
      // Something the checker couldn't see end may only be called under a budget,
      // and its WGSL takes one from it before anything else.
      if (info.divergent.has(f.def)) assert.ok(f.spends && f.budgeted, `${name}: ${f.name}`);
      if (!f.spends) continue;
      const at = s.wgsl.indexOf(`// ${f.name}\nfn `);
      if (at < 0) continue; // refused by the printer, with its reason
      const body = s.wgsl.slice(at, s.wgsl.indexOf("\n}\n", at));
      assert.match(body, /\{\n(?: {2}var p\d+ = a\d+;\n)*(?: {2}loop \{\n)? +lab_fuel = lab_fuel - 1\.0;/, `${name}: ${f.name} spends first`);
    }
  }
});

function why(refused: Map<string, string>, def: string): string {
  assert.ok(refused.has(def), `${def} is refused`);
  return refused.get(def)!;
}
