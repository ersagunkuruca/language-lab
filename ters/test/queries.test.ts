// The incremental compiler's query store (src/queries.ts): answers after
// edits equal a fresh store's, and only what an edit reaches runs again.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Queries, alike, input, query } from "../src/queries.ts";

// A small language: numbered definitions, each calling only earlier ones,
// and queries shaped like the compiler's: what a definition calls, its
// type, a fact about a literal rather than its value, a summary over the
// call graph, and printed code.
type E = { k: "lit"; n: number } | { k: "call"; d: number } | { k: "add" | "if"; xs: E[] };
interface Def { body: E; comment: string }

function world(checking = false) {
  const db = new Queries(checking);
  const nodes = input<number, Def>("nodes");
  const body = query("body", (d: number) => db.get(nodes, d)?.body ?? { k: "lit" as const, n: 0 });
  const calls = query("calls", (d: number): number[] => {
    const out = new Set<number>();
    const go = (e: E): void => { if (e.k === "call") out.add(e.d); else if (e.k !== "lit") e.xs.forEach(go); };
    go(db.get(body, d));
    return [...out];
  });
  const sign = query("sign", (d: number): number => {
    const go = (e: E): number => e.k === "lit" ? Math.sign(e.n) : e.k === "call" ? db.get(sign, e.d) : e.k === "add" ? Math.sign(e.xs.reduce((s, x) => s + go(x), 0)) : go(e.xs[0]) > 0 ? go(e.xs[1]) : go(e.xs[2]);
    return go(db.get(body, d));
  });
  const reach = query("reach", (d: number): number[] => [...new Set([d, ...db.get(calls, d).flatMap((c) => db.get(reach, c))])].sort((a, b) => a - b));
  const code = query("code", (d: number): string => {
    // A call to a definition above 0 is printed another way, so what is
    // asked depends on the answers.
    const go = (e: E): string => e.k === "lit" ? String(e.n) : e.k === "call" ? (db.get(sign, e.d) > 0 ? `f${e.d}/${db.get(reach, e.d).length}` : `g${e.d}`) : `${e.k}(${e.xs.map(go).join(",")})`;
    return go(db.get(body, d));
  });
  const program = query("program", (n: number) => db.get(reach, n - 1).map((d) => `${d}:${db.get(code, d)}`).join("\n"));
  return { db, nodes, body, calls, sign, reach, code, program };
}

function random(seed: number) {
  let s = seed;
  const next = (n: number) => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) % n; };
  const expr = (d: number, depth: number): E => {
    const k = next(depth > 2 ? 2 : 4);
    if (k === 0 || (k === 1 && d === 0)) return { k: "lit", n: next(7) - 3 };
    if (k === 1) return { k: "call", d: next(d) };
    return { k: k === 2 ? "add" : "if", xs: Array.from({ length: k === 2 ? 2 : 3 }, () => expr(d, depth + 1)) };
  };
  return { next, def: (d: number): Def => ({ body: expr(d, 0), comment: "" }) };
}

for (const checking of [false, true]) test(`after any edits every answer is a fresh store's${checking ? ", checking" : ""}`, () => {
  let kept = 0, fresh = 0;
  for (let seed = 1; seed <= 60; seed++) {
    const r = random(seed), n = 3 + r.next(12), w = world(checking);
    const defs = Array.from({ length: n }, (_, d) => r.def(d));
    defs.forEach((x, d) => w.db.set(w.nodes, d, x));
    for (let edit = 0; edit < 25; edit++) {
      for (let k = r.next(3); k >= 0; k--) {
        const d = r.next(n), how = r.next(4);
        // A comment, the edit undone and done again, or a new body.
        if (how === 0) defs[d] = { ...defs[d], comment: `c${edit}` };
        else if (how === 1) { w.db.set(w.nodes, d, undefined); w.db.set(w.nodes, d, structuredClone(defs[d])); }
        else defs[d] = r.def(d);
        w.db.set(w.nodes, d, defs[d]);
      }
      if (r.next(6) === 0) w.db.drop(r.next(4));
      const f = world();
      defs.forEach((x, d) => f.db.set(f.nodes, d, x));
      const before = [...w.db.runs.values()].reduce((a, b) => a + b, 0);
      // Sometimes only a part is asked, so answers are left behind for
      // several revisions.
      if (r.next(3) === 0) { const d = r.next(n); assert.equal(w.db.get(w.sign, d), f.db.get(f.sign, d)); continue; }
      assert.equal(w.db.get(w.program, n), f.db.get(f.program, n), `seed ${seed}, edit ${edit}`);
      kept += [...w.db.runs.values()].reduce((a, b) => a + b, 0) - before;
      fresh += [...f.db.runs.values()].reduce((a, b) => a + b, 0);
    }
  }
  assert.ok(kept < fresh * 0.6, `${kept} runs after edits, ${fresh} fresh`);
});

