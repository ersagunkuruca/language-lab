// A loop's Ints kept untagged (BACKLOG C207e, on C), and a recursion's
// (C333). A function that calls
// itself last is a loop in C (`for (;;)`), and an Int it counts with is a
// tagged lab_int: each step tests the tag, untags, checks the range and
// tags again, and counts and drops what it keeps. Here such a function gets
// a copy whose counting Ints are plain int64_ts: a parameter every call of
// itself gives back a count (one of these, or a small literal), and a let
// that adds or takes a small literal from one. The function as written
// goes to the copy when those inputs are small Ints (as nearly every count
// is), and runs as before otherwise.
//
// In the copy a count is compared, added to and made a Float64 as it is;
// anywhere else it is tagged where it is used (LAB_SMALL, cheap, as it is
// always in the small range). Counting past the small range (2^62) stops
// with a reason rather than growing into a big Int: a count starts below
// 2^61 and steps by less than 2^31, so that takes over 2^30 steps, most
// often 2^61. One that starts or steps further goes to the loop as written
// (I2010: `f(2^62 + 9)` crashed on WebAssembly at its first step).
//
// The ops (c.ts prints them inline; wasm-rt.ts knows only their shapes):
// i64.eq, i64.less, i64.add, i64.sub and i64.toNumber on counts and small
// literals; i64.box (a count as an Int), i64.small (an Int is small),
// i64.start and i64.stride (one that is far enough from 2^62 to count from,
// or by),
// i64.unbox (a small Int's count) and i64.lit (a literal as a count).
import { intoCopy } from "./spent-once.ts";
import { kids, mapKids, type CoreIR, type SExpr, type SFunc } from "./scalar.ts";
import { finiteChecks } from "./finite-checks.ts";
import { envSet } from "./zero-parts.ts";

const SMALL = 1n << 61n;
const small = (e: SExpr) => e.k === "int" && e.v > -SMALL && e.v < SMALL;
const STRIDE = 1n << 31n;
const stride = (e: SExpr) => e.k === "int" && e.v > -STRIDE && e.v < STRIDE;
const STEP = new Set(["int.add", "int.sub"]);
const COMPARE: Record<string, string> = { "int.equal": "i64.eq", "int.less": "i64.less" };

