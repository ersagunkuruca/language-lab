// A loop whose counts are small, without its overflow checks (I2005, on C).
//
// Spectral-norm's inner loop calls `entry(i, j)`, 1 / ((i + j)·(i + j + 1)/2
// + i + 1), once a step. As int64s (untagged-ints.ts) each of its seven
// operations still asks whether it left the small range, and starts the
// call again as written if so. Besides the asking, that way out is a call
// in the middle of the loop, and across a call gcc keeps the running sum
// in memory, so each step waits some nine cycles for the one before.
//
// With every count from 0 to 2^30, no operation here can leave the range,
// which intervals show when the program is compiled. So the loop asks that
// once a round, in one comparison (the counts or'd, unsigned), and runs a
// round with nothing checked; a round where it doesn't hold goes on in the
// loop as it was, for good. Loop versioning, as checked-once.ts does for an
// array's bounds.
//
// What the counts become is known to be finite and, here, above 0, so a
// small function of Float64s given one (`divided or`) is written in with
// its answers to those two questions.
//
// A loop is taken only where it calls such a function of Ints and all of
// that function's checks go: elsewhere the checks are only the counting,
// which costs little.

import { intoCopy } from "./spent-once.ts";
import { kids, mapKids, mapLocals, type CoreIR, type LType, type SExpr, type SFunc } from "./scalar.ts";
import { calls, found, op, size } from "./sexpr.ts";

// What is known of an int64, or of a finite Float64.
type Range = { int: true; lo: bigint; hi: bigint } | { int: false; lo: number; hi: number };
// The counts' width asked about: the first that leaves nothing to check.
const WIDTHS = [30n, 20n];
const PAST = 1n << 62n;
const INLINE = 40;

class Not extends Error {}

