// C388: records given to calls and given back by them as their parts on
// WebAssembly (call-parts.ts, the registers as globals). The greenhouse's
// flock sums no longer make a Flock for each neighbour met, and it prints
// what compiled JavaScript does, with the pass and without it. A call
// whose answer is needed whole makes the record where it is (C390), so
// plus and scaled give Vecs back as parts to the rest.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const lab = join(import.meta.dirname, "../../ters/cli/ters.ts");
const folder = join(import.meta.dirname, "../gaps/greenhouse");

test("the greenhouse's flock sums on WebAssembly make no Flock per neighbour (C388)", () => {
  const dir = mkdtempSync(join(tmpdir(), "call-parts-wasm-"));
  const args = ["40", "300"];
  const js = spawnSync(process.execPath, [lab, "compile", folder, "-o", join(dir, "g.mjs")], { encoding: "utf8" });
  assert.equal(js.status, 0, js.stderr);
  const want = spawnSync(process.execPath, [join(dir, "g.mjs"), ...args], { encoding: "utf8" });
  assert.equal(want.status, 0, want.stderr);
  const flocks: number[] = [], vecs: number[] = [];
  for (const off of [false, true]) {
    const env = { ...process.env, TERS_COUNT_MAKES: "1", ...(off ? { NO_CALL_PARTS: "1" } : {}) };
    const out = join(dir, off ? "off.wasm" : "on.wasm");
    const b = spawnSync(process.execPath, [lab, "wasi", folder, "-o", out], { encoding: "utf8", env });
    assert.equal(b.status, 0, b.stderr);
    const r = spawnSync(process.execPath, ["--no-warnings", "--input-type=module", "-e", `import { made } from ${JSON.stringify(join(import.meta.dirname, "../gaps/made.ts"))}; const m = made(process.argv[1], process.argv.slice(2), ".", 1); const n = (re) => m.places.filter(([p]) => re.test(p)).reduce((s, [, c]) => s + c, 0); console.error(JSON.stringify([n(/ Flock /), n(/^make Vec in (plus|scaled)\\b/)]));`, out, ...args], { encoding: "utf8", cwd: folder });
    assert.equal(r.stdout, want.stdout, off ? "without the pass" : "with it");
    const [f, v] = JSON.parse(r.stderr.trim().split("\n").at(-1)!) as number[];
    flocks.push(f); vecs.push(v);
  }
  // Without the pass a Flock for each neighbour met (millions at full
  // size); with it, a few for each moth's answer at most.
  assert.ok(flocks[0] * 10 < flocks[1], `Flocks made with the pass ${flocks[0]}, without ${flocks[1]}`);
  // C390: plus and scaled give their Vecs back as parts too, though a
  // moth's flight puts one in its Thing whole (made there, as before).
  assert.equal(vecs[0], 0, `Vecs made in plus and scaled with the pass, without ${vecs[1]}`);
  assert.ok(vecs[1] > 0);
});
