// `text of utf8` against the host's strict TextDecoder, on every target
// (I1607): it read a character written in more bytes than it needs, C0 AF
// as "/" and E0 80 80 as a NUL, which RFC 3629 forbids because a check made
// on the bytes misses such a "/". The sequences are the edges of each
// length, then some made of the bytes the rules turn on.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call } from "../../ters/mcp/server.ts";

const EDGES = ["", "2f", "7f", "c0af", "c080", "c1bf", "c280", "dfbf", "e08080", "e09fbf", "e0a080", "ed9fbf", "eda080", "edbfbf", "ee8080", "efbfbf", "f0808080", "f08fbfbf", "f0908080", "f48fbfbf", "f4908080", "f5808080", "f8", "ff", "80", "c3", "e282", "f09f98", "41c0af42"];
const BYTES = [0x41, 0x80, 0x8f, 0x90, 0x9f, 0xa0, 0xbf, 0xc0, 0xc1, 0xc2, 0xdf, 0xe0, 0xe1, 0xed, 0xef, 0xf0, 0xf1, 0xf4, 0xf5];

function sequences(): string[] {
  let seed = 1607;
  const next = (n: number) => { seed = (seed * 1103515245 + 12345) % 2 ** 31; return Math.floor((seed / 2 ** 31) * n); };
  // A lead and mostly following bytes, so that many are whole characters.
  const some = Array.from({ length: 200 }, () => [BYTES[7 + next(12)], ...Array.from({ length: 1 + next(3) }, () => BYTES[1 + next(6)])]);
  return [...EDGES, ...some.map((xs) => Buffer.from(xs).toString("hex"))];
}

test("text of utf8 takes the bytes a strict decoder takes, and no others, on every target (I1607)", () => {
  const lab = join(import.meta.dirname, "../../ters/cli/ters.ts");
  const dir = join(mkdtempSync(join(tmpdir(), "utf8-read-")), "p"), out = join(dir, "..");
  mkdirSync(dir);
  writeFileSync(join(dir, "code.json"), JSON.stringify({ nodes: {}, defs: [] }) + "\n");
  writeFileSync(join(dir, "names.default.json"), "{}\n");
  const ask = (name: string, args: Record<string, unknown>) => { const r = call(name, args); assert.ok(!r.error, r.text); };
  const all = sequences();
  ask("open", { path: dir });
  ask("define", { name: "again", kind: "function", params: ["digits"] });
  ask("replace", { at: "again", find: "□", text: "hex of(utf8 of(text of utf8(bytes of hex(digits))))" });
  ask("define", { name: "main", kind: "function", params: [] });
  ask("replace", { at: "main", find: "□", text: `for each(split(${JSON.stringify(all.join(" "))}, " "), (digits) => print(show(attempt(() => again(digits)))))` });

  const ok = (hex: string) => { try { new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(Buffer.from(hex, "hex")); return true; } catch { return false; } };
  const taken = all.filter(ok).length;
  assert.ok(taken > 30 && taken < all.length - 30, `${taken} of ${all.length} are UTF-8`);
  const check = (target: string, r: { stdout: string; stderr: string; status: number | null }) => {
    assert.equal(r.status, 0, `${target}: ${r.stderr}`);
    const lines = r.stdout.trimEnd().split("\n");
    assert.equal(lines.length, all.length, target);
    const wrong = all.flatMap((hex, i) => (lines[i] === `done("${hex}")`) === ok(hex) ? [] : [`${hex}: ${lines[i]}`]);
    assert.deepEqual(wrong, [], target);
    return r.stdout;
  };
  const env = { ...process.env, TERS_NO_KEPT_OUTPUT: "1" };
  const said = check("evaluator", spawnSync(process.execPath, [lab, "run", dir, "--evaluator"], { encoding: "utf8" }));
  assert.match(said, /a character spelled in more bytes than it needs/);
  assert.equal(check("JavaScript", spawnSync(process.execPath, [lab, "run", dir], { encoding: "utf8" })), said);
  const exe = join(out, "native"), wasm = join(out, "p.wasm");
  for (const args of [["native", dir, "-o", exe], ["wasi", dir, "-o", wasm]]) {
    const b = spawnSync(process.execPath, [lab, ...args], { encoding: "utf8", env });
    assert.equal(b.status, 0, b.stderr);
  }
  assert.equal(check("native", spawnSync(exe, [], { encoding: "utf8" })), said);
  assert.equal(check("WebAssembly", spawnSync(process.execPath, ["--no-warnings", "--input-type=module", "-e", `import { WASI } from "node:wasi"; import { readFileSync } from "node:fs"; import { wasiImports } from ${JSON.stringify(join(import.meta.dirname, "../src/wasi-imports.ts"))}; const w = new WASI({ version: "preview1", args: ["p"], returnOnExit: true }); process.exitCode = w.start(new WebAssembly.Instance(new WebAssembly.Module(readFileSync(process.argv[1])), wasiImports(w)));`, wasm], { encoding: "utf8" })), said);
});
