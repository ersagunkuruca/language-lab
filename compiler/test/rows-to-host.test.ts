// C348: an array of records held as columns (columns.ts) given whole to a
// host, the frame's draw given the flock page's birds: its rows made from
// the columns there (core-rt.ts rowsOf), the same rows again while the
// columns hold what they held, so a frame's three draws of the birds send
// them once.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RUNTIME } from "../src/core-rt.ts";

const items = (v: unknown) => { const a = v as { buf: { items: unknown[] }; start: number; n: number }; return a.buf.items.slice(a.start, a.start + a.n); };

test("rows from columns, the same while the columns are", () => {
  const c = { n: 2, c0: Float64Array.of(1, 2, 0), c1: ["a", "b", undefined] };
  const row = (c: { [k: string]: ArrayLike<unknown> }, k: number) => ({ f0: c.c0[k], f1: c.c1[k] });
  const a = RUNTIME.rowsOf(c, 2, row);
  assert.deepEqual(items(a), [{ f0: 1, f1: "a" }, { f0: 2, f1: "b" }]);
  assert.equal(RUNTIME.rowsOf(c, 2, row), a, "nothing changed");
  c.c0[1] = 3;
  const b = RUNTIME.rowsOf(c, 2, row);
  assert.notEqual(b, a);
  assert.deepEqual(items(b), [{ f0: 1, f1: "a" }, { f0: 3, f1: "b" }]);
  c.n = 3;
  c.c1[2] = "c";
  assert.deepEqual(items(RUNTIME.rowsOf(c, 2, row)).length, 3, "one more");
});

test("the flock page's birds are columns, drawn as rows", () => {
  const out = join(mkdtempSync(join(tmpdir(), "rows-host-")), "page.mjs");
  const r = spawnSync(process.execPath, [join(import.meta.dirname, "../../ters/cli/ters.ts"), "compile", join(import.meta.dirname, "../../ters/examples/flock-frame-page"), "-o", out], { encoding: "utf8", env: { ...process.env, COLUMNS_WHY: "1" } });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(!/Bird kept rows/.test(r.stderr), r.stderr);
  assert.match(readFileSync(out, "utf8"), /R\d*\.rowsOf\(/);
});

// C373 (found by the glider, G29c): a Float32 is its number in compiled
// code, so a row made from columns holds the number, not a record of one.
// The flock page's birds given a Float32 field: before, its row read
// `new K(c.c6[k])`, a box the draw read as garbage.
test("a Float32 field's row holds its number, not a record of one", async () => {
  const dir = mkdtempSync(join(tmpdir(), "rows-f32-"));
  cpSync(join(import.meta.dirname, "../../ters/examples/flock-frame-page"), dir, { recursive: true });
  const { call } = await import("../../ters/mcp/server.ts");
  const ask = (n: string, a: Record<string, unknown>) => { const r = call(n, a); assert.ok(!r.error, `${n}: ${r.text}`); return r.text as string; };
  ask("open", { path: dir });
  ask("add_field", { at: "bird", name: "glow", type: "Float32" });
  for (const [, at] of ask("defs", {}).matchAll(/^([a-z0-9]{4})  /gm))
    for (const [, hole] of ask("view", { at }).matchAll(/□#([a-z0-9]+)/g)) ask("replace", { at: hole, find: "□", text: "as float32(1.0)" });
  const out = join(dir, "page.mjs");
  const r = spawnSync(process.execPath, [join(import.meta.dirname, "../../ters/cli/ters.ts"), "compile", dir, "-o", out], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  // Bird(place, velocity, glow): two places of three columns, then glow.
  const maker = /rowsOf\([^;]*?, 7, \(c, k\) => (new [\w$]+\([^;]*?\)\)\))/.exec(readFileSync(out, "utf8"));
  assert.ok(maker, "the birds drawn from their columns");
  assert.match(maker[1], /, c\.c6\[k\]\)\)\)$/, maker[1]);
});
