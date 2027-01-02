# The typed core: data, cases, loops, effects, and the errors you can't make

This adds a language to the Ters prototype: data types, case
analysis, folds, inferred types with effects, typed holes, and two programs
that do real work. Everything is still nodes keyed by id, with names in side
tables. Code is in `src/lang/`, the programs are `examples/queens` and
`examples/algebra`.

```sh
npm run lang    # shows both programs, runs them, and walks through the errors
npm test        # includes test/lang.test.ts
```

## Start here: the language in plain words

This section is for someone opening the editor for the first time. The rest
of the file goes deeper, and [LIBRARY.md](LIBRARY.md) lists everything a
program can use without writing it, with its type and one line on what it
does.

**A program is a list of definitions.** Each has a name, maybe some inputs,
and a body that computes its answer. Here are three from the two dice
program, as the editor's text view shows them:

```
die : () -[Random]-> Float64
die() = add(floor(multiply(random(), 6)), 1)

two dice : () -[Random]-> Float64
two dice() = add(die(), die())

a hundred rolls : (Float64) -> List Float64
a hundred rolls(seed) = seeded(seed, map(range(100), (i) => two dice()))
```

There are no statements and no variables that change. A body is one
expression, and a name you give inside it (`total = add(i, 2)`) is a
value you can use below that line.

**Reading a type.** The line above each definition is its type. You never
write it: the checker works it out and the editor shows it.

- `(Float64) -> List Float64` takes a Float64 and gives a list of Float64s.
- `() -[Random]-> Float64` takes nothing, may draw random numbers, and gives
  a Float64. What's in the square brackets is the definition's *effects*,
  what it may do besides compute. A plain arrow `->` has none: same inputs,
  same answer, every time.
- A small letter is any type: `(List a) -> Int` works on a list of
  anything.

**Effects, and who answers them.** `random()` doesn't decide where the
numbers come from. It asks, and the nearest thing around it that handles
`Random` answers. That's why `die` has `Random` in its type, and so does
`two dice`, which calls it. In `a hundred rolls`, `seeded(seed, …)` is
the handler: it answers every `random()` inside it from a generator started
at the seed, so the same seed gives the same hundred rolls. The `Random`
stops there, and `a hundred rolls` has a plain arrow. If nothing handles
an effect, the world does when the program runs: the page's Roll button
calls `die()` straight, and gets the browser's randomness.

Two edits show how types follow what you do. Put `die()` where the Roll
100 button passes `7`, as `a hundred rolls(die())`, and nothing changes in
any type: the button's handler is allowed `Random`, and the seed is now
different on every click. Put `die()` in place of `seed` *inside* `a
hundred rolls`, as `seeded(die(), …)`, and its type becomes `(a) -[Random]->
List Float64`. The input is no longer used, so it can be anything (`a`). The
`die()` runs before `seeded` takes over, so `Random` leaks out. Both are
fine programs; the type tells you which one you wrote.

