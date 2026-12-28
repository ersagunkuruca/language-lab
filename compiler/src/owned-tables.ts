// A put or a remove on a hash table written in place where nobody else can
// see the table it was given (IN-PLACE.md step 2, C71's other half): std's
// Table keeps every version a value (Baker's shallow binding), so each
// change makes a new newest version and turns the old one into the change
// back to it. Where holders.ts says the table a put or a remove is given
// has one holder, and the change is the last to use it, no old version is
// read again, and the change is written into the one it was given (std.ts
// `changeOwned`): no version, no undo record, the entries' sorted list
// dropped. swarm's map of motes, changed several times a tick, made a
// version and a record each. Decided per value (C327f), not by type over
// the program's source as one-holder.ts did.

import type { Id } from "../../ters/src/model.ts";
import { holders, renamed, type SharedHolders } from "./holders.ts";
import type { CoreIR, SExpr } from "./scalar.ts";
import { replaceNodes } from "./sexpr.ts";

const CHANGE = /^table\.(put|remove)\.t(\d+)$/;

// shared: holders() of main's functions, worked out once for the passes
// that read it (holders.ts sharedHolders).
export function ownedTables(ir: CoreIR, main: Id, shared?: SharedHolders): number {
  const roots = ir.funcs.flatMap((g, i) => (g.def === main && !g.inner ? [i] : []));
  const to = new Map<SExpr, (e: SExpr) => SExpr>();
  for (const e of (shared ?? (() => holders(ir, roots)))().owned) if (e.k === "rt" && CHANGE.test(e.fn)) to.set(e, renamed(CHANGE, "table.$1Owned.t$2"));
  const moved = replaceNodes(ir, to);
  shared?.moved(moved);
  return to.size;
}
