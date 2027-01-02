// A call inside a call inside a call is written in time that grows with its
// length (I2086): each input was written twice at every call, so 22 inside
// each other took over a minute.
import { test } from "node:test";
import assert from "node:assert/strict";
import { blocksOf } from "../src/lang/render.ts";
import { session } from "./text-session.ts";

test("I2086: calls inside each other are written once each", () => {
  const { s } = session();
  const reads = (name: string, of: (e: string) => string, deep: number, pane: boolean) => {
    let text = "[1]";
    for (let i = 0; i < deep; i++) text = of(text);
    s.define(name, "function", ["z"]);
    s.replace(name, text, "□");
    let n = 0;
    const nodes = new Proxy(s.code.nodes, { get: (o, k) => { n++; return o[k as string]; } });
    blocksOf({ ...s.code, nodes }, s.pres(), null, s.resolve(name), { pane });
    return n;
  };
  const kinds: [string, (e: string) => string][] = [
    ["named", (e) => `reverse(${e})`], ["two", (e) => `append(${e}, [1])`], ["by name", (e) => `first(() => ${e}, () => [2])`],
  ];
  for (const [what, of] of kinds) for (const pane of [false, true]) {
    const at = `${what.replace(" ", "")}${pane ? "p" : "t"}`;
    const short = reads(`${at}a`, of, 7, pane), long = reads(`${at}b`, of, 14, pane);
    assert.ok(long < 12 * short, `${what}, pane ${pane}: ${short} reads 7 deep, ${long} 14 deep`);
  }
});
