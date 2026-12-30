// The library definitions the checker and the compiler know by id
// (src/lang/prelude-ids.ts), each against the modules that hold them: a
// change to a definition gives it, and all that call it, new ids, and a pass
// that asks for an old one just stops applying (I2034: tally lost its
// threads). Said by the build and by test/prelude-ids.test.ts.

import type { Code } from "../src/model.ts";

type Module = { code: Code; names: Readonly<Record<string, string>> };

// One line for each id that isn't its name's only definition: gone, changed,
// or left beside a newer one.
export function staleIds(known: Readonly<Record<string, string>>, modules: readonly Module[]): string[] {
  const named = new Map<string, string[]>();
  for (const m of modules) for (const [id, name] of Object.entries(m.names)) if (Object.hasOwn(known, name) && m.code.nodes[id]?.kind === "def") named.set(name, [...(named.get(name) ?? []), id]);
  return Object.entries(known).flatMap(([name, id]) => {
    const found = named.get(name) ?? [];
    return found.length === 1 && found[0] === id ? [] : [`"${name}" is ${id} there, ${found.length ? found.join(" and ") : "nothing"} in the library`];
  });
}
