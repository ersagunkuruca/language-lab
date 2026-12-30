// I2028: natively, a loop over an array it was lent asks once how its Ints
// are kept, a byte each or whole, not at each read. Here loops read arrays
// kept either way, and ones with Ints too big for a machine's, that their
// callers go on using and change between; and small, big and negative Ints
// are compared both ways. Each must find what the evaluator finds.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call } from "../../ters/mcp/server.ts";

const lab = join(import.meta.dirname, "../../ters/cli/ters.ts");

test("a loop reads an array it was lent as it is kept, asked once", () => {
  const dir = join(mkdtempSync(join(tmpdir(), "lent-arrays-")), "lent");
  mkdirSync(dir);
  writeFileSync(join(dir, "code.json"), JSON.stringify({ nodes: {}, defs: [] }) + "\n");
  writeFileSync(join(dir, "names.default.json"), "{}\n");
  const ask = (name: string, args: Record<string, unknown>) => { const r = call(name, args); assert.ok(!r.error, r.text); };
  ask("open", { path: dir });
  const defs: [string, string[], string][] = [
    // How many items are over a bar, and past them the places' sum.
    ["over", ["xs", "at", "bar", "n"], "if at < array length(xs) then over(xs, at + 1, bar, if bar < first(item at(xs, at), else 0) then n + 1 + 100 * at else n) else n"],
    // The first's places counted in the second, which changes as it goes.
    ["tallied", ["xs", "at", "counts"], "if at < 1 then counts else tallied(xs, at - 1, replace in array(counts, first(item at(xs, at - 1), else 0), first(item at(counts, first(item at(xs, at - 1), else 0)), else 0) + 1))"],
    ["told", ["xs"], 'join all(map([over(xs, 0, 3, 0), over(xs, 2, 0 - 1, 0), over(xs, 0, 2 ^ 62, 0), over(xs, 0, 0 - 2 ^ 90, 5)], show), " ") ++ " " ++ join all(map(items of array(tallied(xs, array length(xs), array of([250, 254, 0, 9, 1, 0]))), show), ",")'],
    ["main", ["arguments"], 'more = length(join all(arguments, "")); bytes = array of(map(range(24), (i) => remainder(i * more, 7))); wide = replace in array(bytes, 5, 300 + more); big = replace in array(wide, 6, 2 ^ 80 + more); low = replace in array(big, 2, 0 - more); print(join all([told(bytes), told(wide), told(big), told(low), told(replace in array(low, 0, 0 - 2 ^ 70)), told(bytes)], "\\n"))'],
  ];
  for (const [name, params] of defs) ask("define", { name, kind: "function", params });
  for (const [at, , text] of defs) ask("replace", { at, find: "□", text });
  const want = spawnSync(process.execPath, [lab, "run", dir, "abc"], { encoding: "utf8" });
  assert.equal(want.status, 0, want.stderr);
  const p = join(dir, "../p"), native = spawnSync(process.execPath, [lab, "native", dir, "-o", p], { encoding: "utf8" });
  if (native.status !== 0) { assert.match(native.stderr, /no C compiler|cc: not found/, native.stderr); return; }
  const ran = spawnSync(p, ["abc"], { encoding: "utf8" });
  assert.equal(ran.stdout, want.stdout, ran.stderr);
  const c = readFileSync(p + ".c", "utf8"), at = c.search(/static [^\n]*lab_over_counted_b\([^\n]*\{/), over = c.slice(at, c.indexOf("\n}\n", at));
  assert.ok(at > 0, "the loop is lent its array");
  assert.match(over, /lab_array_itemOpen_a\d+\(/);
  assert.equal(over.match(/lab_array_open_a\d+\(/g)?.length, 1, "asked once, before the rounds");
});