// `wasm` (WebAssembly, C207k, C211b): a value loop's copy is total there.
export function untaggedLoops(ir: CoreIR, wasm = false): number {
  const n0 = ir.funcs.length, copies: number[] = [];
  let made = 0;
  for (let i = 0; i < n0; i++) {
    const f = ir.funcs[i];
    // Its calls of itself: last (a loop), or not (a recursion, C333:
    // mnist's `dot back`, down a row and back up it, its indices counted
    // the same way).
    const calls: (SExpr & { k: "call" })[] = [];
    let other = false, cps = false;
    (function walk(e: SExpr) {
      if (e.k === "call" && e.fn === i) { calls.push(e); if (!e.tail) other = true; if (e.cps) cps = true; }
      kids(e).forEach(walk);
    })(f.body);
    if (!calls.length || cps || (other && envSet("NO_UNTAGGED_RECURSION"))) continue;
    if (!other && valueLoop(ir, i, wasm && !f.spends)) { made++; continue; }
    // The counts: parameters, then the lets stepping one of them.
    let params = new Set(f.params.flatMap((t, j) => (t === "int" ? [j] : [])));
    let counts = new Set<number>();
    // The Ints every call of itself gives back as they came (a walk's
    // stride, mnist's `xs`): a count may step by one, which stays put.
    const fixed = new Set(f.params.flatMap((t, j) => (t === "int" && calls.every((c) => { const a = c.args[j]; return a.k === "local" && a.i === j; }) ? [j] : [])));
    const by = (x: SExpr) => stride(x) || (x.k === "local" && fixed.has(x.i));
    for (;;) {
      const all = () => new Set([...params, ...counts]);
      counts = new Set();
      const ok = (e: SExpr) => small(e) || (e.k === "local" && (params.has(e.i) || counts.has(e.i)));
      (function walk(e: SExpr) {
        // A step is by a small literal or a stride kept as it is: two
        // counts added (fibonacci's a + b) double in some 90 steps and
        // leave the small range (I573).
        if (e.k === "let" && e.value.k === "rt" && STEP.has(e.value.fn) && e.value.args.length === 2 && e.value.args.every(ok) && e.value.args.some((a) => a.k === "local") && e.value.args.some(by)) counts.add(e.i);
        kids(e).forEach(walk);
      })(f.body);
      // A round's count given as it is, or stepped in place (C267: the
      // greenhouse's walk over a cell's moth numbers, `from + 1` given
      // straight to the next round).
      const stepped = (a: SExpr) => a.k === "rt" && STEP.has(a.fn) && a.args.length === 2 && a.args.every((x) => small(x) || (x.k === "local" && all().has(x.i))) && a.args.some((x) => x.k === "local") && a.args.some(by);
      const keep = new Set([...params].filter((j) => calls.every((c) => { const a = c.args[j]; return small(a) || (a.k === "local" && all().has(a.i)) || stepped(a); })));
      if (keep.size === params.size) break;
      params = keep;
    }
    // Worth it only where a count is stepped.
    const w = new Set([...params, ...counts]);
    const step = (a: SExpr): a is SExpr & { k: "rt" } => a.k === "rt" && STEP.has(a.fn) && a.args.length === 2 && a.args.every((x) => small(x) || (x.k === "local" && w.has(x.i))) && a.args.some((x) => x.k === "local") && a.args.some(by);
    if (!params.size || (!counts.size && !calls.some((c) => [...params].some((j) => step(c.args[j]))))) continue;
    const raw = (e: SExpr): SExpr => (e.k === "local" && w.has(e.i) ? e : small(e) ? { k: "rt", fn: "i64.lit", args: [e] } : step(e) ? { k: "rt", fn: e.fn === "int.add" ? "i64.add" : "i64.sub", args: e.args.map(raw) } : rw(e));
    const isCount = (e: SExpr) => e.k === "local" && w.has(e.i);
    const g = ir.funcs.length;
    const rw = (e: SExpr): SExpr => {
      if (e.k === "local" && w.has(e.i)) return { k: "rt", fn: "i64.box", args: [e] };
      if (e.k === "rt" && COMPARE[e.fn] && e.args.length === 2 && e.args.some(isCount) && e.args.every((a) => isCount(a) || small(a))) return { k: "rt", fn: COMPARE[e.fn], args: e.args.map((a) => (isCount(a) ? a : { k: "rt", fn: "i64.lit", args: [a] })) };
      if (e.k === "rt" && e.fn === "int.toNumber" && isCount(e.args[0])) return { k: "rt", fn: "i64.toNumber", args: [e.args[0]] };
      if (e.k === "let" && counts.has(e.i) && e.value.k === "rt") return { ...e, value: { k: "rt", fn: e.value.fn === "int.add" ? "i64.add" : "i64.sub", args: e.value.args.map(raw) }, body: rw(e.body) };
      if (e.k === "call" && e.fn === i) return { ...e, fn: g, args: e.args.map((a, j) => (params.has(j) ? raw(a) : rw(a))) };
      return mapKids(e, rw);
    };
    const copy: SFunc = { ...f, name: `${f.name} counted`, inner: true, params: f.params.map((t, j) => (params.has(j) ? "i64" : t)), locals: f.locals.map((t, j) => (w.has(j) ? "i64" : t)), body: rw(f.body) };
    ir.funcs.push(copy);
    copies.push(g);
    // As written: to the copy when the counts given are small.
    const ps = [...params];
    // Those a count steps by.
    const strides = new Set<number>();
    (function walk(e: SExpr) {
      if (step(e)) e.args.forEach((a) => { if (a.k === "local" && fixed.has(a.i)) strides.add(a.i); });
      kids(e).forEach(walk);
    })(f.body);
    const cond = ps.map((j): SExpr => ({ k: "rt", fn: strides.has(j) ? "i64.stride" : "i64.start", args: [{ k: "local", i: j }] })).reduce((a, b) => ({ k: "op", op: "and", args: [a, b] }));
    const go: SExpr = { k: "call", fn: g, tail: true, args: f.params.map((_, j): SExpr => (params.has(j) ? { k: "rt", fn: "i64.unbox", args: [{ k: "local", i: j }] } : { k: "local", i: j })) };
    ir.funcs[i] = { ...f, body: { k: "if", cond, then: intoCopy(f, go), else: f.body, t: f.result } };
    made++;
    // A call giving counts known small (a small literal, an array's length:
    // queens' `safe` from 0 to the queens placed) goes to the copy at once.
    const given = (e: SExpr) => small(e) || (e.k === "rt" && /^array\.length\.a\d+$/.test(e.fn));
    ir.funcs.forEach((h, k) => {
      if (k === i || k === g) return;
      // A length is let first (i64.unbox takes a local), in order.
      const enter = (e: SExpr): SExpr => {
        if (!(e.k === "call" && e.fn === i && !e.cps && ps.every((j) => given(e.args[j]) && (e.args[j].k !== "int" || !strides.has(j) || stride(e.args[j]))))) return mapKids(e, enter);
        const lets: [number, SExpr][] = [];
        const args = e.args.map((a, j): SExpr => {
          const b = enter(a);
          if (!params.has(j) || small(a)) return params.has(j) ? { k: "rt", fn: "i64.lit", args: [a] } : b;
          const at = h.locals.push("int") - 1;
          lets.push([at, b]);
          return { k: "rt", fn: "i64.unbox", args: [{ k: "local", i: at }] };
        });
        if (lets.length && e.args.some((a, j) => !params.has(j) && kids(a).length)) return mapKids(e, enter);
        return lets.reduceRight((body: SExpr, [at, value]) => ({ k: "let", i: at, value, body }), { ...e, fn: g, args });
      };
      h.body = enter(h.body);
    });
  }
  // A Float64 made from a count needs no overflow check (C207j).
  if (copies.length && !envSet("NO_FINITE")) finiteChecks(ir, copies);
  return made;
}

