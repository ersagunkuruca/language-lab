// Whether every `with state` a program reaches can keep its state in a cell
// (scalar.ts stateCell, I583b) and give what the prelude's handler gives,
// which passes the state along to the rest of the action at each operation
// (I1610: satchel reads its bits so, a closure made for each of them).
//
// The two differ only where a rest is run once per path of a search, later or
// never: the handler gives each its own state, a cell one to all. So a program's states
// go in cells where
// - no handler it reaches takes the rest of an operation, but with state's;
// - each with state is called with its action written in place, which does
//   nothing but read and write the state, stop, run long, or ask the world for
//   what it answers at once (its files, printing): no choice goes out past it;
// - nothing that takes a function of no inputs (a search, an attempt, a task)
//   is given one that reads or writes the state.

import { isCall, subtree, type Code, type Id, type NodeOf } from "../../ters/src/model.ts";
import type { Info } from "../../ters/src/lang/infer.ts";
import { ABORT, STATE, STATE_OPS } from "../../ters/src/lang/std-ids.ts";
import { CONSOLE, DIVERGE, FILES } from "../../ters/src/lang/types.ts";
import { PRELUDE_DEFS } from "../../ters/src/lang/prelude-ids.ts";
import { laterOps } from "../../ters/src/lang/later-ops.ts";
import { ownEffects } from "../../ters/src/lang/pure-branches.ts";
import { reachedFrom } from "../../ters/src/lang/reached.ts";

const WITH_STATE = PRELUDE_DEFS["with state"];
const AT_ONCE: ReadonlySet<Id> = new Set([STATE, ABORT, CONSOLE, FILES, DIVERGE]);

export function statesInCells(code: Code, info: Info, roots: Id[], originalOf: (d: Id) => Id): boolean {
  if (!code.defs.some((d) => originalOf(d) === WITH_STATE)) return false;
  const near = reachedFrom(code, roots);
  const later = laterOps(code), ops = new Set<Id>(Object.values(STATE_OPS));
  let found = false;
  for (const d of near.defs) {
    if (originalOf(d) === WITH_STATE) continue;
    const def = code.nodes[d] as NodeOf<"def"> | undefined;
    if (!def?.body || code.nodes[def.body]?.kind === "typedef") continue;
    const called = new Set<Id>();
    for (const id of subtree(code, def.body)) {
      const n = code.nodes[id];
      if (n?.kind === "arm" && (later.has(n.variant) || ops.has(n.variant))) return false;
      if (isCall(n)) {
        const f = code.nodes[n.fn], state = f?.kind === "ref" && originalOf(f.target) === WITH_STATE;
        if (state) {
          const a = n.args.length === 2 ? code.nodes[n.args[1]] : undefined;
          const own = a?.kind === "lambda" && !a.params.length ? ownEffects(code, info, a.body) : null;
          if (!own || ![...own].every((e) => AT_ONCE.has(e))) return false;
          called.add(n.fn);
          found = true;
        }
        for (const [j, x] of n.args.entries()) if (!(state && j === 1) && changes(code, info, x)) return false;
      }
      if (n?.kind === "ref" && !called.has(id) && originalOf(n.target) === WITH_STATE) return false;
    }
  }
  return found;
}

// Whether x is a function of no inputs that may read or write the state.
function changes(code: Code, info: Info, x: Id): boolean {
  const t = info.typeOf.get(x), ft = t && info.subst ? info.subst.zonk(t) : t;
  if (ft?.t !== "fn" || ft.params.length || !(info.subst ? info.subst.resolveRow(ft.eff) : ft.eff).effs.includes(STATE)) return false;
  // Its row is what is around it too, so what it does itself decides.
  const n = code.nodes[x], own = n?.kind === "lambda" ? ownEffects(code, info, n.body) : null;
  return !own || own.has(STATE);
}
