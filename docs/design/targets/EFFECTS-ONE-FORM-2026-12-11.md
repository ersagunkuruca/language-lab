# Effects lowered once, for every target (design note, 2026-12-11)

Asked by Ersagun on 12-11 ("design note + stop stress probing"). This is a
report. Nothing here is built yet, and nothing should be until he has read it.

## Why

Of the 74 backend rows from 12-08 to 12-11, 53 were about effects or
concurrency, and 40 of those were on WebAssembly. The rows are rarely about
what an effect means. Nearly always, one target's own way of running effects
met a combination the other targets already handled: a handler around a
search, state inside a first, a first inside an all, a wait inside a race.
Each fix teaches one mechanism one more case.

The earlier designs (PROGRAM-EFFECTS-2026-11-03.md and
SEVERAL-ANSWER-FUNCTIONS-2026-11-03.md) aimed at "one mechanism on all three
targets". The core IR got there for pure code and for several answers, but
not for effects. Today there are four.

## What runs effects today

| | Evaluator (run.ts) | JavaScript (core-js, core-rt) | C (c.ts, c-rt) | WebAssembly (wasm.ts, wasm-rt) |
|---|---|---|---|---|
| A handler whose cases answer in place | an interpreter frame | fused into the code (handlers.ts) where it can be; else a handler stack in the runtime (`handleOps:`, `perform:`) | fused; else the runtime's stack | fused; else a frame stack in the runtime, about 20 operations (`hpush`, `hpop`, `htake`, `hgive`, `hcut`, `hlift`, `hland`, `hcatch`, …) |
| A case that takes the rest | rests made from the interpreter's continuation, each run once (`restOf`) | continuation passing (`several_`) and `handleK:` | each handled body on a fiber of its own (ucontext, or a stand-in on Android and iOS) | continuation passing (`passing`) and the frame stack, plus `catching` for an abort inside a rest |
| Deep recursion in those | the interpreter's own stack | a second "heap copy" of each function as a generator, driven by a trampoline (`R.drive`) | the fiber's stack | the engine's stack |
| together, race, wait, await | the evaluator's scheduler | core-rt's scheduler, and workers (branches-rt.ts) for pure branches | fibers (`fbranches`, `fready`, `fibers.park`), and threads (`par:`) for pure branches | frames on the handler stack (`branching`, C412) |
| simulated | a world value | a world value | `sim.fibers` | a frame on the handler stack (`simulating`, C413) |
| State | the prelude's handler | fused or the runtime stack; a cell inside searches (I583b) | fibers; refused inside searches | the frame stack; a cell inside searches (I583b, I828) |
| Searches (first, all, count) | the interpreter's choice points | continuation passing; workers split the first choice | continuation passing; threads split it (`lab_par_search_N`) | continuation passing |

scalar.ts chooses among these with flags (`host` for JavaScript; `handlers`,
`passing` and `threads` for C and WebAssembly; `fibers` is derived from
them). It has about 120 branches on those flags. Of its 14 "not lowered
yet" refusals, 11 are about effects meeting searches or waits, and each
holds on some targets but not others.

Each target's way is reasonable on its own. The trouble is that every pair
of features has to be worked out four times, and every pair of mechanisms
can disagree. I829 (a first inside an all splitting it four ways) and the
I509 card (one state through all paths, or one per path) are both examples.

## The proposal: one rewrite before the targets

Lower effects once, in a new pass between the checker and scalar.ts, into
code that has no effects left. Every target then prints only what it already
prints well: closures, calls, mutable cells, records and loops. The pass
would replace `handleOps`, `stateCell`, the fiber and frame-stack paths and
most of `cps`. Its pieces are all known techniques:

1. **Handlers as values (evidence passing).** A handler becomes a record of
   its cases as closures. A function whose row has an effect takes that
   record as one more input, and a perform is a call of the right case.
   Handlers whose every case answers in place (pig's `written into`, State,
   Random, Settings) need nothing more, and stay direct calls with no
   continuation. Fusion stays as the fast path in front of this. This is
   Xie and Leijen's generalized evidence passing (ICFP 2021), as Koka
   compiles it.
