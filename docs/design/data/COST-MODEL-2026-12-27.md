# One cost model for how values are stored (C414)

Status: decided and closed on 2026-12-27. Ersagun took the recommendation. Step 2
is built, step 1 is not: see "What came of it" at the end. Asked for by Ersagun
on 2026-12-20, after an outside review.

## The question

How a value is stored is decided in several places. The chooser
(`represent.ts`, `library-reps.ts`) picks how each type is stored: a List as
written, as an array or as a tree; a Map as a tree or a hash table. Later
passes decide whether an array of records becomes a column per field, whether
a change is made in place, and whether a record is made at all. Each has a
rule of its own.

The review proposed one optimisation instead: every value's possible
representations, what each operation costs in each, what converting costs
where two meet, all minimised over the whole program. The row asks first how
far today's choices already fit such a model, and where two of them fight.

## How much is lost today

`compiler/gaps/bench-regret.ts` compiles a program with each way of storing
its Lists and Maps and times them all. Regret is the chosen way's time over
the fastest way's. In compiled JavaScript, median of 7 runs:

| program | chosen | fastest way | regret | fastest over hand-written JS |
|---|---|---|---|---|
| plotter 32x8 | 12.6 ms | 10.0 ms | 1.25x | 4.6x |
| plotter 128x24 | 170 ms | 148 ms | 1.15x | 6.3x |
| crew 200 | 16.3 ms | 15.7 ms | 1.04x | 5.8x |
| crew 500 | 41.4 ms | 39.5 ms | 1.05x | 5.4x |
| typeset 100 | 114 ms | 112 ms | 1.02x | 5.2x |
| bazaar 2000 | 7.4 ms | 7.4 ms | 1.00x | 1.8x |

Differences of a few percent are noise. Only plotter loses something
measurable. On all four, the distance to hand-written code is much larger
than the distance to the best choice.

## Whether the later passes fight

If one pass spoiled another's work, switching it off would make some program
faster. Six programs were compiled with each of 13 passes switched off, one
at a time, and timed on one thread (whole runs, Node's start included, median
of 5):

| program | as is | what switching a pass off costs, where it is over 20% |
|---|---|---|
| greenhouse | 1.44 s | pushes in place: 26.5 s; records chosen by parts: 2.4 s; columns: 2.2 s; kept items: 1.9 s; whole columns: 1.8 s |
| hail | 1.30 s | changes in place: 2.9 s |
| flock | 0.43 s | records by parts across calls: 0.57 s; records chosen by parts: 0.56 s; whole columns: 0.55 s |
| bazaar, typeset, pack | 0.43, 0.45, 0.17 s | none |

No pass clearly slowed a program down. Several builds looked 7 to 14% faster
with a pass off, most of them bazaar's, whose first normal timing was slow.
Five were run again side by side with the normal build, and the gap was 3% or
less either way. Two weren't: greenhouse and typeset without the pass that
remembers answers (`memo-calls.ts`), each 8% faster, which is within what runs
here vary by.

This has limits. It shows that no single pass does harm here. It can't show
that a combination nobody has written would be better, and it says nothing
about C or WebAssembly.

## What the chooser's costs get wrong

The chooser compares orders of growth: `n` for one way, `log n` for another,
one order more inside a loop. It doesn't know two things.

**How long the lists are.** They are mostly short:

| program | job | calls | average length | the type's longest |
|---|---|---|---|---|
| plotter 32x8 | append | 44,353 | 0.4 | 3,168 |
| typeset 100 | match | 2,201,815 | 7.4 | 513 |
| typeset 100 | item at | 696,096 | 4.7 | 513 |
| crew 200 | length | 13,434 | 1.8 | 400 |

`ters decisions --measure` doesn't help yet. It counts the calls, then weighs
each one at the type's longest list, which overstates the work of these
programs by 10 to 900 times and makes the tree look best for plotter.

**What a step costs.** On short lists the fixed cost decides. From a
microbenchmark of 2,000 lists, in nanoseconds a call. `cons` and `append`
include walking the result once:

| job | length | as written | array | tree |
|---|---|---|---|---|
| walk by `match` | 5 | 12 | 51 | 170 |
| walk by `match` | 100 | 985 | 412 | 10,728 |
| `cons` | 5 | 17 | 160 | 277 |
| `append` one item | 5 | 47 | 217 | 549 |
| `append` one item | 100 | 2,289 | 1,454 | 11,327 |
| `item at` the middle | 5 | 8 | about 0 | 54 |
| `item at` the middle | 100 | 616 | about 0 | 434 |

A plain list wins while it is short, and an array wins once it is long. The
order of growth sees only the second half.

**With both, the estimate agrees with the clock.** The microbenchmark's
costs, rounded and not tuned to these programs, times the real lengths. These
are List jobs only, so the estimates are smaller than the whole runs, and
only their ranking is meant to match. `take` and `drop` weren't measured, so
they are guessed from `cons` and `append`:

| program | way | today's estimate | with lengths and step costs | clock |
|---|---|---|---|---|
| plotter 32x8 | as written | 7 n² + 4 n | 1.7 ms | 11.2 ms |
| | array | 2 n² + 10 n | 10.3 ms | 12.5 ms |
| | tree | 2 n² + 6 n log n + 2 n | 16.0 ms | 22.6 ms |
| typeset 100 | as written | 8 n² + 3 n | 29 ms | 112 ms |
| | array | 3 n² + 8 n | 49 ms | 170 ms |
| | tree | 2 n² + 7 n log n + 2 n | 274 ms | 237 ms |
| crew 200 | as written | 3 n² + 3 n | 0.7 ms | 16.8 ms |
| | array | 2 n² + 5 n | 2.0 ms | 17.0 ms |
| | tree | 2 n² + 2 n log n + 2 n | 9.0 ms | 25.1 ms |

