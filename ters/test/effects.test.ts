// Effects a program defines, Abort, Log, Optional, the rule that the world
// isn't touched under Choice, and the world itself (LANGUAGE.md, "Effects
// you define" and "The world").

import { test } from "node:test";
import assert from "node:assert/strict";
import { subtree, type Id } from "../src/model.ts";
import { Lang } from "../src/lang/dsl.ts";
import { infer } from "../src/lang/infer.ts";
import { base, baseNames, checkOptions } from "../src/lang/load.ts";
import { LIBRARY } from "../src/lang/library.ts";
import { Aborted, runMain, runProgram, type World } from "../src/lang/run.ts";
import { ABORT_OP, INT_OPS, IO, LOG_OP, NONE, RANDOM_OP, S, SHOW_ANY, SOME, TEXT_OPS, UNIT } from "../src/lang/std.ts";
import { CONSOLE, showType, STRING } from "../src/lang/types.ts";
import { B } from "../src/prelude.ts";

// A world in memory: files in a map, input from a string, everything
// written collected.
function fakeWorld(files: Record<string, string> = {}, input = "") {
  const lines = input.split("\n");
  const out = { errors: [] as string[], logs: [] as string[], files };
  const world: Partial<World> = {
    error: (l) => out.errors.push(l),
    log: (l) => out.logs.push(l),
    input: () => input,
    readLine: () => (lines.length > 1 || lines[0] ? lines.shift()! : null),
    readFile: (p) => { if (!(p in files)) throw new Error(`no such file: ${p}`); return files[p]; },
    writeFile: (p, t) => { files[p] = t; },
    appendFile: (p, t) => { files[p] = (files[p] ?? "") + t; },
    fileExists: (p) => p in files,
    listFolder: () => Object.keys(files).sort(),
  };
  return { world, out };
}

function program(build: (k: Lang) => Id | void, world = fakeWorld()) {
  const k = new Lang();
  const main = build(k) ?? null;
  const code = base(k.code), names = baseNames(k.names);
  const info = infer(code, names);
  const printed: string[] = [];
  const rt = { print: (s: string) => printed.push(s), names, world: world.world };
  const run = () => { runMain(code, info, main!, rt); return printed; };
  const exit = (args: string[]) => runProgram(code, info, main!, args, rt);
  const type = (d: Id) => showType(info.typeOf.get(d)!, names);
  return { k, code, info, run, exit, type, printed, out: world.out, errors: info.errors.map((e) => e.message) };
}

const show = (k: Lang, x: Id) => k.call(S.show, x);

// ---------------------------------------------------------------- Abort

test("abort ends the computation a match handles, with its reason", () => {
  const p = program((k) => {
    const check = k.def("check");
    k.define(check, k.fn(["n"], (n) => k.if(k.call(S.less, n, k.lit(0)), k.call(ABORT_OP, k.lit("negative")), k.call(B.sqrt, n))));
    const safe = k.def("safe");
    k.define(safe, k.fn(["n"], (n) => k.handle(show(k, k.call(check, n)), [
      { variant: ABORT_OP, names: ["why"], body: ([why]) => k.text(k.lit("refused: "), why) },
    ])));
    const main = k.def("main");
    k.define(main, k.thunk(() => k.seq(k.call(S.print, k.call(safe, k.lit(9))), k.call(S.print, k.call(safe, k.lit(-1))))));
    return main;
  });
  assert.deepEqual(p.errors, []);
  assert.equal(p.type(p.k.code.defs.find((d) => p.k.names[d] === "check")!), "(Float64) -[Abort]-> Float64");
  assert.equal(p.type(p.k.code.defs.find((d) => p.k.names[d] === "safe")!), "(Float64) -> Text");
  assert.deepEqual(p.run(), ["3", "refused: negative"]);
});

test("an Abort nothing handles ends the run; from the command line it's exit code 1 and the reason on standard error", () => {
  const p = program((k) => {
    const main = k.def("main");
    k.define(main, k.fn(["args"], () => k.seq(k.call(S.print, k.lit("before")), k.call(ABORT_OP, k.lit("stop here")), k.call(S.print, k.lit("after")), k.int(0))));
    return main;
  });
  assert.deepEqual(p.errors, []);
  assert.equal(p.exit([]), 1);
  assert.deepEqual(p.printed, ["before"]);
  assert.deepEqual(p.out.errors, ["stop here"]);
  const q = program((k) => {
    const main = k.def("main");
    k.define(main, k.thunk(() => k.call(ABORT_OP, k.lit("no"))));
    return main;
  });
  assert.throws(() => q.run(), Aborted);
});

