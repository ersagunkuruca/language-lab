// Long input to the library's readers (GR5): a JSON list or object read by
// descent, the blanks between its tokens, and the characters of UTF-8 each
// took a frame of WebAssembly's stack per item, and 4,000 items stopped the
// program, where SPEC 5.7 promises no stack limit. deep-loops.ts now takes
// a function going along a text, a call of itself in what a match looks at,
// and two functions calling each other where one calls itself too. And
// short odd input, where what each target answers must be the evaluator's.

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
const N = 30000;
const t = (s: string) => JSON.stringify(s);
const long: [string, string, string][] = [
  ["a list", `length(first(json as list(json read("[" ++ joined(map(range(${N}), (i) => show(i)), ",") ++ "]")), else nil))`, String(N)],
  ["a list with its last item wrong", `(match attempt(() => json read("[" ++ joined(map(range(${N}), (i) => show(i)), ",") ++ ",]"))\n  done(j) → "read"\n  refused(why) → "refused")`, t("refused")],
  ["a list read as numbers", `sum(first(from json(json read("[" ++ joined(map(range(${N}), (i) => show(i)), ",") ++ "]")), else [0.5]))`, String((N * (N - 1)) / 2)],
  ["an object", `length(json printed(json read("{" ++ joined(map(range(${N}), (i) => "\\"k\\" : 1"), " , ") ++ "}")))`, String(N * 6 + 1)],
  ["blanks", `json printed(json read("[1" ++ joined(copies(${N}, " \\n\\t"), "") ++ ",2]"))`, t("[1,2]")],
  ["UTF-8", `length(text of utf8(utf8 of(joined(copies(${N}, "aé€😀"), ""))))`, String(N * 4)],
  ["UTF-8 with its last character cut", `attempt(() => text of utf8(bytes of(append(flatten(copies(${N}, [195, 169])), [195]))))`, `refused("text of utf8: the bytes end inside a character")`],
];
const odd = ["", " ", "[]", "[ ]", " [ 1 , 2 ] ", "[1,2", "[1 2]", "[,]", "[1,]", "{}", "{ }", "{\"a\":1}", "{ \"a\" : [ ] , \"b\" : { } }", "{\"a\":1,}", "{\"a\" 1}", "{\"a\":}", "\t\r\n[\t1\r,\n2 ]\t", "[1\u00a0]", "[[],[[]],{\"x\":[1,{\"y\":null}]}]", "[true,false,null,\"\\u00e9\\n\"]", "[1] x", "[\"a,b\",\"]\"]"];

function built(body: string): string {
  const dir = join(mkdtempSync(join(tmpdir(), "deep-readers-")), "p");
  mkdirSync(dir);
  writeFileSync(join(dir, "code.json"), JSON.stringify({ nodes: {}, defs: [] }) + "\n");
  writeFileSync(join(dir, "names.default.json"), "{}\n");
  const ask = (tool: string, args: Record<string, unknown>) => { const r = call(tool, args); assert.ok(!r.error, r.text); };
  ask("open", { path: dir });
  ask("define", { name: "main", kind: "function", params: [] });
  ask("replace", { at: "main", find: "□", text: body });
  return dir;
}
const lines = (r: { stdout: string; stderr: string }) => { assert.ok(r.stdout, r.stderr.slice(0, 600)); return r.stdout.trimEnd().split("\n"); };
function onWasi(dir: string): string[] {
  const wasm = join(dir, "..", "p.wasm"), made = spawnSync(process.execPath, [lab, "wasi", dir, "-o", wasm], { encoding: "utf8", env });
  assert.equal(made.status, 0, made.stderr);
  writeFileSync(join(dir, "..", "run.cjs"), `const { readFileSync } = require("node:fs"), { WASI } = require("node:wasi"); ${wasiImportsSource}
const w = new WASI({ version: "preview1", args: ["p"], returnOnExit: true });
process.exitCode = w.start(new WebAssembly.Instance(new WebAssembly.Module(readFileSync(${JSON.stringify(wasm)})), wasiImports(w)));
`);
  return lines(spawnSync(process.execPath, [join(dir, "..", "run.cjs")], { encoding: "utf8" }));
}

test("the readers take input tens of thousands long on WebAssembly (GR5)", () => {
  const got = onWasi(built(`{ ${long.map(([, e]) => `print(show(${e}))`).join("; ")} }`));
  long.forEach(([what, , want], i) => assert.equal(got[i], want, what));
});

test("short odd JSON is read as the evaluator reads it on every target (GR5)", () => {
  const dir = built(`{ ${odd.map((s) => `print(show(attempt(() => json read(${t(s)}))))`).join("; ")} }`);
  const want = lines(spawnSync(process.execPath, [lab, "run", dir, "--evaluator"], { encoding: "utf8", env }));
  assert.equal(want.length, odd.length);
  assert.deepEqual(onWasi(dir), want);
  assert.deepEqual(lines(spawnSync(process.execPath, [lab, "run", dir], { encoding: "utf8", env })), want);
  const exe = join(dir, "..", "p.exe"), made = spawnSync(process.execPath, [lab, "native", dir, "-o", exe], { encoding: "utf8", env });
  assert.equal(made.status, 0, made.stderr);
  assert.deepEqual(lines(spawnSync(exe, [], { encoding: "utf8" })), want);
});

// A map offered to the workers took the runtime's path at every level, which
// keeps its calls on the stack: past some levels inside one it isn't offered,
// and the compiled map goes on, on the heap (I3038, SPEC 5.7).
test("JSON nested tens of thousands deep is read, printed and shown in JavaScript and natively (I3038)", () => {
  const D = 20000, around = (open: string, close: string) => `(joined(copies(${D}, ${t(open)}), "") ++ "1" ++ joined(copies(${D}, ${t(close)}), ""))`;
  const deep: [string, string][] = [
    [`length(json printed(json read(${around("[", "]")})))`, String(2 * D + 1)],
    [`length(json printed(json read(${around("{\"a\":", "}")})))`, String(6 * D + 1)],
    [`json printed(json read(${around("[[],", ",2]")})) = ${around("[[],", ",2]")}`, "true"],
    [`json read(${around("[", "]")}) = json read(${around("[", "]")})`, "true"],
  ];
  const dir = built(`{ ${deep.map(([e]) => `print(show(${e}))`).join("; ")} }`), want = deep.map(([, w]) => w);
  for (const TERS_WORKERS of ["3", "0"]) assert.deepEqual(lines(spawnSync(process.execPath, [lab, "run", dir], { encoding: "utf8", env: { ...env, TERS_WORKERS } })), want);
  const exe = join(dir, "..", "p.exe"), made = spawnSync(process.execPath, [lab, "native", dir, "-o", exe], { encoding: "utf8", env });
  assert.equal(made.status, 0, made.stderr);
  assert.deepEqual(lines(spawnSync(exe, [], { encoding: "utf8" })), want);
  // The evaluator can't yet, and says so.
  const r = spawnSync(process.execPath, [lab, "run", dir, "--evaluator"], { encoding: "utf8", env });
  assert.match(r.stderr, /^ters: out of stack: [^\n]*\n$/);
});
