// I2025: in C, a text nothing else holds takes what is added to it in place,
// and a text of one plain letter is one laid down once. Here a text is built
// a character at a time, in front and behind, short and long, while some of
// the texts on the way are kept or added to twice: each must still be what
// it was, as the evaluator says, on every compiled target.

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
  const dir = join(mkdtempSync(join(tmpdir(), "text-grows-")), "grows");
  mkdirSync(dir);
  writeFileSync(join(dir, "code.json"), JSON.stringify({ nodes: {}, defs: [] }) + "\n");
  writeFileSync(join(dir, "names.default.json"), "{}\n");
  const ask = (name: string, args: Record<string, unknown>) => { const r = call(name, args); assert.ok(!r.error, r.text); };
  ask("open", { path: dir });
  // Every fifth text is kept, and what it becomes is made from it twice.
  ask("define", { name: "grow", kind: "function", params: ["t", "i", "so far", "kept"] });
  ask("replace", { at: "grow", find: "□", text: 'if i ≥ length(t) then join all(cons(so far, kept), "\\n") else if remainder(i, 5) = 0 then grow(t, i + 1, so far ++ slice(t, i, i + 1), cons(so far, cons(so far ++ "!", kept))) else grow(t, i + 1, so far ++ slice(t, i, i + 1), kept)' });
  ask("define", { name: "front", kind: "function", params: ["t", "i", "so far"] });
  ask("replace", { at: "front", find: "□", text: 'if i ≥ length(t) then so far else front(t, i + 1, slice(t, i, i + 1) ++ so far)' });
  ask("define", { name: "main", kind: "function", params: ["arguments"] });
  ask("replace", { at: "main", find: "□", text: 'a = join all(arguments, ""); t = join all([a, "The quick \\"brown\\" fox é jumps 😀 over", a, "the lazy dog, again and again, till the text is a long one: ", a, a], ""); □' });
  ask("replace", { at: "main", find: "□", text: 'print(join all([grow(t, 0, "", nil), front(t, 0, ""), a ++ a, a ++ a ++ a, join all(map(characters(t), (c) => c ++ c), "-"), a], "\\n"))' });
  return dir;
}

test("a text grown in place changes no text kept on the way", () => {
  const dir = program(), out = mkdtempSync(join(tmpdir(), "text-grows-out-"));
  const run = (cmd: string, args: string[]) => {
    const r = spawnSync(cmd, args, { cwd: out, encoding: "utf8", timeout: 20_000 });
    assert.equal(r.status, 0, r.stderr || String(r.error ?? r.signal));
    return r.stdout;
  };
  const build = (how: string, file: string) => spawnSync(process.execPath, [lab, how, dir, "-o", join(out, file)], { encoding: "utf8" });
  const js = build("compile", "p.js"); assert.equal(js.status, 0, js.stderr);
  const wasi = build("wasi", "p.wasm"); assert.equal(wasi.status, 0, wasi.stderr);
  writeFileSync(join(out, "run.mjs"), `import { readFileSync } from "node:fs"; import { WASI } from "node:wasi"; ${wasiImportsSource}
const w = new WASI({ version: "preview1", args: ["p", ...process.argv.slice(2)], returnOnExit: true });
w.start(new WebAssembly.Instance(await WebAssembly.compile(readFileSync("p.wasm")), wasiImports(w)));`);
  const targets: [string, (a: string) => string][] = [
    ["ters compile", (a) => run(process.execPath, ["p.js", a])],
    ["ters wasi", (a) => run(process.execPath, ["--no-warnings", "run.mjs", a])],
  ];
  const native = build("native", "p");
  if (native.status === 0) {
    assert.match(readFileSync(join(out, "p.c"), "utf8"), /lab_text_concat\(/, "the text is built by adding to it");
    targets.push(["ters native", (a) => run(join(out, "p"), [a])]);
  } else assert.match(native.stderr, /no C compiler|cc: not found/, native.stderr);
  for (const a of ["z", "é", "some words of its own, long enough that no text of it is a short one at all"]) {
    const want = spawnSync(process.execPath, [lab, "run", dir, a], { encoding: "utf8" });
    assert.equal(want.status, 0, want.stderr);
    for (const [name, go] of targets) assert.equal(go(a), want.stdout, name);
  }
});
