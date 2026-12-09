// Waits in a WASI command (L57 step 1): wait and await of a timer had no
// WASI runtime function ("no runtime function fpark"), so a program that
// waited didn't build. They sleep on WASI's monotonic clock (poll_oneoff),
// as C's do.
import { test } from "node:test";
import assert from "node:assert/strict";
import { closeSync, mkdtempSync, openSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WASI } from "node:wasi";
import { infer } from "../../ters/src/lang/infer.ts";
import { base, baseNames, checkOptions } from "../../ters/src/lang/load.ts";
import { Lang } from "../../ters/src/lang/dsl.ts";
import { AWAIT_OP, S, SHOW_ANY, START_TIMER_OP, WAIT_OP } from "../../ters/src/lang/std.ts";
import { LIBRARY } from "../../ters/src/lang/library.ts";
import { lowerScalar } from "../src/scalar.ts";
import { emitWasm } from "../src/wasm.ts";
import { wasiImports } from "../src/wasi-imports.ts";

const k = new Lang();
const main = k.def("main");
k.define(main, k.thunk(() => k.seq(
  k.call(WAIT_OP, k.lit(150)),
  k.call(S.print, k.lit("waited")),
  k.let("t", k.call(START_TIMER_OP, k.lit(100)), (t) => k.seq(k.call(AWAIT_OP, t), k.call(S.print, k.lit("timer")))),
)));
const code = base(k.code), names = baseNames(k.names), info = infer(code, names, undefined, checkOptions);

test("wait and await of a timer in a WASI command sleep for their time", async () => {
  assert.deepEqual(info.errors.map((e) => e.message), []);
  const l = lowerScalar(code, info, names, [main], { data: true, releases: true, handlers: true, passing: true, threads: false, cells: true, closureArgs: true });
  const m = emitWasm(l, { wasi: true, main });
  const dir = mkdtempSync(join(tmpdir(), "await-wasi-")), of = join(dir, "out.txt"), fd = openSync(of, "w");
  const w = new WASI({ version: "preview1", args: ["p"], stdout: fd, stderr: fd, returnOnExit: true });
  const start = performance.now();
  const status = w.start(new WebAssembly.Instance(await WebAssembly.compile(m.bytes), wasiImports(w)));
  const took = performance.now() - start;
  closeSync(fd);
  assert.deepEqual([readFileSync(of, "utf8"), status], ["waited\ntimer\n", 0]);
  assert.ok(took >= 240, `slept ${took} ms`);
});

// The first ready of some tickets (`any of`, L57): without fibers, the
// soonest is worked out from the world's clock, the program sleeps till
// then, and its position is given (the first of those tied), as C's.
test("await of any of some timers in a WASI command gives the soonest's position", async () => {
  const k2 = new Lang(LIBRARY.code);
  const lib = (name: string) => LIBRARY.modules[0].exports.find((d) => LIBRARY.names[d] === name)!;
  const m2 = k2.def("main");
  const timers = (...ms: number[]) => k2.list(...ms.map((x) => k2.call(START_TIMER_OP, k2.lit(x))));
  k2.define(m2, k2.thunk(() => k2.seq(
    k2.call(S.print, k2.call(SHOW_ANY, k2.call(AWAIT_OP, k2.call(lib("any of"), timers(120, 40, 40, 80))))),
    k2.let("t", k2.call(START_TIMER_OP, k2.lit(30)), (t) => k2.seq(k2.call(WAIT_OP, k2.lit(50)),
      k2.call(S.print, k2.call(SHOW_ANY, k2.call(AWAIT_OP, k2.call(lib("any of"), k2.list(k2.call(START_TIMER_OP, k2.lit(10)), t))))))),
  )));
  const c2 = base(k2.code), n2 = baseNames(k2.names), i2 = infer(c2, n2, undefined, checkOptions);
  assert.deepEqual(i2.errors.map((e) => e.message), []);
  const l = lowerScalar(c2, i2, n2, [m2], { data: true, releases: true, handlers: true, passing: true, threads: false, cells: true, closureArgs: true });
  assert.deepEqual([...l.refused.values()], []);
  const m = emitWasm(l, { wasi: true, main: m2 });
  const dir = mkdtempSync(join(tmpdir(), "await-wasi-")), of = join(dir, "out.txt"), fd = openSync(of, "w");
  const w = new WASI({ version: "preview1", args: ["p"], stdout: fd, stderr: fd, returnOnExit: true });
  const start = performance.now();
  const status = w.start(new WebAssembly.Instance(await WebAssembly.compile(m.bytes), wasiImports(w)));
  const took = performance.now() - start;
  closeSync(fd);
  assert.deepEqual([readFileSync(of, "utf8"), status], ["1\n1\n", 0]);
  assert.ok(took >= 85 && took < 2000, `slept ${took} ms`);
});
