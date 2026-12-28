// What a stage made of one definition from another's body: a copy of it put
// in place or given a definition of its own, an inverse worked out from it,
// a search that asks whether it can fail. A pass says so as it reads
// (`readBody`), and a stage taken again for an edited definition only
// (compiler/src/edited-again.ts) is run whole when that one was read. What
// is read of a definition's type needs no saying: an edit that changes the
// type runs the stage whole anyway.
import type { Id } from "../model.ts";

let into: { ids: Set<Id>; all: boolean } | null = null;
export const readBody = (d: Id): void => void into?.ids.add(d);
export const readBodies = (ds: Iterable<Id>): void => { if (into) for (const d of ds) into.ids.add(d); };
// What was made may depend on any of the program's.
export const readAllBodies = (): void => { if (into) into.all = true; };
export interface BodiesRead { ids: ReadonlySet<Id>; all: boolean }
export function bodiesRead<T>(f: () => T): { result: T; read: BodiesRead } {
  const outer = into, mine = { ids: new Set<Id>(), all: false };
  into = mine;
  try { return { result: f(), read: mine }; } finally {
    into = outer;
    if (outer) { for (const d of mine.ids) outer.ids.add(d); outer.all ||= mine.all; }
  }
}
