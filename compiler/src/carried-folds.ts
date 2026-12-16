// A fold carrying a value along the items (I1250, GAPS round 28 D1): a
// definition whose body is a fold over one of its inputs, every case a
// function of the value carried, the folded rest only ever called with
// the next value,
//
//   row from(cols, c) = fold cols
//     nil → (left) => nil
//     cons(col, others) with go → (left) => …; cons(cell, go(cell))
//
// made a definition that takes the carried value as an input and calls
// itself on the rest,
//
//   row from carried(cols, c, left) = match cols
//     nil → nil
//     cons(col, others) → …; cons(cell, row from carried(others, c, cell))
//
// with `row from(cols, c)` the function `(left) => row from carried(cols,
// c, left)`, and a call `row from(cols, c)(left)` a call of the new one.
// The fold made a closure per item first, then called through them, one
// call deeper per item (past a thousand deep, JavaScript's heap copies);
// as plain recursion it is the loop the lowering makes of a tail call,
// and of `cons(x, f(…))` written front to back (C24). The program is
// checked again; where it doesn't check it is left as it was.

import type { Code, Id, Node, NodeOf } from "../../ters/src/model.ts";
import { freshId, isCall, copyNodes, nodeEntries, subtree } from "../../ters/src/model.ts";
import type { Names } from "../../ters/src/presentation.ts";
import { infer, type Info } from "../../ters/src/lang/infer.ts";
import { LIBRARY } from "../../ters/src/lang/library.ts";
import { envSet } from "./zero-parts.ts";

type Carried = { def: Id; lam: NodeOf<"lambda">; fold: NodeOf<"fold">; at: number; k: number };

// A definition so, or null.
function carriedOf(code: Code, d: Id): Carried | null {
  const def = code.nodes[d];
  if (def?.kind !== "def" || !def.body || LIBRARY.code.nodes[d]) return null;
  const lam = code.nodes[def.body];
  if (lam?.kind !== "lambda" || lam.results) return null;
  const fold = code.nodes[lam.body];
  if (fold?.kind !== "fold") return null;
  const s = code.nodes[fold.scrutinee];
  const at = s?.kind === "ref" ? lam.params.indexOf(s.target) : -1;
  if (at < 0) return null;
  let k = -1;
  for (const a of fold.arms) {
    const arm = code.nodes[a];
    if (arm?.kind !== "arm" || arm.value) return null;
    const f = code.nodes[arm.body];
    if (f?.kind !== "lambda" || f.results || !f.params.length || (k >= 0 && f.params.length !== k)) return null;
    k = f.params.length;
  }
  if (k < 1) return null;
  // Each folded rest only called, with the carried values.
  const results = new Set(fold.arms.flatMap((a) => (code.nodes[a] as NodeOf<"arm">).results.filter((r): r is Id => !!r)));
  const called = new Set<Id>();
  for (const x of subtree(code, lam.body)) {
    const n = code.nodes[x];
    if (!isCall(n) || !n.args) continue;
    const fn = code.nodes[n.fn];
    if (fn?.kind === "ref" && results.has(fn.target)) { if (n.args.length !== k) return null; called.add(n.fn); }
  }
  for (const x of subtree(code, lam.body)) {
    const n = code.nodes[x];
    if (n.kind === "ref" && results.has(n.target) && !called.has(x)) return null;
  }
  return { def: d, lam, fold, at, k };
}

