# What a direction promises (L426)

Status: decided and built. Ersagun chose A on 2026-12-27: the rule is in SPEC
§7.6, and directions.test.ts checks both halves of it. Asked for by Ersagun on
2026-12-20, after an outside review.

## The question

A relation can be run in several directions, and usually the search finds the
answers. But a definition can be written to give one direction itself (SPEC
§7.6). `unpolar(x, y)` gives the length and angle that `polar` takes to
(x, y): one answer, with a length ≥ 0 and the principal angle, where the
relation has infinitely many. So writing a direction can change what `all`
returns:

    all(() => polar(x = 3, y = 4))   is [(5, 0.927295218)]

The review proposed that each direction say what it promises, and that the
checker refuse a caller that needs more.

## Where directions are written today

- `polar` and `unpolar`, two fields of Trig, each the other's direction. Both
  give exactly one answer.
- A definition marked as a direction of another definition (POLAR.md, step 2).
  No program and no library definition uses this. Only tests do.

So the language has one hand-written pair, and the gap is one a program could
fall into later, not one that any falls into now.

## The type already says most of it

A use that a direction answers has that direction's type. `polar(x = 3, y = 4)`
is `(a, a)` with no `Choice`, which says there is exactly one answer, always.
The reader of the `all` above can see that it collects a single value.

So there are three cases, and two can be told apart without the author saying
anything:

| the direction | what it promises | how we know |
|---|---|---|
| has no `Choice` | one answer, always: the canonical one | its type |
| has `Choice`, and gives one answer or none | the canonical one, where there is one | the mode analysis that already counts answers (`modes.ts`) |
| has `Choice`, and may give several | **every** answer of the relation | this would be the new rule |

"May give several, but perhaps not all" is the case that would mislead a
caller, and the rule leaves no room for it. A definition that gives some of
the answers can still be written. It just can't be marked as a direction.

## Three designs

**A. The rule above, and no mark.** SPEC §7.6 states it. The law test in
`directions.test.ts` gets its second half: today it checks that each answer
holds for the relation, and for a direction that may give several it would
also check that none of the search's answers is missing, on the cases given.
`unpolar` and everything else written today already follow the rule.

**B. A mark on each direction:** `one`, `every`, `some` or `chosen`, and a
checker rule for each. This is the review's proposal. It says more, but it
puts four words in the language for one pair of functions, and the checker
can't prove `every` any more than it can under A: both rely on the law test.

**C. Refuse `all` and `count` over a use with no `Choice`.** It would catch
the example above. But it would also refuse generic code given a function that
happens to have one answer, which is fine today.

## What a compiler pass may do

A pass may put a direction in place of a search only where the relation has
one answer, or the direction promises every answer and the use doesn't see
their order (UNORDERED-SEARCH-2026-12-26.md). Today no pass does: the change
from the relation to its direction is made once, before checking, so every
engine runs the same one.

## Recommendation: A

It closes the gap for the price of a paragraph in SPEC and a test, adds
nothing to learn, and fits how the rest of Ters works: types and use say what
is meant. If directions become common and authors want to say more, B can
still be added on top.

## Fixed on the way

`polar(x = 3, y = 4)`, given as a value, was (5, 0.927, true) in the
evaluator and (5, 0.927) in compiled code (I9072).

## Credits

**Prior art.** Mercury declares each mode of a predicate with how many answers
it has (`det`, `semidet`, `multi`, `nondet`), and its
`promise_equivalent_clauses` has the author promise that clauses written for
different modes agree (Somogyi, Henderson and Conway, 1996). The first two rows of the
table are its `det` and `semidet`, inferred here instead of declared.

## The choice

Is the rule enough, or should a direction carry a word for what it promises?
The rule is enough (Ersagun, 2026-12-27).
