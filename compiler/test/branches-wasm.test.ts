// together and race on WebAssembly (C412): without fibers, an await in a
// branch parks the rest of that branch on its together's queue (a frame
// on the module's handler stack), and the queue runs soonest first, the
// command sleeping till each. A together inside a branch parks its rests
// on the outer queue, so the branches of both interleave by time as the
// evaluator's do; race drops the losers' rests; an Abort handler around a
// together catches an abort from a branch, and lets one from the rest
// after it go on outward. Each program prints under Node's WASI, and as a
// native program, what the evaluator prints.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call } from "../../ters/mcp/server.ts";
import { wasiImportsSource } from "../src/wasi-imports.ts";

const lab = join(import.meta.dirname, "../../ters/cli/ters.ts");
const env = { ...process.env, TERS_NO_KEPT_OUTPUT: "1" };

const CHATTY = "{ print(name); t = start timer(ms); await(t); print(show(ms)); name }";
const programs: [string, string, [string, string[], string][]?][] = [
  ["x\nz\nq\nz\n10\n10\n30\n30\n[[\"x\", \"z\"], [\"q\", \"z\"]]\n",
    "print(show(together([() => together([() => chatty(\"x\", 30.0), () => chatty(\"z\", 10.0)]), () => together([() => chatty(\"q\", 30.0), () => chatty(\"z\", 10.0)])])))"],
  ["slow\nquick\n30\n\"quick\"\n", "print(show(race([() => chatty(\"slow\", 60.0), () => chatty(\"quick\", 30.0)])))"],
  ["slow\nrefused(\"no luck\")\n", "print(show(attempt(() => together([() => chatty(\"slow\", 60.0), () => { t = start timer(10.0); await(t); abort(\"no luck\") }]))))"],
  ["a\n5\nrefused(\"after\")\n", "print(show(attempt(() => { v = attempt(() => race([() => chatty(\"a\", 5.0), () => { t = start timer(20.0); await(t); \"b\" }])); abort(\"after\") })))"],
  // An Optional of an Optional Float64 (within's answer, inside race's
  // first done) was held as one f64 on JavaScript, so some(none) read as
  // none and the timer's none never won; C's race answered a boxed
  // Optional where its actions gave the f64 (I488).
  ["none\nsome(5)\n", "print(show(within(5.0, () => slow(30.0)))); print(show(within(30.0, () => slow(5.0))))"],
  // A program's own handler around a together, and inside a branch: a
  // branch's rest parks with the frames over the outermost together, so
  // they are on again when it runs (WebAssembly refused "handles Ask
  // around a wait or several answers", I489).
  ["[41, 41]\n", "print(show(handle together([() => slowask(10.0), () => slowask(5.0)]); ask() → 40))"],
  ["[11, 101]\n", "print(show(together([() => own(20.0, 10), () => own(5.0, 100)])))", [["own", ["ms", "v"], "handle slowask(ms); ask() → v"]]],
  // On C each branch is a fiber, and a handler pushed on one was seen by
  // the others while it waited: own(1)'s asks got own(2)'s 2 (I493).
  ["[[2, 2], [3, 3]]\n", "print(show(together([() => own(1), () => own(2)])))", [["own", ["v"], "handle together([() => slowask(10.0), () => slowask(3.0)]); ask() → v"]]],
  ["[21, 1000]\n", "print(show(handle together([() => own(20.0, 10), () => { t = start timer(7.0); await(t); ask() }]); ask() → 1000))", [["own", ["ms", "v"], "handle { a = slowask(ms); t = start timer(ms); await(t); a + ask() }; ask() → v"]]],
  // with state around a together whose actions get and put the state: a
  // branch's State operation keeps the rest of the branch, and together
  // went on starting the others on the way back to with state's handler,
  // so the state was lost or the module trapped (I575 refused it). The
  // rest kept is marked (wasm.ts CAPTURED); a together's start stops
  // there, and the branch's end or park starts the others (I576).
  ["(10, 10)\n", "print(show(with state(0, () => { together([() => put state(get state() + 1), () => put state(get state() * 10)]); get state() })))"],
  ["([[1, 2], [3]], 3)\n", "print(show(with state(0, () => together([() => together([() => { put state(get state() + 1); 1 }, () => { put state(get state() * 3); 2 }]), () => [get state()]]))))"],
  ["([8, 8, 7], 8)\n", "print(show(with state(1, () => together([() => { t = start timer(100.0); await(t); put state(get state() + 1); get state() }, () => { put state(get state() * 7); t = start timer(200.0); await(t); get state() }, () => { t = start timer(50.0); await(t); get state() }]))))"],
  ["(refused(\"x\"), 4)\n", "print(show(with state(0, () => attempt(() => together([() => { put state(4); abort(\"x\") }, () => 1])))))"],
  // race too: its winner, when the branch it ended in was kept, waits
  // till the actions not started yet have started, as the evaluator
  // starts them all (I576); a race inside a together hands its parked
  // rests to the outermost queue only.
  ["(1, 50)\n", "print(show(with state(1, () => race([() => { put state(5); 1 }, () => { put state(get state() * 10); 2 }]))))"],
  ["(2, 10)\n", "print(show(with state(1, () => race([() => { t = start timer(200.0); await(t); put state(get state() + 1); 1 }, () => { t = start timer(100.0); await(t); put state(get state() * 10); 2 }]))))"],
  ["([1, 9], 2)\n", "print(show(with state(0, () => together([() => race([() => { put state(get state() + 1); 1 }, () => { t = start timer(5.0); await(t); 2 }]), () => { put state(get state() * 2); 9 }]))))"],
  // A handler answering later whose case runs the rest, inside a branch,
  // the rest awaiting: the await parked it and the handler gave its box's
  // nothing as if done, so the program trapped (I589).
  ["1\n[5]\n", "print(show(together([() => handle { yield(1); t = start timer(10.0); await(t); 5 }; yield(x) with rest → { print(show(x)); rest(unit) }])))"],
  ["3\n2\n1\n[0, 7]\n", "print(show(together([() => handle gen3(3); yield(x) with rest → { print(show(x)); rest(unit) }, () => { t = start timer(500.0); await(t); 7 }])))", [["gen3", ["n"], "if n = 0 then 0 else { yield(n); t = start timer(10.0); await(t); gen3(n - 1) }"]]],
  // An abort after an await inside attempt in a branch: the rest runs from
  // the queue once attempt has returned, so on WebAssembly the abort found
  // no handler and trapped (I585).
  ["[refused(\"slow\")]\n", "print(show(together([() => attempt(() => { t = start timer(2.0); await(t); abort(\"slow\") })])))"],
  ["[[refused(\"in\"), done(1)], [done(5)]]\n", "print(show(together([() => together([() => attempt(() => { t = start timer(2.0); await(t); abort(\"in\") }), () => { t = start timer(1.0); await(t); done(1) }]), () => [done(5)]])))"],
  ["([refused(\"s\"), done(4)], 4)\n", "print(show(with state(0, () => together([() => attempt(() => { t = start timer(20.0); await(t); put state(4); abort(\"s\") }), () => attempt(() => { t = start timer(200.0); await(t); get state() })]))))"],
  // attempt around a function that runs simulated: the thunk's row says no
  // Wait (simulated's world answers them), yet on WebAssembly its code
  // takes the rest, so compiling it stopped on NeedsSeveral (I753).
  ["b\na\ndone([\"a\", \"b\"])\n", "print(show(attempt(() => sim(3.0))))", [["sim", ["seed"], "simulated(seed, () => together([() => { t = start timer(20.0); await(t); print(\"a\"); \"a\" }, () => { t = start timer(10.0); await(t); print(\"b\"); \"b\" }]))"]]],
  // attempt inside a branch under simulated: the branch's rest, parked on
  // its timer, ran later without the attempt's frame, so the abort after
  // the await went out of the program on WebAssembly (I810).
  ["[done(\"a\"), refused(\"big\"), done(\"c\")]\n", "print(show(simulated(1.0, () => together([() => br(1.0, \"a\"), () => br(3.0, \"b\"), () => br(2.0, \"c\")]))))", [["br", ["d", "s"], "attempt(() => { t = start timer(d); await(t); if d > 2.0 then abort(\"big\") else s })"]]],
];

