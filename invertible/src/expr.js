// Expression trees. A relation is a set of equations over these trees, and
// every derived inverse the solver finds is also returned as one of these
// trees, so it can be printed, evaluated, or differentiated like any other.
//
//   { k: 'num', v, name? }      numeric constant (name is used for printing, e.g. π)
//   { k: 'var', name }          variable (port, internal variable, or branch index k1, k2...)
//   { k: 'call', f, args }      application of a primitive from FN

export const num = (v, name) => (name ? { k: 'num', v, name } : { k: 'num', v });
export const v = (name) => ({ k: 'var', name });
export const call = (f, ...args) => ({ k: 'call', f, args });

export const PI = num(Math.PI, 'π');
export const TWO_PI = num(2 * Math.PI, '2π');

export const add = (a, b) => call('add', a, b);
export const sub = (a, b) => call('sub', a, b);
export const mul = (a, b) => call('mul', a, b);
export const div = (a, b) => call('div', a, b);
export const neg = (a) => call('neg', a);
export const pow = (a, b) => call('pow', a, b);
const f1 = (f) => (a) => call(f, a);
export const sqrt = f1('sqrt');
export const sin = f1('sin');
export const cos = f1('cos');
export const tan = f1('tan');
export const asin = f1('asin');
export const acos = f1('acos');
export const atan = f1('atan');
export const exp = f1('exp');
export const log = f1('log');
export const abs = f1('abs');
export const atan2 = (y, x) => call('atan2', y, x);

const isNum = (e, x) => e.k === 'num' && (x === undefined || e.v === x);

// A branch is one way to undo a primitive: the value for the argument, any
// integer parameters it is indexed by (e.g. the k in asin(y) + 2πk), guards
// (expressions that must be >= 0 for the branch to be valid), and `free`
// conditions: groups of expressions that, when all zero, leave the argument
// unconstrained (0·x = 0 holds for every x, so x is free, not NaN).
// The first branch of every inverse is the canonical one.
const branch = (expr, { params = [], guards = [], free = [] } = {}) => ({ expr, params, guards, free });

// Each primitive declares how to evaluate itself, how to print itself, how to
// undo itself in each argument (`inv[i](y, args, fresh)` returns the branches
// for args[i] given the result y and the other arguments), and its partial
// derivatives. Nothing else in the solver knows about specific functions.
// +, − and negate are one relation, the balance a + b = total (atoms.js),
// each a direction of it: + finds total from a and b, − finds a from total
// and b, negate finds b from a with total 0 (CONFUSING item 9, L244). Their
// evaluation, inverses and derivatives below are read off that one
// relation, not written three times: an inverse in an input is the
// direction that finds that port from the others, and a derivative is the
// balance's coefficients (each addend +1, the total −1), −c_in / c_out.
const BALANCE = { a: 1, b: 1, total: -1 };
// How each port is found from the others: the balance solved for it.
const SOLVE = {
  total: { eval: ({ a, b }) => a + b, expr: ({ a, b }) => add(a, b) },
  a: { eval: ({ b, total }) => total - b, expr: ({ b, total }) => sub(total, b) },
  b: { eval: ({ a, total }) => total - a, expr: ({ a, total }) => sub(total, a) },
};
// A direction: the port it finds, the ports its inputs are, in order, and
// the ports it holds fixed.
export const BALANCE_DIRECTIONS = {
  add: { out: 'total', ins: ['a', 'b'], fixed: {} },
  sub: { out: 'a', ins: ['total', 'b'], fixed: {} },
  neg: { out: 'b', ins: ['a'], fixed: { total: 0 } },
};
// 0 − x is −x, as negate's own direction gives it.
const minus = (e) => (e.k === 'call' && e.f === 'sub' && isNum(e.args[0], 0) ? neg(e.args[1]) : e);
function direction({ out, ins, fixed }) {
  const ports = (args, y) => ({ ...Object.fromEntries(Object.entries(fixed).map(([p, x]) => [p, num(x)])), ...Object.fromEntries(ins.map((p, i) => [p, args[i]])), [out]: y });
  return {
    // Its arity is its inputs' count (prelude.ts reads eval.length).
    // With a total held at 0, the direction is −x itself, IEEE negation:
    // 0 − 0 is +0 where negate gives −0.
    // The ports are put in one object kept for the direction, not a new
    // one per call: the interpreter's + and − ran through here (L281j).
    eval: ins.length === 1
      ? (out === 'b' && fixed.total === 0 ? (x) => -x : (() => { const at = { ...fixed }, solve = SOLVE[out].eval; return (x) => { at[ins[0]] = x; return solve(at); }; })())
      : (() => { const at = { ...fixed }, solve = SOLVE[out].eval; return (x, y) => { at[ins[0]] = x; at[ins[1]] = y; return solve(at); }; })(),
    // Input i, given the result y and the other inputs: the balance solved for its port.
    inv: ins.map((p, i) => (y, args) => [branch(minus(SOLVE[p].expr(ports(args.map((x, j) => (j === i ? undefined : x)), y))))]),
    d: ins.map((p) => () => num(-BALANCE[p] / BALANCE[out])),
  };
}

