// I2020: a text with characters wider than a byte is read by position
// without walking from its start each time: it remembers the last position
// looked for. Here such a text is read a character at a time forwards and
// backwards, which used to take a minute, and in jumps, short and long, on
// every compiled target, and must find what the evaluator finds.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call } from "../../ters/mcp/server.ts";
import { wasiImportsSource } from "../src/wasi-imports.ts";

const lab = join(import.meta.dirname, "../../ters/cli/ters.ts");
const written = "é€😀 a text the program writes out, ñ long enough to keep a position, ü 😀 and é";

function program(): string {
  const dir = join(mkdtempSync(join(tmpdir(), "text-positions-")), "positions");
  mkdirSync(dir);
  writeFileSync(join(dir, "code.json"), JSON.stringify({ nodes: {}, defs: [] }) + "\n");
  writeFileSync(join(dir, "names.default.json"), "{}\n");
  const ask = (name: string, args: Record<string, unknown>) => { const r = call(name, args); assert.ok(!r.error, r.text); };
  ask("open", { path: dir });
  // The places of € on the way, added up, so a wrong character shows.
  ask("define", { name: "seen", kind: "function", params: ["t", "i", "by", "left", "so far"] });
  ask("replace", { at: "seen", find: "□", text: 'if left < 1 then so far else seen(t, if i + by ≥ length(t) then i + by - length(t) else if i + by < 0 then i + by + length(t) else i + by, by, left - 1, if slice(t, i, i + 1) = "€" then so far + i else so far)' });
  // Every slice of one text, its end too.
  ask("define", { name: "slices", kind: "function", params: ["t"] });
  ask("replace", { at: "slices", find: "□", text: 'join all(map(range(length(t)), (i) => join all([slice(t, i, i + 2), slice(t, length(t) - i - 1, length(t) - i + 1)], "")), "|")' });
  ask("define", { name: "main", kind: "function", params: ["arguments"] });
  ask("replace", { at: "main", find: "□", text: 'many = if join all(arguments, "") = "long" then 60000 else 40; t = join all(copies(many, "aé€😀b"), ""); □' });
  ask("replace", { at: "main", find: "□", text: `n = length(t); print(join all([show(seen(t, 0, 1, n, 0)), show(seen(t, n - 1, -1, n, 0)), show(seen(t, 3, 7, n, 0)), show(seen(t, 0, 99, 300, 0)), show(seen(t, 5, -93, 300, 0)), slices(slice(t, 1, 90)), slices("${written}")], "\\n"))` });
  return dir;
}

test("a text of wide characters is read by position from the last one read", () => {
  const dir = program(), out = mkdtempSync(join(tmpdir(), "text-positions-out-"));
  const run = (cmd: string, args: string[]) => {
    const r = spawnSync(cmd, args, { cwd: out, encoding: "utf8", timeout: 20_000 });
    assert.equal(r.status, 0, r.stderr || String(r.error ?? r.signal));
    return r.stdout;
  };
  const build = (how: string, file: string) => spawnSync(process.execPath, [lab, how, dir, "-o", join(out, file)], { encoding: "utf8" });
  const want = spawnSync(process.execPath, [lab, "run", dir, "z"], { encoding: "utf8" });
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
  for (const [name, go] of targets) assert.equal(go("z"), want.stdout, name);
  // 300,000 characters: every € once each way.
  const all = String(60000 * 2 + 5 * (60000 * 59999 / 2));
  for (const [name, go] of targets) {
    if (name === "ters compile") continue;
    assert.deepEqual(go("long").split("\n").slice(0, 3), [all, all, all], `${name}, long`);
  }
});
