// ters publish and ters upgrade through the CLI when a version is in two
// lineages (fourth outside review, 2026-12-26: I9040, I9041, I9049). A's
// first version is x + 1 and so is B's second, so the two lineages share
// it: a program on B follows B, and one that took it as A is told so and
// says which with --follow.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Session } from "../mcp/session.ts";
import type { Module } from "../src/lang/modules.ts";

const ters = fileURLToPath(new URL("../cli/ters.ts", import.meta.url));
const run = (...args: string[]) => spawnSync(process.execPath, [ters, ...args], { encoding: "utf8" });
const ok = (...args: string[]) => { const r = run(...args); assert.equal(r.status, 0, r.stderr + r.stdout); return r.stdout.trim(); };
const fn = (s: Session, name: string, params: string[], body: string) => { s.define(name, "function", params); s.replace(name, body, "□"); };

test("publishing and upgrading where two lineages share a version, through the CLI (I9040, I9041, I9049)", () => {
  const dir = mkdtempSync(join(tmpdir(), "follow-"));
  try {
    const lib = join(dir, "adds"), mod = join(dir, "adds.module.json"), key = join(dir, "key.pem");
    mkdirSync(lib);
    const s = new Session(lib);
    fn(s, "A", ["x"], "x + 1"); fn(s, "B", ["x"], "x + 2"); s.save();
    ok("publish", lib, "A", "B", "-o", mod, "--key", key);
    // Two programs: one on B, one on A.
    const program = (name: string, call: string) => {
      const p = join(dir, name);
      ok("fetch", p, mod);
      const u = new Session(p); fn(u, "main", [], `print(show(${call}(5)))`); u.save();
      return p;
    };
    const onB = program("on-b", "B"), onA = program("on-a", "A");
    // Each says what it follows as the use is written (I9049). One without a
    // store, as a program saved before that, is to say it itself.
    const oldA = join(dir, "old-a");
    cpSync(onA, oldA, { recursive: true });
    rmSync(join(oldA, "store.json"));
    s.replace("A", "x + 3", "x + 1"); s.replace("B", "x + 1", "x + 2"); s.save();
    ok("publish", lib, "A", "B", "-o", mod, "--key", key);
    assert.equal(ok("publish", lib, "A", "B", "-o", mod, "--key", key), "nothing changed since the last publish");
    const m = JSON.parse(readFileSync(mod, "utf8")) as Module;
    assert.equal(m.exports.length, 2);
    for (const p of [onB, onA, oldA]) ok("fetch", p, mod);
    // On B: to B's second, which is A's first, and no further.
    ok("upgrade", onB);
    assert.equal(ok("run", onB), "6");
    assert.equal(ok("upgrade", onB), "nothing to upgrade");
    assert.equal(ok("run", onB), "6");
    // On A: to A's second, though A's first is B's now too.
    ok("upgrade", onA);
    assert.equal(ok("run", onA), "8");
    // A new version after it has a store reaches it too (I9052).
    s.replace("A", "x + 4", "x + 3"); s.save();
    ok("publish", lib, "A", "B", "-o", mod, "--key", key);
    ok("fetch", onA, mod);
    ok("upgrade", onA);
    assert.equal(ok("run", onA), "9");
    // On A's first, which is now B's second too: kept, and how to say which.
    const kept = run("upgrade", oldA);
    assert.equal(kept.status, 1);
    assert.match(kept.stdout, /it is a version of A and B, and which of them it was taken from isn't known \(say which with --follow \S+=<lineage>\)/);
    const use = /--follow (\S+)=/.exec(kept.stdout)![1];
    ok("upgrade", oldA, "--follow", `${use}=A`);
    assert.equal(ok("run", oldA), "8");
    assert.equal(ok("upgrade", oldA), "nothing to upgrade");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