// A loop that only computes on Ints (C207i: collatz's `steps to one`,
// halving or taking 3n + 1): every input an Int, and each round only
// compares, adds, takes, multiplies, masks and shifts them before going
// round again or giving one. Its copy keeps every one of them, not only
// the counts, as an int64_t. A value that would leave the small range
// (a product past 2^62) can't be stepped there, and nothing has happened
// in the round but computing, so the round starts again with the loop as
// written (`bail`, c.ts: `goto lab_bail`), which takes the Int as big;
// a count past 2^62 is no different here.
// int.add of int.mul by a literal and a literal, either way round.
const POS = 1n << 20n;
function mulAdd(args: SExpr[]): { x: SExpr; k: SExpr; c: SExpr } | null {
  for (const [m, c] of [[args[0], args[1]], [args[1], args[0]]]) {
    if (!small(c) || m.k !== "rt" || m.fn !== "int.mul" || m.args.length !== 2) continue;
    for (const [x, k] of [[m.args[0], m.args[1]], [m.args[1], m.args[0]]]) {
      if (k.k === "int" && k.v > 0n && k.v < POS && c.k === "int" && c.v > -POS && c.v < POS) return { x, k, c };
    }
  }
  return null;
}
const VALUE_FN: Record<string, string> = { "int.add": "i64.addv", "int.sub": "i64.subv", "int.mul": "i64.mulv", "int.bitAnd": "i64.and" };
class Not extends Error {}
// The most steps of a function put in place where a loop calls it.
const SHORT = 16;
// `total` (WebAssembly): the copy is no partial function, even where the
// loop is (it may not finish, so it may be stopped): nothing in a round
// fails, so it runs as a loop there (wasm.ts selfTail), and a round that
// starts again as written traps if that one has no answer.
function valueLoop(ir: CoreIR, i: number, total = false): boolean {
  const f = ir.funcs[i];
  if (!f.params.length || !f.params.every((t) => t === "int")) return false;
  const g = ir.funcs.length, locals = f.locals.map((t, j) => (j < f.params.length ? "i64" : t)), ints = new Set(f.params.map((_, j) => j));
  type Lets = [number, SExpr][];
  const wrap = (lets: Lets, e: SExpr): SExpr => lets.reduceRight<SExpr>((body, [j, value]) => ({ k: "let", i: j, value, body }), e);
  const lit = (e: SExpr): SExpr => ({ k: "rt", fn: "i64.lit", args: [e] });
  // An Int's int64_t as a local or literal, what it takes computed first.
  const atom = (e: SExpr, lets: Lets): SExpr => {
    const x = val(e, lets);
    if (x.k === "local" || (x.k === "rt" && x.fn === "i64.lit")) return x;
    locals.push("i64");
    lets.push([locals.length - 1, x]);
    return { k: "local", i: locals.length - 1 };
  };
  const own = (e: SExpr, how: (e: SExpr, lets: Lets) => SExpr): SExpr => { const lets: Lets = []; const x = how(e, lets); return wrap(lets, x); };
  const val = (e: SExpr, lets: Lets): SExpr => {
    if (e.k === "local" && ints.has(e.i)) return e;
    if (small(e)) return lit(e);
    // k·x + c for small literals k > 0 and c (collatz's 3n + 1): one test
    // of x against the two bounds, not one per step (C207q).
    const ma = e.k === "rt" && e.fn === "int.add" && e.args.length === 2 ? mulAdd(e.args) : null;
    if (ma) {
      locals.push("i64");
      lets.push([locals.length - 1, { k: "rt", fn: "i64.muladdv", args: [atom(ma.x, lets), lit(ma.k), lit(ma.c)] }]);
      return { k: "local", i: locals.length - 1 };
    }
    // Each step named, so a printer checks it before going on.
    if (e.k === "rt" && VALUE_FN[e.fn] && e.args.length === 2) {
      const x: SExpr = { k: "rt", fn: VALUE_FN[e.fn], args: e.args.map((a) => atom(a, lets)) };
      if (x.fn === "i64.and") return x;
      locals.push("i64");
      lets.push([locals.length - 1, x]);
      return { k: "local", i: locals.length - 1 };
    }
    if (e.k === "rt" && e.fn === "int.shiftDown" && e.args.length === 2 && e.args[1].k === "int" && e.args[1].v >= 0n && e.args[1].v < 62n) return { k: "rt", fn: "i64.shr", args: [atom(e.args[0], lets), lit(e.args[1])] };
    if (e.k === "if" && e.t === "int") return { k: "if", cond: test(e.cond, lets), then: own(e.then, val), else: own(e.else, val), t: "i64" };
    if (e.k === "let" && f.locals[e.i] === "int") { ints.add(e.i); locals[e.i] = "i64"; lets.push([e.i, own(e.value, val)]); return val(e.body, lets); }
    throw new Not();
  };
  const test = (e: SExpr, lets: Lets): SExpr => {
    if (e.k === "bool") return e;
    if (e.k === "rt" && (e.fn === "int.less" || e.fn === "int.equal") && e.args.length === 2) return { k: "rt", fn: e.fn === "int.less" ? "i64.less" : "i64.eq", args: e.args.map((a) => atom(a, lets)) };
    throw new Not();
  };
  const tail = (e: SExpr): SExpr => {
    if (e.k === "if") { const lets: Lets = []; const cond = test(e.cond, lets); return wrap(lets, { ...e, cond, then: tail(e.then), else: tail(e.else) }); }
    if (e.k === "let" && f.locals[e.i] === "int") { ints.add(e.i); locals[e.i] = "i64"; return { ...e, value: own(e.value, val), body: tail(e.body) }; }
    if (e.k === "call" && e.fn === i && e.tail) { const lets: Lets = []; const args = e.args.map((a) => atom(a, lets)); return wrap(lets, { ...e, fn: g, args }); }
    if (f.result === "int") return own(e, (x, lets) => ({ k: "rt", fn: "i64.box", args: [atom(x, lets)] }));
    if (f.result === "i32") return own(e, test);
    throw new Not();
  };
  let body: SExpr;
  try { body = tail(f.body); } catch (e) { if (e instanceof Not) return false; throw e; }
  // The copy, then the loop as written that a round leaving the small
  // range starts again in, then the loop: to the copy when its inputs are
  // small.
  ir.funcs.push({ ...f, name: `${f.name} counted`, inner: true, params: f.params.map(() => "i64"), locals, body, bail: g + 1, ...(total ? { partial: false } : {}) });
  ir.funcs.push({ ...f, name: `${f.name} as written`, inner: true, spends: false });
  const cond = f.params.map((_, j): SExpr => ({ k: "rt", fn: "i64.small", args: [{ k: "local", i: j }] })).reduce((a, b) => ({ k: "op", op: "and", args: [a, b] }));
  const go: SExpr = { k: "call", fn: g, tail: true, args: f.params.map((_, j): SExpr => ({ k: "rt", fn: "i64.unbox", args: [{ k: "local", i: j }] })) };
  ir.funcs[i] = { ...f, body: { k: "if", cond, then: intoCopy(f, go), else: f.body, t: f.result } };
  return true;
}

