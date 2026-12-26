// The inverse law over every example's pure one-input functions, as a law
// in the language (T7e14): for each function f and small x,
//   y = f(x); z = with fuel(50, inverse(f, y)); y is one of f(z)'s answers
// (a Choice function's z gives y on one of its paths, not on each). A
// function giving Float64, or a record of Float64s (a pond's Patch) or of
// such records, checks with `near` part by part, since the solver's
// answers are rounded within its tolerance (T7e14d). The law's function
// inputs are the program's own functions (T7e14a), six cases each (T7e14c); fuel 50
// bounds the backward searches (T7e14f, I174). A function that may not
// end (Diverge in its row, as a wrapper of a divergent one is: pond-page's
// start pond stocks fish until n is 0, and n is 0.5) is left out with the
// divergent ones: its small inputs are no promise it ends. A sweep: a slice of the
// examples per run, all of them with SWEEP=all.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { root } from "../src/io.ts";
import type { Id } from "../src/model.ts";
import { Lang } from "../src/lang/dsl.ts";
import { infer } from "../src/lang/infer.ts";
import { loadProgram } from "../src/lang/load.ts";
import { ARITH, BOOL, CHECK_OP, S, TRIG } from "../src/lang/std.ts";
import { runTests } from "../src/lang/tests.ts";
import { CHOICE, INT, NUMBER, STRING } from "../src/lang/types.ts";
import { sweep } from "./helpers.ts";
import { withNodes } from "../src/model.ts";

const examples = readdirSync(join(root, "examples")).filter((e) => existsSync(join(root, "examples", e, "code.json"))).sort();

const EXACT: Id[] = [INT, STRING, BOOL];

for (const ex of sweep(examples)) {
  test(`${ex}: inverse(f, f(x)) runs forward to f(x)`, () => {
    const dir = join(root, "examples", ex);
    const p = loadProgram(dir);
    const own = JSON.parse(readFileSync(join(dir, "code.json"), "utf8")).defs as Id[];
    const k = new Lang(p.code);
    const inverse = p.named("inverse"), near = p.named("near"), contains = p.named("contains"), anyPass = p.named("any pass");
    const law = (name: string, holds: (answers: Id, y: Id) => Id) => {
      const d = k.def(name);
      k.define(d, k.fn(["f", "x"], (f, x) => k.let("y", k.call(f, x), (y) =>
        k.let("z", k.call(S.fuel, k.int(50), k.thunk(() => k.call(inverse, f, y))), (z) =>
          k.call(CHECK_OP, holds(k.call(S.all, k.thunk(() => k.call(f, z))), y), k.lit("f(z) gives f(x) again"))))));
      return d;
    };
    const exact = law("inverse undoes", (answers, y) => k.call(contains, answers, y));
    // Near, part by part, for a type made of Float64s: a Float64, or a
    // record of such types, whose Ints, Texts and Bools must be the same
    // (lights-page's Room holds three Vecs, I9058). A
    // number type left open that needs Trig is made a Float64 (mnist-page's
    // decimal log, I9059).
    const nearFloat = k.def("near at Float64");
    k.define(nearFloat, k.fn(["a", "b"], (a, b) => k.call(near, k.call(ARITH.add, a, k.at(NUMBER, 0)), k.call(ARITH.add, b, k.at(NUMBER, 0)))));
    const same = k.def("the same");
    k.define(same, k.fn(["a", "b"], (a, b) => k.equal(a, b)));
    const nears = new Map<Id, Id | null>([[NUMBER, nearFloat]]);
    const nearOf = (type: Id): Id | null => {
      if (nears.has(type)) return nears.get(type)!;
      nears.set(type, null);
      const td = p.code.nodes[(p.code.nodes[type] as { body?: Id } | undefined)?.body ?? ""];
      if (td?.kind !== "typedef" || td.variants.length !== 1) return null;
      const [v] = td.variants, fields = (p.code.nodes[v] as { fields: Id[] }).fields;
      const parts = fields.map((f) => {
        const ft = p.code.nodes[(p.code.nodes[f] as { type?: Id }).type ?? ""] as { kind: string; target: Id; args?: Id[] } | undefined;
        return ft?.kind === "tref" && !ft.args?.length ? (EXACT.includes(ft.target) ? same : nearOf(ft.target)) : null;
      });
      if (!parts.length || parts.some((x) => !x)) return null;
      const d = k.def(`near ${p.pres.names[type] ?? type}`), named = (l: string) => fields.map((_, i) => `${l}${i}`);
      k.define(d, k.fn(["a", "b"], (a, b) => k.match(a, [{ variant: v, names: named("a"), body: (as) => k.match(b, [{ variant: v, names: named("b"), body: (bs) =>
        k.and(...parts.map((n, i) => k.call(n!, as[i], bs[i]))) }]) }])));
      nears.set(type, d);
      return d;
    };
    // A law for each such type the program's functions give, since each has
    // a near of its own.
    const before = infer(p.code, p.pres.names);
    const givesType = (d: Id): Id | null => {
      const t = before.typeOf.get(d);
      if (t?.t !== "fn") return null;
      const r = before.subst.zonk(t.ret);
      if (r.t === "var") return before.schemes.get(d)?.needs?.some(([v, i]) => v === r.v && i === TRIG) ? NUMBER : null;
      return r.t === "con" && !r.args.length ? r.id : null;
    };
    const close = new Map<Id, Id>();
    for (const d of own) {
      const g = givesType(d), n = g && nearOf(g);
      if (g && n && !close.has(g)) close.set(g, law(`inverse undoes near ${p.pres.names[g] ?? g}`, (answers, y) => k.call(anyPass, answers, k.fn(["v"], (v) => k.call(n, v, y)))));
    }
    const code = { ...p.code, nodes: withNodes(p.code.nodes, k.code.nodes), defs: [...p.code.defs, ...k.code.defs] };
    const names = { ...p.pres.names, ...k.names }, info = infer(code, names);
    assert.deepEqual(info.errors.map((e) => e.message), []);
    // The program's own pure one-input functions, by what they give.
    const fns = own.filter((d) => {
      const t = info.typeOf.get(d);
      return t?.t === "fn" && t.params.length === 1 && !t.eff.effs.some((e) => e !== CHOICE) && !info.divergent.has(d);
    });
    const lawOf = (d: Id) => close.get(givesType(d) ?? "") ?? exact;
    // In one run, so a value the program defines is worked out once (I9070).
    const laws = [exact, ...close.values()];
    const results = runTests(code, info, names, [...laws, ...fns], {}, {}, undefined, (l, f) => lawOf(f) === l).filter((r) => laws.includes(r.def));
    const failures = results.flatMap((r) => [...(r.error ? [`${r.name}: ${r.error}`] : []), ...r.failures.map((f) => `${r.name}(${f.inputs.join(", ")}): ${f.what.join("; ")}`)]);
    assert.deepEqual(failures, []);
  });
}
