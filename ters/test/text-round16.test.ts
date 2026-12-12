// Round 16's smaller gaps in the MCP's text reader (I260, GAPS.md round 16
// M1): a match as a step with steps after it, `0.0 m` where m is a
// parameter, first given an Optional, and `not in order(ps)`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { Session } from "../mcp/session.ts";
import { missingName, sentence } from "../../editor/typed.ts";

function session() {
  const dir = mkdtempSync(join(tmpdir(), "round16-"));
  writeFileSync(join(dir, "code.json"), JSON.stringify({ defs: [], nodes: {} }));
  writeFileSync(join(dir, "names.default.json"), "{}");
  const s = new Session(dir);
  // A function's body from text: its view without ids, or why not.
  const fill = (name: string, params: string[], text: string) => {
    s.define(name, "function", params);
    try { s.replace(/□#(\w+)/.exec(s.view(name))![1], text); } catch (e) { return `refused: ${(e as Error).message}`; }
    // Without its signature, ids and the step ids in the left column.
    return s.view(name).replace(/#\w+/g, "").split("\n").filter((l) => !/ : /.test(l)).map((l) => l.replace(/^[0-9a-v]{4,5}\s+/, "").trim()).join("\n");
  };
  return { s, fill };
}

test("a match, and a print, as steps with steps after them", () => {
  const { fill } = session();
  assert.equal(fill("m", ["x"], "match x\n  true → print(\"yes\")\n  false → print(\"no\")\nprint(\"after\")\n7"),
    "m(x) =\nif x then print(\"yes\") else print(\"no\")\nprint(\"after\")\n7");
  assert.equal(fill("p", ["x"], "print(\"a\")\nprint(\"b\")\nx + 1"), "p(x) =\nprint(\"a\")\nprint(\"b\")\nx + 1");
});

test("0.0 m with a parameter m says m is that name, not a unit", () => {
  const { fill } = session();
  assert.match(fill("q", ["m"], "m + 0.0 m"), /in “0\.0 m”, m is the name m here, not a unit/);
  assert.equal(fill("r", ["x"], "x + 1.5 m"), "r(x) = x + 1.5 m");
});

test("first given an Optional says it takes a search, not that the default is wrong", () => {
  const { fill } = session();
  assert.match(fill("f", ["x"], "first(some(1.0), else 0.0)"), /first searches: it takes what gives answers .*this is an Optional\. value of/);
  // A search whose answers are Optionals is still one: its default is what's wrong.
  assert.match(fill("g", ["x"], "first(one of([some(1.0)]), else 0.0)"), /first needs/);
});

test("not before a call reads as not of the call", () => {
  const { fill } = session();
  fill("small", ["n"], "n < 3");
  assert.equal(fill("big", ["n"], "not small(n)"), "big(n) = not small(n)");
});

// I470: not before a name or a field read, not only a call.
test("not before a name or a field read reads as not of it", () => {
  const { s, fill } = session();
  assert.equal(fill("f", ["b"], "if not b then 1 else 2"), "f(b) =\nif not b then 1 else 2");
  assert.equal(fill("g", ["b"], "true and not b"), "g(b) = true and not b");
  s.define("Order", "type", [], "order(paid: Bool, total: Int)");
  assert.equal(fill("unpaid", ["o"], "not o.paid"), "unpaid(o) = not o.paid");
  // A definition whose name starts with not is called as itself.
  fill("not done", [], "7");
  assert.equal(fill("uses", [], "not done() + 1"), "uses() = ‹not done›() + 1");
});

// I478: a function of nothing given by name is that function, not an
// action that gives it; `() => hello` stays written so.
test("a function of nothing named where an action goes is that function", () => {
  const { s, fill } = session();
  fill("hello", [], 'print("hi")');
  fill("twice", ["f"], "f()\nf()");
  assert.equal(fill("go", [], "twice(hello)"), "go() = twice(hello)");
  assert.match(s.view("go"), /go#\w+ : \(\) -\[Console\]-> Unit/);
  assert.equal(fill("gives", [], "twice(() => hello)"), "gives() = twice(() => hello)");
  assert.match(s.view("gives"), /gives#\w+ : \(\) -> \(\) -\[Console\]-> Unit/);
});

// I510: a program's own function named as a library one is the program's
// where it is called with its own count of inputs: neighbours(p) of a pair
// was refused as "a Tuple2 or a List", the library's neighbours taking
// three.
test("a program's own function sharing a library name is the program's", () => {
  const { s, fill } = session();
  fill("neighbours", ["p"], "[(p.first + 1, p.second)]");
  assert.equal(fill("lc", ["s", "p"], "length(keep(neighbours(p), (q) => true))"), "lc(s, p) = length(keep(neighbours(p), (q) => true))");
  assert.match(s.view("lc"), /lc#\w+ : \(a, \(b, c\)\) -> Int/);
});

// I511: arithmetic named alone is the one for every number type, as abs
// is called: partially(multiply, 3) was the library's Nat multiply, so a
// lambda beside it in a list was refused.
test("arithmetic named alone is every number type's", () => {
  const { s, fill } = session();
  assert.equal(fill("fs", [], "[(x) => x + 1, partially(multiply, 3)]"), "fs() = [(x) => x + 1, partially(multiply, 3)]");
  assert.match(s.view("fs"), /fs#\w+ : \(\) -> List \(\(a\) -> a\) where a is a Number/);
  assert.equal(fill("ps", [], "[partially(add, 1), partially(multiply, 3)]"), "ps() = [partially(add, 1), partially(multiply, 3)]");
  assert.match(s.view("ps"), /ps#\w+ : \(\) -> List \(\(a\) -> a\) where a is a Number/);
});

// I512: a name as it is called elsewhere is told the library's, where
// the library's note starts with it: filter is keep.
test("filter, not a name here, is told keep", () => {
  const { fill } = session();
  assert.match(fill("f", ["xs"], "filter(xs, (x) => true)"), /did you mean keep\b/);
});

// I515: a name the word typed starts, as it is shortened elsewhere: min
// is minimum, upper uppercase, zip zipped.
test("min, upper and zip, not names here, are told minimum, uppercase and zipped", () => {
  const { fill } = session();
  assert.match(fill("a", ["xs"], "min(xs)"), /did you mean .*\bminimum\b/);
  assert.match(fill("b", ["t"], "upper(t)"), /did you mean uppercase\?/);
  assert.match(fill("c", ["xs"], "zip(xs, xs)"), /did you mean zipped\?/);
});

// I516: the remainder written as % or mod is told remainder; I517: a
// function read as a field is told the call.
test("% and mod are told remainder, and xs.length is told length(xs)", () => {
  const { fill } = session();
  assert.match(fill("a", ["xs"], "keep(xs, (x) => x % 2 = 0)"), /^refused: % isn't Ters: the remainder is remainder/);
  assert.match(fill("b", ["xs"], "keep(xs, (x) => x mod 2 = 0)"), /^refused: x mod 2 isn't read: the remainder is remainder\(x, 2\)/);
  assert.match(fill("c", ["xs"], "xs.length"), /^refused: there's no field named length; length is a function: length\(xs\)/);
});

// I520: a pipe is told the call; I521: a hint names only what can be
// written, not the library's private cases (max of was told map of).
test("a pipe is told the call, and max of isn't told map of", () => {
  const { fill } = session();
  assert.match(fill("a", ["xs"], "map(xs, (x) => x + 1) |> sum"), /^refused: \|> isn't Ters: call the function on it/);
  const said = fill("b", ["xs"], "max of(xs)");
  assert.match(said, /^refused: there's no function named max of/);
  assert.doesNotMatch(said, /map of/);
});

// I522: a name the word shortens, its letters in order: chars is
// characters.
test("chars, not a name here, is told characters", () => {
  const { fill } = session();
  assert.match(fill("a", ["t"], "chars(t)"), /did you mean characters\?/);
});

// I530: an operator from another language inside a call is named, and
// a token a call's input stopped at is said, not "unexpected text at 3".
test("** and 0x inside a call are named, not said at a position", () => {
  const { fill } = session();
  assert.match(fill("a", [], "show(2 ** 3)"), /^refused: \*\* isn't Ters: a power is \^/);
  assert.match(fill("b", [], "show(0x10)"), /^refused: 0x10 isn't Ters: a number is written in decimal, as in 16$/);
  assert.match(fill("c", ["xs"], "max(xs)"), /did you mean maximum\b/);
});

// I531: a call of a call whose head names nothing says so; resume is
// told how a handler's arm goes on.
test("h(1)(2) says there's no h, and resume is told the arm's name", () => {
  const { fill } = session();
  assert.equal(fill("a", ["ys"], "h(1)(2)"), "refused: there's no function named h");
  assert.match(fill("b", ["ys"], "resume(unit)(cons(1, ys))"), /^refused: there's no function named resume: a handler's arm names what goes on/);
});

// I532: a case named as its interface's operation, given a value, is the
// operation called: describe(car(…)) was read as Describe's case.
test("describe(car(…)) is Describe's operation, not its case", () => {
  const { s, fill } = session();
  s.define("Car", "type", [], "car(make: Text, year: Int)");
  s.define("Describe", "interface", ["a"], "describe: (a) -> Text");
  s.define("describe car", "value", []);
  s.replace(/□#(\w+)/.exec(s.view("describe car"))![1], "describe((c) => c.make)");
  assert.doesNotMatch(fill("go", [], "print(describe(car(\"fiat\", 1972)))"), /^refused/);
});

// I533: a case the library keeps private, called by name, says how to
// build its type.
test("map of(…) is told how a Map is built", () => {
  const { fill } = session();
  assert.equal(fill("a", [], "map of([(\"a\", 1)])"), "refused: map of is private to the library, which keeps Map's rule: build a Map with the library's functions (empty map, as map or put)");
});

// I534: a call refused at a type the library has a function of that
// name for says it: contains on a Text is contains text.
test("contains of a Text is told contains text", () => {
  const { fill } = session();
  assert.equal(fill("a", [], "contains(\"abc\", \"b\")"), "refused: contains needs List a here, got Text; for a Text, write contains text");
});

// I535: at on a List is told item at, on a Map value at.
test("at on a List is told item at", () => {
  const { fill } = session();
  assert.match(fill("a", [], "at([1, 2], 5)"), /; for a List, write item at$/);
});

// I536: names other languages use are told Ters's, and a fold isn't a
// function.
test("head, len and includes are told item at, length and contains", () => {
  const { fill } = session();
  assert.match(fill("a", ["xs"], "head(xs)"), /; did you mean item at\b/);
  assert.match(fill("b", ["xs"], "len(xs)"), /; did you mean length\?$/);
  assert.match(fill("c", ["xs"], "includes(xs, 1)"), /; did you mean contains\?$/);
  assert.match(fill("d", ["xs"], "fold(xs, 0, add)"), /^refused: there's no function named fold: a fold is written over a type's cases/);
});

// I537: other languages' ways of writing are told Ters's.
test("x => …, a ? b : c, xs[0], null, True and \"a\" + \"b\" are told Ters's", () => {
  const { fill } = session();
  assert.equal(fill("a", ["xs"], "map(xs, x => x + 1)"), "refused: a function's inputs go in parentheses: (x) => x + 1");
  assert.match(fill("b", [], "show(1 < 2 ? 1 : 2)"), /^refused: \? isn't Ters: a choice of two is if x < 1 then a else b$/);
  assert.match(fill("c", ["xs"], "show(xs[0])"), /^refused: \[0\] isn't Ters: the item at a position is item at/);
  assert.match(fill("d", [], "show(null)"), /^refused: there's no null in Ters/);
  assert.match(fill("e", [], "show(True)"), /; did you mean true\?$/);
  assert.match(fill("f", [], "\"a\" + \"b\""), /; \+\+ joins texts$/);
});

// I538: a method call, braces, single quotes, let and max of two are
// told Ters's.
test("t.upper(), {1, 2}, 'a', let and max(1, 2) are told Ters's", () => {
  const { fill } = session();
  assert.equal(fill("a", ["t"], "t.upper()"), "refused: there's no function named t.upper: a function is called on the value, as in uppercase(t)");
  assert.equal(fill("b", ["xs"], "xs.map(show)"), "refused: there's no function named xs.map: a function is called on the value, as in map(xs, show)");
  assert.match(fill("c", [], "show({1, 2})"), /^refused: \{ isn't Ters: a set is as set\(\[1, 2\]\)/);
  assert.match(fill("d", [], "show('a')"), /^refused: 'a' isn't Ters: a text is in double quotes/);
  assert.match(fill("e", [], "let y = 1 in y"), /^refused: let isn't Ters: a step is y = 1; y \+ 1$/);
  assert.match(fill("f", [], "max(1, 2)"), /the larger of two is larger\(1, 2\); maximum\(xs\) is a list.s/);
});

// I539: a number where a function or a Bool goes says so.
test("map(xs, 1) and if 1 then … say a number isn't what goes there", () => {
  const { fill } = session();
  assert.match(fill("a", ["xs"], "map(xs, 1)"), /^refused: map needs a function \(a\) -> b here, and a number isn't one/);
  assert.match(fill("b", [], "if 1 then 2 else 3"), /^refused: the value examined needs Bool here, and a number isn't one/);
});

// I540: an operator with nothing after it says so.
test("show(1 +) says + needs a value after it", () => {
  const { fill } = session();
  assert.equal(fill("a", [], "show(1 +)"), "refused: + needs a value after it");
  assert.equal(fill("b", ["xs"], "map(xs, (x) => )"), "refused: => needs a value after it");
});

// I541: a value given where Text goes is told show.
test("print(1) is told show gives a value's text", () => {
  const { fill } = session();
  assert.equal(fill("a", [], "print(1)"), "refused: print needs Text here, and a number isn't one; show gives a value's text, as in print(show(x))");
  assert.match(fill("b", ["t"], "t ++ 1"), /; show gives a value's text, as in "n = " \+\+ show\(n\)$/);
});

// I542: backquotes, digit separators and # comments are told Ters's.
test("`a`, 1_000 and # are told Ters's", () => {
  const { fill } = session();
  assert.match(fill("a", [], "show(`a`)"), /^refused: `a` isn't Ters: a text is in double quotes/);
  assert.match(fill("b", [], "show(1_000)"), /^refused: 1_000 isn't Ters: a number is written without separators, as in 1000$/);
  assert.match(fill("c", [], "show(1) # one"), /^refused: # isn't Ters: a comment goes in the node's Comment field$/);
});

// I543: a function and its input side by side, and two calls side by
// side, are told the Ters form.
test("length xs, show sum(xs) and show(1) show(2) are told the Ters form", () => {
  const { fill } = session();
  assert.equal(fill("a", ["xs"], "show(length xs)"), "refused: nothing is named length xs here: a function's inputs go in parentheses, as in length(xs)");
  assert.equal(fill("b", ["xs"], "show sum(xs)"), "refused: there's no function named show sum: a function's inputs go in parentheses, as in show(sum(xs))");
  assert.equal(fill("c", [], "show(1) show(2)"), "refused: two values side by side: steps are joined with ;, as in show(1); show(2)");
});

// I544: a List's contains and length on a Map or a Set are told its own.
test("contains and length on a Map or a Set are told has key, map size, has item, set size", () => {
  const { fill } = session();
  assert.match(fill("a", [], "contains(as map([(1, 2)]), 1)"), /; for a Map, write has key$/);
  assert.match(fill("b", [], "length(as map([(1, 2)]))"), /; for a Map, write map size$/);
  assert.match(fill("c", [], "contains(as set([1]), 1)"), /; for a Set, write has item$/);
  assert.match(fill("d", [], "keys(as map([(1, 2)]))"), /did you mean keys of\?$/);
});

// I545: Make a definition is offered for the missing name alone, and
// only for one a definition can have.
test("Make a definition takes the name alone, and none after a method call", () => {
  const { fill } = session();
  assert.equal(missingName(fill("a", ["xs", "f"], "xs.map(f)").replace(/^refused: /, "")), undefined);
  assert.equal(missingName(fill("b", [], "upper(\"abc\")").replace(/^refused: /, "")), "upper");
  assert.equal(missingName(fill("c", ["xs"], "show sum(xs)").replace(/^refused: /, "")), "show sum");
  assert.equal(missingName(fill("d", [], "frobnicate(1)").replace(/^refused: /, "")), "frobnicate");
});

// I546: a reason that ends in ? gets no full stop after it.
test("a reason ending in ? or . gets no second full stop", () => {
  const { fill } = session();
  const r = fill("a", [], "upper(\"abc\")").replace(/^refused: /, "");
  assert.match(r, /did you mean uppercase\?$/);
  assert.equal(sentence(r), r);
  assert.equal(sentence("it stays"), "it stays.");
  assert.equal(sentence("done."), "done.");
});

// I547: a method call on a written value is told the Ters form.
test("\"abc\".upper() and [3, 1].sort() are told the Ters form", () => {
  const { fill } = session();
  assert.equal(fill("a", [], "\"abc\".upper()"), "refused: there's no field named upper: a function is called on the value, as in uppercase(\"abc\")");
  assert.equal(fill("b", [], "[3, 1].sort()"), "refused: there's no field named sort: a function is called on the value, as in sort([3, 1])");
  assert.match(fill("c", [], "(1 + 2).show()"), /as in show\(1 \+ 2\)$/);
});

// I548: a test for empty is told xs = [].
test("is empty(xs) and xs.isEmpty() are told xs = []", () => {
  const { fill } = session();
  assert.equal(fill("a", ["xs"], "is empty(xs)"), "refused: there's no function named is empty: a list is empty when xs = []");
  assert.equal(fill("b", ["xs"], "xs.isEmpty()"), "refused: there's no function named xs.isEmpty: a list is empty when xs = []");
});

// I700: a slice, Python's a if c else b, and an f-string are told the
// Ters form.
test("xs[1:3], 1 if c else 2 and f\"…\" are told the Ters form", () => {
  const { fill } = session();
  assert.match(fill("a", ["xs"], "show(xs[1:3])"), /^refused: \[1:3\] isn't Ters: a part of a list is take\(drop\(xs, 1\), 2\)$/);
  assert.equal(fill("b", [], "show(1 if true else 2)"), "refused: a if c else b isn't Ters: a choice of two is if c then a else b");
  assert.equal(fill("c", [], "print(f\"{1}\")"), "refused: f\"…\" isn't Ters: a text with a value in it is \"n = \" ++ show(n)");
});

// I701: xs[-1] and last(xs) are told the last item; a method call is
// told with Ters's name for the method.
test("xs[-1], last(xs) and xs.indexOf(1) are told the Ters form", () => {
  const { fill } = session();
  assert.equal(fill("a", ["xs"], "show(xs[-1])"), "refused: [-1] isn't Ters: the last item is item at(reverse(xs), 0, stand-in)");
  assert.equal(fill("b", ["xs"], "show(last(xs))"), "refused: there's no function named last: the last item is item at(reverse(xs), 0, stand-in)");
  assert.equal(fill("c", ["xs"], "show(xs.indexOf(1))"), "refused: there's no function named xs.indexOf: a function is called on the value, as in position of(xs, 1)");
  assert.equal(fill("d", [], "show(\"ab\".repeat(3))"), "refused: there's no field named repeat: a function is called on the value, as in repeated(\"ab\", 3)");
});

// I702: arithmetic on a text is told so, not told show(x).
test("\"a\" * 3 and \"a\" + 1 are told arithmetic is a Number's", () => {
  const { fill } = session();
  assert.equal(fill("a", [], "show(\"a\" * 3)"), "refused: multiply works only on a Number, and a Text isn't one; repeated(\"ab\", 3) is a text written over");
  assert.equal(fill("b", [], "show(\"a\" + 1)"), "refused: add works only on a Number, and a Text isn't one; ++ joins texts, as in \"a\" ++ show(1)");
  assert.match(fill("c", [], "print(1 + 2)"), /; show gives a value's text, as in print\(show\(x\)\)$/);
  assert.doesNotMatch(fill("d", [], "show(\"a\" < 1)"), /show gives/);
});

// I703: a module's function, as other languages qualify one, is told
// Ters's, not given the module as an input.
test("Math.max(1, 2) and console.log(1) are told Ters's function", () => {
  const { fill } = session();
  assert.equal(fill("a", [], "show(Math.max(1, 2))"), "refused: there's no function named Math.max: Ters's is larger(1, 2)");
  assert.equal(fill("b", [], "console.log(1)"), "refused: there's no function named console.log: Ters's is print(show(x))");
  assert.equal(fill("c", ["xs"], "show(JSON.stringify(xs))"), "refused: there's no function named JSON.stringify: Ters's is show(xs)");
  assert.equal(fill("d", ["xs"], "show(xs.sum())"), "refused: there's no function named xs.sum: a function is called on the value, as in sum(xs)");
});

// I704: a call given one input too many names the library function that
// takes them; an infix mod and enumerate are told Ters's.
test("range(1, 5), 7 mod 2 and enumerate(xs) are told Ters's function", () => {
  const { fill } = session();
  assert.equal(fill("a", [], "show(range(1, 5))"), "refused: range takes 1 input, given 2; range from takes 2");
  assert.equal(fill("b", [], "show(show(1, 2))"), "refused: show takes 1 input, given 2; show decimals takes 2");
  assert.match(fill("c", [], "show(7 mod 2)"), /^refused: an infix mod, div or rem isn't read: the remainder is remainder\(a, b\)/);
  assert.equal(fill("d", ["xs"], "show(enumerate(xs))"), "refused: there's no function named enumerate; did you mean numbered?");
});

// I705: other languages' list forms are told Ters's.
test("1 :: xs, [1, ...xs], 1 in xs, xs + [1] and append(xs, 1) are told Ters's", () => {
  const { fill } = session();
  assert.equal(fill("a", ["xs"], "show(1 :: xs)"), "refused: :: isn't Ters: a list with an item in front is cons(1, xs)");
  assert.equal(fill("b", ["xs"], "show([1, ...xs])"), "refused: ... isn't Ters: two lists join with append(a, b), as in append([1], xs)");
  assert.equal(fill("c", ["xs"], "show(1 in xs)"), "refused: x in xs isn't read: whether a list holds an item is contains(xs, 1), a text a part contains text(t, \"a\"), and a map a key has key(m, \"a\")");
  assert.equal(fill("d", ["xs"], "show(xs + [1])"), "refused: + adds numbers, and this is a List a: two lists join with append(a, b)");
  assert.equal(fill("e", ["xs"], "show(append(xs, 1))"), "refused: append needs List a here, and a number isn't one; append joins two lists, as in append(xs, [1])");
});

// I706: a method call or a field on a call's value is told the call.
test("sort(xs).reverse() and sort(xs).first are told Ters's", () => {
  const { fill } = session();
  assert.equal(fill("a", ["xs"], "show(sort(xs).reverse())"), "refused: there's no field named reverse: a function is called on the value, as in reverse(sort(xs))");
  assert.equal(fill("b", ["xs"], "show(map(xs, (x) => x).sum())"), "refused: there's no field named sum: a function is called on the value, as in sum(map(xs, (x) => x))");
  assert.equal(fill("c", ["xs"], "show(sort(xs).first)"), "refused: first is a pair's part, and this is a List: a list's first item is item at(xs, 0, stand-in)");
});

// I708: a text indexed, an if with no else inside a call, and other
// languages' Option and Result cases are told Ters's.
test("\"abc\"[0], show(if c then 1), Ok(1) and Just(1) are told Ters's", () => {
  const { fill } = session();
  assert.equal(fill("a", [], "show(\"abc\"[0])"), "refused: [0] isn't Ters: a text's characters are characters(t), as in item at(characters(t), 0, stand-in)");
  assert.equal(fill("b", [], "show(if true then 1)"), "refused: an if needs an else, as in if x > 1 then a else b (an action's else can be unit)");
  assert.equal(fill("c", [], "show(Ok(1))"), "refused: there's no function named Ok; did you mean done?");
  assert.equal(fill("d", [], "show(Just(1))"), "refused: there's no function named Just; did you mean some?");
});

// I707: a call of two inputs given them the other way round is told so.
test("drop(2, xs) and map(f, xs) are told the inputs go the other way round", () => {
  const { fill } = session();
  assert.equal(fill("a", ["xs"], "show(drop(2, xs))"), "refused: drop's inputs go the other way round: drop(xs, 2)");
  assert.equal(fill("b", ["xs"], "show(map((x) => x + 1, xs))"), "refused: map's inputs go the other way round: map(xs, (x) => x + 1)");
  assert.equal(fill("c", [], "show(repeated(3, \"ab\"))"), "refused: repeated's inputs go the other way round: repeated(\"ab\", 3)");
  assert.equal(fill("d", ["xs"], "show(drop(xs, \"a\"))"), "refused: drop needs Int here, got Text");
  // Each input fits its place alone: the state is misused, not swapped.
  assert.doesNotMatch(fill("e", [], "with state(0, () => { y = get state() ++ \"a\"; 3 })"), /other way round/);
});

// I709: a function written as its body alone, or as other languages
// write one, is told (x) => …
test("keep(xs, x > 1), (x) -> x, |x| x, fn x => x and =< are told Ters's", () => {
  const { fill } = session();
  assert.equal(fill("a", ["xs"], "show(keep(xs, x > 1))"), "refused: nothing is named x here: a function of x is written (x) => x > 1, as in keep(xs, (x) => x > 1)");
  assert.equal(fill("b", ["xs"], "show(map(xs, (x) -> x + 1))"), "refused: -> isn't Ters: a function is (x) => x + 1");
  assert.equal(fill("c", ["xs"], "show(map(xs, |x| x + 1))"), "refused: |x| isn't Ters: a function is (x) => x + 1");
  assert.equal(fill("d", ["xs"], "show(map(xs, fn x => x + 1))"), "refused: fn x => isn't Ters: a function is (x) => x + 1");
  assert.equal(fill("e", [], "show(1 =< 2)"), "refused: =< isn't Ters: at most is <=, as in x <= 1");
  assert.equal(fill("f", [], "show(y + 1)"), "refused: nothing is named y here");
});

// I710: an if's branches or a list's items of two types, and print given
// two texts, are told so, not told show(x).
test("if c then 1 else \"a\", [1, \"a\"] and print(\"a\", \"b\") are told what's wrong", () => {
  const { fill } = session();
  assert.equal(fill("a", [], "show(if true then 1 else \"a\")"), "refused: each branch gives the same type, and these give a number and Text");
  assert.equal(fill("b", [], "show(if true then \"b\" else 2)"), "refused: each branch gives the same type, and these give Text and a number");
  assert.equal(fill("c", [], "show([1, \"a\"])"), "refused: a list's items are of one type, and these are Text and a number");
  assert.equal(fill("d", [], "print(\"a\", \"b\")"), "refused: print takes 1 input, given 2; ++ joins texts, as in print(\"a\" ++ \"b\")");
  assert.equal(fill("e", [], "show(read number(1))"), "refused: read number needs Text here, and a number isn't one");
});

// I711: a field read with an operator after it names the field alone, and
// a text beside a value is told ++.
test("xs.length > 0 and print(\"n = \" n) are told what's wrong", () => {
  const { fill } = session();
  assert.equal(fill("a", ["xs"], "show(xs.length > 0)"), "refused: there's no field named length; length is a function: length(xs)");
  assert.equal(fill("b", ["p"], "show(p.nme + 1)"), "refused: there's no field named nme; did you mean name?");
  assert.equal(fill("c", ["n"], "print(\"n = \" n)"), "refused: a text and a value side by side: ++ joins texts, as in \"n = \" ++ show(n)");
});

// I712: other languages' operators, a hex number and a chained comparison
// are told Ters's.
test("1 < 2 < 3, <>, xor, &, <<, 0x1F, .. and #xs are told Ters's", () => {
  const { fill } = session();
  assert.equal(fill("a", [], "show(1 < 2 < 3)"), "refused: a comparison has two sides: 1 < 2 and 2 < 3, not 1 < 2 < 3");
  assert.equal(fill("b", [], "show(1 <> 2)"), "refused: <> isn't Ters: not equal is ≠, as in x ≠ 1");
  assert.equal(fill("c", [], "show(true xor false)"), "refused: xor isn't Ters: bits xor(a, b), or for two Bools a ≠ b");
  assert.equal(fill("d", [], "show(1 << 2)"), "refused: << isn't Ters: bits move with shifted up(x, n) and shifted down(x, n)");
  assert.equal(fill("e", [], "show(0x1F)"), "refused: 0x1F isn't Ters: a number is written in decimal, as in 31");
  assert.equal(fill("f", [], "show(\"a\" .. \"b\")"), "refused: .. isn't Ters: texts join with ++, as in \"a\" ++ \"b\"");
  assert.equal(fill("g", ["xs"], "show(#xs)"), "refused: # isn't Ters: a list's length is length(xs)");
  assert.match(fill("h", [], "show(1 < true)"), /^refused: nothing fits/);
});

// I713: a chain of method calls said "there's no field named filter((x) =>
// x > 2)"; := , a trailing comma and a + in front said what isn't read.
test("a chain of method calls, :=, a trailing comma and a + in front are told Ters's", () => {
  const { fill } = session();
  assert.equal(fill("a", ["xs"], "show(xs.map((x) => x * 2).filter((x) => x > 2))"), "refused: there's no field named filter: a function is called on the value, as in keep(map(xs, (x) => x * 2), (x) => x > 2)");
  assert.equal(fill("b", ["xs"], "xs.sort().reverse().length"), "refused: there's no field named length; length is a function: length(reverse(sort(xs)))");
  assert.match(fill("c", ["xs"], "\"a b\".split(\" \").map((w) => w)"), /as in map\(split\("a b", " "\), \(w\) => w\)/);
  assert.equal(fill("d", ["xs"], "y := 1; y"), "refused: := isn't Ters: a step names a value with =, as in y = 1; y + 1");
  assert.equal(fill("e", ["xs"], "show([1,])"), "refused: a comma after the last item isn't read: a list ends at its last item, as in [1, 2]");
  assert.equal(fill("f", ["xs"], "show(+1)"), "refused: a + in front isn't read: a number is written without one, as in 1");
});

// I714: x++ said "++ needs a value after it", xs!!0 "write not", an if
// with braces "isn't read as a whole", "a".len "no field named len".
test("x++, xs!!0, an if with braces, \"a\".len and Math.PI are told Ters's", () => {
  const { fill } = session();
  assert.equal(fill("a", ["x"], "show(x++)"), "refused: x++ isn't Ters: a name is given once: the next value is a new step, as in y = x + 1");
  assert.equal(fill("b", ["xs"], "show(xs!!0)"), "refused: !! isn't Ters: the item at a position is item at(xs, 0, stand-in)");
  assert.equal(fill("c", ["x"], "if (x > 1) { 1 } else { 2 }"), "refused: an if with braces isn't read: a choice of two is if c then a else b, as in if x > 1 then 1 else 2");
  assert.equal(fill("d", ["x"], "show(\"a\".len)"), "refused: there's no field named len: Ters's is length(\"a\")");
  assert.equal(fill("e", ["x"], "Math.PI"), "refused: there's no field named PI: π isn't named in the library; write 3.141592653589793");
});

// I715: join(xs, ",") was told a comma after its last item (the text
// blanked); xs.reduce(f, 0) was told reduce(xs, f, 0), which nothing has.
test("a text after a comma is an item, and reduce on a value is told a fold", () => {
  const { fill } = session();
  assert.equal(fill("a", ["xs"], "show(join(xs, \",\"))"), "refused: there's no function named join; did you mean join all, joined?");
  assert.equal(fill("b", ["xs"], "show(f(\"a\",))"), "refused: a comma after the last item isn't read: a list ends at its last item, as in [1, 2]");
  assert.match(fill("c", ["xs"], "show(xs.reduce((a, b) => a + b, 0))"), /no function named xs\.reduce: a fold is written over a type's cases/);
  assert.match(fill("d", ["xs"], "show(xs.map((x) => x).reduce((a, b) => a + b))"), /no field named reduce: a fold is written over a type's cases/);
  assert.equal(fill("e", ["xs"], "show(float(1))"), "refused: there's no function named float; did you mean as float64?");
});

// I716: xs.find(f) was told find(xs, f), a text's find; x.toFixed(2)
// toFixed(x, 2); "ab".trim() trim("ab") as if something had it.
test("a method given a function, toFixed, and a written value's method nothing has", () => {
  const { fill } = session();
  assert.equal(fill("a", ["xs"], "show(xs.find((x) => x > 1))"), "refused: there's no function named xs.find: a function is called on the value, as in first where(xs, (x) => x > 1)");
  assert.equal(fill("b", ["xs"], "show(xs.map((x) => x).find((x) => x > 1))"), "refused: there's no field named find: a function is called on the value, as in first where(map(xs, (x) => x), (x) => x > 1)");
  assert.equal(fill("c", ["x"], "show(x.toFixed(2))"), "refused: there's no function named x.toFixed: a function is called on the value, as in show decimals(x, 2)");
  assert.equal(fill("d", ["x"], "show(\"ab\".trim())"), "refused: there's no field named trim: a function is called on the value, as in trim(\"ab\"), though nothing is named trim");
  assert.equal(fill("e", ["x"], "show(\"ab\".find(\"a\"))"), "refused: there's no field named find: a function is called on the value, as in find(\"ab\", \"a\")");
});

// I717: xs[2:] was told take(drop(xs, 1), 2) whatever its numbers; case
// x of, <|, 1 `div` 2, typeof, x is None and m["a"] were told wrongly.
test("a slice with its own numbers, case of, <|, backquotes, typeof, is None and m[\"a\"]", () => {
  const { fill } = session();
  assert.equal(fill("a", ["xs"], "show(xs[2:])"), "refused: [2:] isn't Ters: a part of a list is drop(xs, 2)");
  assert.equal(fill("b", ["xs"], "show(sort(xs)[:2])"), "refused: [:2] isn't Ters: a part of a list is take(sort(xs), 2)");
  assert.equal(fill("c", ["x"], "show(case x of 1 -> 2)"), "refused: a match is written match x, then each case on a line below it, as in 1 → 2, and otherwise → 3");
  assert.equal(fill("d", ["xs"], "show(sum <| xs)"), "refused: <| isn't Ters: call the function on it, as in sum(xs)");
  assert.equal(fill("e", ["x"], "show(x `div` 2)"), "refused: `div` isn't Ters: whole division is quotient(a, b)");
  assert.equal(fill("f", ["x"], "show(typeof x)"), "refused: typeof isn't Ters: a type is known before the program runs, not asked of a value: a match tells a type's cases apart");
  assert.equal(fill("g", ["x"], "show(x is None)"), "refused: is None isn't Ters: an Option with no value is none: x = none tests it");
  assert.equal(fill("h", ["m"], "show(m[\"a\"])"), "refused: [\"a\"] isn't Ters: a map's value for a key is value at(m, \"a\")");
});

// I718: 1e400 was read as Infinity, which the view wrote and couldn't read
// back; 0b101, t.0, fst(t) and Nil said what isn't read.
test("a number past Float64, 0b101, t.0, fst(t) and Nil", () => {
  const { fill } = session();
  assert.equal(fill("a", ["x"], "show(1e400)"), "refused: 1e400 is past the largest number a Float64 holds, about 1.8e308");
  assert.equal(fill("b", ["x"], "show(0b101)"), "refused: 0b101 isn't Ters: a number is written in decimal, as in 5");
  assert.equal(fill("c", ["t"], "show(t.0)"), "refused: .0 isn't Ters: a tuple's parts are named, as in t.first");
  assert.equal(fill("d", ["t"], "show(t._2)"), "refused: ._2 isn't Ters: a tuple's parts are named, as in t.second");
  assert.equal(fill("e", ["t"], "show(snd(t))"), "refused: there's no function named snd: a pair's parts are named, as in t.second");
  assert.equal(fill("f", ["t"], "show(Nil)"), "refused: there's no Nil in Ters: an empty list is []");
  assert.equal(fill("g", ["t"], "show(1.5)"), "g(t) = show(1.5)");
});

// I719: a Text where a number or a List goes said only "add needs Int
// here, got Text" and "reverse needs List a here, got Text".
test("a Text where a number or a List goes is told so", () => {
  const { fill } = session();
  assert.equal(fill("a", ["x"], "show(length(\"abc\") + \"a\")"), "refused: add works only on a Number, and a Text isn't one; ++ joins texts, as in show(1) ++ \"a\"");
  assert.equal(fill("b", ["x"], "show(reverse(\"abc\"))"), "refused: reverse needs List a here, got Text; a Text isn't a List: characters(t) lists its characters");
});

// I720: "a" in "abc" was said as a text and a value side by side, then
// "“in” isn't read"; "a".padStart(3, " ") as padStart, which nothing has.
test("a text in a text, and padStart, are told Ters's", () => {
  const { fill } = session();
  assert.equal(fill("a", ["x"], "show(\"a\" in \"abc\")"), "refused: x in xs isn't read: whether a list holds an item is contains(xs, 1), a text a part contains text(t, \"a\"), and a map a key has key(m, \"a\")");
  assert.equal(fill("b", ["x"], "show(\"a\".padStart(3, \" \"))"), "refused: there's no field named padStart: a function is called on the value, as in padded start(\"a\", 3, \" \")");
});

// I721: f(x) = x + 1 said "no function named f; did you mean curry?" (and
// with a step after it "no data type has the cases f"), a trailing ;
// "expected a value at 1", and a comment "// isn't Ters: whole division".
test("a function written as a step, a trailing ;, and a comment", () => {
  const { fill } = session();
  const said = "refused: f(x) = … isn't read in a body: a step names a function, as in f = (x) => x + 1; f(1), or Make a definition makes one beside this";
  assert.equal(fill("a", ["x"], "f(x) = x + 1"), said);
  assert.equal(fill("b", ["x"], "f(x) = x + 1; f(2)"), said);
  assert.equal(fill("c", ["x"], "show(1); show(2);"), "refused: a ; stands between two steps, and nothing follows the last one, as in y = 1; y + 1");
  assert.equal(fill("d", ["x"], "show(1) // the answer"), "refused: a comment isn't read in a value: it goes in the node's Comment field");
  assert.equal(fill("e", ["x"], "show(7 // 2)"), "refused: // isn't Ters: whole division is quotient(7, 2)");
  assert.equal(fill("f", ["x"], "show(x -- 1)"), "f(x) = show(x − −1)");
});

// I722: other languages' ifs and matches said "nothing is named if x",
// not x > 1 "more than needs Bool here", panic("e") "no function named".
test("other languages' if, match, try and panic, and not x > 1", () => {
  const { fill } = session();
  const choice = "refused: a choice of two is if c then a else b, as in if x > 1 then 1 else 2";
  assert.equal(fill("a", ["x"], "if x > 1: 1 else: 2"), choice);
  assert.equal(fill("b", ["x"], "if x > 1 { 1 } else { 2 }"), choice);
  assert.equal(fill("c", ["x"], "if x > 1 then 1 else 2 end"), choice);
  assert.equal(fill("d", ["x"], "match x with 1 -> 2"), "refused: a match is written match x, then each case on a line below it, as in 1 → 2, and otherwise → 3");
  assert.match(fill("e", ["x"], "try show(1)"), /^refused: Ters has no exceptions: abort\(reason\)/);
  assert.equal(fill("f", ["x"], "panic(\"e\")"), "refused: there's no function named panic; did you mean abort?");
  assert.equal(fill("g", ["x"], "not x > 1"), "refused: not x > 1 reads as (not x) > 1: write not (x > 1)");
  assert.equal(fill("h", ["x"], "if x > 1 then \"a: b\" else \"c\""), "h(x) =\nif x > 1 then \"a: b\" else \"c\"");
});

// I723: xs.head said only that head belongs to one case of List,
// xs.isEmpty that no field has the name, xs[0..2] item at.
test("xs.head, xs.isEmpty, xs.zip and xs[0..2] are told Ters's", () => {
  const { fill } = session();
  assert.equal(fill("a", ["xs"], "show(xs.head)"), "refused: head belongs to one case of List; use a match to reach it, or say in the other cases that their field is the same one; the first item is item at(xs, 0, stand-in), the rest drop(xs, 1)");
  assert.equal(fill("b", ["xs"], "show(xs.isEmpty)"), "refused: there's no field named isEmpty: a list is empty when xs = []");
  assert.equal(fill("c", ["xs"], "show(xs.zip(xs))"), "refused: there's no function named xs.zip: a function is called on the value, as in zipped(xs, xs)");
  assert.equal(fill("d", ["xs"], "show(xs[0..2])"), "refused: [0..2] isn't Ters: a part of a list is take(drop(xs, 0), 2)");
});

// I724: a pipe was told sum(map(xs, f)) whatever was piped, a return in a
// function's braces "nothing is named return x", and a value where map
// takes a function only "map needs (a) -> b here, got Text".
test("a pipe as its call, a return in braces, and a value where a function goes", () => {
  const { fill } = session();
  assert.equal(fill("a", ["xs"], "show(xs |> map((x) => x))"), "refused: |> isn't Ters: call the function on it, as in map(xs, (x) => x)");
  assert.equal(fill("b", ["xs"], "show(sort(xs) |> reverse)"), "refused: |> isn't Ters: call the function on it, as in reverse(sort(xs))");
  assert.equal(fill("c", ["xs"], "show(map(xs, (x) => { return x + 1 }))"), "refused: Ters has no return: a definition's body is its value, as in f(x) = x + 1");
  assert.equal(fill("d", ["xs", "x"], "show(map(xs, show(x)))"), "refused: map takes a function here, and show(x) is a value: write it as one, as in (x) => show(x)");
  assert.equal(fill("e", ["xs"], "show(map(xs, () => 1))"), "refused: map needs (a) -> b here, got () -> a; the function map is given takes one input, as in (x) => …");
});

// I725: a map's methods were told a name nothing has (k.delete(1) as
// delete(k, 1), k.getOrDefault(1, 0) as getOrDefault(k, 1, 0)).
test("a map's methods point at Ters's map functions", () => {
  const { fill } = session();
  assert.equal(fill("a", ["k"], "show(k.delete(1))"), "refused: there's no function named k.delete: a function is called on the value, as in remove key(k, 1)");
  assert.equal(fill("b", ["k"], "show(k.containsKey(1))"), "refused: there's no function named k.containsKey: a function is called on the value, as in has key(k, 1)");
  assert.equal(fill("c", ["k"], "show(k.items())"), "refused: there's no function named k.items: a function is called on the value, as in entries of(k)");
  assert.equal(fill("d", ["k"], "show(k.getOrDefault(1, 0))"), "refused: there's no function named k.getOrDefault: a key's value with a default is first(value at(k, 1), else 0)");
  assert.equal(fill("e", ["k"], "show(k.isNotEmpty())"), "refused: there's no function named k.isNotEmpty: a list has items when k ≠ []");
  assert.equal(fill("f", ["k"], "show(dict())"), "refused: there's no function named dict; did you mean as map?");
  assert.equal(fill("g", ["k"], "show(k.toDouble())"), "refused: there's no function named k.toDouble: a function is called on the value, as in as float64(k)");
  assert.equal(fill("h", ["k"], "show(k.has(1))"), "refused: there's no function named k.has: a function is called on the value, as in has key(k, 1)");
});

// I726: x as Int said only that nothing is named x as Int, and abs -1
// "nothing fits whichever show, subtract or abs is meant".
test("a cast as a function, and a function before a minus", () => {
  const { fill } = session();
  assert.equal(fill("a", ["x"], "show(x as Int)"), "refused: x as Int isn't read: a cast is a function, as in as int(x)");
  assert.equal(fill("b", ["x"], "show(x as Double)"), "refused: x as Double isn't read: a cast is a function, as in as float64(x)");
  assert.equal(fill("c", ["x"], "show(abs -1)"), "refused: abs -1 reads as abs minus 1: a function's inputs go in parentheses, as in abs(-1)");
  assert.equal(fill("d", ["x"], "show(x - 1)"), "d(x) = show(x − 1)");
});

// I727: x is 1 said "nothing is named x is 1", new Map() "there's no
// function named new Map", """a""" "unexpected text" and r"a" "no case
// named r".
test("is, new, triple quotes and raw texts as Ters writes them", () => {
  const { fill } = session();
  assert.equal(fill("a", ["x"], "show(x is 1)"), "refused: is isn't Ters: equality is =, as in x = 1");
  assert.equal(fill("b", ["x"], "show(x is not 1)"), "refused: is not isn't Ters: not equal is ≠, as in x ≠ 1");
  assert.equal(fill("c", ["x"], "show(new Map())"), "refused: new isn't Ters: call the function alone, as in f(1); an empty map is empty map, an empty set empty set");
  assert.equal(fill("d", ["x"], 'show("""a""")'), 'refused: """…""" isn\'t Ters: a text is in one pair of double quotes, and a line break in it is \\n, as in "a\\nb"');
  assert.equal(fill("e", ["x"], 'show(r"a")'), 'refused: r"…" isn\'t Ters: a text is in double quotes, and a \\ in it is written \\\\');
  assert.equal(fill("f", ["x"], 'show("a\\nb")'), 'f(x) = show("a\\nb")');
});

// I728: Python's list methods and divmod were told a name nothing has
// (xs.pop() as pop(xs), xs.insert(0, 1) as insert(xs, 0, 1)).
test("a list's methods that change it in place, insert, extend, divmod and isinstance", () => {
  const { fill } = session();
  assert.equal(fill("a", ["xs"], "show(xs.pop())"), "refused: there's no function named xs.pop: a list is never changed in place: its last item is item at(reverse(xs), 0, stand-in), the rest take(xs, length(xs) − 1)");
  assert.equal(fill("b", ["xs"], "show(xs.clear())"), "refused: there's no function named xs.clear: a list is never changed in place: an empty one is []");
  assert.equal(fill("c", ["xs"], "show(xs.copy())"), "refused: there's no function named xs.copy: a list is never changed in place, so xs needs no copy");
  assert.equal(fill("d", ["xs"], "show(xs.insert(0, 1))"), "refused: there's no function named xs.insert: a function is called on the value, as in inserted at(xs, 0, 1)");
  assert.equal(fill("e", ["xs"], "show(xs.extend([1]))"), "refused: there's no function named xs.extend: a function is called on the value, as in append(xs, [1])");
  assert.equal(fill("f", ["x"], "show(divmod(x, 2))"), "refused: there's no function named divmod; did you mean quotient, remainder?");
  assert.equal(fill("g", ["x"], "show(isinstance(x, int))"), "refused: isinstance isn't Ters: a type is known before the program runs, not asked of a value: a match tells a type's cases apart");
});

// I729: () where unit goes was told "a choice of two is if c then a else
// b" or "expected a value" (Language lane's big117).
test("() is told to be written unit", () => {
  const { fill } = session();
  const unit = "refused: () isn't Ters's unit: write unit, as in if x = 0 then unit else print(\"a\")";
  assert.equal(fill("a", ["x"], 'evens = (n) => if n = 0 then () else evens(n - 1); evens(x)'), unit);
  assert.equal(fill("b", ["x"], 'if x = 0 then print("a") else ();'), unit);
  assert.equal(fill("c", ["x"], 'print("a"); rest(())'), unit);
  assert.equal(fill("d", ["x"], "show(now())"), "d(x) = show(now())");
});

// I730: let y = 1 in y was told "x in xs isn't read", 1 to 5 range
// from(1, 4) whatever its numbers, xs.at(-1) item at(xs, -1), xs.last
// only that there's no field named last, xs.first only the Tuples.
test("let, ranges with their numbers, and a list's last and first", () => {
  const { fill } = session();
  assert.equal(fill("a", ["x"], "show(let y = 1 in y)"), "refused: let isn't Ters: a step is written y = 1; y + 1");
  assert.equal(fill("b", ["x"], "show(1 to 5)"), "refused: 1 to 5 isn't Ters: the Ints from 1 to 5 are range from(1, 6), the end left out");
  assert.equal(fill("c", ["x"], "show(1 until 5)"), "refused: 1 until 5 isn't Ters: the Ints from 1 up to 5 are range from(1, 5), the end left out");
  assert.equal(fill("d", ["xs"], "show(xs.at(-1))"), "refused: there's no function named xs.at: the last item is item at(reverse(xs), 0, stand-in)");
  assert.equal(fill("e", ["xs"], "show(xs.last)"), "refused: there's no field named last: the last item is item at(reverse(xs), 0, stand-in)");
  assert.match(fill("f", ["xs"], "show(xs.first)"), /; if xs is a list, its first item is item at\(xs, 0, stand-in\)$/);
});

// I731: xs.sort((a, b) => a - b) was told sort(xs, …), which takes one
// input; xs.slice(1) slice(xs, 1), which takes three; Array.from(xs)
// from(Array, xs); xs.flat() flat(xs).
test("a sort given a comparison, a slice from a position, Array.from and flat", () => {
  const { fill } = session();
  assert.equal(fill("a", ["xs"], "show(xs.sort((a, b) => a - b))"), "refused: there's no function named xs.sort: sort(xs) puts numbers in order by value, and sort with(xs, (a, b) => compare(b, a)) takes a function giving an Order");
  assert.equal(fill("b", ["xs"], "show(xs.slice(1))"), "refused: there's no function named xs.slice: a list's items from 1 on are drop(xs, 1), a text's characters from 1 on are slice(xs, 1, length(xs))");
  assert.equal(fill("c", ["x"], "show(x.substring(1))"), "refused: there's no function named x.substring: a text's characters from 1 on are slice(x, 1, length(x))");
  assert.equal(fill("d", ["xs"], "show(Array.from(xs))"), "refused: there's no function named Array.from: a list needs no making: xs is used as it is");
  assert.equal(fill("e", ["xs"], "show(Array.of(1, 2))"), "refused: there's no function named Array.of: a list is written [1, 2]");
  assert.equal(fill("f", ["xs"], "show(xs.flat())"), "refused: there's no function named xs.flat: a function is called on the value, as in flatten(xs)");
});

// I732: Ruby's forms: xs.empty? was told "a choice of two is if x < 1
// then a else b", x.to_s and xs.uniq only that no field has the name,
// puts x that nothing is named puts x, xs.size only Queue and File info.
test("Ruby's question methods, to_s, uniq, puts and size", () => {
  const { fill } = session();
  assert.equal(fill("a", ["xs"], "show(xs.empty?)"), "refused: xs.empty? isn't Ters: a question about a value is a comparison or a function's answer, as in xs = []");
  assert.equal(fill("b", ["x"], "show(x.even?)"), "refused: x.even? isn't Ters: a question about a value is a comparison or a function's answer, as in remainder(x, 2) = 0");
  assert.equal(fill("c", ["x"], "show(x.to_s)"), "refused: there's no field named to_s: Ters's is show(x)");
  assert.equal(fill("d", ["xs"], "show(xs.uniq)"), "refused: there's no field named uniq: Ters's is as set(xs)");
  assert.equal(fill("e", ["x"], "show(puts x)"), "refused: nothing is named puts x here: a function's inputs go in parentheses, as in print(x)");
  assert.match(fill("f", ["xs"], "show(xs.size)"), /; if xs is a list, its length is length\(xs\)$/);
});

// I733: 2.0 kg·m/s² said "nothing is named m here": a unit word stopped
// at the ·, so a unit with no name of its own didn't read back as the view
// prints it.
test("a unit with · in it reads back as the view prints it", () => {
  const { fill } = session();
  assert.equal(fill("a", ["x"], "show(2.0 kg·m/s²)"), "a(x) = show(2 N)");
  assert.equal(fill("b", ["x"], "show(2.0 kg·m)"), "b(x) = show(2 m·kg)");
  assert.equal(fill("c", ["x"], "show(1.0 m²·kg/s²)"), "c(x) = show(1 J)");
  assert.equal(fill("d", ["x"], "show(2.0 m · 3.0 m)"), "d(x) = show(2 m · 3 m)");
});

// I734: add(seen, x) with seen a Set said "nothing fits whichever add …
// is meant: add works only on a Number …" (Language lane's Dijkstra
// probe); a set's is add item, a map's put, a list's append.
test("add on a set, a map or a list names their own function", () => {
  const { fill } = session();
  assert.equal(fill("a", ["x"], 's = as set(["a"]); show(add(s, "b"))'), "refused: add adds numbers: an item goes into a set with add item(s, x)");
  assert.equal(fill("b", ["x"], "show(add(as set([1]), 2))"), "refused: add adds numbers: an item goes into a set with add item(s, x)");
  assert.equal(fill("c", ["x"], "show(add(empty map, 1))"), "refused: add adds numbers: a key's value goes into a map with put(m, k, v)");
  assert.equal(fill("d", ["x"], 'show(add(["a"], "b"))'), "refused: add adds numbers: an item goes on a list with append(xs, [x])");
  assert.equal(fill("e", ["x"], "show(add(1, 2))"), "e(x) = show(1 + 2)");
});

// I735: typing slips said something else: [1, 2) "a ) with no ( before
// it", "a) "no case named show", (, 1) "expected a value at 1", 1 2
// "unexpected text", keep(xs, x > 1) "needs (a) -[Choice]-> Bool, got
// Bool" with no hint.
test("a bracket closed by another, an open quote, a stray comma, two numbers side by side", () => {
  const { fill } = session();
  assert.equal(fill("a", ["x"], "show([1, 2)"), "refused: a [ is closed by ], not )");
  assert.equal(fill("b", ["x"], 'show("a)'), 'refused: a " isn\'t closed: a text ends with ", as in "a"');
  assert.equal(fill("c", ["x"], "show(, 1)"), "refused: a comma with nothing before it: inputs and items are written a, b");
  assert.equal(fill("d", ["x"], "show(1 2)"), "refused: 1 2 is two values side by side: inputs and items are written with commas, as in [1, 2]");
  assert.equal(fill("e", ["xs", "x"], "show(keep(xs, x > 1))"), "refused: keep takes a function here, and x > 1 is a value: write it as one, as in (x) => x > 1");
  assert.equal(fill("f", ["x"], 'show("say \\"hi\\"")'), 'f(x) = show("say \\"hi\\"")');
});

// I736: fst (1, 2) was told "1, 2.first", (+) "+ needs a value after it",
// [x | x <- xs] "| isn't Ters: texts join with ++", sqrt 2.0 "no case
// named sqrt 2".
test("Haskell's pair parts, operator sections, comprehensions and a call by a space", () => {
  const { fill } = session();
  assert.equal(fill("a", ["x"], "show(fst (1, 2))"), "refused: there's no function named fst: a pair's parts are named, as in (1, 2).first");
  assert.equal(fill("b", ["xs"], "show(foldl (+) 0 xs)"), "refused: an operator alone isn't a function: write one, as in (a, b) => a + b");
  assert.equal(fill("c", ["xs"], "show([x | x <- xs])"), "refused: a list made from another is map(xs, (x) => …), and keep(xs, (x) => …) keeps some of it");
  assert.equal(fill("d", ["x"], "show(sqrt 2.0)"), "refused: sqrt 2.0 isn't read: a function's inputs go in parentheses, as in sqrt(2.0)");
  assert.equal(fill("e", ["x"], "show(2.0 m)"), "e(x) = show(2 m)");
});

// I737: k > 1 and all(map(…)) was told "and needs Bool here, got List
// (List Bool)".
test("all(…) where a Bool goes names all pass", () => {
  const { fill } = session();
  const msg = "refused: all(…) isn't a question: whether every item passes is all pass(xs, (x) => …), any pass for some";
  assert.equal(fill("a", ["xs", "x"], "show(x > 1 and all(map(xs, (d) => d < 2)))"), msg);
  assert.equal(fill("b", ["xs"], "show(not all(xs))"), msg);
  assert.equal(fill("c", ["xs"], "show(all(xs) or true)"), msg);
  assert.equal(fill("d", ["xs"], "show(all pass(xs, (d) => d < 2))"), "d(xs) = show(‹all pass›(xs, (d) => d < 2))");
});

// I738: head xs said only "nothing is named head xs here".
test("Haskell's list words with their input by a space", () => {
  const { fill } = session();
  assert.equal(fill("a", ["xs"], "show(head xs)"), "refused: head xs isn't read: a list's first item is item at(xs, 0, stand-in)");
  assert.equal(fill("b", ["xs"], "show(tail xs)"), "refused: tail xs isn't read: a list without its first item is drop(xs, 1)");
  assert.equal(fill("c", ["xs"], "show(null xs)"), "refused: null xs isn't read: whether a list is empty is xs = []");
  assert.equal(fill("d", ["xs"], "show(init xs)"), "refused: init xs isn't read: a list without its last item is take(xs, length(xs) - 1)");
});

// I739: as list(s) on a Set was asked "did you mean as int?".
test("as list names items of and entries of", () => {
  const { fill } = session();
  assert.equal(fill("a", ["xs"], "show(as list(as set(xs)))"), "refused: there's no function named as list: a set's items as a list are items of(as set(xs)), a map's entries of(as set(xs))");
  assert.equal(fill("b", ["xs"], "show(items of(as set(xs)))"), "b(xs) = show(‹items of›(‹as set›(xs)))");
});

// I740: item at with two inputs over the program's own words led with the
// html module's words ("sort by needs List a here, got Html").
test("a List's item at with two inputs leads whichever words is meant", () => {
  const { fill } = session();
  fill("words", ["t"], 'split(t, " ")');
  const msg = "refused: item at takes 3 inputs, given 2 (a List's item at takes what it gives past the end too, as in item at(xs, i, stand-in))";
  assert.equal(fill("a", ["x"], 'show(first(value of(item at(sort by(words(x), (w) => length(w)), 0)), else ""))'), msg);
  assert.equal(fill("b", ["x"], "show(item at(sort by(words(x), (w) => length(w)), 0, \"\"))"), 'b(x) = show(‹item at›(‹sort by›(words(x), (w) => length(w)), 0, ""))');
});

// I741: map(xs, x * 2) led with "nothing fits whichever show or multiply
// is meant: map needs a function (a) -> b here, and a number isn't one; …".
test("a value where a function goes is written as one", () => {
  const { fill } = session();
  assert.equal(fill("a", ["xs", "x"], "show(map(xs, x * 2))"), "refused: map takes a function here, and x * 2 is a value: write it as one, as in (x) => x * 2");
  assert.equal(fill("b", ["xs", "x"], "show(keep(xs, x > 1))"), "refused: keep takes a function here, and x > 1 is a value: write it as one, as in (x) => x > 1");
  assert.equal(fill("c", ["xs", "x"], "show(sort by(xs, length(x)))"), "refused: sort by takes a function here, and length(x) is a value: write it as one, as in (x) => length(x)");
  assert.equal(fill("d", ["xs"], "show(map(xs, (x) => x * 2))"), "d(xs) = show(map(xs, (x) => x · 2))");
});

// I742: 1 < x < 2 was told "1 < x and x < 3", x ?: 1 "a choice of two",
// x =/= 1 "isn't read as a whole".
test("a chained comparison with its own sides, ?: and =/=", () => {
  const { fill } = session();
  assert.equal(fill("a", ["x"], "show(1 < x < 2)"), "refused: a comparison has two sides: 1 < x and x < 2, not 1 < x < 2");
  assert.equal(fill("b", ["x"], "show(x ?: 1)"), "refused: ?: isn't Ters: a default where there may be no answer is first(x, else 0)");
  assert.equal(fill("c", ["x"], "show(x =/= 1)"), "refused: =/= isn't Ters: not equal is ≠, as in x ≠ 1");
});

// I743: a search's default that is a function was refused, "first needs
// () -> a here, got (a) -> a": a lambda with inputs is given by name too.
test("a function as first's default is given by name", () => {
  const { fill } = session();
  const view = "show(first(‹value at›(‹as map›([(1, (y) => y + 1)]), x), else (y) => y + 0)(2))";
  assert.equal(fill("a", ["x"], "show(first(value at(as map([(1, (y) => y + 1)]), x), else (y) => y + 0)(2))"), `a(x) =\n${view}`);
  assert.equal(fill("b", ["x"], "show(first(value at(as map([(1, (y) => y + 1)]), x), else () => (y) => y + 0)(2))"), `b(x) =\n${view}`);
});

// I744: set(xs), Python's set of a list, was told set's field paths.
test("set of a list names as set", () => {
  const { fill } = session();
  assert.equal(fill("a", ["xs"], "show(set(xs))"), "refused: set changes a field of a record: a list's items as a set are as set(xs), and an empty set is empty set");
  assert.equal(fill("b", ["xs"], "show(length(set(map(xs, (y) => y + 1))))"), "refused: set changes a field of a record: a list's items as a set are as set(map(xs, (y) => y + 1)), and an empty set is empty set");
  assert.equal(fill("c", ["xs"], "show(set())"), "refused: set changes a field of a record: an empty set is empty set");
});

// I745: sum(xs) / xs.length was told length(sum(xs) / xs).
test("a field's value is the operand just before the dot", () => {
  const { fill } = session();
  assert.equal(fill("a", ["xs"], "show(sum(xs) / xs.length)"), "refused: there's no field named length; length is a function: length(xs)");
  assert.equal(fill("b", ["xs"], "show(1 + map(xs, (y) => y).length)"), "refused: there's no field named length; length is a function: length(map(xs, (y) => y))");
  assert.equal(fill("c", ["xs", "x"], "show(x > 1 and xs.length > 0)"), "refused: there's no field named length; length is a function: length(xs)");
  assert.equal(fill("d", ["xs"], 'show(1 + "a-b".length)'), 'refused: there\'s no field named length; length is a function: length("a-b")');
});

// I746: func(y) { y } and fun(y) -> y said "no case named func".
test("other languages' function words", () => {
  const { fill } = session();
  assert.equal(fill("a", ["xs"], "show(map(xs, func(y) { y + 1 }))"), "refused: a function is (x) => x + 1");
  assert.equal(fill("b", ["xs"], "show(fun(y) -> y)"), "refused: a function is (x) => x + 1");
  fill("fn", ["t"], "t + 1");
  assert.equal(fill("d", ["x"], "show(fn(x))"), "d(x) = show(fn(x))");
});

// I747: x.toString() crashed the Fill box, "inPlace.startsWith is not a
// function": a hint table read Object's own toString.
test("Object's own names are no hint's keys", () => {
  const { fill } = session();
  assert.equal(fill("a", ["x"], "show(x.toString())"), "refused: there's no function named x.toString: a function is called on the value, as in show(x)");
  assert.equal(fill("b", ["x"], "show(constructor(x))"), "refused: there's no function named constructor");
  assert.equal(fill("c", ["x"], "show(x as constructor)"), "refused: nothing is named x as constructor here");
});

// I748: area(biggest(xs)), biggest the program's own giving a Shape, was
// kept only as Area's case, "area needs (a) -> Float64 here, got Shape":
// the operation was taken to be called on the Area record.
test("an operation named as its case is called on a value its call gives", () => {
  const { s, fill } = session();
  s.define("Shape", "type", [], "circle(r: Float64)");
  s.define("Area", "interface", ["a"], "area: (a) -> Float64");
  s.define("shape area", "value", []);
  s.replace(/□#(\w+)/.exec(s.view("shape area"))![1], "area((s) => s.r * s.r)");
  fill("biggest", ["xs"], "item at(xs, 0, circle(1.0))");
  assert.equal(fill("a", ["xs"], "show(area(biggest(xs)))"), "a(xs) = show(area(biggest(xs)))");
  assert.equal(fill("b", [], "show(area(circle(2.0)))"), "b() = show(area(circle(2)))");
});

// I749: two calls of length(w) were told "reads as a List, a List or as a
// Text, a Text"; while k > 0 do k "nothing is named while k here".
test("a type said once per reading, and while told as a loop", () => {
  const { fill } = session();
  assert.equal(fill("a", ["xs"], "length(xs) + length(xs)"), "refused: length(xs) + length(xs) reads as a List or as a Text: a field or a function more than one type has, on a value whose type nothing settles yet. Give `as` (\"List\" or \"Text\"), or settle the type first");
  assert.equal(fill("b", ["x"], "show(while x > 0 do x)"), "refused: Ters has no loops: a function calls itself, or map, keep or for each goes over a list");
  assert.equal(fill("c", ["x"], "show(while x > 0: x)"), "refused: Ters has no loops: a function calls itself, or map, keep or for each goes over a list");
});

// I1100: xs.sum() + 1 said "there's no field named sum() + 1".
test("a method call before an operator is told as the call", () => {
  const { fill } = session();
  assert.equal(fill("a", ["xs"], "show(xs.sum() + 1)"), "refused: there's no field named sum: a function is called on the value, as in sum(xs)");
  assert.equal(fill("b", ["xs"], "show(xs.indexOf(1) >= 0)"), "refused: there's no field named indexOf: a function is called on the value, as in position of(xs, 1)");
  assert.equal(fill("c", ["x"], 'show(x.startsWith("a") or false)'), 'refused: there\'s no field named startsWith: a function is called on the value, as in starts with(x, "a")');
});

// I1101: not xs.isEmpty() was told "a list is empty when not xs = []",
// -xs.sum() "no function named -xs.sum".
test("a not or minus before a method call is left out of the value", () => {
  const { fill } = session();
  assert.equal(fill("a", ["xs"], "show(not xs.isEmpty())"), "refused: there's no function named xs.isEmpty: a list is empty when xs = []");
  assert.equal(fill("b", ["xs"], "show(-xs.sum())"), "refused: there's no function named xs.sum: a function is called on the value, as in sum(xs)");
  assert.equal(fill("c", ["x"], 'show(not x.startsWith("a"))'), 'refused: there\'s no function named x.startsWith: a function is called on the value, as in starts with(x, "a")');
});

// I1102: x.upper() ++ "a" said "++ needs a value after it": the text
// after the operator was blanked out.
test("an operator before a text has a value after it", () => {
  const { fill } = session();
  assert.equal(fill("a", ["x"], 'show(x.upper() ++ "a")'), "refused: there's no field named upper: a function is called on the value, as in uppercase(x)");
  assert.equal(fill("b", ["x"], 'show(x.upper() + "a")'), "refused: there's no field named upper: a function is called on the value, as in uppercase(x)");
});

// I1103: isNaN(x) said only that there's no function named isNaN.
test("isNaN and isFinite are told a Float64 is always finite", () => {
  const { fill } = session();
  assert.equal(fill("a", ["x"], "show(isNaN(x))"), "refused: there's no function named isNaN: a Float64 is always finite: there's no not-a-number or infinity to check; a bound with no end is an Extended");
  assert.equal(fill("b", ["x"], "show(math.isnan(x))"), "refused: there's no function named math.isnan: a Float64 is always finite: there's no not-a-number or infinity to check; a bound with no end is an Extended");
  assert.equal(fill("c", ["x"], "show(x.isNaN())"), "refused: there's no function named x.isNaN: a Float64 is always finite: there's no not-a-number or infinity to check; a bound with no end is an Extended");
});

// I1104: absolute(-3) said only that there's no function named absolute,
// absolute value(-3) was told abs(value(-3)).
test("absolute and absolute value are told abs", () => {
  const { fill } = session();
  assert.equal(fill("a", [], "show(absolute(-3))"), "refused: there's no function named absolute; did you mean abs?");
  assert.equal(fill("b", [], "show(absolute value(-3))"), "refused: there's no function named absolute value; did you mean abs?");
});

// I1106: xs.count(1) was told count(xs, 1), and count counts a search's
// answers.
test("a count method is told length of keep", () => {
  const { fill } = session();
  assert.equal(fill("a", ["xs"], "show(xs.count(1))"), "refused: there's no function named xs.count: how many items are 1 is length(keep(xs, (y) => y = 1))");
  assert.equal(fill("b", ["xs"], "show(xs.count((y) => y > 1))"), "refused: there's no function named xs.count: how many items pass is length(keep(xs, (y) => y > 1))");
  assert.equal(fill("c", ["x"], 'show(x.count("a"))'), 'refused: there\'s no function named x.count: how many times a text holds a part is length(find(x, "a"))');
  assert.equal(fill("d", ["xs"], "show(count(xs, 1))"), "refused: count takes 1 input, given 2: it counts a search's answers; how many items pass is length(keep(xs, (x) => …))");
});

// I1107: while (true) {} was told the set and map braces.
test("while (true) {} and loop {} are told there are no loops", () => {
  const { fill } = session();
  assert.equal(fill("a", [], "show(while (true) {})"), "refused: Ters has no loops: a function calls itself, or map, keep or for each goes over a list");
  assert.equal(fill("b", [], "show(loop {})"), "refused: Ters has no loops: a function calls itself, or map, keep or for each goes over a list");
});

// I1108: xs.head with no xs said only "nothing is named xs here".
test("head and tail on a name nothing has are told the Ters form", () => {
  const { fill } = session();
  assert.equal(fill("a", ["x"], "show(xs.head)"), "refused: nothing is named xs here: a list's first item is item at(xs, 0, stand-in); did you mean x?");
  assert.equal(fill("b", ["x"], "show(xs.tail)"), "refused: nothing is named xs here: a list's rest is drop(xs, 1); did you mean x?");
});

// I1109: xs.head + 1 with no xs said "after .head, “+ 1” isn't read: no
// operator starts it".
test("a field read before an operator on a name nothing has says the name", () => {
  const { fill } = session();
  assert.equal(fill("a", ["x"], "show(xs.head + 1)"), "refused: nothing is named xs here: a list's first item is item at(xs, 0, stand-in); did you mean x?");
  assert.equal(fill("b", ["x"], "show(xs.first > 2)"), "refused: nothing is named xs here; did you mean x?");
});

// I1110: d(a, b) = a * 1e300 / b made 1e300 an Int, so d(1.5, 2.0) was
// refused and told d(2.0, 1.5).
test("a long whole number in a definition follows its use", () => {
  const { s, fill } = session();
  assert.equal(fill("d", ["a", "b"], "a * 1e300 / b"), "d(a, b) = a · 1e+300 / b");
  assert.equal(fill("m", [], "show(d(1.5, 2.0))"), "m() = show(d(1.5, 2))");
  assert.equal(fill("f", ["a"], "a + 9007199254740993"), "f(a) = a + 9007199254740993");
  assert.match(s.eval("f(1.5)"), /^= 9007199254740994\.5\b/);
  // And a whole number with a point isn't moved where an Int goes.
  fill("q", ["a", "b"], "show(sqrt(b)) ++ show(take([1], a))");
  assert.equal(fill("n", [], "show(q(1.5, 2.0))"), "refused: q needs an Int here, and a number with a fraction part can't be one");
  assert.equal(fill("o", [], "show(q(1.5, 2))"), "refused: q's inputs go the other way round: q(2, 1.5)");
});

// I1111: trim(x) was asked "did you mean trig?".
test("trim and strip say the library has none", () => {
  const { fill } = session();
  assert.equal(fill("a", ["x"], "show(trim(x))"), "refused: there's no function named trim: the library has none that cuts the spaces off a text");
  assert.equal(fill("b", ["x"], "show(x.strip())"), "refused: there's no function named x.strip: the library has none that cuts the spaces off a text");
});

// I1112: ", ".join(xs) was told join all(", ", xs), the separator first.
test("a separator's join is told join all with the separator last", () => {
  const { fill } = session();
  assert.equal(fill("a", ["x"], 'show(", ".join(x))'), 'refused: there\'s no field named join: texts are joined with join all(x, ", ")');
  assert.equal(fill("b", ["x"], 'show("".join(map(x, show)))'), 'refused: there\'s no field named join: texts are joined with join all(map(x, show), "")');
});

// I1113: parseInt(x) was told read number, which reads a Float64 too.
test("parseInt and atoi are told read whole number", () => {
  const { fill } = session();
  assert.equal(fill("a", ["x"], "show(parseInt(x))"), "refused: there's no function named parseInt; did you mean read whole number?");
  assert.equal(fill("b", ["x"], "show(atoi(x))"), "refused: there's no function named atoi; did you mean read whole number?");
  assert.equal(fill("c", ["x"], "show(x.to_i)"), "refused: there's no field named to_i: Ters's is read whole number(x)");
});

// I1114: m.set("a", 1) was told set(m, "a", 1), which changes a record's
// field, and "a" in m named only lists and texts.
test("a map's set and in are told put and has key", () => {
  const { fill } = session();
  assert.equal(fill("a", ["m"], 'show(m.set("a", 1))'), 'refused: there\'s no function named m.set: a map with a key\'s value given is put(m, "a", 1)');
  assert.equal(fill("b", ["m"], 'show("a" in m)'), 'refused: x in xs isn\'t read: whether a list holds an item is contains(xs, 1), a text a part contains text(t, "a"), and a map a key has key(m, "a")');
});

// I1115: even(x) was asked "did you mean event?".
test("even and odd are told the remainder by 2", () => {
  const { fill } = session();
  assert.equal(fill("a", ["x"], "show(even(x))"), "refused: there's no function named even: a number is even when remainder(x, 2) = 0");
  assert.equal(fill("b", ["x"], "show(x.isOdd())"), "refused: there's no function named x.isOdd: a number is odd when remainder(x, 2) ≠ 0");
});

// I1116: as float64(1) / 3.0 was viewed as 1 / 3, which reads back as the
// fraction 1/3.
test("a Float64 divided by a number written keeps its cast in the view", () => {
  const { fill } = session();
  assert.equal(fill("a", [], "show(as float64(1) / 3.0)"), "a() = show(as float64(1) / 3)");
  assert.equal(fill("b", [], "show(1 / as float64(3))"), "b() = show(1 / as float64(3))");
  assert.equal(fill("c", [], "show(1.0 / 3.0)"), "c() = show(1 / 3)");
});

// I1117: a wrong name in a step block in brackets was "expected a value:
// “(s” isn't read" (Language lane).
test("a wrong name inside brackets says which name", () => {
  const { fill } = session();
  assert.equal(fill("a", [], "(s = 4; print(show(nosuch(s))))"), "refused: there's no function named nosuch");
  assert.equal(fill("b", [], "print((s = 4; show(nosuch(s))))"), "refused: there's no function named nosuch");
});

// I1118: (-2) ^ 2 was viewed as -2 ^ 2, which reads as −(2 ^ 2).
test("a negative number raised to a power keeps its parentheses", () => {
  const { fill } = session();
  assert.equal(fill("a", [], "show((-2) ^ 2)"), "a() = show((-2) ^ 2)");
  assert.equal(fill("b", ["x"], "show((-x) ^ 2)"), "b(x) = show((−x) ^ 2)");
  assert.equal(fill("c", ["x"], "show(-x ^ 2)"), "c(x) = show(−(x ^ 2))");
  assert.equal(fill("d", [], "show(2 ^ -1)"), "d() = show(2 ^ -1)");
});

// I1119: -y with no y was "expected a value: “-y” isn't read", and
// -nosuch(1) "no function named -nosuch".
test("a minus before a name nothing has says the name", () => {
  const { fill } = session();
  assert.equal(fill("a", [], "show(-y + 1)"), "refused: nothing is named y here");
  assert.equal(fill("b", [], "show(-nosuch(1))"), "refused: there's no function named nosuch");
});

// I1120: 2 ^ (3 + 2) was refused "reads as an Int or as a Float64",
// where 2 ^ 5 reads.
test("a sum or product of whole numbers as an exponent is a whole power", () => {
  const { fill } = session();
  assert.equal(fill("a", [], "show(2 ^ (3 + 2))"), "a() = show(2 ^ (3 + 2))");
  assert.equal(fill("b", [], "show(0.1 ^ (1 · 2))"), "b() = show(0.1 ^ (1 · 2))");
});

// I1122: 2 m · length(xs) said "a number with a fraction part can't be"
// an Int: 2 m has none, it is a Float64 for its unit.
test("a number with a unit times an Int says the unit makes it a Float64", () => {
  const { fill } = session();
  assert.equal(fill("a", [], "show(2 m · length([1, 2]))"), "refused: multiply needs an Int here, and a number with a unit is a Float64: as float64(n) turns an Int into one");
});

// I1123: not x > 0 inside a call of several meanings lost its reason:
// "nothing fits whichever show, multiply or length is meant: more than
// needs Bool here, …".
test("not x > 0 is told its reading inside a bigger expression too", () => {
  const { fill } = session();
  assert.equal(fill("a", ["x"], "show(length([1, 2]) · if not x > 0 then 1 else -2)"), "refused: not x > 0 reads as (not x) > 0: write not (x > 0)");
});

// I1124: a map or a set the views print as a table, a row an entry under
// the name that builds it, didn't read back: "“‹as” isn't read".
test("a map or a set printed as a table reads back", () => {
  const { fill } = session();
  assert.equal(fill("a", [], 'put(\n  ‹as map›\n    "a" → 2\n    "b" → -1,\n  "z",\n  1\n)'), 'a() = put(‹as map›([("a", 2), ("b", -1)]), "z", 1)');
  assert.equal(fill("b", [], 'length(items of(\n  ‹as set›\n    "x y"\n    "b"\n))'), 'b() = length(‹items of›(‹as set›(["x y", "b"])))');
  assert.equal(fill("c", ["x"], "if x > 0\n  then 1\n  else 2"), "c(x) =\nif x > 0 then 1 else 2");
});

// I1125: a step whose value goes over lines with a function's steps under
// its `=>`, as the view prints one, read the value's lines joined into one,
// `(y) => z = y + 3 z · 2`: "nothing is named z here".
test("a step's value with a function's steps on deeper lines reads back", () => {
  const { fill } = session();
  assert.equal(fill("a", [], "p = map(\n  [-1],\n  (y) =>\n    z = y + 3\n    z · 2\n)\np"), "a() =\np = map(\n[-1],\n(y) =>\nz = y + 3\nz · 2\n)\np");
});

// I1126: a field read on a written tuple, then an operator and a value
// with a name nothing has, said "after .second, “+ nosuch(1)” isn't read:
// no operator starts it"; the value's own reason is told.
test("a field read then an operator tells the unread value's own reason", () => {
  const { fill } = session();
  assert.equal(fill("a", [], "show((1, 2).second + nosuch(1))"), "refused: there's no function named nosuch");
  assert.equal(fill("b", ["x"], "show((2, x).second + first(nosuch(1), else 3))"), "refused: there's no function named nosuch");
});

// I1127 (Language lane fuzz): two shows each read alone were refused
// together inside a print, "Int has no divide": the meanings were chosen a
// name at a time with the rest left holes, and the holes' unknown types
// made a Choice look open around the print, so the right meaning was
// dropped. A Choice that is open in what's written is still refused.
test("a print of shared names' meanings isn't refused for its holes' effects", () => {
  const { fill } = session();
  assert.equal(fill("a", [], "print(show(power(first(7 / 8, else 0), 1)) ++ show(whole part(floor(0.1) * power(0, 3))))"), "a() =\nprint(show(first(7 / 8, else 0) ^ 1) ++ show(‹whole part›(floor(0.1) · 0 ^ 3)))");
  assert.match(fill("b", [], "print(show(first(1 / 0, else 2)) ++ show(1 / 0))"), /^refused: b does Console while a Choice is open/);
});

// I1128: a step before `;` on the line of a match in brackets, or of a
// match after it, was read around the match: "“((nested” isn't read".
test("a step before ; on a match's line is a step of its own", () => {
  const { fill } = session();
  assert.equal(fill("a", [], "r = (match [3, 4]; nil → 0; cons(h, t) → h · 2); show(r + 1)"), "a() =\nit = [3, 4]\nr = match it\nnil → 0\ncons(h, t) → h · 2\nshow(r + 1)");
  assert.equal(fill("b", [], "x = 2; show(fold [1, x]; nil → 0; cons(h, t) with s → h + s)"), "b() =\nx = 2\nshow(\nfold [1, x]\nnil → 0\ncons(h, t) with s → h + s\n)");
  assert.equal(fill("c", [], "x = 2; match [x]; nil → 0; cons(h, t) → h"), "c() =\nx = 2\nit = [x]\nmatch it\nnil → 0\ncons(h, t) → h");
});

// I1129: an if inside brackets whose then or else is steps on deeper
// lines, as the view prints one, didn't read back: "nothing is named y".
test("an if's branch of steps inside brackets reads back", () => {
  const { fill } = session();
  assert.equal(fill("a", ["x"], "show(\n  if x > 1\n    then\n      y = 2\n      y + 1\n    else 0\n)"), "a(x) =\nshow(\nif x > 1\nthen\ny = 2\ny + 1\nelse 0\n)");
  assert.equal(fill("b", ["x"], "show(\n  if x > 1\n    then\n      it = [x]\n      match it\n        nil → 1\n        cons(h, t) → h\n    else 0\n)"), "b(x) =\nshow(\nif x > 1\nthen\nit = [x]\nmatch it\nnil → 1\ncons(h, t) → h\nelse 0\n)");
});

// I1130: not with a number written before a comparison, not 1 > 0, said
// only "not needs Bool here, and a number isn't one" (the page's Fill box
// too), where not x > 0 is told how it reads.
test("not 1 > 0 is told its reading like not x > 0", () => {
  const { fill } = session();
  assert.equal(fill("a", [], "print(show(not 1 > 0))"), "refused: not 1 > 0 reads as (not 1) > 0: write not (1 > 0)");
  assert.equal(fill("b", [], "show(not 1)"), "refused: not needs Bool here, and a number isn't one");
});

// I1131 (Game lane, glider's cells): a number replaced by a number was
// made a hole first; with cells = 64 a Number of any type, the hole left
// remainder(k, cells) dividing by any number, and 64 -> 128 was refused
// "main does Console while a Choice is open" though 128 checks.
test("a number replaced by a number is that literal changed, not a hole filled", () => {
  const { s } = session();
  s.define("cells", "value", []);
  s.replace(/□#(\w+)/.exec(s.view("cells"))![1], "64");
  s.define("main", "function", []);
  s.replace(/□#(\w+)/.exec(s.view("main"))![1], "print(show(length(flat map([1, 2, 3], (k) => [remainder(k, cells)]))))");
  assert.match(s.replace("cells", "128", "64"), /\+\s+cells#\w+ = 128/);
});

// I1132: one input given to a call of two was said once per meaning
// tried ("larger takes 2 inputs: given one, it needs (a, a) here, got a;
// or … got Float64; or 1 more"); it is said once, as for one meaning.
test("one input to a call of two is said once, whichever meaning", () => {
  const { fill } = session();
  assert.equal(fill("p", ["x"], "show(larger(abs(-2)))"), "refused: larger takes 2 inputs, given 1");
});

// I1133 (Language lane, glider newcomer probe): v(1.0, 2.0).q said only
// "there's no field named q"; the value's own type names its fields.
test("a field the value's type doesn't have names the type's fields", () => {
  const { s, fill } = session();
  s.define("V", "type", [], "v(x: Float64, y: Float64)");
  assert.equal(fill("p", ["x"], "show(v(1.0, 2.0).q)"), "refused: there's no field named q: V's fields are x and y");
});

// I1134 (same probe): scale(v(1.0, 2.0)).x, scale taking 2, led with
// "nothing fits whichever show, x or scale is meant" and a Mark case of x.
test("a call given fewer inputs than every meaning takes is said alone", () => {
  const { s, fill } = session();
  s.define("V", "type", [], "v(x: Float64, y: Float64)");
  fill("scale", ["a", "k"], "v(a.x * k, a.y * k)");
  assert.equal(fill("p", ["x"], "show(scale(v(1.0, 2.0)).x)"), "refused: scale takes 2 inputs, given 1");
});

// I1135: a field read off a tall value is printed as a call, second(⏎
// tuple(…)⏎), and that didn't read back: "there's no function named second".
test("a field read printed as a call reads back as the field read", () => {
  const { fill } = session();
  assert.equal(fill("p", ["x"], "show(second(\n  tuple(\n    x,\n    4\n  )\n))"), "p(x) = show((x, 4).second)");
  assert.equal(fill("q", ["x"], "show(first(tuple(x, 4)))"), "q(x) = show((x, 4).first)");
});

// I1136: a function with steps, then another whose body is on its own
// lines, in one call, was refused "(y) => doesn't read as a function whose
// body is on the lines after it": both bodies were holes when the first
// was read.
test("two functions with bodies on lines in one call both read back", () => {
  const { fill } = session();
  const text = "show(\n  map(\n    map(\n      [1],\n      (y) =>\n        z = y\n        z · 2\n    ),\n    (y) =>\n      first(\n        quotient(y, 2),\n        else 1\n      )\n  )\n)";
  assert.match(fill("p", ["x"], text), /^p\(x\) =\nshow\(/);
});

// I1137 (Language lane glider probe 3): g(1.0).x, a case of two given
// one, said only "x belongs to one case of Mark": a case takes its fields.
test("a case given fewer fields with a field read off it says the count", () => {
  const { s, fill } = session();
  s.define("G", "type", [], "g(x: Float64, y: Float64)");
  assert.equal(fill("p", ["z"], "show(g(1.0).x)"), "refused: g takes 2 inputs, given 1");
});

// I1138: with the program's own V(x, y), v(1.0, "a").x also said "x
// belongs to one case of Mark" (the library's), and v(…).x.y "x needs G
// here, got V": readings of another type's x aren't said beside V's own.
test("another type's field of the same name isn't said beside the program's own", () => {
  const { s, fill } = session();
  s.define("V", "type", [], "v(x: Float64, y: Float64)");
  s.define("G", "type", [], "g(x: Float64, y: Float64)");
  assert.equal(fill("p", ["z"], 'show(v(1.0, "a").x)'), "refused: v needs Float64 here, got Text");
  assert.equal(fill("q", ["z"], "show(v(1.0, 2.0).x.y)"), "refused: y needs V or G or Event here, got Float64");
});

// I1139, I1140: on Shape = circle(r) | rect(w, h), rect(1.0).w and
// rect(1.0, 2.0).r said only "… belongs to one case of Shape".
test("a field off a case call says the case's count or its own fields", () => {
  const { s, fill } = session();
  s.define("Shape", "type", [], "circle(r: Float64)");
  s.addCase("Shape", "rect(w: Float64, h: Float64)");
  assert.equal(fill("p", ["z"], "show(rect(1.0).w)"), "refused: rect takes 2 inputs, given 1");
  assert.equal(fill("q", ["z"], "show(rect(1.0, 2.0).r)"), "refused: rect has no field named r: its fields are w and h");
  assert.match(fill("u", ["z"], "show(circle(1.0).r)"), /^refused: r belongs to one case of Shape; use a match/);
});

// I1141-I1143 (Language lane, library-books probe): a field the program's
// Book hasn't, a field named bare as set's first input, and sort given a
// comparator, each said something pointing elsewhere.
test("library-books: a missing field, a bare field in set and sort's count", () => {
  const { s, fill } = session();
  s.define("Book", "type", [], "book(title: Text, year: Int, out: Bool)");
  assert.equal(fill("p", ["z"], 'show(book("Dune", 1965, false).name)'), "refused: Book has no field named name: its fields are title, year and out");
  assert.equal(fill("q", ["b"], "set(out, b, true)"), "refused: out is a field of Book: set takes it as a path, set((b) => b.out, b, …)");
  assert.equal(fill("u", ["z"], "show(sort([3, 1, 2], (a, b) => a < b))"), "refused: sort takes 1 input, given 2: sort with(list, order) takes an order of two items, sort by(list, key) a key");
});

// I1144, I1145 (newcomer probe on a Book type): the hints' `otherwise`
// copied as written, and first given a list with else none.
test("otherwise written out and first of a list are told", () => {
  const { s, fill } = session();
  s.define("Book", "type", [], "book(title: Text, year: Int, out: Bool)");
  assert.equal(fill("p", ["xs"], "item at(xs, 0, otherwise 1)"), "refused: otherwise isn't written: the value given when there's none goes alone, as in item at(xs, i, 1)");
  assert.equal(fill("q", ["m"], 'value at(m, "a", otherwise size(m))'), "refused: otherwise isn't written: a key the map hasn't got gives no answer, and first(value at(m, k), else size(m)) gives size(m) then");
  assert.match(fill("u", ["bs"], "first(sort by(bs, (b) => -b.year), else none)"), /^refused: first's search gives List Book and its else gives Optional a, but both must be one type; a list's first item is item at\(xs, 0, stand-in\)/);
});

// I1146: hints wrote item at's last input as `otherwise`, which reads as
// something to type; value at(m, k, 0), as a newcomer writes a default,
// said only that value at takes 2 inputs.
test("hints write a stand-in, and value at's default is first's else", () => {
  const { fill } = session();
  assert.equal(fill("p", ["xs"], "show(xs!!0)"), "refused: !! isn't Ters: the item at a position is item at(xs, 0, stand-in)");
  assert.equal(fill("q", ["m", "k"], "value at(m, k, 0)"), "refused: value at takes 2 inputs, given 3: a key the map hasn't got gives no answer, and first(value at(m, k), else d) gives d then");
});

// I1147, I1148 (newcomer probe on a Student type): two texts added, with
// name also a library function, lost ++; text(n) named only a view's type.
test("texts added and text of a number are told", () => {
  const { s, fill } = session();
  s.define("Student", "type", [], "student(name: Text, score: Int, group: Text)");
  assert.equal(fill("p", ["s"], "s.name + s.group"), 'refused: add works only on a Number, and a Text isn\'t one; ++ joins texts, as in "a" ++ show(1)');
  assert.equal(fill("q", ["s"], 's.name ++ ": " ++ text(s.score)'), "refused: text needs () -[View]-> Text here, got Int: text draws a view's text on a page; show gives a value's text, as in show(n)");
});

// I1149, I1150 (newcomer probe on a Move type of two cases): a case with
// fields written bare in an equality, and a case written without fields
// whose value reads them off the matched name.
test("a bare case compared and a field read off the matched name are told", () => {
  const { s, fill } = session();
  s.define("Move", "type", [], "deposit(amount: Int)"); s.addCase("Move", "withdraw(amount: Int)");
  assert.equal(fill("p", ["ms"], "keep(ms, (m) => m = deposit)"), "refused: deposit is a case with a field, written here without it: a match tells cases apart, as in match m, then deposit(amount) → true and otherwise → false");
  assert.equal(fill("q", ["m"], "match m\n  deposit → m.amount\n  withdraw → -m.amount"), "refused: the case deposit → names its field amount: write amount, not m.amount");
  assert.doesNotMatch(fill("r", ["m"], "match m\n  deposit → amount\n  withdraw → -amount"), /^refused/);
});

// I1151, I1152 (newcomer probe on recursion over lists): `[h, ..t] →` was
// read back as cons(h, rest 1) → t = rest 1, and largest and index of
// weren't led to largest of and position of.
test("a list pattern's rest keeps its name, and largest and index of are led on", () => {
  const { fill } = session();
  assert.equal(fill("r", ["xs"], "match xs\n  [] → []\n  [h, ..t] → append(r(t), [h])"), "r(xs) =\nmatch xs\nnil → nil\ncons(h, t) → append(r(t), [h])");
  assert.equal(fill("m", ["xs"], "largest(xs)"), "refused: there's no function named largest; did you mean largest of, maximum, Target?");
  assert.equal(fill("i", ["xs", "x"], "index of(xs, x)"), "refused: there's no function named index of; did you mean position of?");
});

// I1153 (Language lane's newcomer probe): a reason saying "needs Int here,
// got Rational" twice looped in listsJoined until the stack ran out.
test("a reason with two fractions where Ints go is told once", () => {
  const { fill } = session();
  assert.match(fill("mid", ["t"], "slice(t, length(t) / 2, length(t) / 2 + 1)"), /^refused: .*slice needs Int here, got Rational \(a \/ b of Ints is an exact fraction/);
});

// I1154 (newcomer probe on texts): uppercase(t) said only that uppercase
// takes 2 inputs; the second is the text's language.
test("uppercase given a text alone is told its language", () => {
  const { fill } = session();
  assert.equal(fill("cap", ["t"], "uppercase(slice(t, 0, 1)) ++ slice(t, 1, length(t))"), 'refused: uppercase takes 2 inputs, given 1: the second is the text\'s language, as in uppercase(t, locale("en")); ascii uppercase(t) changes a to z only');
});

// I514: a reason that holds whichever meaning is taken leads, alone: a
// print of what has Choice was said as second's other tuple sizes.
test("an action under an open Choice is said first, not second's other tuple sizes", () => {
  const { fill } = session();
  fill("mean text", ["p"], "show decimals(as float64(p.first) / as float64(p.second), 1)");
  assert.match(fill("go", ["m"], "print(join all(map(entries of(m), (e) => e.first ++ \" \" ++ mean text(e.second)), \"; \"))"), /^refused: .*go does Console while a Choice is open/);
});
