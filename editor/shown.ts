// Values as the program shows them (L205c): a value of a type with a Shown
// implementation reads through its own `show`, as `show any` and lab
// test's accepted answers do (run.ts showerFor). Making the runner that
// runs those takes a few hundred ms on a big program, so it is made only
// when a value holds such a type, once per check of the code.
import type { Code } from "../ters/src/model.ts";
import type { Names } from "../ters/src/presentation.ts";
import type { Info } from "../ters/src/lang/infer.ts";
import { showerFor, showValue, type Room, type Value } from "../ters/src/lang/run.ts";
import { shownImplementations } from "../ters/src/lang/std-values.ts";

type Shower = (v: Value, asNumber?: boolean, room?: Room) => string;
const kept = new WeakMap<Info, { code: Code; names: Names; show: Shower }>();

// A value as the worker showed it (traceAsk.ts, E319e): its text as a
// wire shows it (numbers as numbers), as a result shows it, and its kind.
// A result has its text to give back too (`exact`, I4026), where it has one.
export class ShownText {
  readonly text: string; readonly plain: string; readonly kind: string | null; readonly exact: string | null;
  constructor(text: string, plain: string, kind: string | null, exact: string | null = null) { this.text = text; this.plain = plain; this.kind = kind; this.exact = exact; }
}

// The start of a value's text, for where no more is looked at (I9005: a
// tank of 32,768 grains written in full on each wire held the page 45 s).
export const startOf = (show: Shower, v: Value, most: number, asNumber = false): string => {
  const text = show(v, asNumber, { left: most + 1 });
  return text.length > most ? `${text.slice(0, most)}…` : text;
};
// As much of a value's text as a wire can show (typedGraph.ts cuts it there).
export const ON_WIRE = 100;

export function shower(code: Code, info: Info, names: Names): Shower {
  const was = kept.get(info);
  if (was && was.code === code && was.names === names) return was.show;
  const showns = shownImplementations(info);
  let full: Shower | null = null;
  // Does the value hold one of those types anywhere?
  const holds = (v: Value, depth = 0): boolean => {
    if (typeof v !== "object" || v === null || !("tag" in v) || depth > 64) return false;
    if (showns.has(info.owner.get(v.tag) ?? "")) return true;
    return v.fields.some((x) => holds(x as Value, depth + 1));
  };
  const show: Shower = (v, asNumber = false, room) => ((v as unknown) instanceof ShownText ? (asNumber ? (v as unknown as ShownText).text : (v as unknown as ShownText).plain)
    : showns.size && holds(v) ? (full ??= showerFor(code, info, names))(v, asNumber, room) : showValue(v, code, names, asNumber, undefined, room));
  kept.set(info, { code, names, show });
  return show;
}
