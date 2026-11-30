# L296: a count the checker can read, four ways (2026-11-29)

**Decided 2026-11-30 (Ersagun): none of the four as written.** No type is
spelled on a literal. A literal is any number until its place settles it
or a cast does, and a cast is a function: `as int(0)`, `as int(k)`,
worked out before the program runs where it is given a literal. It is C's
content (the literal is at Int) without a spelling of its own, and it
settles an input with no literal near it too, which was B's reason. Built
as the prelude's `as int`, which the counting check reads through
(counting.ts, ters/test/as-int.test.ts). The same day: a decimal nothing
settles is to be an exact fraction, not a Float64 (a row of its own).
The rest of this note is kept as written.

For Ersagun to choose from. Nothing here is built. It follows the gap
[CHOMSKY-2026-11-27](CHOMSKY-2026-11-27.md) found (L293f), the pin
written in text that was built and reverted on 11-28 (#3585, #3603), and
[REVIEW-2026-11-29](../../reports/reviews/REVIEW-2026-11-29.md) §4, which
asked for this note.

Everything below was run on main at `9da2aff` through the MCP tools.

## The problem, as it is today

A function that counts an input down to 0:

```
down(k) = if k ≤ 0 then 0 else down(k − 1)
```

checks as

```
down : (a) -[Diverge, a's Ordered]-> b where b is a Number, and a is a Number with <
```

Nothing in the body is Int-only, so `k` stays any number. The counting
check (L46, counting.ts) reads only an Int counted by a literal, so the
function is `Diverge`, and a caller is refused: "down performs Diverge,
which nothing here handles".

**The Diverge is honest.** At Float64 the same count does not always
end: `1e300 − 1` is `1e300`. So a generic count can't simply be read as
total. Written with points (`k ≤ 0.0`, `k − 1.0`) it is
`(Float64) -[Diverge]-> a` for the same reason.

**What chomsky's driver does.** Four definitions count a budget down
(`reached`, `subsets reached`, `runs`, `ran within`). For each, the
driver writes a use only an Int has, `quotient(rounds, 1) < 0`, into the
guard, and then deletes it. After the delete the function is still
`(Int) -> …` with no Diverge.

**Why the delete doesn't undo it.** A number literal already carries its
type in the program. While `quotient` is there, the check settles the
literals `0` and `1` to Int, and they are saved as
`{"kind":"lit","num":"1","of":"type.int"}`. A literal with no `of` is
any number. The view prints both as `1`. So two programs that read the
same in text check differently, and text written back from a view loses
the Int.

**The field half is already answered.** `m.start`, where both Automaton
and Machine have a `start`, is refused today with a question: "m.start
reads as an Automaton or as a Machine … Give `as`". With
`as: "Automaton"` it reads right. A program's own field also wins over a
library type's since E318. So this note is about the count only.

## The ways

### A. A type written in a pin (built 11-28, reverted)

`pin` takes a type in text, `(Int) -> Int`, and the pinned function's
inputs take the pin's types before the group is judged.

- chomsky: each of the four is pinned at its whole type, for example
  `(Grammar, Int, Set Form, Set Form, Int) -> Set Form`. All five inputs
  are written to settle one.
- For: one mechanism covers any input, with or without a literal.
- Against: it ends "types are never written by hand" (LANGUAGE.md,
  signatures.ts). A pin stops being the type the checker found and
  becomes a type a person wrote, which the editor then needs a way to
  write and to show as different from an inferred one. The text needs a
  reader for all of type syntax (units weren't read in #3585).

### B. A pin that narrows

No type is written. A person picks one input and one of the types its
constraint allows: for `k`, "a Number with <" offers Int, Float64,
Rational and the program's own number types. The pin is the inferred
type with `a ↦ Int`. In the MCP: `pin {at: "down", narrow: {k: "Int"}}`.
In the editor it is a pick from a list on the input, like any other
fill.

- chomsky: `narrow: {rounds: "Int"}` or `{budget: "Int"}`, one name each.
- For: the pin stays derived from the body (the body's type, made less
  general, which a pin may already be). Nothing to parse but a type's
  name.
- Against: it is still a second place where a type is said, beside the
  body. The check needs #3585's change again (a pin's inputs unified
  before the group is judged for termination). A narrowed pin and an
  inferred pin need telling apart when the body changes.

### C. An Int literal that can be written

Text gets a way to write what the literal node already stores. A whole
number with a point is a Float64 literal today (`1500.0`, E192). The
same for Int needs a spelling, and the view prints it, so text reads
back as it was written. The spelling is a taste call: for example
`0 Int` (as a unit follows its number, `9.81 m/s²`), or `0i`.

```
down(k) = if k ≤ 0 Int then 0 else down(k − 1)
```

One Int literal in the comparison settles `k`, and with it the `1`.

- chomsky: `rounds ≤ 0 Int` and `budget ≤ 0 Int` in the four guards. No
  write-then-delete.
- For: no new idea. The program already holds this, and the editor
  already makes such literals (typed.ts gives a literal `of: INT` where
  the check settled it). It fixes the round trip: today the view of an
  Int count and of a generic count are the same text. "Types are never
  written by hand" stays as it is for definitions.
- Against: it works only through a literal. A count always has one (the
  bound or the step), but an input that meets no literal and no field
  stays generic. That may be right: then it is generic. In the editor a
  person needs to see and switch a literal's type (a small mark and a
  menu entry; I didn't find one there).

### D. The check takes a generic count as an Int

When a recursion's only obstacle to being total is a generic number
counted down by a literal, the check settles that number to Int by
itself. This is defaulting, as Haskell does for an ambiguous numeric
type (Haskell 2010 Report §4.3.4, where `Integer` is tried first).

- chomsky: nothing to write. The four are total as first written.
- For: the shortest for the writer.
- Against: a function changes type because of how it recurses. `down`
  today takes 2.5 and a Rational; under D it silently stops taking them,
  and a caller far away gets the error. Haskell defaults only a type
  nobody can see from outside. Here it would default an input, which is
  part of the function's interface.

## Compared

| | writes a type | new idea | chomsky's four | round trip of text | principle kept |
|---|---|---|---|---|---|
| A. type in a pin | yes, the whole signature | pins a person writes | 4 pins | unchanged (still lossy) | no |
| B. narrowing pin | a type's name, picked | narrowed pins | 4 narrows | unchanged (still lossy) | mostly |
| C. Int literal | no (a literal's own kind) | none | 4 literals | fixed | yes |
| D. defaulting | no | defaulting an input | nothing | unchanged | yes, but meaning shifts |

## Recommendation

**C.** It is the only one that adds no concept: the model has typed
literals, the editor makes them, and only text can't say them. It also
closes a hole that exists whatever is chosen: the view of a program and
the program can disagree. B is the fallback if an input ever needs
settling with no literal and no field near it; no example has needed
that yet. A is what was reverted. D changes what programs mean.

What is left for Ersagun to pick, if C: the spelling of an Int literal
in text, and how the editor shows one.

## Prior art

- Haskell's numeric literals are overloaded and settled by defaulting
  (Haskell 2010 Report §4.3.4); a type annotation on the literal
  (`0 :: Int`) is the usual way to settle one by hand.
- Rust and Swift write the type on the literal itself: `0i32`, `0u8`
  (The Rust Reference, "Integer literals").
- F#'s units of measure follow the number (`9.81<m/s^2>`; Andrew
  Kennedy, "Types for Units-of-Measure: Theory and Practice", 2009), as
  Ters's units do.
