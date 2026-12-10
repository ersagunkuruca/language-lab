// A list of Float32s made an array (I570): a Float32 is its number in
// JavaScript (C309), but the array built from the list's items read each
// one as a record, `r.f0 ?? r.fields[0]`, and crashed. `map([2, 4, 4],
// as float64)` given to `item at(xs, 0, 0.0)` is such a list.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call } from "../../ters/mcp/server.ts";

const lab = join(import.meta.dirname, "../../ters/cli/ters.ts");
const env = { ...process.env, TERS_NO_KEPT_OUTPUT: "1" };

test("an array of Float32s made from a list runs compiled to JavaScript (I570)", () => {
  const dir = join(mkdtempSync(join(tmpdir(), "float32-columns-")), "p");
  mkdirSync(dir);
  writeFileSync(join(dir, "code.json"), JSON.stringify({ nodes: {}, defs: [] }) + "\n");
  writeFileSync(join(dir, "names.default.json"), "{}\n");
  const ask = (name: string, args: Record<string, unknown>) => { const r = call(name, args); assert.ok(!r.error, r.text); };
  ask("open", { path: dir });
  ask("define", { name: "mode", kind: "function", params: ["xs"] });
  ask("replace", { at: "mode", find: "□", text: "entries of(put(empty map, item at(xs, 0, 0.0), 1))" });
  ask("define", { name: "main", kind: "function", params: [] });
  ask("replace", { at: "main", find: "□", text: "print(show(mode(map([2, 4, 4], as float64))))" });
  const js = join(dir, "..", "p.mjs");
  const cj = spawnSync(process.execPath, [lab, "compile", dir, "-o", js], { encoding: "utf8", env });
  assert.equal(cj.status, 0, cj.stderr);
  const r = spawnSync(process.execPath, [js], { encoding: "utf8" });
  assert.equal(r.stdout, "[(2, 1)]\n", r.stderr.slice(0, 500));
});
