// The Benchmarks Game's kernels in Ters (compiler/gaps/KERNELS.md) at a
// small size, built native: each prints what the benchmark's C prints.

import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { dir, skip } from "./c-harness.ts";
import { kernels } from "../gaps/kernels.ts";

const cli = join(import.meta.dirname, "../../ters/cli/ters.ts");
for (const k of kernels) {
  test(`kernels: ${k.program}`, { skip }, () => {
    const exe = join(dir, k.program), picture = join(dir, "out.pbm");
    execFileSync("node", [cli, "native", join(import.meta.dirname, `../gaps/kernels-${k.program}`), "-o", exe], { stdio: "ignore" });
    const said = execFileSync(exe, [String(k.small), ...(k.file ? [picture] : [])]).toString();
    assert.deepEqual(said.split("\n").slice(0, -1), k.out);
    if (k.file) assert.equal(createHash("sha256").update(readFileSync(picture)).digest("hex"), "97610473750700638fc63d13cfa49d339b67c18e7f26b3f9c9acb61e746472d5");
    // The flatten of a map written as such: its rows are shared among the
    // threads, each row's list made on one (I5003, flat-maps.ts).
    if (k.program === "mandelbrot") {
      const c = readFileSync(exe + ".c", "utf8"), main = c.slice(c.search(/^static \w+ lab_main_as_stored\w*\([^;]*\{$/m));
      assert.match(main.slice(0, main.indexOf("\n}\n")), /lab_par_map_\d+\(/);
    }
  });
}
