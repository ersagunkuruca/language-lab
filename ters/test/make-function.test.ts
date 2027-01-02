import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { root } from "../src/io.ts";
import { subtree, type NodeOf, isCall, type Call } from "../src/model.ts";
import { loadProgram } from "../src/lang/load.ts";
import { renderLet } from "../src/render/letseq.ts";
import { definitionFrom, infer, liftToDefinition, makeFunction, wholePart } from "../../editor/typed.ts";

// A group made into a function called where it was (BACKLOG E146): physics
// fall's drop = 0.5 · gravity · time · time, its three · grouped, becomes
// part = (gravity, time) => 0.5 · gravity · time · time, called with what
// came in; the same variable wired in twice is one input, and a literal
// stays in.
test("a group of one value out becomes a function called in its place", () => {
  const p = loadProgram(join(root, "examples", "physics"));
  const { code } = p, names = p.pres.names, fall = p.named("fall");
  const info = infer(code, names);
  const was = renderLet(code, p.pres, fall);
  const muls = subtree(code, fall).map((id) => code.nodes[id]).filter((n): n is Call => isCall(n) && names[(code.nodes[n.fn] as NodeOf<"ref">).target] === "multiply");
  const drop = muls.filter((m) => m.args.some((a) => muls.some((x) => x.id === a)) || muls.some((x) => x.args.includes(m.id)));
  assert.equal(drop.length, 3, was);
  const r = makeFunction(code, names, info, fall, drop.map((m) => m.id));
  assert.ok(r.ok, !r.ok ? r.reason : "");
  if (!r.ok) return;
  const text = renderLet(r.code, { ...p.pres, names: r.names }, fall);
  // fall writes 0.5 · gravity · (time · time), and the view keeps its brackets (I274).
  assert.match(text, /part = \(gravity, time\) => 0\.5 · gravity · \(time · time\)/);
  assert.match(text, /drop = part\(gravity, time\)/);
  assert.deepEqual(infer(r.code, r.names).errors, []);
});

// Several values out (BACKLOG E149, E165): HSI colour's r and g, grouped,
// leave part as one tuple (L128a), and each is read where it was by its
// place: no type of its own is made.
test("a group of several values out gives them back as a tuple", () => {
  const p = loadProgram(join(root, "examples", "mandelbrot"));
  const { code } = p, names = p.pres.names, hsi = p.named("hsi colour");
  const info = infer(code, names);
  const valueOf = (n: string) => {
    const l = subtree(code, hsi).map((id) => code.nodes[id]).find((x) => isCall(x) && code.nodes[x.fn]?.kind === "lambda" && (code.nodes[x.fn] as NodeOf<"lambda">).params.some((b) => names[b] === n)) as Call;
    return subtree(code, l.args[0]).filter((x) => isCall(code.nodes[x]));
  };
  const r = makeFunction(code, names, info, hsi, [...valueOf("r"), ...valueOf("g")]);
  assert.ok(r.ok, !r.ok ? r.reason : "");
  if (!r.ok) return;
  const text = renderLet(r.code, { ...p.pres, names: r.names }, hsi);
  assert.match(text, /part = \(saturation, hue\) => \(1 \+ 2 · saturation · cos\(6\.283185307179586 · \(hue − 0\)\), 1 \+ 2 · saturation · cos\(6\.283185307179586 · \(hue − 0\.3333333333333333\)\)\)/);
  assert.match(text, /results = part\(saturation, hue\)\n\s+r = first\(results\)\n\s+g = second\(results\)/);
  assert.equal(r.code.defs.length, code.defs.length);
  assert.deepEqual(infer(r.code, r.names).errors, []);
  // Its results are named for where the values went (L128b, E165b), so the
  // graph draws a port each and reads first(results) as .r.
  // Inside hsi colour: a library definition's lambda has results too since L225d.
  const lam = subtree(r.code, hsi).map((id) => r.code.nodes[id]).find((n): n is NodeOf<"lambda"> => n.kind === "lambda" && !!n.results?.length);
  assert.deepEqual(lam?.results?.map((b) => r.names[b]), ["r", "g"]);
});