test("an abort cuts the alternatives the handled computation had left (Prolog's catch/3)", () => {
  const p = program((k) => {
    const main = k.def("main");
    k.define(main, k.thunk(() => k.call(S.print, k.call(SHOW_ANY, k.call(S.all, k.thunk(() =>
      k.handle(k.let("x", k.call(S.oneOf, k.list(k.lit(1), k.lit(2), k.lit(3))), (x) =>
        k.if(k.equal(x, k.lit(2)), k.call(ABORT_OP, k.lit("two")), x)),
      [{ variant: ABORT_OP, names: ["why"], body: () => k.lit(0) }])))))));
    return main;
  });
  assert.deepEqual(p.errors, []);
  assert.deepEqual(p.run(), ["[1, 0]"]);
});

// ---------------------------------------------------------------- effects a program defines

test("an operation that returns is answered by its case, and the computation carries on", () => {
  const p = program((k) => {
    const ask = k.effect("Ask", [["ask", [["question", () => k.tref("type.string")]], () => k.tref("type.number")]]);
    const sum = k.def("sum");
    k.define(sum, k.thunk(() => k.call(B.add, k.call(ask.op.ask, k.lit("width")), k.call(ask.op.ask, k.lit("height")))));
    const main = k.def("main");
    k.define(main, k.thunk(() => k.call(S.print, show(k, k.handle(k.call(sum), [
      { variant: ask.op.ask, names: ["q"], body: ([q]) => k.if(k.equal(q, k.lit("width")), k.lit(30), k.lit(12)) },
    ])))));
    return main;
  });
  assert.deepEqual(p.errors, []);
  assert.equal(p.type(p.k.code.defs.find((d) => p.k.names[d] === "sum")!), "() -[Ask]-> Float64");
  assert.deepEqual(p.run(), ["42"]);
});

test("a case runs outside its handler: logging from a Log case goes to the next handler out", () => {
  const p = program((k) => {
    const work = k.def("work");
    k.define(work, k.thunk(() => k.seq(k.call(LOG_OP, k.lit("one")), k.call(LOG_OP, k.lit("two")), k.lit(7))));
    const main = k.def("main");
    k.define(main, k.thunk(() => k.call(S.print, show(k, k.handle(k.call(work), [
      { variant: LOG_OP, names: ["line"], body: ([line]) => k.call(LOG_OP, k.text(k.lit("work: "), line)) },
    ])))));
    return main;
  });
  assert.deepEqual(p.errors, []);
  assert.deepEqual(p.run(), ["7"]);
  // nothing in the program handles the outer Log: the runtime writes it out
  assert.deepEqual(p.out.logs, ["work: one", "work: two"]);
});

test("Log may run under Choice: it isn't the world", () => {
  const p = program((k) => {
    const main = k.def("main");
    k.define(main, k.thunk(() => k.call(S.print, k.call(SHOW_ANY, k.call(S.count, k.thunk(() =>
      k.let("x", k.call(S.oneOf, k.list(k.lit(1), k.lit(2))), (x) => k.seq(k.call(LOG_OP, show(k, x)), x))))))));
    return main;
  });
  assert.deepEqual(p.errors, []);
  assert.deepEqual(p.run(), ["2"]);
  assert.deepEqual(p.out.logs, ["1", "2"]);
});

test("a use's given ports run before it solves, in port order, whatever order the file keeps them in (SPEC §7.2b, S10)", () => {
  const p = program((k) => {
    const add = k.def("add");
    k.define(add, k.fn(["a", "b"], (a, b) => k.call(B.add, a, b)));
    const [a, b] = (k.code.nodes[(k.code.nodes[add] as { body: Id }).body] as unknown as { params: Id[] }).params;
    const main = k.def("main");
    // `out` is written first and `b` second; port order is a, b, out.
    k.define(main, k.thunk(() => k.call(S.print, k.call(SHOW_ANY, k.solve(add,
      { out: k.seq(k.call(LOG_OP, k.lit("out")), k.lit(5)), [b]: k.seq(k.call(LOG_OP, k.lit("b")), k.lit(2)) },
      { [a]: "a" }, ({ [a]: x }) => x)))));
    return main;
  });
  assert.deepEqual(p.errors, []);
  assert.deepEqual(p.run(), ["3"]);
  assert.deepEqual(p.out.logs, ["b", "out"]);
});

