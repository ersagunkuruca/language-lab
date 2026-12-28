// What a pass worked out of one function, kept by its body: a pass over the
// whole program that goes function by function looks at a function's body
// and at some facts of the functions it calls, so its answer for the body
// at those facts stands wherever both are the same again: in a later round
// of the pass, in a later pass, or in the next compile, whose functions
// that say the same are the same objects (ir-again.ts settle). Facts are
// written out as text; an answer never hangs on anything else.
import type { CoreIR, LType, SExpr, SFunc } from "./scalar.ts";
import { kids } from "./scalar.ts";

// What a body names, read once.
export interface Named {
  // The functions called, or made closures of, each once.
  fns: number[];
  // The function types applied, by key, each once.
  applied: string[];
  calls: (SExpr & { k: "call" })[];
}
interface OfBody { i: number; locals: LType[]; caps: object; named: Named; answers: Map<string, unknown> }
const ofBody = new WeakMap<SExpr, OfBody>();

// The shapes' captures' types: a token, the same while they are.
let lastCaps: { of: LType[][]; token: object } = { of: [], token: {} };
const sameTypes = (a: readonly LType[], b: readonly LType[]) => a.length === b.length && a.every((t, i) => t === b[i]);
function capsOf(ir: CoreIR): object {
  const of = ir.shapes.map((s) => s.caps);
  if (of.length !== lastCaps.of.length || !of.every((c, i) => sameTypes(c, lastCaps.of[i]))) lastCaps = { of: of.map((c) => [...c]), token: {} };
  return lastCaps.token;
}

export function named(body: SExpr): Named {
  const fns = new Set<number>(), applied = new Set<string>(), calls: Named["calls"] = [];
  const look = (e: SExpr): void => {
    if (e.k === "call") { fns.add(e.fn); calls.push(e); }
    if (e.k === "closure") fns.add(e.fn);
    if (e.k === "apply") applied.add(e.t.key);
    kids(e).forEach(look);
  };
  look(body);
  return { fns: [...fns], applied: [...applied], calls };
}

// The answers kept of each of these functions, for one run of a pass.
export function bodyFacts(ir: CoreIR): (i: number) => { named: Named; at: <T>(key: string, make: () => T) => T } {
  const caps = capsOf(ir);
  const mine: ({ named: Named; at: <T>(key: string, make: () => T) => T } | undefined)[] = [];
  const of = (g: SFunc, i: number) => {
    let k = ofBody.get(g.body);
    if (!k || k.i !== i || k.caps !== caps || !sameTypes(k.locals, g.locals)) ofBody.set(g.body, (k = { i, locals: [...g.locals], caps, named: k?.named ?? named(g.body), answers: new Map() }));
    const answers = k.answers;
    return {
      named: k.named,
      at: <T>(key: string, make: () => T): T => {
        if (answers.has(key)) return answers.get(key) as T;
        const v = make();
        if (answers.size >= 24) answers.clear();
        answers.set(key, v);
        return v;
      },
    };
  };
  return (i) => (mine[i] ??= of(ir.funcs[i], i));
}
