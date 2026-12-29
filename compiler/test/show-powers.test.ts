// Every power of two a Float64 has, as text (I2009): the numbers below one
// are closer than those above, so its fewest digits may not be its nearest
// ones, which is where a printer goes wrong. Native against the evaluator.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call } from "../../ters/mcp/server.ts";

const lab = join(import.meta.dirname, "../../ters/cli/ters.ts");

test("each power of two prints natively as it does everywhere", () => {
  const dir = join(mkdtempSync(join(tmpdir(), "show-powers-")), "p");
  mkdirSync(dir);
  writeFileSync(join(dir, "code.json"), JSON.stringify({ nodes: {}, defs: [] }) + "\n");
  writeFileSync(join(dir, "names.default.json"), "{}\n");
  const ask = (name: string, args: Record<string, unknown>) => { const r = call(name, args); assert.ok(!r.error, r.text); };
  ask("open", { path: dir });
  ask("define", { name: "each", kind: "function", params: ["x", "by", "n"] });
  ask("replace", { at: "each", find: "□", text: 'if n < 1 then print("") else (print(show(x)); each(x * by, by, n - 1))' });
  ask("define", { name: "main", kind: "function", params: [] });
  ask("replace", { at: "main", find: "□", text: "each(as float64(1), as float64(2), 1024); each(as float64(1), as float64(1 / 2), 1075)" });
  const ev = spawnSync(process.execPath, [lab, "run", dir, "--evaluator"], { encoding: "utf8" });
  assert.equal(ev.status, 0, ev.stderr);
  const exe = join(dir, "../exe");
  const made = spawnSync(process.execPath, [lab, "native", dir, "-o", exe], { encoding: "utf8", env: { ...process.env, TERS_NO_KEPT_OUTPUT: "1" } });
  assert.equal(made.status, 0, made.stderr);
  const lines = (s: string) => s.split("\n").filter(Boolean);
  const native = lines(spawnSync(exe, [], { encoding: "utf8" }).stdout), wanted = lines(ev.stdout);
  assert.equal(wanted.length, 1024 + 1075);
  assert.deepEqual(native, wanted);
});
