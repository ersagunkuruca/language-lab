// I2021: a piece of a text is compared where it lies (text-pieces.ts), with
// no text made of it, and says what the evaluator says: before the start,
// past the end, empty and backwards ranges, in a text of one-byte
// characters and in one of wider ones, whichever side the piece is on.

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
  const dir = join(mkdtempSync(join(tmpdir(), "text-pieces-")), "pieces");
  mkdirSync(dir);
  writeFileSync(join(dir, "code.json"), JSON.stringify({ nodes: {}, defs: [] }) + "\n");
  writeFileSync(join(dir, "names.default.json"), "{}\n");
  const ask = (name: string, args: Record<string, unknown>) => { const r = call(name, args); assert.ok(!r.error, r.text); };
  ask("open", { path: dir });
  ask("define", { name: "hits", kind: "function", params: ["t", "p"] });
  ask("replace", { at: "hits", find: "□", text: 'join all(map(range(9), (i) => join all(map(range(9), (j) => join all([if slice(t, i - 2, j - 2) = p then "x" else ".", if p = slice(t, i, i + j - 3) then "y" else "."], "")), "")), "/")' });
  ask("define", { name: "written", kind: "function", params: ["t"] });
  ask("replace", { at: "written", find: "□", text: 'join all(map(range(9), (i) => join all([if slice(t, i, i + 2) = "é€" then "1" else ".", if "bc" = slice(t, i - 1, i + 1) then "2" else ".", if slice(t, i, i - 1) = "" then "3" else "."], "")), "")' });
  ask("define", { name: "main", kind: "function", params: ["arguments"] });
  ask("replace", { at: "main", find: "□", text: 'extra = join all(arguments, ""); □' });
  ask("replace", { at: "main", find: "□", text: 'plain = join all(["abc", "abc"], extra); wide = join all(["aé€", "bcé€"], extra); print(join all([hits(plain, "bc"), hits(plain, ""), hits(wide, "é€"), hits(wide, "€b"), hits(plain, "abcabcd"), hits(extra, ""), written(plain), written(wide)], "\\n"))' });
  return dir;
}

test("a piece of a text is compared where it lies", () => {
  const dir = program(), out = mkdtempSync(join(tmpdir(), "text-pieces-out-"));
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
  assert.match(want.stdout, /x/); assert.match(want.stdout, /y/); assert.match(want.stdout, /1/); assert.match(want.stdout, /2/);
  if (native.status === 0) {
    const c = readFileSync(join(out, "p.c"), "utf8");
    assert.match(c, /= lab_text_pieceIs\(|\(lab_text_pieceIs\(|[^*]lab_text_pieceIs\(lab/); assert.doesNotMatch(c, /lab_text_equal\(lab_text_slice/);
  }
});
