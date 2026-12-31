# Lists and Maps grouped by which can meet (I1609, step 1)

Status: 2026-12-31. The analysis is built and changes nothing that is compiled.
Of what it led to, the cost fix is built (I3017), and storing Maps and Sets by
group was measured and isn't.

## The question

The chooser picks one way of storing List for a whole program, and one of Map
for each type of key. Satchel has one small Map that is asked for its smallest
key and one large Map that is only looked up, both with Int keys. The small
one makes both trees, and packing 1 MB takes 10.0 s natively where 1.0 s is
possible with its Lists changed too (GAPS round 31, SA4).

Two values that can never be in the same place could each be stored their own
way, with nothing converted. This step finds those groups in every program,
and says what the present chooser would pick for each.

## What is built

`ters/src/lang/flow-groups.ts` gives every List, Map and Set in a type a hidden
label. Where the checker made two types equal, their labels are made equal. A
definition is read before its callers, and each use of it gets labels of its
own, so two calls of one helper don't join what they are given. A field of a
data type has one label in the whole program. Labels still apart at the end
can't meet, and each group is given its own jobs, those done in searches and
by library definitions included.

`node compiler/gaps/flow-groups.ts [-v] <folder>…` prints a program's groups.
Anything it can't read exactly it joins, which is safe but coarse, and it says
how often: 4 of 1,994 groups, in Tumble and Backwards.

## What it found

- **Four programs lose more than 1.5 times today:** Satchel (4.4x from its
  Lists, then 2.2x from its Maps), Tally (3.9x from its Maps), Mini (1.8x from
  its Lists, measured for C414) and Sheet (1.6x from its Lists).
- **The groups find the split in Satchel:** the Map of earlier places is a hash
  table and the three small ones stay trees.
- **For Maps and Sets the groups are few and mostly right.** Eight programs with
  Maps and five with Sets would change. On those measured, only Satchel and
  Tally have anything to gain.
- **For Lists the groups are right only about what is possible.** 72 programs
  have a group that would change, most of them to plain lists. The costs that
  pick can't tell a short list from a long one, as C414 found. In Machine, Pack
  and Pond, all Lists as plain is 3 to over 75 times slower, so a wrong pick
  for one group could cost far more than the right ones gain.
- **Tally shows a fault in the costs, apart from the groups.** Its Map gets two
  million updates in a loop and is listed once or twice at the end. The hash
  table is reckoned at `2 n log n` for the two listings, and the tree at
  `1 n log n` for all its updates, so the tree wins. But a table can't be listed
  for more keys than were put in it. By groups, the larger of its two Maps
  would be a hash table and the smaller still a tree: about 2x, I reckon, of the 3.9x.

**What it costs:** 10 to 160 ms a compile on the 12 programs timed, 0.3 to 2.4%
of it. `ters check` doesn't choose, so it stays as it was. The limit set for this
step was 5%.

## How this differs from what C414 turned down

C414's note ([COST-MODEL](COST-MODEL-2026-12-27.md)) turned down one optimisation
over the whole program: every value's possible ways, what converting costs where
two meet, all minimised together. This has no conversions and minimises nothing.
It only finds values that never meet, and each group is then picked for by the
chooser as it is. The note said to come back when a program loses more than 1.5
times, and Satchel, Tally and Sheet do.

It also shares the note's limit. Better groups don't make the costs better, and
C414's step 1 (costs with a short and a long length) failed its own test.

It is the same idea as storing a Map by its type of key (C358, `map-groups.ts`),
made finer. `rep-split.ts` and
[REPRESENTATION-PER-VALUE](REPRESENTATION-PER-VALUE-2026-11-05.md) are another
one: they move whole definitions to another way and convert where a list
crosses.

## What I recommend

1. **Fix Tally's cost first.** Listing a hash table outside a loop shouldn't
   outweigh the updates in a loop that filled it. It is a small change to the
   costs, worth 3.9x on Tally.
2. **Then split Maps and Sets by group (step 2).** The rewrite C358 has takes
   groups already. It is worth up to 2.2x on Satchel, once its Lists are
   settled, and little elsewhere today.
3. **Don't split Lists by group on today's costs (step 3).** It has the most to
   gain, and the most to lose. It could start with lists the program itself
   shows to be short.

## What came of it

**The cost is fixed (I3017).** At one order of growth, work in a loop now counts
before work done once. Tally's Maps are both hash tables, and it takes 0.31 s for
1.23 in JavaScript, 0.45 for 0.90 natively and 0.48 for 1.56 in WebAssembly.
Trek's Map changes too, at the same speed. No other program's choice changes.
The tables below are from before it.

**Maps and Sets aren't stored by group.** It had to make Satchel 1.5 times faster
to be built. All of its Maps as hash tables, which is about the most groups could
give, with its Lists as they are chosen now, packing 1 MB, least of 2:

