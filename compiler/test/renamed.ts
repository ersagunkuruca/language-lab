// A program's own names replaced (I9015): names are presentation, so the
// program is the same one, and what it does can't change. Three ways:
//   fresh   every name a new word no other name contains, so what a program
//           prints of its own names can be read back (`back`)
//   taken   the library's names, and those the compiler gives functions it makes
//   shared  a handful of names, each on many things
// `main` keeps its name, since a program is started by it.

import { LIBRARY } from "../../ters/src/lang/library.ts";
import type { Id } from "../../ters/src/model.ts";
import { seeded } from "../../ters/test/helpers.ts";

export const WAYS = ["fresh", "taken", "shared"] as const;
export type Way = (typeof WAYS)[number];

// Functions the compiler makes once and finds again by name (scalar.ts helperAt).
export const MADE = ["branch insert", "branches run", "sim world"];
const TAKEN = [...new Set([...LIBRARY.modules.flatMap((m) => m.exports).map((d) => LIBRARY.names[d]).filter(Boolean), ...MADE])]
  // The fuzz's harness finds a list's makers in the WebAssembly by "List".
  .filter((n) => n !== "List" && n !== "main");

export function renamed(names: Record<Id, string>, own: Id[], way: Way, seed: number): { names: Record<Id, string>; back: (text: string) => string } {
  const r = seeded(seed), next = { ...names }, was = new Map<string, string>();
  own.forEach((id, i) => {
    if (names[id] === undefined || names[id] === "main") return;
    const word = `qz${String(i).padStart(4, "0")}`;
    next[id] = way === "fresh" ? word : way === "taken" ? r.pick(TAKEN) : r.pick(["map", "x", "item"]);
    was.set(word, names[id]);
  });
  return { names: next, back: (text) => text.replace(/qz\d{4}/g, (w) => was.get(w) ?? w) };
}
