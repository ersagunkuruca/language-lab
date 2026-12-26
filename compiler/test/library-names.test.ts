// The compiler knows a library definition whose rule it has by its id, or the
// one a copy of it came from (prelude-ids.ts writtenAs), never by its name:
// a program's own function called `clifford exp` was given the exponential's
// parts, so what else it made was dropped as 0 (I9062, found by I9015).

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Session } from "../../ters/mcp/session.ts";

const lab = join(import.meta.dirname, "../../ters/cli/ters.ts");

test("a program's own function called clifford exp keeps every part it makes", () => {
  const dir = join(mkdtempSync(join(tmpdir(), "library-names-")), "p");
  cpSync(join(import.meta.dirname, "../../ters/examples/constructions"), dir, { recursive: true });
  // The example's Plane and its product, with a main of the test's own.
  const file = join(dir, "names.default.json"), names = JSON.parse(readFileSync(file, "utf8")) as Record<string, string>;
  writeFileSync(file, JSON.stringify(Object.fromEntries(Object.entries(names).map(([id, n]) => [id, n === "main" ? "page" : n]))));
  const s = new Session(dir);
  const def = (name: string, params: string[], body: string) => { s.define(name, "function", params); s.replace(/□#(\w+)/.exec(s.view(name))![1], body); };
  // A vector to a bivector, which e^b of a vector never has; it calls
  // itself, so it isn't put in place.
  def("clifford exp", ["m"], "if m.e1 > 100.0 then ‹clifford exp›(plane(0.0, m.e1 - 100.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0)) else plane(0.0, 0.0, 0.0, 0.0, 0.0, 0.0, m.e1, 0.0)");
  def("swapped", ["x"], "times(‹clifford exp›(plane(0.0, x, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0)), plane(0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0)).e120");
  def("main", [], "for each([1.5, 2.5], (x) => print(show(swapped(x))))");
  const ters = (...args: string[]) => { const r = spawnSync(process.execPath, args, { encoding: "utf8" }); assert.equal(r.status, 0, r.stderr); return r.stdout; };
  const mjs = join(dir, "..", "p.mjs");
  assert.equal(ters(lab, "run", dir), "1.5\n2.5\n");
  ters(lab, "compile", dir, "-o", mjs);
  assert.equal(ters(mjs), "1.5\n2.5\n");
});