test("the checker: unhandled effects, incomplete handlers, answers that aren't one value, effects with parameters", () => {
  const p = program((k) => {
    const ask = k.effect("Ask", [["ask", [], () => k.tref("type.number")], ["tell", [["n", () => k.tref("type.number")]], () => k.tref("std.unit")]]);
    const main = k.def("main");
    k.define(main, k.thunk(() => k.call(S.print, show(k, k.call(ask.op.ask)))));
    const partial = k.def("partial");
    k.define(partial, k.thunk(() => k.handle(k.call(ask.op.ask), [{ variant: ask.op.ask, names: [], body: () => k.lit(1) }])));
    const many = k.def("many");
    k.define(many, k.thunk(() => k.handle(k.call(ask.op.ask), [
      { variant: ask.op.ask, names: [], body: () => k.call(S.oneOf, k.list(k.lit(1), k.lit(2))) },
      { variant: ask.op.tell, names: ["n"], body: () => k.unitValue },
    ])));
    return main;
  });
  // main may perform Ask as far as its type goes; running it is refused
  const main = p.k.code.defs.find((d) => p.k.names[d] === "main")!;
  // (effects print in id order, and Ask's id is random)
  assert.match(p.type(main), /^\(\) -\[(Ask, Console|Console, Ask)\]-> Unit$/);
  assert.throws(() => p.run(), /unhandled effect/);
  assert.ok(p.errors.some((m) => /no case for tell/.test(m)), p.errors.join("\n"));
  assert.ok(p.errors.some((m) => /the answer to ask must be one value/.test(m)), p.errors.join("\n"));
});

// L56 (EFFECTS-REVIEW-2026-10-24 §2.3): an effect can take a type, as
// Koka, Unison and Effekt's can. A row holds it applied, Yield Text, and a
// handler's cases see the same type the computation used.
test("an effect with a type parameter: Yield Text in the row, and its handler sees Text", () => {
  const p = program((k) => {
    const y = k.effect("Yield", [["yield", [["value", ([a]) => k.tref(a)]], () => k.tref("std.unit")]], ["a"]);
    const words = k.def("words");
    k.define(words, k.thunk(() => k.seq(k.call(y.op.yield, k.lit("one")), k.call(y.op.yield, k.lit("two")))));
    const pass = k.def("pass on");
    k.define(pass, k.fn(["x"], (x) => k.call(y.op.yield, x)));
    const main = k.def("main");
    k.define(main, k.thunk(() => k.handle(k.call(words), [{ variant: y.op.yield, names: ["value"], body: ([v]) => k.call(S.print, v) }])));
    const doubled = k.def("doubled");
    k.define(doubled, k.thunk(() => k.handle(k.call(words), [{ variant: y.op.yield, names: ["value"], body: ([v]) => k.call(S.print, show(k, k.call(B.mul, v, k.lit(2)))) }])));
    return main;
  });
  const named = (n: string) => p.k.code.defs.find((d) => p.k.names[d] === n)!;
  assert.equal(p.type(named("words")), "() -[Yield Text]-> Unit");
  // Generic over what it yields: each use has its own.
  assert.equal(showType(p.info.schemes.get(named("pass on"))!.type, baseNames(p.k.names)), "(a) -[Yield a]-> Unit");
  assert.equal(p.type(named("main")), "() -[Console]-> Unit");
  assert.deepEqual(p.run(), ["one", "two"]);
  // Yield Text's values aren't Float64s.
  assert.ok(p.errors.some((m) => /needs Float64 here, got Text/.test(m)), p.errors.join("\n"));
  assert.equal(p.errors.length, 1, p.errors.join("\n"));
});

// ---------------------------------------------------------------- Optional

