// Where a definition is used (editor/usedBy.ts, I4070), over Crew.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { root } from "../src/io.ts";
import { isCall, subtree } from "../src/model.ts";
import { loadProgram } from "../src/lang/load.ts";
import { usedBy } from "../../editor/usedBy.ts";

test("each use of a definition in another one, at its call", () => {
  const p = loadProgram(join(root, "examples", "crew-page")), { code } = p, names = p.pres.names;
  const own = Object.keys(p.own.nodes).filter((d) => code.defs.includes(d));
  const at = (name: string) => usedBy(code, own, p.named(name)).map((u) => `${names[u.def]} ${code.nodes[u.at].kind}`);
  assert.deepEqual([...new Set(at("minutes of"))].sort(), ["bar of call", "chain from call", "job of call", "starts call", "tails call"]);
  // Given as a function, not called: the name itself.
  assert.deepEqual(at("table cell"), ["table row ref"]);
  assert.deepEqual(at("main"), []);
  for (const u of usedBy(code, own, p.named("minutes of"))) {
    assert.ok(isCall(code.nodes[u.at]));
    assert.ok(subtree(code, u.def).includes(u.at));
  }
  // A definition calling itself only doesn't list itself.
  assert.ok(!at("chain from").some((x) => x.startsWith("chain from")));
});

test("a data type is used where it's made, matched, read or held", () => {
  const p = loadProgram(join(root, "examples", "crew-page")), { code } = p, names = p.pres.names;
  const own = Object.keys(p.own.nodes).filter((d) => code.defs.includes(d));
  const kinds = new Set(usedBy(code, own, p.named("Task")).map((u) => code.nodes[u.at].kind));
  assert.ok(kinds.has("call") && kinds.has("field"), [...kinds].join());
  const users = new Set(usedBy(code, own, p.named("Task")).map((u) => names[u.def]));
  assert.ok(users.has("Plan") && users.has("minutes of"), [...users].join());
});
