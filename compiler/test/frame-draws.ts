// How many draws a program's frame makes (REVIEW-2026-11-29 §1): the calls
// of `draw` in a definition's own body, not in what it calls. The game
// rows keep adding draws to rain-page, so a test that says "every draw is
// on the GPU" counts them from the program rather than writing the
// number down, and a row that adds a draw doesn't break the tests of the
// rows before it.

import { loadProgram } from "../../ters/src/lang/load.ts";

export function drawsIn(dir: string, def: string): number {
  const p = loadProgram(dir);
  const d = p.own.defs.find((x) => p.pres.names[x] === def);
  if (!d) throw new Error(`no definition ${def} in ${dir}`);
  const nodes = p.code.nodes as Record<string, Record<string, unknown>>;
  const seen = new Set<string>();
  let draws = 0;
  // Down the body's own nodes: a ref's target is another definition (or a
  // binder) and is not followed.
  const walk = (id: string): void => {
    if (seen.has(id) || !nodes[id]) return;
    seen.add(id);
    const n = nodes[id];
    if (n.kind === "ref") return;
    if (n.kind === "call" && (nodes[n.fn as string] as { kind?: string; target?: string } | undefined)?.target === "builtin.frame.draw") draws++;
    for (const [k, v] of Object.entries(n)) {
      if (k === "id") continue;
      if (typeof v === "string") walk(v);
      else if (Array.isArray(v)) for (const x of v) if (typeof x === "string") walk(x);
    }
  };
  walk(d);
  return draws;
}
