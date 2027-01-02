// What the command line says of a program, file or flag it can't take
// (I3043): what is wrong, no stack, and a failing exit code.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call } from "../mcp/server.ts";

const top = mkdtempSync(join(tmpdir(), "refusals-")), ters = join(import.meta.dirname, "../cli/ters.ts");
const program = (name: string, params: string[], body: string): string => {
  const dir = join(top, name);
  mkdirSync(dir);
  writeFileSync(join(dir, "code.json"), JSON.stringify({ nodes: {}, defs: [] }));
  for (const [tool, args] of [["open", { path: dir }], ["define", { name: "main", kind: "function", params }], ["replace", { at: "main", find: "□", text: body }]] as const) {
    const r = call(tool, args);
    assert.ok(!r.error, r.text);
  }
  return dir;
};
const run = (...args: string[]) => {
  const r = spawnSync(process.execPath, [ters, ...args], { encoding: "utf8", cwd: top, env: { ...process.env, TERS_NO_KEPT_OUTPUT: "1" } });
  return { code: r.status, said: r.stderr };
};
const refused = (args: string[], why: RegExp) => {
  const r = run(...args);
  assert.match(r.said, why, args.join(" "));
  assert.doesNotMatch(r.said, /\n +at /, args.join(" "));
  assert.equal(r.code, 2, args.join(" "));
};

test("a main that takes something other than the arguments is refused by every command that runs or builds it", () => {
  const number = program("number", ["n"], "print(show(n + 1))"), text = program("text", ["t"], 'print(t ++ "!")'), numbers = program("numbers", ["l"], "print(show(sum(l)))");
  for (const command of ["run", "compile", "native", "allocations", "wasi", "decisions"]) refused([command, text], /gets the arguments as a List of Texts, and this one takes Text\. Take the list/);
  refused(["native", number], /takes a number/);
  refused(["run", numbers, "1"], /takes a list of numbers/);
});

test("a main that takes a list of anything, or sorts what it is given, runs", () => {
  for (const [name, body] of [["any", "print(show(length(map(l, (x) => 1))))"], ["sorted", "print(show(length(map(sort(l), (x) => 1))))"]]) assert.equal(run("run", program(name, ["l"], body), "b", "a").code, 0);
});

test("a main that only stops compiles, and stops with its reason", () => {
  const dir = program("stops", [], 'abort("no luck")');
  assert.equal(run("compile", dir, "-o", "stops.mjs").code, 0);
  const r = spawnSync(process.execPath, [join(top, "stops.mjs")], { encoding: "utf8" });
  assert.equal(r.stderr, "no luck\n");
  assert.equal(r.status, 1);
});

test("a file that is missing or is something else is named, with why", () => {
  const good = program("good", [], 'print("a")'), not = join(top, "not");
  mkdirSync(not);
  writeFileSync(join(not, "code.json"), '{"a": 1}');
  writeFileSync(join(top, "words.txt"), "hello");
  for (const command of ["run", "check", "native"]) refused([command, not], /code\.json isn't a program: it has no nodes and defs/);
  refused(["diff", not, good], /isn't a program/);
  refused(["diff", "nowhere", good], /no such program: nowhere/);
  refused(["merge", "a", "b", "c"], /no such file: b/);
  refused(["broken", good, "main", "1", "why"], /is a folder; broken takes a module file/);
  refused(["broken", "nowhere.json", "main", "1", "why"], /can't use nowhere\.json: there's no such file/);
  refused(["run", good, "--replay", "nowhere.json"], /can't use nowhere\.json/);
  refused(["run", good, "--replay", "words.txt"], /words\.txt isn't a log of a run/);
  refused(["mcp", "nowhere"], /no such program: nowhere/);
  refused(["compile", good, "--fast"], /compile has no --fast/);
  mkdirSync(join(good, "hosts"));
  writeFileSync(join(good, "hosts", "js.js"), "export default {");
  refused(["run", good], /hosts.js\.js doesn't load: Unexpected end of input/);
});
