// I2023: `array of(copies(n, x))`, and the array of a map that gives the
// same written value for every number, are filled at once (`array.copies`,
// written-arrays.ts), with no list made. Every target gives what the
// evaluator does: no items, fewer and more than 16 (from which a byte a
// slot is kept), a value that fits a byte and ones that don't, a Text and
// an array as items, and each array changed after without the other.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call } from "../../ters/mcp/server.ts";
import { wasiImportsSource } from "../src/wasi-imports.ts";

const lab = join(import.meta.dirname, "../../ters/cli/ters.ts");
function program(): string {
  const dir = join(mkdtempSync(join(tmpdir(), "array-copies-")), "filled");
  mkdirSync(dir);
  writeFileSync(join(dir, "code.json"), JSON.stringify({ nodes: {}, defs: [] }) + "\n");
  writeFileSync(join(dir, "names.default.json"), "{}\n");
  const ask = (name: string, args: Record<string, unknown>) => { const r = call(name, args); assert.ok(!r.error, r.text); };
  ask("open", { path: dir });
  ask("define", { name: "changed", kind: "function", params: ["a", "x"] });
  ask("replace", { at: "changed", find: "□", text: 'b = replace in array(replace in array(a, 0, x), 17, x); join all([join all(map(items of array(a), show), ","), join all(map(items of array(b), show), ","), join all(map(items of array(push(a, x)), show), ",")], " / ")' });
  ask("define", { name: "all of", kind: "function", params: ["n"] });
  ask("replace", { at: "all of", find: "□", text: 'join all([changed(array of(copies(n, 7)), 300), changed(array of(copies(n, 300)), 5), changed(array of(copies(n, 2 ^ 80)), 1), changed(array of(copies(n, 0 - 1)), 1), changed(array of(copies(n, n + 0)), 9), changed(array of(copies(n, 0.5)), 1.5), changed(array of(map(range(n), (i) => 0)), 4), changed(array of(map(range(n), (i) => i)), 4), join all(items of array(array of(copies(n, "é"))), "")], "\\n")' });
  ask("define", { name: "main", kind: "function", params: ["arguments"] });
  ask("replace", { at: "main", find: "□", text: 'more = length(join all(arguments, "")); rows = array of(copies(3 + more, array of(copies(2, 0)))); print(join all(append(map([0 - 2, 0, 1, 15, 16, 40], (n) => all of(n + more)), [join all(map(items of array(replace in array(rows, 1, array of([8, 9]))), (r) => join all(map(items of array(r), show), "")), ",")]), "\\n"))' });
  return dir;
}

