// A program read from outside is taken only when the checker and the views
// can take it (src/sound.ts, I4077).
import { test } from "node:test";
import assert from "node:assert/strict";
import { LIBRARY } from "../src/lang/library.ts";
import type { Code, Node } from "../src/model.ts";
import { unsound } from "../src/sound.ts";

const code = (change: (n: Record<string, Node | null>) => void = () => {}): Code => {
  const nodes: Record<string, Node | null> = {
    d: { id: "d", kind: "def", body: "f" }, f: { id: "f", kind: "lambda", params: ["x"], body: "c" }, x: { id: "x", kind: "binder" },
    c: { id: "c", kind: "call", fn: "r", args: ["v", "l"] }, r: { id: "r", kind: "ref", target: "gone.add" }, v: { id: "v", kind: "ref", target: "x" }, l: { id: "l", kind: "lit", value: 1 },
  };
  change(nodes);
  return { nodes: nodes as Record<string, Node>, defs: ["d"] };
};

test("a program is sound, also one that names what the library no longer has", () => assert.equal(unsound(code(), LIBRARY.code), null));
test("what nothing reaches doesn't count", () => assert.equal(unsound(code((n) => { n.z = { id: "z", kind: "ref" } as Node; n.y = null; }), LIBRARY.code), null));
for (const [what, change, why] of [
  ["a missing node", (n) => { delete n.l; }, "node l is missing"],
  ["no node", (n) => { n.l = null; }, "node l is missing"],
  ["a kind there isn't", (n) => { n.l = { id: "l", kind: "zzz" } as unknown as Node; }, "node l is malformed"],
  ["a number that isn't one", (n) => { n.l = { id: "l", kind: "lit", value: NaN }; }, "node l is malformed"],
  ["a function without inputs", (n) => { n.f = { id: "f", kind: "lambda", body: "c" } as unknown as Node; }, "node f is malformed"],
  ["a call without its inputs", (n) => { n.c = { id: "c", kind: "call", fn: "r" } as Node; }, "node c is malformed"],
  ["another node's id", (n) => { n.l = { id: "m", kind: "lit", value: 1 }; }, "node l is malformed"],
  ["an expression inside itself", (n) => { n.c = { id: "c", kind: "call", fn: "r", args: ["v", "f"] }; }, "node f is inside itself"],
  ["no definition", (n) => { delete n.d; }, "definition d is missing"],
] as [string, (n: Record<string, Node | null>) => void, string][]) test(what, () => assert.equal(unsound(code(change), LIBRARY.code), why));
test("an expression as deep as a long list", () => assert.equal(unsound(code((n) => {
  for (let i = 0; i < 50_000; i++) n[`c${i}`] = { id: `c${i}`, kind: "call", fn: `r${i}`, args: [i ? `c${i - 1}` : "l"] }, n[`r${i}`] = { id: `r${i}`, kind: "ref", target: "x" };
  n.c = { id: "c", kind: "call", fn: "r", args: ["v", "c49999"] };
}), LIBRARY.code), null));