export function carriedFolds(code: Code, names: Names): { code: Code; names: Names; made: Id[] } {
  const found = code.defs.map((d) => carriedOf(code, d)).filter((c): c is Carried => !!c);
  if (!found.length) return { code, names, made: [] };
  const out: Code = { nodes: copyNodes(code.nodes), defs: [...code.defs] };
  const more: Names = {};
  const add = (x: Omit<Node, "id">) => { const nid = freshId(); out.nodes[nid] = { id: nid, ...x } as Node; return nid; };
  const ref = (t: Id) => add({ kind: "ref", target: t } as Omit<Node, "id">);
  const made = new Map<Id, { to: Id; inputs: number; k: number }>();
  for (const c of found) {
    const name = names[c.def] ?? "fold";
    const to = freshId();
    more[to] = `${name} carried`;
    // The carried values: one binder for each, the cases' own read as them.
    const qs = Array.from({ length: c.k }, (_, j) => { const b = add({ kind: "binder" } as Omit<Node, "id">); more[b] = names[(code.nodes[(code.nodes[c.fold.arms[0]] as NodeOf<"arm">).body] as NodeOf<"lambda">).params[j]] ?? `carried${j}`; return b; });
    const arms: Id[] = [];
    for (const a of c.fold.arms) {
      const arm = code.nodes[a] as NodeOf<"arm">;
      const f = code.nodes[arm.body] as NodeOf<"lambda">;
      const own = new Map(f.params.map((p, j) => [p, qs[j]]));
      const rests = new Map(arm.results.flatMap((r, i): [Id, Id][] => (r ? [[r, arm.binds[i]]] : [])));
      for (const x of subtree(code, f.body)) {
        const n = out.nodes[x];
        if (n.kind === "ref" && own.has(n.target)) out.nodes[x] = { ...n, target: own.get(n.target)! };
        else if (isCall(n) && n.args) {
          const fn = code.nodes[n.fn];
          if (fn?.kind !== "ref" || !rests.has(fn.target)) continue;
          const inputs = c.lam.params.map((p, i) => ref(i === c.at ? rests.get(fn.target)! : p));
          out.nodes[x] = { ...n, fn: ref(to), args: [...inputs, ...n.args] } as Node;
        }
      }
      out.nodes[a] = { ...arm, results: [], body: f.body };
      arms.push(a);
    }
    const match = add({ kind: "match", scrutinee: c.fold.scrutinee, arms, otherwise: null } as Omit<Node, "id">);
    out.nodes[to] = { id: to, kind: "def", body: add({ kind: "lambda", params: [...c.lam.params, ...qs], body: match } as Omit<Node, "id">) };
    out.defs.push(to);
    // The definition as written: a function of the carried values.
    const ps = c.lam.params.map((p) => { const b = add({ kind: "binder" } as Omit<Node, "id">); more[b] = names[p] ?? "x"; return b; });
    const qs2 = qs.map((q) => { const b = add({ kind: "binder" } as Omit<Node, "id">); more[b] = more[q]; return b; });
    const inner = add({ kind: "lambda", params: qs2, body: add({ kind: "call", fn: ref(to), args: [...ps, ...qs2].map(ref) } as Omit<Node, "id">) } as Omit<Node, "id">);
    out.nodes[c.lam.id] = { ...c.lam, params: ps, body: inner };
    made.set(c.def, { to, inputs: ps.length, k: c.k });
  }
  // f(a…)(b…) a call of f's carried definition.
  for (const [id, n] of nodeEntries(out.nodes)) {
    if (!isCall(n) || !n.args) continue;
    const head = out.nodes[n.fn];
    if (!head || !isCall(head) || !head.args) continue;
    const fn = out.nodes[head.fn];
    const m = fn?.kind === "ref" ? made.get(fn.target) : undefined;
    if (!m || head.args.length !== m.inputs || n.args.length !== m.k) continue;
    out.nodes[id] = { ...n, fn: ref(m.to), args: [...head.args, ...n.args] } as Node;
  }
  return { code: out, names: { ...names, ...more }, made: [...made.keys()] };
}

export function withCarriedFolds(code: Code, info: Info, names: Names): { code: Code; info: Info; names: Names } {
  if (envSet("TERS_NO_CARRIED_FOLDS")) return { code, info, names };
  const r = carriedFolds(code, names);
  if (!r.made.length) return { code, info, names };
  const checked = infer(r.code, r.names, undefined, info.options);
  if (envSet("TERS_CARRIED_DEBUG")) console.error(`carried folds: ${r.made.map((d) => names[d] ?? d).join(", ")}${checked.errors.length > info.errors.length ? " (doesn't check, left)" : ""}`);
  return checked.errors.length <= info.errors.length ? { code: r.code, info: checked, names: r.names } : { code, info, names };
}