// Make it a definition (BACKLOG E164): physics fall's drop, made a
// function, then that function lifted to a definition of its own in the
// side menu. It uses nothing from around it, so where it was is its name.
test("a group made a definition is in the side menu and called where it was", () => {
  const p = loadProgram(join(root, "examples", "physics"));
  const { code } = p, names = p.pres.names, fall = p.named("fall");
  const info = infer(code, names);
  const muls = subtree(code, fall).map((id) => code.nodes[id]).filter((n): n is Call => isCall(n) && names[(code.nodes[n.fn] as NodeOf<"ref">).target] === "multiply");
  const drop = muls.filter((m) => m.args.some((a) => muls.some((x) => x.id === a)) || muls.some((x) => x.args.includes(m.id)));
  const r = definitionFrom(code, names, info, fall, drop.map((m) => m.id));
  assert.ok(r.ok, !r.ok ? r.reason : "");
  if (!r.ok) return;
  assert.equal(r.code.defs.length, code.defs.length + 1);
  assert.equal(r.code.defs[r.code.defs.indexOf(fall) + 1], r.def);
  assert.equal(r.names[r.def!], "part");
  const text = renderLet(r.code, { ...p.pres, names: r.names }, fall);
  assert.match(text, /drop = part\(gravity, time\)/);
  assert.match(renderLet(r.code, { ...p.pres, names: r.names }, r.def!), /^part\(gravity, time\):/);
  assert.deepEqual(infer(r.code, r.names).errors, []);
});

// A function that uses a value from around it takes it as its first input
// (lambda lifting): a function inside a definition, (x) => x + k with k a
// variable of the definition, becomes k_x = (k, x) => x + k, and where it
// was, (x) => part(k, x).
test("a function using what's around it takes that first when lifted", () => {
  const p = loadProgram(join(root, "examples", "mandelbrot"));
  const { code } = p, names = p.pres.names;
  const info = infer(code, names);
  // Every function inside a definition that isn't the definition itself.
  let lifted = 0;
  for (const d of code.defs.filter((x) => code.nodes[x]?.kind === "def")) {
    const body = (code.nodes[d] as NodeOf<"def">).body;
    for (const l of subtree(code, d).filter((x) => x !== body && code.nodes[x].kind === "lambda")) {
      const r = liftToDefinition(code, names, info, d, l);
      if (!r.ok) continue;
      lifted++;
      assert.deepEqual(infer(r.code, r.names).errors, [], `${names[d]}: ${r.note}`);
    }
  }
  assert.ok(lifted > 0);
});

// A value given to a solve (BACKLOG I123): Relations' square roots gives y
// to a relation run backwards. Making a function of it threw "has no
// parent": a solve's given values weren't children to parentOf.
test("a value given to a solve can be made a function", () => {
  const p = loadProgram(join(root, "examples", "relations"));
  const { code } = p, names = p.pres.names, d = p.named("square roots");
  const info = infer(code, names);
  const y = subtree(code, d).find((id) => { const n = code.nodes[id]; return n.kind === "ref" && names[n.target] === "y"; })!;
  const r = makeFunction(code, names, info, d, [y]);
  assert.ok(r.ok, !r.ok ? r.reason : "");
  if (r.ok) assert.deepEqual(infer(r.code, r.names).errors, []);
});

// QA-2026-11-01b F9 (BACKLOG I131): fall's drift and the last · of drop,
// made a function. What comes in that isn't a variable is in1 and in2,
// counted among those only, and the text reads the results by name.
test("a function of drift and drop names its inputs and reads its results by name", async () => {
  const { renderBlocks } = await import("../src/lang/render.ts");
  const p = loadProgram(join(root, "examples", "physics"));
  const { code } = p, names = p.pres.names, fall = p.named("fall");
  const info = infer(code, names);
  const muls = subtree(code, fall).map((id) => code.nodes[id]).filter((n): n is Call => isCall(n) && names[(code.nodes[n.fn] as NodeOf<"ref">).target] === "multiply");
  const drift = muls.find((m) => m.args.some((a) => names[(code.nodes[a] as NodeOf<"ref">).target] === "speed"))!;
  const drop = muls.find((m) => m !== drift && !muls.some((x) => x.args.includes(m.id)))!;
  const r = makeFunction(code, names, info, fall, [drift.id, drop.id]);
  assert.ok(r.ok, !r.ok ? r.reason : "");
  if (!r.ok) return;
  const text = renderBlocks(r.code, { ...p.pres, names: r.names }, infer(r.code, r.names), fall);
  assert.match(text, /\(speed, time, in1, in2\)/);
  assert.match(text, /drift = results\.drift/);
  assert.match(text, /drop = results\.drop/);
  assert.deepEqual(infer(r.code, r.names).errors, []);
});

