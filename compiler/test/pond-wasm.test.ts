// C389: pond on WebAssembly. Two helpers for the host were both named
// `Pool slots.slots(<key>)`, the same record's field at the same key, so
// the module didn't load (export names must differ). It now loads and
// prints what compiled JavaScript does.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { wasiImportsSource } from "../src/wasi-imports.ts";

const lab = join(import.meta.dirname, "../../ters/cli/ters.ts");
const folder = join(import.meta.dirname, "../gaps/pond");

test("pond on WebAssembly loads and prints as compiled JavaScript (C389)", () => {
  const dir = mkdtempSync(join(tmpdir(), "pond-wasm-"));
  const args = ["100", "200"];
  const js = spawnSync(process.execPath, [lab, "compile", folder, "-o", join(dir, "p.mjs")], { encoding: "utf8" });
  assert.equal(js.status, 0, js.stderr);
  const want = spawnSync(process.execPath, [join(dir, "p.mjs"), ...args], { encoding: "utf8", env: { ...process.env, TERS_WORKERS: "0" } });
  assert.equal(want.status, 0, want.stderr);
  writeFileSync(join(dir, "w.mjs"), `import { readFileSync } from "node:fs"; import { WASI } from "node:wasi"; ${wasiImportsSource}
const w = new WASI({ version: "preview1", args: ["p", ...process.argv.slice(3)], returnOnExit: true });
w.start(new WebAssembly.Instance(await WebAssembly.compile(readFileSync(process.argv[2])), wasiImports(w)));`);
  const out = join(dir, "p.wasm");
  const b = spawnSync(process.execPath, [lab, "wasi", folder, "-o", out], { encoding: "utf8" });
  assert.equal(b.status, 0, b.stderr);
  const r = spawnSync(process.execPath, ["--no-warnings", join(dir, "w.mjs"), out, ...args], { encoding: "utf8", env: { ...process.env, TERS_WORKERS: "0" } });
  assert.equal(r.stderr, "");
  assert.equal(r.stdout, want.stdout);
});