test("optional keeps a Choice's first answer as data, and value of turns it back", () => {
  const p = program((k) => {
    const main = k.def("main");
    const nothing = k.call(S.optional, k.thunk(() => k.call(S.oneOf, k.x("std.list.nil"))));
    const five = k.call(S.optional, k.thunk(() => k.call(S.oneOf, k.list(k.lit(5), k.lit(6)))));
    k.define(main, k.thunk(() => k.seq(
      k.call(S.print, k.call(SHOW_ANY, nothing)),
      k.call(S.print, k.call(SHOW_ANY, five)),
      k.call(S.print, k.call(S.first, k.thunk(() => show(k, k.call(B.add, k.lit(1), k.call(S.valueOf, five)))), k.thunk(() => k.lit("none")))),
      k.call(S.print, k.call(S.first, k.thunk(() => show(k, k.call(S.valueOf, nothing))), k.thunk(() => k.lit("none")))),
    )));
    return main;
  });
  assert.deepEqual(p.errors, []);
  assert.deepEqual(p.run(), ["none", "some(5)", "6", "none"]);
  assert.ok(NONE && SOME);
});

// ---------------------------------------------------------------- the world and Choice

test("the world isn't touched while a Choice is open", () => {
  const p = program((k) => {
    // REVIEW.md §4.1: prints three lines and returns 0
    const noisy = k.def("noisy");
    k.define(noisy, k.thunk(() => k.call(S.count, k.thunk(() => k.let("x", k.call(S.oneOf, k.list(k.lit(1), k.lit(2), k.lit(3))), (x) =>
      k.seq(k.call(S.print, k.text(k.lit("trying "), show(k, x))), k.call(S.fail)))))));
    // a printing function handed to first, which runs it under Choice
    const say = k.def("say");
    k.define(say, k.thunk(() => k.call(S.print, k.lit("hi"))));
    const handed = k.def("handed");
    k.define(handed, k.thunk(() => k.call(S.first, k.x(say), k.thunk(() => k.unitValue))));
    // a let-bound printer called inside a search
    const viaLet = k.def("via let");
    k.define(viaLet, k.thunk(() => k.let("p", k.fn(["s"], (s) => k.call(S.print, s)), (pr) =>
      k.call(S.all, k.thunk(() => k.call(pr, k.call(S.oneOf, k.list(k.lit("a"), k.lit("b")))))))));
    // a file written for each guess
    const files = k.def("files");
    k.define(files, k.thunk(() => k.call(S.all, k.thunk(() => k.call(IO.writeFile, k.call(S.oneOf, k.list(k.lit("a"), k.lit("b"))), k.lit("x"))))));
  });
  const bad = p.info.errors.map((e) => p.k.names[e.id] ?? e.message);
  assert.equal(p.errors.filter((m) => /while a Choice is open|is run under a Choice here/.test(m)).length, 4, p.errors.join("\n"));
  assert.ok(bad.length >= 4);
});

// A function kept in data keeps its effects: a field's function type lists
// them, and lists none when it is pure. (Before, each use of the type gave
// the field a fresh row, so a printer could be put in a field and called
// back out under a Choice unchecked.)
test("a function in a field can't hide its effects", () => {
  const boxed = (effects: Id[]) => program((k) => {
    const box = k.type("Box", [], [["box", [["run", () => k.tfun([], k.tref(UNIT), effects)]]]]);
    const open = k.def("open");
    k.define(open, k.fn(["b"], (b) => k.match(b, [{ variant: box.v.box, names: ["f"], body: ([f]) => k.call(f) }])));
    const main = k.def("main");
    k.define(main, k.thunk(() => k.call(S.all, k.thunk(() => k.call(open, k.call(box.v.box, k.thunk(() => k.call(S.print, k.lit("x")))))))));
  });
  // pure field: the printer doesn't fit in it
  assert.ok(boxed([]).errors.length > 0);
  // a field that says it prints: opening it prints, so it can't run under all
  const p = boxed([CONSOLE]);
  assert.equal(p.type(p.k.code.defs.find((d) => p.k.names[d] === "open")!), "(Box) -[Console]-> Unit");
  assert.ok(p.errors.some((m) => /while a Choice is open|is run under a Choice here/.test(m)), p.errors.join("\n"));
  // only effects can be listed
  assert.ok(program((k) => { k.type("Bad", [], [["bad", [["f", () => k.tfun([], k.tref(UNIT), [STRING])]]]]); }).errors.some((m) => /is not an effect/.test(m)));
});

