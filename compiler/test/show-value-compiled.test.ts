// show given as a value, on C and WebAssembly (I803): since I562 picks
// show's meaning where it is named alone, `map(ints("ab"), show)` names
// show of any value, which C and WASI refused ("uses show as a value
// (functions and data need a heap)") while the evaluator and JavaScript
// printed it. It is a closure showing its input as show called on it does
// (scalar.ts showValue).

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

test("show given as a value prints as show called does, on WebAssembly (I803)", () => {
  const programs: [string, string, string][] = [
    ["2\n", "[length(characters(s))]", "print(join all(map(ints(\"ab\"), show), \" \"))"],
    ["(1, \"a\"); (2, \"a\")\n", "[(1, s), (2, s)]", "print(join all(map(ints(\"a\"), show), \"; \"))"],
    ["[1] | []\n", "[[length(characters(s))], []]", "print(join all(map(ints(\"a\"), show), \" | \"))"],
  ];
  for (const [want, body, text] of programs) {
    const dir = join(mkdtempSync(join(tmpdir(), "show-value-")), "p");
    mkdirSync(dir);
    writeFileSync(join(dir, "code.json"), JSON.stringify({ nodes: {}, defs: [] }) + "\n");
    writeFileSync(join(dir, "names.default.json"), "{}\n");
    const ask = (name: string, args: Record<string, unknown>) => { const r = call(name, args); assert.ok(!r.error, r.text); };
    ask("open", { path: dir });
    ask("define", { name: "ints", kind: "function", params: ["s"] });
    ask("replace", { at: "ints", find: "□", text: body });
    ask("define", { name: "main", kind: "function", params: [] });
    ask("replace", { at: "main", find: "□", text });
    assert.equal(spawnSync(process.execPath, [lab, "run", dir, "--evaluator"], { encoding: "utf8", env }).stdout, want);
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
