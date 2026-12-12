// A bake read in C (G16c, docs/design/targets/BAKING.md): a native
// program reads baked/<key>.bin behind its header, as compiled JavaScript
// does (baked-bytes.test.ts, bake-file.test.ts), from where TERS_BAKED
// says or beside itself; with no such file, or another key's, it computes
// the answer as written.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Lang } from "../../ters/src/lang/dsl.ts";
import { infer } from "../../ters/src/lang/infer.ts";
import { makeRunner } from "../../ters/src/lang/run.ts";
import { base, baseNames, checkOptions } from "../../ters/src/lang/load.ts";
import { LIBRARY, FLOAT32_TYPE } from "../../ters/src/lang/library.ts";
import { SHOW_ANY, INT_OPS, ARRAY_OPS, S } from "../../ters/src/lang/std.ts";
import { B } from "../../ters/src/prelude.ts";
import { BOOL } from "../../ters/src/lang/std-ids.ts";
import { INT, NUMBER } from "../../ters/src/lang/types.ts";
import type { Id } from "../../ters/src/model.ts";
import { lowerScalar } from "../src/scalar.ts";
import { emitC } from "../src/c.ts";
import { bake, withDecoder } from "../src/bake-file.ts";
import { bakeFile } from "../src/bake-header.ts";
import { compile, skip } from "./c-harness.ts";

const lib = (name: string) => LIBRARY.modules.flatMap((m) => m.exports).find((d) => LIBRARY.names[d] === name) ?? LIBRARY.code.defs.find((d) => LIBRARY.names[d] === name)!;

test("C reads a bake from its file, the answer as computed; without the file, as written (G16c)", { skip }, () => {
  const k = new Lang(LIBRARY.code);
  const asFloat32 = lib("as float32");
  const Dot = k.type("Dot", [], [["dot", [["x", () => k.tref(FLOAT32_TYPE)], ["y", () => k.tref(NUMBER)], ["seed", () => k.tref(INT)], ["lit", () => k.tref(BOOL)]]]]);
  const Land = k.type("Land", [], [["land", [["dots", () => k.tref("std.list", k.tref(Dot.def))], ["heights", () => k.tref("type.array", k.tref(FLOAT32_TYPE))], ["tick", () => k.tref(INT)]]]]);
  const each = (n: number, f: (i: Id) => Id) => k.call(lib("map"), k.call(INT_OPS.range, k.int(n)), k.fn(["i"], f));
  const start = k.def("start land");
  k.define(start, k.call(Land.v.land,
    each(60, (i) => k.call(Dot.v.dot,
      k.call(asFloat32, k.call(B.div, k.call(INT_OPS.toNumber, i), k.lit(7))),
      k.call(B.sub, k.call(B.mul, k.call(INT_OPS.toNumber, i), k.lit(-1.25e-3)), k.lit(1e-310)),
      k.call(INT_OPS.sub, k.call(INT_OPS.mul, i, i), k.int(40000)),
      k.equal(k.call(INT_OPS.remainder, i, k.int(3)), k.int(0)))),
    k.call(ARRAY_OPS.of, each(33, (i) => k.call(asFloat32, k.call(B.div, k.call(INT_OPS.toNumber, i), k.lit(3))))),
    k.int(-7)));
  const shown = k.def("shown");
  k.define(shown, k.call(SHOW_ANY, k.x(start)));
  const main = k.def("main");
  k.define(main, k.thunk(() => k.call(S.print, k.x(shown))));
  const code = base(k.code), names = baseNames(k.names);
  const info = infer(code, names, undefined, checkOptions);
  assert.deepEqual(info.errors.map((e) => e.message), []);
  const asWritten = makeRunner(code, info, { print: () => {}, names }).value(shown);

  const baked = bake(code, info, names, start);
  assert.ok(typeof baked !== "string", String(baked));
  const rewritten = withDecoder(code, info, baked);
  const info2 = infer(rewritten, names, undefined, checkOptions);
  assert.deepEqual(info2.errors.map((e) => e.message), []);
  const l = lowerScalar(rewritten, info2, names, [main], { data: true, baked: true });
  assert.deepEqual([...l.refused.values()], []);
  const c = emitC(l, { main }).c;
  assert.match(c, /lab_world_bakedBytes/);
  assert.match(c, /lab_world_bakedFloat32/);
  const exe = compile(c);

  const dir = mkdtempSync(join(tmpdir(), "c-baked-"));
  try {
    const run = (env: Record<string, string>, at = exe) => {
      const r = spawnSync(at, [], { env: { ...process.env, TERS_BAKED: "", ...env }, cwd: dir });
      assert.equal(r.status, 0, r.stderr.toString());
      return r.stdout.toString().trim();
    };
    // No file: computed as written.
    assert.equal(run({}), asWritten);
    // The file where TERS_BAKED says: read, the same answer.
    mkdirSync(join(dir, "store", "baked"), { recursive: true });
    writeFileSync(join(dir, "store", "baked", `${baked.key}.bin`), baked.file);
    assert.equal(run({ TERS_BAKED: join(dir, "store") }), asWritten);
    // Read from the file, not computed: another answer of the same key
    // reads as that answer.
    const other = baked.file.slice(20 + baked.key.length);
    new DataView(other.buffer).setFloat64(4 + 4, 0.5, true);
    writeFileSync(join(dir, "store", "baked", `${baked.key}.bin`), bakeFile(baked.key, other));
    assert.match(run({ TERS_BAKED: join(dir, "store") }), /^land\(\[dot\(0, 0\.5, /);
    // Another key's header, or one cut short: as written.
    writeFileSync(join(dir, "store", "baked", `${baked.key}.bin`), bakeFile("another", other));
    assert.equal(run({ TERS_BAKED: join(dir, "store") }), asWritten);
    writeFileSync(join(dir, "store", "baked", `${baked.key}.bin`), bakeFile(baked.key, other).subarray(0, 30));
    assert.equal(run({ TERS_BAKED: join(dir, "store") }), asWritten);
    // Beside the program, as a desktop app ships it.
    mkdirSync(join(dir, "app", "baked"), { recursive: true });
    copyFileSync(exe, join(dir, "app", "prog"));
    writeFileSync(join(dir, "app", "baked", `${baked.key}.bin`), bakeFile(baked.key, other));
    assert.match(run({}, join(dir, "app", "prog")), /^land\(\[dot\(0, 0\.5, /);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