export const FN = {
  add: { ...direction(BALANCE_DIRECTIONS.add), infix: '+', prec: 1 },
  sub: { ...direction(BALANCE_DIRECTIONS.sub), infix: '−', prec: 1 },
  mul: {
    eval: (a, b) => a * b, infix: '·', prec: 2,
    inv: [(y, [, b]) => [branch(div(y, b), { free: [[b, y]] })], (y, [a]) => [branch(div(y, a), { free: [[a, y]] })]],
    d: [([, b]) => b, ([a]) => a],
  },
  div: {
    eval: (a, b) => a / b, infix: '/', prec: 2,
    inv: [(y, [, b]) => [branch(mul(y, b))], (y, [a]) => [branch(div(a, y), { free: [[a, y]] })]],
    d: [([, b]) => div(num(1), b), ([a, b]) => neg(div(a, pow(b, num(2))))],
  },
  neg: { ...direction(BALANCE_DIRECTIONS.neg), prefix: '−', prec: 3 },
  pow: {
    eval: (a, b) => a ** b, infix: '^', prec: 4,
    inv: [
      (y, [, b]) => {
        if (isNum(b, 2)) return [branch(sqrt(y)), branch(neg(sqrt(y)))];
        if (isNum(b) && Number.isInteger(b.v) && b.v % 2 === 0) {
          const r = pow(y, num(1 / b.v));
          return [branch(r), branch(neg(r))];
        }
        return [branch(pow(y, div(num(1), b)))];
      },
      (y, [a]) => [branch(div(log(y), log(a)))],
    ],
    d: [([a, b]) => mul(b, pow(a, sub(b, num(1)))), ([a, b]) => mul(pow(a, b), log(a))],
  },
  sqrt: {
    eval: Math.sqrt,
    inv: [(y) => [branch(pow(y, num(2)), { guards: [y] })]],
    d: [([a]) => div(num(1), mul(num(2), sqrt(a)))],
  },
  abs: {
    eval: Math.abs,
    inv: [(y) => [branch(y, { guards: [y] }), branch(neg(y), { guards: [y] })]],
    d: [([a]) => div(a, abs(a))],
  },
  exp: {
    eval: Math.exp,
    inv: [(y) => [branch(log(y))]],
    d: [([a]) => exp(a)],
  },
  log: {
    eval: Math.log,
    inv: [(y) => [branch(exp(y))]],
    d: [([a]) => div(num(1), a)],
  },
  sin: {
    eval: Math.sin,
    inv: [(y, _, fresh) => {
      const k = fresh();
      return [
        branch(add(asin(y), mul(TWO_PI, v(k))), { params: [k] }),
        branch(add(sub(PI, asin(y)), mul(TWO_PI, v(k))), { params: [k] }),
      ];
    }],
    d: [([a]) => cos(a)],
  },
  cos: {
    eval: Math.cos,
    inv: [(y, _, fresh) => {
      const k = fresh();
      return [
        branch(add(acos(y), mul(TWO_PI, v(k))), { params: [k] }),
        branch(add(neg(acos(y)), mul(TWO_PI, v(k))), { params: [k] }),
      ];
    }],
    d: [([a]) => neg(sin(a))],
  },
  tan: {
    eval: Math.tan,
    inv: [(y, _, fresh) => {
      const k = fresh();
      return [branch(add(atan(y), mul(PI, v(k))), { params: [k] })];
    }],
    d: [([a]) => div(num(1), pow(cos(a), num(2)))],
  },
  // The inverse trig functions are themselves invertible, but only on their
  // principal range, which the guards encode.
  asin: {
    eval: Math.asin,
    inv: [(y) => [branch(sin(y), { guards: [sub(div(PI, num(2)), abs(y))] })]],
    d: [([a]) => div(num(1), sqrt(sub(num(1), pow(a, num(2)))))],
  },
  acos: {
    eval: Math.acos,
    inv: [(y) => [branch(cos(y), { guards: [y, sub(PI, y)] })]],
    d: [([a]) => neg(div(num(1), sqrt(sub(num(1), pow(a, num(2))))))],
  },
  atan: {
    eval: Math.atan,
    inv: [(y) => [branch(tan(y), { guards: [sub(div(PI, num(2)), abs(y))] })]],
    d: [([a]) => div(num(1), add(num(1), pow(a, num(2))))],
  },
  // The angle of the point (x, y). Given the angle and one coordinate, the
  // other lies on the ray at that angle: y = x·tan θ, valid only where x has
  // the sign of cos θ (else the point is on the opposite ray), and likewise
  // for x. With only the angle known, the point is anywhere on the ray.
  atan2: {
    eval: Math.atan2,
    inv: [
      (t, [, x]) => [branch(mul(x, tan(t)), { guards: [mul(x, cos(t))] })],
      (t, [y]) => [branch(div(y, tan(t)), { guards: [mul(y, sin(t))] })],
    ],
    d: [
      ([y, x]) => div(x, add(pow(x, num(2)), pow(y, num(2)))),
      ([y, x]) => neg(div(y, add(pow(x, num(2)), pow(y, num(2))))),
    ],
  },
};

