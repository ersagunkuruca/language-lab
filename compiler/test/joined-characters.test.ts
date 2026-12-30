// I2029: `join all(map(characters(t), f), "")` is one walk of the text on
// every compiled target, that copies what lies between the characters f
// changes at once and gives back a text f leaves as it was: no list of the
// characters is made. f is asked once for each character, in order, and one
// that has no answer or aborts does so as the evaluator says.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call } from "../../ters/mcp/server.ts";
import { wasiImportsSource } from "../src/wasi-imports.ts";

const lab = join(import.meta.dirname, "../../ters/cli/ters.ts");

// name, inputs, body. `sign` is what f adds, so it is a function that holds something.
const DEFS: [string, string[], string][] = [
  ["doubled", ["t", "sign"], 'join all(map(characters(t), (c) => if c = "a" then c ++ sign else c), "")'],
  ["dropped", ["t"], 'join all(map(characters(t), (c) => if c = "é" then "" else if c = "😀" then "[smile]" else c), "")'],
  ["quoted", ["t"], "json printed(json list([json text(t), json object([(t, json text(\"x\"))])]))"],
  ["answered", ["t"], 'first(join all(map(characters(t), (c) => if c = "!" then fail() else c), ""), else "none")'],
  ["spaced", ["t"], 'join all(map(characters(t), (c) => if c = "a" then "A" else c), " ")'],
];

test("a text with some of its characters changed is one walk of it", () => {
  const dir = join(mkdtempSync(join(tmpdir(), "joined-characters-")), "joined"), out = join(dir, "..");
  mkdirSync(dir);
  writeFileSync(join(dir, "code.json"), JSON.stringify({ nodes: {}, defs: [] }) + "\n");
  writeFileSync(join(dir, "names.default.json"), "{}\n");
  const ask = (name: string, args: Record<string, unknown>) => { const r = call(name, args); assert.ok(!r.error, r.text); };
  ask("open", { path: dir });
  for (const [name, params] of DEFS) ask("define", { name, kind: "function", params });
  for (const [at, , text] of DEFS) ask("replace", { at, find: "□", text });
  ask("define", { name: "main", kind: "function", params: ["arguments"] });
  const texts = ['""', '"plain and clean"', '"a"', '"banana"', '"é"', '"caf\u00e9 😀 naïve a"', '"a \\"quote\\" and \\\\ and a\\nnew line"', '"stop! a"', "join all(arguments, \"\")", "t ++ t ++ t ++ t ++ t"];
  ask("replace", { at: "main", find: "□", text: `t = "a long text that is a view, é and a, once it is cut or grown past what is kept short"; print(join all(map([${texts.join(", ")}], (x) => join all([doubled(x, "+"), dropped(x), quoted(x), answered(x), spaced(x), x], "|")), "\\n"))` });

  const run = (cmd: string, args: string[]) => { const r = spawnSync(cmd, args, { cwd: out, encoding: "utf8" }); assert.equal(r.status, 0, r.stderr); return r.stdout; };
  const build = (how: string, file: string) => spawnSync(process.execPath, [lab, how, dir, "-o", join(out, file)], { encoding: "utf8" });
  const want = run(process.execPath, [lab, "run", dir, "é\ta"]);
  assert.match(want, /^ba\+na\+na\+\|banana\|/m);
  const js = build("compile", "p.js"); assert.equal(js.status, 0, js.stderr);
  assert.equal(run(process.execPath, ["p.js", "é\ta"]), want, "ters compile");
  const wasi = build("wasi", "p.wasm"); assert.equal(wasi.status, 0, wasi.stderr);
  writeFileSync(join(out, "run.mjs"), `import { readFileSync } from "node:fs"; import { WASI } from "node:wasi"; ${wasiImportsSource}
const w = new WASI({ version: "preview1", args: ["p", ...process.argv.slice(2)], returnOnExit: true });
w.start(new WebAssembly.Instance(await WebAssembly.compile(readFileSync("p.wasm")), wasiImports(w)));`);
  assert.equal(run(process.execPath, ["--no-warnings", "run.mjs", "é\ta"]), want, "ters wasi");
  const native = build("native", "p");
  if (native.status !== 0) { assert.match(native.stderr, /no C compiler|cc: not found/, native.stderr); return; }
  assert.equal(run(join(out, "p"), ["é\ta"]), want, "ters native");
  const c = readFileSync(join(out, "p.c"), "utf8"), quoted = /^static lab_cell \* lab_json_quoted_spelled\w*\([^\n]*\) \{\n[\s\S]*?^\}/m.exec(c)?.[0];
  assert.ok(quoted && /lab_joined_characters/.test(quoted) && !/lab_text_characters|lab_text_joinAll/.test(quoted), "no list of a text's characters to write it as JSON");
});
