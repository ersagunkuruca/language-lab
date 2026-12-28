# Constrained values: holding a partly solved answer (L424)

Status: decided by Ersagun on 2026-12-27 and built the same day (rows L424a to
L424f and L424h), in the evaluator and compiled JavaScript. WebAssembly and C
(L424g) wait for a program that needs them: they would have to carry a solver
to run time. Asked for by him on 2026-12-20, after an outside review suggested it.

## Decided (2026-12-27)

- **Name:** `Space a`.
- **Arithmetic doesn't lift at first.** `c + 1` on a space is a type error
  until a value is taken out of it. A later step can lift where it proves
  needed.
- **No `=` on spaces.** Whether two sets of equations have the same answers
  can't be decided in general, so asking is a type error.
- **First example:** a two-joint arm, reaching for a point. Since
  2026-12-28 an arm on a rail with four joints, limits and a ball in its way.

**What trying it showed.** The case against option A below, that two
constraints which make a point "are still searched rather than solved", is
wrong. Run together as one goal, `x + y = 10` and `x = 2 · y` give
(20/3, 10/3) by algebra: the solver sees both equations at once, however they
were stacked. So a space can hold its constraint, a function `(a) -> Bool`,
and be solved when asked, with no solver state to copy, compare or compile.
A program sees the same operations as in option B. What stood in the way was
two gaps in running backwards: a pair with both parts unknown was never taken
apart (L424a), and exact fractions weren't eliminated between equations
(L424b). The arm's two equations in sines and cosines are not solved today,
so its example waits for the nearest value (L424e).

## Where we are

Running a definition backwards can leave an answer that isn't pinned down.
`x + y = 10` is a line, not a point. `total(xs) = 10` gives `[10]`, then
`[_3, _9] where 10 = _3 + _9`, then lists of three, and so on. A Float64's
`floor(x) = 3` is an interval. The relational interpreter keeps all of this:
`relate` yields each answer with the ports that are still `free` and the
equations and waits left over in `residual` (`ters/src/lang/relate.ts`,
`Answer`). But a typed program never sees it. `solve`, `inverse` and the
searches built on them count only answers that are fully known and skip
the rest (BACKWARDS.md, "Free"), and `residual` is only text for the
editor's Run pane.

So the solver can describe the answer and the language throws it away. In
geometry with constraints, inverse kinematics, parametric shapes, layout,
and two-way user interfaces, the partly solved answer is the thing you
want to work with: "this point is somewhere on that circle", "these joint
angles are a one-parameter family", "the panel's width is whatever is left
over".

## What a program should be able to do

1. **Make one**: apply a relation to what is known and keep the rest open.
   `c = constrained((x, y) => x + y = 10)`.
2. **Narrow it**: add a constraint, or pin a port. `narrow(c, (x, y) => x = 2 * y)`
   is a point; `pin(c, x, 4)` gives `y = 6`.
3. **Ask about it**: is it empty, is it one point, how many degrees of
   freedom are left (for linear parts), which ports are free.
4. **Get values out**: the one value if there is only one; every value, or
   some, as a search (Choice), as `all` and `first` do today; the nearest
   value to a given one (what a drag in a constraint editor needs).
5. **Show it**: the residual equations, with the ports' names, as Run
   already prints them.

## Three ways to build it

### A. A relation as the value

A constrained value is a relation with some of its ports given: a closure.
Nothing is solved until you ask, and asking runs today's search. This is
almost free to build (relations written where they are used exist since
L225e) and it compiles wherever the relation compiles. But the value has no
shape of its own: you can't ask how many degrees of freedom it has, and
`narrow` only stacks another relation on top, so two constraints that make
a point are still searched rather than solved.

### B. The solver's state as the value

A constrained value is what `relate` already has when it yields an answer:
the bindings, the equations left, the waits. `Constrained a` would be a
library type whose builtins (make, narrow, pin, free ports, values,
shown) work on that state. `narrow` joins two states and runs the solver,
so `x + y = 10` and `x = 2y` become the point (20/3, 10/3) by algebra, not
by search; the linear part's Gaussian elimination (`invertible/src/linear.js`)
can be made to report its rank, so degrees of freedom are known exactly
where the equations are linear. Enumerating is a Choice, like every other search. This is the most
useful, and the most work: the state has to be a value the evaluator can
hold, copy and compare, and the compiled targets need a representation of
it.

### C. Solution spaces as data, for linear constraints only

An affine space (a point and a basis) for linear equations over exact
numbers or Float64, and intervals for comparisons. Fully exact, small, and
it compiles to plain arrays on every target. But it covers only the linear
case: a circle, a joint angle or a `floor` is outside it.

## Recommendation

B, with C inside it as the representation of its linear part, built in
steps so each one is usable:

1. **Evaluator only.** `Constrained a` in the library over today's solver
   state; make, narrow, pin, free ports, values (a Choice) and shown. The
   checker types it like any library type; no new node kinds. Tested on
   `x + y = 10`, `total(xs) = 10` and a point on a circle.
2. **Linear part as data.** Equations that are linear are kept as an affine
   space (C), so degrees of freedom and "one point" are exact, and `narrow`
   by a linear equation is a matrix step, not a search.
3. **Nearest value.** "The value nearest to this one" for the linear part
   exactly, and by the solver's Newton steps for the rest, which is what
   dragging a point in Constructions or Compass needs.
4. **Compiled targets.** The linear part as arrays (JS, WebAssembly, C);
   what isn't linear stays with the evaluator's solver, as compiled code
   already links it for directions it can't plan.

Built instead as the rows L424a to L424h; see "What trying it showed". The
arm is `ters/examples/arm`.

## The choices, as they were put

1. **Does arithmetic lift over it?** If `c` is constrained, is `c.x + 1`
   another constrained value (like a number in an interval library), or a
   type error until you take a value out (like a Choice today)? Lifting is
   friendlier and is how CAD systems feel; not lifting keeps every
   ordinary function's type honest. The note leans to not lifting at
   first: a function that wants to work on constrained values says so in
   its type, and a later step can lift where it proves needed.
2. **Name.** `Constrained a`, `Space a`, `Relation a`, or something else.
3. **First example.** A constraint editor for Constructions (drag a point,
   the rest follow), inverse kinematics for a two-joint arm, or a layout
   where widths share what is left. Since no new examples are made without
   his say, this needs his pick or an existing example to grow.

## Prior art

- Constraint logic programming over the reals keeps and prints residual
  constraints the same way: CLP(R) (Jaffar and Lassez, POPL 1987; Jaffar,
  Michaylov, Stuckey and Yap, TOPLAS 1992).
- First-class solution spaces: computation spaces in Oz (Christian Schulte,
  "Programming Constraint Services", 2002), which make a search's state a
  value a program can clone, narrow and ask about. Option B is closest to
  these.
- Constraints as values in an ordinary language: Sketchpad (Ivan
  Sutherland, 1963); Kaleidoscope (Freeman-Benson and Borning, 1992);
  Babelsberg (Felgentreff, Borning, Hirschfeld and others, 2014).
- Linear constraints for layout and two-way interfaces: Cassowary (Badros,
  Borning and Stuckey, 2001), used by Apple's Auto Layout.
- Free variables that stay free in a functional language: Curry
  (Hanus and others) narrows them by need.
- The suggestion itself came from an outside review of the project
  (ChatGPT, 2026-12-20).