export function evaluate(e, env) {
  switch (e.k) {
    case 'num': return e.v;
    case 'var': {
      if (!(e.name in env)) throw new Error(`unbound variable ${e.name}`);
      return env[e.name];
    }
    case 'call': return FN[e.f].eval(...e.args.map((a) => evaluate(a, env)));
  }
}

export function vars(e, out = new Set()) {
  if (e.k === 'var') out.add(e.name);
  else if (e.k === 'call') e.args.forEach((a) => vars(a, out));
  return out;
}

export function countVar(e, name) {
  if (e.k === 'var') return e.name === name ? 1 : 0;
  if (e.k === 'call') return e.args.reduce((n, a) => n + countVar(a, name), 0);
  return 0;
}

export function substitute(e, map) {
  if (e.k === 'var') return map[e.name] ?? e;
  if (e.k === 'call') return { ...e, args: e.args.map((a) => substitute(a, map)) };
  return e;
}

export function rename(e, fn) {
  if (e.k === 'var') return v(fn(e.name));
  if (e.k === 'call') return { ...e, args: e.args.map((a) => rename(a, fn)) };
  return e;
}

// The same tree. Not by how it is shown: show writes six digits of a number.
const same = (a, b) => a === b || (a.k === b.k && (a.k === 'num' ? Object.is(a.v, b.v) : a.k === 'var' ? a.name === b.name : a.f === b.f && a.args.every((x, i) => same(x, b.args[i]))));

