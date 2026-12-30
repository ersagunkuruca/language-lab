// I2031: on WebAssembly 16 or more copies of a number from 0 to 255, as
// counts start, are kept a byte a slot, and one replaced in place by
// another such number is a byte written. Any other number turns them back
// to whole slots first, an older version keeps its items, and the bytes of
// a file, which an array of its items shares, are never written.
// And an array made a list to be an array again is not copied.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call } from "../../ters/mcp/server.ts";
import { wasiImportsSource } from "../src/wasi-imports.ts";

const lab = join(import.meta.dirname, "../../ters/cli/ters.ts");

// name, inputs, body
const DEFS: [string, string[], string][] = [
  // The items from at on, each by step more, some of them past the end.
  ["counted", ["xs", "at", "step", "left"], "if left = 0 then xs else counted(replace in array(xs, at, first(item at(xs, at), else 0) + step), remainder(at * 7 + 3, 45), step, left - 1)"],
  ["fresh", ["n", "start", "step"], "counted(array of(copies(n, start)), 2, step, 60)"],
  // The same array twice over: the one written must not be the other.
  ["both", ["n", "start"], "xs = array of(copies(n, start)); ys = replace in array(xs, 3, 7); zs = replace in array(ys, 4, 300); [items of array(xs), items of array(ys), items of array(zs), items of array(array of(items of array(xs)))]"],
  ["shared", ["b"], "ys = counted(array of(byte items(b)), 1, 1, 30); [items of array(ys), byte items(b)]"],
];

test("counts kept as bytes on WebAssembly are the counts the evaluator has", () => {
  const dir = join(mkdtempSync(join(tmpdir(), "byte-counts-")), "counts"), out = join(dir, "..");
  mkdirSync(dir);
  writeFileSync(join(dir, "code.json"), JSON.stringify({ nodes: {}, defs: [] }) + "\n");
  writeFileSync(join(dir, "names.default.json"), "{}\n");
  const ask = (name: string, args: Record<string, unknown>) => { const r = call(name, args); assert.ok(!r.error, r.text); };
  ask("open", { path: dir });
  for (const [name, params] of DEFS) ask("define", { name, kind: "function", params });
  for (const [at, , text] of DEFS) ask("replace", { at, find: "□", text });
  ask("define", { name: "main", kind: "function", params: ["arguments"] });
  ask("replace", { at: "main", find: "□", text: `more = length(join all(arguments, "")); arrays = map([fresh(40, 0, 1), fresh(40, 0, 100), fresh(40, 254, 1), fresh(40, 3, 0 - 2), fresh(40, 0, 2 ^ 70), fresh(40, 300, 1), fresh(40, 0 - 1, 1), fresh(15, 0, 1), fresh(16, 255, 0), fresh(0, 0, 1), fresh(0 - 5, 0, 1), fresh(more, 1, 1)], (a) => items of array(a)); print(join all(map(append(arrays, append(both(20, 0), append(both(5, 0), append(shared(read bytes("long.bin")), shared(read bytes("short.bin")))))), show), "\\n"))` });

  const run = (cmd: string, args: string[]) => { const r = spawnSync(cmd, args, { cwd: out, encoding: "utf8" }); assert.equal(r.status, 0, r.stderr); return r.stdout; };
  writeFileSync(join(out, "long.bin"), Uint8Array.from({ length: 40 }, (_, i) => (i * 37 + 200) % 256));
  writeFileSync(join(out, "short.bin"), Uint8Array.from([9, 255, 0, 128, 7]));
  const given = "x".repeat(33);
  const want = run(process.execPath, [lab, "run", dir, "--evaluator", given]);
  assert.equal(want.trim().split("\n").length, 24);
  const built = spawnSync(process.execPath, [lab, "wasi", dir, "-o", join(out, "p.wasm")], { encoding: "utf8", env: { ...process.env, TERS_NO_KEPT_OUTPUT: "1", TERS_WASM_NAMES: "1" } });
  assert.equal(built.status, 0, built.stderr);
  writeFileSync(join(out, "run.mjs"), `import { readFileSync } from "node:fs"; import { WASI } from "node:wasi"; ${wasiImportsSource}
const w = new WASI({ version: "preview1", args: ["p", ...process.argv.slice(2)], preopens: { ".": "." }, returnOnExit: true });
w.start(new WebAssembly.Instance(await WebAssembly.compile(readFileSync("p.wasm")), wasiImports(w)));`);
  assert.equal(run(process.execPath, ["--no-warnings", "run.mjs", given]), want);
  const names = readFileSync(join(out, "p.wasm"));
  for (const f of ["array.copies.a", "array.replaceOwned.a", "array.ofBytes.a"]) assert.ok(names.includes(f), `uses ${f}`);
});