// Make it a definition and Put inside (BACKLOG E251): g(x) = let stretch =
// (y) => y · x in stretch(2) + stretch(3). Lifting stretch takes x first and
// calls it where it was called, stretch(x, 2) + stretch(x, 3), with no let
// left; Put inside brings the let back around g's body, and either way
// the program checks.
test("a let made a definition calls it where it called it, and Put inside brings it back", async () => {
  const { Lang } = await import("../src/lang/dsl.ts");
  const { base, baseNames } = await import("../src/lang/load.ts");
  const { LIBRARY } = await import("../src/lang/library.ts");
  const { ARITH } = await import("../src/lang/std.ts");
  const { insideOf, putInside } = await import("../../editor/typed.ts");
  const k = new Lang(LIBRARY.code);
  const g = k.def("g");
  let lam = "";
  k.define(g, k.fn(["x"], (x) => k.let("stretch", (lam = k.fn(["y"], (y) => k.call(ARITH.mul, y, x))), (s) => k.call(ARITH.add, k.call(s, k.lit(2)), k.call(s, k.lit(3))))));
  const code = base(k.code), names = baseNames(k.names);
  const info = infer(code, names);
  assert.deepEqual(info.errors, []);
  const r = liftToDefinition(code, names, info, g, lam);
  assert.ok(r.ok, !r.ok ? r.reason : "");
  if (!r.ok) return;
  const pres = loadProgram(join(root, "examples", "physics")).pres;
  const text = renderLet(r.code, { ...pres, names: r.names }, g);
  assert.match(text, /stretch\(x, 2\)[^]*stretch\(x, 3\)/, text);
  assert.doesNotMatch(text, /stretch = /, text);
  const after = infer(r.code, r.names);
  assert.deepEqual(after.errors, []);
  assert.deepEqual(insideOf(r.code, r.def!), { host: g });
  const back = putInside(r.code, r.names, after, r.def!);
  assert.ok(back.ok, !back.ok ? back.reason : "");
  if (!back.ok) return;
  assert.equal(back.code.defs.length, code.defs.length);
  const again = renderLet(back.code, { ...pres, names: back.names }, g);
  assert.match(again, /stretch = \(x, y\) =>/, again);
  assert.deepEqual(infer(back.code, back.names).errors, []);
});

// A part of the blocks, all it holds with it (I9083): the calls inside it
// alone were taken, so a function between two of them cut it to pieces,
// and it was refused with an id ("… has no parent").
test("a part with a function inside it makes one function", () => {
  const p = loadProgram(join(root, "examples", "calculus"));
  const { code } = p, names = p.pres.names, d = p.named("main"), info = infer(code, names);
  const holds = (id: string) => subtree(code, id).some((x) => x !== id && code.nodes[x].kind === "lambda" && subtree(code, x).some((y) => isCall(code.nodes[y])));
  const parts = subtree(code, d).filter((x) => { const n = code.nodes[x]; return isCall(n) && code.nodes[n.fn].kind !== "lambda" && holds(x); });
  assert.ok(parts.length > 1);
  let made = 0;
  for (const id of parts) {
    const r = makeFunction(code, names, info, d, wholePart(code, id));
    if (!r.ok) { assert.doesNotMatch(r.reason, /has no parent/); continue; }
    made++;
    const lam = subtree(r.code, d).find((x) => { const n = r.code.nodes[x]; return n.kind === "lambda" && n.body === id; });
    assert.ok(lam, "the part is its whole body");
    assert.deepEqual(infer(r.code, r.names).errors, []);
  }
  assert.ok(made > 0);
  // A definition's name, a function and a variable are no part to make one of.
  assert.deepEqual(wholePart(code, d), []);
  assert.deepEqual(wholePart(code, subtree(code, d).find((x) => code.nodes[x].kind === "lambda")!), []);
  // Picked by hand, two calls with a function between them say so.
  const outer = parts[0], inner = subtree(code, outer).filter((x) => code.nodes[x].kind === "lambda").flatMap((l) => subtree(code, l)).find((x) => isCall(code.nodes[x]))!;
  const both = makeFunction(code, names, info, d, [outer, inner]);
  assert.ok(!both.ok && /pick what's between/.test(both.reason), both.ok ? "made" : both.reason);
});

// A variable read both outside and inside a function in the part is one
// input (I4061): crew's page main, with its done branch made a definition,
// called part(pl, workers, pl, workers, critical). The page reads the
// library's own part, so the new one has another name.
test("a part made a definition takes each variable once", () => {
  const p = loadProgram(join(root, "examples", "crew-page"));
  const { code } = p, names = p.pres.names, main = p.named("main"), info = infer(code, names);
  // The branch run = simulate(…); path = …; div(…), a let.
  const part = subtree(code, main).find((x) => { const n = code.nodes[x], f = isCall(n) && code.nodes[n.fn]; return !!f && f.kind === "lambda" && f.params.some((b) => names[b] === "run"); })!;
  const r = definitionFrom(code, names, info, main, wholePart(code, part));
  assert.ok(r.ok, !r.ok ? r.reason : "");
  if (!r.ok) return;
  assert.match(renderLet(r.code, { ...p.pres, names: r.names }, main), /‹part 2›\(pl, workers, critical\)/);
  assert.match(renderLet(r.code, { ...p.pres, names: r.names }, r.def!), /^‹part 2›\(pl, workers, critical\):/m);
  assert.deepEqual(infer(r.code, r.names).errors, []);
});
