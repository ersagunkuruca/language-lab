# Running the whole language backwards

Relations used to cover arithmetic only: `+`, `−`, `×`, `÷`, `sin` and
friends, through the equation solver in `invertible/`. Now every node kind
in the typed core has a backwards reading, and one interpreter
(`src/lang/relate.ts`) runs a function in any direction: forward, backwards,
or with some inputs and the output known. A `solve` node picks the direction
inside a program, as before.

```sh
npm run lang                        # includes examples/backwards and examples/calculus
node --test test/backwards.test.ts
```

## Short answers

- **What does "backwards" mean?** Every node is a relation between its
  inputs and its value. Forward is "inputs known, value wanted".
  Backwards is "value known, some inputs wanted". The interpreter doesn't
  have two modes; each node does what the known values allow.
- **How?** Two pieces of machinery, used together. Data goes through
  **unification**: a constructor run backwards takes its value apart, like
  Prolog. Numbers become **equations**, handed to the existing solver as
  soon as one can be solved. The search is miniKanren's, a lazy fair
  stream, so an infinite branch can't starve a finite one (miniKanren by
  Friedman, Byrd and Kiselyov, [minikanren.org](http://minikanren.org); the
  stream code follows Hemann and Friedman's
  [μKanren](http://webyrd.net/scheme-2013/papers/HemannMuKanren2013.pdf)).
- **Does a function have to be written specially?** No. Every example
  below is an ordinary function, written forward.
- **What does it cost in the types?** Running something backwards has
  `Choice` (any number of answers, including none), unless its direction
  always gives exactly one: a pair taken apart is always a pair, so
  `solve make(a, b) = p` is an ordinary call (MODES.md). It also has
  `Diverge` when the search may not end: when it unfolds or recurses on
  something that doesn't get smaller each time (MODES.md). Reading text
  back into numbers ends, since each step reads a shorter text; a list
  from how many items it has may not, since whole numbers don't shrink
  towards a base case. `with fuel` turns `Diverge` into `Choice`, the same
  as for Newton's method. A direction that can never pin down an answer
  (a pair from its first item alone) is an error at the `solve`.

## Every node, backwards

| node | forward | backwards (value known) |
|---|---|---|
| number, text | the literal | check it's equal |
| variable | look it up | unify it with the value |
| constructor `cons(h, t)` | build | **take apart**: `cons(h, t) = [1, 2]` binds `h = 1`, `t = [2]` |
| projection `first(p)` | read the field | build a tuple whose `first` is the value, `second` unknown. A pair nothing is known of is a pair of two unknowns, so `first(p) + second(p) = 10` is an equation on them (L424a) |
| `+ − × ÷`, `sqrt`, `pow`, `exp`, `log`, `sin`, `cos`, `tan`, `atan2`, `abs` | evaluate | an equation for the solver. One unknown: undone primitive by primitive, with every branch (`±sqrt`, `asin + 2πk`). Several unknowns: kept until enough is known, or eliminated together when they form a square linear block (`a + b = 10, a − b = 4`). Nonlinear with one unknown (`x³ − x − 1 = 0`): scanned for every root |
| `if` / `match` | pick the arm | **a choice over the arms**: run the arm backwards, then rebuild the value examined from the arm's case, and check it. `if x < 0 then −x else x` backwards from 5 gives −5 and 5 |
| `fold` | fold bottom-up | **unfold**: pick a case, run its body backwards to find the parts and the folded values of the recursive parts, unfold those in turn. The printer `show numbers` becomes a parser |
| call of a definition | run its body | run its body backwards. Calls are ordered by what's known: when a call's value is known it's pushed into the function first, else its inputs are computed first |
| call of a function value | call it | the same, when the function is known (it's not a black box: a function value remembers its node). `map(xs, square) = [4, 9]` gives four lists |
| let (a dot on a wire) | bind | the same: a let is a call of a lambda |
| whole-number `add`, `subtract`, `negate` | evaluate | the three are directions of one sum, `a + b = total` (L244), so any two sides give the third, exactly. So `length(xs) = 3` backwards gives `n = 2` for the rest before unfolding it, and builds the three-item list at once instead of guessing lengths (as Prolog's CLP(FD) and miniKanren's `pluso` do) |
| whole-number `multiply` | evaluate | out from both factors; a factor from the other and out when it divides exactly (none when it doesn't, any when both are 0); `x · x` from out, its whole square roots. A whole literal is an Int (L86b), so `x · 3 + 1 = 13` gives `x = 4` here. With two or more sides unknown, an Int operation is also an equation for the solver, its unknowns whole, so `x · x + x = 12` gives 3 and −4 (L90); the operation still checks each answer exactly |
| a function generic over a number type (`(a, a) -> a where a is a Number`) | its copy at the given type | a generic function runs at its default type, Int when a whole literal is all that types it (`net · (1 + rate)`), as forwards. Given a number that isn't whole at a port of that type (rate 0.2), it runs as its copy at Float64, as a caller at Float64 would: 300 at rate 0.2 gives net 250 (I227). Given whole numbers it stays Int's. An Int operation given a number that isn't whole says so, naming the operation, instead of failing inside |
| fraction `+ − · −x ÷` (the prelude's `add fractions` and so on) | evaluate | one relation, not its Int steps: any two sides give the third, exactly, so `x·(1/3) + 1/2 = 5/6` gives `x = 1`. Through the steps it couldn't run: undoing `lowest terms` has every multiple as an answer. `0·x = 0` leaves `x` free, `0·x = 1` and `x ÷ 0` have no answer. Several unknowns are eliminated between the equations that are linear, exactly: `x + y = 10.5 and x = 2 · y` gives 7 and 3.5 (L424b) |
| `split(t, by) = pieces` | split | `pieces` known: join them with `by`, and accept it only if splitting that gives the same pieces (no piece holds `by`) |
| `join text(a, b) = c` | concatenate | `a` known: strip it off. `b` known: strip it off. Neither: every way to cut `c` in two |
| `show(n) = t` | print the number | read `t` back, and accept only the spelling `show` itself would produce (so `"01"` and `"1.0"` aren't answers) |
| `less(a, b)`, `equal(a, b) = false` | compare | a check that waits until both sides are known. It can reject a value, never produce one |
| `equal(a, b) = true` | compare | unify `a` and `b` |
| `and`, `or`, `not` | evaluate | every row of the truth table that fits |
| `range(n)` | `[0, …, n − 1]` | `n` is the list's length, once that's known |
| `one of(list)` | each item | the value is somewhere in the list. It waits for each cell of the list to be known, so a list built by a later goal is searched once and a finite one fails finitely; a list that never becomes known is left as a residual |
| `fail()` | no answers | no answers |
| `solve` | a relation in a direction | the same as a call, read sideways: its given ports are inputs, its bound ports are unknowns |
| `for some(f)` | is there an `x` with `f(x)`? (a search: yes, no or unknown) | for `yes`, `x` is a fresh unknown, and `f(x)` must hold; `no` and `unknown` only once everything `f` reads is known |
| `a hence b` | `a and b` | `a`'s equations, with `b`'s as laws: usable to solve, not counted as constraints |

## What can't run backwards, and why

The checker refuses the first and the last two before anything runs. The
next three are refused, with their reason, when the search reaches them.
The rest only run forward: they wait, inside the search, until what they need
is known, and then run. An answer that leaves one of them waiting isn't
pinned down, so the evaluator's `solve` doesn't count it (`relate` returns
it with the wait in `residual`).

| what | why |
|---|---|
| `print` | Printing can't be undone, and a search would print once per guess. The checker refuses to run a printing function backwards. |
| the world's operations (`read file`, `write file`, `read line`, …) | The same reason as `print`: they can't be undone, and a search would do them once per guess. |
| `cell`, `formula`, `read`, `write` | Cells are the runtime's state, kept by its handler, and only run forward. |
| `seeded` | It answers `Random` from a generator. Backwards it would have to search the generator's seeds. |
| a Float64's `floor` and `mod`, `round to Float32` | Many inputs give the same output, a whole interval or every multiple of `b`. That's a continuum, not a list to choose from, so these wait until their input is known and only run forward. An answer whose input never becomes known keeps the constraint as a residual. An exact number's `floor` lists the whole one of its interval (`floor(x + 0.5) = 3` is 2.5), and `round` and `ceiling` the same; a Float64's doesn't, as the whole one is the interval's edge, where a Float64 worked out to be it can fall off. |
| `less` producing a number | `x < 3` has a continuum of answers, so comparisons only check. `magnitude` backwards works because its arms produce the numbers and the condition only rejects. |
| calling an unknown function | Functions can't be enumerated. `map` runs backwards only when its function is given. |
| `first`, `all`, `count`, `optional` with unknown inputs | They look at *every* answer of their action at once. Backwards, that would mean "find inputs for which the set of answers is exactly this", which is not one choice per answer (it's Prolog's negation-as-failure problem). They wait until everything their action uses is known, then run it forward. |
| `with fuel` inside the function | Runs its action with its own budget once the action is known: each step of the search that might repeat forever spends one. |
| `derivative` | Backwards it would be integration. Once its function is known it runs forward, so `slope(x) = derivative(y ↦ y·y)(x)` run backwards from 1 gives 0.5. |
| a function, as an answer | It has no value outside the search to hand back, and functions can't be guessed. The checker refuses to solve for anything with a function in it. |
| text from nothing: `show(n) = t` with neither known | Waits. If nothing else pins `n` or `t` down, the answer says they're free. |

"Free" deserves a word. `total(xs) = 10`, with `total` a fold that adds a
list, has the answer `[10]`, then `[_3, _9] where 10 = _3 + _9`, then lists
of three, and so on. Those later answers are lines and planes, not points.
The interpreter returns them with the leftover equations
(`Answer.residual`), the way a constraint logic language prints residual
constraints. Inside a typed program an answer must be fully known, so free
answers are skipped (the same rule `solve` already had for `0·x = 0`).

## A worked example: Fibonacci, backwards

Ersagun asked this on 2026-10-26: how can `fib` run backwards at all, and
why did the fast version do worse backwards than the slow one? The
numbers below are from the editor's Run pane and from `relate` on the same
code, at #447.

The two functions, as he wrote them in the editor:

```
fib(n) = if n = 1 or n = 2 then n else fib(n − 1) + fib(n − 2)
fib3(a, b, n) = if n = 0 then a else fib3(b, a + b, n − 1)
fibFast(n) = fib3(1, 1, n)
```

`fib` counts 1, 2, 3, 5, 8, 13, …: `fib(4) = 5`.

### It doesn't unwind the tree. It guesses it, smallest first.

Nothing works out a recursion's tree from its result. The search knows
two things, and the rest follows from them:

- **An `if` run backwards is a choice of its two arms.** The answer came
  from the `then` arm or from the `else` arm, so try both.
- **A sum with an unknown is an equation.** It's kept until enough is
  known to solve it.

Asked for `fib(n) = 5`:

1. **`then` arm:** `n` would be 5, but 5 isn't 1 or 2. Rejected.
2. **`else` arm:** `fib(n − 1) + fib(n − 2) = 5`. Two calls, nothing
   known about either. The equation `x + y = 5` waits. The search starts
   on `fib(n − 1) = x` with **both sides unknown**. That's the same
   question one level down, so it is again a choice of arms:
   - `then` arm: `n − 1` is 1 or 2, and `x` is the same. That's a
     **guess**. From it, `n` is 2 or 3. Now `fib(n − 2)` has a known input,
     so it simply runs forward, and the waiting sum checks the total.
     `n = 3` gives 2 + 1 = 3, not 5.
   - `else` arm: `n − 1` is itself a recursive case. Go one level deeper
     and guess there.

The trace of the calls the search makes for `fib(n) = 5` (`_17` and so on
are unknowns):

| step | call | what's happening |
|---|---|---|
| 1 | `fib(_0) = 5` | the question |
| 2 | `fib(_17) = _15` | the else arm's first call, nothing known |
| 3 | `fib(1)` | guesses `n = 2` and `n = 3` from the base case. `n = 2` is dropped at once, since this is the arm where `n` isn't 1 or 2; for `n = 3` the second call runs forward |
| 4 | `fib(_41) = _39` | one level deeper: `n − 1` is itself a sum |
| 5 | `fib(2)` | guess `n = 4`: 3 + 2 = 5. **Answer: n = 4** |

So the search builds possible trees from the bottom up, shallowest first,
and checks each against the result. The first tree whose sum is 5 gives
`n`. That's why non-Fibonacci numbers fail: no tree adds up to them, and
the search can't tell that a deeper tree would only make bigger numbers,
so it goes on until it runs out of steps (the Run pane allows 20,000). Planning which goal runs first, before the search starts, follows
Mercury's modes (prior art, MODES.md).

Two things keep this from getting lost down one path forever:

- **Fair interleaving.** Each recursive call is a point where the search
  may switch to another branch. A branch that goes on forever doesn't
  starve the others. (`fib(0)` is one: it recurses into negative numbers
  forever, so a branch that reaches it never ends, but the others still
  get their turn.) This is miniKanren's search (prior art, credited
  above).
- **Checks go first.** In the `else` arm, `n ≠ 1` and `n ≠ 2` are posted
  before the calls, and they wait until `n` is known. So when a guess one
  level down makes `n` 2, the branch is dropped right there, and `fib(0)`
  never starts. (Until 2026-10-26 the second check was planned after the
  calls, and every non-Fibonacci input ended in a stack overflow; BACKLOG
  L82.)
- **Equations wait.** `x + y = 5` with both unknown can't be solved, so it
  waits. Once a guess fixes `x`, it gives `y`, or checks it.

How the work grows: for `fib(n) = 8` the search takes 70 steps, for 13 it
takes 114, for 144 it takes 1,047. Each next Fibonacci number costs about
1.6 times as many steps as the last. That's the same growth as running
`fib` forward, because it builds the same trees.

### Why the fast version did worse

Backwards, `fib3` and `fibFast` find the answer much faster. `fibFast(n)
= 8` is found in 11 steps (70 for `fib`), and 144 in 23 steps (1,047 for
`fib`): two steps per level. With `a` and `b` known, `fib3` backwards is a
straight walk: `fib3(1, 1, n) = 8` becomes `fib3(1, 2, n − 1) = 8`, then
`fib3(2, 3, n − 2) = 8`, and so on, until the `then` arm finds `a = 8`.

What makes it look worse is what happens **after** the first answer. The
Run pane keeps looking for other answers, and only shows anything when
that search ends. For `fib3` that second search is the slow part:

- It goes on walking: `fib3(8, 13, _) = 8`, `fib3(13, 21, _) = 8`, … `a`
  is already past 8, but nothing tells the search that `a` only grows, so
  it doesn't stop.
- `n` is still unknown at every level. Each level adds one more waiting
  equation (`n = n₁ + 1`, `n₁ = n₂ + 1`, …) and one more waiting check
  (`n₁ ≠ 0`). After 1,400 levels there are 1,398 of each, and `a` is about
  10²⁹².

Until 2026-10-26 each step re-read every waiting equation and check, so
each step cost more than the last: in the editor about 26 seconds before
the stack ran out and the pane showed `n = 5` with "Maximum call stack
size exceeded". Now a waiting equation or check sleeps until one of the
unknowns it reads gets a value (BACKLOG L83), so a step costs the same at
any depth. The Run pane's 20,000 steps took under a second, and then it
showed `n = 5` with "Stopped searching: this direction may go on forever"
(until L83b, below, which ends that search on its own).

So the fast version is the better program backwards too: it finds the
answer in a few steps. It's the search for a second answer, which can
never succeed, that goes on until the budget ends. Two improvements help:

- Show the first answer as soon as it's found, and look for more after.
  Done (BACKLOG E127): the Run pane looks for 0.3 seconds, shows what it
  found, and goes on looking in the background, for a minute at most,
  saying "Still looking for other answers…" with a Stop button.
- Notice that the recursion can't reach the answer any more, and stop.
  Done (BACKLOG L83b): before a recursive call runs backwards with its
  answer and some inputs known, the search reads the function's body as
  arithmetic on intervals (src/lang/bounds.ts). From `fib3(13, 21, k)`,
  every call the recursion can make has `a` from 13 up and `b` from 21 up
  (the bounds that keep moving jump to infinity after a few rounds), and
  what it returns is some call's `a`, so it returns 13 or more. 8 isn't
  in that, so the branch is dropped. `fibFast(n) = 8` now ends on its own
  after 17 steps with `n = 5` as its only answer, and `fibFast(n) = 9`
  says "no answer" after 7, where it ran out of budget before. The same
  stops a count down once it has passed its answer. The check only
  speaks when it is sure: a match on data, a call of another function,
  or text makes the result "anything", and then nothing is dropped. So
  `fib`, whose calls have `n` unknown, still searches until its budget
  ends, and so do the Fibonacci numbers with signs that take turns,
  which go both ways. Prior art: abstract interpretation over intervals
  with widening (Patrick and Radhia Cousot, POPL 1977).
  Exact fractions are followed too (L299b): a decimal nothing settles is
  one (L299), so `fib3(0.5, 0.5, n) = 4` asks for 4/1, a fraction is read
  as the doubles around it, and the search ends with `n = 5`.

### Adding a helper function

`fib3` can be its own definition (`+ New definition`), as above, or live
inside `fibFast` as a let (since #460, BACKLOG L84):

```
fibFast(n) = let fib3 = (a, b, k) ↦ if k = 0 then a else fib3(b, a + b, k − 1)
             in fib3(1, 1, n)
```

A let's function may call itself by the let's name, and may use `fibFast`'s
own inputs without being passed them. The checker sees whether that
recursion ends just as it does for a definition, and before anything runs,
backwards included, the helper is made a definition of its own
(`src/lang/lift-lets.ts`), so the search above is unchanged:
`fibFast(n) = 8` still finds `n = 5` (`test/let-rec.test.ts`). A function
written in place is offered by the palette only where a function is
expected (an input of type `(a) -> b`), as "new function", and inside it the
palette offers the let's name.

## Tabling: a grammar read back (L70b)

A printer run backwards cuts its text every way it could have been joined,
and asks for the same piece again from each cut. calc's `expression text`
(examples/calc, GRAMMARS-2026-11-02) read "1 + 2 * 3 - 4 / x ^ 2 + (y - 1) *
-z" back in 20 seconds that way, and a longer line not at all. So relate.ts
tables a recursive call whose result is a known text: the first time it is
asked, it is searched on its own for all its answers, which are kept and
handed to every later asking (0.5 seconds for that line). A call that reaches
itself with the same text while it is being tabled gets the answers found so
far, and the table is searched again until none is new, a least fixed point.
Inside a tabled search, a recursive call with more than one input unknown
waits until at most one is (the binding strength comes from the operator,
which is read next to it). A table is kept only when its search ends within
a step budget, without running out of fuel, and with every answer fully
known. Otherwise the call is searched as before. Prior art: tabling in XSB
Prolog (Tamaki and Sato's OLDT resolution, 1986; SLG resolution, Chen and
Warren 1996) and packrat parsing's memo (Ford, 2002).

## Where a reading stopped (L70c)

A text that has no reading is no answer, as any `Choice` is, and a
`Choice` carries no reason. So the reason goes beside it: run with a
`stuck` hook (run.ts's Runtime, relate.ts's Options), a function run
backwards from a known text that finds no answer reports how far it got,
a `Reading` with `at` (the character, counting from 0 in JavaScript's
string units) and `expected` (what was looked for there). `stuckReading`
words it: for calc, "1 + x)" gives `the text can't be read back: it stops
after "1 + x", before ")"`, and "(1 + 2" gives `… it stops after "(1 + 2"
(the end): expected ")"`. The editor marks the place (its half of L70c).

It is the furthest failure of a packrat or PEG parser (Ford, 2002), as
Parsec reports it: each piece the search cuts the text into is placed at
the character it starts at, and the furthest a piece was read to (a
literal matched, a number read back, a test passed on it) or a literal was
looked for at is kept. A text that appears in two places is placed at the
furthest, a guess that leans the way furthest failure does, and an open
parenthesis whose close never comes may be reported at the end of its
piece rather than where the inside stopped. It costs nothing without the
hook.

## Things it gets right that the old arithmetic-only relations couldn't

- `show numbers` run backwards on `"10 20 30"` is `[10, 20, 30]`, and on
  `"10  20"` it has no answer. Nobody wrote a parser; the printer is one
  read the other way. This is the URL-syntax idea from `invertible/` made
  general: any printer written as a fold is also a parser.
- `queens` run backwards on the board `[2, 0, 3, 1]` finds the size, 4.
  The search checks the board is safe along the way.
- `f(a, b) = pair(a + b, a − b)` backwards from `pair(10, 4)` gives `7, 3`.
  Unification takes the pair apart and the solver eliminates the two
  equations together.
- Running forward through the relational interpreter gives the same answers
  as the evaluator. `test/agreement.test.ts` checks that for every pure
  function of every example, on sample inputs, and also that backwards
  from the result finds those inputs and only answers that run forward to
  it. The evaluator in `run.ts` is just the fast special case where inputs
  are always known.

## Order of work

What runs first decides whether a search ends, so the interpreter follows
three rules. An argument computed only from known values runs first, in
either direction: it's a value, where backwards it would be a guess
(`polynomial([-2, 0, 1], x)` backwards builds the list before unfolding the
fold, and a let whose inputs are known is computed, not solved for). A
`solve` whose answer is known runs its body before its relation, so what
the body says about the bound ports narrows the search. And every answer
the equation solver gives is checked against the equations it came from: a
step that is right in general can be wrong at a singular point (`y = x·tan θ`
undoes `atan2` except at `x = 0`). The search's step budget (`spend`) is
carried in its state, so the solver spends it too: each answer it hands
back is one step.

## Calculus on real functions (`examples/calculus`)

The old `examples/algebra` modelled expressions as a data type, with a
second copy of arithmetic (`sum`, `product`, …) and `evaluate`, `derivative`
and `display` as folds over it. That was backwards for this language:
functions aren't black boxes here, so the derivative can be read off a
real function. `examples/calculus` does that:

```
cubic(x) = x·x·x − x − 1
cubic′(x) = x·(x + x) + x·x − 1          ← generated, an ordinary definition

root near(f, guess) = with fuel(100, () => newton(f, derivative(f), guess))
zeros of cubic = all(() => solve cubic(out = 0) for x)
```

`derivative` is a builtin that reads a function's graph and builds the
derivative as another function (`src/lang/derive.ts`). The same code
generates `cubic′`, `kink′` and the rest as definitions you can open in the
editor. The rules:

| node | derivative |
|---|---|
| arithmetic | the chain rule. Each operation's partial derivatives come from the solver's primitive table, the same table that evaluates and inverts it |
| let | a let of the value and its slope |
| call of a definition | through a generated definition of its derivative (`g′`, or `∂g/∂a` for several inputs). Recursion works: `∂power/∂x` calls itself |
| call of a function value | `derivative(f)(u) · u′`, at run time |
| `if` / `match` | the same case analysis with each arm differentiated (piecewise, as AD does) |
| `fold` over data that doesn't depend on x | a fold that carries (value, slope) pairs: forward-mode AD written in the language itself. `∂polynomial/∂x` is Horner's rule doing that |
| `fail()` | `fail()`: where `sinc` has no value, `sinc′` has none either |

Not differentiable: taking apart data built from x (that needs
derivatives of data), calls of builtins that aren't arithmetic (`floor`),
and `solve` nodes (implicit differentiation would do it). `differentiate`,
the editor's gesture, refuses those with `NotDifferentiable`. At run time
`derivative` can't refuse, so it puts `fail()` where it can't read a slope:
its result may fail, `(Float64) -[Choice]-> Float64`, and only the pieces
that need the missing slope fail. `derivative(sqrt)` works too: a builtin
is read as `x ↦ sqrt(x)`.

Finding zeros uses the other half: `zeros of cubic` is `cubic` run
backwards from 0. The solver can't isolate x in `x·x·x − x − 1`, so it
scans for sign changes and returns every real root, where Newton returns
one. `zeros of x² − 2` gives both `±1.414…`.

`examples/algebra`, the data-type version, stays as the test bed for data
types, since adding a case to `expression` exercises every fold.

## One system: what this unifies

- **Arithmetic is defined once.** The solver's primitive table
  (`invertible/src/expr.js`, `FN`) has each operation's evaluation, its
  inverses, and its partial derivatives. The forward evaluator now takes
  `eval` from there (`src/prelude.ts`), the relational interpreter uses the
  inverses, and `derive.ts` uses the derivatives. Before, `+` was written
  three times: a JS builtin, the solver's copy, and the `sum` case of the
  algebra data type.
- **Pattern matching is relation solving.** A match arm run backwards is
  its constructor run backwards. Matching a value against `cons(h, t)` and
  building `cons(h, t)` are the same unification, read in two directions.
- **A network is a predicate.** What used to be a network is a function
  returning `Bool` built from `equal`, `and`, `hence` and `for some`
  (LANGUAGE.md, "One world"). Run backwards with its result `true`, each
  `equal` unifies, each `for some(…) = yes` adds unknowns, and the arithmetic becomes
  constraints in the same state as everything else. `polar` is such a
  predicate, not a built-in relation.
- **Periodic answers.** An angle solved from a cosine is a whole family
  (`θ + 2πk`). When none of its first 64 members fits what else is known,
  `relate.ts` stops there instead of walking every `k`. An Int's
  remainder and a mod are endless families too (`remainder(x, 4) = 1` is
  1, −3, 5, −7, …): those keep going, nearest 0 first, with no end
  (Ersagun's card 2026-12-07, R14 §2), so a search that wants one past
  the first rounds finds it (301), and `all` of the family doesn't end.
  Each member tried spends a step of the run; to list some of them, give
  the search fuel: `all(() => with fuel(20, () => inverse(...)))`, not
  `take(all(...), 20)`, whose `all` never ends.

## For the compiler

Directions stay static: a `solve` node still names its function and which
ports are known, and no node kinds were added. Arithmetic-only directions
are compiled by the solver's plan as before. For the others, the order of
work inside `relate.ts` is chosen at run time, so `COMPILER.md` plans a
Mercury-style mode analysis per (definition, known ports), with `relate.ts`
linked as the runtime where it fails.
MODES.md is the design: the same analysis also decides, before running,
whether a direction ends and how many answers it can have.

## Files

```
src/lang/relate.ts    the relational interpreter: unification, constraints, fair search
src/lang/derive.ts    derivatives of functions, as new code
src/lang/solve.ts     planSolve: solver path or relational path, and the effects
src/lang/run.ts       solve nodes on the relational path; derivative; function values remember their node
examples/backwards    everyday functions run backwards
examples/calculus     calculus on real functions
test/backwards.test.ts
```
