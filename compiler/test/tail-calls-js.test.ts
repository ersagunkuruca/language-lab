// A handler whose cases give a function, on JavaScript (I751): with
// state's `(s) => rest(s)(s)` and simulated's world each give the next
// case's function, and the call of it was made from the case before, so
// every operation kept a frame on the heap copies' stack (R.drive):
// 3 million state steps took 8 GB, quorum's 4,000 ops 1.6 GB. A heap
// copy's last call is now made in its place (R.tc, TailCall), and each
// program runs in a 64 MB heap.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call } from "../../ters/mcp/server.ts";

const lab = join(import.meta.dirname, "../../ters/cli/ters.ts");
const env = { ...process.env, TERS_NO_KEPT_OUTPUT: "1" };

const programs: [string, [string, string[], string][], string][] = [
  ["(1000000, 1000000)\n", [["loop", ["n"], "if n = 0 then get state() else { put state(get state() + 1); loop(n - 1) }"]], "print(show(with state(0, () => loop(1000000))))"],
  ["0\n", [["drops", ["n", "acc"], "if n = 0 then acc else { r = within(1.0, () => { t = start timer(5.0); await(t); 1 }); drops(n - 1, acc + first(value of(r), else 0)) }"]], "print(show(simulated(1, () => drops(100000, 0))))"],
];

test("a handler's cases that each give the next one's function run in a small heap on JavaScript (I751)", () => {
  for (const [want, defs, main] of programs) {
    const dir = join(mkdtempSync(join(tmpdir(), "tail-calls-")), "p");
    mkdirSync(dir);
    writeFileSync(join(dir, "code.json"), JSON.stringify({ nodes: {}, defs: [] }) + "\n");
    writeFileSync(join(dir, "names.default.json"), "{}\n");
    const ask = (tool: string, args: Record<string, unknown>) => { const r = call(tool, args); assert.ok(!r.error, r.text); };
    ask("open", { path: dir });
    for (const [d, params] of defs) ask("define", { name: d, kind: "function", params });
    for (const [d, , body] of defs) ask("replace", { at: d, find: "□", text: body });
    ask("define", { name: "main", kind: "function", params: [] });
    ask("replace", { at: "main", find: "□", text: main });
    const js = join(dir, "..", "p.mjs");
    const made = spawnSync(process.execPath, [lab, "compile", dir, "-o", js], { encoding: "utf8", env });
    assert.equal(made.status, 0, made.stderr);
    const r = spawnSync(process.execPath, ["--max-old-space-size=64", js], { encoding: "utf8" });
    assert.equal(r.stdout, want, `${main}\n${r.stderr.slice(0, 500)}`);
  }
});