The effects you'll meet: `Choice` (a search, or an answer that may be
missing), `Abort` (stopped with a reason), `Random`, `Time` (the clock),
`Console` and `Files` (printing, files), `Network` (fetching), `Cells` and
`Update` (a page's changing values), `Log` (debugging lines), and
`Diverge` (it might not finish). You can declare your own, and handle
it with a match. See "Effects, and why not monads" below.

**Numbers.** There are four kinds: `Int` (whole, any size), `Float64`
(floating point), `Rational` (exact fractions such as 1/3) and `Complex`.
Together they are the Numbers. One `+ − · <` works on all of them, and
the checker picks the kind; a type says so as `(a, a) -> a, where a is a
Number`. A plain literal is some Number too: `3` is an Int where an Int is
needed, a Float64 where a Float64 is, and so on, while `0.5` can be
anything but an Int. One that nothing fixes is exact where it can be: `2 +
3` alone is the Int 5, `0.1 + 0.2 = 0.3` alone is true. A value given where a
larger kind is needed goes into it by itself (an Int into Rational or
Float64, a Rational into Float64, a Float64 into Complex; EMBEDDINGS.md),
and never the other way: `whole part` and `as fraction` do that.
(WHAT-NUMBER-MEANS.md.) A `Float64` is always finite, with one
zero: NaN and ±∞ are not values. An answer outside the finite floats
is either no answer or overflow. No answer (`x / 0`, `x mod 0`, the square
root of a negative, the log of 0 or less, 0 to a negative power) is a
`Choice`, like a lookup that finds nothing, so `first(() => 1 / x, () => 0)`
says what to do instead. Overflow (an answer too big to hold) stops the
program, and no handler catches it, so every engine agrees (L166). The checker drops that `Choice` where it can see
the input is fine: dividing by a literal or a let that isn't 0, inside `x >
0`'s true branch (a field read too: `l.length / l.took` inside `if l.took >
0 s`), the square root of `x · x`, `and`'s second side (`t > 0 and x /
t > 1`), and the items a filter kept (`map(keep(legs, moving), (l) ↦ l.rise
/ l.length)`, where `moving` says `l.length / l.took ≥ 0.3 m/s` with
`l.took > 0 s`). What only a caller knows (a list never empty, the legs
another definition was given) it doesn't carry: that stays a `first`.

`a and b` works out b only when a is true, and `a or b` only when a is
false (L259), as in nearly every language. So `t > 0 and x / t > 1` is false
when t is 0, not no answer. In a search this changes how many answers come
back: `false and one of(xs) > 1` is one false, not one for each item of xs,
and `true or …` is one true. A page's view (a part, a
text, an attribute) with no answer shows nothing there; a handler such as
a button's handles its own. Several of these do have answers among the
complex numbers: `complex sqrt(−4)` is 2i and `complex log(−1)` is iπ, and
`complex asin` and `complex acos` answer everywhere (principal values,
L127). Overflow stops the program with the reason
(FLOAT-VALUES-2026-11-01.md). Where ±∞ helps (a bound with no
end, the least of no numbers), it is ordinary data: `Extended a` is
`minus infinity`, `finite(value)` or `plus infinity`, for any ordered
number type, and `minimum` of no numbers is `plus infinity`.

**Data.** You make a type by listing its cases, each with named fields:

```
type Shape
  | circle(radius: Float64)
  | rectangle(width: Float64, height: Float64)
```

`circle(2)` makes one. A `match` looks at which case a value is and gives
each case's fields names; `if … then … else …` is a match on true and
false. There are no loops: `map`, `keep` and `for each` go through a list,
`fold` walks any data, and a function may call itself. The library has
lists, pairs, `Optional` (a value that may be missing), `Outcome` (done,
or refused with a reason), maps and sets.

**Searching.** `one of([1, 2, 3])` is any of the three: a computation with
several answers, and the `Choice` effect in its type. `all(…)` collects
every answer, `first(…, default)` takes the first, and `fail()` has none.
So a search is written as "pick, check, keep" with no loop, and the same
`Choice` is how a lookup says "not there": `value at(m, k)` has no answer
when the map hasn't got `k`, and `first(() => value at(m, k), () => 0)`
gives a default.

**Pages.** `main` can return a page (`Html`). A `cell` holds a value that
changes; a part of the page that reads a cell is drawn again when it
changes, and a button's handler writes cells. The two dice page is about
forty lines.

**Errors you can't make.** The editor offers only what keeps the program
correct: a hole shows its type, and the palette lists what fits it. The
types say what each definition does, so printing from inside a search, or
a page's view writing a cell, is a type error, not a surprise at run time.

### What's new since 2026-10-23

- **A plain literal is some Number** (2026-10-26): `3` is an Int, a
  Rational, a Float64 or a Complex, whichever its place needs, with no `as
  float64` in between; `Number` names the family in types and errors. A
  whole literal nothing fixes is an Int, so `10^12 · 10^12` is exact.
- **One `+ − · <` for every kind of number** (it used to be a separate
  set per type), with `Rational` (exact fractions, in lowest terms) and
  `Complex` (re + im·i) as the new kinds. A literal can be written as a
  fraction (`1/2`). `smaller`, `larger` and `≤ > ≥` work on every ordered
  kind. ("Whole numbers and text", LIBRARY.md "Numbers".)
- **`compare` and `sort`** on any plain data: numbers by value, text
  alphabetically, cases in the order the type lists them. ("Order, and
  sort".)
- **`Outcome`**: `attempt(action)` keeps an `Abort` as data,
  `done(value)` or `refused(reason)`, so failures can go in a list.
  ("`Outcome`: the data form of Abort".)
- **Maps and sets**: `Map k v` and `Set k`, kept sorted so equal maps
  print the same, with 21 operations (`put`, `value at`, `has item`, …).
  When `ters` runs a program, a map can be stored as a balanced tree,
  which is faster, without the program changing.
  ("Maps and sets".)
- **Effects fixes**: a page's button whose handler fetches now does what
  came before the fetch once, not twice. Printing inside a search is
  refused by the checker instead of leaking, because a search may run a
  path several times or drop it.
- **Answered later**: an operation can be declared `later`, and its handler
  is given the rest of the program as an ordinary function, to resume once
  (now, or later) or drop. That's how waiting is written: a generator, a
  page waiting for a reply, two tasks taking turns. It runs in the
  evaluator and in compiled JavaScript (C40, since 2026-11-04). ("Effects
  you define", ANSWERED-LATER.md.)
- **LIBRARY.md**: every definition the library offers, with a plain note.

## Short answers

- **Conditionals?** One construct: `match`, a case analysis over a data type.
  `if c then a else b` is how a match on `Bool` is *displayed*; there is no
  `if` node.
- **Loops?** No loops. `fold` walks any recursive data type and always ends.
  Recursion is allowed, and the checker works out whether it ends. `map`,
  `for each` and `keep` (filter) are ordinary library definitions.
- **Types?** Yes, inferred (Hindley-Milner) and never written down. The type
  is a view: the block view prints it above each definition.
- **Monads?** No. Effects are part of a function's type as a *row*, e.g.
  `evaluate : (expression, Float64) -[Choice]-> Float64`. Built in are
  `Choice` (Verse-style failure and multiple answers), `Diverge`, the
  world's `Console` and `Files`, `Network`, and `Cells` and `Update` for
  reactive values; std declares `Abort`, `Log`, `Random`, `Time` and
  `Wait` as ordinary effects, and a program can declare its own. Handlers
  are ordinary functions (a `match` on the operations) that remove an
  effect.
- **Verse's thing?** Yes, it's `Choice`, and it's the same idea as the
  relation solver's branches: a stream of answers, canonical first.
- **Modules? Imports?** A module is published definitions plus the same
  side tables a program has. Publishing names a definition by its content
  hash, so the hash is its id; a reference to it is the import, and there
  are no import statements. Signatures are *pins*: inferred types, frozen.
  See "Signatures and modules" below.
- **How is data stored?** However the compiler chooses. A type means its
  definition (`zero`/`succ`, `cons`/`nil`, a map as sorted entries), and
  representations, written in the language as ordinary definitions, say
  how it may be stored and what each job costs. The compiler picks one
  from the jobs the program uses; a program never names one, and
  `ters check` says what was picked (REPRESENTATIONS.md).
- **Can the editor stop type errors?** Holes have types, and the palette
  offers only fillings that keep the whole program error-free. A test punches
  holes all over both programs, tries every option the palette offers (over
  a thousand fillings), and checks that none of them causes an error.

## Data

```
type expression
  | number(value: Float64)
  | x
  | sum(left: expression, right: expression)
  | ...
```

A `typedef` is a def's body: a list of `variant`s, each a list of `field`s.
Variants and fields are nodes, so **the id is the tag and the id is the
label**. A reference to a variant is its constructor, called like any
function (`sum(a, b)`). A reference to a field of a one-variant type is its
projection (`pages(c)`). Two libraries can both add a field called `name` to
things and never collide, because the field is an id and "name" is just its
display name. That covers the `Symbol` and `WeakMap` workarounds from the
original pitch.

The standard library (`src/lang/std.ts`) defines `Bool`, `Unit`, `List a`
and the tuples as ordinary typedef nodes with stable ids. Nothing about them
is built into the language. Two values together are a `Tuple2`, `(a, b)`:
std once had its own `Pair` beside it, and a saved program's `Pair` reads
as `Tuple2` (L139).

**Tuples** (L128a, [PORTS-2026-11-01.md](../design/relations-and-effects/PORTS-2026-11-01.md)):
a function's inputs together are one value, and so are its results. std
has `Tuple2` to `Tuple8`, shown `(A, B)`: `(x, y)`, or `tuple(x, y)`, makes
one (the text reads either, I280) and its parts are `first`, `second`, …. A tuple of one is its value and of none is
`Unit`, so there is no tuple of one to confuse with its value (Swift's
SE-0110 problem). A function of two inputs given one `(A, B)` takes it
apart: `f(p)` is `f(x, y)` when `p` is `tuple(x, y)`, so a function's
results, given as a tuple, go straight on to the next function's inputs
(`times(sum and difference(5, 2))`). The checker does it by unifying the
one value with the tuple of the inputs' types; `src/lang/spread.ts` takes
the tuple apart before anything runs, so the evaluator and every compiler
target see an ordinary call. The same holds for a function given as a
value (L137): a function of two inputs fits where a function of one pair
goes, and the other way round, so `map(pairs, times)`, `apply(times, p)`
and a record's function field all take it. The checker lets the two
shapes meet while it matches a call's inputs and marks the input, and
spread.ts wraps it where it is given (`p ↦ times(p.first, p.second)`, or
`(x, y) ↦ f(tuple(x, y))`); a meeting deeper inside other data (a list of
functions) is still refused. Standard ML is the prior art (every function
takes one value, which may be a tuple). A function can name its result
ports (L128b): a lambda's `results` are binders, one per part, and its body
gives a tuple of that many (one result is the value itself), so
`part(speed, time) → drift, drop` reads `r.drop` as the second part.
`src/lang/ports.ts` finds the names from a use. Still to come: `= e1, e2`
in the text (L128c).

`Array a` is the one data type that is a builtin (L116): a list's items side
by side, read by position in constant time (`item at(array, i)`, no answer
outside it). `array of(list)` makes one, `items of array(a)` is the list it
stands for, and `push` gives a copy with one more item. Its two ends are
read and grown the same way: `first of array` (no answer when empty),
`rest of array` and `push front`. It exists to be a
list's representation, so a program that says `List` can be stored as an
array where the jobs it does pay for that. The compiler chooses, as it does
for Map's trees (REPRESENTATIONS.md).

**Updating a record** is `set(field, record, value)`: the record with that
field changed and every other field kept. The field can also be a path,
`set((p) ↦ p.home.city, ada, "Paris")`, which copies only the records on the
path. That is the projection run backwards with the rest of the record
given, so records get updates, and nested data gets lenses, without a new
construct (REVIEW.md §5.3). Several fields change at once when the path
is a tuple of them and the value a tuple of as many (L167):
`set((m) ↦ (m.pc, m.registers), machine, (pc, registers))`, as OCaml's
`{ r with … }` does. `src/lang/set-several.ts` writes it out as one `set`
per field before anything runs. The checker accepts only a field, a path
of fields, or a tuple of them with none twice and none inside another,
written in place, so such an update always has exactly one answer.

The path may also be a function that reads the record only through its
fields (L20): `set((b) ↦ b.width · 2, box, 10)` is the box whose width,
doubled, is 10, every other field kept, and `set((b) ↦ show(b.width) ++
"x" ++ show(b.height), box, "4x5")` sets both. It is the function run
backwards on the fields it reads, the rest of the record given, so it is a
`Choice`: `set((b) ↦ show(b.width), box, "wide")` has no answer. A
function that uses the record whole is refused, as is a tuple of paths
with one twice. `src/lang/set-through.ts` writes it out as an `inverse`
and a plain `set` before anything runs (`test/set-through.test.ts`).
Prior art: lenses whose put is the get run backwards (Foster et al.,
POPL 2005).

**Records of Float64s, part by part.** A point, a direction or a colour is
an ordinary one-case type whose fields are all Float64s (`vec(x, y, z)`,
`colour(red, green, blue)`). Three builtins take any such record part by
part, so the arithmetic on it is written once for all of them:

- `map parts(f, r)`: `f` on each part, `vec(f(x), f(y), f(z))`;
- `zip parts(f, a, b)`: `f` on each pair of parts;
- `total(r)`: the parts added up.

`f` must be pure (it runs once per part). A Float64 counts as a record of
one part, so the same code works on plain Float64s. The checker types them
with a constraint that type variables carry, like `equal`'s plain data:
`plus(a, b) = zip parts(add, a, b)` is `(r, r) → r` for every record of
Float64s `r`. Both inputs are the same `r`, so adding a colour to a point is
still a type error (NUMBERS.md: "adding a position to a color is a
mistake"), and a record with a field that isn't a Float64 is refused with
that reason. Run backwards, each part is one call that runs backwards on its
own: the point that `plus(p, vec(1, 1, 1))` takes to `vec(5, 0, 2)` is
`vec(4, -1, 1)`.

**A type's fields by their type.** An instruction type with twenty cases,
most of them holding `Arg`s, needs one walk over its `Arg`s, not twenty arms
each time. Two builtins give it (L162b):

- `fields mapped(value, f)`: value with each field of its case whose type is
  `f`'s input given to `f`, the other fields kept;
- `fields listed(value)`: those fields, in order, as a list.

The fields picked are the ones declared with that type, one level deep (a
`List Arg` field is kept as it is). Nothing looks at types while the program
runs: where each is used, both types are known, and the call becomes a
generated definition with one arm per case (`src/lang/fields-by-type.ts`),
the way GHC writes out `deriving Functor`. So the checker asks for both
types where it is used, and a definition that takes any value can't use
them. A case's name as text is `case name(value)` (L162).

**A value to and from Json by its type.** `json of(value)` is the Json a
value spells and `from json(json)` the value of the type wanted where it is
used, no answer when the Json has another shape (L190d2). The type decides
the spelling, as serde's derive does by default: a record is an object of
its fields, a case with no fields its name as a string and one with fields
`{"name": {its fields}}`, a list or a tuple a list, Optional null or the
value, Float64 and Int numbers (an Int read back must be whole). A field
missing from an object reads as null, so an Optional field may be left
out. Like the two above, each use becomes a generated definition for its
type (`src/lang/json-by-type.ts`), so the type must be known there and hold
no function. A Map with Text keys is an object and one with other keys a
list of `[key, value]`, a Set a list of its items, and Bytes Base64 text
(L190d3), each through its library's own definitions.

The **vectors module** (`library/vectors.json`, built from
`src/lang/vectors-source.ts`) is written on them: `plus`, `minus`,
`times`, `scale`, `dot`, `magnitude`, `distance`, `unit`, `mix`, `clamp`
and `reflect`, the operations GLSL and WGSL have built in. On a GPU each is
the vector operation it describes (COMPILER.md "Vectors").

`derivative` reads slopes through records of Float64s too: a record's
derivative is a record, each part's derivative, so the slope of
`(t) ↦ magnitude(vec(t, 3, 4))` is read through the Vec. And
`gradient(f)`, for a function of one record of Float64s, is the record of
its derivatives along each part: `gradient((q) ↦ dot(q, q))(vec(1, 2, 3))`
is `vec(2, 4, 6)`, and the normal of a surface `scene(p) = 0` is
`unit(gradient(scene)(p))` (`examples/raymarch`). Like `derivative`, its
result may fail (`Choice`) where a slope can't be read, and the checker
drops the Choice when it can see `f` and read every slope.

`gradient(f)` of a function of an `Array Float64` is the array of its
slopes along each item, worked out in one run forward and one pass back
(reverse mode, `src/lang/pullback.ts`,
`docs/design/numbers/REVERSE-GRADIENT-2026-11-23.md`), so a loss of
25,000 parameters costs about one run of it, not 25,000. The array's
slopes start as zeros and are carried through the pass back: each read
of the array adds its slope at its position with `replace at`, in place
where nothing else holds them, so every target runs it as it runs the
program.
It goes back through lets, arithmetic, `if` and `match`, `sum` and
`array of` of a `map` over a list that doesn't move, definitions, and a
definition calling itself. Over an array its result keeps the `Choice`.
`value and gradient(f)(p)` is the pair (f(p), gradient(f)(p)); over an
array both come from the one run forward the pass back starts from, so a
training step's loss costs nothing more (JAX's `value_and_grad`).

### Whole numbers and text, at real sizes

`Int` is the whole numbers, and it **never overflows** (`src/lang/int.ts`).
A value is a JS number while it is small (below 2^48 in size) and a BigInt
beyond, with exactly one spelling per number, so `equal` and hashing stay
right. The bound is under the 2^53 a double can hold because the solver
takes two numbers a rounding apart for one when it checks an answer worked
out in Float64: below 2^48 rounding never makes a whole number another, so
it can compare whole ones exactly. This is
NUMBERS.md's stage 1: the meaning is the integers, the representation is
machine numbers with a BigInt fallback. Int literals are ordinary `lit`
nodes with `of: "type.int"` (digits in a string past 2^53). A literal can
be at the other number types the same way: `of` Rational's id (the
numbers module's, L207f4) with a whole number, a decimal or
`"top/bottom"` (`"6/8"` is 3/4; a zero bottom is an error the checker
names), and `of` Complex's with a Float64, its real part.
They're drawn as written (`1/2`), and before anything runs they become
their constructor's call (`ratio(1, 2)`, `complex(2.5, 0)`; arith.ts), so
`ratio(1, 2) + 1` needs no `as fraction` once the 1 is at Rational. Its operations
have Float64's names (`add`, `multiply`, `less than`, `show`, `range`),
because names are presentation; the types tell them apart. An Int given
where a Float64 is needed goes into it, and a Float64 becomes an Int only
by `whole part`. Where there is no
whole answer there is no answer: `quotient` and `remainder` by zero, a
negative `power`, `whole part` of infinity and `read whole number` of
"007" are `Choice`, not a crash or a NaN. Where the checker sees the
divisor can't be 0 (a literal, or the `else` of `if d = 0`), there is no
Choice, as for Float64's `/` (L125b): `remainder(n, 3)` is just an Int, and
`power(n, 2)` too. std's numbers module also has **`Nat`** (L249), the
natural numbers as data: `zero | succ(pred: Nat)`, with `add`,
`multiply`, `natural` (Int → Nat) and `integer` (Nat → Int). A program
matches and folds on a Nat the Peano way, and `ters run` stores it as an
Int (zero is 0, succ adds one, a fold loops), with nothing written about
how. A Nat is written as a number where one goes (L249b): `stepped(f, x,
5)` is five steps, through Nat's Literal (`natural(5)`), and just 5 when
it is stored as an Int. Only a whole number from 0 is a Nat (`-1` and
`2.5` are refused), and a literal something adds to is a Number as
before, since Nat has no + − ·. An Int is data the same way: its cases
are `from(n: Nat)`, n itself, and `minus one minus(n: Nat)`, −1 − n, so
`match d { from(k) → …; minus one minus(k) → … }` splits d by sign with
a Nat k in each case (examples/trits's `walked`), and runs as a test
`d < 0`. `from(3)` is 3 and `minus one minus(2)` is −3. Division rounds down, so
`remainder` has the divisor's sign. Run backwards, Int stays whole: `x · 3
+ 1 = 13` gives 4 and `= 12` gives none, whether it is written with Int's
own operations or the generic ones at an Int literal. The checker plans it
the way it runs, in the relational interpreter, not as Float64's
equations. A generic function solved with an Int given, `x · n + n` at
`n = 3`, runs at Int too: `= 12` gives 3 and `= 13` gives none.

Text has `length`, `slice`, `characters`, `split`, `join all`, `find`
(`Choice`: the part may not be there), `comes before`, `character code`
and `character` (`src/lang/text.ts`). Positions count characters, so an
emoji is one. `join all` joins a list in one step, where a fold of `join
text` would copy. `split` and `join all` (and html's `joined`, which is
it) run backwards as each other: the parts of a joined text are the text
split at the separator, the one list of parts that hold none of it, so a
printer that joins its fields has its reader in `inverse` (L172):
`inverse((r) ↦ joined([show(r.n), r.name], "|"), "12|Ada")` is
`row(12, "Ada")`. A part that may hold the separator, or a `floor` on
the way, has no single answer, and the checker says so.
Joined with nothing between (`join all(xs, "")`), every way to cut the
text is a list, one part cut at a time; and where a list's length is
known, its parts may hold the separator (I2056).

All of these run in the evaluator, the compiler (`$int`, `$impl`, `$many`
in its runtime) and forward in the relational interpreter.

On Float64, `+` and `·` round at each step, so `(a + b) + c` and `a + (b +
c)` can differ. The text and the views keep how a sum was grouped (I274):
`a + b + c` is the left-nested pairs, and a right-nested pair keeps its
brackets, `a + (b + c)`, so it reads back as written. The editor's moves
inside a Float64 `+` or `·` chain only ever swap the innermost pair, `a +
b` to `b + a`, which rounds the same; a move that would regroup is greyed
out with the reason (E264, I276). Int's `+` and `·`, and `++`, `and` and
`or`, flatten either way, since grouping doesn't change them.

### Order, and sort

`compare(a, b)` answers `before`, `same` or `after` (the std type `Order`)
for any two values of one plain type, the way `equal` answers for any
two: numbers by value (Int, Float64 and fractions), text by code point, cases in the order
their type declares them (`low` before `medium` before `high`, `none`
before `some`, `[]` before any other list), then fields left to right, so
lists go lexicographically. Functions and cells can't be compared, as
they can't be told equal. This is OCaml's `compare` and Erlang's term
order (prior art), with the cases' order taken from the program rather
than from names or hashes. `sort` (prelude) puts a list in that order: a
merge sort (von Neumann, 1945) written bottom-up, as a binary counter of
sorted runs (Okasaki's bottom-up mergesort), so every step is a fold or a
recursion the termination check accepts and its type, `(List a) -> List
a`, has no Diverge. Both run in the evaluator, compiled JavaScript (the
cases' order is written into the program as `$order`) and forward in the
relational interpreter (`run.ts compareValues`), and in WebAssembly and C.

**Float64s are ordered exactly, where `equal` is near.** `equal` lets two
Float64s within about 1e-9 of each other be equal, which an equation over
floats needs (√2 squared is 2.0000000000000004). An order can't do that: if
a is the same as b and b as c, a has to be the same as c, or a sorted list
and a set fall apart (with nearness, three Float64s a step of 1.5e-6 apart
near 1000 made a set of 2 or of 1 depending on the order they came in;
REVIEW-2026-10-26.md §1.1). So `compare` is exact: `compare(0.1 + 0.2,
0.3)` is `after`, though `equal` says they are equal. There is no NaN or
∞ to place: a `Float64` is always finite (L125a, FLOAT-VALUES-2026-11-01.md),
and −0 is the same as 0, as `equal` says. A map's
keys and a set's items are told apart this exact way, and `equal` on two
maps compares their entries with its own nearness.

### Maps and sets

A map and a set are ordinary data with one spelling (DATA-STRUCTURES.md):

```
Map k v = map of(entries: List (k, v))       -- sorted by key, no key twice
Set k   = set of(items: List k)              -- sorted, no item twice
```

The order is `compare`'s, so any plain data can be a key, and keys are
exact: two Float64 keys are the same key only when they are the same
Float64. The prelude
builds them and keeps the spelling: `empty map`, `as map(pairs)` (a later
pair wins), `put`, `remove key`, `value at` (a `Choice`: no answer when the
key isn't there), `has key`, `merge maps`, `keys of`, `values of`,
`entries of`, `map size`; `empty set`, `as set`, `add item`, `remove item`,
`has item`, `set union`, `set intersection`, `set difference`, `items of`,
`set size`. Counting words is a fold that does

```
put(counts, word, first(value at(counts, word), else 0) + 1)
```

Because each map has one spelling, two maps with the same entries are
`equal` however they were built, `show` prints them in key order, and a
fold over `entries of` goes in key order on every target (JavaScript,
Python and Go leave that order to the representation). The operations walk
the list, so each is linear; a weight-balanced tree that stores them in
log n (`src/lang/map-tree.ts`, Adams 1993) is a representation, checked
against them, which the chooser takes for a program that puts and looks up
a lot (choosing it without the program asking is C47). Haskell's
`Data.Map`, OCaml's `Map` and Rust's `BTreeMap` are the prior art.
(`test/maps.test.ts`.)

### Queues

```
Queue a = queue(front: List a, back: List a, size: Int)
Priority queue p a = priority queue(entries: Map (p, Int) a, next: Int)
```

A `Queue` gives its items back first in, first out: `queued(q, x)` adds
at the back, `front of(q)` and `dequeued(q)` take from the front (both a
`Choice`: no answer when it's empty), and `queue size` is kept, not
counted. The front is empty only when the queue is, and the back is
reversed onto it when the front runs out, so taking every item walks each
once (Okasaki's batched queue, "Purely Functional Data Structures" §5.2).

A `Priority queue` is what a simulation keeps its events in:
`prioritized(events, now + delay, arrival(p))` adds one, `soonest(q)` is
the `(priority, item)` with the lowest priority, and `without soonest(q)`
is the rest. Two items may share a priority, and they leave in the order
they were added: the Map's key is the priority and a count of what came
before, so it is a `Map` and is stored as one (the trees above), with no
heap of its own to check. (`test/queues.test.ts`, BACKLOG L177.)

### Spaces

```
Space a = space(holds: (a) -> Bool)
```

A `Space` holds what is only partly known. `space where((x, y) => x + y =
10)` is every pair on that line, with none picked. `narrowed(s, holds)`
adds a condition, and all the conditions are solved together: the line
narrowed by `x - y = 4` is the one pair (7, 3). `value in(s)` gives the
values (a `Choice`), passing over any that aren't pinned down, so the
line by itself gives none; `is empty space(s)` tells a line from nothing
at all (yes, no or unknown, as `for some` answers). `space text(s)` says what is left, `(a, b) where a + b = 10`,
and `free directions(s)` in how many ways a value can still move: 1 for
this line, 0 for a point, no answer where that isn't known exactly (both
are a `Choice`, one answer for each separate part). `nearest in(s, (1.0, 2.0))` is the value in the space
nearest to the one given, (4.5, 5.5) on this line: what is left when a
point is dragged and the conditions still hold. It takes a record of
Float64s. It goes to the nearest point
around there, so a curve that bends back may have a nearer one further
round. A limit is kept as well: with `y <= 3` a point dragged past it stops
at 3. A space is not a number: `s + 1` is a type error until a value is
taken out, and so is `=` between two, since whether two conditions let
the same values through can't be decided. WebAssembly and C can't solve
one yet. Oz's computation spaces are the prior art.
(`test/spaces.test.ts`, `test/nearest.test.ts`, BACKLOG L424.)

### Matrices

```
Matrix a = matrix(rows: Int, columns: Int, items: List a)
```

A `Matrix` of any size holds its items row by row in one list, as BLAS,
LAPACK and NumPy store a dense matrix. `matrix of rows([[1, 2, 3], [4, 5,
6]])` builds a 2 × 3 one, and `matrix rows`, `row count`, `column count`
and `matrix entry(m, i, j)` (a `Choice`, counting from 0) read it back.
`transposed`, `identity matrix(n)`, `matrix scaled`, `matrix sum`,
`matrix product` and `matrix times vector(m, v)` work for every number
type, as `+` and `×` do. The size isn't in the type yet (that needs
numbers in types), so sizes that don't fit stop the program, and the
message names both: `matrix product: a 2 × 3 matrix and a 2 × 2 one`, as
NumPy's "shapes not aligned" does.

`solved(m, b)` is the `x` with `matrix times vector(m, x) = b`, for a
square `Float64` matrix: Gaussian elimination, taking the row with the
largest first item as each pivot (partial pivoting, as LAPACK's `gesv`
does), then back substitution. A singular matrix has no answer, as
dividing by 0 has none. `determinant(m)` multiplies the same
elimination's pivots, turning the sign for each row a pivot moved past (0
for a singular matrix), and `inverted(m)` solves once per column of the
identity (no answer for a singular one). `least squares(m, b)` is the
`x` making `m·x` nearest `b` when there are more rows than columns (a
line through points), by the normal equations. `Mat2` to `Mat4` stay the fixed-size matrices
that geometry and shaders use (MATRICES.md); how a `Matrix`'s items are
stored is the compiler's choice. (`test/matrix-any-size.test.ts`, BACKLOG L44.)

## Case analysis: `match`

```
constant(expression) =
  match expression
    number(value) → value
    otherwise → fail()
```

An `arm` names a variant and binds one binder per field. A match has either
one arm per variant, or some arms plus `otherwise`. The editor makes the arms
from the type, so **a missing case can't be written**. When a variant is
*added* to a type, `addVariant` (`src/lang/refactor.ts`) adds an arm with a
hole to every match and fold over that type. The program then has new holes,
which are fine, and no missing cases, which would be errors. Adding
`tangent` to `expression` produces exactly four holes, one each in evaluate,
derivative, simplify and display, and each hole already knows its type.

A match can also choose by **value** (L164c): each arm is a literal of
the examined value's type, and the rest arm is required, since no list of
values is every value.

```
‹instruction of›(op, words, line) =
  match op
    "set" → read a register and a value(make set, op, words, line)
    "add" → read a register and two values(make add, op, words, line)
    …
    otherwise → bad(line, "no instruction named " ++ op)
```

A value comes once. `src/lang/literal-match.ts` writes it out as a chain
of `equal` tests before anything runs, so every engine runs the `if` it
already had, and it runs backwards like any `if`. C's `switch` and ML's
and Haskell's literal patterns are the prior art. `case of` (L164b) says
the same as a list of pairs, for keys that aren't literals.

### A field several cases share

When several cases have the same field, a match for it is one arm per
case saying the same thing. machine's `Instr` has `to` in six of its 21
cases. A case's field can say it is another case's field (`same`, by id,
never by name), and then `i.to` reads it on any `Instr`:

```
targets(code) = flat map(code, (i) ↦ first([i.to], else nil))
```

On a case without the field there is no answer, so the read has `Choice`
("Pattern matching by choice"); when every case has it, as `Timer`'s `id`
in `running(id, left) | paused(id, left)`, it has none. The cases must
give it one type. Before anything runs, the read becomes a generated match
with one arm per case that has the field (`src/lang/shared-fields.ts`), so
every target runs what it already runs. `set((i) ↦ i.to, instr, 9)` is
the instruction with its `to` changed, and likewise has no answer on a
case without it. A path through it works too: `set((g) ↦ g.to.line, g,
9)` changes the line of the spot on the case that has a `to` (L168b).
Haskell's record fields across constructors are the prior
art, though they throw on a case without the field
(SHARED-FIELDS-2026-11-02.md; `test/shared-fields.test.ts`).

## Loops: `fold`, and recursion the checker can see ends

```
derivative(expression) =
  fold expression
    number(value) → number(0)
    x → number(1)
    product(u, v) with u′, v′ → sum(product(u′, v), product(u, v′))
    sine(u) with u′ → product(cosine(u), u′)
    ...
```

A `fold` is a match where each recursive field also comes with its
*already-folded* value (`u′`). It's always a paramorphism: you get the part
and its result, which is what the product and chain rules need. Unused
binders cost nothing, and a view can hide them. A fold is structural
recursion, so it always ends.

A field can also hold the type inside another one, like a rose tree's
`children: List Tree` (an HTML document, JSON, a syntax tree with argument
lists). Its folded value is the container with each tree replaced by its
folded value, `List R`: the fold is mapped over the container
(`src/lang/nested.ts`, what Coq does for nested inductive types). So
`size(node(v, children)) = 1 + sum(sizes)` is a total fold, and it runs
without the JS stack however wide or deep the tree is.

Plain recursion is allowed too. The checker (`terminates` in
`src/lang/infer.ts`) uses size-change termination (Lee, Jones and
Ben-Amram, 2001): each recursive call says, for each input, whether it is
a parameter passed on as it is or a piece a match took apart from one, and
following every chain of calls that comes back to where it started, some
input must strictly shrink. That accepts one decreasing argument,
lexicographic orders (Ackermann), arguments that swap places and mutual
recursion, and rejects "ping-pong" recursion, where each call shrinks one
argument while growing the other. A let (a dot) is transparent: naming the
smaller piece keeps it the smaller piece.

When pieces can't show it, the check tries lengths (I84, `src/lang/spine.ts`).
A value's spine is how many constructors it has along the fields of its own
type (a list's length, a tree's node count), and each definition's result,
or each field of a pair or record it gives back, is read as no longer (or
shorter) than some of its inputs. Bounce's `bump into each(space, body,
others)` gives back `(body', others')` with `others'` rebuilt one cons per
cons, so as long as `others`; `bump pairs` recurs on that `others'`, which
is no piece of anything but is shorter than the list it took apart. A
recursive definition's reading is the largest one its own cases keep, and
the same size-change check runs on these sizes. It is a small case of
sized types (Hughes, Pareto and Sabry, 1996), worked out rather than
written.

A producer of lazy data ends too (guarded corecursion, L16). When every
call a group makes into itself is in a function stored in a constructor's
field, and is what that function gives back (whole, or as a field of a
value it makes, with no call into the group in its inputs or in what it
matches on), a member runs no member: it makes one value and returns.
`from(n) = term(n, () ↦ from(n + 1))` has no `Diverge`, and neither does
its `rest`. Running the stream to its end is the consumer's recursion:
`last(s) = last(s.rest())` keeps `Diverge`. A field's function that runs
what the group made (`() ↦ skip(s).rest()`) isn't guarded, and a group
that recurs now as well as behind a field is checked as before.

A count is a measure too (L46). A function that calls itself with an
`Int` input moved by a positive whole number, `steps + 1`, under a test
that compares it with a bound the call keeps (`steps < 120`, or the
otherwise of `120 < steps`; a literal, or an input passed on as it is),
ends: the distance to the bound shrinks with every call and can't go
below 0. The test may be written with `≤`, `>` or `≥` too (`if n ≤ 0
then acc else dot(…, n − 1, …)`), each the `<` it is (C303a). Counting
down towards a lower bound is the same, and running
forward in modes.ts takes it the same way. A `Float64` count isn't accepted: `2⁵³ + 1` is `2⁵³`, and `NaN`
compares false with everything, so such a count can stop moving.

Two rules make "a piece is smaller" true. Data types are strictly
positive: a type may not take itself as an input in its own fields
(`knot = wrap(f: knot → Float64)` is refused, since through it a function
could call itself without any recursion), while taking itself as an output
is fine (`rest: () → Stream` is lazy data). And only functions can be
recursive: `ones = cons(1, ones)` is refused, so all data is finite.

```
‹for each›(list, action) =
  match list
    nil → unit
    cons(item, rest) →
      action(item)
      ‹for each›(rest, action)        ← rest is smaller than list: total
```

Anything else gets the **`Diverge` effect** in its type. Newton's method
carries it, because nothing in it gets smaller:

```
newton : (expression, expression, Float64) -[Choice, Diverge]-> Float64
```

Change `for each` to recurse on `list` itself and its type, and the type of
`main` that uses it, gain `Diverge`. So termination is inferred like any
other effect, not checked against a promise. The `with fuel(n, action)`
handler turns `Diverge` into `Choice`: after n calls to possibly-divergent
definitions it fails, so `root near` has type `-[Choice]->` and its caller
handles "didn't converge" with `first`, the same way it handles division by
zero.

There are no `while` loops. Library functions cover the usual needs:
`map` and `for each` are structurally recursive, and `keep` (filter) is one
line of `Choice`.

Order: a fold computes the folded values of the children before the parent's
case runs. That doesn't matter for pure code. For effects it means a fold
runs bottom-up, so use `for each` when order matters, or fold to a function:
each case returns a function that calls its children's (queens' `safe`,
shown as `fold placed from distance = 1`), so the parent's case runs first.
Results stay strict ([RESEARCH-L254](../reports/RESEARCH-L254-2026-11-13.md): lazy ones would change
Choice's order and lose the compiled loops).

## Types

Hindley-Milner with let-polymorphism, checked in dependency
order with mutually recursive groups together (`src/lang/infer.ts`). A
let whose value is a function written there is generic as a definition is
(L224): `let same = (x) ↦ x in (same(3), same("t"))` gives `(3, "t")`, and
moving a helper into a definition or out of it never changes what
type-checks. What it reads from around it keeps one type: in `let plus =
(x) ↦ x + n`, x is n's type. What it does is one row for all its uses
(a use that prints makes it a function that may print everywhere), as
compiled code calls a function one way; each call does that row inside
the row around it, so a call under a handler (in a `part`, inside
`first`) doesn't give the other calls what the handler handles (L279). Any other value (a list, a call's result)
keeps one type, as in ML (Wright's value restriction): it is worked out
once, so all its uses see the same value. Types
are inferred from the tree and never stored, the same way names and layout
are never stored in `code.json`. There are no type annotations to write
(decided by Ersagun, 2026-12-26).

Because variables are binder ids, there are no shadowing or name-resolution
rules in the checker. The one scope error left is a *reference that sits
outside the lambda or arm that binds it*. That can only come from moving a
subtree, so the checker reports it as "has no value here: it is used
outside the function or case that introduces it".

**Recursive lets.** A let is `(name ↦ body)(value)`, and when the value is a
function it may call itself by the name, and use the inputs of the function
around it (ML's `let rec`, monomorphic inside as there):

    fibonacci(n) = let step = (a, b, k) ↦ k = 0 ? a : step(b, a + b, k − 1)
                   in step(0, 1, n)

It's checked for termination like a definition (this one counts a Float64
down, so it carries Diverge; one that takes a list apart doesn't), and
before anything runs `src/lang/lift-lets.ts` makes it a definition of its own
that takes what it uses from around it first (lambda lifting), so the
evaluator, running backwards and every compiler target see ordinary
recursion. A value that isn't a function still can't use its own name:
`ones = cons(1, ones)` has no first step to take. The palette offers the
name inside the function it names.

**Functions take all their inputs at once.** A lambda has a list of inputs
and a call a list of arguments, on every target and run backwards, so
`f(a, b)` is one step, inputs can be reordered and simplified as a list, and
nothing builds a function per argument. One input at a time is something
you ask for, from the prelude (BACKLOG L87): `curry(f)(a)(b)` is `f(a, b)`,
`uncurry` goes back, `partially(f, a)` gives `f` its first input ahead of
the rest (`map(xs, partially(add, 1))`), and `flip(f)` swaps two inputs.
Each keeps `f`'s effects in its row. Haskell curries every function and
ML-family languages mostly do; Haskell's Prelude names `curry`, `uncurry`
and `flip` (prior art).

**Interfaces and implementations** (INTERFACES.md, BACKLOG L40e). An
interface is a record of functions over one type, marked as one, and its
fields are its operations:

    interface Halving a = halving(half: (a) -> a, twice: (a) -> a)
    halving at pair = halving(half pair, twice pair)
    quarter(x) = half(half(x))          // (a) -> a where a has Halving

An implementation is an ordinary definition of the record at one type, and
a type has one of each. A use of `half` at a type with none is an error at
the use. A second implementation is an error too. Before anything runs,
arith.ts copies `quarter` once per type it is used at, and makes each
`half` a direct call of that type's own function, so nothing is looked up
while the program runs. An implementation passed as a value and taken
apart with a match is the dispatch you ask for. Prior art: Haskell's type
classes (Wadler and Blott, 1989) and Rust's traits, `dyn` on request.

**A value packed with its interface** (L256): to hold values of several
types in one list, name a type whose case packs any value that has the
interface:

    type Device = device(it: a) where a has Appliance
    home = [device(lamp(60.0, 72, 92)), device(heater(2000.0, 20.0, 15.0))]
    home draw(ds, t) = sum(map(ds, (d) => draw(d, t)))

A Device has Appliance itself, so `draw(d, t)` runs the packed lamp's or
heater's own draw, with no match, and a new type of appliance changes
nothing here (examples/household). It is boxing, as Rust's `dyn Appliance`
and Java's interfaces box: a Device is a record of closures over the value,
made before anything runs (packs.ts), and each call goes through it. Each of
the interface's operations takes the packed value first and no other value
of its type, and gives back one of its type (packed again) or none. Prior
art: existentials as objects (Pierce, TAPL ch. 24); Läufer 1996.

A number written where a type of the program's own goes is spelled by that
type's `Literal` (L204b): `literal at quaternion = literal((top, bottom) =>
quaternion(top / bottom, 0, 0, 0))` makes `2 · i` the quaternion 2i, and
`0.25` is `from fraction(1, 4)`, the digits as written (Haskell's
`fromRational`). A record of Float64s with no `Literal` still takes the
number in every part; another type with none is told where the number is
written.

### One shape, four readings

A record, a sum, an effect and an interface are one thing in the code: a
`typedef`, with a flag for the last two (model.ts, SPEC §1.5). A record is
a typedef with one case, a sum one with several, an effect one whose cases
are operations (each a call that a handler answers, below), and an
interface one whose fields are functions over a type. So a handler is a
`match` on the operations, an implementation is an ordinary definition of
the record, and at run time there is nothing but records, cases and
closures. Each pair keeps apart only what says something:

- **A closure and an implementation** are both records of functions. A
  closure is picked by the value you hold; an implementation by a type,
  before the program runs, one per type, so a call through it is a direct
  call (arith.ts copies the function per type).
- **A datum and an operation** have the same shape: an operation is a
  constructor and a handler a fold over what a computation performs. A
  datum is stored; an operation is performed where it is written, and the
  rest of the computation is the handler's to resume, later or not at all.

The bridges are written in the language, and each is a pair: **reify**
runs a computation and keeps what it did as data, **reflect** turns the
data back into the effect (Filinski's names, "Representing monads", 1994).
Each pair are inverses, by the language's own backwards machinery:
`value of` is `optional` run backwards, and `value or abort` is `attempt`
run backwards (LIBRARY.md).

| effect | handled as (its monad) | stored | reify | reflect |
|---|---|---|---|---|
| `Choice` | the first answer (Maybe) | `Optional a` | `optional(action)` | `value of(o)` |
| `Choice` | every answer (List) | `List a` | `all(action)` | `one of(list)` |
| `Abort` | the answer or the reason (Either) | `Outcome a` | `attempt(action)` | `value or abort(o)` |
| any effect `E` | its steps (its free monad) | `Steps of E R ε` | `steps of E(c)`: the next operation, with the rest (relations-and-effects/ANSWERED-LATER.md) | a match whose case resumes the rest |

The rule behind the table: **every effect has its steps, and each handler
picks a monad.** `Steps of E` is the free monad of E's operations, the one
monad that belongs to the effect itself (Plotkin and Power, "Algebraic
operations and generic effects", 2003); a handler is a fold out of it into
the monad it chooses (Plotkin and Pretnar, "Handlers of algebraic
effects", 2009). That is why one effect has several data forms: Choice is
Maybe under `first` and `optional`, List under `all`, and a count, no
monad at all, under `count`. A program writes in direct style with the
effect, and the monad is the handler's business (Moggi, "Notions of
computation and monads", 1991, is where computations as monads start).

The fourth reading has a bridge too, by hand: an implementation is stored
as a record value, passed along and taken apart with a match, which is
dispatch you ask for.

The compiler uses the laws between them (monomorphisation, closure
conversion, lambda lifting, a handler fused with its calls) and never
changes an answer doing so. Why they stay four and aren't merged into
fewer: docs/reports/CLOSURES-INTERFACES-EFFECTS-2026-11-14.md.

## Effects, and why not monads

A function type is `(params) -[effects]-> result`. The effect part is a row:
a set of effect ids, plus an optional row variable for "whatever the caller
does". That variable is what makes higher-order code work with no extra
machinery:

```
map  : (List a, (a) -[e]-> b) -[e]-> List b
keep : (List a, (a) -[Choice, e]-> Bool) -[e]-> List a
```

`map` is pure when its function is pure, and prints when its function
prints. With monads you'd need `map` and `mapM`, plus a transformer stack
whose order changes the meaning. Rows are sets, so they compose in any
order, and nothing about effects shows up in the code: it's all in the
inferred type. (This is the Koka/Eff/OCaml 5 line of design, cut down.)

A function kept **inside data** has its row written in the type, closed:
`type UI = text(shows: () -[Cells, Diverge]-> Text) | …`. A field's
function type that lists no effects is pure. So a function put in a field
can't hide what it does: taking it out and calling it has exactly the
effects the field says. (Before, each use of the type gave the field a
fresh row, and a printer could be put in a field and called back out
under a `Choice` with no error.) Data types have no row variables, so a
type can't be "pure when its function is pure" the way `map` is; a field
lists the most it allows.

A function in a variable whose row ends up **closed** that way (a page
field's `view`, once it has been shown in a text) does those effects and
no others, so each later use of the variable gets an open copy: it can be
called, or handed to `inverse`, where more happens. A definition whose own
row comes out closed gets the same at each use: a handler that parks its
continuation in such a field (Tumble's `parked`, whose `Chain.rest` says
only `Diverge`) does `Diverge` and nothing else, and a page handler that
does much more may still call it. Only the outer row
opens; its parameters keep their types. This is Koka's `open` (Leijen,
"Type directed compilation of row-typed algebraic effects"). The order of
the uses doesn't decide (L29): before a function's body is checked, each
input it gives to a case's field or to a definition already checked whose
input says what it does takes that type, so a call of it earlier, under
`first` (which handles a `Choice`), puts its row inside the call's instead
of giving it first's. `f` called under `first` and then stored in a field
that says it does nothing is a pure `f`, either way round.

The effects:

| effect | operations | handled by |
|---|---|---|
| `Choice` | `one of(list)`, `fail()`, `value of(optional)` | `first(action, fallback)`, `all(action)`, `count(action)`, `optional(action)` |
| `Console` | `print(text)`, `print error(text)`, `read line()`, `read input()` | a match; at the top, the runtime |
| `Files` | `read file`, `write file`, `add to file`, `file exists`, `list folder`, `read bytes`, `write bytes`, `offer file`, `ask for file`, `file info`, `open outside` | a match; at the top, the runtime |
| `Network` | `fetch text(url)`, `start fetch(url)`, `send request(request)` | a match; at the top, the runtime |
| `Open file` | `next line()`, `write line(text)` | `with open file(path, body)` only (L213c) |
| `Abort` | `abort(reason)` | a match with an `abort(reason)` case; at the top, the run ends (exit code 1) |
| `Log` | `log(line)` | a match with a `log(line)` case; at the top, standard error |
| `Random` | `random()` | `seeded(seed, action)`, or a match; at the top, the world's randomness |
| `Settings` | `my locale()`, `my time zone()`, `my sound latency()` | a match; at the top, the runtime (the computer's language) |
| `Time` | `now()` | a match (a test's fixed clock); at the top, the clock |
| `Wait` | `wait(milliseconds)` | a match; at the top, the runtime (not in a page) |
| `Diverge` | (any recursion the checker can't see ends) | the runtime, or `with fuel(n, action)` |
| `Cells` | `cell(x)`, `formula(action)`, `each(items, f)`, `each of(list, f)`, `read(c)` | the runtime (see "Cells" below) |
| `Update` | `write(c, x)` | the runtime; a world effect, like `Console` |
| yours | the operations you declare | a match on them |

`Console`, `Files` and `Network` are declared in std like `Random`
(HOSTS.md, L55). A program calls the builtins (`print`, `read file`, …),
whose types also say they may `Abort`; each performs its effect's
operation, so a match on that effect's operations answers it, and what
nothing handles goes to the world as before. A test collects what was
printed, or gives `read file` a file of its own. As for any effect, the
match has a case for each operation, and a case that calls the builtin
again passes it on, since a case runs outside its match. Only `Choice`,
`Diverge`, `Cells` and `Update` are still built in. Compiled to
WebAssembly or C, a match on these isn't supported yet (only operations
that never return are), and the checker's targets refuse it.

Two rules make this checkable. A definition's own value must be pure, and
anything that acts is an action, a function with no inputs. `runMain`
accepts an action only if its remaining effects are ones the runtime handles,
so an unhandled `Choice` at the top is reported before anything runs.

### What an effect can't be

Two limits, written down so they aren't found by surprise (SPEC §6.8,
L422):

- **An operation with a type of its own** can't be handed around as a
  value or stepped over. `await(ticket: Ticket a) returns a` has its own
  `a`, so a case for it passed as a value would need a type for every
  `a` (rank 2), and its data form a field whose type nobody names. That
  is why std's `Branch` forgets the ticket's type and awaits it again, and
  why the compiler lowers together and race on its own lowered code,
  where the types are gone. Koka (a System F core) and OCaml 5 (GADT
  effects with a polymorphic handler field) pay for it with first-class
  polymorphism; Ters doesn't, for now. An effect that takes types
  (`Send a`, `State s`) is fine: `steps of Send` takes its types.
- **A rest runs once.** A monad that resumes its continuation several
  times (lists, probability distributions, backtracking parsers) can't be
  a program's own effect, so a program can't write its own search order as
  a handler. `Choice` is built in for that, handled by `first`, `all`,
  `count` and `optional`.

### Effects you define

An effect is declared exactly like a data type, with one flag: its cases are
its *operations*, and each case's fields are what the operation is given.
An operation either returns a value of a declared type, or never returns:

```
effect Ask   = ask(question: Text) returns Float64
effect Abort = abort(reason: Text)                  -- never returns (std)
effect Log   = log(line: Text) returns Unit          -- std
```

Calling an operation performs it: `ask("width")` has type
`Float64` and adds `Ask` to the caller's row, so a function that asks is
`() -[Ask]-> Float64`. Handling it is a **match on the operations**, with the
computation that performs them as the value examined:

```
match width() + height()
| ask(question) → if question = "width" then 30 else 12      -- the answer
```

```
match show(check(n))
| abort(why) → "refused: " ++ why                            -- the value of the match
```

That is OCaml 5.3's effect cases in `match` (`match f () with effect (Ask q), k -> …`),
minus the continuation `k`, and it's why there is no new node kind: a
handler is a match, an operation is a case, performing is calling. The
match's value is the computation's value when it finishes normally. Each
case runs *outside* its handler (deep handlers), so a `Log` case that logs
reaches the next handler out, and in the end the runtime.

One handler answers one effect: its cases are the operations of one
effect, and a case for another's (`warn` beside `ask`) is refused as "warn
is not an operation of Ask". The other effect's operations pass through to
a handler further out, so two effects are answered by two handlers, one
inside the other:

```
match (match work()
       | ask(question) → 30)
| warn(line) → unit
```

This is by design, as in Koka (where a handler is for one effect): it lets
the checker say which one effect a handler removes from the row.

A handler may also say what its normal finish gives, in the match's
`otherwise` slot, as a function of the computation's value. That lets the
handler change the result's type (OCaml's value case, L57):

```
match half(n)
| abort(why) → none
| done(x)    → some(x)                                       -- Optional Float64
```

Compiled JavaScript, WebAssembly and C run it too.

And it may have a **release**, a last case run once when the handler ends,
however it ends (L213a, RESOURCES-2026-11-03.md): after the normal
finish; before the case of a handler further out that an operation which
never returns (an `abort`) went to; and on the way out when nothing caught
an Abort, or the program stopped. Handlers inside one release first. This
is what closes what a handler opened, so a resource is a handler and never
a value:

```
match work()
| ask()     → 41
| release   → log("closed")
```

A release may only log, since it runs on every exit and can't itself fail
or wait; and a handler with one can't let a `Choice` through, since a
search could leave its body and come back after the release. The
evaluator runs releases, a `with fuel` outside the handler running out
included, and so do compiled JavaScript, WebAssembly and C.

The first resource is a file kept open (L213c): `with open file(path,
body)` runs `body` with `next line()` (the file's next line, none at the
end) and `write line(text)` (a line added at its end) answered by that file,
and its release closes it. The file's number stays inside the prelude's
handler, whose operations on it (std's `Kept files`, which the runtime
answers around `main`) are private to the library, so a program can't keep
an open file, put it in a list or use it after it is closed:
outside `body`, `next line` is answered by nothing. A release may close the
file it holds, which can't fail or wait either. Two files open at once wait
for handler names (RESOURCES step 2): the inner one answers.

The continuation isn't a value, on purpose. Every operation is one of two
shapes, and those two cover what programs need (errors, configuration,
logging, IO, mocking IO in tests) without first-class continuations:

- **It returns** (`ask`, `log`): the case gives the answer and the
  computation carries on with it, once. The answer must be one value: a
  case that may give several or none (`Choice`) is an error, so a handler
  can't secretly resume twice.
- **It never returns** (`abort`): the case's value becomes the value of the
  whole match and the rest of the computation is dropped, including any
  alternatives it still had (a cut, like ISO Prolog's `catch/3`).

Both compile to plain JavaScript without capturing continuations: an
answer is a call to the handler's case found on a stack of handlers, an
abort is an exception caught by its match (this is how Koka and Effekt
compile tail-resumptive and abortive handlers). An effect can take types,
as a data type can (L56): `effect Yield a = yield(value: a) returns Unit`,
and a row holds it applied, so `words : () -[Yield Text]-> Unit`, and the
handler's case sees `value` as Text. A function that only passes values on
is generic over them: `pass on(x) = yield(x)` is `(a) -[Yield a]-> Unit`.
This is how Koka, Unison (`{Stream a}`) and Effekt write it. One limit for
now: a function type written inside a data type can name such an effect
but not its argument, which is left open there.

An operation can also have **type variables of its own** (L71a): `effect
Pick = pick(first: a, others: List a) returns a`, where `a` is pick's and
not Pick's. Each call chooses it, so `pick(1, [2])` is an Int and
`pick("x", ["y"])` a Text under one handler, and the row says just `Pick`.
The case that handles it works for every `a`: it can give back `first`,
but not a Text. This is what `await(ticket: Ticket a) returns a` needs
(OCaml 5's effects as GADT constructors; Koka's polymorphic operations).
An effect used at two types in one place (`Yield Int` here, `Yield Text`
there) is an error at the call.

**Answered later** (ANSWERED-LATER.md) is the third shape, for waiting:
`effect Yield = yield(item: Float64) returns Unit, later`. Its case is given
the rest of the computation as a function, `| yield(item) with rest → …`,
which it may resume once, now or later (it can be stored, say in a list of
parked fibers), or drop. The rest has the type `(answer) -[the match's
effects]-> the match's value`, and resumes under the same match. The
checker refuses resuming it twice on one path; once it has been passed on,
a second resume stops the run with that reason. A generator, a page that
waits for a fetch, and a round-robin scheduler of two fibers are each a few
lines in the language (`test/later.test.ts`). The evaluator runs it,
and so do compiled JavaScript, WebAssembly and C. This is Koka's `ctl` with OCaml 5's
one-shot continuations. A case may also leave the rest out and answer at
once, as any operation's case does: resuming at once is answering.

A handler keeps state by passing it along as it resumes: its cases give a
function of the state, and resume with `rest(answer)(new state)` (the
parameter-passing handlers of Plotkin and Pretnar). The prelude's
`simulated(seed, action)` does this for tests of waiting (L63): it answers
`await` and `start timer` (both answered later) on a clock that starts at
0 and never really waits, a timer it starts being a ticket `at` its
deadline, and when several tickets are ready at once it picks which goes
on with Random, seeded by `seed`. The same seed gives the same schedule
every run, so an order that goes wrong is a seed to paste into a test
(`test/simulated.test.ts`; FoundationDB's deterministic simulation, Will
Wilson 2014, is the prior art). The evaluator and compiled JavaScript pick
the same.

Errors with reasons are now `Abort` (REVIEW.md §4.3): `read file` aborts
with "no such file: notes.txt", and `Choice` stays reason-free, for search.

### State, a handler written in the language

```
effect State s = get state() returns s, later | put state(value: s) returns Unit, later   -- std
```

`with state(initial, action)` runs the action with both answered and gives
its value and the last state: `with state(0, () ↦ put state(get state() +
1))` is `((), 1)`, and `change state(f)` puts `f` of the state. It is the
classic state handler (Plotkin and Pretnar, 2009), written in the prelude:
each case answers with a function of the state so far and hands the rest
the next one, and the normal finish pairs the value with the state. It is
not a Cell: nothing is woken, a put is only the next value
(`test/state.test.ts`, BACKLOG L16).

### Send, Receive and `piped`

```
effect Send a = send(item: a) returns Unit, later          -- std
effect Receive a = receive() returns Optional a, later      -- std
```

`piped(producer, consumer)` runs the consumer and answers each `receive()`
with the producer's next `send(item)`: `some(item)`, or `none` once the
producer has finished. The producer runs only as far as the consumer asks,
so their prints interleave (`test/state.test.ts`, BACKLOG L64). It is
written in the prelude on the steps of Send: `steps of Send(producer)` runs
the producer to its first send and gives it back as `send(item, rest)`, or
`done(value)` once it has finished, and `piped` hands that along as the
state of the consumer's handler, as with State above. The steps of an
effect that takes types take its types first: `Steps of Send a R e`
(L421). This is the pipes of Kammar, Lindley and Oury, "Handlers in action" (ICFP 2013).

### `Optional`: the data form of Choice

`Choice` is how absence is *computed*; it can't be stored in a record or a
list. `Optional a = none | some(value: a)` is how it's stored, and two
functions cross between them: `optional(action)`, the at-most-one sibling of
`all` (the first answer as `some(answer)`, or `none`), and `value of(o)`,
which is `Choice` again. There is still no null: `none` is a case you
match on.

### `Outcome`: the data form of Abort

`Abort` has a reason but, on its own, can't be stored either: a batch
import that should keep going past a bad line, or a form with several
fields, wants "this one failed, and why" in a list. `Outcome a = done(value:
a) | refused(reason: Text)` is how it's stored, and the same two crossings:
`attempt(action)` runs the action and gives `done(answer)`, or
`refused(reason)` if it aborted (its type takes `Abort` out of the row,
`(() -[Abort, e]-> a) -[e]-> Outcome a`), and `value or abort(o)` is the
`Abort` again. Both are prelude definitions over an ordinary match with an
`abort(reason)` case. So the whole error story is: `Choice` for no answer,
`Abort` for a reason, an effect you declare for a typed error, and each
with a data form. Rust's `Result` and `?` are the influence; the
difference is that here the effect is the default and the data the
exception. (`test/outcome.test.ts`.)

### The world and Choice

`count(() => x = one of([1, 2, 3]); print("trying " ++ show(x)); fail())`
used to print three lines and return 0: printing on a path that was then
abandoned still happened. With files or payments that is a bug factory. So
the **world effects** (`Console`, `Files`) may not run while a `Choice` is
open: a function that does both is an error ("this does Console while a
Choice is open … handle the Choice first and act on its result"), and so is
handing a world action to something that runs it under `Choice`
(`first(say, …)` where `say` prints). Handle the search first, then act on
its result. `Log` isn't the world (it is debugging output), so it may run
anywhere, searches included.

The rule comes from the types. The function a search runs (`all`, `count`,
`first`, `optional`) has an effect row of its own, and that row may not take
`Console`, `Files` or `Update`: binding one there is a type error, wherever
the effect comes from (a call in the thunk, a printer taken out of a list, a
function passed down from a caller). The search's row is *contained in* the
row of the call, not equal to it: whatever else the searched function does
(`Abort`, `Log`) the call does too, but the code beside the call may print
freely, and `first`'s default, which runs after the search, may act.
A definition whose own effects include both an unhandled `Choice` and a
world effect is an error too, since its caller handles the `Choice` around
the whole call.

A function that runs a search on what it is given says so in its type, and
its pin keeps it: `keep`'s predicate row may not take the world, and is
contained in `keep`'s own row (tests: "a printer taken out of a list and
called under a search is refused", "a pinned library function that searches
keeps the rule and passes its function's effects on"). This replaced a walk
over each function's calls (`worldUnderChoice`), which missed a function
held in a data structure (EFFECTS-REVIEW-2026-10-24 §2.1). Rows contained in
other rows are Koka's subeffecting and row openness (Daan Leijen, "Type
directed compilation of row-typed algebraic effects", POPL 2017) used for
one more constraint, like `plain`; refusing the world inside a search is
what Verse does for code that may fail (its `<transacts>` effect), here
written as a row that can't hold the world (influence).

### The world

The world effects have one handler, the runtime's `World` (`run.ts`): the
evaluator takes one (`Runtime.world`), and `src/lang/world.ts` is Node's.
Operations that can fail (`read file`, `write file`, `list folder`,
`read input`) abort with the reason, at the place they were called, so an
ordinary `match … | abort(why) → …` catches a missing file. A command-line
`main` takes the arguments as `List Text` and returns the exit code
(`runProgram`); an `Abort` nothing handles prints its reason to standard
error and exits with 1. Command-line arguments aren't an effect: they're
`main`'s input.

### Random

`Random` is an effect declared in std like any other, with one operation:
`random()`, a Float64 in [0, 1). There are three ways to answer it:

- `seeded(seed, action)` runs `action` with numbers that are the same on
  every run for the same seed (xoshiro128** by Blackman and Vigna, seeded
  with SplitMix32: `src/lang/random.ts`). The evaluator and compiled code
  use the same generator, so they draw the same numbers bit for bit, which
  is what makes a program that rolls dice testable.
- A match answers it like any operation that returns:
  `match roll() | random() → 0.5` is a die that always lands in the middle.
- What nothing handles, the world answers, from the platform's
  cryptographic randomness (`World.random`).

`Random` is not a world effect: drawing a number changes nothing outside
the program, so a search may draw (`all(() => x = one of(xs); random() <
0.5 …)`). Under `seeded`, each alternative takes the next numbers, depth
first, and an abandoned alternative doesn't give its numbers back.

Run backwards (`relate`), `seeded` only reads forward: once its seed and
action are known, the action runs with the same generator, so a function
like the dice page's `a hundred rolls(seed)` agrees in both directions.
Finding a seed from its rolls would mean searching the seeds, which it
doesn't do.

### Time

`Time` is a std effect with one operation, `now()`: milliseconds since
1970 (UTC), as a Float64. `Wait` is another, `wait(ms)`, which pauses the
program. Like Random, neither is the world: reading the clock or pausing
changes nothing outside the program, so both may run under `Choice`, and
a match can answer them (a test fixes the clock with `match … | now() →
0`, and skips the pauses with `| wait(ms) → unit`). What nothing handles,
the world answers (`World.now`, `World.wait`; Node's wait sleeps without
spinning).

There is no tick or timer operation. In a page, the clock is a cell the
browser writes on every animation frame, once something has read it, and
`now()` reads that cell. So a part that shows the time runs again each
frame, and nothing else does (`text(() => show(floor(now() / 1000)))` is a
seconds counter; its text changes once a second, because a watcher only
sets what really changed). This is a time-varying value, the idea of Fran
(Elliott and Hudak, 1997) and of Elm's time subscriptions, falling out of
the cells a page already has. A page can't `wait`: `Wait` isn't in its
rows, so a part that waits is a type error.

### The web

`fetch text(url)` is the body of an HTTP GET, as Text. It has the
`Network` effect and aborts with the reason when there is no body to be
had (no connection, a status that isn't 2xx), so a `match … | abort(why)
→ …` around it is how a program says what to do then.

`Network` isn't a world effect, so a search may fetch. A GET reads and
doesn't change anything (RFC 9110 calls it *safe*), and the runtime
fetches each address once per run and remembers the answer, failures
included. So a search that backtracks never asks a server twice, and an
address read twice in one run gives the same text both times. On a page a
run is one event: a click's handler fetches each address once, however
often it is retried, and the next click asks again, so a page can poll,
refresh and retry after a failure (L59c). What a view fetched is kept for
the page, so a view that runs again shows what it asked for.

On the command line the program waits for the reply (Node's world hands
the request to a child process and blocks on it). A page can't wait, so
in a page `fetch text` asks and, until the reply lands, *suspends*: a view
that fetched keeps what it shows and runs again when the reply comes, and
an event handler stops there and goes on from the fetch when the reply
lands (L59): what it did before the fetch (writes to cells and files,
printing) has happened once and stays, and the rest runs once, after. The
evaluator can do this because its continuation is frames on the heap
("How it runs"), so keeping where a handler stopped is keeping a pointer,
as a handler keeps the rest of an operation answered later. Where the run
can't be kept (compiled JavaScript for now, or a fetch inside a function
a builtin called), the handler is taken back and runs again from the start
with the same event: its writes to cells and files are undone and its
printing never happens (`attempt` in `src/lang/cells.ts`, software
transactional memory's retry), so each write still happens once. This is Solid's `createResource` and React's Suspense, built from
the cells a page already has (`Pending` in `src/lang/cells.ts`).
`while waiting(action, shown)` is Suspense's fallback (L255): the
action's value if it has it now, else `shown`, so a view can say
`while waiting(() -> fetch text(url), "Loading…")` and show that until
the reply lands, then the reply. Where nothing waits (the command line
waits for the reply) it is the action's value. A view's
row has no `Abort`, so a view that fetches has to catch it and show
something; a handler may let it go (the page logs it).

`send request(request)` sends any request: `request(method, url,
headers, body)`, a header being a `tuple(name, value)` and the body
`Bytes`, as HTTP sends it (`utf8 of("…")` writes a text there, and
`text of utf8(response.body)` reads one back; an image or any other
binary body goes as it is), and gives a
`response(status, headers, body)` whatever the status, so a 404 is a
response to look at, not an `Abort`; it aborts only when the request
can't be sent. It is a `Network` operation too, so a handler can answer
it (a test's fake server) and the world answers what nothing handles.
The world sends each distinct request (method, address, headers and body)
once per run and remembers the response, so a search that backtracks
never sends a POST twice; a program that means to send the same request
twice says what differs. This is the Fetch standard's Request and
Response, and Elm's Http, where a request is a value a runtime sends.
Evaluated and compiled to JavaScript, on the command line and in a page,
where a handler that sends stops there and goes on when the response
lands, as with `fetch text` (L191b); bodies as bytes are still to come
(BACKLOG L191).

### Cells: reactivity and values on demand

Is this effect system the same thing as Solid.js's reactivity? In one
precise sense, yes. In Solid (Ryan Carniato, https://www.solidjs.com),
reading a signal inside an effect or a memo records a dependency through a
global "current listener"; writing the signal runs again exactly the
effects and memos that read it. Seen through effects, reading is an
*operation*, and the tracking context is its *handler*: the code that
reads doesn't say who is listening, the nearest handler around it decides.
A deep handler's dynamic scope is that "current listener". So the language
has one more effect, with its handler in the runtime (`src/lang/cells.ts`):

```
cell    : (a) -[Cells]-> Cell a                       -- Solid's createSignal
formula : (() -[Cells, Diverge]-> a) -[Cells]-> Cell a  -- createMemo, lazy
read    : (Cell a) -[Cells, Diverge]-> a              -- reading either
write   : (Cell a, a) -[Update]-> Unit                -- the setter
```

The handler records, for every formula and every *watcher* (Solid's
`createEffect`; the page that shows a program makes one per changing part),
which cells it read on its last run. A write marks the readers dirty and
their readers "check"; nothing is recomputed until it is read, and a
"check" formula recomputes only if a source's value really changed. That is
Milo's "Reactively" algorithm ("Super-charging fine-grained reactive
performance", 2022), credited in the code. Dependencies are found while
running, so a branch not taken isn't tracked: a text that shows the count
only when details are on stops running when the count changes while
they're off.

What the types add over Solid:

- **A view can only read.** `text(() => show(read(count)))` is
  `() -[Cells]-> Text`. A button is `() -[Cells, Update]-> Unit`.
- **A formula can't write.** Its action's row is closed, `[Cells,
  Diverge]`, so `formula(() => write(…))` is a type error. Solid warns
  about writes in memos at run time; here they can't be written.
- **A list mapped item by item.** `each(items, f)` is a formula over a
  cell's list that keeps what `f` made of an item still in the list, and
  maps only new ones; each item's `f` runs in an owner of its own, so a
  cell it makes lives as long as the item. It is Solid's `mapArray`, which
  `<For>` is built on (prior art), and the html module's `for each` is it.
  `each of(list, f)` is the same over a list inside a cell's value, as a
  row of `each` has it (its item's steps): only that list's rows are made
  or moved when it changes, and the row it's in stays as it was.
- **No writes on abandoned paths.** `Update` is a world effect, so a write
  under an open `Choice` is the same error as printing there. Reading isn't
  world, so a search may read cells.
- **`Cell a` isn't plain data.** Two cells holding the same value are two
  cells, so cells can't be compared or shown, and neither can data holding
  them.

**Values on demand are the same handler.** A formula runs when first read
and is kept until a cell it read changes: with no cells to change, that is
call-by-need, Haskell's laziness. So data with a `Cell` in a field is lazy
data, computed once, which is what NUMBERS.md wanted for infinite
continued fractions:

```
type CF = end | term(whole: Int, rest: Cell CF)
square root(n) = … term(a, formula(() => root terms(…)))
```

Reading more terms reads more `rest` cells; each one runs its formula once.
Gosper's arithmetic on these (`plus`, `minus`, `times`, `over`) is an
ordinary program in `src/lang/cells-programs.ts`, and showing one more term
of six numbers runs about nine formulas and watchers instead of
recomputing them. Adapton (Hammer, Phang, Hicks, Foster, PLDI 2014) is the
paper that made "demand-driven" and "incremental" one mechanism; this is a
small version of it.

Both programs run live at
[reactive.html](https://ersagunkuruca.github.io/language-lab/reactive.html) (built by
`editor/build.ts` from `editor/reactive.ts`). The page is a value: `main`
runs once and returns std's `Html`, like every page (WEB.md), whose
changing parts are functions; `src/lang/html.ts` puts each one in a
watcher, so a change touches only its own element. That is Solid's
compiled JSX, as data. `button`, `row`, `entry`, `slider` and the rest are
definitions in the program that build elements.

What is deliberately not there, and why:

- **No handler for Cells written in the program.** The handler keeps
  state (values, readers) and handlers in the language have neither state
  nor continuations, so it is the runtime's, like `Console`'s. A program
  can't swap it for, say, a server-side renderer that answers every read
  with the initial value; with handler state that would be one `match`.
- **`read` says `Diverge`.** A formula's action runs at some later read,
  so its effects can't show up where it was made. It may have `Cells`, and
  `Diverge`, because a lazy producer of endless data (`√2`'s terms) is
  recursion the checker can't see end. So `read` may not finish, and its
  type says so: everything that reads a cell is `Diverge` too, the way
  everything that calls a possibly endless function is. (Before the second
  review, `read` hid it, and a page could hang with a total type.) A page
  handles it: each update (a text, a part, an attribute, a handler) runs
  under a step budget, the same count as `with fuel`, a million calls into
  definitions not proven to end. One that runs out shows "didn't finish"
  in place of its text or part, and runs again when a cell it read
  changes; a handler that runs out stops, keeping the writes it made. A
  check for *guarded corecursion* gives a producer whose recursion is
  behind a function field no `Diverge` (L16, beside the termination check); one
  behind a `formula` is still `Diverge`.
- **Compiled, Cells runs on the same handler.** The compiler turns
  `cell`, `formula`, `read` and `write` into calls on one `Cells` instance
  in its runtime (cells.ts), so a compiled program updates and remembers
  exactly as the evaluator does.

### Check: tests are definitions

`Check` is std's effect for tests, with one operation, `expect(holds,
what)`. A definition that performs it is a test, and its type says so
(`reverse twice : (List a) -[Check]-> Unit`): no attribute, no naming
rule. `ters test <program>` runs each one on the inputs saved with it
(`examples.json`, the editor's Run), then on small values of its inputs'
types, smallest first and never random, so the first failure it prints is
the smallest one and the same every run. A failing `expect` doesn't stop
the test: every one is reported with the inputs it failed on. A law for
any type (`a`) is tried at Int. A test may search (each path is checked)
and may handle any other effect itself. Any definition, not only a test,
can keep accepted answers in `examples.json`
(`{ "inputs": ["2"], "answer": "3" }`): `ters test` runs it on those
inputs and compares what it prints with the answer, first, as if it
were `expect(f(2) = 3)`. A result is kept under the hash of the test and
everything it uses (`.lab/checks.json`), so a test nothing changed under
isn't run again; `ters test --fresh` runs them all. Design and later steps:
TESTS-IN-THE-LANGUAGE.md (T7).

### Where effects go

A function's effects show in the type of whatever calls it, all the way up
to `main`. A few places take some away on purpose, and these are all of
them. Each calls one function, `discharge` (`src/lang/ledger.ts`), and this
table is generated from those calls (`npm run ledger-table`), so a new
place (a profile, a runtime handler, a builtin that runs what it's given)
is a new row, added on purpose. `test/ledger.test.ts` checks that each
builtin's type takes away exactly what its row says.

| where | takes away | why |
|---|---|---|
| a match on an effect's operations | any effect declared with operations (Abort, Log, Random, your own) | a case for each operation says what it does: the handler |
| a page's event handler | Cells, Update, Console, Files, Abort, Diverge, Time, Wait, Await, Network, Random, Log, Settings, Permissions | the page runtime runs a handler when its event comes, under a step budget, and logs an Abort; a log line goes to the browser's console; a wait lands what the handler did so far, and the rest runs when it's answered |
| a page's text, part or attribute value | Cells, Diverge, Time, Network, Log, Choice, Settings | the page runtime runs a view in a watcher, under a step budget, after main has returned; a view with no answer shows nothing; a log line goes to the browser's console, once per run |
| a program's main | Console, Files, Update, Cells, Diverge, Network, Log, Abort, Random, Time, Wait, Await, Settings, Permissions, Environment, Kept files | the runtime handles them around main: the world, cells, the clock, timers and the web; an Abort ends the program with its reason |
| a shader | Diverge | only under a literal with fuel, which gives each pixel a step budget |
| a sound's block function | Cells, Update, Random, Diverge, Settings | the audio runtime runs it on each block, under a step budget, with Random seeded and Settings answered as on the page; a block that doesn't finish plays silence |
| a sound's maker | Cells, Diverge | the audio runtime runs it once to get the block function, and in a page once more in the audio thread, so it may only make cells |
| a test run by ters test | Check, Choice | the test runner handles Check, collecting every expect that failed, and runs each path a search takes |
| all, count | Choice | every answer, collected into a list or counted |
| first | Choice | the first answer, or the default when there's none |
| formula, each | Diverge | a formula runs when it's read, so read has Diverge instead |
| optional | Choice | the first answer as some(answer), or none |
| seeded | Random | the same numbers for the same seed, from a generator in the program |
| with fuel | Diverge | at most n calls that may not end, then no answer: Diverge becomes Choice |

### How it runs: no stack limit

The evaluator (`src/lang/run.ts`) is a small machine, not a recursive
interpreter. What is left to do after the current expression (the
continuation) is a linked list of frames on the heap, and every choice
still open is a choice point holding that continuation. So recursion depth
is limited by memory, not by the JS stack: summing a million numbers by
`fold` or by plain recursion both work (`test/scale.test.ts` pins 200,000;
`node bench/limits.ts` times up to a million). A frame is never changed
after it's made, which is what lets a choice point resume it later.

### Choice: Verse, Prolog, `null`, and the solver's branches are one thing

Evaluation produces a lazy stream of results (`src/lang/run.ts`). Pure code
produces one. `one of` produces several, `fail` produces none, and a call
runs once for every combination of its parts' results. The handlers consume
the stream: `first` takes the first result and otherwise runs the fallback,
`all` collects every result, and `count` counts them. Some things this one
mechanism covers:

- **Search.** Eight queens is a fold over the rows that picks
  `one of(range(size))` for each row and fails if the queen isn't safe.
  There's no search code. `first` gives one board, `count` gives 92, and
  `all` gives every board.
- **Absence.** There is no `null` and no `Option`. "Might not have a value"
  is `Choice` in the type, and the caller must handle it, because an unhandled
  `Choice` can't reach the top. `evaluate` fails on division by zero instead
  of returning NaN, and `main` prints "undefined" via `first`.
- **Pattern matching by choice.** `constant(e)` is "the number inside, or
  fail". `simplify` uses it as
  `first(() => number(constant(l′) + constant(r′)), () => …)`, which reads as
  "if both sides are constants, add them, else…". That's Verse's failure
  context, using nothing beyond the three operations above.
- **Canonical answers.** `first` is the canonical answer, just as the
  solver's first branch is `sqrt(4) = 2`. The `invertible/` solver now
  exposes `results(rel, known)` as a lazy stream ordered canonical-first, so
  a solved relation can become a function with the `Choice` effect: each
  solver branch is one choice. That join isn't made in code yet; it's the
  obvious next step.


### The command line: `ters`

`cli/ters.ts` (also `npm run ters --`) runs a program saved by the editor,
or a folder of side tables like `examples/wc`:

```
node cli/ters.ts run examples/wc notes.txt todo.txt     # compiled (--evaluator: the evaluator)
node cli/ters.ts compile examples/wc -o wc.mjs          # a JavaScript module
node wc.mjs -l notes.txt                               # same output, same exit code
node cli/ters.ts check examples/wc                      # errors, and each definition's type
```

`node cli/ters.ts` with no command lists the rest: native and WASI
programs, pages and phone apps, tests, `diff` and `git-setup`, `mcp`, and
publishing modules (RUNNING.md has the examples).

Without this repository, `ters` is one file, `ters.mjs`, that the site
serves (I272). Node 22.18 is all it needs:

```
curl -LO https://ersagunkuruca.github.io/language-lab/ters.mjs
node ters.mjs git-setup      # this repository's git diff and merges read program files
node ters.mjs check myprogram
```

It runs, checks, tests, diffs, merges and compiles to C and WebAssembly,
and keeps its cache in `~/.cache/ters`. `ters compile`, `build-web` and
`build-app` need a checkout, and say so.

`examples/wc` is the proof: a word count written in the language, after
Unix `wc` (Version 1 AT&T Unix, 1971; the options and layout follow GNU
coreutils `wc`). It counts lines, words and characters in one fold over a
file's characters, takes `-l`, `-w` and `-c`, reads standard input when
it's given no file, and prints `wc: no such file or folder: x` and exits
with 1 when a file is missing. The missing file is an `Abort` from
`read file`, caught by a match in `count files`. Its counts match `wc`'s
(`test/cli.test.ts`). Run by the evaluator it counts 200,000 lines in about
25 seconds, and compiled in about one.

### Pages: web apps

A page is a program whose `main` takes nothing and returns an `Html`,
an ordinary data type in std (WEB.md has the design and the reasons):

```
row  View      = Cells, Diverge, Time, Network, Log
row  Handler   = Cells, Update, Console, Files, Abort, Diverge, Time, Network, Random, Log
row  Sound     = Cells, Update, Random, Diverge, Settings
type Html      = element(tag: Text, attributes: List Attribute, children: List Html)
               | text(shows: () -[View]-> Text)
               | part(view: () -[View]-> Html)
type Attribute = property(name: Text, value: () -[View]-> Text)
               | on(event: Text, then: (Event) -[Handler]-> Unit)
               | listen(to: Input, play: (List Float64, Float64) -[Sound]-> List Float64)
               | listen in stereo(to: Input, play: (Tuple2 (List Float64) (List Float64), Float64) -[Sound]-> Tuple2 (List Float64) (List Float64))
               | listening while(on: Cell Bool)
type Event     = event(value: Text, key: Text)
type Input     = microphone | recording(address: Text) | no input
```

`View`, `Handler` and `Sound` are named rows in std (HOSTS.md, L58): what
a host lets the functions it runs do, written once as a definition. Each is
the ledger's list (below), so the type and the runtime can't disagree. A
type shows a row by its name where the name was written, and only while it
has exactly those effects. A function that happens to do Cells and Diverge
isn't shown as anything but that. Koka's effect aliases are the prior art.

`listen` plays a sound (AUDIO.md) when its element is clicked, and stops
it when it's clicked again: the input, a block of 128 samples at a time,
through `play`, to the speakers. `play` is given each block and the rate
the samples come at (samples a second: 48000 or 44100 in a browser,
whatever a phone opened), so a pitch or a click lands right on any
device. With `no input` the blocks come in silent and no microphone is
asked for: a metronome or a synthesizer. `play` runs on the audio thread, where
main runs once more to make it; cells main made are the same cells there,
so a handler's write to one (a knob) reaches the sound as it plays, and
what the block function writes to one (a level, the beat it is on)
reaches the page at the next frame, which draws what reads it again. main
there is answered what it was on the page: the same random numbers and
clock readings, in order, so it makes the same cells.

Pages are written with the **html module** (`library/html.json`, built
from `src/lang/html-source.ts`), ordinary functions that build these
values. Each tag is a function of its children (`p([words("Hello")])`,
`section`, `h1`, …, and `tag(name, children)` for the rest); text that
doesn't change is `words(t)`; attributes are added by wrapping:
`styled("color: #777", p(…))`, `classed("lead", …)`, `named("roll", …)`,
`with([attribute(name, value), on(…)], …)`. `button(label, then)` is a
button with a click handler. `for each(items, row, ul)` draws a cell's
list and keeps the row of an item that's still there when the list
changes, with whatever the row holds, as Solid's `<For>` does (prior art).
A style sheet is a list of rules,
`style sheet([rule("h1", "font-size: 28px"), media("(prefers-color-scheme:
dark)", […])])`, which a program keeps as a definition of its own. Each
tag a function is Elm's Html module (prior art), markup as plain data is
Hiccup's.

`main` runs once; each function in the value runs in a watcher of the
Cells handler, so a write re-runs only the texts, attributes and parts
that read that cell (Solid.js's model, no virtual DOM). The rows are the
guarantees: a view can't write or print, a handler can't leave a search
open around a write. In the browser, `print` goes to the console and
files are `localStorage` entries named after the program. A view that
reads `now()` runs again every animation frame ("Time" above), and one
that fetches shows its reply when it lands ("The web"). Handlers may draw
random numbers; views may not, since they run again whenever a cell they
read changes, and a different number each time isn't a view. Both may `log` (to the console; a view logs each time it runs).
`examples/dice`, live at
[apps/dice.html](https://ersagunkuruca.github.io/language-lab/apps/dice.html),
uses all three: Roll draws from the world, "Roll 100 with seed 7" adds the
same hundred rolls every time (`seeded`), and the status line counts the
seconds since the last roll by reading `now()`.

```
node cli/ters.ts build-web examples/converter -o converter.html   # one HTML file, nothing else
node cli/ters.ts run examples/converter > static.html             # the page drawn once, as static HTML
```

`examples/converter`, live at
[apps/converter.html](https://ersagunkuruca.github.io/language-lab/apps/converter.html),
is the proof: ten fields over three quantities, where each field is the
function that shows it (`as °F(c) = show(c × 9 / 5 + 32)`) and typing
in it runs that function backwards (`solve as °F(out = text) for c`).
Text the function can't produce, like `hot` or `68.0`, has no answer, so
the field is marked and nothing changes. The evaluator and the compiled
page draw and react alike (`compiler/test/web.test.ts`).
## Relations inside programs: `solve`

A `solve` node uses a function in the direction chosen where it's used.
The function can be any definition (a predicate like `polar` is solved with
its result given as `true`, see "One world" below), or a numeric builtin
read as `out = f(…)`. The node's
`given` ports are computed by expressions. Its `binds` ports are solved for
and bound to binders the body can use, all from the same solution, so several
outputs stay consistent with each other (`src/lang/solve.ts`,
`examples/relations`):

```
‹to polar› : (Float64, Float64) -[Choice]-> (Float64, Float64)
‹to polar›(x, y) =
  solve polar(x = x, y = y) for length, angle
    pair(length, angle)

‹square roots› : (Float64) -> List Float64
‹square roots›(y) = all(() => solve square(result = y) for x → x)
```

A definition can name its results (RESULTS.md): `polar(x, y) → length,
angle = …` is still the predicate over four ports, and says that given x
and y it gives length and angle. A use in that direction reads as the
results side by side, `length, angle = polar(x, y)`, and is the same solve
node underneath. The checker says at the definition when its inputs can't
pin its results down. Another definition can give a relation's other
direction (POLAR.md): `unpolar(x, y) → length, angle = √(x² + y²),
atan2(y, x)`, marked as a direction of polar, answers every solve of polar
given x and y, with one answer instead of a search. Trig's own `polar`
works the same way at any number type: `length, angle = polar(x = 3, y =
4)` is answered by that type's `unpolar`, because unpolar is a field of
the same interface over the same four ports, read the other way.

The effect comes from the solver's static `direction()`. Exactly one answer
that can't fail is pure: the missing addend of `+`, for instance. Several
answers, or possibly none, is `Choice`, a lazy stream with the canonical
answer first. A direction that the given ports don't determine is a checked
error ("needs 1 more known port"). So `square` read backwards gives both
roots of 9 under `all`, none for −1, and `2` under `first`. That's the
"x² = 4 has a canonical answer" idea from the original pitch, written as a
program.

### Beyond arithmetic

`solve` isn't limited to arithmetic. A function with cases, folds, text or
data in it is run backwards by the relational interpreter
(`src/lang/relate.ts`): an `if` becomes a choice over its arms, a fold
becomes an unfold, `join text` enumerates the ways to cut its result. Its
type is `Choice`, plus `Diverge` when it might unfold forever. Printing
can't be run backwards, and the checker says so. A function given as a
port (`solve applied(f = view, out = text) for x`) brings its effects in
with it, as a call would; the prelude's `inverse(f, y)` is that solve, so
any function value can be run backwards. `show numbers` run backwards is
a parser:

```
‹read numbers›(text) = with fuel(10000, () => solve ‹show numbers›(result = text) for numbers)
```

The full table of what each node does backwards, and what can't be done
and why, is in [BACKWARDS.md](BACKWARDS.md). So is the calculus example,
which differentiates real functions by reading their graphs.

## One world: a network is a predicate

There used to be two kinds of definition. Functions had a direction:
arguments in, result out. Networks had none: a graph of relations (`polar`,
`sum`, `product`) wired together, with outer ports you marked known or
unknown, solved by `invertible/`. They had their own node kinds (`network`,
`part`), their own editor, their own evaluator (`eval.ts`) and checker
(`check.ts`), and units existed only there. Now there is one kind.

**A network is a function that returns `Bool`.** Each wire is an `equal`,
`and` collects them, and the outer ports are the parameters. Solving it
means asking for values of the unknown parameters that make it `true`:

```
fall(distance m, speed m/s, gravity m/s², time s) =
  drift = speed · time
  drop = 0.5 · gravity · time · time
  equal(distance, drift + drop)

polar(x, y, length, angle) =
  and(equal(x, length · cos(angle)), equal(y, length · sin(angle)))
    hence equal(x · x + y · y, length · length)

rotate(x, y, turn, x′, y′) =
  for some((length, angle) =>
    polar(x, y, length, angle) and polar(x′, y′, length, angle + turn)) = yes
```

Those are `examples/physics`. The pieces:

- **`equal` is a wire.** One equation. Float64s are equal when they agree to
  1e-9 relative (`close` in `run.ts`), forward and backwards and compiled,
  because a wire in a network meant "these are the same quantity", and
  `0.1 + 0.2` should be the same quantity as `0.3`. Only a finite gap is
  near: ∞ equals ∞ alone, not −∞, 0 or 1e308 (BACKLOG L81). The cost is that `equal`
  on numbers isn't transitive at the 1e-9 scale. Bit-exact comparison is a
  different question and should get its own name when something needs it.
  Two whole numbers are the exception: they're equal only when they're the
  same number, so an `Int`, which is a count, is always compared exactly.
  That is one rule for every type (`sameNumber` in run.ts), so it doesn't
  matter whether the checker knew the type or a generic function compared
  a type variable (NOTES.md, "Equality: one rule").
- **A let is a dot on a wire.** `drift` names a sub-expression. Lets of
  non-numbers (a `Bool`, a function) are read where they're used, so a dot
  anywhere leaves the equations as they were.
- **`for some` is a wire inside.** `rotate`'s `length` and `angle` aren't
  ports, so they can't be parameters. `for some` takes a function and says
  whether some argument makes it true: a `Verdict`, `yes`, `no` or
  `unknown`. A relation is a `Bool`, so it ends in `= yes`. Read as
  equations, the function's parameters are fresh unknowns; run forward, it
  searches, and comparisons and linear equations the search leaves are
  decided (`decided` in `relate.ts`): no value is over 3.5 and under 2.5.
  Of products it tries values for one unknown until the rest is linear, so
  `x · x < 1.5` is `yes`. Where the solver can't tell (`x · x < x − 1`
  between fractions: none does, but trying values doesn't show it) it answers
  `unknown`, and `= yes` is then false, as it isn't known to hold
  (Ersagun, 2026-12-28). A `for some` around it doesn't count that as
  false: what the inner one can't tell, the outer one can't either. An existential is the honest name for an internal wire, and it scopes it:
  two `rotate`s inlined into one predicate get separate `length`s.
- **`hence` is a consequence.** `a hence b` is `a and b` when run, but read
  as equations `b` is a *law*: it follows from `a`, so it may be used to
  solve but doesn't count as a constraint. From `x` and `y`, `polar` finds
  `length` by a square root instead of a numeric search; from `x` alone it
  stays correctly underdetermined (a circle of answers), where adding
  `x² + y² = length²` as a third equation would have made it look solved.
- **Calls inline.** A call to another predicate (`polar` inside `rotate`) or
  to a numeric function is inlined into the equations, so its inside is
  solved too. Nothing is a black box, including `polar`, which used to be a
  built-in relation and is now three lines.

**Running one, any direction.** A function's ports are its parameters and
its result. `solve` nodes and the editor's *Run* panel give some ports and
ask for the rest; for a predicate the result is given as `true`. If the
function reads as equations (`src/lang/equations.ts`), the solver plans the
direction ahead of time, the type checker gets its effect from the plan, and
the compiler writes the plan out as arithmetic. Anything else (cases, folds,
text) goes through `relate.ts`, the one interpreter that runs things
backwards, which hands the same solver whatever arithmetic it meets.

**Where the direction lives.** In a program, in the `solve` node, because
the program needs it. In the editor, as ticks in `layout.json`: exploring a
function backwards is like running a test, not a change to the program.

**Units are part of the type.** They were the type system of networks; now
`infer.ts` checks them in every program (`unitProblems` in `src/units.ts`).
Declare a unit on a parameter, or write a number with one (`9.81 m/s²`), and
the rest is inferred: `period` is in seconds, `drift` and `drop` in metres.
A plain number is dimensionless, so a plain `29.62` where a length is needed
is a type error. The base units are SI's m, s, kg, A, K and mol (I910).
Radians are gone as a base unit: an angle is a plain number,
as in SI. A record's field can say its unit in its type, `speed: Float64 m/s`
(L252): what a case is made with, what reading the field gives and what a
match takes out of it are in that unit. The view prints units on fields and
on numbers (`9.81 m/s²`), and text reads them back: a number then a word
that reads as a unit and names nothing in scope is that number with that
unit, never an Int (with a variable `m` in scope, `2 m` doesn't read). A
definition's type shows the units it knows, written or worked out from its
body: `period : (Float64 m, Float64 m/s²) -[Choice]-> Float64 s`. A number
whose unit is free stays plain `Float64` there, so a function generic over
its unit reads as it did. A constant has its value's unit wherever it's
named (L257): with `earth radius = 6371000.0 m`, `2 · earth radius ·
angle` is a length, and with `limit = 3.0 s`, `1.0 m + limit` is refused.
`first(x, else d)` is in x's and d's unit, and `sin`, `cos`, `exp`, `log`,
`asin` and `acos` take and give plain numbers. A list's numbers have one
unit, the list's (L252d): `[1.0 m, 2.0 m]`, a field typed
`List (Float64 m)`, what `map`, `keep` and a match on it give, and its
`sum` are in metres, and a signature shows `List (Float64 m)`. An Int is
always a plain number. A value of any type with parameters has a unit
for each (L252e): a `Map Int (Float64 s)` is plain at its keys and in
seconds at its values, so `put`, `update at`, `value at` and `entries of`
keep them, and a tuple `(Int, Float64 s)`'s `second` is in seconds. A
signature shows them where they are known: trek's
`by speed : (List Leg) -> Map Int (Float64 s)`. A pin keeps a
definition's units with its type (L252e): a unit written down stays, and
one the body leaves free is a unit variable, `rate : (Float64 u, Float64
v) -> Float64 u/v`, so an edit making rate `amount · time` is refused at
rate rather than turning its callers' metres per second into m·s, and
callers are checked against the pin's units. A generic number shows its
unit after its letter, as Float64 does (L252f): track's `squared : (a u) ->
a u²`, and `split : a s` for `split = 4.9 s`.

**Where the ideas come from.** Reading a constraint network as a predicate
and running it in any direction is constraint logic programming: Jaffar and
Lassez, "Constraint Logic Programming" (POPL 1987), and Prolog's CLP(R).
Equations between physical quantities as undirected relations is the idea
behind Modelica's acausal modelling (Elmqvist, Mattsson and others,
[modelica.org](https://modelica.org)). The search that runs it backwards is
miniKanren's (Friedman, Byrd, Kiselyov; [minikanren.org](http://minikanren.org)),
with streams as in Hemann and Friedman's μKanren (2013). `for some` is the
ordinary existential quantifier, and units as exponent vectors solved by
linear algebra is Kennedy's dimension types ("Dimension Types", ESOP 1994).
`hence` (a consequence that guides solving without counting as a
constraint) and the editor around it are this project's own as far as I
know.

**What went away.** `network` and `part` (19 node kinds to 17), `eval.ts`,
`check.ts`, `edits.ts`, `relational.ts`, the `polar`, `sumDiff` and `ohm`
relation builtins and the variadic `sum`/`product` atoms, the vectors
example, and the free-wiring network editor with its `+`/`−`/`neg` glyph that
flipped with direction. What replaces the free wiring is the typed editor:
you build a predicate from holes (`equal(□, □)`, `and(□, □)`) and dots, and
every edit is type- and unit-checked. Drawing an `equal` as a plain wire
joining two values, instead of as a node, would bring the network look back
without a second kind of thing; that's a rendering question now, not a
language one.

## Signatures and modules

A program that uses `map` doesn't import it. It has a ref to `map`'s id,
and `map`'s id is its content hash, so the ref says exactly which `map`,
forever. Everything else follows from that one decision, and nothing in it
is a new kind of node. Code: `src/lang/modules.ts`, `src/lang/signatures.ts`,
`src/hash.ts`; the first module is `library/prelude.json`; tests in
`test/modules.test.ts`.

### Drafts have ids; published code is named by its hash

Every node is born with a random id, and while you edit, that's what it
keeps: a draft can change, and everything attached to it (names, comments,
layout) stays attached. **Publishing** a definition renames it to its
content hash: the def becomes `@` and 26 characters (130 bits of SHA-256,
the size of a fresh id), and each node inside it becomes `@hash:n`, `n`
its place in the definition. Publishing takes every draft the definition
uses along with it, and refuses a definition with a hole, an error or no
body: its hash will be its name forever, so it has to be finished.

That makes ids do what they couldn't before (REVIEW.md §4.5):

- **Two copies of a library are one library.** Two people who publish the
  same function, with different names for everything, publish the same
  nodes byte for byte, so putting their code together is a no-op instead
  of a clash. The six examples each carried their own copy of `for each`,
  `map`, `keep` and `show numbers`; their hashes matched the prelude's, so
  `adopt` replaced every copy with a ref to the published one (about 3,600
  lines of JSON gone, and the examples run unchanged).
- **A module can be checked against itself.** `verify` rehashes every
  definition; each must come out as its own id, every node must sit where
  its id says, and every pin must be the type the checker gives. Change one
  number inside `sum` and the module says "sum was changed after it was
  published".
- **Regenerating published code loses nothing.** Publishing is
  deterministic, so building the prelude from the DSL again gives the same
  file, byte for byte (tested). REVIEW.md §4.7's complaint, that rebuilding
  examples from TypeScript makes new ids, is gone for anything published.

The hash had to change for this. A mutually recursive group used to hash
according to which member was asked about first, so the same group could
get two hashes. It is now hashed as a unit the way Unison does it: each
member is hashed with references inside the group left anonymous, the
members are sorted by that, then the group is hashed with those references
numbered by the sorted order. Members can tie in that sort and still
differ, so tied members are split by following their calls (colour
refinement, the first step of nauty's canonical labelling). Members still
tied after that unfold to the same infinite tree, so they are one
definition and the group is hashed with them merged, as a DFA is
minimised: f and g calling each other the same way hash as one f calling
itself, which is what publishing them leaves. `is even` and `is odd`, and
every group of two or three members, get the same hashes whichever is
written or asked about first, and publish to a module that verifies
(tested). FNV-64 became SHA-256,
written out from FIPS 180-4 in `src/sha256.ts` so it runs synchronously in
the browser.

### Signatures are pins

Types are still never written by hand. A **pin** freezes the type the
checker inferred for a definition (`signatures.ts`), and makes it an
interface:

- an edit inside the definition must keep the pin, and if it doesn't, the
  error is at the definition: "area is pinned to (Float64) -> Float64, and
  this makes it (a) -> Text". Without the pin the same edit is an error at
  some caller far away (tested both ways);
- callers are checked against the pin, not the body;
- so checking stops at pins. `recheck(code, names, before, changed)` checks
  the changed definitions, then the callers of any whose type moved, and
  so on outwards; a pinned definition's type can't move, so an edit inside
  one rechecks that one definition and nothing else, and gives the same
  errors a whole check would (tested). That is REVIEW.md §2.2's
  incremental checking.

A body may be more general than its pin (the pin promises less) but not
less general, and not with more effects. The pin is checked by unifying
the body's type with the pin's type with the pin's variables held rigid.
Every published definition is pinned, with the type it had when it was
published, and a module carries its pins. A pin is a side table keyed by
id, like names, and the type isn't part of the hash: it's derived from the
content, so the same content can't come with two pins.

### Modules

A module (`MODULE_FORMAT`, `library/prelude.json`) is: published nodes,
the author's names for them, their pins, comments, and **which definitions
it offers**. The rest are helpers. `reverse onto` is used by `reverse`
and kept out of the palette, so a library can have internals without a
`private` keyword: visibility is one more side table, and the checker's
`hidden` option is all it takes (tested).

### Private constructors

Some types have a rule their values must keep: a `Set`'s items are sorted
with none twice, a `Map`'s keys the same, a `Rational` is in lowest terms
with a bottom that isn't 0. The library keeps the rule, and everything
else relies on it (`equal`, `show`, `compare` and folds look at the
spelling). Calling the constructor yourself would skip it:
`set of([3, 1, 3])` would be a set of size 3, `ratio(2, 4)` would not
equal 1/2, and `ratio(1, 0)` would exist (REVIEW-2026-10-26.md §2).

So those constructors are **private**: a flag on the variant, as `later`
is, not a new kind of thing. Only the library that keeps the rule (the
prelude, and the representations that stand for these types, such as the
map tree) may call them. Anywhere else the checker refuses with what to
use instead (`as set`, `as map`, `put`, `fraction`, `as fraction`), and
the palette doesn't offer them; a saved program that calls one is reported
when it opens. Taking a value apart is open to everyone: a `match` on
`set of(items)` reads the items, which keeps the rule. Which definitions
are the library's is the checker's `insiders` option (`checkOptions`
gives the prelude's), like its `pins` and `hidden`.

Private means private to whoever declares the type (L165). A program that
declares its own type with a private case, to keep a rule of its own,
builds it in any of its own definitions (its smart constructor) and gets
it offered in its own palette; only the library's types are the library's
alone. The checker tells the two apart by its `library` option, the
library's definitions.

This is the smallest form of an abstract type: the constructor is hidden,
the type and its pattern are not. OCaml's private types (`type t = private
…`) are the same idea, and Haskell's smart constructors with an
unexported constructor the usual practice (prior art). A quotient type,
equal by the rule rather than by spelling, is the bigger alternative and
isn't needed yet.

Names stay presentation. A module's names are a layer under the
program's, like std's: a program can call `map` "transform" and only that
program sees it, and `adopt` keeps a program's names for adopted code
only where they differ from the module's. A namespace is the same thing:
a name layer. When two modules offer the same display name, the palette
already shows both with their types, and the hash says which is which;
paths like `list.map` would be one more layer, and nothing has needed them
yet.

**Updates.** A new version is a new hash. A definition keeps the id it
had as a draft as its lineage, and a module lists each lineage's versions,
oldest first (`lineages`; `ters publish` adds the next ones, and the old
stay). What replaces what is read from there (`replacing`), and `upgrade(code, old, new)`
moves a program over: every ref, and the ports of every place it's run
backwards. It does it only when the new pin is at least as general as the
old, so nothing that uses it can break; a narrower type is refused with
both types named. `ters upgrade` does it for a program folder, from the
modules in its `modules` folder, and keeps the result only if its tests
still pass. Data type upgrades (where constructors and
fields move too) need a migration, which is a next step. How others share and version code (a lineage id kept
for life, a version hash per publish, names pinned per program) is
proposed in [SHARING.md](../design/sharing/SHARING.md).

**The prelude**, the first module, is `for each`, `map`, `keep`, `show
numbers`, `length`, `sum`, `append`, `reverse`, `inverse`, `conjugate`, the
comparisons `at most`, `more than`, `at least` (drawn `≤ > ≥`, over the one
generic `<`, so they work on every type with `<`: every number type but
Complex, Text (alphabetical, as `comes before`), and a type with an Ordered
of its own; they run backwards and differentiate with no rules of their
own), `smaller` and `larger` (min and max, on the same types, which a
shader compiles to `min` and `max`; the Float64-only versions published
before, and Text's own `not after`, `comes after` and `not before`, stay in
the prelude, hidden, so a program saved with them still opens), the
fractions `fraction`, `as fraction` and `as float64`
(a Rational is exact and in lowest terms, and the one
`+ − · <` works on it through the published, unoffered `add fractions`,
`subtract fractions`, `multiply fractions`, `negate fraction` and `fraction
less than`), the complex numbers `as complex`, `i`, `complex conjugate`,
`modulus`, `angle of`, `polar` and `complex exp` (the one
`show` shows a fraction and a Complex, and the one `divide` (Division,
L155) divides both, and Float64s, Duals, Fixeds and Algebraics, but not
Ints; a Complex is `complex(re, im)`, a record of two Float64s, so the
parts builtins and the vectors module work on it and a shader holds it as a
`vec2f`; the one `+ − · −x` works on it through the unoffered `add
complex`, `subtract complex`, `multiply complex` and `negate complex`, ·
being the complex product, and it has no `<`), and the helpers `reverse
onto` and `applied`. `inverse(f, y)` is the x that f takes to y:
any function value run backwards, through `applied(f, x) = f(x)`, since
`solve` names a definition. Its type has Choice and Diverge for any f;
called with a function written at the call (a definition's name or a
lambda), the call's type says what running that one backwards does: no
Diverge when the modes say it ends, no Choice when it gives exactly one
answer (`inverse((p) ↦ p + 1, y)` is plain). `conjugate(f, g)` is f⁻¹ ∘ g ∘ f: g done in
f's space, the way back being f run backwards (`examples/conjugate`: an
edit in linear light, a turn about a point, one band of a signal). The
function it gives back is typed the same way from the f it is given:
`conjugate(step, double)` with `step = (x) ↦ x + 1` is a plain function,
`conjugate(double, step)` keeps Choice. Two text pieces are made for printers that `inverse`
reads back (L70a, GRAMMARS-2026-11-02): `spaced(t)` prints t with a space
either side and reads it with any spaces around, or none, and
`optional parens(needed, t)` prints the parentheses only when needed and
reads them whenever they're there (matched pairs, any number), and their absence
only where they weren't needed. Each prints one way and reads several. It is written once with the DSL in
`src/lang/prelude-source.ts` and
published by `node library/build.ts`, which also moves the examples onto it.
Every program is loaded with it (`src/lang/library.ts`): the editor, the
loader, the tests, the compiler.

**Published code can't be edited.** The editor refuses any edit that would
change a node under an `@` id. Changing a library definition means making a
draft copy of it in your program and, if you like, publishing that: a new
hash, which can `replace` the old one. (The "copy into my program" gesture
is the editor's next step.)

### Files and the compiler

The program file (`ters/src/files.ts`) is version 2. It still holds only the
program's own nodes, plus two side tables: `needs`, the published
definitions it uses and where they were found ("map from prelude"), and
`signatures`, its own pins. `needs` is not an import list: the refs are
the imports, and opening a file only uses `needs` to say what's missing
("it uses length from prelude, which isn't in any module loaded here").
Version 1 files open unchanged. Like an example's folder, the file is
written as canonical JSON, one node per line, with each number literal as
its digits (`src/saved.ts`, SAVED-FORMAT.md).

The compiler compiles a program together with the modules it uses, into
one file. Identity is by hash, so a definition that two modules share is
compiled once and there is nothing to link; separate compilation, when it
is needed, is a cache keyed by hash (COMPILER.md's step 2 already plans
one), not a module system.

### Where the ideas come from

Naming definitions by the hash of their syntax tree, hashing cycles as a
group in a content-derived order, and names as a separate layer are
Unison's (Paul Chiusano, Rúnar Bjarnason, Arya Irani and the Unison team,
https://www.unison-lang.org/docs/the-big-idea/). Content-addressed stores
in general go back further (Git's object store, Nix's store paths). Pins,
visibility as a side table, refusing upgrades unless the pin is kept, and
adopting copies by hash are this project's.

## The errors, class by class

"Never a syntax error again" holds by construction. Below is every other
class considered, and where each one ends up:

- **Impossible by construction.** The data model can't represent the error.
- **Prevented by the editor.** The model could represent it, but no gesture
  produces it.
- **Inferred.** It isn't an error. The checker works it out and puts it in
  the type.
- **Checked.** Reported where it happens. It can only arrive in code that
  wasn't built by the editor.
- **Runtime.** Can only be found by running the program.

The checker's messages are one table too (`src/lang/problems.ts`, L187).
Each row has an id, the usual fix in a sentence, and, where there is one,
the editor gesture that makes it. The editor shows that fix under the
message. `test/problems.test.ts` holds the smallest program that shows
each one. So far the table covers seventeen of the checker's problems, the
common ones.

Each row names the test that shows it. The table is generated from
`test/errors.test.ts` (`npm run error-table`), and that test fails when
a row's test is missing or the table here differs from the rows.

| class | status | how | shown by |
|---|---|---|---|
| syntax | impossible by construction | there is no text | no test: the program is a tree of nodes |
| unknown name, typo | impossible by construction | references are ids picked from a list | no test: a reference holds an id |
| name clash, shadowing, capture | impossible by construction | binders are ids; equal names only get a subscript on screen | "two things in scope together can't share a name; cases each have their own scope" (`test/toplevel.test.ts`) |
| field/method name collisions between libraries | impossible by construction | fields are ids | no test: a field is an id |
| wrong number of arguments | prevented by the editor | a call is created with one hole per parameter of the callee's type | "a call made from the palette has one hole per input" (`test/errors.test.ts`) |
| type mismatch | prevented by the editor | typed holes; the palette offers only fillings that type-check, and fillings that would change a definition's type for its callers are confirmed against the whole program | "every filling the palette offers keeps the program free of errors" (`test/lang.test.ts`) |
| missing case / non-exhaustive match | prevented by the editor | arms come from the type; adding a variant adds hole arms everywhere | "a case analysis is created with every case, and a new case reaches every analysis" (`test/lang.test.ts`) |
| unreachable case | checked | `otherwise` when every case is covered is reported | "otherwise when every case is covered is reported" (`test/errors.test.ts`) |
| null / undefined | impossible by construction | there is no null; absence is `Choice` when computed and `Optional` (a case you match on) when stored, and an unhandled `Choice` can't reach `main` | "effects: a definition's value must be pure, and run refuses unhandled Choice" (`test/lang.test.ts`) |
| errors without a reason | checked | `Abort` carries a reason, and effects you declare carry typed ones; a `match` with their cases catches them | "abort ends the computation a match handles, with its reason" (`test/effects.test.ts`) |
| side effects on abandoned search paths | checked | world effects (`Console`, `Files`) may not run while a `Choice` is open (see "The world and Choice") | "the world isn't touched while a Choice is open" (`test/effects.test.ts`) |
| unhandled effect (printing from a pure value, failing with no handler) | checked | effect rows; a definition's value must be pure; `runMain` refuses leftover effects, and a program that doesn't type-check | "effects: a definition's value must be pure, and run refuses unhandled Choice" (`test/lang.test.ts`) |
| effects hidden where a function waits | checked | a function kept in a field, a list, a cell, a formula or a page keeps its effects: they reach the type, are refused, or are the page runtime's on purpose (`test/containers.test.ts` checks 40 cases) | "a function in a field can't hide its effects" (`test/effects.test.ts`) |
| a host's function that isn't pure | not addressed | an effect the program marks pure (FOREIGN.md, L69d2) is in no row: the host answers its operations (hosts/js.js), and the language takes the program's word that each is a function of its inputs (a hash, a parser). The clock, files, the network and randomness never are (Ersagun: "reading the clock isn't pure"); each operation must answer at once, and one with no host is an Abort where it is asked | "a pure effect's operations are answered by the host and are in no row (L69d2)" (`test/hosts.test.ts`) |
| non-termination | inferred | recursion that size-change termination accepts is total, and so is an Int counted towards a bound its guard compares it with; everything else carries `Diverge`, which `with fuel` turns into `Choice`. Data types are strictly positive, and values can't be recursive. Reading a formula carries `Diverge` too, and a page runs each update under a step budget; the shader profile takes `Diverge` only under a literal `with fuel`; running backwards is `Diverge` only when its mode may not end (the same size-change check on the known ports, modes.ts), and spends a step budget, solver answers included | "size-change: a call that keeps every argument the same size is Diverge" (`test/guarantees.test.ts`) |
| arithmetic on records that aren't vectors | checked | `map parts`, `zip parts`, `total` and the vectors module take only records of Float64s, a constraint type variables carry; both sides of `plus` are the same type, so a colour and a point don't add | "adding a colour to a point, or taking the parts of text, is a type error" (`test/parts.test.ts`) |
| comparing functions | checked | `equal` needs plain data (no functions inside), a constraint type variables carry like a type class: `same(x, y) = equal(x, y)` is `(a, a) → Bool` for plain `a` only | "§1.3 equal on functions should be refused, not compare by identity" (`test/known-holes.test.ts`) |
| a derivative that can't be read | runtime, but typed | `derivative`'s result may fail (`Choice`): where the slope can't be read (through `floor`, or data with several cases built from x), there is none; `gradient` the same | "derivative never throws: where a slope can't be read there is none" (`test/guarantees.test.ts`) |
| a direction nothing pins down | checked | the checker works out each `solve`'s mode (modes.ts): when some port or goal never gets what it needs, the search could only end with unknowns left, so it's an error at the `solve` node | "§1.2 a well-typed backwards solve must not throw NotInvertible at run time" (`test/known-holes.test.ts`) |
| running something backwards that only runs forward | runtime, but typed | it waits until its inputs are known; an answer that leaves it waiting isn't pinned down, so it isn't an answer. Solving for a function is refused by the checker | "backwards, derivative and with fuel run forward once their function is known" (`test/guarantees.test.ts`) |
| a value that breaks its type's rule (a set with an item twice, a fraction 2/4 or 1/0) | checked | the constructors of types with a rule (`set of`, `map of`, `ratio`) are private to the library that keeps it: elsewhere the checker refuses them and the palette doesn't offer them; a match can still take the value apart | "a program calling set of, map of or ratio is refused, with what to use instead" (`test/private.test.ts`) |
| variable out of scope | checked | can only come from moving a subtree; reported as a scope error | "scope: a variable moved out of the case that binds it is caught" (`test/lang.test.ts`) |
| incomplete program | allowed | holes have types and the program runs until it reaches one | "a program with a hole runs until it reaches it" (`test/errors.test.ts`) |
| integer overflow | impossible by construction | `Int` is unbounded: machine numbers with a BigInt fallback. Wrapping is a meaning of its own, asked for by type: `Word8`, `Word16`, `Word32` and `Word64` are arithmetic mod 2ⁿ (L193) | "Int never overflows: 2^64 + 1, 30!, and the step from safe integers to BigInt" (`test/data.test.ts`) |
| division by zero | runtime, but typed | `Int`'s `quotient` and `remainder` are `Choice` (no answer) unless the divisor is shown not 0, as `remainder(n, 3)` is; `evaluate` fails instead of returning NaN; Float64's `/` by 0 is a `Choice` too (L125b): no answer, never a NaN or ∞ | "Int division rounds down; dividing by zero and a negative power have no answer" (`test/data.test.ts`) |
| other domain errors (`sqrt` of a negative) | runtime | a Float64 is always finite (L125a): `sqrt` of a negative, `log` of 0 or less and 0 to a negative power have no answer (a `Choice`, L125b; dropped where the input is shown fine), and overflow stops the program with the reason, never a NaN or ∞. The stop is one no handler catches, on every engine (L166, R8 §1): compiled code finds an overflow late, so a handler of Abort seeing it would make the engines disagree. An overflow stops only when its value is used (shown, compared, divided by, converted): one nothing uses never stops, on any engine (SPEC §3.3, L218) | "a Float64 is always finite: no answer is a Choice, and overflow stops the program with the reason" (`test/data.test.ts`) |
| unit mismatches | checked | a unit is part of a number's type: dimension vectors (`src/units.ts`), reported by the type checker, so the editor refuses an edit that adds one | "units: declared on parameters and numbers, inferred through predicates and functions" (`test/oneworld.test.ts`) |
| resource misuse (leaks, use after close) | checked | a resource is a handler, never a value (L213): its release case runs once on every exit (finished, an Abort caught further out or by nothing, a `with fuel` outside running out), so nothing is left open; the file `with open file` keeps open is a number private to the library, so a program never holds it, and `next line` or `write line` outside the body is an operation nothing answers: it shows in main's effects, and a run refuses main before anything runs, as it does an unhandled `Choice`. Two of one resource open at once, each by its handler's name, is L213b ([RESOURCES-2026-11-03.md](../design/relations-and-effects/RESOURCES-2026-11-03.md)) | "an Abort inside the body still closes the file, once" (`test/open-file.test.ts`) |

There's one subtle case. Filling a hole inside a definition can make that
definition's inferred type *more specific*, which breaks callers elsewhere.
`for each` with a hole in its body has type `(List a, b) -> Unit`, and
filling the hole with `action` would pin `b` to `Unit`. That breaks `main`,
which passes a function. The palette detects when a filling pins a variable
of the enclosing definition's type, and confirms those fillings against the
whole program. The test found this case; it's described here because it's
the type-level version of "changing a function's signature".

## The two programs

`examples/queens` (search with `Choice`):

```
queens : (Float64) -[Choice]-> List Float64
queens(size) =
  fold range(size)
    nil → nil
    cons(row, rows) with board →
      column = ‹one of›(range(size))
      if safe(column, board) then cons(column, board) else fail()
```

`examples/algebra` is a small computer algebra system: expressions as data,
with evaluation, differentiation, simplification and printing as folds (so
all four are total), plus Newton's method under fuel. Its `main` prints:

```
f(x)  = x·x·x − x − 1
f′(x) = (x + x)·x + x·x − 1
f(2)  = 5
root near 1: 1.324717957

f(x)  = sin(x) / (x − x)
f′(x) = cos(x)·(x − x) / ((x − x)·(x − x))
f(2)  = undefined
root near 1: none found
```

Printing works out the fewest parentheses from precedence, the same job
`src/render/expr.ts` does for the views. The fold returns the text and how
tightly it binds, and wraps a part only when it has to.

Both programs were first typed in TypeScript through the builder, since
the editor couldn't yet make definitions. The JSON is the program now; it
is changed in the editor, and nothing regenerates it.

## Files

```
src/lang/types.ts     types, effect rows, unification, display
src/lang/std.ts       Bool, Unit, List, tuples as typedef nodes; builtins with signatures
src/lang/infer.ts     inference, exhaustiveness, totality, typed holes, fillings()
src/lang/run.ts       evaluator: results as lazy streams; handlers; runMain
src/lang/cells.ts     the Cells handler: cells, lazy formulas, watchers
src/lang/html.ts      draws an Html value on a page, one watcher per changing part
src/lang/cells-programs.ts  the reactive page and continued fractions
src/lang/refactor.ts  fillHole(), addVariant(): the gestures that prevent errors
src/lang/render.ts    the block view (if/match/fold as indented blocks, types on top)
src/lang/dsl.ts       building programs from TypeScript
src/lang/programs.ts  list helpers through the builder, for tests and benchmarks
src/lang/load.ts      load a program on top of prelude + std
src/lang/equations.ts code as equations: numeric expressions and predicates, for the solver
src/lang/solve.ts     a solve node's plan: solver direction, or run backwards
src/lang/relate.ts    runs any function backwards (BACKWARDS.md)
src/lang/demo.ts      npm run lang
src/lang/modules.ts   publish by hash, verify, modules, adopt, upgrade
src/lang/signatures.ts pins, and recheck (incremental checking that stops at pins)
src/lang/library.ts   the modules every program is loaded with
src/lang/prelude-source.ts  the prelude, written with the DSL; library/build.ts publishes it
src/sha256.ts         SHA-256 (FIPS 180-4), for hashes
```

The model gained `typedef`, `variant`, `field`, `tref`, `tfun`, `match`,
`fold` and `arm` (`src/model.ts`). The nested, let and s-expression views and
`hash.ts` handle them. Recursive definitions now hash, because a reference
back into the group being hashed is named by its position.

## What's next

- **Numbers.** Built: Int of any size, Float64, fractions, complex and
  dual numbers, exact algebraic numbers, Fixed, Clifford tables and
  rotors, grades as types, matrices of any size, tensors, exact reals
  (`Real`), one `+ − · <` for all of them through interfaces, ways picked
  by cost, and embeddings between them. Left: costs worked out rather than
  declared; the plan is [NUMBERS.md](../design/numbers/NUMBERS.md),
  "Where this stands".
- **The editor.** `fillings()`, `fillHole()` and `addVariant()` are the API
  for a palette, a "match on…" gesture and an "add a case" gesture. The
  editor thread owns `editor/` and has the node shapes.
- **More of the world.** Time, randomness and HTTP GET are done (see
  "Random", "Time", "The web"), any HTTP request (`send request`), and
  `ters compile` bundles the runtime into one portable file, and
  environment variables (`environment variable(name)`, the Environment
  effect, L253, on every target; `ters run --allow environment`). (Handlers for `Console`, `Files` and `Network` written in the
  program are done, L55.)
- **Units written in types.** Units are inferred and checked as part of
  the type, a record's field can be written `Float64 m/s` and a signature
  shows its known units (L252), and a pin keeps them, with unit variables
  for a function generic over its unit (`(Float64 u) -> Float64 u²`,
  L252e); what's missing is showing a unit on a number type that is
  itself generic (`squared : (a) -> a`, L252f).
- **Cells, further.** Async cells (HTTP results) as Solid's resources are
  done: a view that fetches runs again when the reply lands (L59), and
  `while waiting` shows something till then (L255). (Guarded corecursion is done, L16, beside the termination check; so is the
  stateful handler form, L16a.)