Today's estimate puts plain lists last on all three. The new one puts them
first, as the clock does, though on crew the first two are too close for the
clock to separate. bazaar isn't in the table: its lists can only be stored as
written, so there is nothing to rank.

Taking every list as four items long gives the same ranking on all three
programs. That matters because it needs no measured run.

## What I recommend

**Don't build the whole-program optimisation now.** The most it could win on
these programs is the regret above, 25% on one and about 5% or less on the
rest. The passes don't get in each other's way. And it would be a large
change to the part of the compiler every program goes through.

**Fix the costs instead, in two small steps:**

1. **Each cost says what a step takes, beside its order.** A row of the
   library gets a fixed cost and a cost per item for each job, measured by a
   benchmark kept in the repository. The chooser compares ways at a short
   length and at a long one, and takes the one whose worst ratio to the best
   is smallest. So a plain list can win on short lists, but a way that turns
   quadratic on long ones still can't be picked by accident.
2. **`--measure` records the total length each job saw**, instead of one
   longest list for the type. A program with a measured run is then costed at
   its real lengths.

Each step has to earn its place. If step 1 doesn't make plotter at least 10%
faster, or makes any program of the bench slower, it isn't merged.

**When to come back to the bigger idea:** when a program shows a regret over
1.5x that better costs can't remove, or when switching a pass off makes a
program faster. `bench-regret.ts` finds the first. The table of passes above
would need a small script kept beside it to find the second.

C415 (the compiler as cached queries) waits for this row. With this answer it
can go ahead: the choice stays what it is now, one pick per type from the
jobs a program uses, so its shape as a query doesn't change.

## The choice

Fix the costs in two steps and leave the whole-program optimisation until a
program needs it, or build the optimisation anyway?

## Prior art

Choosing a data structure by estimated cost goes back to Low and Rovner
(POPL 1976) and to SETL (Schonberg, Schwartz and Sharir, 1981). Chameleon
(Shacham, Vechev and Yahav, PLDI 2009) picks collections from the sizes and
operations a run shows, and found many collections to be small. Brainy (Jung
and others, PLDI 2011) learns the costs from measured programs. Database
planners weigh plans by the sizes of tables, not by orders of growth
(Selinger and others, SIGMOD 1979). Steps 1 and 2 are these ideas applied to
the chooser Ters has.

## How it was measured

On main 281198ca, in one shared four-core container, so differences under
about 10% mean little. The lengths come from the evaluator running each
program as written, with every call of a List or Map job recorded, both in
the program and in the library definitions it reaches that aren't jobs
themselves. Compiled code does some of those calls together (a map and the
fold after it become one loop), which is one reason the estimates aren't times.
The probes were throwaway and aren't in the repository.

## What came of it

**Step 1 isn't built.** 21 benchmark programs were timed with their lists
held each way, compiled to JavaScript (median of 3, the ways in turn). Where
the chosen way isn't the fastest by more than runs vary:

| program | chosen | time with plain lists instead |
|---|---|---|
| mini | arrays | 43% less |
| clinic, 200 h | arrays | 19% less |
| crew, 1000 tasks | arrays | 15% less |
| plotter | arrays | 11%, 22% and 2% less at its three sizes |
| typeset | plain and arrays by part | 7 to 11% less |

Costs that know only which jobs a program does can't pick those out. mini
does nearly the same list jobs in loops as pack, where plain lists take 31
to 291 times as long, and as fit and trek, where they take up to 13 times as
long. Worked out by hand with this note's step costs (those it lacks were
guessed), a short length of 5 and a long one of 500, the rule of step 1
changes one pick among nine programs, crew's. plotter's stays, so the step
fails its own test. A shorter long length turns depot and trek to plain
lists, where they are slower.

**Step 2 is built, for a different gain than expected.** Measuring made
programs slower. After `ters decisions --measure`, compiled JavaScript took:

| program | not measured | measured, before | measured, now |
|---|---|---|---|
| crew, 3000 tasks | 0.51 s | 10.4 s | 0.50 s |
| plotter 256x32 | 0.58 s | 1.19 s | 0.59 s |
| pack 12800 | 0.27 s | 0.55 s | 0.31 s |
| typeset 3000 | 2.99 s | 3.98 s | 3.27 s |

(The last column was timed in a later run, beside programs not measured that
took 0.53, 0.57, 0.30 and 3.18 s.) Three things were wrong:

- Each call was weighed at the type's longest list. An entry now says how
  many items each job was given in all, and a call is weighed at the mean.
- Jobs done in a search, or by a library definition for the program, weren't
  counted. crew's smallest key was one, so a hash table, which sorts its keys
  to find it, looked free.
- A Map stored by key type (C358) lost that once it was measured.

A measured run now changes a pick only where another way takes under a
quarter of the steps. With this note's idea of step costs and no such margin,
flock-page's lists turned plain for a difference of 2%. The flock benchmark
with plain lists doesn't end in 200 s, because later passes make columns
of its arrays. The jobs' own costs don't see that. So on these programs a
measured run now picks as well as none, and no better.

**What is left on the table** is mini's 43%. Part of it is the cost of making
short arrays (`arrayOf` and `pushFront` were about 13% of its run in a
profile), which is the array's own code and not the choice.
