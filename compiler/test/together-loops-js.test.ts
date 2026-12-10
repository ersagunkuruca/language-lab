// A loop of together with real waits on JavaScript (I814): together's
// handling (the library's, handleK) ran its code and the rest after it
// with plain calls from the heap copies, and its code's closures had no
// heap copies (the analysis didn't follow a handling's code or where its
// value goes), so every round started another R.drive inside the last one
// and 5,000 rounds (1,000 with attempts) ran out of Node's stack. They
// run on the heap now.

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
  ["40000\n", [["loop", ["n", "acc"], "if n = 0 then acc else { xs = together([() => { t = start timer(0.0); await(t); 1 }, () => 2]); loop(n - 1, acc + length(xs)) }"]], "print(show(loop(20000, 0)))"],
  ["40000\n", [["loop", ["n", "acc"], "if n = 0 then acc else { xs = together([() => attempt(() => { t = start timer(0.0); await(t); 1 }), () => attempt(() => 2)]); loop(n - 1, acc + length(xs)) }"]], "print(show(loop(20000, 0)))"],
];

test("a loop of together with real waits runs 20,000 rounds on JavaScript (I814)", () => {
  for (const [want, defs, main] of programs) {
    const dir = join(mkdtempSync(join(tmpdir(), "together-loops-js-")), "p");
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
    const r = spawnSync(process.execPath, [js], { encoding: "utf8" });
    assert.equal(r.stdout, want, `${main}\n${r.stderr.slice(0, 500)}`);
  }
});