// Light algebraic cleanup: constant folding and identity elements. Enough to
// keep derived inverses readable; not a computer algebra system.
export function simplify(e) {
  if (e.k !== 'call') return e;
  const args = e.args.map(simplify);
  const [a, b] = args;
  if (args.every((x) => x.k === 'num' && !x.name)) {
    const r = FN[e.f].eval(...args.map((x) => x.v));
    if (Number.isInteger(r)) return num(r);
  }
  switch (e.f) {
    case 'add':
      if (isNum(a, 0)) return b;
      if (isNum(b, 0)) return a;
      if (b.k === 'call' && b.f === 'neg') return simplify(sub(a, b.args[0]));
      break;
    case 'sub':
      if (isNum(b, 0)) return a;
      if (isNum(a, 0)) return simplify(neg(b));
      if (b.k === 'call' && b.f === 'neg') return simplify(add(a, b.args[0]));
      break;
    case 'mul':
      if (isNum(a, 0) || isNum(b, 0)) return num(0);
      if (same(a, b)) return pow(a, num(2)); // x·x → x^2, so it can be undone
      if (isNum(a, 1)) return b;
      if (isNum(b, 1)) return a;
      if (isNum(a, -1)) return simplify(neg(b));
      if (isNum(b, -1)) return simplify(neg(a));
      break;
    case 'div':
      if (isNum(b, 1)) return a;
      if (isNum(a, 0)) return num(0);
      break;
    case 'neg':
      if (a.k === 'call' && a.f === 'neg') return a.args[0];
      if (isNum(a) && !a.name) return num(-a.v);
      break;
    case 'pow':
      if (isNum(b, 1)) return a;
      if (isNum(b, 0)) return num(1);
      break;
  }
  return { ...e, args };
}

// Symbolic derivative: functions are not opaque, so differentiation is just
// another traversal of the same tree (used by the numeric fallback solver).
export function derive(e, x) {
  if (e.k === 'num') return num(0);
  if (e.k === 'var') return num(e.name === x ? 1 : 0);
  const terms = e.args.map((a, i) => {
    const da = simplify(derive(a, x));
    if (isNum(da, 0)) return null;
    return mul(FN[e.f].d[i](e.args), da);
  }).filter(Boolean);
  if (!terms.length) return num(0);
  return simplify(terms.reduce((s, t) => add(s, t)));
}

const SUBSCRIPT = '₀₁₂₃₄₅₆₇₈₉';
function fmtName(name) {
  // branch parameters k1, k2 print as k₁, k₂
  const m = /^#k(\d+)$/.exec(name);
  if (m) return 'k' + [...m[1]].map((d) => SUBSCRIPT[d]).join('');
  return name;
}

export function fmtNum(x) {
  if (Number.isInteger(x)) return String(x);
  return String(+x.toPrecision(6));
}

export function show(e, parentPrec = 0) {
  switch (e.k) {
    case 'num': {
      const s = e.name ?? fmtNum(e.v);
      return e.v < 0 && parentPrec > 0 ? `(${s})` : s;
    }
    case 'var': return fmtName(e.name);
    case 'call': {
      const spec = FN[e.f];
      let s, prec;
      if (spec.infix) {
        prec = spec.prec;
        const right = e.f === 'pow' ? prec : prec + 1; // left-assoc except ^
        const left = e.f === 'pow' ? prec + 1 : prec;
        const sep = e.f === 'pow' ? '^' : ` ${spec.infix} `;
        // print a·k as "a·k" but 2π·k₁ nicer without the dot
        if (e.f === 'mul' && e.args[0].k === 'num' && e.args[1].k === 'var') {
          s = `${show(e.args[0], prec)}${show(e.args[1], prec)}`;
        } else {
          s = `${show(e.args[0], left)}${sep}${show(e.args[1], right)}`;
        }
      } else if (spec.prefix) {
        prec = spec.prec;
        s = `${spec.prefix}${show(e.args[0], prec)}`;
      } else {
        prec = 10;
        s = `${e.f}(${e.args.map((a) => show(a, 0)).join(', ')})`;
      }
      return prec < parentPrec ? `(${s})` : s;
    }
  }
}
