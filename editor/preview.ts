// What an edit that takes something out would do, shown before it's done
// (I9048, asked for by an outside review 2026-12-26): while its button or
// menu item is pointed at, the parts that would go fade and the parts kept
// loose are ringed, in the graph and the text alike.
import { subtree, type Code, type Id } from "../ters/src/model.ts";
import type { LooseEdit } from "./typed.ts";

export interface Before { code: Code; def: Id; loose?: Record<Id, Id> }

// Of the part `id` and all in it: what's gone after `r`, and what is still
// there, in the definition or loose beside it.
export function outcome({ code, def, loose = {} }: Before, id: Id, r: LooseEdit): { gone: Id[]; kept: Id[] } {
  if (!r.ok) return { gone: [], kept: [] };
  const next = r.code, of = r.of ?? loose;
  const left = new Set([def, ...Object.keys(of).filter((x) => of[x] === def && next.nodes[x])].flatMap((x) => subtree(next, x)));
  const same = (x: Id) => left.has(x) && next.nodes[x].kind === code.nodes[x].kind;
  const own = subtree(code, id);
  return { gone: own.filter((x) => !same(x)), kept: own.filter((x) => x !== id && same(x)) };
}

const unmark = () => { for (const el of document.querySelectorAll(".goes, .stays")) el.classList.remove("goes", "stays"); };

function mark({ gone, kept }: { gone: Id[]; kept: Id[] }) {
  for (const [cls, ids] of [["goes", gone], ["stays", kept]] as const)
    for (const x of ids) for (const el of document.querySelectorAll(`[data-id="${CSS.escape(x)}"]`)) {
      el.classList.add(cls);
      // A graph node's label is beside its box, in the same group.
      if (cls === "goes" && el.parentElement?.tagName === "g") for (const t of el.parentElement.querySelectorAll(":scope > text")) t.classList.add(cls);
    }
}

// The edit is tried once the pointer rests: it can take a few hundred
// milliseconds on a big program, and a pointer passes over items (I128).
export function previewed<E extends HTMLElement>(b: E, before: () => Before, id: Id, edit: () => LooseEdit): E {
  let marks: ReturnType<typeof outcome> | null = null, timer = 0, on = false;
  // Escape closes a menu without its item being left: the marks go too.
  const watch = () => { if (!b.isConnected) { on = false; unmark(); } else if (on) requestAnimationFrame(watch); };
  const show = () => {
    clearTimeout(timer);
    timer = window.setTimeout(() => {
      if (!b.isConnected) return;
      try { marks ??= outcome(before(), id, edit()); } catch { return; }
      unmark();
      mark(marks);
      on = true;
      watch();
    }, 100);
  };
  const hide = () => { clearTimeout(timer); on = false; unmark(); };
  b.addEventListener("pointerenter", show);
  b.addEventListener("focus", show);
  b.addEventListener("pointerleave", hide);
  b.addEventListener("blur", hide);
  return b;
}