test("together and race on JavaScript, WebAssembly and C run their branches by time, as the evaluator does (C412)", () => {
  for (const [want, text, defs = []] of programs) {
    const dir = join(mkdtempSync(join(tmpdir(), "branches-wasm-")), "p");
    mkdirSync(dir);
    writeFileSync(join(dir, "code.json"), JSON.stringify({ nodes: {}, defs: [] }) + "\n");
    writeFileSync(join(dir, "names.default.json"), "{}\n");
    const ask = (name: string, args: Record<string, unknown>) => { const r = call(name, args); assert.ok(!r.error, r.text); };
    ask("open", { path: dir });
    ask("define", { name: "chatty", kind: "function", params: ["name", "ms"] });
    ask("replace", { at: "chatty", find: "□", text: CHATTY });
    ask("define", { name: "Ask", kind: "effect", first: "ask() returns Int" });
    ask("define", { name: "Gen", kind: "effect", first: "yield(x: Int) returns Unit, later" });
    ask("define", { name: "slowask", kind: "function", params: ["ms"] });
    ask("replace", { at: "slowask", find: "□", text: "{ t = start timer(ms); await(t); ask() + 1 }" });
    for (const [name, params, body] of defs) {
      ask("define", { name, kind: "function", params });
      ask("replace", { at: name, find: "□", text: body });
    }
    ask("define", { name: "slow", kind: "function", params: ["ms"] });
    ask("replace", { at: "slow", find: "□", text: "{ t = start timer(ms); await(t); ms }" });
    ask("define", { name: "main", kind: "function", params: [] });
    ask("replace", { at: "main", find: "□", text });
    const ev = spawnSync(process.execPath, [lab, "run", dir, "--evaluator"], { encoding: "utf8", env });
    assert.equal(ev.stdout, want, ev.stderr);
    const js = join(dir, "..", "p.mjs");
    const cj = spawnSync(process.execPath, [lab, "compile", dir, "-o", js], { encoding: "utf8", env });
    assert.equal(cj.status, 0, cj.stderr);
    assert.equal(spawnSync(process.execPath, [js], { encoding: "utf8" }).stdout, want, text);
    const wasm = join(dir, "..", "p.wasm");
    const made = spawnSync(process.execPath, [lab, "wasi", dir, "-o", wasm], { encoding: "utf8", env });
    assert.equal(made.status, 0, made.stderr);
    writeFileSync(join(dir, "..", "run.cjs"), `const { readFileSync } = require("node:fs"), { WASI } = require("node:wasi"); ${wasiImportsSource}
const w = new WASI({ version: "preview1", args: ["p"], returnOnExit: true });
process.exitCode = w.start(new WebAssembly.Instance(new WebAssembly.Module(readFileSync(${JSON.stringify(wasm)})), wasiImports(w)));
`);
    const r = spawnSync(process.execPath, [join(dir, "..", "run.cjs")], { encoding: "utf8" });
    assert.equal(r.stdout, want, `${text}\n${r.stderr}`);
    const nat = join(dir, "..", "nat");
    const cn = spawnSync(process.execPath, [lab, "native", dir, "-o", nat], { encoding: "utf8", env });
    if (cn.status !== 0 && /no C compiler|cc: not found/.test(cn.stderr)) continue;
    assert.equal(cn.status, 0, cn.stderr);
    assert.equal(spawnSync(nat, [], { encoding: "utf8" }).stdout, want, text);
  }
});