// A function that only computes on Ints, called rather than looping
// (round 13 P4: pond's `neighbour`, which wraps two cells round the pond
// and gives their key). Each of its Ints is a tagged lab_int, so each add,
// multiply and remainder tests tags and calls the runtime; a remainder,
// which has no answer for 0, is an attempt too. Here such a function gets
// a copy as valueLoop's: every Int an int64_t, a definition that is a
// small Int (`side cells`) its literal, a remainder by a positive literal
// computed in place (it always has an answer), and a call of another such
// function written into it. A step leaving the small range starts again
// with the function as written (`bail`). As written it goes to the copy
// when its inputs are small.
export function untaggedFunctions(ir: CoreIR): number {
  const consts = new Map<number, SExpr>();
  ir.funcs.forEach((f, i) => { if (!f.params.length && f.result === "int" && small(f.body)) consts.set(i, f.body); });
  const n0 = ir.funcs.length, bodies = ir.funcs.map((f) => f.body);
  const selfCalls = (i: number) => { let yes = false; (function walk(e: SExpr) { if (e.k === "call" && e.fn === i) yes = true; kids(e).forEach(walk); })(bodies[i]); return yes; };
  const intFn = (i: number) => { const f = ir.funcs[i]; return i < n0 && !f.inner && f.params.length > 0 && f.params.every((t) => t === "int") && (f.result === "int" || f.result === "f64") && !selfCalls(i); };
  // A function that only computes on Float64s (`divided or`), called with
  // some made from Ints: starting again after it changes nothing.
  const FLOATS = new Set(["num", "bool", "local", "op", "if", "let", "attempt", "fail"]);
  const onlyFloats = (j: number): boolean => {
    const f = ir.funcs[j], plain = (e: SExpr): boolean => FLOATS.has(e.k) && kids(e).every(plain);
    return f.result === "f64" && !f.partial && !f.spends && f.params.every((t) => t === "f64") && plain(f.body);
  };
  let made = 0;
  const copies: number[] = [], untagged = new Map<number, number>(), short = new Set<number>();
  for (let i = 0; i < n0; i++) {
    if (!intFn(i)) continue;
    const f = ir.funcs[i], g = ir.funcs.length;
    const locals = f.locals.map((t, j) => (j < f.params.length ? "i64" : t)) as SFunc["locals"];
    const fresh = () => locals.push("i64") - 1;
    type Lets = [number, SExpr][];
    type Env = Map<number, number>;
    let steps = 0;
    const wrap = (lets: Lets, e: SExpr): SExpr => lets.reduceRight<SExpr>((body, [j, value]) => ({ k: "let", i: j, value, body }), e);
    const lit = (e: SExpr): SExpr => ({ k: "rt", fn: "i64.lit", args: [e] });
    const named = (x: SExpr, lets: Lets): SExpr => { const j = fresh(); lets.push([j, x]); return { k: "local", i: j }; };
    const atom = (e: SExpr, env: Env, lets: Lets, stack: number[]): SExpr => {
      const x = val(e, env, lets, stack);
      return x.k === "local" || (x.k === "rt" && x.fn === "i64.lit") ? x : named(x, lets);
    };
    const own = (e: SExpr, env: Env, stack: number[], how: typeof val): SExpr => { const lets: Lets = []; return wrap(lets, how(e, env, lets, stack)); };
    const posLit = (x: SExpr) => x.k === "rt" && x.fn === "i64.lit" && x.args[0].k === "int" && x.args[0].v > 0n;
    const val = (e: SExpr, env: Env, lets: Lets, stack: number[]): SExpr => {
      if (e.k === "local" && env.has(e.i)) return { k: "local", i: env.get(e.i)! };
      if (small(e)) return lit(e);
      if (e.k === "call" && consts.has(e.fn) && !e.args.length) return lit(consts.get(e.fn)!);
      // Another such function, written in.
      if (e.k === "call" && !e.cps && e.fn !== i && intFn(e.fn) && ir.funcs[e.fn].result === "int" && !stack.includes(e.fn) && stack.length < 4) {
        const inner: Env = new Map();
        // Each argument a local (a literal let to one), as the callee reads.
        e.args.forEach((a, j) => { const x = atom(a, env, lets, stack), y = x.k === "local" ? x : named(x, lets); inner.set(j, (y as SExpr & { k: "local" }).i); });
        return val(bodies[e.fn], inner, lets, [...stack, e.fn]);
      }
      const ma = e.k === "rt" && e.fn === "int.add" && e.args.length === 2 ? mulAdd(e.args) : null;
      if (ma) { steps++; return named({ k: "rt", fn: "i64.muladdv", args: [atom(ma.x, env, lets, stack), lit(ma.k), lit(ma.c)] }, lets); }
      if (e.k === "rt" && VALUE_FN[e.fn] && e.args.length === 2) {
        steps++;
        const x: SExpr = { k: "rt", fn: VALUE_FN[e.fn], args: e.args.map((a) => atom(a, env, lets, stack)) };
        return x.fn === "i64.and" ? x : named(x, lets);
      }
      // A remainder by a positive literal: always an answer, in range.
      if (e.k === "rt" && e.fn === "int.remainder" && e.args.length === 2) {
        const by = atom(e.args[1], env, lets, stack);
        if (!posLit(by)) throw new Not();
        steps++;
        return { k: "rt", fn: "i64.mod", args: [atom(e.args[0], env, lets, stack), by] };
      }
      // A product shifted down (wide-products.ts): one past the small range
      // starts again as written, which has the product whole.
      if (e.k === "rt" && e.fn === "int.mulShift" && e.args.length === 3 && e.args[2].k === "int" && e.args[2].v >= 0n && e.args[2].v < 62n) {
        steps += 2;
        const product = named({ k: "rt", fn: "i64.mulv", args: [atom(e.args[0], env, lets, stack), atom(e.args[1], env, lets, stack)] }, lets);
        return { k: "rt", fn: "i64.shr", args: [product, lit(e.args[2])] };
      }
      if (e.k === "rt" && e.fn === "int.shiftDown" && e.args.length === 2 && e.args[1].k === "int" && e.args[1].v >= 0n && e.args[1].v < 62n) { steps++; return { k: "rt", fn: "i64.shr", args: [atom(e.args[0], env, lets, stack), lit(e.args[1])] }; }
      if (e.k === "if" && e.t === "int") return { k: "if", cond: test(e.cond, env, lets, stack), then: own(e.then, env, stack, val), else: own(e.else, env, stack, val), t: "i64" };
      if (e.k === "let" && e.value.k !== "lambda") {
        const j = fresh();
        lets.push([j, own(e.value, env, stack, val)]);
        return val(e.body, new Map(env).set(e.i, j), lets, stack);
      }
      // An attempt whose body always has an answer is its body, let.
      if (e.k === "attempt" && e.t === "int") {
        const j = fresh();
        lets.push([j, own(e.body, env, stack, val)]);
        return val(e.ok, new Map(env).set(e.res, j), lets, stack);
      }
      throw new Not();
    };
    const test = (e: SExpr, env: Env, lets: Lets, stack: number[]): SExpr => {
      if (e.k === "bool") return e;
      if (e.k === "rt" && (e.fn === "int.less" || e.fn === "int.equal") && e.args.length === 2) return { k: "rt", fn: e.fn === "int.less" ? "i64.less" : "i64.eq", args: e.args.map((a) => atom(a, env, lets, stack)) };
      throw new Not();
    };
    // A Float64 made from them (pond's `weight of`, 1 / (1 + x² + y²)):
    // its Ints untagged where made a Float64, the rest as it is.
    const top: Env = new Map(f.params.map((_, j) => [j, j]));
    const fl = (e: SExpr): SExpr => {
      if (e.k === "rt" && e.fn === "int.toNumber" && e.args.length === 1) { steps++; const lets: Lets = []; return wrap(lets, { k: "rt", fn: "i64.toNumber", args: [atom(e.args[0], top, lets, [i])] }); }
      if (e.k === "local" && e.i < f.params.length) throw new Not();
      if (e.k === "num" || e.k === "bool" || e.k === "local") return e;
      if (e.k === "op" || e.k === "if" || (e.k === "let" && f.locals[e.i] === "f64") || (e.k === "call" && !e.cps && onlyFloats(e.fn))) return mapKids(e, fl);
      throw new Not();
    };
    let body: SExpr;
    try {
      const lets: Lets = [];
      body = f.result === "f64" ? fl(f.body) : wrap(lets, { k: "rt", fn: "i64.box", args: [atom(f.body, top, lets, [i])] });
    } catch (e) { if (e instanceof Not) continue; throw e; }
    if (steps < 2) continue;
    ir.funcs.push({ ...f, name: `${f.name} untagged`, inner: true, params: f.params.map(() => "i64"), locals, body, bail: g + 1 });
    copies.push(g);
    untagged.set(i, g);
    if (steps <= SHORT) short.add(g);
    ir.funcs.push({ ...f, name: `${f.name} as written`, inner: true, spends: false });
    const cond = f.params.map((_, j): SExpr => ({ k: "rt", fn: "i64.small", args: [{ k: "local", i: j }] })).reduce((a, b) => ({ k: "op", op: "and", args: [a, b] }));
    const go: SExpr = { k: "call", fn: g, tail: true, args: f.params.map((_, j): SExpr => ({ k: "rt", fn: "i64.unbox", args: [{ k: "local", i: j }] })) };
    ir.funcs[i] = { ...f, body: { k: "if", cond, then: intoCopy(f, go), else: f.body, t: f.result } };
    made++;
  }
  // A call given a loop's counts (untaggedLoops) goes to the copy at once
  // (I5002: spectral-norm's `entry`, once a step of its inner loop), and a
  // short one is put in place there (c.ts `near`): cc at -O2 left it a call,
  // 1.14 s and not 0.80.
  const count = (a: SExpr) => small(a) || (a.k === "rt" && a.fn === "i64.box");
  const enter = (e: SExpr): SExpr => {
    const g = e.k === "call" && !e.cps && e.args.every(count) ? untagged.get(e.fn) : undefined;
    if (g !== undefined && short.has(g)) ir.funcs[g].near = true;
    return g === undefined || e.k !== "call" ? mapKids(e, enter) : { ...e, fn: g, args: e.args.map((a): SExpr => (a.k === "rt" ? a.args[0] : { k: "rt", fn: "i64.lit", args: [a] })) };
  };
  if (untagged.size) for (const f of ir.funcs) f.body = enter(f.body);
  // A Float64 made from an int64 needs no check that it is finite.
  if (copies.length && !envSet("NO_FINITE")) finiteChecks(ir, copies);
  return made;
}
