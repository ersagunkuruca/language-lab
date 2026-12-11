// node compiler/gaps/bench-tail-calls.mjs [N]: numbers in docs/design/targets/EFFECTS-ONE-FORM-2026-12-11.md, "Measured".
// How much continuation passing costs compiled JavaScript, which has no
// tail calls (EFFECTS-ONE-FORM-2026-12-11.md, "Costs and risks").
// Four ways to run the same loop of N performs of an effect:
//   direct     a handler's case called in place (evidence passing, a case
//              that answers in place): the fast path the note keeps.
//   cps-stack  continuation passing with plain JS calls: each rest a
//              closure called in tail position. JS grows its stack, so
//              this only runs for small N (it is the "no trampoline" bound).
//   cps-tramp  continuation passing with a trampoline: a call in tail
//              position returns a {fn, arg} to a driver loop.
//   gen        the rest as a generator resumed by a driver, as core-rt.ts's
//              heap copies (R.drive) run deep code today.
// Two workloads: State (get then put, a case that answers in place) and
// Emit, a case that takes the rest and calls it once (one-shot, as
// tumble's Animate), summing what's emitted.
const N = Number(process.argv[2] ?? 1e7);
const time = (name, f) => { f(); const t = performance.now(); const r = f(); const ms = performance.now() - t; return { name, ms, r }; };

// State: s = s + i, N times.
const stateDirect = () => { let s = 0; const h = { get: () => s, put: (v) => { s = v; } }; for (let i = 0; i < N; i++) h.put(h.get() + i); return s; };
const stateCpsStack = (n) => () => { let s = 0; const get = (k) => k(s), put = (v, k) => { s = v; return k(); }; const loop = (i) => (i === n ? s : get((x) => put(x + i, () => loop(i + 1)))); return loop(0); };
class TC { constructor(fn, arg) { this.fn = fn; this.arg = arg; } }
const drive = (r) => { while (r instanceof TC) r = r.fn(r.arg); return r; };
const stateCpsTramp = () => { let s = 0; const get = (k) => new TC(k, s), put = (v, k) => { s = v; return new TC(k, undefined); }; const loop = (i) => (i === N ? s : get((x) => put(x + i, () => new TC(loop, i + 1)))); return drive(loop(0)); };
const stateGen = () => { let s = 0; function* body() { for (let i = 0; i < N; i++) { const x = yield ["get"]; yield ["put", x + i]; } } const g = body(); let r = g.next(); while (!r.done) { const [op, v] = r.value; r = op === "get" ? g.next(s) : (s = v, g.next()); } return s; };

// Emit: the handler gets each emitted value and the rest; it adds the
// value and calls the rest once.
const emitDirect = () => { let sum = 0; const emit = (v) => { sum += v; }; for (let i = 0; i < N; i++) emit(i & 1023); return sum; };
const emitCpsStack = (n) => () => { let sum = 0; const emit = (v, k) => { sum += v; return k(); }; const loop = (i) => (i === n ? sum : emit(i & 1023, () => loop(i + 1))); return loop(0); };
const emitCpsTramp = () => { let sum = 0; const emit = (v, k) => { sum += v; return new TC(k, undefined); }; const loop = (i) => (i === N ? sum : emit(i & 1023, () => new TC(loop, i + 1))); return drive(loop(0)); };
const emitGen = () => { let sum = 0; function* body() { for (let i = 0; i < N; i++) yield i & 1023; } for (const v of body()) sum += v; return sum; };

// How deep plain continuation passing goes before JavaScript's stack runs out.
const deepest = () => { let lo = 1e3, hi = 1e7; while (hi - lo > 1e3) { const m = Math.floor((lo + hi) / 2); try { emitCpsStack(m)(); lo = m; } catch { hi = m; } } return lo; };
const depth = deepest(), small = Math.min(N, Math.floor(depth / 2));

const rows = [
  time("state direct", stateDirect), time("state cps-tramp", stateCpsTramp), time("state gen", stateGen),
  time("emit direct", emitDirect), time("emit cps-tramp", emitCpsTramp), time("emit gen", emitGen),
];
const smallRows = [time(`state cps-stack (N=${small})`, stateCpsStack(small)), time(`emit cps-stack (N=${small})`, emitCpsStack(small))];
console.log(`node ${process.version}, N = ${N}; plain CPS runs out of stack at about ${depth} nested rests`);
for (const r of rows) console.log(`${r.name.padEnd(18)} ${r.ms.toFixed(1).padStart(8)} ms  ${(r.ms * 1e6 / N).toFixed(1).padStart(6)} ns a perform`);
for (const r of smallRows) console.log(`${r.name.padEnd(30)} ${(r.ms * 1e6 / small).toFixed(1).padStart(6)} ns a perform`);
