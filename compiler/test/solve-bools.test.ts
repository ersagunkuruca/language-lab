// A solve given or answering data that holds a Bool, in compiled JS (I443):
// a Bool is a boolean in compiled code and the evaluator's True or False
// in the solver's, so `all(inverse((x) => json printed(x), "[1,2]"))` was
// refused ("solves applied for data holding a Bool, which isn't lowered
// yet"): a Json may hold a json bool. Each is now turned at the border
// along its type's paths. Built, it then searched without end: the
// compiled solve gave json read, run forward inside the search, no names
// for its grammar's definitions, which it finds by name.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call } from "../../ters/mcp/server.ts";

const lab = join(import.meta.dirname, "../../ters/cli/ters.ts");

const text = [
  'print(show(all(inverse((x) => json printed(x), "[1,2]"))))',
  'print(show(all(inverse((x) => json printed(x), "{\\"a\\":[false,null]}"))))',
  "print(show(all(inverse((x) => json list([x, json bool(true)]), json list([json number(1), json bool(true)])))))",
].join("\n");
const want = [
  "[json list([json number(1), json number(2)])]",
  '[json object([("a", json list([json bool(false), json null]))])]',
  "[json number(1)]",
].map((l) => `${l}\n`).join("");

test("a solve given or answering data holding a Bool, run and compiled (I443)", () => {
  const dir = join(mkdtempSync(join(tmpdir(), "solve-bools-")), "p");
  mkdirSync(dir);
  writeFileSync(join(dir, "code.json"), JSON.stringify({ nodes: {}, defs: [] }) + "\n");
  writeFileSync(join(dir, "names.default.json"), "{}\n");
  const ask = (name: string, args: Record<string, unknown>) => { const r = call(name, args); assert.ok(!r.error, r.text); };
  ask("open", { path: dir });
  ask("define", { name: "main", kind: "function", params: [] });
  ask("replace", { at: "main", find: "□", text });
  const ev = spawnSync(process.execPath, [lab, "run", dir], { encoding: "utf8" });
  assert.equal(ev.status, 0, ev.stderr);
  assert.equal(ev.stdout, want);
  const out = join(mkdtempSync(join(tmpdir(), "solve-bools-js-")), "p.mjs");
  const made = spawnSync(process.execPath, [lab, "compile", dir, "-o", out], { encoding: "utf8", env: { ...process.env, TERS_NO_KEPT_OUTPUT: "1" } });
  assert.equal(made.status, 0, made.stderr);
  const run = spawnSync(process.execPath, [out], { encoding: "utf8", timeout: 120000 });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stdout, want);
});