test("...and it is fine once the Choice is handled first", () => {
  const p = program((k) => {
    const main = k.def("main");
    // the search is pure; its answers are printed after
    k.define(main, k.thunk(() => k.call(S.print, k.call(SHOW_ANY, k.call(S.all, k.thunk(() => k.call(S.oneOf, k.list(k.lit(1), k.lit(2)))))))));
    // a handler thunk inside a function that prints is not under Choice itself
    const both = k.def("both");
    k.define(both, k.thunk(() => k.seq(k.call(S.print, k.lit("searching")),
      k.call(S.print, k.call(S.first, k.thunk(() => show(k, k.call(S.oneOf, k.list(k.lit(1))))), k.thunk(() => k.lit("none")))))));
    return main;
  });
  assert.deepEqual(p.errors, []);
  assert.deepEqual(p.run(), ["[1, 2]"]);
});

// I457: a function calling itself inside a first does what the group does,
// and what the first handles stays the first's: r(n) = first(if n < 1 then
// one of([1]) else r(n − 1), else 0) was typed with Choice, so printing it
// was refused. A world effect reached through the call under the first is
// still refused.
test("a call back into a group under first leaves the first's Choice out of the group", () => {
  const p = program((k) => {
    const r = k.def("r"), main = k.def("main");
    k.define(r, k.fn(["n"], (n) => k.call(S.first, k.thunk(() => k.if(k.call(INT_OPS.less, n, k.lit(1)), k.call(S.oneOf, k.list(k.lit(1))), k.call(r, k.call(INT_OPS.sub, n, k.lit(1))))), k.thunk(() => k.lit(0)))));
    k.define(main, k.thunk(() => k.call(S.print, show(k, k.call(r, k.lit(3))))));
    return main;
  });
  assert.deepEqual(p.errors, []);
  assert.deepEqual(p.run(), ["1"]);
  const loud = program((k) => {
    const r = k.def("r"), main = k.def("main");
    k.define(r, k.fn(["n"], (n) => k.if(k.call(INT_OPS.less, n, k.lit(1)), k.seq(k.call(S.print, k.lit("y")), k.lit(0)),
      k.call(S.first, k.thunk(() => k.call(INT_OPS.add, k.call(r, k.call(INT_OPS.sub, n, k.lit(1))), k.call(S.oneOf, k.list(k.lit(1))))), k.thunk(() => k.lit(0))))));
    k.define(main, k.thunk(() => k.call(S.print, show(k, k.call(r, k.lit(3))))));
    return main;
  });
  assert.ok(loud.errors.some((m) => /while a Choice is open/.test(m)), loud.errors.join("\n"));
});

// I909: the same when the group's function is handed over by name rather
// than called: r(n) = first(ap(r, n − 1) + one of([0]), else 0) put the
// first's Choice in r's own row, so printing r(3) was refused.
test("a group's function handed over under first leaves the first's Choice out of the group", () => {
  const p = program((k) => {
    const ap = k.def("ap"), r = k.def("r"), main = k.def("main");
    k.define(ap, k.fn(["f", "n"], (f, n) => k.call(f, n)));
    k.define(r, k.fn(["n"], (n) => k.if(k.call(INT_OPS.less, n, k.lit(1)), k.lit(0),
      k.call(S.first, k.thunk(() => k.call(INT_OPS.add, k.call(ap, r, k.call(INT_OPS.sub, n, k.lit(1))), k.call(S.oneOf, k.list(k.lit(1))))), k.thunk(() => k.lit(0))))));
    k.define(main, k.thunk(() => k.call(S.print, show(k, k.call(r, k.lit(3))))));
    return main;
  });
  assert.deepEqual(p.errors, []);
  assert.deepEqual(p.run(), ["3"]);
});

