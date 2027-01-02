// A list of freed cells grown past LAB_SPARE is put aside whole for any
// thread (G25b), however many lists are aside already (I3037): with room for
// 64, one that found none took the lock again at every cell freed after, so
// Binary trees was 4 times slower at depth 22 than at 21. Here a list is 16
// cells, so a small run passes 64 of them, and the times one is put aside
// are counted against the cells freed.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compile, raced, skip } from "./c-harness.ts";

const root = join(import.meta.dirname, "../..");

test("a list of freed cells is put aside once, however many are (I3037)", { skip }, () => {
  const out = join(mkdtempSync(join(tmpdir(), "spare-")), "trees");
  const made = spawnSync(process.execPath, [join(root, "ters/cli/ters.ts"), "native", join(root, "compiler/gaps/kernels-binary-trees"), "-o", out], { encoding: "utf8" });
  assert.equal(made.status, 0, made.stderr);
  const want = spawnSync(out, ["12"], { encoding: "utf8" }).stdout;
  let c = readFileSync(`${out}.c`, "utf8");
  const put = (from: string, to: string) => { assert.equal(c.split(from).length, 2, from); c = c.replace(from, () => to); };
  put("#define LAB_SPARE 65536\n", "#define LAB_SPARE 16\nstatic int64_t gives = 0, frees = 0;\n");
  const small = c;
  put("static void lab__give(uint8_t k) {\n", "static void lab__give(uint8_t k) {\n  __atomic_fetch_add(&gives, 1, __ATOMIC_RELAXED);\n");
  put("  lab_live--;\n#if LAB_SIZES\n", "  lab_live--;\n  __atomic_fetch_add(&frees, 1, __ATOMIC_RELAXED);\n#if LAB_SIZES\n");
  put("static void lab_par_say(void) {", "static void lab_par_say(void) { fprintf(stderr, \"%lld %lld\\n\", (long long)gives, (long long)frees);");
  const r = spawnSync(compile(c), ["12"], { encoding: "utf8", env: { ...process.env, TERS_WORKERS: "3", TERS_BRANCHES: "say" } });
  assert.equal(r.stdout, want);
  const [gives, frees] = r.stderr.split("\n")[0].split(" ").map(Number);
  assert.ok(gives > 64 * 2, `${gives} lists put aside`);
  assert.ok(gives * 16 <= frees, `${gives} times for ${frees} cells freed`);
  const races = raced(small, ["8"]);
  if (races) assert.deepEqual(races, []);
});