2. **Continuations only where a case takes the rest.** The performers of
   such an effect, and what calls them, are put in continuation passing
   style, and the case is handed the rest as a closure (selective CPS, as
   Effekt does). Searches already work this way (`several`). The difference
   is that the search becomes one more handler of Choice in the same pass,
   with a success and a failure continuation, instead of a separate path.
   A first inside an all is then just two nested handlers, with nothing
   global between them.
3. **State and other per-path effects follow from the order of handlers.**
   With handlers as values, "with state inside a search" and "a search
   inside with state" are two orders of the same two handlers. Each order
   has one meaning, the one the prelude's handlers give, and every target
   gets it from the same rewrite. That settles I583c and the I509 card
   rather than adding one more case per target. The semantics still need
   Ersagun's answer on the I509 card. The rewrite only makes every target
   agree with whichever answer he picks.
4. **One scheduler, written once.** together, race, wait, await and
   simulated become one scheduler over continuations: a queue of ready
   rests and a list of timers, in core IR code. The world supplies only
   `now`, a sleep until a time, and polling the host's answers. simulated is
   the same scheduler with a clock of its own. Fibers, the wasm frame stack
   and core-rt's scheduler go. Threads and workers stay, but only as a
   speed-up for pure pieces (a map, a search's first choice, a pure
   together), which is where they are used now.
5. **Abort stays native.** Every target already has a cheap escape
   (exceptions in JavaScript, setjmp in C, the `handle` node in
   WebAssembly), and an abort never resumes. It is the one effect that
   doesn't need the rewrite.

What the targets then need is small and shared: closures, records, cells,
and calls in tail position that don't grow the stack.

## Costs and risks

- **Tail calls** (measured below). Continuation passing needs calls in tail position not to
  grow the stack. WebAssembly has `return_call`, and wasm.ts already uses
  it. C has no guarantee: clang's `musttail` works, and GCC added it in 15.
  Elsewhere it needs a trampoline at each continuation call. JavaScript has
  no tail calls at all. The heap copies and `R.drive` already trampoline
  there, and would become the one way instead of the second one. Measure
  this first: a trampoline on every rest could cost JavaScript real speed
  in tumble-like code.
- **Speed where effects are hot.** Fibers in C are fast for deep handlers.
  Evidence passing is as fast as fusion for tail-resumptive cases (Koka's
  numbers agree). CPS costs a closure for each rest. The plan keeps fusion
  and evidence as the fast paths, and CPS only where a case takes the rest,
  but this needs measuring on the examples that use effects (tumble, pig,
  the ones with together and race) before any target's own path is retired.
- **Size of the change.** It is large, comparable to the core IR redesign
  of 11-17. It can't land as one PR. Each step must leave every target
  working, so the old paths stay until the new one covers what they cover.
- **The evaluator.** It stays the reference, and is the one place the
  meaning is written. The rewrite is checked against it on the examples,
  the probe sets and the random fuzz, as the targets are now. Running the
  evaluator itself on the rewritten form is possible later, but is not part
  of this plan.

## Measured (12-11, JavaScript's tail calls)

Measured only. Nothing in how effects lower changed.

**The ways of passing the rest, side by side** (compiler/gaps/bench-tail-calls.mjs,
Node 22, 10 million performs, two runs):