test("an array of copies is filled at once", () => {
  const dir = program(), out = mkdtempSync(join(tmpdir(), "array-copies-out-"));
  const run = (cmd: string, args: string[]) => {
    const r = spawnSync(cmd, args, { cwd: out, encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr || String(r.error ?? r.signal));
    return r.stdout;
  };
  const build = (how: string, file: string) => spawnSync(process.execPath, [lab, how, dir, "-o", join(out, file)], { encoding: "utf8" });
  const want = spawnSync(process.execPath, [lab, "run", dir], { encoding: "utf8" });
  assert.equal(want.status, 0, want.stderr);
  const js = build("compile", "p.js"); assert.equal(js.status, 0, js.stderr);
  const wasi = build("wasi", "p.wasm"); assert.equal(wasi.status, 0, wasi.stderr);
  writeFileSync(join(out, "run.mjs"), `import { readFileSync } from "node:fs"; import { WASI } from "node:wasi"; ${wasiImportsSource}
const w = new WASI({ version: "preview1", args: ["p", ...process.argv.slice(2)], returnOnExit: true });
w.start(new WebAssembly.Instance(await WebAssembly.compile(readFileSync("p.wasm")), wasiImports(w)));`);
  const targets: [string, (...args: string[]) => string][] = [
    ["ters compile", (...a) => run(process.execPath, ["p.js", ...a])],
    ["ters wasi", (...a) => run(process.execPath, ["--no-warnings", "run.mjs", ...a])],
  ];
  const native = build("native", "p");
  if (native.status === 0) targets.push(["ters native", (...a) => run(join(out, "p"), a)]);
  else assert.match(native.stderr, /no C compiler|cc: not found/, native.stderr);
  for (const [name, go] of targets) assert.equal(go(), want.stdout, name);
  assert.match(want.stdout, /1208925819614629174706176,/);
  if (native.status === 0) assert.match(readFileSync(join(out, "p.c"), "utf8"), /[^ ]* = lab_array_copies_a\d+\(/);
  assert.match(readFileSync(join(out, "p.js"), "utf8"), /copies/);
});

// The library's `copies` is brought in where the program itself never calls
// it (mnist's zeros, `array of(map(range(n), (i) => 0))`).
test("a map giving one written value is filled at once in a program with no copies", () => {
  const dir = join(mkdtempSync(join(tmpdir(), "array-zeros-")), "zeros");
  mkdirSync(dir);
  writeFileSync(join(dir, "code.json"), JSON.stringify({ nodes: {}, defs: [] }) + "\n");
  writeFileSync(join(dir, "names.default.json"), "{}\n");
  const ask = (name: string, args: Record<string, unknown>) => { const r = call(name, args); assert.ok(!r.error, r.text); };
  ask("open", { path: dir });
  ask("define", { name: "main", kind: "function", params: ["arguments"] });
  ask("replace", { at: "main", find: "□", text: 'print(join all(map(items of array(replace in array(array of(map(range(length(join all(arguments, ""))), (i) => 0.5)), 1, 2.5)), show), " "))' });
  const js = join(dir, "../p.js"), r = spawnSync(process.execPath, [lab, "compile", dir, "-o", js], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.match(readFileSync(js, "utf8"), /copies/);
  assert.equal(spawnSync(process.execPath, [js, "abc"], { encoding: "utf8" }).stdout, "0.5 2.5 0.5\n");
});

// Where the compiler keeps the program's lists as arrays, `copies` gives one
// itself, and fills it at once too (I2026).
test("copies of a list kept as an array is filled at once", () => {
  const dir = join(mkdtempSync(join(tmpdir(), "list-copies-")), "listed");
  mkdirSync(dir);
  writeFileSync(join(dir, "code.json"), JSON.stringify({ nodes: {}, defs: [] }) + "\n");
  writeFileSync(join(dir, "names.default.json"), "{}\n");
  const ask = (name: string, args: Record<string, unknown>) => { const r = call(name, args); assert.ok(!r.error, r.text); };
  ask("open", { path: dir });
  ask("define", { name: "read", kind: "function", params: ["n", "x"] });
  ask("replace", { at: "read", find: "□", text: 'xs = copies(n, x); join all(map(range(20), (i) => show(item at(xs, remainder(i * 7, 50), 9))), " ") ++ " of " ++ show(length(xs))' });
  ask("define", { name: "main", kind: "function", params: ["arguments"] });
  ask("replace", { at: "main", find: "□", text: 'more = length(join all(arguments, "")); print(join all(map([0 - 5, 0, 1, 16, 40], (n) => read(n + more, more + 2)), "\\n"))' });
  const want = spawnSync(process.execPath, [lab, "run", dir, "abc"], { encoding: "utf8" });
  assert.equal(want.status, 0, want.stderr);
  const js = join(dir, "../p.js"), r = spawnSync(process.execPath, [lab, "compile", dir, "-o", js], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(spawnSync(process.execPath, [js, "abc"], { encoding: "utf8" }).stdout, want.stdout);
  const c = join(dir, "../p"), native = spawnSync(process.execPath, [lab, "native", dir, "-o", c], { encoding: "utf8" });
  if (native.status !== 0) { assert.match(native.stderr, /no C compiler|cc: not found/, native.stderr); return; }
  assert.match(readFileSync(c + ".c", "utf8"), /= lab_array_copies_a\d+\(|return lab_array_copies_a\d+\(/);
  assert.equal(spawnSync(c, ["abc"], { encoding: "utf8" }).stdout, want.stdout);
});
