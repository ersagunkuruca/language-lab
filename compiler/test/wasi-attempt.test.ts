// An attempt whose body can't abort, as `ters wasi` builds it (I448): its
// arm reads the last abort's reason from a global that was only declared
// where something aborts, so `print(show(attempt(() => 5)))` built a module
// that failed to load ("Invalid global index: 0"). The evaluator, JS and
// C print done(5).

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call } from "../../ters/mcp/server.ts";

test("an attempt that can't abort loads and runs on WebAssembly (I448)", () => {
  const lab = join(import.meta.dirname, "../../ters/cli/ters.ts");
  const dir = join(mkdtempSync(join(tmpdir(), "attempt-wasi-")), "p");
  mkdirSync(dir);
  writeFileSync(join(dir, "code.json"), JSON.stringify({ nodes: {}, defs: [] }) + "\n");
  writeFileSync(join(dir, "names.default.json"), "{}\n");
  const ask = (name: string, args: Record<string, unknown>) => { const r = call(name, args); assert.ok(!r.error, r.text); };
  ask("open", { path: dir });
  ask("define", { name: "main", kind: "function", params: [] });
  ask("replace", { at: "main", find: "□", text: 'print(show(attempt(() => 5)))\nprint(show(attempt(() => "x")))' });
  const wasm = join(dir, "..", "p.wasm");
  const b = spawnSync(process.execPath, [lab, "wasi", dir, "-o", wasm], { encoding: "utf8", env: { ...process.env, TERS_NO_KEPT_OUTPUT: "1" } });
  assert.equal(b.status, 0, b.stderr);
  const w = spawnSync(process.execPath, ["--no-warnings", "--input-type=module", "-e", `import { WASI } from "node:wasi"; import { readFileSync } from "node:fs"; import { wasiImports } from ${JSON.stringify(join(import.meta.dirname, "../src/wasi-imports.ts"))}; const w = new WASI({ version: "preview1", args: ["p"], returnOnExit: true }); process.exitCode = w.start(new WebAssembly.Instance(new WebAssembly.Module(readFileSync(process.argv[1])), wasiImports(w)));`, wasm], { encoding: "utf8" });
  assert.equal(w.stdout, 'done(5)\ndone("x")\n', w.stderr);
});
