// first(() => with fuel(n, …), else d) whose body waits, then runs out, on
// JavaScript (I588): the run resumed after the wait threw running out past
// first's search, which is the whole of the budget's body, so the program
// ended with "main had no answer" for the evaluator's d. That search now
// takes running out as no answer, as the budget does.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call } from "../../ters/mcp/server.ts";

const lab = join(import.meta.dirname, "../../ters/cli/ters.ts");
const env = { ...process.env, TERS_NO_KEPT_OUTPUT: "1" };

test("a with fuel that runs out after a wait inside first gives first's default on JavaScript (I588)", () => {
  const programs: [string, string, boolean?][] = [
    ["-1\n", "print(show(first(() => with fuel(50, () => { t = start timer(10.0); await(t); loop(0) }), else -1)))"],
    // Beside another branch: refused since effects step 4d (Ersagun 12-15).
    ["[-1, 3]\n", "print(show(together([() => first(() => with fuel(50, () => { t = start timer(10.0); await(t); loop(0) }), else -1), () => 3])))", true],
    ["4\n", "print(show(first(() => with fuel(50, () => { t = start timer(10.0); await(t); 4 }), else -1)))"],
  ];
  for (const [want, text, refused] of programs) {
    const dir = join(mkdtempSync(join(tmpdir(), "fuel-wait-")), "p");
    mkdirSync(dir);
    writeFileSync(join(dir, "code.json"), JSON.stringify({ nodes: {}, defs: [] }) + "\n");
    writeFileSync(join(dir, "names.default.json"), "{}\n");
    const ask = (name: string, args: Record<string, unknown>) => { const r = call(name, args); assert.ok(!r.error, r.text); };
    ask("open", { path: dir });
    ask("define", { name: "loop", kind: "function", params: ["n"] });
    ask("replace", { at: "loop", find: "□", text: "loop(n + 1)" });
    ask("define", { name: "main", kind: "function", params: [] });
    ask("replace", { at: "main", find: "□", text });
    assert.equal(spawnSync(process.execPath, [lab, "run", dir, "--evaluator"], { encoding: "utf8", env }).stdout, want);
    const js = join(dir, "..", "p.mjs"), made = spawnSync(process.execPath, [lab, "compile", dir, "-o", js], { encoding: "utf8", env });
    if (refused) { assert.notEqual(made.status, 0); assert.match(made.stderr, /a search whose paths wait/); continue; }
    assert.equal(made.status, 0, made.stderr);
    const r = spawnSync(process.execPath, [js], { encoding: "utf8" });
    assert.equal(r.stdout, want, `${text}\n${r.stderr}`);
  }
});
