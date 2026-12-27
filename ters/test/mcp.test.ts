// The MCP server (mcp/): what an LLM reads and runs, through the protocol.

import { test } from "node:test";
import assert from "node:assert/strict";
import { handle, call } from "../mcp/server.ts";

const text = (name: string, args: Record<string, unknown> = {}) => {
  const r = call(name, args);
  assert.equal(r.error, false, `${name}: ${r.text}`);
  return r.text;
};

test("initialize and tools/list answer, briefly", () => {
  const init = handle({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } }) as { result: { instructions: string } };
  assert.ok(init.result.instructions.length < 500);
  const list = handle({ jsonrpc: "2.0", id: 2, method: "tools/list" }) as { result: { tools: { name: string; description: string }[] } };
  assert.ok(list.result.tools.some((t) => t.name === "view"));
  for (const t of list.result.tools) assert.ok(t.description.length < 160, t.name);
  assert.equal(handle({ jsonrpc: "2.0", method: "notifications/initialized" }), null);
});

test("open lists definitions with short ids; view shows names with their ids", () => {
  const defs = text("open", { path: "examples/tumble" });
  assert.match(defs, /^[0-9a-v]{4,}  fall : \(Board\) -> Board$/m);
  const fall = text("view", { at: "fall" });
  assert.match(fall, /fall#[0-9a-v]{4,}\(board#[0-9a-v]{4,}\) =/);
  // A block's id in the gutter can be viewed on its own.
  const cascade = text("view", { at: "cascade", depth: 1 });
  const stub = /^([0-9a-v]{4,}) +…$/m.exec(cascade);
  assert.ok(stub, cascade);
  assert.ok(text("view", { at: stub[1] }).startsWith("in cascade:"));
});

test("an unknown id is an error, not a crash", () => {
  text("open", { path: "examples/tumble" });
  const r = call("view", { at: "no such thing" });
  assert.equal(r.error, true);
});

test("run returns what main prints, with standard input given", () => {
  text("open", { path: "examples/wc" });
  assert.match(text("run", { input: "hello world\nfoo\n" }), /2\s+3\s+16\nexit 0/);
});

// I305: the program's own comment, where credits go, can be set: the
// editor shows it in the Program tab.
test("comment: at program sets the program's own comment", async () => {
  const { cpSync, mkdtempSync, readFileSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "tumble");
  cpSync("examples/tumble", dir, { recursive: true });
  text("open", { path: dir });
  assert.equal(text("comment", { at: "program", text: "Falling blocks.\nPrior art: someone, 1984." }), "ok");
  assert.equal(JSON.parse(readFileSync(join(dir, "comments.json"), "utf8")).program, "Falling blocks.\nPrior art: someone, 1984.");
});

test("edits: each is type-checked, saved, and answered with the changed lines", async () => {
  const { cpSync, mkdtempSync, readFileSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "tumble");
  cpSync("examples/tumble", dir, { recursive: true });
  text("open", { path: dir });
  // A new function, its hole filled, taken apart, given a body.
  const hole = /□#(\w+)/.exec(text("define", { name: "holes left", kind: "function", params: ["board"] }))![1];
  assert.match(text("replace", { at: hole, text: "total(board)" }), /^\+ .*: \(Board\) -> Float64$/m);
  assert.match(text("split", { at: "holes left", find: "total(board)", on: "board" }), /board\(columns#\w+\) = board/);
  text("replace", { at: "holes left", find: "total(board)", text: "length(keep(flatten(columns), (x) => x < 0))" });
  assert.equal(text("eval", { text: "holes left(board([[-1, 1], [2, -1]]))" }), "= 2 : Int");
  // One that adds a type error is refused and changes nothing.
  const before = readFileSync(join(dir, "code.json"), "utf8");
  const bad = call("replace", { at: "holes left", find: "x < 0", text: "x ++ 1" });
  assert.equal(bad.error, true);
  assert.equal(readFileSync(join(dir, "code.json"), "utf8"), before);
  // A rename is a side-table change; uses follow.
  text("rename", { at: "holes left", name: "holes" });
  assert.match(readFileSync(join(dir, "names.default.json"), "utf8"), /"holes"/);
  assert.equal(text("eval", { text: "holes(board([[-1]]))" }), "= 1 : Int");
  text("undo");
  assert.equal(call("eval", { text: "holes(board([[-1]]))" }).error, true);
  // A step: name = value, before a part.
  assert.match(text("step", { at: "fall", name: "n", value: "total(board)" }), /^\+ .*n#\w+ = total\(board\)$/m);
});

test("a split's cases show folded as otherwise; case= changes one, otherwise changes the rest", async () => {
  const { cpSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "tumble");
  cpSync("examples/tumble", dir, { recursive: true });
  text("open", { path: dir });
  const hole = /□#(\w+)/.exec(text("define", { name: "loud", kind: "function", params: ["m"] }))![1];
  text("replace", { at: hole, text: "moment name(m)" });
  const split = text("split", { at: "loud", find: "moment name(m)", on: "m" });
  const m = /^\+ (\w+)\s+match m$/m.exec(split)![1];
  assert.match(split, /otherwise is: swapped, swapped back, cleared, fell, filled/);
  text("replace", { at: m, case: "swapped", text: '"swap!"' });
  text("replace", { at: "loud", find: "moment name(m)", text: '"!"' });
  assert.equal(text("eval", { text: "map([swapped, fell, filled], loud)" }), '= ["swap!", "!", "!"] : List Text');
  assert.match(text("search", { text: "swap!" }), /^\w+ +loud: "swap!"$/m);
});

test("pin holds a definition's type, kept in the folder's signatures.json, so a body can rely on it (L173c)", async () => {
  const { cpSync, existsSync, mkdtempSync, readFileSync, rmSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const { loadProgram } = await import("../src/lang/load.ts");
  const { infer } = await import("../src/lang/infer.ts");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "machine");
  cpSync("../compiler/gaps/machine", dir, { recursive: true });
  const errors = () => { const p = loadProgram(dir); return infer(p.code, p.pres.names, undefined, p.options).errors.map((e) => e.message); };
  // machine's args mapped is fields mapped of its input, which says
  // nothing of the input's type: its pin does.
  assert.deepEqual(errors(), []);
  text("open", { path: dir });
  const pins = readFileSync(join(dir, "signatures.json"), "utf8");
  const off = call("pin", { at: "args mapped", off: true });
  assert.equal(off.error, true);
  assert.match(off.text, /fields mapped needs the value's data type known here/);
  assert.equal(readFileSync(join(dir, "signatures.json"), "utf8"), pins);
  // An edit inside is checked at the pinned type.
  assert.match(text("replace", { at: "args mapped", find: "fields mapped(instruction, f)", text: "fields mapped(instruction, (a) => f(a))" }), /\(a#\w+\) => f\(a\)/);
  assert.match(text("view", { at: "args mapped", depth: 1 }), /: \(Instr, \(Arg\) -\[e\]-> Arg\) -\[e\]-> Instr/);
  // Without its pins the folder doesn't check; with them, from a pin made here, it does.
  rmSync(join(dir, "signatures.json"));
  assert.match(errors().join("; "), /fields mapped needs/);
  // A pin made here is written there again.
  text("open", { path: dir });
  assert.match(text("pin", { at: "zeros" }), /^ok: zeros : /);
  assert.ok(existsSync(join(dir, "signatures.json")));
});

test("types with fields and cases, an interface with ports, a way at a cost, and `by its ways` are written through the MCP (I183)", async () => {
  const { cpSync, mkdtempSync, writeFileSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const root = mkdtempSync(join(tmpdir(), "ters-mcp-"));
  const dir = join(root, "seed");
  (await import("node:fs")).mkdirSync(dir);
  writeFileSync(join(dir, "code.json"), '{"nodes":{},"defs":[]}');
  text("open", { path: dir });
  // break's seed (compiler/gaps/break), written as text.
  assert.match(text("define", { name: "Vec", kind: "type", first: "vec(x: Float64, y: Float64)" }), /\| vec\(x#\w+: Float64, y#\w+: Float64\)/);
  text("define", { name: "Ball", kind: "type", first: "ball(number: Int, place: Vec, velocity: Vec)" });
  assert.match(text("define", { name: "Table", kind: "type", first: "table(time: Float64, balls: List Ball, log: List Text)" }), /balls#\w+: List Ball, log#\w+: List Text/);
  // A type named in two words, in a field's type without brackets (L297).
  text("define", { name: "Push move", kind: "type", first: "push(symbol: Text)" });
  assert.match(text("define", { name: "Moves", kind: "type", first: "moves(all: List Push move, top: Push move)" }), /all#\w+: List \(‹Push move›\), top#\w+: ‹Push move›/);
  text("define", { name: "Event", kind: "type", first: "meets(time: Float64, first: Int, second: Int)" });
  assert.match(text("add_case", { at: "Event", case: "drops(time: Float64, ball: Int)" }), /\| drops\(time#\w+: Float64, ball#\w+: Int\)/);
  assert.match(text("define", { name: "Toucher", kind: "interface", first: "gap at: (a, Ball, Float64) -> Float64" }), /‹gap at›#\w+ : \(a, Ball, Float64\) -> Float64/);
  assert.match(text("ports", { at: "gap at", ports: ["obstacle", "ball", "t", "gap"] }), /ports: obstacle, ball, t -> gap/);
  assert.match(text("add_field", { at: "Toucher", name: "first touch", type: "(a, Ball, Float64) -[Choice]-> Float64", ports: ["obstacle", "ball", "gap", "t"] }), /-\[Choice\]-> Float64[\s\S]*ports: obstacle, ball, gap -> t/);
  assert.match(text("add_way", { at: "first touch", name: "first touch by advancing", cost: 10 }), /a way of ‹first touch›, cost 10/);
  assert.equal(call("add_field", { at: "Ball", name: "spin", type: "Spin" }).text, "no type named Spin");
  assert.equal(call("ports", { at: "gap at", ports: ["x"] }).error, true);
  // An implementation's field left to its ways.
  const brk = join(root, "break");
  cpSync("../compiler/gaps/break", brk, { recursive: true });
  text("open", { path: brk });
  const hole = /□#(\w+)/.exec(text("replace", { at: "pocket toucher", find: "by its ways", text: "□" }))![1];
  assert.match(text("replace", { at: hole, text: "by its ways" }), /^\+ .*‹first touch›#\w+: ‹by its ways›$/m);
});

test("a match's cases are written through the MCP: a split by a type named, a case's field by its name (I184)", async () => {
  const { mkdirSync, mkdtempSync, writeFileSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "events");
  mkdirSync(dir);
  writeFileSync(join(dir, "code.json"), '{"nodes":{},"defs":[]}');
  text("open", { path: dir });
  // A type named in two words, in a field's type without brackets (L297).
  text("define", { name: "Push move", kind: "type", first: "push(symbol: Text)" });
  assert.match(text("define", { name: "Moves", kind: "type", first: "moves(all: List Push move, top: Push move)" }), /all#\w+: List \(‹Push move›\), top#\w+: ‹Push move›/);
  text("define", { name: "Event", kind: "type", first: "meets(time: Float64, first: Int, second: Int)" });
  text("add_case", { at: "Event", case: "drops(time: Float64, ball: Int)" });
  text("add_case", { at: "Event", case: "never" });
  const hole = /□#(\w+)/.exec(text("define", { name: "when", kind: "function", params: ["e"] }))![1];
  // Nothing fixes e's type yet: the split is told it.
  assert.equal(call("split", { at: hole, on: "e" }).text, "that variable's type has no cases");
  const holes = [...text("split", { at: hole, on: "e", as: "Event" }).matchAll(/→ □#(\w+)/g)].map((m) => m[1]);
  assert.equal(holes.length, 3);
  // Each arm's `time` is its own.
  text("replace", { at: holes[0], text: "time" });
  text("replace", { at: holes[1], text: "time" });
  text("replace", { at: holes[2], text: "1000000" });
  assert.equal(text("eval", { text: "when(drops(2.5, 3))" }), "= 2.5 : Float64");
  assert.equal(text("eval", { text: "when(meets(1.5, 1, 2))" }), "= 1.5 : Float64");
});

test("a saved folder opens as ters reads it: older shapes brought up to today's (I185)", () => {
  // crew was saved when a pair was std.pair; ters check finds nothing wrong.
  text("open", { path: "../compiler/gaps/crew" });
  assert.equal(text("check"), "ok");
});

test("a relation's solve is written as the view prints it, its ports by name (L231)", async () => {
  const { cpSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "break");
  cpSync("../compiler/gaps/break", dir, { recursive: true });
  text("open", { path: dir });
  // break's touch time solves gap at for t; read the other way it is first touch.
  text("replace", { at: "touch time", find: "‹gap at›(obstacle = o, ball = b, gap = 0)", text: "first touch(o, b, 0)" });
  assert.match(text("replace", { at: "touch time", find: "‹first touch›(o, b, 0)", text: "gap at(obstacle = o, ball = b, gap = 0)" }), /^\+ .*first\(‹gap at›\(obstacle = o, ball = b, gap = 0\), else never\)$/m);
  assert.equal(call("replace", { at: "touch time", find: "‹gap at›(obstacle = o, ball = b, gap = 0)", text: "gap at(thing = o, ball = b, gap = 0)" }).text, "gap at has no port thing: its ports are obstacle, ball, t, gap");
  assert.equal(text("check"), "ok\n= `cushion rests` is the same as `pocket rests` (yours)\n= `pocket rests` is the same as `cushion rests` (yours)");
});

test("eval runs what may not end, within its steps, and says a type as the view does (I188)", () => {
  text("open", { path: "../compiler/gaps/break" });
  assert.equal(text("eval", { text: "played(break table(6, 0.01)).events" }), "= 47 : Int");
  assert.equal(text("eval", { text: "[1, 2]" }), "= [1, 2] : List a where a is a Number");
});

test("sharing through the MCP: publish, fetch, upgrade and downgrade, as ters does them (I186)", async () => {
  const { cpSync, existsSync, mkdirSync, mkdtempSync, writeFileSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const root = mkdtempSync(join(tmpdir(), "ters-mcp-"));
  // The signing key goes in a home of the test's own.
  const home = process.env.HOME;
  process.env.HOME = root;
  try {
    cpSync("../compiler/gaps/break", join(root, "break"), { recursive: true });
    text("open", { path: join(root, "break") });
    assert.equal(text("publish", { names: ["shifted", "apart"] }).split("\n").map((l) => l.replace(/, @\w+$/, "")).join("\n"), "Vec: version 1\nshifted: version 1\napart: version 1");
    assert.ok(existsSync(join(root, "break.module.json")) && existsSync(join(root, "break.module.log.json")));
    assert.equal(text("publish", { names: ["apart"] }), "nothing changed since the last publish");
    mkdirSync(join(root, "user"));
    writeFileSync(join(root, "user", "code.json"), '{"nodes":{},"defs":[]}');
    text("open", { path: join(root, "user") });
    // In the module's order of definitions (I240: not its file's keys).
    assert.match(text("fetch", { from: join(root, "break.module.json") }), /^fetched break: 3 definitions checked by hash, Vec at version 1, apart at version 1, shifted at version 1, its log signed by its author/);
    assert.equal(text("upgrade"), "nothing to upgrade");
    assert.equal(call("downgrade", { name: "apart" }).text, "user uses nothing named apart that its store has versions of");
  } finally { process.env.HOME = home; }
});

test("a field two types have, on a value nothing types yet, is refused until `as` says whose (I187)", async () => {
  const { mkdirSync, mkdtempSync, writeFileSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "pockets");
  mkdirSync(dir);
  writeFileSync(join(dir, "code.json"), '{"nodes":{},"defs":[]}');
  text("open", { path: dir });
  text("define", { name: "Ball", kind: "type", first: "ball(place: Float64, speed: Float64)" });
  text("define", { name: "Pocket", kind: "type", first: "pocket(place: Float64, size: Float64)" });
  text("define", { name: "pocket gap", kind: "function", params: ["p", "x"] });
  assert.match(call("replace", { at: "pocket gap", find: "□", text: "p.place - x" }).text, /reads as a Ball or as a Pocket/);
  assert.match(text("replace", { at: "pocket gap", find: "□", text: "p.place - x", as: "Pocket" }), /\(Pocket, Float64\) -> Float64/);
});

test("a match is written as the view prints it, its cases on lines or after `;`s, one inside another (I212)", async () => {
  const { cpSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "pond");
  cpSync("../compiler/gaps/pond", dir, { recursive: true });
  text("open", { path: dir });
  // pond's herons over (round 13 wrote it as a define, a split and a
  // replace per case), in one replace: the input's type from the cases.
  text("define", { name: "herons again", kind: "function", params: ["m", "ids"] });
  const herons = text("replace", { at: "herons again", find: "□", text: "match ids\n  nil → m\n  cons(head, tail) → herons again(put(m, head, start heron(head)), tail)" });
  assert.match(herons, /herons again›#\w+ : \(Map Int Heron, List Int\) -> Map Int Heron/);
  assert.match(herons, /cons\(head#\w+, tail#\w+\) → ‹herons again›\(put\(m, head, ‹start heron›\(head\)\), tail\)/);
  text("define", { name: "struck again", kind: "function", params: ["p", "ids"] });
  assert.match(text("replace", { at: "struck again", find: "□", text: "match ids; nil -> p; cons(h, t) -> struck again(struck(p, h), t)" }), /\(Pond, List Int\) -> Pond/);
  // The checker finds each the same as the one written case by case.
  assert.match(text("check"), /`herons over` is the same as `herons again`/);
  assert.match(text("check"), /`struck by` is the same as `struck again`/);
  // A case's body may be a match, on deeper lines.
  text("define", { name: "pairs", kind: "function", params: ["xs"] });
  assert.match(text("replace", { at: "pairs", find: "□", text: "match xs\n  nil → 0\n  cons(a, rest) →\n    match rest\n      nil → 0\n      cons(b, more) → 1 + pairs(more)" }), /\(List a\) -> b where b is a Number/);
  // Cases no type has together are refused.
  text("define", { name: "nothing", kind: "function", params: ["xs"] });
  assert.match(call("replace", { at: "nothing", find: "□", text: "match xs; nil -> 0; cons(h, t) -> 1; other -> 2" }).text, /List has no case other: the cases not written are otherwise → …, which can use xs/);
});

// Names that read as something else in round 14's rota (I218 M8, M9).
test("unit is the Unit value, a case's field is itself, `as` may name one type of several, and length isn't guessed (I218 M8-M11)", async () => {
  const { cpSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "rota");
  cpSync("../compiler/gaps/rota", dir, { recursive: true });
  text("open", { path: dir });
  // M8: the view prints the Unit value `unit`, and reads it back so, not
  // as std's Choice `unit`, a function.
  text("define", { name: "checked", kind: "function", params: ["b"] });
  assert.match(text("replace", { at: "checked", find: "□", text: 'if b then unit else abort("no")' }), /checked›?#\w+ : \(Bool\) -\[Abort\]-> Unit/);
  // M9: `after` is the case's field, not Order's after.
  text("define", { name: "afters", kind: "function", params: ["xs"] });
  assert.match(text("replace", { at: "afters", find: "□", text: "match xs\n  nil → nil\n  cons(after, before) → [after, after]" }), /afters›?#\w+ : \(List a\) -> List a/);
  // M11: `as` names one type of a reading that has several ("Person, a
  // Shift"): the one reading with only Person is taken.
  text("rename", { at: "‹shift name›", name: "name" });
  text("rename", { at: "‹person name›", name: "name" });
  text("define", { name: "names of", kind: "function", params: ["p", "q"] });
  assert.match(call("replace", { at: "names of", find: "□", text: "p.name ++ q.name" }).text, /Give `as`/);
  assert.match(text("replace", { at: "names of", find: "□", text: "p.name ++ q.name", as: "Person" }), /: \(Person, Person\) -> Text/);
  // M10: length of an input nothing settles is a List's or a Text's,
  // and neither is taken silently.
  text("define", { name: "size", kind: "function", params: ["x"] });
  assert.match(call("replace", { at: "size", find: "□", text: "length(x)" }).text, /reads as a List or as a Text/);
  assert.match(text("replace", { at: "size", find: "□", text: "length(x)", as: "Text" }), /: \(Text\) -> Int/);
});

// Round 14's rota driver wrote each of these round the MCP (I217).
test("steps on lines, a match on a value, and otherwise are read as the view prints them (I217 M3-M5)", async () => {
  const { cpSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "pond");
  cpSync("../compiler/gaps/pond", dir, { recursive: true });
  text("open", { path: dir });
  // M5: lets on lines of their own, the last line the value.
  text("define", { name: "stepped", kind: "function", params: ["n"] });
  const stepped = text("replace", { at: "stepped", find: "□", text: "c = n * 2\nk = c + 3\nk * k" });
  assert.match(stepped, /c#\w+ = n · 2/);
  assert.match(stepped, /k#\w+ = c \+ 3/);
  // M3: otherwise is every case not written.
  text("define", { name: "empty or not", kind: "function", params: ["xs"] });
  const either = text("replace", { at: "empty or not", find: "□", text: "match xs\n  nil → 0\n  otherwise → 1" });
  assert.match(either, /cons\(\w*#?\w*,? ?\w*#?\w*\) → 1|otherwise → 1/);
  assert.doesNotMatch(either, /^\+.*□/m);
  // M4: a match on a value that isn't a name, and on a name the step
  // before made.
  text("define", { name: "first of both", kind: "function", params: ["xs"] });
  const both = text("replace", { at: "first of both", find: "□", text: "match [xs, xs]\n  nil → xs\n  cons(h, t) → h" });
  assert.match(both, /it#\w+ = \[xs, xs\]/);
  assert.doesNotMatch(both, /^\+.*□/m);
  text("define", { name: "first of two", kind: "function", params: ["xs"] });
  const two = text("replace", { at: "first of two", find: "□", text: "ds = [xs, xs]\nmatch ds\n  nil → xs\n  cons(h, t) → h" });
  assert.match(two, /ds#\w+ = \[xs, xs\]/);
  assert.doesNotMatch(two, /^\+.*□/m);
});

// An outsider's triples (I228): a function whose body is steps on the
// lines after its `=>`. The steps bind, each one's name in the next, and
// the time stays flat as steps are added (three took 55 s, then refused).
test("a function's body on the lines after its => reads as steps there (I228)", async () => {
  const { cpSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "pond");
  cpSync("../compiler/gaps/pond", dir, { recursive: true });
  text("open", { path: dir });
  text("define", { name: "triples", kind: "value" });
  const t0 = Date.now();
  const triples = text("replace", { at: "triples", find: "□", text: "all(() =>\n  a = one of(range from(1, 21))\n  b = one of(range from(a + 1, 21))\n  c = one of(range from(b + 1, 21))\n  if a * a + b * b = c * c then [a, b, c] else fail())" });
  assert.match(triples, /a#\w+ = ‹one of›\(‹range from›\(1, 21\)\)/);
  assert.match(triples, /c#\w+ = ‹one of›\(‹range from›\(b \+ 1, 21\)\)/);
  assert.match(triples, /: List \(List Int\)/);
  assert.ok(Date.now() - t0 < 15000, `${Date.now() - t0} ms`);
  // A function with inputs, its body on lines, inside a call that goes on after it.
  text("define", { name: "sums", kind: "function", params: ["xs"] });
  const sums = text("replace", { at: "sums", find: "□", text: "map(xs, (x) =>\n  y = x + 1\n  y * y)" });
  assert.match(sums, /y#\w+ = x \+ 1/);
  assert.doesNotMatch(sums, /^\+.*□/m);
});

// An outsider's steps (I229): each step at the hole after the last goes
// after it, so a sequence is built top-down and each step names the ones
// before; inside all(() => □) it goes inside, where Choice is handled.
test("a step at the hole after the steps goes after them (I229)", async () => {
  const { cpSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "pond");
  cpSync("../compiler/gaps/pond", dir, { recursive: true });
  text("open", { path: dir });
  text("define", { name: "pairs", kind: "value" });
  text("replace", { at: "pairs", find: "□", text: "all(() => □)" });
  const hole = /□#(\w+)/.exec(text("view", { at: "pairs" }))![1];
  text("step", { at: hole, name: "a", value: "one of(range from(1, 5))" });
  text("step", { at: hole, name: "b", value: "one of(range from(a + 1, 5))" });
  const first = /^(\w+) +a#/m.exec(text("view", { at: "pairs" }))![1];
  text("step", { at: first, name: "n", value: "4" });
  text("replace", { at: hole, text: "[a, b, n]" });
  const v = text("view", { at: "pairs" });
  assert.match(v, /n#\w+ = 4\n.*a#\w+ = ‹one of›\(‹range from›\(1, 5\)\)\n.*b#\w+ = ‹one of›\(‹range from›\(a \+ 1, 5\)\)\n.*\[a, b, n\]/);
  assert.match(v, /: List \(List Int\)/);
});

// MCP.md's first program (I233): main, a name with spaces, a test and
// its count, eval of a definition's name.
test("MCP.md's first program runs as written (I233)", async () => {
  const { mkdtempSync, mkdirSync, writeFileSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "first");
  mkdirSync(dir);
  writeFileSync(join(dir, "code.json"), '{"nodes":{},"defs":[]}');
  text("open", { path: dir });
  text("define", { name: "main", kind: "function" });
  text("replace", { at: "main", find: "□", text: 'print("hello")' });
  assert.match(text("run"), /^hello\nexit 0/);
  text("define", { name: "word count", kind: "function", params: ["text"] });
  text("replace", { at: "word count", find: "□", text: 'length(keep(split(text, " "), (w) => w ≠ ""))' });
  text("define", { name: "counts", kind: "function" });
  text("replace", { at: "counts", find: "□", text: 'expect(‹word count›("a b") = 2, "two words")' });
  assert.equal(text("test"), "✓ counts (1 case)");
  text("define", { name: "pairs", kind: "value" });
  text("replace", { at: "pairs", find: "□", text: "all(() =>\n  a = one of(range from(1, 4))\n  b = one of(range from(a + 1, 4))\n  if a < b then [a, b] else fail())" });
  assert.equal(text("eval", { text: "pairs" }), "= [[1, 2], [1, 3], [2, 3]] : List (List Int)");
});

// Round 14's rota wrote `Set (Tuple2 Text Int)` for the view's
// `Set (Text, Int)`, and `(Text)` for a word after an argument in
// parentheses (I217 M1).
test("a tuple type and a word after a type in parentheses are read as the view prints them (I217 M1)", async () => {
  const { mkdtempSync, mkdirSync, writeFileSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "rota");
  mkdirSync(dir);
  writeFileSync(join(dir, "code.json"), '{"nodes":{},"defs":[]}');
  text("open", { path: dir });
  assert.match(text("define", { name: "Plan", kind: "type", first: "plan(taken: Set (Text, Int), who: Map (Tuple2 Text Int) Text, pairs: List (Text, Int, Float64))" }),
    /taken#\w+: Set \(Tuple2 Text Int\), who#\w+: Map \(Tuple2 Text Int\) Text, pairs#\w+: List \(Tuple3 Text Int Float64\)/);
  assert.match(text("add_field", { at: "Plan", name: "pick", type: "((Text, Int)) -> (Int, Int)" }), /pick#\w+: \(Tuple2 Text Int\) -> Tuple2 Int Int/);
});

test("list patterns, `tuple(a, b) = e`, and steps on lines in a case are read as written (I217 M2, M6)", async () => {
  const { cpSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "pond");
  cpSync("../compiler/gaps/pond", dir, { recursive: true });
  text("open", { path: dir });
  // M2: `[a, b] →` is cons(a, cons(b, nil)), the other lengths otherwise.
  text("define", { name: "sum of two", kind: "function", params: ["xs"] });
  const two = text("replace", { at: "sum of two", find: "□", text: "match xs\n  [a, b] → a + b\n  [] → 0\n  otherwise → 1" });
  assert.match(two, /\[a#\w+, b#\w+\] → a \+ b/);
  assert.doesNotMatch(two, /^\+.*□/m);
  assert.match(text("eval", { text: "sum of two([3, 4])" }), /^= 7 :/);
  assert.match(text("eval", { text: "sum of two([3, 4, 5])" }), /^= 1 :/);
  assert.match(text("eval", { text: "sum of two([])" }), /^= 0 :/);
  // M6: a tuple's parts named by a step.
  text("define", { name: "parts", kind: "function", params: ["n"] });
  const parts = text("replace", { at: "parts", find: "□", text: "tuple(a, b) = tuple(n, n * 2)\na + b" });
  assert.match(parts, /\(a#\w+, b#\w+\) = it\n/, "a pair taken apart prints as written (I9028)");
  assert.match(text("eval", { text: "parts(5)" }), /^= 15 :/);
  // Steps on lines of their own inside a case.
  text("define", { name: "doubled first", kind: "function", params: ["xs"] });
  const first = text("replace", { at: "doubled first", find: "□", text: "match xs\n  nil → 0\n  cons(h, t) →\n    c = h * 2\n    c + 1" });
  assert.match(first, /c#\w+ = h · 2/);
  assert.match(text("eval", { text: "doubled first([4])" }), /^= 9 :/);
});

// Round 20's YIN wrote `[before, at, after, ..more]`, read as a fourth
// item named "..more" (I340): the rest is the list after the items written.
test("a list pattern's rest, `..more`, is the list after its items (I340)", async () => {
  const { cpSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "pond");
  cpSync("../compiler/gaps/pond", dir, { recursive: true });
  text("open", { path: dir });
  text("define", { name: "after two", kind: "function", params: ["xs"] });
  const shown = text("replace", { at: "after two", find: "□", text: "match xs\n  [a, b, ..more] → a + b + length(more)\n  [a] → a\n  otherwise → 0" });
  assert.doesNotMatch(shown, /‹\.\.more›/);
  assert.match(text("eval", { text: "after two([3, 4])" }), /^= 7 :/);
  assert.match(text("eval", { text: "after two([3, 4, 9, 9, 9])" }), /^= 10 :/);
  assert.match(text("eval", { text: "after two([5])" }), /^= 5 :/);
  assert.match(text("eval", { text: "after two([])" }), /^= 0 :/);
  // A rest alone is the whole list; one written before the end is refused.
  text("define", { name: "whole", kind: "function", params: ["xs"] });
  text("replace", { at: "whole", find: "□", text: "match xs\n  [] → 0\n  [..all] → length(all)" });
  assert.match(text("eval", { text: "whole([1, 2, 3])" }), /^= 3 :/);
  text("define", { name: "bad", kind: "function", params: ["xs"] });
  const bad = call("replace", { at: "bad", find: "□", text: "match xs\n  [..more, a] → a\n  otherwise → 0" });
  assert.ok(bad.error);
  assert.match(bad.text, /comes last/);
});

// Round 20 waited minutes for an unknown name at the end of a chain of
// `++`s to be refused: each split re-read the parts that don't read (I341).
test("an unknown name at the end of a long ++ chain is refused at once (I341)", async () => {
  const { cpSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "pond");
  cpSync("../compiler/gaps/pond", dir, { recursive: true });
  text("open", { path: dir });
  text("define", { name: "said", kind: "function", params: ["n"] });
  const started = performance.now();
  const r = call("replace", { at: "said", find: "□", text: '"a" ++ show(2.5) ++ "b" ++ show(2.5) ++ "b" ++ show(2.5) ++ "b" ++ show(2.5) ++ "b" ++ nosuch' });
  assert.ok(r.error);
  assert.match(r.text, /nothing is named nosuch/);
  // Four shows took over 100 s; now well under a second.
  assert.ok(performance.now() - started < 10000, `${Math.round(performance.now() - started)} ms`);
  assert.match(text("replace", { at: "said", find: "□", text: '"a" ++ show(2.5) ++ "b" ++ show(n) ++ "c"' }), /show/);
});

// Round 20 wrote `reading(called, place, …) = nearest step(…); □`, a
// record taken apart by a step before `;`, and was told "nothing is named
// called here" (I343): it reads as on lines of its own.
test("a record taken apart by a step before `;` reads as on lines (I343)", async () => {
  const { cpSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "pond");
  cpSync("../compiler/gaps/pond", dir, { recursive: true });
  text("open", { path: dir });
  text("define", { name: "Spot", kind: "type", first: "spot(x: Float64, y: Float64)" });
  text("define", { name: "made", kind: "function", params: ["a"] });
  text("replace", { at: "made", find: "□", text: "spot(a, a + 1.0)" });
  text("define", { name: "area of", kind: "function", params: ["a"] });
  assert.match(text("replace", { at: "area of", find: "□", text: "spot(px, py) = made(a); □" }), /spot\(px#\w+, py#\w+\) = it/);
  text("replace", { at: "area of", find: "□", text: "px · py" });
  assert.match(text("eval", { text: "area of(2.0)" }), /^= 6 :/);
});

// Game round 2 wrote `k = …; match xs` with the cases on the lines below,
// and a match after `else` on one line (I318).
test("a step before `;` with a match on the lines after, and a match after else on one line (I318)", async () => {
  const { cpSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "pond");
  cpSync("../compiler/gaps/pond", dir, { recursive: true });
  text("open", { path: dir });
  text("define", { name: "plus first", kind: "function", params: ["xs"] });
  text("replace", { at: "plus first", find: "□", text: "k = 2; match xs\n  nil → k\n  cons(h, t) → h + k" });
  assert.match(text("eval", { text: "plus first([5]) + plus first([])" }), /^= 9 :/);
  text("define", { name: "or first", kind: "function", params: ["xs", "n"] });
  text("replace", { at: "or first", find: "□", text: "if n > 0 then n else match xs; nil → 0; cons(h, t) → h" });
  assert.match(text("eval", { text: "or first([5], 0) + or first([], 2)" }), /^= 7 :/);
});

// rota's main used `attempt` and a match on its Outcome (I217 M7).
test("a handler is written as the view prints it: handle …, an operation's case, otherwise (I217 M7)", async () => {
  const { cpSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "pond");
  cpSync("../compiler/gaps/pond", dir, { recursive: true });
  text("open", { path: dir });
  text("define", { name: "checked", kind: "function", params: ["n"] });
  text("replace", { at: "checked", find: "□", text: "if n > 0 then n else abort(\"not above 0\")" });
  text("define", { name: "or zero", kind: "function", params: ["n"] });
  const h = text("replace", { at: "or zero", find: "□", text: "handle checked(n)\n  abort(reason) → 0" });
  assert.match(h, /handle checked\(n\)/);
  assert.match(h, /abort\(reason#\w+\) → 0/);
  assert.match(text("eval", { text: "or zero(5)" }), /^= 5 :/);
  assert.match(text("eval", { text: "or zero(-2)" }), /^= 0 :/);
  // On one line, with the value given to otherwise.
  text("define", { name: "plus one", kind: "function", params: ["n"] });
  text("replace", { at: "plus one", find: "□", text: "handle checked(n); abort(r) → 0; otherwise → (v) => v + 1" });
  assert.match(text("eval", { text: "plus one(5)" }), /^= 6 :/);
  assert.match(call("replace", { at: "plus one", find: "0", text: "handle n; ask(x) → 1" }).text, /no effect has an operation ask/);
});

// rota had no `fold` in text, so it wrote `as set` and a recursion (I218 M12).
test("a fold is written as the view prints it, each folded value named after with (I218 M12)", async () => {
  const { cpSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "pond");
  cpSync("../compiler/gaps/pond", dir, { recursive: true });
  text("open", { path: dir });
  text("define", { name: "total", kind: "function", params: ["xs"] });
  const total = text("replace", { at: "total", find: "□", text: "fold xs\n  nil → 0\n  cons(h, t) with so far → h + so far" });
  assert.match(total, /fold xs/);
  assert.match(total, /cons\(h#\w+, t#\w+\) with ‹so far›#\w+ → h \+ ‹so far›/);
  assert.match(text("eval", { text: "total([1, 2, 3])" }), /^= 6 :/);
  text("define", { name: "count", kind: "function", params: ["xs"] });
  text("replace", { at: "count", find: "□", text: "fold xs; nil → 0; cons(h, t) with n → n + 1" });
  assert.match(text("eval", { text: "count([4, 4, 4, 4])" }), /^= 4 :/);
  assert.match(call("replace", { at: "count", find: "0", text: "fold xs; nil → 0" }).text, /a fold writes every case/);
  // A fold carrying a value along, as the view prints one, reads back (I1254).
  text("define", { name: "running", kind: "function", params: ["xs"] });
  const running = text("replace", { at: "running", find: "□", text: "fold xs from a = 10\n  nil → a\n  cons(h, t) with rest → rest(a + h)" });
  assert.match(running, /fold xs from a#\w+ = 10/);
  assert.match(text("eval", { text: "running([1, 2, 3])" }), /^= 16 :/);
  text("define", { name: "both", kind: "function", params: ["xs"] });
  text("replace", { at: "both", find: "□", text: "fold xs from (s = 0, n = 0); nil → s * 10 + n; cons(h, t) with rest → rest(s + h, n + 1)" });
  assert.match(text("eval", { text: "both([4, 5])" }), /^= 92 :/);
  // A function's steps on its line, or on the lines under its `=>` in a
  // case, are its body: `cell = …` isn't an equality (I1254).
  text("define", { name: "sums", kind: "function", params: ["xs"] });
  text("replace", { at: "sums", find: "□", text: "fold xs\n  nil → (left) => nil\n  cons(h, t) with go → (left) => cell = left + h; cons(cell, go(cell))" });
  assert.match(text("eval", { text: "sums([1, 2, 3])(0)" }), /^= \[1, 3, 6\] :/);
  text("define", { name: "sums2", kind: "function", params: ["xs"] });
  text("replace", { at: "sums2", find: "□", text: "fold xs\n  nil → (left) => nil\n  cons(h, t) with go → (left) =>\n    cell = left + h\n    cons(cell, go(cell))" });
  assert.match(text("eval", { text: "sums2([1, 2, 3])(1)" }), /^= \[2, 4, 7\] :/);
  text("define", { name: "twice", kind: "function", params: ["xs"] });
  text("replace", { at: "twice", find: "□", text: "map(xs, (y) => z = y + 1; z * 2)" });
  assert.match(text("eval", { text: "twice([1, 2])" }), /^= \[4, 6\] :/);
});

// A name that starts with a keyword stays a name (I410, GAPS round 26 R4:
// `fold edits` was read as the keyword `fold`).
test("a name that starts with fold, match or handle is read as the name (I410)", async () => {
  const { cpSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "pond");
  cpSync("../compiler/gaps/pond", dir, { recursive: true });
  text("open", { path: dir });
  for (const [name, params, body] of [["fold edits", ["xs"], "fold xs; nil → 0; cons(h, t) with n → n + 1"], ["match up", ["n"], "n * 2"], ["handle size", ["n"], "n + 1"]] as const) {
    text("define", { name, kind: "function", params });
    text("replace", { at: name, find: "□", text: body });
  }
  text("define", { name: "uses", kind: "function", params: ["xs"] });
  const uses = text("replace", { at: "uses", find: "□", text: "fold edits(xs) + match up(3) + handle size(1)" });
  assert.match(uses, /‹fold edits›\(xs/);
  assert.match(text("eval", { text: "uses([4, 4, 4])" }), /^= 11 :/);
  // The keyword itself still reads as one, over a value named like the rest of the name too.
  text("define", { name: "twice", kind: "function", params: ["edits"] });
  text("replace", { at: "twice", find: "□", text: "fold edits; nil → 0; cons(h, t) with n → n + 2" });
  assert.match(text("eval", { text: "twice([1, 1])" }), /^= 4 :/);
});

// I500: a handler's case for an operation answered later, as the view
// prints it, `note(t) with rest → …`, didn't read back ("there's no
// function named rest"), nor the normal finish as LANGUAGE.md writes it,
// `done(v) → …`.
test("a handler case naming the rest, and done, read as written (I500)", async () => {
  const { mkdirSync, mkdtempSync, writeFileSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "p");
  mkdirSync(dir);
  writeFileSync(join(dir, "code.json"), JSON.stringify({ nodes: {}, defs: [] }) + "\n");
  writeFileSync(join(dir, "names.default.json"), "{}\n");
  text("open", { path: dir });
  text("define", { name: "Log", kind: "effect", params: [], first: "note(t: Text) returns Unit, later" });
  text("define", { name: "work", kind: "function", params: [] });
  text("replace", { at: "work", find: "□", text: '{ note("a"); note("b"); 3 }' });
  text("define", { name: "logged", kind: "function", params: [] });
  const view = text("replace", { at: "logged", find: "□", text: "handle work()\n  note(t) with rest →\n    r = rest(unit)\n    (r.first, cons(t, r.second))\n  done(v) → (v, [])" });
  assert.match(view, /note\(t#\w+\) with rest#\w+ →/);
  assert.equal(text("eval", { text: "logged()" }), '= (3, ["a", "b"]) : (a, List Text) where a is a Number');
  // The same, read from the view's own spelling, as a match.
  text("define", { name: "again", kind: "function", params: [] });
  text("replace", { at: "again", find: "□", text: "match work(); note(t) with rest → rest(unit); otherwise → (v) => v + 1" });
  assert.match(text("eval", { text: "again()" }), /^= 4 :/);
});

// I501: a call of a function written over lines, as the view prints it,
// `apply handle …` with its cases and then `to (0)`, wasn't read ("there's
// no function named apply handle g"); nor was a case's value that is a
// function whose body is on the lines under its `=>` (the reader took the
// lines after → as the case's own, "expected a value: (k) isn't read").
test("apply … to (…) and a case's function on lines read as the view prints them (I501)", async () => {
  const { mkdirSync, mkdtempSync, writeFileSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "p");
  mkdirSync(dir);
  writeFileSync(join(dir, "code.json"), JSON.stringify({ nodes: {}, defs: [] }) + "\n");
  writeFileSync(join(dir, "names.default.json"), "{}\n");
  text("open", { path: dir });
  text("define", { name: "Gen", kind: "effect", params: [], first: "yield(v: Int) returns Unit, later" });
  text("define", { name: "count up", kind: "function", params: ["n"] });
  text("replace", { at: "count up", find: "□", text: "{ yield(n); count up(n + 1) }" });
  text("define", { name: "first ones", kind: "function", params: ["m"] });
  const view = text("replace", { at: "first ones", find: "□", text: "apply handle count up(1)\n  yield(v) with rest →\n    (k) =>\n      if k = 0 then [] else cons(v, rest(unit)(k - 1))\n  to (m)" });
  assert.match(view, /apply handle ‹count up›\(1\)/);
  assert.match(view, /^\+\s+to \(m\)$/m);
  assert.match(text("eval", { text: "first ones(4)" }), /^= \[1, 2, 3, 4\] :/);
  // A match's case too.
  text("define", { name: "adder", kind: "function", params: ["o"] });
  text("replace", { at: "adder", find: "□", text: "match o\n  none → (z) => z\n  some(a) →\n    (z) =>\n      z + a" });
  assert.match(text("eval", { text: "adder(some(2))(3)" }), /^= 5 :/);
});

// I518: "main does Console while a Choice is open" didn't say where the
// Choice came from; it names the call that may have no answer and the
// program's own functions it is called through.
test("a world effect under a Choice names where the Choice comes from (I518)", async () => {
  const { cpSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "wc");
  cpSync("examples/wc", dir, { recursive: true });
  text("open", { path: dir });
  text("define", { name: "code of", kind: "function", params: ["c"] });
  text("replace", { at: "code of", find: "□", text: "character code(c) + 1" });
  text("define", { name: "shout code", kind: "function", params: ["c"] });
  const why = call("replace", { at: "shout code", find: "□", text: "print(show(first(code of(c), else 0)) ++ show(code of(c)))" }).text;
  assert.match(why, /shout code does Console while a Choice is open, so it .* act on its result\. The Choice: character code may have no answer, called through code of/);
});

// I915: a function that may have no answer handed to map inside another
// function (`caesar(t) = map(characters(t), shift)`) was taken for one
// whose inputs answer it, so its Choice was dropped at caesar's callers:
// main printed, then failed "no result". I914: a function dividing by its
// input has its Choice only where a caller settles the number type; the
// message named nothing.
test("a function handed over that may have no answer keeps its Choice at the caller, and the message names it (I914, I915)", async () => {
  const { cpSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "wc");
  cpSync("examples/wc", dir, { recursive: true });
  text("open", { path: dir });
  text("define", { name: "shift", kind: "function", params: ["c"] });
  text("replace", { at: "shift", find: "□", text: "character code(c ++ c)" });
  text("define", { name: "caesar", kind: "function", params: ["t"] });
  text("replace", { at: "caesar", find: "□", text: "map(characters(t), shift)" });
  text("define", { name: "shout", kind: "function", params: ["t"] });
  const why = call("replace", { at: "shout", find: "□", text: "print(show(caesar(t)))" }).text;
  assert.match(why, /shout does Console while a Choice is open, .* The Choice: character code may have no answer, called through caesar → shift/);
  assert.match(text("replace", { at: "shout", find: "□", text: "print(show(first(caesar(t), else [])))" }), /shout#\w+ : \(Text\) -\[Console\]-> Unit/);
  text("define", { name: "thirds", kind: "function", params: ["n"] });
  text("replace", { at: "thirds", find: "□", text: "map(range(3), (i) => 10 / n)" });
  text("define", { name: "say thirds", kind: "function", params: [] });
  assert.match(call("replace", { at: "say thirds", find: "□", text: "print(show(thirds(0)))" }).text, /The Choice: a divide by n may have no answer, called through thirds/);
});

// I499: `fold tags(xs, m)` with no cases, written before the function
// `fold tags` is, was read as a fold ("no data type has just the cases :
// a fold writes every case"); it is a call of a function not written yet.
test("a call of a fold-named function not written yet says so (I499)", async () => {
  const { cpSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "wc");
  cpSync("examples/wc", dir, { recursive: true });
  text("open", { path: dir });
  text("define", { name: "tag count", kind: "function", params: ["xs"] });
  assert.match(call("replace", { at: "tag count", find: "□", text: "fold tags(xs, 0)" }).text, /no function named fold tags/);
  text("define", { name: "fold tags", kind: "function", params: ["ts", "n"] });
  text("replace", { at: "fold tags", find: "□", text: "match ts; nil → n; cons(t, rest) → fold tags(rest, n + 1)" });
  text("replace", { at: "tag count", find: "□", text: "fold tags(xs, 0)" });
  assert.match(text("eval", { text: "tag count([7, 7, 7])" }), /^= 3 :/);
});

// Round 15's text-reader gaps (GAPS.md, I248 to I250): three shows joined
// by ++ (each show of every type, more ways to read it than were tried),
// `as` for a field read inside a match's case, and a call of a call's
// result as the Guide writes it.
test("three shows in a line, `as` inside a match, derivative(f)(x) (I248, I249, I250)", async () => {
  const { mkdtempSync, mkdirSync, writeFileSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "fit");
  mkdirSync(dir);
  writeFileSync(join(dir, "code.json"), '{"nodes":{},"defs":[]}');
  text("open", { path: dir });
  text("define", { name: "Params", kind: "type", first: "params(a: Float64, b: Float64)" });
  text("define", { name: "Point", kind: "type", first: "point(x: Float64, y: Float64)" });
  text("define", { name: "Event", kind: "type", first: "event(y: Float64, at: Int)" });
  // I248
  text("define", { name: "shown", kind: "function", params: ["p"] });
  text("replace", { at: "shown", find: "□", text: '"a = " ++ show(p.a) ++ ", b = " ++ show(p.b) ++ ", sum " ++ show(p.a + p.b)' });
  assert.equal(text("eval", { text: "shown(params(1.5, 2))" }), '= "a = 1.5, b = 2, sum 3.5" : Text');
  assert.equal(text("eval", { text: "show(1.5) ++ show(2.5) ++ show(3.5)" }), '= "1.52.53.5" : Text');
  // I249: refused without `as`, read with it.
  text("define", { name: "largest y", kind: "function", params: ["pts"] });
  const body = "match pts\n  nil → 0\n  cons(pt, more) → larger(pt.y, largest y(more))";
  assert.throws(() => text("replace", { at: "largest y", find: "□", text: body }), /Give `as`/);
  text("replace", { at: "largest y", find: "□", text: body, as: "Point" });
  assert.equal(text("eval", { text: "largest y([point(1, 2), point(2, 5), point(3, 4)])" }), "= 5 : Float64");
  // I250
  assert.equal(text("eval", { text: "first(derivative((x) => x * x)(3), else 0)" }), "= 6 : Float64");
  text("define", { name: "slope at", kind: "function", params: ["f", "x"] });
  text("replace", { at: "slope at", find: "□", text: "first(derivative(f)(x), else 0)" });
  assert.equal(text("eval", { text: "slope at((x) => x * x * x, 2)" }), "= 12 : Float64");
});

// I303: a match where a value goes, in parentheses or after `else`, reads
// as a match, and a tuple's size is settled by the fields the text reads.
test("replace: a match in parentheses or after else, and a tuple by its fields", async () => {
  const { cpSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "wc");
  cpSync("examples/wc", dir, { recursive: true });
  text("open", { path: dir });
  const define = (name: string, params: string[]) => /□#(\w+)/.exec(text("define", { name, kind: "function", params }))![1];
  text("replace", { at: define("first two", ["xs"]), text: "match xs\n  nil → 0\n  cons(a, r) → a + (match r; nil → 1; cons(c, s) → c)" });
  assert.equal(text("eval", { text: "first two([5, 7])" }), "= 12 : a where a is a Number");
  text("replace", { at: define("first or", ["xs", "b"]), text: "if b then 0 else match xs\n  nil → 1\n  cons(a, r) → a" });
  assert.equal(text("eval", { text: "first or([5, 7], false)" }), "= 5 : a where a is a Number");
  text("replace", { at: define("one more", ["xs", "b"]), text: "1 + (if b then 0 else match xs; nil → 1; cons(a, r) → a)" });
  assert.equal(text("eval", { text: "one more([5, 7], false)" }), "= 6 : a where a is a Number");
  text("replace", { at: define("heads", ["xs", "ys"]), text: "(match xs; nil → 1; cons(a, r) → a) * (match ys\n    nil → 1\n    cons(a, r) → a)" });
  assert.equal(text("eval", { text: "heads([5, 7], [3])" }), "= 15 : a where a is a Number");
  assert.doesNotMatch(text("view", { at: "heads" }), /nested match/);
  assert.match(text("replace", { at: define("ends", ["p"]), text: "a = p.first\nb = p.third\na + b" }), /ends#\w+ : \(\(a, b, a\)\) -> a/);
});

// I361 (GAPS round 24, TG3): a match in parentheses after `and` or `not`,
// over lines too, and a match as a function's body among a call's
// arguments.
test("replace: a match after and or not, and as a function's body in a call", async () => {
  const { cpSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "wc");
  cpSync("examples/wc", dir, { recursive: true });
  text("open", { path: dir });
  const define = (name: string, params: string[]) => /□#(\w+)/.exec(text("define", { name, kind: "function", params }))![1];
  text("replace", { at: define("long head", ["xs", "b"]), text: "b and (match xs\n  nil → false\n  cons(a, r) → a > 4)" });
  assert.equal(text("eval", { text: "long head([5, 7], true)" }), "= true : Bool");
  text("replace", { at: define("short head", ["xs"]), text: "not (match xs; nil → false; cons(a, r) → a > 4)" });
  assert.equal(text("eval", { text: "short head([5, 7])" }), "= false : Bool");
  text("replace", { at: define("heads of", ["xss"]), text: "append(map(xss, (xs) => match xs; nil → 0; cons(a, r) → a), [9])" });
  assert.equal(text("eval", { text: "heads of([[5, 7], [], [3]])" }), "= [5, 0, 3, 9] : List a where a is a Number");
  text("replace", { at: define("firsts", ["xss"]), text: "map(xss, (xs) => match xs\n  nil → 0\n  cons(a, r) → a)" });
  assert.equal(text("eval", { text: "firsts([[5, 7], []])" }), "= [5, 0] : List a where a is a Number");
  assert.doesNotMatch(text("view", { at: "firsts" }), /nested match/);
});

// abs of an open input is the one abs for every number type, as + is, not
// Float64's, which the library declares first (I342).
test("abs of an open input is generic (I342)", async () => {
  const { cpSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "pond");
  cpSync("../compiler/gaps/pond", dir, { recursive: true });
  text("open", { path: dir });
  text("define", { name: "sizes", kind: "function", params: ["xs"] });
  text("replace", { at: "sizes", find: "□", text: "map(xs, (x) => abs(x))" });
  assert.match(text("view", { at: "sizes", depth: 1 }), /sizes\S* : \(List a\) -> List a where a is a Number/);
  assert.match(text("eval", { text: "sizes([-2, 3])" }), /^= \[2, 3\] :/);
  assert.match(text("eval", { text: "sizes([-2.5])" }), /^= \[2\.5\] :/);
});


test("an else line replaced is its body replaced; a type shows only its own variables' interfaces (I351)", async () => {
  const { mkdirSync, mkdtempSync, writeFileSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "squash");
  mkdirSync(dir);
  writeFileSync(join(dir, "code.json"), '{"nodes":{},"defs":[]}');
  text("open", { path: dir });
  text("define", { name: "squash", kind: "function", params: ["x"] });
  text("replace", { at: "squash", find: "□", text: "if x > 20 then 1 else if x < -20 then -1 else x" });
  // The view's `else …` line is the if's arm: given an expression, it was
  // put in the arm's place, and the check crashed reading a case of nothing.
  const arm = /^(\w+) +else if/m.exec(text("view", { at: "squash" }))![1];
  text("replace", { at: arm, text: "else if x < -20 then -1 else 1 − 2 · first(divide(1, exp(2 · x) − 1), else 0)" });
  assert.match(text("view", { at: "squash" }), /else 1 − 2 · first\(1 \/ \(exp\(2 · x\) − 1\), else 0\)/);
  // (By exp(2 · x) − 1, which may be 0: by a number known not to be 0
  // divide has no Choice to show, L299k.)
  // Generic callers' uses of Division were shown on squash's own type,
  // one "b's Division" each (mnist's had more than twenty).
  for (const name of ["twice", "thrice", "half"]) {
    text("define", { name, kind: "function", params: ["y"] });
    text("replace", { at: name, find: "□", text: "squash(y) + squash(y + y)" });
  }
  const shown = text("view", { at: "squash" });
  assert.match(shown, /squash#\w+ : \(a\) -\[a's Ordered, a's Division\]-> a where/);
  assert.doesNotMatch(shown, /b's Division/);
});

test("a type defined with its own parameters, named in its fields (I352)", async () => {
  const { mkdirSync, mkdtempSync, writeFileSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "numbers");
  mkdirSync(dir);
  writeFileSync(join(dir, "code.json"), '{"nodes":{},"defs":[]}');
  text("open", { path: dir });
  // mnist's: "no type named a" before, so each generic definition took
  // lift and level as inputs of its own.
  assert.match(text("define", { name: "Numbers", kind: "type", params: ["a"], first: "numbers(lift: (Float64) -> a, level: (a) -> Float64)" }), /type Numbers#\w+ a#\w+/);
  text("define", { name: "levelled", kind: "function", params: ["ns", "x"] });
  assert.match(text("replace", { at: "levelled", find: "□", text: "match ns\n  numbers(l, v) → v(x) + 1.0" }), /levelled#\w+ : \(Numbers a, a\) -> Float64/);
  assert.match(text("eval", { text: "levelled(numbers((v) => v, (v) => v), 2.0)" }), /= 3 : Float64/);
});

// A match on values (L164c) written as the view prints it, split by the
// values given, and a case replaced by its value.
test("a match on values is written as text, split by values, and its cases replaced by value", async () => {
  const { cpSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "pond");
  cpSync("../compiler/gaps/pond", dir, { recursive: true });
  text("open", { path: dir });
  text("define", { name: "op of", kind: "function", params: ["op", "a", "b"] });
  text("replace", { at: "op of", find: "□", text: 'match op\n  "+" → a + b\n  "->" → 0\n  otherwise → a · b' });
  assert.equal(text("eval", { text: '(op of("+", 2, 3), op of("->", 2, 3), op of("*", 2, 3))' }), "= (5, 0, 6) : (a, b, c) where a, b, c are Numbers");
  const twice = call("replace", { at: "op of", find: "a · b", text: 'match op\n  "x" → 1\n  "x" → 2\n  otherwise → 3' });
  assert.equal(twice.error, true);
  assert.match(twice.text, /written twice/);
  text("define", { name: "kind", kind: "function", params: ["k"] });
  text("replace", { at: "kind", find: "□", text: '"some"' });
  const split = text("split", { at: "kind", find: '"some"', on: "k", values: ["0", "1"] });
  const m = /^\+ (\w+)\s+match k$/m.exec(split)![1];
  text("replace", { at: m, case: "0", text: '"none"' });
  text("replace", { at: m, case: "1", text: '"one"' });
  assert.match(text("eval", { text: "(kind(0), kind(1), kind(7))" }), /^= \("none", "one", "some"\)/);
  assert.match(call("replace", { at: m, case: "5", text: '"x"' }).text, /no case 5: 0, 1/);
});

// Patterns inside patterns (L290b): a value or case on a field reads as
// the nested matches it stands for, and the view prints them back as
// rows of patterns, the value in its place.
test("a value or a case inside a pattern is written as nested matches and read back as rows", async () => {
  const { cpSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "pond");
  cpSync("../compiler/gaps/pond", dir, { recursive: true });
  text("open", { path: dir });
  text("define", { name: "sign", kind: "function", params: ["cs"] });
  const sign = text("replace", { at: "sign", find: "□", text: 'match cs\n  nil → 0\n  cons("-", rest) → 1\n  otherwise → 2' });
  assert.match(sign, /cons\("-", rest#\w+\) → 1/);
  assert.match(sign, /cons\(_, rest#\w+\) → 2/);
  text("define", { name: "arrow", kind: "function", params: ["cs"] });
  text("replace", { at: "arrow", find: "□", text: 'match cs\n  ["-", ">", ..rest] → 1\n  ["-", ..rest] → 2\n  otherwise → 3' });
  text("define", { name: "deep", kind: "function", params: ["cs"] });
  text("replace", { at: "deep", find: "□", text: 'match cs\n  cons(0, cons(y, _)) → y\n  [x] → x · 10\n  otherwise → -1' });
  assert.equal(text("eval", { text: '(sign(["-"]), sign(["x"]), sign([]), arrow(["-", ">"]), arrow(["-", "x"]), arrow([]))' }), "= (1, 2, 0, 1, 2, 3) : (a, b, c, d, e, f) where a, b, c, d, e, f are Numbers");
  assert.match(text("eval", { text: "(deep([0, 7]), deep([4]), deep([0]), deep([4, 5]))" }), /^= \(7, 40, 0, -1\)/);
});

// Steps inside a match's or a fold's arm, written a step at a time with a
// □ after each, as chomsky's driver writes bodies (L297): each step is
// read where its arm is, the arm's names in scope.
test("steps in a match's and a fold's arm are written a step at a time", async () => {
  const { cpSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "pond");
  cpSync("../compiler/gaps/pond", dir, { recursive: true });
  text("open", { path: dir });
  text("define", { name: "stepped", kind: "function", params: ["xs"] });
  text("replace", { at: "stepped", find: "□", text: "match xs\n  nil → 0\n  cons(h, t) → k = h + 1; □" });
  text("replace", { at: "stepped", find: "□", text: "m = k + h; □" });
  text("replace", { at: "stepped", find: "□", text: "m · 2" });
  text("define", { name: "folded steps", kind: "function", params: ["xs"] });
  text("replace", { at: "folded steps", find: "□", text: "fold xs\n  nil → 0\n  cons(h, t) with r → (k = h + r; □)" });
  text("replace", { at: "folded steps", find: "□", text: "k · 2" });
  assert.match(text("eval", { text: "(stepped([1, 2]), folded steps([1, 2]))" }), /^= \(6, 10\)/);
});

// As-patterns (L294): `[x, ..more] as all` takes a field apart and names it
// whole too, so rows over several fields read flat where a body reads the
// whole field; the view prints them back so.
test("a pattern named whole with as is written as nested matches and read back as its rows", async () => {
  const { cpSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "pond");
  cpSync("../compiler/gaps/pond", dir, { recursive: true });
  text("open", { path: dir });
  text("define", { name: "firsts", kind: "function", params: ["xs"] });
  const shown = text("replace", { at: "firsts", find: "□", text: 'match xs\n  cons(0, [y, ..more] as ys) → y + length(ys)\n  cons(x, ys) → x\n  otherwise → -1' });
  assert.match(shown, /cons\(0, cons\(y#\w+, more#\w+\) as ys#\w+\) → y \+ length\(ys\)/);
  assert.doesNotMatch(shown, /match ys/);
  assert.match(text("eval", { text: "(firsts([0, 5, 6, 7]), firsts([0]), firsts([3, 1]), firsts([]))" }), /^= \(8, 0, 3, -1\)/);
  text("define", { name: "whole", kind: "function", params: ["xs"] });
  text("replace", { at: "whole", find: "□", text: 'match xs\n  cons(1, rest) as all → length(all)\n  otherwise → 0' });
  assert.match(text("eval", { text: "(whole([1, 2]), whole([2]), whole([]))" }), /^= \(2, 0, 0\)/);
});

// Rows over several fields where a later row reads a field whole that an
// earlier one takes apart (L294): machine's simplified is kept as the
// match compiler's tree, the field's other cases copies of what reads it,
// and the view prints the rows as they were written, one level deep.
test("machine's simplified reads back as the flat rows it was written as", async () => {
  const { cpSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "machine");
  cpSync("../compiler/gaps/machine", dir, { recursive: true });
  text("open", { path: dir });
  const shown = text("view", { at: "simplified", depth: 99 }).replace(/#\w+/g, "");
  assert.doesNotMatch(shown, /^\s*\w*\s*match (?!instruction)/m);
  for (const row of ["add(into, number(x), number(y)) → set(into, number(x + y))", "add(into, number(0), b) → simplified(set(into, b))", "add(into, a, number(0)) → simplified(set(into, a))", "mul(into, a, number(1)) → simplified(set(into, a))", "otherwise → instruction"]) assert.ok(shown.includes(row), row);
  // A row made of copies, edited, is edited in every copy: it still reads
  // as one row.
  const row = /^(\w{4})\s+add\(into#\w+, a#\w+, number\(0\)\)/m.exec(text("view", { at: "simplified", depth: 99 }))![1];
  text("replace", { at: row, text: "set(into, a)" });
  const after = text("view", { at: "simplified", depth: 99 }).replace(/#\w+/g, "");
  assert.ok(after.includes("add(into, a, number(0)) → set(into, a)"));
  assert.doesNotMatch(after, /^\s*\w*\s*match (?!instruction)/m);
});

// I458: an effect's operation is defined as LANGUAGE.md writes it, its
// inputs and what it gives back; before, the whole text was its name.
test("define and add_case read an effect's operation with its inputs and what it returns", async () => {
  const { cpSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "wc");
  cpSync("examples/wc", dir, { recursive: true });
  text("open", { path: dir });
  assert.match(text("define", { name: "Price", kind: "effect", first: "price of(item: Text) returns Int" }), /\| price of\(item#\w+: Text\) returns Int$/m);
  assert.match(text("add_case", { at: "Price", case: "sold out(item: Text)" }), /\| sold out\(item#\w+: Text\)$/m);
  assert.match(text("add_case", { at: "Price", case: "rate(item: Text, n: Int) returns Float64" }), /\| rate\(item#\w+: Text, n#\w+: Int\) returns Float64$/m);
  text("define", { name: "cost", kind: "function", params: ["n"] });
  assert.match(text("replace", { at: "cost", find: "□", text: "price of(n) * 2" }), /cost#\w+ : \(Text\) -\[Price\]-> Int/);
});

// I472: an operation answered later reads back as the view prints it,
// `returns Unit, later`; the type was read as "Unit, later".
test("define and add_case read an operation answered later", async () => {
  const { cpSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "wc");
  cpSync("examples/wc", dir, { recursive: true });
  text("open", { path: dir });
  assert.match(text("define", { name: "Yield", kind: "effect", first: "yield(item: Int) returns Unit, later" }), /\| yield\(item#\w+: Int\) returns Unit, later$/m);
  assert.match(text("add_case", { at: "Yield", case: "pause() returns Int , later" }), /\| pause returns Int, later$/m);
  assert.match(text("add_case", { at: "Yield", case: "peek() returns Tuple2 Int Text" }), /\| peek returns Tuple2 Int Text$/m);
  const printed = text("view", { at: "Yield" }).replace(/#\w+/g, "");
  assert.match(printed, /\| yield\(item: Int\) returns Unit, later\n\S*\s*\| pause returns Int, later/);
});

// I461: a handler or a fold where a value goes, as a match is (I303), and
// a match, a handler or a fold as a call's one argument: `show(handle f();
// …)` read `handle f` as a name.
test("replace: a handler, a fold or a match as a call's argument or in parentheses", async () => {
  const { cpSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "wc");
  cpSync("examples/wc", dir, { recursive: true });
  text("open", { path: dir });
  text("define", { name: "Ask", kind: "effect", first: "ask(q: Text) returns Int" });
  text("define", { name: "asked", kind: "function", params: ["n"] });
  text("replace", { at: "asked", find: "□", text: "if n < 1 then 0 else ask(\"ab\") + asked(n - 1)" });
  text("define", { name: "answered", kind: "function", params: ["n"] });
  text("replace", { at: "answered", find: "□", text: "show(handle asked(n); ask(q) → length(q))" });
  assert.equal(text("eval", { text: "answered(3)" }), "= \"6\" : Text");
  text("define", { name: "nested", kind: "function", params: ["n"] });
  text("replace", { at: "nested", find: "□", text: "if n < 1 then ask(\"x\") else handle nested(n - 1); ask(q) → ask(q ++ \"y\") + 1" });
  text("define", { name: "outside", kind: "function", params: [] });
  text("replace", { at: "outside", find: "□", text: "1 + (handle nested(2); ask(q) → length(q) * 10)" });
  assert.equal(text("eval", { text: "outside()" }), "= 33 : Int");
  text("define", { name: "total", kind: "function", params: ["xs"] });
  text("replace", { at: "total", find: "□", text: "abs(fold xs; nil → 0; cons(h, t) with s → h + s)" });
  assert.match(text("eval", { text: "total([1, 2, 3])" }), /^= 6 :/);
  text("define", { name: "two", kind: "function", params: ["xs"] });
  text("replace", { at: "two", find: "□", text: "show(match xs; nil → 0; cons(a, r) → a)" });
  assert.equal(text("eval", { text: "two([4, 5])" }), "= \"4\" : Text");
});

// I462: a handler's release case, `release → log(…)`, is written as the
// view prints it; it was read as an operation, "no effect has an
// operation release".
test("replace: a handler's release case is written as the view prints it", async () => {
  const { cpSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "wc");
  cpSync("examples/wc", dir, { recursive: true });
  text("open", { path: dir });
  text("define", { name: "Ask", kind: "effect", first: "ask(q: Text) returns Int" });
  text("define", { name: "answered", kind: "function", params: [] });
  const h = text("replace", { at: "answered", find: "□", text: "handle ask(\"a\") + 1; ask(q) → 2; release → log(\"closed\")" });
  assert.match(h, /^\+ \w+ +release → log\("closed"\)$/m);
  assert.equal(text("eval", { text: "answered()" }), "log: closed\n= 3 : Int");
});

// I463: an effect takes its own type parameters as a type does (L56,
// `effect Yield a = yield(value: a) returns Unit`); `define` dropped them,
// so `returns a` said "no type named a".
test("define: an effect with a type parameter, its operations generic in it", async () => {
  const { cpSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "wc");
  cpSync("examples/wc", dir, { recursive: true });
  text("open", { path: dir });
  assert.match(text("define", { name: "Ask", kind: "effect", params: ["a"], first: "ask(q: Text) returns a" }), /effect Ask#\w+ a#\w+/);
  text("define", { name: "pair", kind: "function", params: [] });
  assert.match(text("replace", { at: "pair", find: "□", text: "(ask(\"x\"), ask(\"yy\"))" }), /pair#\w+ : \(\) -\[Ask a\]-> \(a, a\)/);
  text("define", { name: "answered", kind: "function", params: [] });
  text("replace", { at: "answered", find: "□", text: "handle pair(); ask(q) → length(q)" });
  assert.equal(text("eval", { text: "answered()" }), "= (1, 2) : (Int, Int)");
});

// I464: a match, a handler or a fold inside a step's value, `u = 1 +
// (match xs; …)`, read as the value it is; the step was read whole with
// it taken out ("expected a value: “((nested” isn't read").
test("replace: a match or a handler inside a step's value", async () => {
  const { cpSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "wc");
  cpSync("examples/wc", dir, { recursive: true });
  text("open", { path: dir });
  text("define", { name: "head or", kind: "function", params: ["xs"] });
  text("replace", { at: "head or", find: "□", text: "u = 1 + (match xs; nil → 0; cons(a, r) → a)\nu * 2" });
  assert.match(text("eval", { text: "head or([4, 5])" }), /^= 10 :/);
  text("define", { name: "Yield", kind: "effect", first: "yield(value: Int) returns Unit" });
  text("define", { name: "gathered", kind: "function", params: ["n"] });
  text("replace", { at: "gathered", find: "□", text: "c = cell([])\nu = (handle for each(range(n), (i) => yield(i * i)); yield(v) → write(c, append(read(c), [v])))\nread(c)" });
  assert.equal(text("eval", { text: "gathered(4)" }), "= [0, 1, 4, 9] : List Int");
});

// I466: a handler's case names the program's own operation when the
// library has one of the same name (the program's effect Log's log beside
// the library's Log); the case took the library's, so the program's log
// stayed unhandled.
test("replace: a handler's case is the program's operation over the library's of the same name", async () => {
  const { cpSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "wc");
  cpSync("examples/wc", dir, { recursive: true });
  text("open", { path: dir });
  text("define", { name: "Log", kind: "effect", first: "log(t: Text) returns Unit" });
  text("define", { name: "step", kind: "function", params: ["n"] });
  text("replace", { at: "step", find: "□", text: "{ log(\"at \" ++ show(n)); n + 1 }" });
  text("define", { name: "answered", kind: "function", params: [] });
  text("replace", { at: "answered", find: "□", text: "handle step(3); log(t) → print(\"got \" ++ t)" });
  assert.equal(text("eval", { text: "answered()" }), "got at 3\n= 4 : a where a is a Number");
});

// I467: a step whose value is a handler, its fields read in the steps
// after it. On lines, the handler's case arrow inside the parentheses was
// taken for a case's line; in a block on one line, the steps were read as
// one function of the handler, with q's type open, so q.first was a field
// of any tuple.
test("replace: a field of a step whose value is a handler, on lines or in a block on one line", async () => {
  const { cpSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "wc");
  cpSync("examples/wc", dir, { recursive: true });
  text("open", { path: dir });
  text("define", { name: "Fail", kind: "effect", first: "refuse(why: Text) returns Int" });
  text("define", { name: "lines", kind: "function", params: [] });
  assert.doesNotMatch(text("replace", { at: "lines", find: "□", text: "print(\"a\")\nq = (handle (1, refuse(\"x\")); refuse(why) → 7)\nq.first + q.second" }), /isn't read/);
  assert.equal(text("eval", { text: "lines()" }), "a\n= 8 : Int");
  text("define", { name: "block", kind: "function", params: [] });
  assert.doesNotMatch(text("replace", { at: "block", find: "□", text: "{ print(\"b\"); q = (handle (1, refuse(\"x\")); refuse(why) → 7); q.first + q.second }" }), /isn't read/);
  assert.equal(text("eval", { text: "block()" }), "b\n= 8 : Int");
});

// I469: a function whose name starts with a keyword, called after `else`
// (`else fold in(s, ts)`), was taken for a fold with no cases and the
// text around it read as a function of it, so the call was refused.
test("replace: a call of a name that starts with a keyword, after else", async () => {
  const { cpSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "wc");
  cpSync("examples/wc", dir, { recursive: true });
  text("open", { path: dir });
  text("define", { name: "fold in", kind: "function", params: ["s", "ts"] });
  assert.doesNotMatch(text("replace", { at: "fold in", find: "□", text: "if length(ts) < 1 then s else fold in(s + item at(ts, 0, 0), drop(ts, 1))" }), /reads as|isn't read/);
  assert.equal(text("eval", { text: "fold in(1, [2, 3])" }), "= 6 : a where a is a Number");
});

// I477: a match whose cases are an effect's operations is a handler, as
// LANGUAGE.md says Abort is handled ("a match with an abort(reason)
// case"); text read it as a match on the value, so date read ran first
// and the abort case was refused ("it's cases are date").
test("replace: a match on an effect's operations reads as a handler", async () => {
  const { cpSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "wc");
  cpSync("examples/wc", dir, { recursive: true });
  text("open", { path: dir });
  text("define", { name: "day or why", kind: "function", params: ["t"] });
  assert.doesNotMatch(text("replace", { at: "day or why", find: "□", text: "match date text(date read(t)); abort(r) → \"no: \" ++ r" }), /cases|isn't read|reads/);
  assert.equal(text("eval", { text: "day or why(\"2026-11-03\")" }), "= \"2026-11-03\" : Text");
  assert.match(text("eval", { text: "day or why(\"2026-13-01\")" }), /^= "no: date of: a month from 1 to 12/);
});

// I479: a block whose last step is a match with its cases on the lines
// after, `{ print("x"); match t` then `nil → 1`, wasn't read ("isn't read
// as a whole"); steps written on lines read.
test("replace: a block ending in a match whose cases are on the lines after", async () => {
  const { cpSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "wc");
  cpSync("examples/wc", dir, { recursive: true });
  text("open", { path: dir });
  text("define", { name: "second or", kind: "function", params: ["xs"] });
  assert.doesNotMatch(text("replace", { at: "second or", find: "□", text: "match xs\n  nil → 0\n  cons(h, t) → { n = h * 10; match t\n    nil → n\n    cons(a, b) → n + a }" }), /isn't read|reads as/);
  assert.equal(text("eval", { text: "[second or([1, 2]), second or([3]), second or([])]" }), "= [12, 30, 0] : List a where a is a Number");
});

// I480: a fold over a rose tree, `node(label, kids) with kids′ → …`, was
// refused ("node has 0 fields to fold, not 1"): text counted only fields
// of the type itself, where a List Tree field folds too, to a List
// (LANGUAGE.md "Loops").
test("replace: a fold names the folded value of a field that holds the type in a list", async () => {
  const { cpSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "wc");
  cpSync("examples/wc", dir, { recursive: true });
  text("open", { path: dir });
  text("define", { name: "Rose", kind: "type", first: "rose(label: Text, kids: List Rose)" });
  text("define", { name: "rose size", kind: "function", params: ["t"] });
  assert.doesNotMatch(text("replace", { at: "rose size", find: "□", text: "fold t\n  rose(label, kids) with kids′ → 1 + sum(kids′)" }), /to fold|isn't read/);
  assert.equal(text("eval", { text: "rose size(rose(\"a\", [rose(\"b\", []), rose(\"c\", [rose(\"d\", [])])]))" }), "= 4 : a where a is a Number");
});

// I482: a match on a tuple, `(0, y) → y` and `(x, y) → x * y`, was
// refused ("no data type has the cases (0, y), (x, y)"), and
// `tuple(x, y) → …` on a variable nothing had typed found no type (every
// TupleN has a case named tuple). A list's rest written `...rest` read as
// a name, ".rest".
test("replace: a match on tuples, and a list rest written with three dots", async () => {
  const { cpSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "wc");
  cpSync("examples/wc", dir, { recursive: true });
  text("open", { path: dir });
  text("define", { name: "pair product", kind: "function", params: ["p"] });
  assert.doesNotMatch(text("replace", { at: "pair product", find: "□", text: "match p\n  (0, y) → y\n  (x, y) → x * y" }), /cases|isn't read|no data type/);
  assert.equal(text("eval", { text: "[pair product((0, 5)), pair product((2, 3))]" }), "= [5, 6] : List Int");
  text("define", { name: "triple sum", kind: "function", params: ["t"] });
  assert.doesNotMatch(text("replace", { at: "triple sum", find: "□", text: "match t; tuple(a, b, c) → a + b + c" }), /no cases|isn't read/);
  assert.equal(text("eval", { text: "triple sum((1, 2, 3))" }), "= 6 : a where a is a Number");
  text("define", { name: "two and rest", kind: "function", params: ["xs"] });
  assert.match(call("replace", { at: "two and rest", find: "□", text: "match xs; [a, b, ...more] → a + b; otherwise → 0" }).text, /written with two dots, \.\.more/);
});

// I483: a case with no fields inside a pattern, `cons(lp, rest)` (as the
// view prints it), read as a name for the field, so it took every list
// and the cases after it were dropped without a word.
test("replace: a case with no fields inside a pattern, and a case never reached", async () => {
  const { cpSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "wc");
  cpSync("examples/wc", dir, { recursive: true });
  text("open", { path: dir });
  text("define", { name: "Tok", kind: "type", first: "num(v: Int)" });
  text("add_case", { at: "Tok", case: "sym(c: Text)" });
  text("add_case", { at: "Tok", case: "lp" });
  text("define", { name: "kind", kind: "function", params: ["ts"] });
  assert.doesNotMatch(text("replace", { at: "kind", find: "□", text: 'match ts\n  cons(lp, rest) → 1\n  cons(sym("-"), rest) → 2\n  otherwise → 3' }), /never|isn't read/);
  assert.equal(text("eval", { text: '[kind([lp]), kind([sym("-")]), kind([num(4)]), kind([])]' }), "= [1, 2, 3, 3] : List a where a is a Number");
  text("define", { name: "shadowed", kind: "function", params: ["ts"] });
  assert.match(call("replace", { at: "shadowed", find: "□", text: 'match ts\n  cons(x, rest) → 1\n  cons(sym("-"), rest) → 2\n  otherwise → 3' }).text, /the case cons\(sym\("-"\), rest\) is never reached/);
});

// I484: a case the text leaves to otherwise, or writes without its fields,
// named its fields after the type's, `node(l, v, r)`, so under an input
// named l the case's value read the field, not the input.
test("replace: a case left to otherwise doesn't hide a name in scope", async () => {
  const { cpSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "wc");
  cpSync("examples/wc", dir, { recursive: true });
  text("open", { path: dir });
  text("define", { name: "Tree", kind: "type", first: "leaf" });
  text("add_case", { at: "Tree", case: "node(l: Tree, v: Int, r: Tree)" });
  text("define", { name: "past", kind: "function", params: ["t", "l"] });
  text("replace", { at: "past", find: "□", text: "match t\n  leaf → l\n  otherwise → l + 1" });
  text("define", { name: "twice", kind: "function", params: ["t", "v"] });
  text("replace", { at: "twice", find: "□", text: "match t\n  leaf → v\n  node → v * 2" });
  text("define", { name: "leaves", kind: "function", params: ["t"] });
  text("replace", { at: "leaves", find: "□", text: "match t\n  leaf → 0\n  node(leaf, v, leaf) → 1\n  node(l, v, r) → leaves(l) + leaves(r)" });
  assert.equal(text("eval", { text: "[past(node(leaf, 1, leaf), 5), twice(node(leaf, 1, leaf), 7), leaves(node(node(leaf, 1, leaf), 2, node(leaf, 3, node(leaf, 4, leaf))))]" }), "= [6, 14, 2] : List a where a is a Number");
});

// I487: text laid out as the view prints it didn't read back: a call's
// inputs on lines of their own (`state(` … `)`: "a ( isn't closed"), an
// if's `then` and `else` lines with `else if` at the if's indent, and a
// case of an if that is steps on lines.
test("replace: a call's inputs on lines, and an if's cases on lines, as the view prints them", async () => {
  const { cpSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "wc");
  cpSync("examples/wc", dir, { recursive: true });
  text("open", { path: dir });
  text("define", { name: "spread", kind: "function", params: ["a", "b"] });
  assert.doesNotMatch(text("replace", { at: "spread", find: "□", text: "larger(\n  a + b,\n  a · b\n)" }), /isn't closed|isn't read/);
  text("define", { name: "sign of", kind: "function", params: ["x"] });
  assert.doesNotMatch(text("replace", { at: "sign of", find: "□", text: 'if x < 0\n  then "minus"\nelse if x = 0\n  then "zero"\nelse "plus"' }), /isn't read|doesn't read/);
  text("define", { name: "halves", kind: "function", params: ["k"] });
  assert.doesNotMatch(text("replace", { at: "halves", find: "□", text: "if k = 0\n  then nil\n  else\n    rest = halves(k − 1)\n    cons(k · 2, rest)" }), /isn't read|nothing is named/);
  assert.equal(text("eval", { text: '(spread(2, 5), sign of(-3), sign of(0), sign of(4), halves(3))' }), '= (10, "minus", "zero", "plus", [6, 4, 2]) : (a, Text, Text, Text, List b) where b is a Number, and a is a Number with <');
});

// I490: more of the view's layout read back: an if whose condition alone
// reads an input of several types (`length(cs) < 1`, a List's or a
// Text's) has it read after its cases; `fold in(` with its inputs on lines
// is a call, not a fold; steps as a call's input on lines; a handler with
// what it handles on the line under `handle`; a line starting with `and`.
test("replace: an if's condition read after its cases, steps as a call's input, a handler's value under it", async () => {
  const { cpSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "wc");
  cpSync("examples/wc", dir, { recursive: true });
  text("open", { path: dir });
  text("define", { name: "heads", kind: "function", params: ["cs"] });
  assert.doesNotMatch(text("replace", { at: "heads", find: "□", text: 'if length(cs) < 1\n  then nil\n  else\n    c = item at(cs, 0, "")\n    [c]' }), /reads as a List or as a Text|isn't read/);
  text("define", { name: "fold in", kind: "function", params: ["n", "xs"] });
  text("replace", { at: "fold in", find: "□", text: "n + sum(xs)" });
  text("define", { name: "folded", kind: "function", params: ["xs"] });
  assert.doesNotMatch(text("replace", { at: "folded", find: "□", text: "fold in(\n  10,\n  xs\n)" }), /a fold's case|isn't read/);
  text("define", { name: "boxed", kind: "function", params: ["k"] });
  assert.doesNotMatch(text("replace", { at: "boxed", find: "□", text: "larger(\n  a = k + 1\n  a · 2,\n  3\n)" }), /isn't read|nothing is named/);
  text("define", { name: "caught", kind: "function", params: ["k"] });
  assert.doesNotMatch(text("replace", { at: "caught", find: "□", text: 'u = handle\n    if k > 0 then abort("x") else k\n  abort(r) → 0\nu + 1' }), /isn't read|doesn't read/);
  text("define", { name: "in range", kind: "function", params: ["k"] });
  assert.doesNotMatch(text("replace", { at: "in range", find: "□", text: "k > 0\nand k < 10" }), /no data type|isn't read/);
  assert.equal(text("eval", { text: '(heads(["a", "b"]), folded([1, 2]), boxed(4), caught(5), caught(-3), in range(4))' }), '= (["a"], 13, 10, 1, -2, true) : (List Text, a, b, c, d, Bool) where a is a Number, and b, c, d are Numbers with <');
});

// I497: a match as one of a call's several inputs, `cons(x, match m;
// none → []; some(p) → f(p))`, was read as a call of a function named
// `match m` ("there's no function named match by name"): only a call's
// one input could be a match (I461).
test("replace: a match as one of a call's several inputs", async () => {
  const { cpSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "wc");
  cpSync("examples/wc", dir, { recursive: true });
  text("open", { path: dir });
  text("define", { name: "with next", kind: "function", params: ["k", "o"] });
  assert.doesNotMatch(text("replace", { at: "with next", find: "□", text: "cons(k, match o; none → []; some(n) → [n, n])" }), /no function named|isn't read/);
  assert.equal(text("eval", { text: "(with next(1, none), with next(1, some(2)))" }), "= ([1], [1, 2, 2]) : (List a, List b) where a, b are Numbers");
});

// I498: steps as one of a call's inputs, on lines whose value goes deeper
// (as the view prints one), were read as one line each and refused.
test("replace: steps on lines as one of a call's inputs", async () => {
  const { cpSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "wc");
  cpSync("examples/wc", dir, { recursive: true });
  text("open", { path: dir });
  text("define", { name: "after star", kind: "function", params: ["t"] });
  assert.doesNotMatch(text("replace", { at: "after star", find: "□", text: "first(\n  i = first(find(t, \"*\"), else -1)\n  if i < 0\n    then fail()\n    else i + 1,\n  else 0\n)" }), /no function named|isn't read|nothing is named/);
  assert.equal(text("eval", { text: "(after star(\"ab*c\"), after star(\"abc\"))" }), "= (3, 0) : (Int, Int)");
});

// I519: a field typed `Float`, `String` or `Integer`, as other languages
// name them, was refused "no type named Float" with no hint.
test("a type named as other languages name it says which type is meant (I519)", async () => {
  const { cpSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "wc");
  cpSync("examples/wc", dir, { recursive: true });
  text("open", { path: dir });
  assert.match(call("define", { name: "Shape", kind: "type", first: "circle(r: Float)" }).text, /no type named Float; did you mean Float64 or Float32\?/);
  assert.match(call("define", { name: "Pet", kind: "type", first: "pet(name: String, tags: List string)" }).text, /no type named String; did you mean Text\?/);
  assert.match(call("define", { name: "Score", kind: "type", first: "score(n: Integer)" }).text, /no type named Integer; did you mean Int\?/);
  assert.match(call("define", { name: "Odd", kind: "type", first: "odd(n: Wibble)" }).text, /no type named Wibble$/m);
});

// I550: an implementation written with the operation's name,
// `size(box size)`, was refused "(Box) -> Int has no Measure" with no word
// that the interface's case, `measure(…)`, makes one.
test("an operation called on a function names the interface's case (I550)", async () => {
  const { cpSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "wc");
  cpSync("examples/wc", dir, { recursive: true });
  text("open", { path: dir });
  text("define", { name: "Measure", kind: "interface", first: "size: (a) -> Int" });
  text("define", { name: "Box", kind: "type", first: "box(w: Int, h: Int)" });
  text("define", { name: "box size", kind: "function", params: ["b"] });
  text("replace", { at: "box size", find: "□", text: "b.w * b.h" });
  text("define", { name: "box measure", kind: "value" });
  assert.match(call("replace", { at: "box measure", find: "□", text: "size(box size)" }).text, /\(Box\) -> Int has no Measure: give it one, a definition of type Measure \(\(Box\) -> Int\)\. An implementation for Box is written with Measure's case, measure\(…\)/);
  assert.doesNotMatch(call("replace", { at: "box measure", find: "size(box size)", text: "measure(box size)" }).text, /has no Measure/);
});

// I571: a library function named alone where several share the name,
// map(ns, as float64), was the last one the library defines, Float32's,
// so 16777217 came back 16777216 on every target. It is read as a call
// of it is, and written back as the name alone.
test("a library name passed alone means what its call would (I571)", async () => {
  const { cpSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "wc");
  cpSync("examples/wc", dir, { recursive: true });
  text("open", { path: dir });
  text("define", { name: "wide", kind: "value" });
  assert.match(text("replace", { at: "wide", find: "□", text: "map([16777217, 4], as float64)" }), /wide#\w+ = map\(\[16777217, 4\], ‹as float64›\)/);
  assert.match(text("eval", { text: "wide" }), /\[16777217, 4\]/);
  text("define", { name: "narrow", kind: "value" });
  assert.match(text("replace", { at: "narrow", find: "□", text: "map([as float32(1.5)], as float64)" }), /narrow#\w+ : List Float64/);
  text("define", { name: "counted", kind: "value" });
  assert.match(text("replace", { at: "counted", find: "□", text: "map(range(3), as float64)" }), /counted#\w+ : List Float64/);
});

// I551: a default written into a call that takes none,
// minimum(xs, else 0), was refused "nothing is named else 0 here".
test("a default in a call that takes none says where else goes (I551)", async () => {
  const { cpSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "wc");
  cpSync("examples/wc", dir, { recursive: true });
  text("open", { path: dir });
  text("define", { name: "least", kind: "value" });
  assert.match(call("replace", { at: "least", find: "□", text: "minimum([3, 1], else 0)" }).text, /^minimum takes no default \(else 0\): else goes in first\(…, else …\), around a call that may have no answer/m);
  assert.match(text("replace", { at: "least", find: "□", text: "first(one of([3, 1]), else 0)" }), /least#\w+ = first\(/);
});

// I552: a library definition's pin dropped an effect's own arguments, so
// `with state`'s action was any State and a state that started [] stayed
// a List a (C then read its items as Float64s).
test("a pin keeps an effect's own arguments: with state's State s (I552)", async () => {
  const { cpSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "wc");
  cpSync("examples/wc", dir, { recursive: true });
  text("open", { path: dir });
  text("define", { name: "Log", kind: "effect", first: "log(x: Int) returns Unit" });
  text("define", { name: "walk", kind: "function", params: ["n"] });
  text("replace", { at: "walk", find: "□", text: "if n = 0 then 0 else { log(n); walk(n - 1) + n }" });
  text("define", { name: "logged", kind: "function", params: [] });
  assert.match(text("replace", { at: "logged", find: "□", text: "with state([], () => handle walk(4); log(x) → put state(append(get state(), [x])))" }), /logged#\w+ : \(\) -\[Diverge\]-> \(Int, List Int\)/);
  // A read of the state is the state's type (the Compiler lane's I581).
  text("define", { name: "misread", kind: "function", params: [] });
  assert.match(call("replace", { at: "misread", find: "□", text: 'with state(0, () => { y = get state() ++ "a"; 3 })' }).text, /with state needs Text here, and a number isn't one/);
});

// I553: an action's steps as a call's input, printed on lines after the
// input before them, `with state(\n  empty map,\n  tally(xs)\n
// length(xs)\n)`, didn't read back: only steps that start with a let did.
test("an action's steps on lines as a call's input read back (I553)", async () => {
  const { cpSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "wc");
  cpSync("examples/wc", dir, { recursive: true });
  text("open", { path: dir });
  text("define", { name: "tally", kind: "function", params: ["xs"] });
  text("replace", { at: "tally", find: "□", text: "match xs\n  nil → unit\n  cons(x, rest) → { change state((m) => put(m, x, first(value at(m, x), else 0) + 1)); tally(rest) }" });
  text("define", { name: "counter", kind: "function", params: ["xs"] });
  const printed = text("replace", { at: "counter", find: "□", text: "with state(empty map, () => { tally(xs); length(xs) })" });
  assert.match(printed, /‹empty map›,\n.*tally\(xs\)\n\+\s+length\(xs\)\n/);
  text("define", { name: "counter again", kind: "function", params: ["xs"] });
  assert.match(text("replace", { at: "counter again", find: "□", text: "with state(\n  empty map,\n  tally(xs)\n  length(xs)\n)" }), /‹counter again›#\w+ : \(List a\) -> \(Int, Map a b\)/);
});

// I554: `if … length(prog) … else match item at(prog, pc, pop)` read the
// text around the match first, where prog could be a List or a Text, and
// was refused with the internal "((nested match 1) => …)(□)"; and a case
// of the program's own named as a library function, `add` in
// `[push(5), add]`, was the library's add.
test("text around a match is read the one way the match settles; an own case shadows a library name (I554)", async () => {
  const { cpSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "wc");
  cpSync("examples/wc", dir, { recursive: true });
  text("open", { path: dir });
  text("define", { name: "Op", kind: "type", first: "push(n: Int)" });
  text("add_case", { at: "Op", case: "add" });
  text("add_case", { at: "Op", case: "dup" });
  text("define", { name: "run", kind: "function", params: ["prog", "pc", "st"] });
  assert.match(text("replace", { at: "run", find: "□", text: "if pc >= length(prog) then st else match item at(prog, pc, dup)\n  push(n) → run(prog, pc + 1, cons(n, st))\n  add → run(prog, pc + 1, cons(item at(st, 0, 0) + item at(st, 1, 0), drop(st, 2)))\n  dup → run(prog, pc + 1, cons(item at(st, 0, 0), st))" }), /run#\w+ : \(List Op, Int, List Int\) -\[Diverge\]-> List Int/);
  text("define", { name: "code", kind: "value" });
  assert.match(text("replace", { at: "code", find: "□", text: "[push(2), dup, add]" }), /code#\w+ : List Op/);
});

// I555: `(w) => uppercase(w)` made w uppercase's two inputs as one tuple
// (uppercase takes a Locale too), and the refusal far off at map said
// only "got ((Text, Locale)) -> Text"; a step's own name in "whichever …
// is meant" was its id; and `(w: Text) => …` was "nothing is named w".
test("a name given alone for several inputs is said where its tuple is refused; typed inputs are said (I555)", async () => {
  const { cpSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "wc");
  cpSync("examples/wc", dir, { recursive: true });
  text("open", { path: dir });
  text("define", { name: "shout", kind: "function", params: ["k"] });
  const refused = (body: string) => { try { text("replace", { at: "shout", find: "□", text: body }); return ""; } catch (e) { return String((e as Error).message); } };
  assert.match(refused('print(show(map(["ab"], (w) => uppercase(w))))'), /got \(\(Text, Locale\)\) -> Text; w is \(Text, Locale\) because uppercase\(w\) gives it for both of uppercase's inputs\. If w is one value, uppercase takes 2 inputs: uppercase\(w, …\)/);
  const local = refused('{ f = (w) => uppercase(w); print(f("ab")) }');
  assert.match(local, /because uppercase\(w\) gives it/);
  assert.doesNotMatch(local, /whichever [a-z0-9]{20,} is meant/);
  assert.match(refused('print(show(map(["ab"], (w: Text) => uppercase(w))))'), /a function's inputs are written without types: \(w\) => uppercase\(w\)/);
  assert.match(text("replace", { at: "shout", find: "□", text: 'print(show(map(["ab"], (w) => uppercase(w, locale("en")))))' }), /shout#\w+ : \(a\) -\[Console\]-> Unit/);
});

// I556: `log ++ [show(e.at) ++ e.name]` in an event queue's step led with
// "nothing fits whichever name, less than, event, add, show or subtract
// is meant", the cause, ++ between lists, last as "or 1 more".
test("++ between lists leads among other readings' reasons (I556)", async () => {
  const { cpSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "wc");
  cpSync("examples/wc", dir, { recursive: true });
  text("open", { path: dir });
  text("define", { name: "Event", kind: "type", first: "event(at: Int, name: Text)" });
  text("define", { name: "insert", kind: "function", params: ["e", "q"] });
  text("replace", { at: "insert", find: "□", text: "match q\n  nil → [e]\n  cons(x, rest) → if e.at < x.at then cons(e, q) else cons(x, insert(e, rest))" });
  text("define", { name: "run", kind: "function", params: ["q", "log", "n"] });
  const body = (join: string) => `if n = 0 then log else match q\n  nil → log\n  cons(e, rest) → run(if e.name = "tick" and e.at < 20 then insert(event(e.at + 7, "tick"), rest) else rest, ${join}, n - 1)`;
  assert.throws(() => text("replace", { at: "run", find: "□", text: body("log ++ [show(e.at) ++ e.name]") }), /replace: \+\+ joins texts, and this is a List Text: two lists join with append\(a, b\)\n/);
  assert.match(text("replace", { at: "run", find: "□", text: body("append(log, [show(e.at) ++ e.name])") }), /\+\s+run#\w+ : \(List Event, List Text, a\) -\[Diverge\]-> List Text/);
});

// I557: a field no row names or tests inside a nested pattern was named
// fresh, `cons(cons(x, _), rest)` read back as `cons(cons(x, rest 2), rest)`
// (a round trip of a transpose probe found it); it is _ as written.
test("a field nobody names in a nested pattern stays _ (I557)", async () => {
  const { cpSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "wc");
  cpSync("examples/wc", dir, { recursive: true });
  text("open", { path: dir });
  text("define", { name: "heads", kind: "function", params: ["rows"] });
  const printed = text("replace", { at: "heads", find: "□", text: "match rows\n  nil → nil\n  cons(nil, rest) → heads(rest)\n  cons(cons(x, _), rest) → cons(x, heads(rest))" });
  assert.match(printed, /cons\(cons\(x#\w+, _#\w+\), rest#\w+\) → cons\(x, heads\(rest\)\)/);
  assert.doesNotMatch(printed, /rest 2/);
  text("define", { name: "tails", kind: "function", params: ["rows"] });
  assert.match(text("replace", { at: "tails", find: "□", text: "match rows\n  nil → nil\n  cons(nil, rest) → tails(rest)\n  cons(cons(_, t), rest) → cons(t, tails(rest))" }), /cons\(cons\(_#\w+, t#\w+\), rest#\w+\) → cons\(t, tails\(rest\)\)/);
});

// I558: with g(a, b) = a + b, `show(g(1))` ran as g(1, 1): one value given
// for several inputs (L128) took the 1 as the tuple (1, 1), since a tuple
// of numbers is a Number. And f0(1) inside f0(xs, t) was "expected (a) ->
// b, got (a, b) -> c". Both now say the count.
test("a number given alone for several inputs, and a recursive call given too few, say the count (I558)", async () => {
  const { cpSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "wc");
  cpSync("examples/wc", dir, { recursive: true });
  text("open", { path: dir });
  text("define", { name: "g", kind: "function", params: ["a", "b"] });
  text("replace", { at: "g", find: "□", text: "a + b" });
  text("define", { name: "h", kind: "function", params: ["k"] });
  const said = (at: string, body: string) => { try { return text("replace", { at, find: "□", text: body }); } catch (e) { return String((e as Error).message); } };
  assert.match(said("h", "show(g(1))"), /\bg takes 2 inputs, given 1$/m);
  text("define", { name: "f0", kind: "function", params: ["xs", "t"] });
  assert.match(said("f0", "if t = 0 then xs else f0(1)"), /\bf0 takes 2 inputs, given 1$/m);
  text("define", { name: "p2", kind: "function", params: ["k"] });
  assert.match(text("replace", { at: "p2", find: "□", text: "{ p = (1, 2); g(p) }" }), /p2#\w+ : \(a\) -> b where b is a Number/);
});

// I559: inside a block of steps, `{ c = 3; max(2, c) }` led with "{ isn't
// Ters: a set is as set([1, 2])…", hiding "no function named max"; and
// `item([1], 0) otherwise 0` was "no case named item".
test("the braces hint is for items, not steps; otherwise after a value is said (I559)", async () => {
  const { cpSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "wc");
  cpSync("examples/wc", dir, { recursive: true });
  text("open", { path: dir });
  text("define", { name: "f", kind: "function", params: ["k"] });
  const said = (body: string) => { try { return text("replace", { at: "f", find: "□", text: body }); } catch (e) { return String((e as Error).message); } };
  assert.match(said("print(show({ c = 3; max(2, c) }))"), /no function named max: the larger of two is larger\(2, c\)/);
  assert.match(said("print(show({1, 2}))"), /\{ isn't Ters: a set is as set\(\[1, 2\]\)/);
  assert.match(said('print(show({"a": 1}))'), /\{ isn't Ters: a set is/);
  assert.match(said("{ x = item([1], 0) otherwise 0; x }"), /otherwise after a value isn't read: it starts a match's last case, and a default where there may be no answer is first\(x, else 0\)/);
});

// I560: a newcomer's `return 1`, `x += 1`, `if … then …` with no else and
// `1 to 3` were "nothing is named return 1 here", "isn't read as a whole",
// "nothing is named if k here" and "“to” isn't read".
test("return, +=, an if with no else and 1 to 3 say the Ters form (I560)", async () => {
  const { cpSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "wc");
  cpSync("examples/wc", dir, { recursive: true });
  text("open", { path: dir });
  text("define", { name: "f", kind: "function", params: ["k"] });
  const said = (body: string) => { try { return text("replace", { at: "f", find: "□", text: body }); } catch (e) { return String((e as Error).message); } };
  assert.match(said("return 1"), /Ters has no return: a definition's body is its value/);
  assert.match(said("{ x = 1; x += 1; x }"), /\+= isn't Ters: a name is given once: the next value is a new step, as in y = x \+ 1/);
  assert.match(said('if k > 1 then print("a")'), /an if needs an else, as in if x > 1 then a else b/);
  assert.match(said("print(show(1 to 3))"), /1 to 3 isn't Ters: the Ints from 1 to 3 are range from\(1, 4\), the end left out/);
  assert.match(said('if k > 1 then print("a") else unit'), /\+\s+f#\w+ : \(a\) -\[Console/);
});

// I561: a list comprehension (an f-string is I549's), def or var before a name, a
// while or for loop and switch were "nothing is named x here", "“"a”
// isn't read", "no function named def f" and "nothing is named while true
// here".
test("comprehensions, f-strings, def and var, loops and switch say the Ters form (I561)", async () => {
  const { cpSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "wc");
  cpSync("examples/wc", dir, { recursive: true });
  text("open", { path: dir });
  text("define", { name: "f", kind: "function", params: ["k"] });
  const said = (body: string) => { try { return text("replace", { at: "f", find: "□", text: body }); } catch (e) { return String((e as Error).message); } };
  assert.match(said("print(show([x * 2 for x in [1, 2]]))"), /a list made from another is map\(xs, \(x\) => …\)/);
  assert.match(said('print(f"a {k}")'), /f"…" isn't Ters: a text with a value in it is "n = " \+\+ show\(n\)/);
  assert.match(said("def g(x) = x"), /a definition is named f\(x\) = x \+ 1, and a step y = 1; y \+ 1, with no word before it/);
  assert.match(said("var x = 1"), /with no word before it/);
  assert.match(said("for x in [1, 2]: print(x)"), /Ters has no loops: a function calls itself, or map, keep or for each goes over a list/);
  assert.match(said("print(show(while true))"), /Ters has no loops/);
  assert.match(said("print(show(switch k))"), /a choice among values is a match/);
  assert.match(said('for each([1, 2], (x) => print(show(x)))'), /\+\s+f#\w+ : \(a\) -\[Console\]-> Unit/);
});

// I562: `map(inorder(t), show)` with a List Int from a definition was
// refused "map needs (Int) -> a here, got (Float64) -> Text": show alone
// was one of its meanings, not read as a call (I571 did that only for
// library definitions, not builtins).
test("a builtin with several meanings named alone is chosen as a call's is (I562)", async () => {
  const { cpSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "wc");
  cpSync("examples/wc", dir, { recursive: true });
  text("open", { path: dir });
  text("define", { name: "ints", kind: "function", params: ["k"] });
  text("replace", { at: "ints", find: "□", text: '[length(characters("ab"))]' });
  text("define", { name: "g", kind: "function", params: ["k"] });
  const printed = text("replace", { at: "g", find: "□", text: 'print(join all(map(ints(1), show), " "))' });
  assert.match(printed, /\+\s+g#\w+ : \(a\) -\[Console\]-> Unit/);
  assert.match(printed, /map\(ints\(1\), show\)/);
});

// I563: a grid probe's `if r < 0 or r >= length(g) then … else first(item
// at(g, r), else "")` was said only as "comes before needs Text here, and
// a number isn't one" (one reading in four: < as Text's), where most
// readings said item at takes 3 inputs; and item at([1, 2], 0) was "item
// at needs Array a here, got List a" with no word of the List's own.
// I740: the List's item at given 2 inputs leads alone, whichever reading.
test("a count most readings stop at is said; a List's item at is named (I563)", async () => {
  const { cpSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "wc");
  cpSync("examples/wc", dir, { recursive: true });
  text("open", { path: dir });
  text("define", { name: "cell", kind: "function", params: ["g", "r", "c"] });
  const said = (body: string) => { try { return text("replace", { at: "cell", find: "□", text: body }); } catch (e) { return String((e as Error).message); } };
  assert.match(said('if r < 0 or r >= length(g) then "#" else first(item at(g, r), else "")'), /: item at takes 3 inputs, given 2 \(a List's item at takes what it gives past the end too, as in item at\(xs, i, stand-in\)\)\n/);
  assert.match(said("print(show(item at([1, 2], 0)))"), /item at with two inputs is an Array's: a List's item at takes what it gives past the end too/);
  assert.match(said('if r < 0 or r >= length(g) then "#" else item at(g, r, "")'), /\+\s+cell#\w+ : \(List Text, Int, a\) -> Text/);
});

// I564: a flood-fill probe's `nil → length(seen)` before `cons(p, rest) →
// fill(…, cons(p, seen))` was refused, "length(seen) reads as a List or as
// a Text: … whose type nothing settles yet": the cases were read in the
// order written, and only the later case settles seen.
test("a case read before the case that settles its value is read after it (I564)", async () => {
  const { cpSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "wc");
  cpSync("examples/wc", dir, { recursive: true });
  text("open", { path: dir });
  text("define", { name: "k", kind: "function", params: ["seen", "todo"] });
  const printed = text("replace", { at: "k", find: "□", text: "match todo\n  nil → length(seen)\n  cons(p, rest) → k(cons(p, seen), rest)" });
  assert.match(printed, /\+\s+k#\w+ : \(List a, List a\) -> Int/);
  assert.match(printed, /nil → length\(seen\)/);
});

// I565: a merge-sort probe's take(xs, length(xs) / 2) said only "take
// needs Int here, got Rational"; a / b of Ints is an exact fraction.
test("an Int needed where a / b gave a fraction names quotient (I565)", async () => {
  const { cpSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "wc");
  cpSync("examples/wc", dir, { recursive: true });
  text("open", { path: dir });
  text("define", { name: "half", kind: "function", params: ["xs"] });
  const said = (body: string) => { try { return text("replace", { at: "half", find: "□", text: body }); } catch (e) { return String((e as Error).message); } };
  assert.match(said("take(xs, length(xs) / 2)"), /take needs Int here, got Rational \(a \/ b of Ints is an exact fraction: the whole one is quotient\(a, b\)/);
  assert.match(said("take(xs, quotient(length(xs), 2))"), /\+\s+half#\w+ : \(List a\) -> List a/);
});

// I566: a word-tally probe's length(words("a b")) was told only "length
// needs List a or Text here, got Html" (words is the html module's), and
// get(m, k) and size(m) named only a List's item at and length.
test("words named as html's, get and size name a Map's too (I566)", async () => {
  const { cpSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "wc");
  cpSync("examples/wc", dir, { recursive: true });
  text("open", { path: dir });
  text("define", { name: "tally", kind: "function", params: ["t"] });
  const said = (body: string) => { try { return text("replace", { at: "tally", find: "□", text: body }); } catch (e) { return String((e as Error).message); } };
  assert.match(said("length(words(t))"), /got Html \(words is the html module's text for a page: a text's words are split\(t, " "\)\)/);
  assert.match(said("get(t, 0)"), /no function named get; did you mean item at, value at/);
  assert.match(said("size(t)"), /no function named size; did you mean length, map size/);
  assert.match(said('length(split(t, " "))'), /\+\s+tally#\w+ : \(Text\) -> Int/);
});

// I567: Haskell's `print(…) where a = …` was "no case named print:
// “(a.name” isn't read".
test("a where after a value names a step (I567)", async () => {
  const { cpSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "wc");
  cpSync("examples/wc", dir, { recursive: true });
  text("open", { path: dir });
  text("define", { name: "shown", kind: "function", params: ["k"] });
  const said = (body: string) => { try { return text("replace", { at: "shown", find: "□", text: body }); } catch (e) { return String((e as Error).message); } };
  assert.match(said("show(a + 1) where a = 1"), /a where after a value isn't read: a step comes first and the value after it, as in a = 1; a \+ 1/);
  assert.match(said("first(value of(first where([1], (x) => x = k)), else 0)"), /\+\s+shown#\w+ : \(a\) -> a where a is a Number/);
});

// I568: a capitalizing probe's take text(w, 1) was told "a function's
// inputs go in parentheses, as in take(text(w, 1))", and take takes two.
test("a name and its input side by side only for a function of one input (I568)", async () => {
  const { cpSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "wc");
  cpSync("examples/wc", dir, { recursive: true });
  text("open", { path: dir });
  text("define", { name: "cap", kind: "function", params: ["w"] });
  const said = (body: string) => { try { return text("replace", { at: "cap", find: "□", text: body }); } catch (e) { return String((e as Error).message); } };
  assert.match(said("take text(w, 1)"), /there's no function named take text; did you mean slice/);
  assert.match(said("length characters(w)"), /a function's inputs go in parentheses, as in length\(characters\(w\)\)/);
});

// I569: newcomer words: uppercase(w, english) said only that nothing is
// named english, int("3") that int is a Representation, and
// w.toUpperCase() was told toUpperCase(w).
test("a language named as a Locale, int as read whole number, toUpperCase as uppercase (I569)", async () => {
  const { cpSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "wc");
  cpSync("examples/wc", dir, { recursive: true });
  text("open", { path: dir });
  text("define", { name: "shout", kind: "function", params: ["w"] });
  const said = (body: string) => { try { return text("replace", { at: "shout", find: "□", text: body }); } catch (e) { return String((e as Error).message); } };
  assert.match(said("uppercase(w, english)"), /nothing is named english here: a language is a Locale, as in locale\("en"\)/);
  assert.match(said('int("3")'), /not a function: a text's number is read whole number\("3"\) or read number\("3\.5"\)/);
  assert.match(said("w.toUpperCase()"), /as in uppercase\(w\)/);
  assert.match(said('uppercase(w, locale("en"))'), /\+\s+shout#\w+ : \(Text\) -> Text/);
});

// I900: k.startsWith("a") was told startsWith(k, "a"), k.join(",") join(k,
// ","), and k.trim() trim(k), none of which Ters has.
test("a method's name told as Ters spells it, or said to be nothing's (I900)", async () => {
  const { cpSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "wc");
  cpSync("examples/wc", dir, { recursive: true });
  text("open", { path: dir });
  text("define", { name: "tidy", kind: "function", params: ["k"] });
  const said = (body: string) => { try { return text("replace", { at: "tidy", find: "□", text: body }); } catch (e) { return String((e as Error).message); } };
  assert.match(said('k.startsWith("a")'), /as in starts with\(k, "a"\)\s/);
  assert.match(said('k.join(",")'), /as in join all\(k, ","\)\s/);
  // (I1111: trim is now told the library has none.)
  assert.match(said("k.trim()"), /no function named k\.trim: the library has none that cuts the spaces off a text\s/);
  assert.match(said("float(k)"), /no function named float; did you mean as float64/);
});

// I901: 1.0e21 was stored as JS's "1e+21", and every runner stopped on it
// ("Cannot convert 1e+21 to a BigInt"); a whole number written with an
// exponent keeps its exact digits.
test("a whole number written with an exponent keeps its digits (I901)", async () => {
  const { cpSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "wc");
  cpSync("examples/wc", dir, { recursive: true });
  text("open", { path: dir });
  text("define", { name: "big", kind: "function", params: ["k"] });
  assert.match(text("replace", { at: "big", find: "□", text: "show(1.0e21 + 1)" }), /big#\w+\(k#\w+\) = show\(1000000000000000000000 \+ 1\)/);
  text("define", { name: "pointed", kind: "function", params: ["k"] });
  assert.match(text("replace", { at: "pointed", find: "□", text: "show(12345678901234567890123.0)" }), /show\(12345678901234567890123\)/);
  text("define", { name: "small", kind: "function", params: ["k"] });
  assert.match(text("replace", { at: "small", find: "□", text: "show(2.5e-3)" }), /show\(0\.0025\)/);
});

// I902: k.first() was told first(k), the default of a Choice; unique(k) and
// puts(k) named nothing near.
test("k.first() named item at, unique as set, puts print (I902)", async () => {
  const { cpSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "wc");
  cpSync("examples/wc", dir, { recursive: true });
  text("open", { path: dir });
  text("define", { name: "front", kind: "function", params: ["k"] });
  const said = (body: string) => { try { return text("replace", { at: "front", find: "□", text: body }); } catch (e) { return String((e as Error).message); } };
  assert.match(said("k.first()"), /the first item is item at\(k, 0, stand-in\)/);
  assert.match(said("unique(k)"), /no function named unique; did you mean as set/);
  assert.match(said("puts(k)"), /no function named puts; did you mean print/);
});

// I903: other languages' match braces, elif, try/catch, $, ?? and function(…)
// got readings that didn't say what Ters writes instead.
test("other languages' match, elif, try, $, ?? and function are told Ters's (I903)", async () => {
  const { cpSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "wc");
  cpSync("examples/wc", dir, { recursive: true });
  text("open", { path: dir });
  text("define", { name: "elsewise", kind: "function", params: ["k"] });
  const said = (body: string) => { try { return text("replace", { at: "elsewise", find: "□", text: body }); } catch (e) { return String((e as Error).message); } };
  assert.match(said("match k { 1 => 2, _ => 3 }"), /a match is written match x, then each case on a line below it/);
  assert.match(said("if k then 1 elif k then 2 else 3"), /elif isn't Ters: write else if/);
  assert.match(said("try k catch 0"), /Ters has no exceptions: abort\(reason\)/);
  assert.match(said("show $ k"), /\$ isn't Ters: call the function on it/);
  assert.match(said("k ?? 0"), /first\(x, else 0\)/);
  assert.match(said("function(x) { x }"), /a function is \(x\) => x \+ 1/);
});

// I904: hints wrote a bare x => back (k.map(x => x * 2) was told
// map(k, x => x * 2), which isn't read), k.append(1) was told append(k, 1),
// max(k, 1) maximum, which takes a list, and string(k) strong.
test("hints write what Ters reads: (x) =>, append(k, [1]), larger, show (I904)", async () => {
  const { cpSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "wc");
  cpSync("examples/wc", dir, { recursive: true });
  text("open", { path: dir });
  text("define", { name: "hinted", kind: "function", params: ["k"] });
  const said = (body: string) => { try { return text("replace", { at: "hinted", find: "□", text: body }); } catch (e) { return String((e as Error).message); } };
  assert.match(said("k.map(x => x * 2)"), /as in map\(k, \(x\) => x \* 2\)/);
  assert.match(said("k.filter(x => x > 1).map(y => y)"), /as in map\(keep\(k, \(x\) => x > 1\), \(y\) => y\)/);
  assert.match(said("k.append(1)"), /as in append\(k, \[1\]\)/);
  assert.match(said("max(k, 1)"), /the larger of two is larger\(k, 1\); maximum\(xs\) is a list's/);
  assert.match(said("Math.min(k, 1)"), /Ters's is smaller\(k, 1\)/);
  assert.match(said("string(k)"), /did you mean show/);
});

// I905: k !== 1 was told == isn't Ters; k.isdigit() isdigit(k) and k.at(1)
// at(k, 1) "did you mean Nat"; round(k, 2) only that round takes 1 input;
// k.unwrap() and k.getOrElse(0) a function nothing is named.
test("!==, isdigit, at, round to places and unwrap are told Ters's (I905)", async () => {
  const { cpSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "wc");
  cpSync("examples/wc", dir, { recursive: true });
  text("open", { path: dir });
  text("define", { name: "elsenamed", kind: "function", params: ["k"] });
  const said = (body: string) => { try { return text("replace", { at: "elsenamed", find: "□", text: body }); } catch (e) { return String((e as Error).message); } };
  assert.match(said("k !== 1"), /!== isn't Ters: not equal is ≠/);
  assert.match(said("k.isdigit()"), /as in is digit\(k\)/);
  assert.match(said('k.startswith("a")'), /as in starts with\(k, "a"\)/);
  assert.match(said("k.at(1)"), /as in item at\(k, 1\)/);
  assert.match(said("round(k, 2)"), /round takes 1 input, given 2; show decimals\(x, 2\)/);
  assert.match(said("k.getOrElse(0)"), /first\(value of\(k\), else 0\) gives a default/);
});

// I906: ord, chr and String.fromCharCode named nothing Ters has, and
// k.charAt(1) / k.charCodeAt(0) were told charAt(k, 1), which nothing is named.
test("ord, chr, charAt and charCodeAt are told Ters's (I906)", async () => {
  const { cpSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "wc");
  cpSync("examples/wc", dir, { recursive: true });
  text("open", { path: dir });
  text("define", { name: "coded", kind: "function", params: ["k"] });
  const said = (body: string) => { try { return text("replace", { at: "coded", find: "□", text: body }); } catch (e) { return String((e as Error).message); } };
  assert.match(said("ord(k)"), /did you mean character code/);
  assert.match(said("chr(k)"), /did you mean character\?/);
  assert.match(said("String.fromCharCode(k)"), /Ters's is character\(k\)/);
  assert.match(said("k.charAt(i)"), /a text's character is slice\(k, i, i \+ 1\)/);
  assert.match(said("k.charCodeAt(0)"), /a character's number is character code\(slice\(k, 0, 1\)\)/);
  assert.match(said("k.chars()"), /as in characters\(k\)/);
});

// I908: `[] → …` beside `cons(w, rest) → …` was refused "with list
// patterns, the other cases are otherwise"; [] there is nil.
test("[] beside a cons case reads as nil (I908)", async () => {
  const { cpSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "wc");
  cpSync("examples/wc", dir, { recursive: true });
  text("open", { path: dir });
  text("define", { name: "counted", kind: "function", params: ["ws"] });
  const out = text("replace", { at: "counted", find: "□", text: "match ws\n  [] → 0\n  cons(w, rest) → 1 + counted(rest)" });
  assert.match(out, /nil → 0/);
  assert.match(out, /cons\(w#\w+, rest#\w+\) → 1 \+ counted/);
});

// I912: `cons(k, rest) → …` beside `[k] → …` was refused "with list
// patterns, the other cases are otherwise"; it is the list pattern
// `[k, ..rest]`.
test("a cons case beside list patterns reads as [k, ..rest] (I912)", async () => {
  const { cpSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "wc");
  cpSync("examples/wc", dir, { recursive: true });
  text("open", { path: dir });
  text("define", { name: "digits", kind: "function", params: ["ks"] });
  const out = text("replace", { at: "digits", find: "□", text: "match ks\n  [] → 0\n  [k] → k\n  cons(k, rest) → k * 10 + digits(rest)" });
  assert.match(out, /digits#\w+ : \(List \w+\) -> \w+/);
  assert.match(text("eval", { text: "digits([1, 2, 3])" }), /^= 33 /);
});

// I913: `other → other` after a type's cases, and a misspelled case, were
// refused "no data type has the cases add, mul, other".
test("a case no type has beside another type's cases names the type and the case (I913)", async () => {
  const { cpSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "wc");
  cpSync("examples/wc", dir, { recursive: true });
  text("open", { path: dir });
  text("define", { name: "Expr", kind: "type", first: "lit(n: Int)" });
  text("add_case", { at: "Expr", case: "plus(a: Expr, b: Expr)" });
  text("define", { name: "simp", kind: "function", params: ["e"] });
  const refused = (body: string) => { try { text("replace", { at: "simp", find: "□", text: body }); return ""; } catch (e) { return String((e as Error).message); } };
  assert.match(refused("match e\n  plus(a, b) → lit(0)\n  other → other"), /Expr has no case other: the cases not written are otherwise → …, which can use e/);
  assert.match(refused("match e\n  lit(n) → 1\n  plas(a, b) → 2"), /Expr has no case plas(?!:)/);
});

// I911: `clean(t) = lowercase(t)` makes t lowercase's two inputs as one
// tuple; definitions are read one at a time, so main's refusal at map,
// "got ((Text, Locale)) -> Text", didn't say why: I555's reason was said
// only inside clean itself.
test("a definition's input given alone for several inputs is said where its tuple is refused elsewhere (I911)", async () => {
  const { cpSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "wc");
  cpSync("examples/wc", dir, { recursive: true });
  text("open", { path: dir });
  text("define", { name: "clean", kind: "function", params: ["t"] });
  text("replace", { at: "clean", find: "□", text: "lowercase(t)" });
  text("define", { name: "shout", kind: "function", params: ["k"] });
  const refused = (body: string) => { try { text("replace", { at: "shout", find: "□", text: body }); return ""; } catch (e) { return String((e as Error).message); } };
  assert.match(refused('print(join all(map(["Ab"], (w) => clean(w)), " "))'), /got \(\(Text, Locale\)\) -> Text; clean's t is \(Text, Locale\) because lowercase\(t\) gives it for both of lowercase's inputs\. If t is one value, lowercase takes 2 inputs: lowercase\(t, …\)/);
});

// I916: a divide's Choice at an open number type is added where a
// definition leaves the type to its default (I415), but only in one with
// no type variables: `say(k) = print(show(half(0)))`, k's type its own,
// passed the check and then had no answer.
test("a generic function's open-number divide keeps its Choice (I916)", async () => {
  const { cpSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "wc");
  cpSync("examples/wc", dir, { recursive: true });
  text("open", { path: dir });
  text("define", { name: "half", kind: "function", params: ["n"] });
  text("replace", { at: "half", find: "□", text: "10 / n" });
  text("define", { name: "say", kind: "function", params: ["k"] });
  assert.match(call("replace", { at: "say", find: "□", text: "print(show(half(0)))" }).text, /say does Console while a Choice is open/);
  assert.match(text("replace", { at: "say", find: "□", text: "print(show(first(half(0), else 0)))" }), /say#\w+ : \(a\) -\[Console\]-> Unit/);
});

// I917: a handler's case refused for its own reason, `ask(p) → one of([1,
// 2])` (an answer must be one value), was refused "a handler's normal
// finish is a function written in place": the text reader fills the cases
// before `done(v) → …`, and the check took the finish not written yet for
// one that isn't a function.
test("a handler's case is refused for its own reason before its done is filled (I917)", async () => {
  const { cpSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "wc");
  cpSync("examples/wc", dir, { recursive: true });
  text("open", { path: dir });
  text("define", { name: "Ask", kind: "effect", params: [], first: "ask(p: Text) returns Int" });
  text("define", { name: "prog", kind: "function", params: [] });
  text("replace", { at: "prog", find: "□", text: 'ask("x") + 1' });
  text("define", { name: "run", kind: "function", params: ["k"] });
  const why = call("replace", { at: "run", find: "□", text: "handle prog(); ask(p) → one of([1, 2]); done(v) → v" }).text;
  assert.match(why, /the answer to ask must be one value/);
  assert.doesNotMatch(why, /normal finish/);
  assert.match(text("replace", { at: "run", find: "□", text: "handle prog(); ask(p) → k; done(v) → v * 10" }), /run#\w+ : \(Int\) -> Int/);
});

// I918: the signs took 5e-324 · 0.2 for not 0, as a product of numbers
// that aren't, so the divide by it had no Choice; at run time the product
// underflows to 0, and first(…, else 3.0) gave 3 in the evaluator but
// stopped "x / 0 has no answer" in compiled code. Two numbers written are
// multiplied by the signs now.
test("a product of two numbers written that underflows to 0 leaves the divide by it a Choice (I918)", async () => {
  const { cpSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "wc");
  cpSync("examples/wc", dir, { recursive: true });
  text("open", { path: dir });
  text("define", { name: "tiny", kind: "function", params: ["k"] });
  assert.match(call("replace", { at: "tiny", find: "□", text: "print(show(1.0 / (5e-324 * 0.2)))" }).text, /tiny does Console while a Choice is open/);
  assert.match(text("replace", { at: "tiny", find: "□", text: "print(show(1.0 / (2.0 * 0.5)))" }), /tiny#\w+ : \(a\) -\[Console\]-> Unit/);
});

// I919: steps in parentheses ending in a match with its cases on the
// lines after, `add(a, b) → (sa = second(a); match sa` with `)` closing it,
// weren't read: the steps split only a `{ … }` block, and the `)` back at
// the cases' indent was read as a case of its own.
test("steps in parentheses ending in a match with cases on lines read, the bracket closing on its own line (I919)", async () => {
  const { cpSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "wc");
  cpSync("examples/wc", dir, { recursive: true });
  text("open", { path: dir });
  text("define", { name: "pick", kind: "function", params: ["xs"] });
  const out = text("replace", { at: "pick", find: "□", text: "match xs\n  [a, b] → (s = a + b; match s\n    0 → 100\n    otherwise → s\n  )\n  otherwise → { n = length(xs); match n\n    0 → -1\n    otherwise → n }" });
  assert.match(out, /pick#\w+ : \(List \w+\) -> \w+/);
  assert.match(text("eval", { text: "[pick([1, -1]), pick([2, 3]), pick([]), pick([4, 5, 6])]" }), /^= \[100, 5, -1, 3\] /);
});

// I920: `[h, go(t)]` written for cons(h, go(t)) was refused "expected
// (List a) -> a, got (List a) -> List a", an occurs check said as a
// mismatch; it now names the list holding itself and cons.
test("a recursive call written as a list's item is said to make a list holding itself (I920)", async () => {
  const { cpSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "wc");
  cpSync("examples/wc", dir, { recursive: true });
  text("open", { path: dir });
  text("define", { name: "go", kind: "function", params: ["xs"] });
  const why = call("replace", { at: "go", find: "□", text: "match xs\n  [] → []\n  [h, ..t] → [h, go(t)]" }).text;
  assert.match(why, /go's answer would be a list holding itself: \[x, go\(…\)\] holds go's whole list as one item, where cons\(x, go\(…\)\) puts x in front of it/);
  assert.match(text("replace", { at: "go", find: "□", text: "match xs\n  [] → []\n  [h, ..t] → cons(h, go(t))" }), /go#\w+ : \(List \w+\) -> List \w+/);
});

// I921: a definition named without its inputs where a value goes, `"x" ++
// q` for "x" ++ q(n - 1), was refused "expected Text, got (a) -> Text".
test("a definition named without its inputs where a value goes is told to take them (I921)", async () => {
  const { cpSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "wc");
  cpSync("examples/wc", dir, { recursive: true });
  text("open", { path: dir });
  text("define", { name: "q", kind: "function", params: ["n"] });
  assert.match(call("replace", { at: "q", find: "□", text: 'if n = 0 then "" else "x" ++ q' }).text, /q is a function of 1 input, used here as Text: give it its inputs, q\(…\)/);
  assert.match(text("replace", { at: "q", find: "□", text: 'if n = 0 then "" else "x" ++ q(n - 1)' }), /q#\w+ : \(\w+\) -\[Diverge\]-> Text/);
  // Handed over as a value where a function goes, it is fine.
  text("define", { name: "qs", kind: "function", params: ["ns"] });
  assert.match(text("replace", { at: "qs", find: "□", text: "map(ns, q)" }), /qs#\w+ : \(List \w+\) -\[Diverge\]-> List Text/);
});

// I922: a function given itself, f(f), was refused "f is a, not a function";
// a def handed as a value inside itself, f(ap), said to give ap its inputs.
test("a function given itself is told its type would hold itself (I922)", async () => {
  const { cpSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "wc");
  cpSync("examples/wc", dir, { recursive: true });
  text("open", { path: dir });
  text("define", { name: "loop", kind: "function", params: ["f"] });
  assert.match(call("replace", { at: "loop", find: "□", text: "f(f)" }).text, /f is given itself here, so its input would have its own type, a type that holds itself/);
  text("define", { name: "ap", kind: "function", params: ["f"] });
  assert.match(call("replace", { at: "ap", find: "□", text: "f(ap)" }).text, /ap is given as a value inside its own definition here, so its type would hold itself/);
  assert.match(text("replace", { at: "ap", find: "□", text: "f(1)" }), /ap#\w+ : /);
});

// I923: a run that reaches a hole, here a match read without one of its
// type's cases, printed the evaluator's stack; it now says which case.
test("a run stopping at a match's missing case names it (I923)", async () => {
  const { spawnSync } = await import("node:child_process");
  const { mkdirSync, mkdtempSync, writeFileSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "p");
  mkdirSync(dir);
  writeFileSync(join(dir, "code.json"), JSON.stringify({ nodes: {}, defs: [] }) + "\n");
  writeFileSync(join(dir, "names.default.json"), "{}\n");
  text("open", { path: dir });
  text("define", { name: "got", kind: "function", params: ["o"] });
  text("replace", { at: "got", find: "□", text: "match o\n  some(v) → v" });
  text("define", { name: "main", kind: "function", params: [] });
  text("replace", { at: "main", find: "□", text: "print(show(got(none)))" });
  const r = spawnSync(process.execPath, [join(import.meta.dirname, "../cli/ters.ts"), "run", dir, "--evaluator"], { encoding: "utf8" });
  assert.equal(r.stderr.trim(), "ters: the program reached a hole: got's match has no case for none yet. Write that case, or an otherwise case for the rest");
  assert.equal(r.status, 1);
});

// I924: a definition given a value with a number written where its type
// has something else, w(put(empty map, 1, 5)) for a map keyed by Text,
// was refused "w works only on a Number".
test("a number written where a definition's input has something else is said so (I924)", async () => {
  const { cpSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "wc");
  cpSync("examples/wc", dir, { recursive: true });
  text("open", { path: dir });
  text("define", { name: "w", kind: "function", params: ["t"] });
  text("replace", { at: "w", find: "□", text: 'first(value at(t, "k"), else 0)' });
  text("define", { name: "ws", kind: "function", params: [] });
  assert.match(call("replace", { at: "ws", find: "□", text: "w(put(empty map, 1, 5))" }).text, /w needs Map Text \w+ here, and this has a number where that type has something else/);
  text("define", { name: "jn", kind: "function", params: ["xs"] });
  text("replace", { at: "jn", find: "□", text: 'join all(xs, ",")' });
  text("define", { name: "js", kind: "function", params: [] });
  assert.match(call("replace", { at: "js", find: "□", text: "jn([1, 2])" }).text, /jn needs List Text here, and this has a number where that type has something else/);
});

// I925: a generic definition whose divide is inside its own first,
// ga(x) = first(-2 / x, else x), gave its callers the divide's Choice at
// Float64 (the op's effect was kept for the row its search's thunk ends
// in, the caller's), so `ters check` refused print(show(ga(as float64(0)))).
test("a generic definition's own first keeps its divide's Choice at Float64 (I925)", async () => {
  const { spawnSync } = await import("node:child_process");
  const { mkdirSync, mkdtempSync, writeFileSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const checked = (ga: string) => {
    const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "p");
    mkdirSync(dir);
    writeFileSync(join(dir, "code.json"), JSON.stringify({ nodes: {}, defs: [] }) + "\n");
    writeFileSync(join(dir, "names.default.json"), "{}\n");
    text("open", { path: dir });
    text("define", { name: "ga", kind: "function", params: ["x"] });
    text("replace", { at: "ga", find: "□", text: ga });
    text("define", { name: "main", kind: "function", params: [] });
    const said = call("replace", { at: "main", find: "□", text: 'print(join all([show(ga(-1)), show(ga(3/3)), show(ga(as float64(0)))], " "))' }).text;
    return { said, r: spawnSync(process.execPath, [join(import.meta.dirname, "../cli/ters.ts"), "check", dir], { encoding: "utf8" }) };
  };
  const { r } = checked("first(-2 / x, else x)");
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /ga : \(a\) -> a\nmain : \(\) -\[Console\]-> Unit/);
  // Outside the first it is still the caller's to handle.
  assert.match(checked("first(-2 / x, else x) + 1 / x").said, /while a Choice is open/);
});

// I926: square root(as float64(16)) was refused "square root needs
// Algebraic here, got Float64", with nothing to say a Float64's is sqrt.
test("square root given a Float64 points to sqrt (I926)", async () => {
  const { cpSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "wc");
  cpSync("examples/wc", dir, { recursive: true });
  text("open", { path: dir });
  text("define", { name: "r", kind: "function", params: [] });
  assert.match(call("replace", { at: "r", find: "□", text: "first(square root(as float64(16)), else as float64(0))" }).text, /square root needs Algebraic here, got Float64: an Algebraic is exact, as square root gives; a Float64's square root is sqrt\(x\)/);
  assert.match(text("replace", { at: "r", find: "□", text: "first(sqrt(as float64(16)), else as float64(0))" }), /r#\w+ : \(\) -> Float64/);
});

// I928: a divide by the difference of two named numbers, (z − near) / (far
// − near) with near = 0.1 and far = 1000.0, was refused for an open Choice:
// a sum or difference of two numbers known where they're written now has
// its sign.
test("a divide by a difference of two named numbers needs no first (I928)", async () => {
  const { cpSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "wc");
  cpSync("examples/wc", dir, { recursive: true });
  text("open", { path: dir });
  text("define", { name: "near", kind: "value" });
  text("replace", { at: "near", find: "□", text: "0.1" });
  text("define", { name: "far", kind: "value" });
  text("replace", { at: "far", find: "□", text: "1000.0" });
  text("define", { name: "depth", kind: "function", params: ["z"] });
  text("replace", { at: "depth", find: "□", text: "(z - near) / (far - near)" });
  text("define", { name: "say", kind: "function", params: [] });
  assert.match(text("replace", { at: "say", find: "□", text: "print(show(depth(10.0)))" }), /say#\w+ : \(\) -\[Console\]-> Unit/);
  // Two that meet keep the Choice.
  text("define", { name: "same", kind: "function", params: ["z"] });
  assert.match(text("replace", { at: "same", find: "□", text: "z / (near - 0.1)" }), /same#\w+ : \(\w+\) -\[\w+'s Division\]-> \w+/);
});

// I929: an open Choice in m(x, y) = (l = sqrt(x * x + y * y); x / l) was
// said to come from sqrt, whose input there is a sum of squares and so has
// its answer: a call the sign rules answered isn't where it comes from.
test("an open Choice isn't blamed on a call the sign rules answered (I929)", async () => {
  const { cpSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "wc");
  cpSync("examples/wc", dir, { recursive: true });
  text("open", { path: dir });
  text("define", { name: "m", kind: "function", params: ["x", "y"] });
  text("replace", { at: "m", find: "□", text: "(l = sqrt(x * x + y * y); x / l)" });
  text("define", { name: "say", kind: "function", params: [] });
  const why = call("replace", { at: "say", find: "□", text: "print(show(m(0.0, 0.0)))" }).text;
  assert.match(why, /while a Choice is open/);
  assert.doesNotMatch(why, /sqrt may have no answer/);
});

// I930: an open Choice from a divide that waits for its number type was said
// only as the definition's: "k may have no answer". It names the divide.
test("an open Choice from a divide names the divide (I930)", async () => {
  const { cpSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "wc");
  cpSync("examples/wc", dir, { recursive: true });
  text("open", { path: dir });
  text("define", { name: "k", kind: "function", params: ["xs"] });
  text("replace", { at: "k", find: "□", text: "sum(xs) / length(xs)" });
  text("define", { name: "say", kind: "function", params: [] });
  const why = call("replace", { at: "say", find: "□", text: "print(show(k([1.0, 2.0])))" }).text;
  assert.match(why, /The Choice: a divide by length\(xs\) may have no answer, called through k$/);
});

// I931: first(maximum(xs), else 0.0) said only "first needs Extended a here,
// and a number isn't one"; it says what an Extended holds and to match it.
test("a number where an Extended goes is told to match the Extended (I931)", async () => {
  const { cpSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "wc");
  cpSync("examples/wc", dir, { recursive: true });
  text("open", { path: dir });
  text("define", { name: "say", kind: "function", params: [] });
  const why = call("replace", { at: "say", find: "□", text: "print(show(first(maximum([3.0, 9.0]), else 0.0)))" }).text;
  assert.match(why, /first needs Extended a here, and a number isn't one: an Extended is finite\(x\), minus infinity or plus infinity, as maximum and minimum give: match it to take x out/);
  const plus = call("replace", { at: "say", find: "□", text: "print(show(maximum([1.0, 2.0]) + 1.0))" }).text;
  assert.match(plus, /match it to take x out/);
});

// I932: `if a = b then 0.0 else a / (a - b)`, as the glider's ring crossing
// would be written without a first, kept its Choice: a test a = b didn't
// say a − b isn't 0 where it fails.
test("a divide by a − b where a = b failed needs no first (I932)", async () => {
  const { cpSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "wc");
  cpSync("examples/wc", dir, { recursive: true });
  text("open", { path: dir });
  text("define", { name: "cut", kind: "function", params: ["a", "b"] });
  text("replace", { at: "cut", find: "□", text: "if a * b > 0.0 or a = b then 0.0 else a / (b - a)" });
  text("define", { name: "say", kind: "function", params: [] });
  assert.match(text("replace", { at: "say", find: "□", text: "print(show(map([1.0, 2.0], (v) => cut(v, -1.0))))" }), /say#\w+ : \(\) -\[Console\]-> Unit/);
  // Where a = b holds, a − b is 0, and a test of something else says nothing.
  text("define", { name: "same", kind: "function", params: ["a", "b", "c"] });
  text("replace", { at: "same", find: "□", text: "if a = c then 0.0 else a / (a - b)" });
  text("define", { name: "tell", kind: "function", params: [] });
  assert.match(call("replace", { at: "tell", find: "□", text: "print(show(map([1.0, 2.0], (v) => same(v, 1.0, 3.0))))" }).text, /a divide by a - b may have no answer/);
});

// I933: l = sqrt(dot(a, a)), as the glider page's unit would be written
// without its first, kept a Choice: dot's a.x · b.x was no square to the
// sign rules though dot was given a twice.
test("a definition given one value twice reads its products as squares (I933)", async () => {
  const { cpSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "wc");
  cpSync("examples/wc", dir, { recursive: true });
  text("open", { path: dir });
  text("define", { name: "sq", kind: "function", params: ["a", "b"] });
  text("replace", { at: "sq", find: "□", text: "a * b + 1.0 * 0.0" });
  text("define", { name: "r", kind: "function", params: ["x"] });
  assert.match(text("replace", { at: "r", find: "□", text: "sqrt(sq(x, x))" }), /r#\w+ : \(Float64\) -> Float64/);
  // Two values apart are no square.
  text("define", { name: "q", kind: "function", params: ["x", "y"] });
  assert.match(text("replace", { at: "q", find: "□", text: "sqrt(sq(x, y))" }), /q#\w+ : \(Float64, Float64\) -\[Choice\]-> Float64/);
});

// I934: `if a > b then 1.0 / (a - b) else 7.0` kept its Choice where its
// inputs aren't known: the test a > b said nothing of a − b.
test("a divide by a − b where a > b holds needs no first (I934)", async () => {
  const { cpSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "wc");
  cpSync("examples/wc", dir, { recursive: true });
  text("open", { path: dir });
  text("define", { name: "gap", kind: "function", params: ["a", "b"] });
  assert.match(text("replace", { at: "gap", find: "□", text: "if a > b then 1.0 / (a - b) else if b > a then 1.0 / (b - a) else 7.0" }), /gap#\w+ : \(a, a\) -\[a's Ordered\]-> a/);
  // a ≥ b leaves a − b possibly 0, and b − a is below 0 where a > b: no answer for 0.
  text("define", { name: "near", kind: "function", params: ["a", "b"] });
  assert.match(text("replace", { at: "near", find: "□", text: "if a >= b then 1.0 / (a - b) else 7.0" }), /near#\w+ : [^\n]*a's Division/);
});

// I936: `if length(xs) > 0 then sum(xs) / length(xs) else 0`, and the same
// average after `xs = []` or a match's [] arm, kept the divide's Choice:
// the sign rules read no test of a list or of its length.
test("an average guarded by its list's length or emptiness needs no first (I936)", async () => {
  const { cpSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "wc");
  cpSync("examples/wc", dir, { recursive: true });
  text("open", { path: dir });
  const guarded = ["if length(xs) > 0 then sum(xs) / length(xs) else 0.0", "if length(xs) = 0 then 0.0 else sum(xs) / length(xs)", "if xs = [] then 0.0 else sum(xs) / length(xs)", "match xs\n  [] → 0.0\n  otherwise → sum(xs) / length(xs)"];
  guarded.forEach((body, i) => {
    text("define", { name: `avg${i}`, kind: "function", params: ["xs"] });
    const said = text("replace", { at: `avg${i}`, find: "□", text: body });
    assert.match(said, new RegExp(`avg${i}#\\w+ : `));
    assert.doesNotMatch(said, /Division|Choice/);
  });
  // The other branch, or a test that leaves the length possibly 0, still has no answer at [].
  const open = ["if xs = [] then sum(xs) / length(xs) else 0.0", "if length(xs) >= 0 then sum(xs) / length(xs) else 0.0"];
  open.forEach((body, i) => {
    text("define", { name: `bad${i}`, kind: "function", params: ["xs"] });
    assert.match(text("replace", { at: `bad${i}`, find: "□", text: body }), new RegExp(`bad${i}#\\w+ : [^\\n]*(Division|Choice)`));
  });
});

// I935: avg([]), given the case nil by name, ran the definition's modes,
// which took its divide as always answering and dropped its Choice: a
// program with no answer was accepted.
test("a case with no fields given to a definition keeps its divide's Choice (I935)", async () => {
  const { cpSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "wc");
  cpSync("examples/wc", dir, { recursive: true });
  text("open", { path: dir });
  text("define", { name: "avg", kind: "function", params: ["ys"] });
  text("replace", { at: "avg", find: "□", text: "sum(ys) / length(ys)" });
  text("define", { name: "say", kind: "function", params: [] });
  assert.match(call("replace", { at: "say", find: "□", text: "print(show(avg([])))" }).text, /The Choice: a divide by length\(ys\) may have no answer, called through avg$/);
  text("define", { name: "pick", kind: "function", params: ["o"] });
  text("replace", { at: "pick", find: "□", text: "match o\n  none → 1 / 0\n  some(v) → v" });
  text("define", { name: "say2", kind: "function", params: [] });
  assert.match(call("replace", { at: "say2", find: "□", text: "print(show(pick(none)))" }).text, /while a Choice is open/);
});

test("a backslash in a text, and an if done as a step before more, are read (I1406)", async () => {
  const { cpSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "pond");
  cpSync("../compiler/gaps/pond", dir, { recursive: true });
  text("open", { path: dir });
  // `"\\"` is one backslash: the quote after it ends the text.
  text("define", { name: "slash", kind: "function", params: ["c"] });
  text("replace", { at: "slash", find: "□", text: 'if c = "\\\\" then 1 else 2' });
  assert.match(text("eval", { text: 'slash("\\\\")' }), /^= 1 :/);
  assert.match(text("eval", { text: 'slash("x")' }), /^= 2 :/);
  // An if done for what it does ends at its `;`, braces or not.
  text("define", { name: "said", kind: "function", params: ["c"] });
  text("replace", { at: "said", find: "□", text: 'x = 1; if c = "a" then print("a") else { print("b"); print("c") }; x + 1' });
  assert.match(text("eval", { text: 'said("z")' }), /^b\nc\n= 2 :/);
  text("define", { name: "lined", kind: "function", params: ["c"] });
  text("replace", { at: "lined", find: "□", text: 'if c = "a" then print("a") else print("b")\n3' });
  assert.match(text("eval", { text: 'lined("a")' }), /^a\n= 3 :/);
});

// I9079: the names an answer shows were put together from the library's
// each time one was asked for, two fifths of this file's time.
test("a session keeps its table of names until an edit changes it (I9079)", async () => {
  const { Session } = await import("../mcp/session.ts");
  const { cpSync, mkdtempSync } = await import("node:fs");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const dir = join(mkdtempSync(join(tmpdir(), "ters-mcp-")), "wc");
  cpSync("examples/wc", dir, { recursive: true });
  const s = new Session(dir), before = s.allNames;
  assert.equal(s.allNames, before);
  const d = s.own[0];
  s.rename(d, "called anew");
  assert.equal(s.name(d), "called anew");
  assert.notEqual(before[d], "called anew");
});
