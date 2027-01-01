// The rest of text-round16.test.ts, in a file of its own: together they took
// over the 480 s a recorded run may (the Nightly, 2026-12-28).
import { test } from "node:test";
import assert from "node:assert/strict";
import { session } from "./text-session.ts";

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
  s.replace(/□(#\w+)/.exec(s.view("shape area"))![1], "area((s) => s.r * s.r)");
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
  s.replace(/□(#\w+)/.exec(s.view("cells"))![1], "64");
  s.define("main", "function", []);
  s.replace(/□(#\w+)/.exec(s.view("main"))![1], "print(show(length(flat map([1, 2, 3], (k) => [remainder(k, cells)]))))");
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

// I514: a reason that holds whichever meaning is taken leads, alone: a
// print of what has Choice was said as second's other tuple sizes.
test("an action under an open Choice is said first, not second's other tuple sizes", () => {
  const { fill } = session();
  fill("mean text", ["p"], "show decimals(as float64(p.first) / as float64(p.second), 1)");
  assert.match(fill("go", ["m"], "print(join all(map(entries of(m), (e) => e.first ++ \" \" ++ mean text(e.second)), \"; \"))"), /^refused: .*go does Console while a Choice is open/);
});

// I2048: `() => a; b` given to a function was read as `(() => a); b`: a
// function nothing calls, so its step never ran, and b in its place.
test("the steps after => are all the function's", () => {
  const { fill } = session();
  assert.equal(fill("a", ["n"], "with state(1, () => put state(n); get state())"), "a(n) =\n‹with state›(\n1,\n‹put state›(n)\n‹get state›()\n)");
  assert.equal(fill("b", ["n"], "f = (x) => x + 1; f(n)"), "b(n) =\nf = (x) => x + 1\nf(n)");
});

// I4046: an if typed as far as its condition, or as its else, said "nothing
// is named if n here", and "if n here" has no meaning.
test("an if half typed says what comes next", () => {
  const { fill } = session();
  const rest = "refused: an if needs a then and an else, as in if x > 1 then a else b";
  assert.equal(fill("a", ["n"], "if n = 1"), rest);
  assert.equal(fill("b", ["n"], "show(if n"), rest);
  assert.equal(fill("c", ["n"], "if n = 1 then 0 else if n = 2"), rest);
  assert.equal(fill("d", ["n"], "if n = 1 then 0 else"), "refused: a value goes after else, as in if x > 1 then a else b");
  assert.equal(fill("e", ["n"], "if fooo then 1 else 2"), "refused: nothing is named fooo here");
});