// An operation answered later performed in the actions of a together or
// race that simulated runs, its handler outside (I819): simulated's
// together on WebAssembly lost the state, (0, 0) for (11, 11), and was
// refused (I819a). Now the branch whose rest a handler keeps starts the
// others where it ends or parks, as branches does (I576); a program's own
// effect whose case calls the rest goes on by it too.
test("WebAssembly runs State and a program's own later effect in simulated's together and race, handlers outside (I819)", () => {
  const cases: [string, string, [string, string][]][] = [
    ["(11, 11)\n", "print(show(simulated(1.0, () => with state(0, () => { together([() => put state(get state() + 1), () => put state(get state() + 10)]); get state() }))))", []],
    ["([[1, 2], [12]], 12)\n", "print(show(simulated(1.0, () => with state(0, () => { r = together([() => { put state(get state() + 1); wait(2.0); put state(get state() * 2); 1 }, () => { wait(1.0); put state(get state() + 10); 2 }]); [r, [get state()]] }))))", []],
    ["([1, 30], 30)\n", "print(show(simulated(1.0, () => with state(0, () => { r = race([() => { put state(get state() + 1); wait(5.0); 1 }, () => { put state(get state() + 2); wait(2.0); 2 }, () => { wait(1.0); put state(get state() * 10); 3 }]); [r, get state()] }))))", []],
    ["(11, 11)\n", "print(show(with state(0, () => simulated(1.0, () => { together([() => put state(get state() + 1), () => { wait(1.0); put state(get state() + 10) }]); get state() }))))", []],
    ["1\n2\n0\n", "print(show(handle simulated(1.0, () => { together([() => tell(1), () => { wait(1.0); tell(2) }]); 0 }); tell(x) with rest → { print(show(x)); rest(unit) }))", [["Tell", "tell(x: Int) returns Unit, later"]]],
  ];
  for (const [want, text, effects] of cases) {
    const dir = join(mkdtempSync(join(tmpdir(), "branches-wasm-")), "p");
    mkdirSync(dir);
    writeFileSync(join(dir, "code.json"), JSON.stringify({ nodes: {}, defs: [] }) + "\n");
    writeFileSync(join(dir, "names.default.json"), "{}\n");
    const ask = (name: string, args: Record<string, unknown>) => { const r = call(name, args); assert.ok(!r.error, r.text); };
    ask("open", { path: dir });
    for (const [name, first] of effects) ask("define", { name, kind: "effect", first });
    ask("define", { name: "main", kind: "function", params: [] });
    ask("replace", { at: "main", find: "□", text });
    assert.equal(spawnSync(process.execPath, [lab, "run", dir, "--evaluator"], { encoding: "utf8", env }).stdout, want, text);
    const wasm = join(dir, "..", "p.wasm"), made = spawnSync(process.execPath, [lab, "wasi", dir, "-o", wasm], { encoding: "utf8", env });
    assert.equal(made.status, 0, made.stderr);
    writeFileSync(join(dir, "..", "run.cjs"), `const { readFileSync } = require("node:fs"), { WASI } = require("node:wasi"); ${wasiImportsSource}
const w = new WASI({ version: "preview1", args: ["p"], returnOnExit: true });
process.exitCode = w.start(new WebAssembly.Instance(new WebAssembly.Module(readFileSync(${JSON.stringify(wasm)})), wasiImports(w)));
`);
    const r = spawnSync(process.execPath, [join(dir, "..", "run.cjs")], { encoding: "utf8" });
    assert.equal(r.stdout, want, `${text}\n${r.stderr}`);
  }
});