test("a function that acts can't be run backwards", () => {
  const p = program((k) => {
    const loud = k.def("loud");
    k.define(loud, k.fn(["x"], (x) => k.seq(k.call(LOG_OP, k.lit("called")), k.call(B.add, x, k.lit(1)))));
    const [x] = (k.code.nodes[(k.code.nodes[loud] as { body: Id }).body] as { params: Id[] }).params;
    const back = k.def("back");
    k.define(back, k.fn(["y"], (y) => k.call(S.all, k.thunk(() => k.solve(loud, { out: y }, { [x]: "x" }, ({ [x]: v }) => v)))));
  });
  assert.ok(p.errors.some((m) => /loud performs Log, and a function that acts can't be run backwards/.test(m)), p.errors.join("\n"));
});

// ---------------------------------------------------------------- the world

test("files: read, write, add to, exists, list; a missing file is an Abort with the reason", () => {
  const w = fakeWorld({ "notes.txt": "one\n" });
  const p = program((k) => {
    const main = k.def("main");
    k.define(main, k.thunk(() => k.seq(
      k.call(IO.appendFile, k.lit("notes.txt"), k.lit("two\n")),
      k.call(IO.writeFile, k.lit("copy.txt"), k.call(IO.readFile, k.lit("notes.txt"))),
      k.call(S.print, k.call(SHOW_ANY, k.call(IO.listFolder, k.lit(".")))),
      k.call(S.print, k.call(SHOW_ANY, k.call(IO.fileExists, k.lit("gone.txt")))),
      k.call(S.print, k.handle(k.call(IO.readFile, k.lit("gone.txt")), [{ variant: ABORT_OP, names: ["why"], body: ([why]) => why }])),
    )));
    return main;
  }, w);
  assert.deepEqual(p.errors, []);
  assert.equal(p.type(p.k.code.defs[0]), "() -[Console, Files, Abort]-> Unit");
  assert.deepEqual(p.run(), [`["copy.txt", "notes.txt"]`, "false", "no such file: gone.txt"]);
  assert.equal(w.out.files["copy.txt"], "one\ntwo\n");
});

test("a command-line main gets its arguments and returns the exit code; input comes from standard input", () => {
  const w = fakeWorld({}, "alpha\nbeta");
  const p = program((k) => {
    const main = k.def("main");
    k.define(main, k.fn(["args"], (args) => k.seq(
      k.call(S.print, k.text(k.lit("arguments: "), k.call(TEXT_OPS.joinAll, args, k.lit(" ")))),
      k.call(S.print, k.call(SHOW_ANY, k.call(IO.readLine))),
      k.call(IO.printError, k.text(k.lit("rest: "), k.call(IO.readInput))),
      k.call(INT_OPS.add, k.int(1), k.int(2)),
    )));
    return main;
  }, w);
  assert.deepEqual(p.errors, []);
  assert.equal(p.exit(["-n", "file.txt"]), 3);
  assert.deepEqual(p.printed, ["arguments: -n file.txt", `some("alpha")`]);
  assert.deepEqual(p.out.errors, ["rest: alpha\nbeta"]);
});

// ---------------------------------------------------------------- Running a program that doesn't type-check

test("a main that doesn't type-check isn't run, and says which definition is wrong", () => {
  const p = program((k) => {
    const half = k.def("half");
    k.define(half, k.fn(["n"], (n) => k.call(B.sqrt, k.text(k.lit("not a number: "), n))));
    const main = k.def("main");
    k.define(main, k.thunk(() => k.seq(k.call(S.print, k.lit("before")), k.call(S.print, show(k, k.call(half, k.lit(4)))))));
    return main;
  });
  assert.notDeepEqual(p.errors, []);
  assert.throws(() => p.run(), /can't run: main doesn't type-check \(half needs Text here, and a number isn't one\)/);
  assert.deepEqual(p.printed, [], "nothing ran, not even the first print");
  assert.throws(() => p.exit([]), /can't run: main/);
});

test("a type error in a definition main doesn't reach doesn't stop it", () => {
  const p = program((k) => {
    const broken = k.def("broken");
    k.define(broken, k.fn(["n"], (n) => k.call(B.sqrt, k.text(k.lit("x"), n))));
    const main = k.def("main");
    k.define(main, k.thunk(() => k.call(S.print, k.lit("fine"))));
    return main;
  });
  assert.notDeepEqual(p.errors, []);
  assert.deepEqual(p.run(), ["fine"]);
});

test("a printer passed as a parameter isn't run under a Choice either", () => {
  // LANGUAGE.md "The world and Choice" listed this shape as a gap.
  const p = program((k) => {
    const tryAll = k.def("try all");
    k.define(tryAll, k.fn(["say"], (say) => k.call(S.all, k.thunk(() => k.call(say, k.call(S.oneOf, k.list(k.lit("a"), k.lit("b"))))))));
    const main = k.def("main");
    k.define(main, k.thunk(() => k.call(tryAll, k.fn(["s"], (s) => k.call(S.print, s)))));
  });
  assert.ok(p.errors.some((m) => /try all runs it under one/.test(m)), p.errors.join("\n"));
});

// I351: a function input called under first's Choice and outside it (the
// default) does what the outside call does, so first's Choice stays
// handled: mnist's squash, `first(lift(1) ÷ x, else lift(0))`.
test("a function input called under first and outside it doesn't make callers handle first's Choice", () => {
  const p = program((k) => {
    const squash = k.def("squash");
    k.define(squash, k.fn(["x", "lift"], (x, lift) => k.call(S.first, k.thunk(() => k.call(INT_OPS.quotient, k.call(lift, k.lit(1)), x)), k.thunk(() => k.call(lift, k.lit(0))))));
    const use = k.def("use");
    k.define(use, k.fn(["y"], (y) => k.call(squash, y, k.fn(["v"], (v) => v))));
    const printing = k.def("printing");
    k.define(printing, k.thunk(() => k.call(squash, k.lit(2), k.fn(["v"], (v) => k.seq(k.call(S.print, k.call(SHOW_ANY, v)), v)))));
  });
  const named = (n: string) => Object.keys(p.k.names).find((id) => p.k.names[id] === n)!;
  assert.doesNotMatch(p.type(named("squash")), /Choice/);
  assert.doesNotMatch(p.type(named("use")), /Choice/);
  // A printer given is still run under first's Choice, and refused.
  assert.ok(p.errors.some((m) => /while a Choice is open|runs it under one/.test(m)), p.errors.join("\n"));
});

// EFFECTS-REVIEW-2026-10-24 §2.1, BACKLOG L53: the rule comes from the
// types. A search's function has a row of its own that can't hold the
// world, inside the row of the call, so a printer reaches it however it is
// held, and code beside a search may still print.
test("a printer taken out of a list and called under a search is refused", () => {
  const p = program((k) => {
    const main = k.def("main");
    k.define(main, k.thunk(() => k.call(S.print, k.call(SHOW_ANY, k.call(S.count, k.thunk(() => k.let("x", k.call(S.oneOf, k.list(k.lit(1), k.lit(2), k.lit(3))), () =>
      k.match(k.list(k.fn(["s"], (s) => k.call(S.print, s))), [
        { variant: "std.list.cons", names: ["f", "rest"], body: ([f]) => k.seq(k.call(f, k.lit("trying")), k.call(S.fail)) },
        { variant: "std.list.nil", names: [], body: () => k.call(S.fail) },
      ]))))))));
    return main;
  });
  assert.ok(p.errors.some((m) => /while a Choice is open|is run under a Choice here/.test(m)), p.errors.join("\n"));
});

test("code beside a search may act, a function that runs one may too, and it says what it may be given", () => {
  const p = program((k) => {
    // prints, and runs a pure search: fine
    const main = k.def("main");
    k.define(main, k.thunk(() => k.seq(k.call(S.print, k.lit("searching")), k.call(IO.writeFile, k.lit("log"), k.lit("x")),
      k.call(S.print, k.call(SHOW_ANY, k.call(S.count, k.thunk(() => k.call(S.oneOf, k.list(k.lit(1), k.lit(2))))))))));
    // a function that prints and runs a search on what it is given
    const report = k.def("report");
    k.define(report, k.fn(["g"], (g) => k.call(S.print, k.call(SHOW_ANY, k.call(S.count, g)))));
    const pure = k.def("pure use");
    k.define(pure, k.thunk(() => k.call(report, k.thunk(() => k.call(S.oneOf, k.list(k.lit(1)))))));
    const loud = k.def("loud use");
    k.define(loud, k.thunk(() => k.call(report, k.thunk(() => k.seq(k.call(S.print, k.lit("hi")), k.call(S.oneOf, k.list(k.lit(1))))))));
    // first's default runs after the search: it may print
    const fallback = k.def("fallback");
    k.define(fallback, k.thunk(() => k.call(S.first, k.thunk(() => k.call(S.oneOf, k.x("std.list.nil"))), k.thunk(() => k.seq(k.call(S.print, k.lit("none")), k.lit(0))))));
    return main;
  });
  const at = (name: string) => { const d = p.k.code.defs.find((x) => p.k.names[x] === name)!; const inside = new Set(subtree(p.code, d)); return p.info.errors.filter((e) => inside.has(e.id)).map((e) => e.message); };
  assert.deepEqual(at("main"), []);
  assert.deepEqual(at("report"), []);
  assert.deepEqual(at("pure use"), []);
  assert.deepEqual(at("fallback"), []);
  assert.match(at("loud use").join("\n"), /while a Choice is open|is run under a Choice here/);
  assert.deepEqual(p.run(), ["searching", "2"]);
});

// A library function's pin says the same: keep's predicate runs under its
// search (no world), and what else it does is what keep does.
test("a pinned library function that searches keeps the rule and passes its function's effects on", () => {
  const keep = Object.keys(LIBRARY.names).find((d) => LIBRARY.names[d] === "keep" && LIBRARY.pins[d])!;
  assert.ok(LIBRARY.pins[keep].noWorld?.length && LIBRARY.pins[keep].subs?.length, JSON.stringify(LIBRARY.pins[keep]));
  const k = new Lang(LIBRARY.code);
  const xs = () => k.list(k.lit(1), k.lit(2));
  const loud = k.def("loud");
  k.define(loud, k.thunk(() => k.call(keep, xs(), k.fn(["x"], (x) => k.seq(k.call(S.print, k.lit("hi")), k.call(S.less, x, k.lit(2)))))));
  const aborts = k.def("aborts");
  k.define(aborts, k.thunk(() => k.call(keep, xs(), k.fn(["x"], (x) => k.if(k.call(S.less, x, k.lit(0)), k.call(ABORT_OP, k.lit("negative")), k.call(S.less, x, k.lit(2)))))));
  const code = base(k.code), names = baseNames(k.names);
  const info = infer(code, names, undefined, checkOptions);
  const at = (d: Id) => { const inside = new Set(subtree(code, d)); return info.errors.filter((e) => inside.has(e.id)).map((e) => e.message); };
  assert.match(at(loud).join("\n"), /while a Choice is open|is run under a Choice here/);
  assert.deepEqual(at(aborts), []);
  assert.match(showType(info.typeOf.get(aborts)!, names), /Abort/);
});

// keep's test runs under keep's own row (BACKLOG L158), as all's search
// does: a test that draws a random number checks under seeded, and keep's
// type says so, with the row it shares with its test.
test("keep: its test may draw from seeded's Random, and keep's type shows the row they share", () => {
  const lib = (n: string) => LIBRARY.modules[0].exports.find((d) => LIBRARY.names[d] === n)!;
  const k = new Lang(LIBRARY.code);
  const main = k.def("main");
  k.define(main, k.thunk(() => k.call(S.print, k.call(SHOW_ANY, k.call(S.seeded, k.lit(3), k.thunk(() =>
    k.call(lib("keep"), k.list(k.lit(1), k.lit(2), k.lit(3), k.lit(4)), k.fn(["x"], () => k.call(S.less, k.call(RANDOM_OP), k.lit(0.5))))))))));
  const code = base(k.code), names = baseNames(k.names);
  const info = infer(code, names, undefined, checkOptions);
  assert.deepEqual(info.errors.map((e) => e.message), []);
  const out: string[] = [];
  runMain(code, info, main, { print: (s) => out.push(s), names });
  assert.equal(out.length, 1);
  assert.match(out[0], /^\[[\d, ]*\]$/);
  const sc = info.schemes.get(lib("keep"))!;
  assert.equal(showType(sc.type, names, undefined, sc.subs ?? []), "(List a, (a) -[Choice, e]-> Bool) -[e]-> List a");
});

// I465: two types that print alike are told apart by whose they are: an
// effect written before the program's own Event took std's, and the
// message said "emit needs Event here, got Event".
test("a type the program names like the library's is told apart in the message", () => {
  const k = new Lang();
  const emit = k.effect("Emit", [["emit", [["e", () => k.tref("std.event")]], () => k.tref("std.unit")]]);
  const ev = k.type("Event", [], [["added", [["n", () => k.tref("type.int")]]]]);
  const f = k.def("f");
  k.define(f, k.thunk(() => k.call(emit.op.emit, k.call(ev.v.added, k.int(1)))));
  const code = base(k.code), names = baseNames(k.names);
  const errors = infer(code, names, undefined, checkOptions).errors.map((e) => e.message);
  assert.ok(errors.includes("emit needs the library's Event here, got this program's Event"), errors.join("\n"));
});
