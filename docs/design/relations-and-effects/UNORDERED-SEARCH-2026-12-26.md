# Searches whose order doesn't matter (L427)

Status: decided. Ersagun chose A on 2026-12-27: no new word, and SPEC §7.4
says so. No planner until a program needs one; the three steps for it are
under "Recommendation". Asked for by Ersagun on 2026-12-20, after an outside
review.

## The question

SPEC §7.4 and §5.2 make the order of a search's answers part of its meaning.
`all` gives them in that order, `first` gives the first of them, and every
engine must agree. The review's point: a program that doesn't care about the
order still pays for it, because the compiler can't start with the smaller
list, plan the search as a database would, or take whichever answer a thread
finds first. It proposed an unordered way to ask, beside today's.

## What the order costs

Four ways to write one search: pairs from two ranges of N numbers with
`b = a * 7`, where only the first five `a` are wanted.

| written as | N = 2,000 | N = 8,000 |
|---|---|---|
| choose `a`, choose `b`, then both tests | 0.12 s | 1.1 s |
| choose `b`, choose `a`, then both tests | 0.13 s | 1.0 s |
| choose `a`, test it, then choose `b` | 0.04 s | 0.06 s |
| choose `a`, look `b` up in a `Map` of the second list | 0.05 s | 0.07 s |

(Compiled JavaScript on one thread, whole runs; about 0.04 s of each is Node
starting.)

The gap is real and grows with N. But the two quick ones keep the first one's
order. Most of what a planner does would:

| change | keeps the order? |
|---|---|
| Move a test up, before a choice it doesn't read | yes |
| Look `b` up in an index of the second list instead of scanning it | yes: the outer list is still walked in order, and the index keeps each key's items in order |
| Run pieces on several threads | yes, and built (C43): the pieces' answers are joined in order |
| Start with the second list, because it is smaller | no, but each answer can carry its two positions and be sorted by them at the end |

So for a search that ends and only computes, `all` can be planned freely
today. The order costs one sort of the answers. It is a real limit in one
place only, `first`: before giving an answer, an engine must know that none
comes earlier.

## Ters can already say "the order doesn't matter"

A `Set` is kept in `compare`'s order with nothing twice, so it can't show the
order its items were found in. These questions give the same answer whatever
order the search ran in:

- `as set(all(search))`: which answers there are;
- `count(search)`: how many;
- `sort(all(search))`: the answers in an order the program chose;
- `minimum(all(search))` and `maximum(all(search))`;
- an `optional(search)` matched only on `none` or `some(_)`: whether there is one.

The program says it by what it does with the answers, as it says everything
else the compiler uses to choose a representation (SPEC §9.1). The compiler
would see a search used only this way and skip the final sort. Nothing new to
learn, and no mark that can be wrong.

`all` gives a list, so an answer found twice is there twice. `as set` drops
the second. That lets a search stop looking for more ways to reach an answer
it already has, which a list can't allow.

## When reordering is safe

A search can be reordered only when nobody can watch it run:

- Its row is `Choice` alone. An effect the program handles (`Log`, `State`)
  happens once for each path tried, in order (§7.4), so such a search keeps
  its order even inside `as set`.
- No `Abort`: which reason comes first would change.
- No `Diverge`: another order could run forever where this one stops, or
  spend a `with fuel` elsewhere.
- Nothing in it may stop the program (§8.4). A test often guards the step
  after it, so a step that may stop never moves above a test.

`parallelCounts` in `pure-branches.ts` already checks nearly all of this to
share a search between threads.

## Any answer instead of the first

An `any answer(search, default)` would give whichever answer was found first
by the clock. It could be much quicker on threads. But two engines, or two
runs, could then print different things, and SPEC §10.1 says engines agree.
Every test that compares the evaluator with compiled code relies on it.

A program that wants *an* answer usually wants a good one, and can say which:
the least, by `minimum` or by sorting. That has one right answer, and the
compiler may look for it in any order.

## Three designs

**A. No new word.** The uses above are the unordered search, and the compiler
learns to notice them. SPEC §7.4 gets a sentence saying so.

**B. A word for it:** `every(search)` gives a `Set`, the same as
`as set(all(search))`. Easier to find and to read, but one more way to say
something the language can say.

**C. B, and `any answer`.** The most freedom for the compiler. It would be the
first pure operation in Ters whose answer isn't settled by the program.

## Recommendation: A

It gives the compiler everything B does. C buys speed by giving up a promise
that the tests and the language's own claims stand on.

And I would not build the planner yet. The examples use `all` and `count` 24
times, in 14 programs. Only three of their definitions pick from two lists or
more in one search (chomsky's `rewritten`, tumble's `a move` and `where`),
the lists are short, and none matches one list's items with another's, which
is what a planner speeds up. If a program needs it, in this order:

1. Move tests up past choices they don't read.
2. Index a list that is searched by an equality.
3. Start with the smaller list, sorting at the end unless the use is one of
   the above.

Each is a pass of its own and is measured before the next.

L424 and L426 can rely on this: comparing the answers of two searches means
comparing them as sets, and a direction that promises "every answer" (L426)
promises the set, not the order.

## Already fixed on the way

Measuring this found that a search over two long lists was cut into one piece
for each pair of items, each piece building both lists again. 2,000 by 2,000
took over 12 s in JavaScript, and takes 0.2 s now (I9071).

## Credits

**Prior art.** Mercury's `solutions` gives a sorted list with no duplicates,
so a search's order can't be seen, beside `unsorted_solutions`, which may
give any order and is typed as such (Somogyi, Henderson and Conway, 1996).
Prolog has `setof` beside `findall`. SQL promises no order without
`ORDER BY`, which is what lets a database plan a query (Selinger and others,
"Access path selection in a relational database management system", SIGMOD
1979). Datalog's answers are sets.

## The choice

Should Ters have its own word for a search whose order doesn't matter?
No (Ersagun, 2026-12-27).
