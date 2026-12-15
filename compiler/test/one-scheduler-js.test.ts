// Effects step 4c1 (I848), 4c2 (I849): compiled JavaScript and native C take WebAssembly's
// scheduler for together, race and simulated (scalar.ts `branching`,
// `simulating`), its handler stack core-rt.ts's `one.` functions; the
// only scheduler since step 4d. Each program prints what the evaluator
// prints; a search whose paths wait beside other branches is refused
// (Ersagun 12-15), as on WebAssembly.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call } from "../../ters/mcp/server.ts";

const lab = join(import.meta.dirname, "../../ters/cli/ters.ts");
const env = { ...process.env, TERS_NO_KEPT_OUTPUT: "1" };

// [what the evaluator prints, main, false where the targets refuse it]
const programs: [string, string, boolean][] = [
  ["[1, 2]\n", "print(show(together([() => { t = start timer(0.2); await(t); 1 }, () => 2])))", true],
  // A branch that awaits a timer parks; the other wins.
  ["2\n", "print(show(race([() => { t = start timer(1.0); await(t); 1 }, () => 2])))", true],
  ["none\n", "print(show(within(0.5, () => { t = start timer(5.0); await(t); 1 })))", true],
  ["refused(\"no\")\n", "print(show(attempt(() => together([() => { t = start timer(0.5); await(t); 1 }, () => { t = start timer(0.1); await(t); abort(\"no\") }]))))", true],
  ["[[1], [2, 3]]\n", "print(show(together([() => { t = start timer(0.3); await(t); [1] }, () => together([() => { t = start timer(0.1); await(t); 2 }, () => 3])])))", true],
  // The simulated clock: each branch's now is its timer's.
  ["[5, 3]\n", "print(show(simulated(1, () => together([() => { await(timer(5.0, 1)); now() }, () => { await(timer(3.0, 2)); now() }]))))", true],
  // State and Abort inside branches.
  ["(1, 50)\n", "print(show(with state(1, () => race([() => { put state(5); 1 }, () => { put state(get state() * 10); 2 }]))))", true],
  ["(refused(\"x\"), 4)\n", "print(show(with state(0, () => attempt(() => together([() => { put state(4); abort(\"x\") }, () => 1])))))", true],
  // A search whose paths wait beside another branch: refused.
  ["[2, 3]\n", "print(show(together([() => count(() => { x = one of(range(5)); t = start timer(1.0); await(t); if x > 2 then x else fail() }), () => 3])))", false],
];

test("together, race and simulated on compiled JavaScript run on WebAssembly's scheduler, as the evaluator does (I848)", () => {
  for (const [want, main, one] of programs) {
    const dir = join(mkdtempSync(join(tmpdir(), "one-scheduler-")), "p");
    mkdirSync(dir);
    writeFileSync(join(dir, "code.json"), JSON.stringify({ nodes: {}, defs: [] }) + "\n");
    writeFileSync(join(dir, "names.default.json"), "{}\n");
    const ask = (name: string, args: Record<string, unknown>) => { const r = call(name, args); assert.ok(!r.error, r.text); };
    ask("open", { path: dir });
    ask("define", { name: "main", kind: "function", params: [] });
    ask("replace", { at: "main", find: "□", text: main });
    assert.equal(spawnSync(process.execPath, [lab, "run", dir, "--evaluator"], { encoding: "utf8", env }).stdout, want, main);
    const js = join(dir, "..", "p.mjs"), r = spawnSync(process.execPath, [lab, "compile", dir, "-o", js], { encoding: "utf8", env });
    if (!one) { assert.notEqual(r.status, 0, main); assert.match(r.stderr, /a search whose paths wait/, main); continue; }
    assert.equal(r.status, 0, `${main}\n${r.stderr}`);
    assert.equal(/\.rt\("one\.hpush:/.test(readFileSync(js, "utf8")), true, main);
    assert.equal(spawnSync(process.execPath, [js], { encoding: "utf8" }).stdout, want, main);
  }
});

// Effects step 4c2: native C too, with no fibers (c-rt.ts `handlers.more`).
test("together, race and simulated on native C run on WebAssembly's scheduler, without fibers (I849)", () => {
  for (const [want, main, one] of programs) {
    const dir = join(mkdtempSync(join(tmpdir(), "one-scheduler-")), "p");
    mkdirSync(dir);
    writeFileSync(join(dir, "code.json"), JSON.stringify({ nodes: {}, defs: [] }) + "\n");
    writeFileSync(join(dir, "names.default.json"), "{}\n");
    const ask = (name: string, args: Record<string, unknown>) => { const r = call(name, args); assert.ok(!r.error, r.text); };
    ask("open", { path: dir });
    ask("define", { name: "main", kind: "function", params: [] });
    ask("replace", { at: "main", find: "□", text: main });
    const nat = join(dir, "..", "nat"), r = spawnSync(process.execPath, [lab, "native", dir, "-o", nat], { encoding: "utf8", env });
    if (!one) { assert.notEqual(r.status, 0, main); assert.match(r.stderr, /a search whose paths wait/, main); continue; }
    assert.equal(r.status, 0, `${main}\n${r.stderr}`);
    assert.equal(/lab__fpark|lab_fiber/.test(readFileSync(`${nat}.c`, "utf8")), false, main);
    assert.equal(spawnSync(nat, [], { encoding: "utf8" }).stdout, want, main);
  }
});
