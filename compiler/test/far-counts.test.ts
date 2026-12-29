// A loop's count that starts or steps near 2^62 (I2010): as a plain int64
// it would leave the small Ints in a few rounds and stop, so such a loop
// runs as written (untagged-ints.ts). The evaluator, C and WebAssembly give
// the same.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call } from "../../ters/mcp/server.ts";

const lab = join(import.meta.dirname, "../../ters/cli/ters.ts");

test("counts that start and step on either side of the limits", () => {
  const dir = join(mkdtempSync(join(tmpdir(), "far-counts-")), "p");
  mkdirSync(dir);
  writeFileSync(join(dir, "code.json"), JSON.stringify({ nodes: {}, defs: [] }) + "\n");
  writeFileSync(join(dir, "names.default.json"), "{}\n");
  const ask = (name: string, args: Record<string, unknown>) => { const r = call(name, args); assert.ok(!r.error, r.text); };
  ask("open", { path: dir });
  // Stepped by a literal, by an input kept as it is, and by a long literal.
  ask("define", { name: "up", kind: "function", params: ["i", "n", "t"] });
  ask("replace", { at: "up", find: "□", text: "if n < 1 then t + i else up(i + 1, n - 1, first(remainder(t * 3 + i, 1009), else 0))" });
  ask("define", { name: "by", kind: "function", params: ["i", "s", "n", "t"] });
  ask("replace", { at: "by", find: "□", text: "if n < 1 then t + i else by(i - s, s, n - 1, first(remainder(t * 3 + i, 1009), else 0))" });
  ask("define", { name: "far", kind: "function", params: ["i", "n", "t"] });
  ask("replace", { at: "far", find: "□", text: "if n < 1 then t + i else far(i + 1152921504606846976, n - 1, first(remainder(t * 3 + i, 1009), else 0))" });
  const near = ["2 ^ 31", "2 ^ 61", "2 ^ 62", "2 ^ 63"].flatMap((x) => [`${x} - 3`, `${x} + 3`, `0 - ${x} + 3`, `0 - ${x} - 3`]);
  ask("define", { name: "main", kind: "function", params: [] });
  ask("replace", { at: "main", find: "□", text: ["0", ...near].flatMap((x) => [`print(show(up(${x}, 9, 1)))`, `print(show(by(${x}, 5, 9, 1)))`, `print(show(by(7, ${x}, 9, 1)))`, `print(show(far(${x}, 9, 1)))`]).join("; ") });
  const env = { ...process.env, TERS_NO_KEPT_OUTPUT: "1" };
  const run = (...args: string[]) => { const r = spawnSync(args[0], args.slice(1), { encoding: "utf8", env }); assert.equal(r.status, 0, r.stderr); return r.stdout; };
  const wanted = run(process.execPath, lab, "run", dir, "--evaluator"), exe = join(dir, "../exe"), wasm = join(dir, "../out.wasm"), host = join(dir, "../run.mjs");
  run(process.execPath, lab, "native", dir, "-o", exe);
  assert.equal(run(exe), wanted);
  assert.match(readFileSync(`${exe}.c`, "utf8"), /lab__i64_near\(p0, 61\)/, "a loop asks how far its count is from the limit");
  run(process.execPath, lab, "wasi", dir, "-o", wasm);
  writeFileSync(host, `import { WASI } from "node:wasi"; import { readFileSync } from "node:fs";
const w = new WASI({ version: "preview1", args: ["out"], returnOnExit: true });
const { instance } = await WebAssembly.instantiate(readFileSync(process.argv[2]), w.getImportObject());
process.exitCode = w.start(instance);
`);
  assert.equal(run(process.execPath, "--no-warnings", host, wasm), wanted);
});
