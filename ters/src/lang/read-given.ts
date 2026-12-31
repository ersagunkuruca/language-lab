// A value given to a definition as text: in the editor's Run, or as an
// input of an accepted answer (tests.ts). It reads as values print, made
// one of the type it goes to.
import type { Code } from "../model.ts";
import type { Names } from "../presentation.ts";
import { openNumber } from "./arith.ts";
import type { Info } from "./infer.ts";
import { STRING, type Type } from "./types.ts";
import { parseValue, withTypeNumbers } from "./values.ts";

// `copied`: main runs the definition as a copy at other number types, so
// one of its own left open isn't the one it runs at.
export function readGiven(text: string, type: Type | undefined, code: Code, info: Info, names: Names, copied = false): ReturnType<typeof parseValue> {
  const at = type && info.subst.resolve(type);
  // A text may be given without its quotes.
  if (at?.t === "con" && at.id === STRING && !/^\s*"/.test(text)) return { value: text };
  const read = parseValue(text, code, names);
  if (!type || "error" in read) return read;
  return { value: withTypeNumbers(read.value, type, code, (x) => { const r = info.subst.resolve(x); return r.t === "var" && !copied && info.subst.arith.has(r.v) ? openNumber(info, r.v) : r; }) };
}
