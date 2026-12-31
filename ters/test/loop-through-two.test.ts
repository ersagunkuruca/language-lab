// A loop through two functions, asked about from either of them (I2046).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call } from "../mcp/server.ts";
import { infer } from "../src/lang/infer.ts";
import { loadProgram } from "../src/lang/load.ts";
import { analyzer } from "../src/lang/modes.ts";
import { NIL } from "../src/lang/std.ts";
import { showType } from "../src/lang/types.ts";

// A program written as the MCP takes it: each function's text.
function written(defs: [name: string, params: string[], body: string][]) {
  const dir = mkdtempSync(join(tmpdir(), "loop-"));
  try {
    writeFileSync(join(dir, "code.json"), '{"nodes":{},"defs":[]}\n');
    writeFileSync(join(dir, "names.default.json"), "{}\n");
    const ask = (name: string, args: Record<string, unknown>) => { const r = call(name, args); assert.ok(!r.error, r.text); };
    ask("open", { path: dir });
    for (const [name, params] of defs) ask("define", { name, kind: "function", params });
    for (const [at, , text] of defs) ask("replace", { at, find: "□", text });
    return loadProgram(dir);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

test("a loop through two functions may not end, whichever of them is asked about", () => {
  const p = written([
    ["go", ["c", "at", "xs"], "if not (at < array length(c)) then xs else again(c, at, xs)"],
    ["again", ["c", "at", "xs"], "go(c, at, xs)"],
    ["stuck", ["c"], "go(c, 0, [])"],
  ]);
  // Told that xs is [], the analysis tries the arms of the `if` on their
  // own first, and gives that up.
  for (const spec of [new Map(), new Map([[2, { k: "variant" as const, id: NIL }]])])
    for (const name of ["go", "again"]) {
      const v = analyzer(p.code, { [p.named(name)]: `${name} asked` }).ofMode(p.named(name), ["0", "1", "2"], spec);
      assert.equal(v.ends, false, `${name} was said to end${spec.size ? ", given []" : ""}`);
    }
  const i = infer(p.code, p.pres.names, undefined, p.options);
  assert.match(showType(i.subst.zonk(i.schemes.get(p.named("stuck"))!.type), p.pres.names), /Diverge/);
});
