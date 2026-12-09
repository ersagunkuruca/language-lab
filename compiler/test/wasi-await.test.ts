// Waits in a WASI command (L57 step 1): wait and await of a timer had no
// WASI runtime function ("no runtime function fpark"), so a program that
// waited didn't build. They sleep on WASI's monotonic clock (poll_oneoff),
// as C's do; the first ready of some tickets (any of, together, race)
// still needs fibers and aborts there.
import { test } from "node:test";
import assert from "node:assert/strict";
import { closeSync, mkdtempSync, openSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WASI } from "node:wasi";
import { infer } from "../../ters/src/lang/infer.ts";
import { base, baseNames, checkOptions } from "../../ters/src/lang/load.ts";
import { Lang } from "../../ters/src/lang/dsl.ts";
import { AWAIT_OP, S, START_TIMER_OP, WAIT_OP } from "../../ters/src/lang/std.ts";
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
