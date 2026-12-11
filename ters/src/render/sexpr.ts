// The Lisp view: prefix everywhere, no precedence to think about. Uses the
// chosen glyph if there is one, but ignores fixity.

import type { Code, Id } from "../model.ts";
import { get, useTarget, isUse, isBound, bindsOf } from "../model.ts";
import type { Presentation } from "../presentation.ts";
import { Namer } from "./namer.ts";
import { litText } from "./expr.ts";

export function renderSexpr(code: Code, pres: Presentation, defId: Id): string {
  const namer = new Namer(code, pres, defId);
  const def = get(code, defId, "def");
  const expr = (id: Id): string => {
    const n = code.nodes[id];
    switch (n.kind) {
      case "hole": return "□";
      // I1121: a Float64 and a number with a unit say so, as the other
      // views do: (as float64 1), (3 m), one item of the call it's in.
      case "lit": return typeof n.value === "string" ? JSON.stringify(n.value) : n.unit && Object.keys(n.unit).length ? `(${litText(n)})` : n.of === "type.number" && typeof n.value === "number" ? `(as float64 ${n.value})` : n.digits ?? String(n.value);
      case "ref": return pres.style.notation[n.target]?.glyph ?? namer.name(n.target);
      case "lambda": return `(λ (${n.params.map((p) => namer.name(p)).join(" ")}) ${expr(n.body)})`;
      case "call":
        if (isUse(n)) return `(solve ${namer.name(useTarget(code.nodes, n))} (${Object.entries(n.given).map(([k, e]) => `(${k === "out" ? "out" : namer.name(k)} ${expr(e)})`).join(" ")})${!isBound(n) ? "" : ` (${Object.entries(bindsOf(n)).map(([k, b]) => `(${k === "out" ? "out" : namer.name(k)} ${namer.name(b)})`).join(" ")}) ${expr(n.body)}`})`;
        return `(${[n.fn, ...n.args].map(expr).join(" ")})`;
      case "match":
      case "fold": {
        const arms = n.arms.map((a) => {
          const arm = get(code, a, "arm");
          const rs = arm.results.filter((x): x is Id => x !== null).map((b) => namer.name(b));
          return `((${[arm.variant, ...arm.binds].map((b) => namer.name(b)).join(" ")})${rs.length ? ` (${rs.join(" ")})` : ""} ${expr(arm.body)})`;
        });
        if (n.kind === "match" && n.otherwise) arms.push(`(else ${expr(n.otherwise)})`);
        return `(${n.kind} ${expr(n.scrutinee)} ${arms.join(" ")})`;
      }
      default: throw new Error(`unexpected ${n.kind} in expression`);
    }
  };
  return `(define ${namer.name(defId)} ${def.body === null ? "extern" : expr(def.body)})`;
}