// What each edit runs again.
function ran(w: ReturnType<typeof world>, f: () => void): Record<string, number> {
  const was = new Map(w.db.runs);
  f();
  return Object.fromEntries([...w.db.runs].map(([k, n]) => [k, n - (was.get(k) ?? 0)] as const).filter(([, n]) => n));
}
test("an edit runs again only what it reaches", () => {
  const w = world(), lit = (n: number): E => ({ k: "lit", n }), call = (d: number): E => ({ k: "call", d });
  const put = (d: number, body: E, comment = "") => w.db.set(w.nodes, d, { body, comment });
  put(0, lit(17)); put(1, { k: "add", xs: [call(0), lit(1)] }); put(2, { k: "add", xs: [call(1), lit(2)] });
  w.db.get(w.program, 3);
  const again = (f: () => void) => ran(w, () => { f(); w.db.get(w.program, 3); });
  assert.deepEqual(again(() => put(0, lit(17), "a comment")), { body: 1 });
  assert.deepEqual(again(() => put(0, lit(17), "a comment")), {});
  // 17 to 18: its own code, and the program's text that holds it.
  assert.deepEqual(again(() => put(0, lit(18), "a comment")), { body: 1, calls: 1, sign: 1, code: 1, program: 1 });
  // Below 0, what reads the sign runs too.
  assert.deepEqual(again(() => put(0, lit(-9))), { body: 1, calls: 1, sign: 2, code: 3, program: 1 });
});

test("a query that throws is asked again, and one that caught it follows", () => {
  const db = new Queries(), x = input<string, number>("x");
  const half = query("half", (k: string) => { const n = db.get(x, k)!; if (n % 2) throw new Error("odd"); return n / 2; });
  const safe = query("safe", (k: string) => { try { return db.get(half, k); } catch { return -1; } });
  db.set(x, "a", 3);
  assert.throws(() => db.get(half, "a"), /odd/);
  assert.equal(db.get(safe, "a"), -1);
  db.set(x, "a", 4);
  assert.equal(db.get(safe, "a"), 2);
  db.set(x, "a", 5);
  assert.equal(db.get(safe, "a"), -1);
  db.set(x, "a", 4);
  assert.equal(db.get(half, "a"), 2);
});

test("a circle, a set inside a query and a hidden read are errors", () => {
  const db = new Queries(true), x = input<string, number>("x");
  const p: ReturnType<typeof query<string, number>> = query("p", (k: string) => db.get(r, k)), r = query("r", (k: string): number => db.get(p, k));
  assert.throws(() => db.get(p, "a"), /in a circle: p\(a\), r\(a\), p\(a\)/);
  const sets = query("sets", (k: string) => { db.set(x, k, 1); return 0; });
  assert.throws(() => db.get(sets, "a"), /x set while sets runs/);
  let hidden = 1;
  const reads = query("reads", () => hidden);
  assert.equal(db.get(reads, "a"), 1);
  hidden = 2;
  db.set(x, "a", 7);
  assert.throws(() => db.get(reads, "a"), /reads\(a\) kept an answer/);
});

test("answers not asked for lately are dropped, inputs kept", () => {
  const w = world();
  for (let d = 0; d < 10; d++) w.db.set(w.nodes, d, { body: { k: "lit", n: d }, comment: "" });
  for (let d = 0; d < 10; d++) w.db.get(w.code, d);
  assert.equal(w.db.size, 30);
  w.db.set(w.nodes, 0, { body: { k: "lit", n: 9 }, comment: "" });
  w.db.get(w.code, 0);
  w.db.drop(0);
  assert.equal(w.db.size, 12);
  assert.equal(w.db.get(w.code, 5), "5");
});

test("equal answers", () => {
  assert.ok(alike({ a: [1, new Map([["x", new Set([NaN])]])] }, { a: [1, new Map([["x", new Set([NaN])]])] }));
  for (const [a, b] of [[0, -0], [[1], [1, 2]], [{ a: undefined }, { b: undefined }], [new Set([1, 2]), new Set([2, 1])], [new Map(), new Set()], [null, {}]]) assert.ok(!alike(a, b));
});
