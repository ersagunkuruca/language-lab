// An array's list type (scalar.ts, `a.list`): the List of its items a job
// takes or gives, never an item that is data. countdown-page's array of
// Ops, its `first` an Op (an enum), took Op for the array's list, and C
// had no case with fields to name (C294's sweep, with clinic-page and
// moths-page: a Mark's array spelled its items as cons cells).

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Session } from "../../ters/mcp/session.ts";

test("pages whose arrays hold an enum's or a data type's values build natively", () => {
  const ters = join(import.meta.dirname, "../../ters/cli/ters.ts"), dir = mkdtempSync(join(tmpdir(), "array-list-"));
  for (const name of ["countdown-page", "moths-page"]) {
    const made = spawnSync(process.execPath, [ters, "native", join(import.meta.dirname, "../../ters/examples", name), "-o", join(dir, name)], { encoding: "utf8" });
    assert.equal(made.status, 0, `${name}: ${made.stderr}`);
  }
});

// I2000: the list put in place of another is an item too, though a List
// is just what an array's own list is. The array's list was taken for a
// List of spots, and a spot, a struct, was read as a list.
test("an array of lists, one of them replaced, builds natively", () => {
  const ters = join(import.meta.dirname, "../../ters/cli/ters.ts"), dir = mkdtempSync(join(tmpdir(), "array-lists-")), program = join(dir, "filed");
  mkdirSync(program);
  writeFileSync(join(program, "code.json"), '{"nodes": {}, "defs": []}\n');
  writeFileSync(join(program, "names.default.json"), "{}\n");
  const s = new Session(program);
  const fill = (name: string, params: string[], body: string) => { s.define(name, "function", params); s.replace(name, body, "□"); };
  s.define("Spot", "type", [], "spot(u: Float64, v: Float64)");
  fill("filed", ["cells", "at", "x"], "replace in array(cells, at, cons(x, first(item at(cells, at), else nil)))");
  fill("held", ["cells", "at"], "sum(map(first(item at(cells, at), else nil), (x) => x.u * x.v))");
  fill("main", ["arguments"], "cells = filed(filed(array of(copies(first(read whole number(item at(arguments, 0, \"3\")), else 3), nil)), 1, spot(2, 3)), 1, spot(4, 5)); print(show(held(cells, 0)) ++ \" \" ++ show(held(cells, 1)))");
  s.save();
  const exe = join(dir, "filed.exe"), made = spawnSync(process.execPath, [ters, "native", program, "-o", exe], { encoding: "utf8" });
  assert.match(made.stdout + made.stderr, /wrote \S+ \(and/, made.stderr);
  assert.equal(spawnSync(exe, [], { encoding: "utf8" }).stdout, "0 26\n");
});
