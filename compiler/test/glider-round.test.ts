// Game round 7 (G29g, docs/reports/GAPS.md): compiler/gaps/glider, the
// glider game run as a program, prints line for line what the same game
// written by hand prints (compiler/gaps/glider.ideal.js): the land's light
// summed, and a flight of 3,600 ticks logged every 600, through a crash
// and a start over.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("the glider compiled to JavaScript prints what the hand-written one does", () => {
  const out = join(mkdtempSync(join(tmpdir(), "glider-round-")), "g.mjs");
  const built = spawnSync(process.execPath, [join(import.meta.dirname, "../../ters/cli/ters.ts"), "compile", join(import.meta.dirname, "../gaps/glider"), "-o", out], { encoding: "utf8" });
  assert.equal(built.status, 0, built.stderr);
  // 9,000 ticks: the glider comes down and starts over at least once.
  const run = (args: string[]) => spawnSync(process.execPath, args, { encoding: "utf8" });
  const ters = run([out, "9000"]), ideal = run([join(import.meta.dirname, "../gaps/glider.ideal.js"), "9000"]);
  assert.equal(ters.status, 0, ters.stderr);
  assert.equal(ters.stdout, ideal.stdout);
  assert.match(ters.stdout, /^land 9296\.478472\n/);
  // G30a: the motes, a field of the flight, are mapped in place each tick,
  // where the flight is made again: no columns of the motes' length made
  // for the map's answer.
  const js = readFileSync(out, "utf8");
  assert.doesNotMatch(js, /\{ n: (t\d+), c0: new Array\(\1\), c1: new Float32Array\(\1\)/);
  // G30b: and each mote is given to `risen` as its parts, read from the
  // columns, with no record made for it.
  assert.doesNotMatch(js, /new K\d+\(\w+\.c0\[/);
  // G30d: the numbers `risen` gives back go through a Float64Array, not a
  // shared `let`, where each would be a heap number made.
  assert.match(js, /return p\$[fg]\[\d+\] = /);
});