| | State (get, then put) | Emit (a case that takes the rest and calls it once) |
|---|---|---|
| direct: a case called in place (evidence passing) | 8–9 ns a perform | 6 ns |
| continuation passing with a trampoline | 48–52 ns | 30–48 ns |
| a generator resumed by a driver (today's heap copies) | 41–44 ns | 16–25 ns |
| continuation passing with plain calls | out of stack after about 2,800 rests | the same |

So where a case answers in place (State, Random, Settings, most handlers),
evidence passing costs what a call costs. Where a case takes the rest, a
trampoline costs about 5–8 times a direct call per perform, close to the
generators JavaScript already uses for deep code. Plain calls can't be
used at all: JavaScript's stack holds a few thousand rests.

**What the targets do today**, as Ters programs (one handler around a
recursive loop):

| | evaluator | JavaScript | C | WebAssembly (WASI) |
|---|---|---|---|---|
| `with state`, a million get-and-puts | 7.4 s | 1.7 s | 0.17 s | 0.34 s |
| a handler that takes the rest (`tell(x) with rest → rest(unit)`), a million tells | 4.6 s | stack overflow | 0.09 s | stack overflow |
| the same, a thousand tells | | stack overflow | | fine |
| the same, ten thousand tells | | | | stack overflow |

(Times include starting the program, about 0.03 s for Node.)

Two findings from this:

- **Today's JavaScript already pays more than the proposal would.** Its
  State loop costs about 1.7 µs a perform, against 0.05 µs for a
  trampoline in the bench. The proposal is unlikely to make effect-heavy
  JavaScript slower. The measurement points the other way.
- **Today's JavaScript and WASI run out of stack on a plain generator
  shape.** A handler whose case calls the rest overflows within a
  thousand performs in JavaScript, and within ten thousand in WASI. The
  evaluator and C (fibers) run a million. This is a basic shape, not a
  stress combination: one effect, one handler, a loop. Step 3 (cases that
  take the rest, with a trampoline) is what fixes it on both targets.
  Fixing it inside today's continuation passing would add one more
  target-specific path, so it is left for that step and recorded as I833.

## Steps, if Ersagun agrees

1. **The pass, for handlers that answer in place.** It is evidence passing
   only, on all three targets. It retires `handleOps:` and the runtime
   handler stacks for that shape. Test it on the examples and the effect
   tests. It is the smallest step, and it shows the shape on every target
   at once.
2. **Searches as handlers of Choice in the pass.** The current `several`
   machinery moves into it. Measure each step on the search-heavy examples
   (queens-count, divisors, collatz).
3. **Cases that take the rest.** Selective CPS in the pass, with the
   trampoline question settled by measurement first. This retires the C
   fibers for handlers and wasm's frame stack. State inside searches then
   follows from the I509 answer.
4. **The scheduler.** together, race, wait, await and simulated in one
   place. This retires `fbranches`, `branching`, `simulating` and core-rt's
   scheduler.
5. **Delete.** Remove each target's own path once nothing reaches it, with
   the flags in scalar.ts that chose it.

Until step 1 lands, no stress combinations of effects get probed. A target
bug in effects is fixed only when an example, a bigger-program round or the
random fuzz hits it. Otherwise the program gets one clear refusal.

## Step 1 done, step 2 begun (12-12)

Step 1 landed as I834 (#4289, after a revert of #4280 for simulated on
WebAssembly), then I835 to I837 (#4295, #4301, #4304). Every handler in the
examples whose cases answer in place is passed as a value on all three
targets. Across the whole compiler suite, the old handler stacks are now
reached only by handlers around a search (all, first), by `seeded`, and by
tests that call the backend directly. The stacks stay until searches move
into the pass.

Search-heavy examples before step 2 (compiler/gaps/bench-searches.ts,
fastest of 3, wall time including node's start-up of about 18 ms):

| example | JavaScript | WebAssembly | native |
| --- | --- | --- | --- |
| queens-count | 127 ms | 52 ms | 9 ms |
| queens-first | 31 ms | 20 ms | 2 ms |
| divisors | 103 ms | 75 ms | 24 ms |
| collatz | 284 ms | 179 ms | 39 ms |

Step 2's plan, one small PR each:

- **2a.** These numbers, and the bench.
- **2b.** Choice passed as a value too. A function on a search's path takes
  one more input, where its answers go: a function from an answer to
  "stop", which returns "stop" itself. `one of(xs)` calls it for each item
  until one says stop, `fail()` gives "go on", and `all`, `count`, `first`
  and `optional` give the path the one that collects, counts or stops at
  the first. That is the shape scalar.ts's `several` functions already
  have (a continuation, an i32 back), written once in the pass instead of
  per target. Only paths whose other effects answer in place, to begin
  with. Each target needs a cell for what the search collects, which it
  already has.
- **2c.** Handlers around a search are passed as values then too: the
  path is plain code, so a case that acts (I821's put state) is called
  where it was performed.
- **2d.** The `several` lowering is refused for the shapes the pass covers,
  then removed once nothing reaches it. What it still covers (searches
  whose paths wait or take the rest) moves with step 3.

Each PR is measured against the table above.

Where it stands (12-12): 2b landed as compiler/src/searches.ts (#4317,
I839). It runs before step 1's pass, so 2c came with it: a handler around
all, count or first is passed as a value, and I821's put state runs
where it was performed. With it on, the whole compiler suite passed
(1021 tests) and the table above is unchanged, because every example
there is left to the targets: queens has a fold on its path, and
divisors and collatz are pure. Pure searches stay with the targets on
purpose. Transforming them lost the native thread search (divisors 25 →
32 ms, collatz 41 → 85 ms). So the pass is on by default (I840,
TERS_NO_SEARCHES turns it off). What it leaves, the whole program as
written when one search is: paths that wait or perform later effects,
folds, relations and handlers on a path, and builtins given choosing
functions.

Census (12-12, whole compiler suite, I841): of about 5,350 searches
lowered, 4,846 are pure (left to the targets on purpose), 25 are taken,
and 460 are left because of their paths. The reasons are a relation on
the path (247), a match with `otherwise` (143), and effects answered
later: Cells 43, State 22, Await 5. A search the pass can't take now
leaves only itself, not the whole program. So 2d's removal of the
targets' search path waits: it still runs every left search. The next
steps widen what is taken, starting with `otherwise` matches and then
relations.

## Step 3 begun (12-12)

What landed, all in evidence.ts's `tailAnswered`, run before step 1's
pass:

- **I833** (#4354): a case that ends by calling the rest, and does nothing
  else, answers in place. `tell(x) with rest → rest(unit)` is
  `tell(x) → unit`. A million tells now run in 0.05 s on JavaScript and
  WASI, where they used to run out of stack.
- **3a** (#4357, I843): the case may perform before calling the rest. Its
  performs go to the handlers outside, as they did. The library's own
  later cases keep I833's rule. together's `start branch` answers
  `start timer` that way, and taking it in place made together loops on
  JavaScript hold memory each round (I815's test caught it).
- **3b** (#4358, I844): the case may end calling the rest on every way of
  an if or a match.

This is the tail-resumptive case, Koka's `fun` beside its `ctl`, and most
handlers written in practice are of that shape.

What is left for step 3 proper, the cases that keep the rest or call it
not last. In the examples there are two, both in tumble's `animate`:
`std.list.cons(step(moment, board), rest(board))` (a generator collecting
its frames) and `waiting(moment, board, rest)` (the rest stored). In the
compiler suite they are the effect tests written for them (Gen, Give with
state, together's own branches). For those, each target still uses its own
mechanism: JavaScript's heap copies, C's fibers and WebAssembly's frame
stack. Every one of them works today. Replacing them with one selective
CPS in the pass would unify the three, not make any program run that
doesn't now. Its risk is speed, measured on 12-11: a trampolined rest costs
30 to 50 ns against 6 to 9 for a direct call.

Plan, each a small PR measured against today:

- **3c.** A census of the rests kept in the compiler suite (how many
  performs, which targets' paths), as was done for searches.
- **3d.** Selective CPS in the pass for one shape first: a later effect
  whose cases call the rest once but not last (tumble's generator). The
  performer and its callers are put in continuation passing style, with a
  trampoline on JavaScript, and the target paths are refused for that
  shape only once the pass covers it on all three.
- **3e.** Stored rests (a rest kept in data and resumed later), which is
  together's own shape, with step 4's scheduler.

## Step 4 measured (12-13)

The census of step 3 (whole compiler suite) found that the rests still
kept are mostly the library's: `start timer` in together's branches (444
compiles), with state's get and put (432), and channels' send and receive
(386). In programs, only test effects and tumble's `animate` keep one. So
step 4 (the scheduler) comes before 3d, and 3d's selective CPS is built
as the first piece of it, for together's shape.

Today together, race and simulated are lowered three ways. On JavaScript,
scalar.ts `branching` sends them to core-rt's scheduler over heap copies.
On C, `fbranches:` runs them on fibers. On WebAssembly, the same
`branching` path uses the frame stack, with `simulating` for simulated's
world. A pure together goes to threads or runs in place (`together.pure`,
`pureTogethers`). The prelude's own `together`, `start branch` and
`settle`, which the evaluator runs, are not what any target runs.

Before step 4 (compiler/gaps/bench-together.ts, fastest of 3, wall time
including node's start-up of about 20 ms; all four ways print the same,
and the evaluator agrees on the small ones):

| program | JavaScript | WebAssembly | native |
| --- | --- | --- | --- |
| together loop (20,000 rounds of a timer branch and a plain one) | 346 ms | 37 ms | 13 ms |
| race loop (20,000 rounds) | 265 ms | 34 ms | 11 ms |
| simulated, 200 branches each on one timer | 46 ms | 26 ms | 7 ms |
| simulated, 1,000 branches each on one timer | 109–122 ms | 45–55 ms | 31 ms |
| simulated, 100 clients × 20 timers | 119 ms | 31 ms | 13 ms |
| simulated, 400 clients × 20 timers | 841 ms | 84 ms | 116 ms |

Two things stand out. JavaScript pays about 15 µs a round in a loop of
small togethers, ten times WebAssembly. And going from 100 to 400 clients
costs 7 times as much on JavaScript and 9 times as much natively, so each
await there weighs every parked branch: it is quadratic, the cost I752
found in the prelude's settle. WebAssembly grows about linearly.

Step 4's plan, one small PR each, measured against this table:

- **4a.** These numbers, and the bench.
- **4b.** Rests kept in data, in the pass (3d and 3e together). A later
  effect whose case stores the rest, as `start branch` does with
  `parked(ticket, rest)`, has its performers and their callers put in
  continuation passing style, as searches.ts does for a search's path,
  with a trampoline on JavaScript. Behind a switch, tested on the effect
  tests, with the targets' own paths still the default.
- **4c.** The prelude's together, race and simulated compiled through 4b,
  with the parked branches kept by time (I752's idea, done once here
  rather than in each target). Each target's path is refused for a shape
  only once 4c matches it on all three and the table doesn't get worse.
- **4d.** Remove `fbranches`, `branching`, `simulating` and core-rt's
  scheduler once nothing reaches them.

4b first part (I845): compiler/src/rests.ts, behind `TERS_RESTS`, takes
the program's own effects (the library's, together's among them, are
4c). A handler's cases become functions given the rest; the code it
handles takes where its answer goes, the handler's finish; a function
whose row has the effect, or a definition sharing its row variable with
a function it is given (`for each`, `map`), is copied to take the cases
and that. An effect any of whose handlers or performs it can't take is
left whole to the targets. With the switch on the compiler suite passed
(1,034 of 1,037, the rest skipped or fixed: a case not naming the rest
answers at once). Nested handlers of one effect, which gave 30 for 1060
on WASI's handler stack, are right through it; a ten thousand deep
`item + rest(unit)` now runs on compiled JavaScript (it overflowed) and
still overflows WASI. No trampoline yet: the rests so far are called
from where the case is, not from a loop.

## Step 4c on the lowered code (12-13)

4c as first planned, compiling the library's together, race and
simulated through rests.ts, can't be checked again: `await(ticket:
Ticket a) returns a` has a type variable of its own, so its case, handed
around as a value, would need a type the checker has no way to give (one
for every `a`). The library's `Branch` also names Await in a written
type. Ersagun chose (12-13, card) to do the rewrite on the lowered code
instead, where types are representations and aren't checked again.

Looking there, most of it is written already. scalar.ts lowers together,
race and simulated for WebAssembly in continuation-passing style
(`branching`, `simulating`: `branches`, `simBranches`, `branchAwait`,
C412/C413): the scheduler is lowered code, not the target's. A target
gives only a handler stack, about twenty small runtime functions by name
(`hpush`, `hhas`, `hcut`, `hcaught`, `hfrom`, `hon` and the rest, wasm.ts
`STACK`). That is why WebAssembly grows linearly in the 4a table. The
other two don't take that path:

- compiled JavaScript (`host`) runs the library's together and simulated,
  its handlers through core-rt's;
- C runs each branch on a fiber (`fbranches:`, C44), its own handlers on
  fibers too (C44b), and `branching` needs no fibers.

So 4c is making JavaScript and C take WebAssembly's path, one at a time,
behind `TERS_ONE_SCHEDULER`, each checked against the together, race and
simulated tests and the 4a table:

- **4c1.** JavaScript: core-rt gets the stack functions it lacks (it has
  `hpush`, `hpop`, `hgive`, `hrest`, `handled`), with wasm.ts's meaning;
  `branching` and `simulating` on for `host`. Tried by hand: with them on,
  the first run stops at `hhas` missing, as expected.
- **4c2.** C: its own handlers by continuation passing (`passing`), as
  JavaScript's and WebAssembly's are, not fibers; c.ts prints what that
  lowering makes (continuations as closures, the stack functions in
  c-rt.ts). The largest piece.
- **4c3.** The switch on by default for each target once its full suite
  passes and its row of the table is no worse.
- **4d.** Then remove `fbranches`, C's fibers, and compiled JavaScript's
  use of the library's scheduler.

rests.ts (4b) stays as it is: it takes a program's own effects before
lowering where it can, and it is checked again.

### 4c1 and 4c2 done (12-13)

Both behind `TERS_ONE_SCHEDULER`: compiled JavaScript (I848, #4370)
and native C (I849, #4371) run together, race and simulated on
WebAssembly's lowering. A program it refuses (a search that awaits)
keeps the target's own scheduler. The shared simulated together now
picks the next branch over its slots in place (on by default, so
WebAssembly gained too). bench-together, ms, with the switch:

| program | JavaScript | WebAssembly | native (fibers) |
|---|---|---|---|
| together loop 20k | 338 -> 116 | 37 | 12-14 (12) |
| race loop 20k | 245 -> 109 | 34-40 | 11-13 (11) |
| timers 1000 | 112 -> 65-70 | 50 | 17-24 (15) |
| rounds 400x20 | 418 -> 84 | 92 -> 58 | 45 (20) |

What 4c3 still needs:

- **JavaScript on pages.** A page's world wait doesn't block: it stops
  the run (Pending) and the page resumes it later. JavaScript's own
  scheduler resumes through core-rt's `paused`; the shared one sleeps
  with `world.sleep`/`fpark`, which has no rest to resume. Since a
  branch's rest is already a closure there, the sleep can hand the
  world that rest (sleep then go on), as WebAssembly's lowering of a
  page wait would. Until then the default can only change for
  programs run as commands.
- **Native rounds.** 45 ms against the fibers' 20: each step walks the
  slots as a list, and C counts every cell it reads on a shared list
  (a dup and a drop each). An array of slots, or reading the list
  without counting (borrowed), would close it.
- **A search that awaits** inside a branch (C and WebAssembly refuse it).

### 4d done (12-15)

- Compiled JavaScript's fallback to the library's scheduler is gone (I855, #4385).
- Background fetches now wait on the shared scheduler (I854, #4384).
- A search whose paths wait gets one refusal on every target (I855). Ersagun chose this.
- The rests pass is on by default (I856, #4386).
- C passes handlers the rest, as WebAssembly does (I857, #4397, and I858, #4404). This covers `with state`, handlers that keep the rest as a value, together, race, simulated and the first ready of some tickets.
- The printer's code for those fibers (`fhandle`, `fperform`, `fbranches`, `fready`, `fibers.park`, `sim`) was removed in I859.

With state on C got faster: 3 million puts take 0.40 s instead of 0.47-0.69 s on fibers. crew is within noise.

The table rows above that name fibers describe how it was before. C's fibers now serve only a native page's asks (permission, file dialogs), which park the whole event handler until the person answers.

## What Ersagun decides

- Whether to start step 1.
- The I509 card: one state per search path, or one through all of them.
  The rewrite carries out either answer, but needs one.
- How much speed loss in effect-heavy JavaScript to accept for one
  mechanism, if the trampoline measurement shows any. The recommendation
  is to measure first and decide on the numbers.

Prior art: Xie and Leijen, "Generalized evidence passing for effect
handlers" (ICFP 2021), and Koka's compiler; Brachthäuser, Schuster and
Ostermann's Effekt and its selective CPS; Hillerström and Lindley's CPS
translation of handlers; the two-continuation search of Prolog compilers
(BinProlog, Mercury); the existing designs PROGRAM-EFFECTS-2026-11-03.md,
SEVERAL-ANSWER-FUNCTIONS-2026-11-03.md and ANSWERED-LATER.md.
