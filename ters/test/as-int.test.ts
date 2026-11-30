// as int (L296, Ersagun 2026-11-30): a cast is a function. A literal is
// any number until its place settles it, and a count the checker reads
// has to be an Int, so the program says `as int(…)` where it matters: on
// the bound, on the guard's input or on the step. Each makes the count
// total, with no type written on a literal or a definition.

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call } from "../mcp/server.ts";

test("as int settles a count as an Int, on its bound, its guard or its step, and the count is total", () => {
  const dir = mkdtempSync(join(tmpdir(), "as-int-"));
  writeFileSync(join(dir, "code.json"), JSON.stringify({ nodes: {}, defs: [] }) + "\n");
  writeFileSync(join(dir, "names.default.json"), "{}\n");
  const did = (name: string, input: Record<string, unknown>) => { const r = call(name, input); assert.ok(!r.error, `${name}: ${r.text}`); return r.text; };
  const typed = (name: string, body: string) => { did("define", { name, kind: "function", params: ["k"] }); return did("replace", { at: name, find: "□", text: body }); };
  did("open", { path: dir });
  // With nothing Int-only in it, the count is any number and may not end (1e300 − 1 is 1e300).
  assert.match(typed("down any", "if k ≤ 0 then 0 else down any(k − 1)"), /down any›?#\w+ : \(a\) -\[Diverge/);
  for (const [name, body] of [
    ["down bound", "if k ≤ as int(0) then 0 else down bound(k − 1)"],
    ["down guard", "if as int(k) ≤ 0 then 0 else down guard(k − 1)"],
    ["down step", "if k ≤ 0 then 0 else down step(as int(k) − 1)"],
    ["down whole", "if k ≤ 0 then 0 else down whole(as int(k − 1))"],
    ["up to", "if as int(k) < 10 then up to(k + 1) else k"],
  ]) assert.match(typed(name, body), /#\w+ : \(Int\) -> /, name);
  // A caller needs nothing handled.
  did("define", { name: "uses", kind: "value" });
  did("replace", { at: "uses", find: "□", text: "down bound(3) + down guard(3) + down step(3) + down whole(3) + up to(3)" });
  assert.equal(did("eval", { text: "uses" }), "= 10 : Int");
  // It gives its number back, and is a function like any other.
  assert.equal(did("eval", { text: "as int(7) + 1" }), "= 8 : Int");
  assert.equal(did("eval", { text: "map([1, 2], as int)" }), "= [1, 2] : List Int");
  // A number that isn't whole can't be given to it.
  const no = call("eval", { text: "as int(2.5)" });
  assert.ok(no.error);
  assert.match(no.text, /a number with a fraction part can't be one/);
});