| | text: native | JS | WASM | mixed: native | JS | WASM |
|---|---|---|---|---|---|---|
| as chosen | 1.74 s | 2.99 s | 4.22 s | 9.8 s | 14.2 s | 18.8 s |
| Maps as hash tables | 1.55 s | 2.58 s | 3.54 s | 8.4 s | 11.3 s | 15.0 s |
| Lists as written | 0.73 s | 1.70 s | 2.61 s | 2.3 s | 4.8 s | 6.3 s |
| both | 0.54 s | 1.31 s | 1.99 s | 1.1 s | 2.3 s | 3.0 s |

That is 1.12 to 1.25 times. The Maps matter once the Lists are settled, and what
settles them today is a measured run (`ters decisions --measure`), which picks
arrays and hash tables: mixed then takes 0.97 s natively and 2.65 s in
JavaScript (GAPS round 31, SA4). Come back to it when a program loses 1.5 times to its
Maps alone.

## Prior art

Finding which values share a label by unifying hidden labels in types, with a
definition's labels made anew at each use, is region inference (Tofte and
Talpin, "Implementation of the typed call-by-value λ-calculus using a stack of
regions", POPL 1994). Here the label stands for a way of storing in place of a
region. SETL chose a representation for each variable (Schonberg, Schwartz and
Sharir, 1981).

## The programs

What each group would choose by its own jobs, for compiled JavaScript. "Any"
means every way costs the same. A measured gain is for the whole type held
that way, not group by group: the fastest way against the one chosen now, one
core, least of 3 or 4 runs, "none" when within 10%. Satchel's are native, from
GAPS round 31. Those marked C414 are from that note. An empty one wasn't
measured. Greenhouse, its page and Swarm-pool also have a Map as written, but
it is a pool's, which is stored its own way.

### Map

8 of 27 programs have a group that would be stored otherwise.

| program | what its groups would choose | now | measured gain |
|---|---|---|---|
| machine | 1 hash table, 1 tree | hash table | none |
| notebook | 3 hash table, 5 tree | hash table | none |
| pack | 2 hash table, 2 tree | tree | none |
| plotter | 2 hash table, 1 tree | hash table | none |
| pond-page | 2 hash table, 1 tree | hash table |  |
| pond | 2 hash table, 1 tree | hash table | none: a tree takes 1.8x as long |
| satchel | 4 hash table, 3 tree | tree | 2.2x natively on mixed, as hash tables, with plain Lists |
| tally | 1 hash table, 1 tree | tree | 3.9x, both as hash tables |

The others would be as they are now: agent, bazaar, crew-page, crew, depot, hail, herd, marks, mini, quorum, rebuild, rota, routes, scan, shapes-page, sheet, swarm, tally-by-key, trek.

### Set

5 of 21 programs have a group that would be stored otherwise.

| program | what its groups would choose | now | measured gain |
|---|---|---|---|
| chomsky | 12 tree, 1 sorted list | sorted list |  |
| quorum | 1 tree, 1 sorted list | sorted list |  |
| rebuild | 1 hash table, 1 tree | hash table | none |
| scan | 8 hash table, 3 tree | sorted list |  |
| sheet | 2 hash table, 5 tree | tree | none |

The others would be as they are now: board, crew-page, crew, flock-frame-page, flock-page, glider-page, glider, greenhouse-page, greenhouse, machine, marks, moths-page, notebook, pond-page, rota, routes.

### List

72 of 115 programs have a group that would be stored otherwise.