export function narrowLoops(ir: CoreIR): number {
  let made = 0;
  const n0 = ir.funcs.length;
  const lit = (v: bigint): SExpr => ({ k: "rt", fn: "i64.lit", args: [{ k: "int", v }] });
  // Only Float64s in and out, and nothing but computing on them.
  const FLOATS = new Set(["num", "bool", "local", "op", "if", "let", "attempt", "fail"]);
  const plain = (e: SExpr): boolean => FLOATS.has(e.k) && !(e.k === "attempt" && (e.resumes || e.spent)) && kids(e).every(plain);
  const onlyFloats = (j: number): boolean => {
    const f = ir.funcs[j];
    return f.result === "f64" && !f.partial && !f.spends && f.params.every((t) => t === "f64") && size(f.body) <= INLINE && plain(f.body);
  };

  // e with the checks its inputs' ranges answer taken out; `locals` grows
  // by what is written in. `into`: a call of a checked function of Ints.
  type Known = { e: SExpr; r?: Range };
  const rewriter = (locals: LType[], known: Map<number, Range>, into: (e: SExpr & { k: "call" }, args: Known[]) => SExpr | null) => {
    const ints = (lo: bigint, hi: bigint): Range => {
      if (lo <= -PAST || hi >= PAST) throw new Not();
      return { int: true, lo, hi };
    };
    const join = (a?: Range, b?: Range): Range | undefined => {
      if (a?.int && b?.int) return { int: true, lo: a.lo < b.lo ? a.lo : b.lo, hi: a.hi > b.hi ? a.hi : b.hi };
      return a && b && !a.int && !b.int ? { int: false, lo: Math.min(a.lo, b.lo), hi: Math.max(a.hi, b.hi) } : undefined;
    };
    const word = (o: string, ...args: SExpr[]) => op(o, ...args);
    const int = (k: Known) => { if (!k.r?.int) throw new Not(); return k.r; };
    const ends = (a: Range & { int: true }, b: Range & { int: true }): Range => {
      const xs = [a.lo * b.lo, a.lo * b.hi, a.hi * b.lo, a.hi * b.hi];
      return ints(xs.reduce((x, y) => (x < y ? x : y)), xs.reduce((x, y) => (x > y ? x : y)));
    };
    const same = (a: SExpr, b: SExpr) => a.k === "local" && b.k === "local" && a.i === b.i;
    // An Int worked out from counts, literals and an array's length, as an
    // int64: a tagged one asks its tag, with a call where it is a big one.
    // `lets`: the locals it takes, set first.
    const word64 = (e: SExpr, lets: [number, SExpr][]): Known | null => {
      if (e.k === "int" && e.v > -PAST && e.v < PAST) return { e: lit(e.v), r: { int: true, lo: e.v, hi: e.v } };
      if (e.k !== "rt") return null;
      if (e.fn === "i64.box" && e.args[0].k === "local" && known.get(e.args[0].i)?.int) return go(e.args[0]);
      if (/^array\.length\.a\d+$/.test(e.fn) && e.args[0].k === "local") {
        const at = locals.push("int") - 1;
        lets.push([at, { ...e, args: [{ ...e.args[0] }] }]);
        return { e: { k: "rt", fn: "i64.unbox", args: [{ k: "local", i: at }] }, r: { int: true, lo: 0n, hi: (1n << 32n) - 1n } };
      }
      if ((e.fn !== "int.add" && e.fn !== "int.sub") || e.args.length !== 2) return null;
      const a = word64(e.args[0], lets), b = a && word64(e.args[1], lets);
      if (!a?.r?.int || !b?.r?.int) return null;
      return e.fn === "int.add" ? { e: word("u64add", a.e, b.e), r: ints(a.r.lo + b.r.lo, a.r.hi + b.r.hi) } : { e: word("u64sub", a.e, b.e), r: ints(a.r.lo - b.r.hi, a.r.hi - b.r.lo) };
    };
    const go = (e: SExpr): Known => {
      switch (e.k) {
        case "local": return { e: { ...e }, r: known.get(e.i) };
        case "num": return { e: { ...e }, r: Number.isFinite(e.v) ? { int: false, lo: e.v, hi: e.v } : undefined };
        case "let": {
          const v = go(e.value);
          if (v.r) known.set(e.i, v.r);
          const b = go(e.body);
          return { e: { ...e, value: v.e, body: b.e }, r: b.r };
        }
        case "if": {
          const c = go(e.cond).e;
          if (c.k === "bool") return go(c.v ? e.then : e.else);
          const a = go(e.then), b = go(e.else);
          return { e: { ...e, cond: c, then: a.e, else: b.e }, r: join(a.r, b.r) };
        }
        case "attempt": {
          if (e.resumes || e.spent) break;
          const b = go(e.body);
          // An answer always: no attempt.
          if (!found(b.e, (x) => x.k === "fail" || !plain(x))) {
            if (b.r) known.set(e.res, b.r);
            const ok = go(e.ok);
            return { e: { k: "let", i: e.res, value: b.e, body: ok.e }, r: ok.r };
          }
          return { e: { ...e, body: b.e, ok: go(e.ok).e, otherwise: go(e.otherwise).e } };
        }
        case "op": {
          const xs = e.args.map(go), es = xs.map((x) => x.e);
          if (e.op === "not" && es[0].k === "bool") return { e: { k: "bool", v: !es[0].v } };
          if (e.op === "equal") {
            // x − x is 0 where x is finite; and two ranges apart.
            const [a, b] = xs, d = e.args[0];
            if (d.k === "op" && d.op === "sub" && same(d.args[0], d.args[1]) && d.args[0].k === "local" && known.get(d.args[0].i)?.int === false && b.r?.int === false && b.r.lo === 0 && b.r.hi === 0) return { e: { k: "bool", v: true } };
            if (a.r?.int === false && b.r?.int === false && (a.r.hi < b.r.lo || b.r.hi < a.r.lo)) return { e: { k: "bool", v: false } };
          }
          return { e: { ...e, args: es } };
        }
        case "rt": {
          if ((e.fn === "int.less" || e.fn === "int.equal") && e.args.length === 2) {
            const lets: [number, SExpr][] = [], ws = [word64(e.args[0], lets), word64(e.args[1], lets)];
            if (ws[0] && ws[1]) {
              const xs = ws.map((w) => { if (w!.e.k === "local" || (w!.e.k === "rt" && w!.e.fn === "i64.lit")) return w!.e; const at = locals.push("i64") - 1; lets.push([at, w!.e]); return { k: "local", i: at } as SExpr; });
              return { e: lets.reduceRight<SExpr>((body, [at, value]) => ({ k: "let", i: at, value, body }), { k: "rt", fn: e.fn === "int.less" ? "i64.less" : "i64.eq", args: xs }) };
            }
          }
          const xs = e.args.map(go), es = xs.map((x) => x.e);
          if (e.fn === "i64.lit") { const v = e.args[0]; return { e: { ...e, args: es }, r: v.k === "int" ? { int: true, lo: v.v, hi: v.v } : undefined }; }
          switch (e.fn) {
            case "i64.add": case "i64.addv": { const [a, b] = xs.map(int); return { e: word("u64add", ...es), r: ints(a.lo + b.lo, a.hi + b.hi) }; }
            case "i64.sub": case "i64.subv": { const [a, b] = xs.map(int); return { e: word("u64sub", ...es), r: ints(a.lo - b.hi, a.hi - b.lo) }; }
            case "i64.mulv": { const [a, b] = xs.map(int); return { e: word("u64mul", ...es), r: ends(a, b) }; }
            case "i64.muladdv": {
              const [x, k, c] = xs.map(int), m = ends(x, k) as Range & { int: true };
              return { e: word("u64add", word("u64mul", es[0], es[1]), es[2]), r: ints(m.lo + c.lo, m.hi + c.hi) };
            }
            case "i64.and": {
              const up = xs.flatMap((x) => (x.r?.int && x.r.lo >= 0n ? [x.r.hi] : []));
              return { e: { ...e, args: es }, r: up.length ? { int: true, lo: 0n, hi: up.reduce((a, b) => (a < b ? a : b)) } : undefined };
            }
            case "i64.shr": { const [a, k] = xs.map((x) => x.r); return { e: { ...e, args: es }, r: a?.int && k?.int && k.lo === k.hi && k.lo >= 0n ? { int: true, lo: a.lo >> k.lo, hi: a.hi >> k.lo } : undefined }; }
            case "i64.mod": { const m = xs[1].r; return { e: { ...e, args: es }, r: m?.int && m.lo === m.hi && m.lo > 0n ? { int: true, lo: 0n, hi: m.lo - 1n } : undefined }; }
            case "i64.toNumber": { const a = xs[0].r; return { e: { ...e, args: es }, r: a?.int ? { int: false, lo: Number(a.lo), hi: Number(a.hi) } : undefined }; }
          }
          return { e: { ...e, args: es } };
        }
        case "call": {
          const xs = e.args.map(go), put = into(e, xs);
          if (put) return { e: put };
          // A small function of Float64s, given one whose range is known
          // here and isn't there.
          if (!e.cps && xs.some((x, j) => x.r && !x.r.int && e.args[j].k !== "num") && onlyFloats(e.fn)) {
            const h = ir.funcs[e.fn], at = h.locals.map((t) => locals.push(t) - 1);
            xs.forEach((x, j) => { if (x.r) known.set(at[j], x.r); });
            const b = go(mapLocals(h.body, (i) => at[i]));
            return { e: xs.reduceRight<SExpr>((body, x, j) => ({ k: "let", i: at[j], value: x.e, body }), b.e), r: b.r };
          }
          return { e: { ...e, args: xs.map((x) => x.e) } };
        }
      }
      return { e: mapKids(e, (x) => go(x).e) };
    };
    return go;
  };

  for (let i = 0; i < n0; i++) {
    const f = ir.funcs[i];
    const counts = f.params.flatMap((t, j) => (t === "i64" ? [j] : []));
    if (!counts.length || f.bail !== undefined || f.multi || f.budgeted) continue;
    let loop = false, other = false, checked = false;
    const checks = (j: number) => { const g = ir.funcs[j]; return g.bail !== undefined && g.params.every((t) => t === "i64") && !calls(g.body, j); };
    (function walk(e: SExpr) {
      if (e.k === "call") { if (e.fn === i) { if (e.tail && !e.cps) loop = true; else other = true; } else if (!e.cps && checks(e.fn)) checked = true; }
      kids(e).forEach(walk);
    })(f.body);
    if (!loop || other || !checked) continue;
    for (const width of WIDTHS) {
      // The functions made for this width, kept only if all of it goes.
      const more: SFunc[] = [], base = ir.funcs.length;
      const into = (e: SExpr & { k: "call" }, args: Known[]): SExpr | null => {
        if (e.fn === i || e.cps || !checks(e.fn)) return null;
        const g = ir.funcs[e.fn], locals = [...g.locals], known = new Map<number, Range>();
        args.forEach((a, j) => { if (!a.r?.int) throw new Not(); known.set(j, a.r); });
        const body = rewriter(locals, known, () => null)(g.body).e;
        if (found(body, (x) => x.k === "rt" && /^i64\.\w+v$/.test(x.fn))) throw new Not();
        const { bail: _, ...rest } = g;
        more.push({ ...rest, name: `${g.name} small`, near: true, locals, body });
        return { ...e, fn: base + more.length - 1, args: args.map((a) => a.e) };
      };
      const locals = [...f.locals], known = new Map<number, Range>(counts.map((j) => [j, { int: true, lo: 0n, hi: (1n << width) - 1n }]));
      let body: SExpr;
      try { body = rewriter(locals, known, into)(f.body).e; } catch (e) { if (e instanceof Not) continue; throw e; }
      // The loop as it was, going round in itself.
      const was = base + more.length;
      const round = (e: SExpr): SExpr => { const r = mapKids(e, round); return r.k === "call" && r.fn === i ? { ...r, fn: was } : r; };
      const all = counts.map((j): SExpr => ({ k: "local", i: j })).reduce((a, b) => op("u64or", a, b));
      ir.funcs.push(...more, { ...f, name: `${f.name} as counted`, inner: true, body: round(f.body) });
      // Kept apart, as checked-once.ts's walks are: put into its caller,
      // gcc keeps the sum in memory again.
      ir.funcs[i] = {
        ...f, apart: true, locals,
        body: { k: "if", cond: op("u64less", all, lit(1n << width)), then: body, else: intoCopy({ ...f, locals }, { k: "call", fn: was, tail: true, args: f.params.map((_, j): SExpr => ({ k: "local", i: j })) }), t: f.result },
      };
      made++;
      break;
    }
  }
  return made;
}
