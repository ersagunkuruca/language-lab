// A program rewritten for its chosen representations (a List as an array)
// stays on the library's layer, as the program it was made from is, so
// resolving its arithmetic takes the library's kept resolving: the editor's
// first Run of `length([1, 2])` resolved the whole library again, 3 s (I397).

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call } from "../mcp/server.ts";
import { loadProgram } from "../src/lang/load.ts";
import { layerOf } from "../src/model.ts";
import { checkedForRun } from "../../editor/coreMain.ts";

test("a program with a List chosen as an array stays on the library's layer", () => {
  const dir = mkdtempSync(join(tmpdir(), "represented-layer-"));
  writeFileSync(join(dir, "code.json"), JSON.stringify({ nodes: {}, defs: [] }) + "\n");
  writeFileSync(join(dir, "names.default.json"), "{}\n");
  call("open", { path: dir });
  call("define", { name: "main", kind: "value" });
  assert.ok(!call("replace", { at: "main", find: "□", text: "item at([1, 2], 1, 0)" }).error);
  call("save", {});
  const p = loadProgram(dir), names = p.pres.names, main = p.code.defs.find((d) => names[d] === "main")!;
  const lib = checkedForRun(p.code, names, main);
  assert.ok(lib.code !== p.code && lib.chosen.length, "a representation is chosen");
  assert.ok(layerOf(p.code) && layerOf(lib.code) === layerOf(p.code));
});