| program | what its groups would choose | now | measured gain |
|---|---|---|---|
| agent | 24 plain, 11 arrays, 1 trees, 7 any | plain and arrays |  |
| area | 5 plain, 1 arrays | plain |  |
| bazaar | 15 plain, 9 arrays, 2 trees, 2 any | plain |  |
| board | 7 plain, 3 arrays, 1 trees, 5 any | arrays |  |
| break-page | 1 plain, 9 arrays, 1 trees, 7 any | arrays |  |
| break | 4 plain, 10 arrays, 8 any | arrays |  |
| buffer | 1 arrays, 4 trees, 1 any | trees |  |
| calculus-page | 1 plain, 3 arrays, 1 trees, 2 any | trees |  |
| chomsky | 10 plain, 15 arrays, 2 trees, 26 any | plain |  |
| clinic-page | 7 plain, 7 arrays, 1 trees, 3 any | plain and arrays |  |
| clinic | 14 plain, 12 arrays, 3 any | arrays | 1.2x, as plain (C414) |
| compass | 22 plain, 3 arrays, 2 trees | plain and arrays |  |
| constructions | 24 plain, 3 arrays, 1 trees, 2 any | plain and arrays |  |
| converter | 3 plain, 1 trees | trees |  |
| countdown-page | 7 plain, 4 arrays, 1 trees | plain and arrays |  |
| crew-page | 11 plain, 4 arrays, 1 trees, 13 any | plain and arrays |  |
| crew | 14 plain, 2 arrays, 14 any | arrays | 1.2x at 1000 tasks, as plain (C414); none at 3000 |
| depot | 18 plain, 7 arrays, 3 any | arrays | none: plain takes 2.3x as long |
| dice | 9 plain, 1 trees | plain |  |
| distances | 4 plain, 5 arrays | arrays |  |
| divisors | 1 plain, 1 arrays, 1 any | arrays |  |
| fit | 2 plain, 4 arrays, 1 any | arrays |  |
| flock-page | 4 plain, 2 trees, 2 any | plain and arrays |  |
| flock | 4 plain, 2 arrays, 1 any | arrays |  |
| folders | 14 plain, 10 arrays, 1 trees, 3 any | plain |  |
| frets | 7 plain, 7 arrays, 2 trees, 6 any | plain and trees |  |
| glider | 3 plain, 2 arrays, 4 any | arrays |  |
| greenhouse-page | 32 plain, 7 arrays, 2 trees, 3 any | plain |  |
| greenhouse | 27 plain, 7 arrays, 3 any | arrays |  |
| hail | 2 plain, 7 arrays, 6 any | arrays |  |
| herd | 2 plain, 1 arrays | arrays |  |
| impact | 13 plain, 2 arrays, 1 trees, 3 any | plain and trees |  |
| langford | 1 plain, 1 arrays, 1 any | arrays |  |
| larder | 12 plain, 12 arrays, 5 any | plain |  |
| ledger | 7 plain, 1 arrays, 3 any | plain |  |
| lockstep | 6 plain, 1 trees, 2 any | plain |  |
| looper | 8 plain, 13 arrays, 3 trees, 9 any | plain and arrays |  |
| machine | 58 plain, 10 arrays, 1 trees, 3 any | plain and arrays | none: plain takes over 75x as long |
| markov-page | 1 plain, 3 arrays, 1 trees, 2 any | plain and arrays |  |
| markov | 1 plain, 3 arrays | arrays |  |
| marks | 25 plain, 9 arrays, 6 any | arrays |  |
| metronome | 2 plain, 3 arrays, 2 trees, 3 any | plain and arrays |  |
| mini | 13 plain, 6 arrays, 2 any | arrays | 1.8x, as plain (C414) |
| mnist-page | 7 plain, 19 arrays, 2 trees, 25 any | plain and arrays |  |
| moths-page | 3 plain, 3 arrays, 1 trees, 3 any | plain and arrays |  |
| moths | 5 plain, 4 arrays, 1 any | arrays |  |
| nicomachus | 1 plain, 1 arrays, 1 any | arrays |  |
| pack | 4 plain, 8 arrays, 2 any | arrays | none: plain takes over 25x as long |
| pig | 2 plain, 3 trees, 1 any | plain |  |
| plotter | 20 plain, 7 arrays, 7 any | arrays | up to 1.3x, as plain (C414); none at 256x32 |
| pond-page | 10 plain, 4 arrays, 1 trees, 4 any | plain and arrays |  |
| pond | 13 plain, 5 arrays, 5 any | arrays | none: plain takes over 3x as long |
| queens-first | 1 plain, 1 arrays, 1 any | arrays |  |
| queens-page | 1 plain, 4 arrays, 1 trees, 1 any | plain |  |
| queens-turned | 1 plain, 1 arrays, 1 any | arrays |  |
| quorum | 16 plain, 8 arrays, 1 trees, 1 any | plain |  |
| rebuild | 8 plain, 12 arrays, 4 any | plain |  |
| rota | 10 plain, 12 arrays, 3 any | plain |  |
| satchel | 23 plain, 17 arrays, 2 trees, 10 any | trees | 4.4x natively on mixed, as plain |
| scan | 28 plain, 20 arrays, 14 trees, 5 any | plain |  |
| sheet | 14 plain, 1 arrays, 1 trees, 5 any | trees | 1.6x, as plain |
| spacetime | 15 plain, 1 arrays, 1 trees, 2 any | plain and arrays |  |
| strings | 15 plain, 14 arrays, 2 trees, 5 any | plain and arrays |  |
| strum-tuner | 8 plain, 10 arrays, 1 trees, 8 any | plain and arrays |  |
| swarm-pool | 2 plain, 5 arrays | arrays |  |
| swarm | 1 plain, 1 arrays | arrays |  |
| tally | 1 plain, 2 arrays, 2 any | arrays | none: plain takes 1.5x as long |
| trek | 13 plain, 6 arrays, 4 any | arrays |  |
| trits | 9 plain, 1 arrays, 4 any | arrays |  |
| tumble | 25 plain, 1 arrays, 2 trees, 1 any | plain |  |
| tuner | 8 plain, 8 arrays, 2 trees, 7 any | plain and arrays |  |
| wav-file | 2 plain, 2 arrays, 4 any | arrays |  |

The others would be as they are now: algebra, arm, backwards, bounce, calc, calculus, chapters, collatz, conjugate-page, conjugate, countdown, drift, fibonacci, fingerprint, flock-frame-page, generic, glider-page, housefit, household, lights-page, lockstep-text, mandelbrot-page, mandelbrot-rows, mnist, notebook, numbers, pedal, physics, queens-count, queens, rain-page, rain, relations, routes, shapes-page, sort, sparks, tally-by-key, turtle, typeset, waiting, wavetable, wc.

