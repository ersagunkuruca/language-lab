# Backlog

Every open item from every source (Ersagun's asks, reviews, QA passes,
bigger-program rounds, design notes), in one place. Finished items are in
[DONE.md](docs/process/DONE.md). How items are picked and run is in
[WORKFLOW.md](docs/process/WORKFLOW.md); every doc is listed in [the docs index](docs/README.md).

Each lane's items are grouped by theme. Within a lane, priority (P1 first)
decides what's next, and "Next up" below names it in a line: what's next,
never what's done (that goes to DONE.md).

**Priority:** P0 broken now · P1 blocks the current step or Ersagun asked ·
P2 next steps · P3 nice to have. Within a priority: bugs, then removing a
special case, then what lets programs be written in the editor, then
language, then more targets or speed (WORKFLOW.md "Priority").
Rows once held back as later goals are open again (Ersagun 2026-11-09):
a lane takes them when bugs and goal rows are in hand.
Focus since 2026-11-10 14:49 (Ersagun): finish stable references, free lists and multithreading. Done: C61 and C43 closed, and C58, C60 (with C42, C57, C59 and C200) closed 2026-11-12 as waiting for an example (DONE.md); the mobile rows are closed too. As of 2026-11-13 the open rows are the Inbox's, P7, P8 and the gaps the docs refresh found (L246 to L256), C220; new rows come from the recurring reviews, QA passes and bigger programs.
Defaults first (Ersagun 2026-11-10 15:34): "I want the default compiled code to be as close to a C/C++ dev doing data oriented design and cache and memory aware as possible. And then if we need Pools and similar stuff to get a last 10 percent of performance that's OK, but the defaults should be our first target." So rows that change what every program gets (layout as columns, arrays written in place, records changed in place, work on every core) go before ones a program must ask for (a Pool type).
**Size:** S hours · M one PR · L several PRs or a design note first.
**Status:** ▶ running · ⏸ held · blank = waiting.

## Next up

| lane | thread | next, in order |
|---|---|---|
| E Editor | "Editor lane" | QA passes in the page, one fix a PR; typed `/` of two whole numbers exact (Ersagun 2026-12-01) when its row is filed |
| C Compiler and targets | "Compiler lane" | G10 with the Editor lane (its texture contract first) |
| L Language and library | "Language lane" | no open Language row (L266, L266af, L280b parked by Ersagun; L271c done); takes a Compiler perf row with the Compiler lane |
| L Language and library | "Language lane B" | no open row (L251 and L253 done; the lane is not running) |
| L Language and library | "Speed up the interpreter on real programs" | no open row (round 2 stopped 2026-11-23, Ersagun: fix the failed compile instead, E320) |
| G Game | "Work through the Game rows" | the glider (Ersagun 2026-12-11, [GAME-3D](docs/design/GAME-3D-2026-12-11.md)) on Ersagun's feedback; G16e when a program needs it |
| L Language and library | "Build a tuner, metronome and looper app" | L271c |
| T Testing | "Learn from Ephyra for our bug finding" | no open row (T18a-g done 2026-11-27; findings C366 and I387 are rows for their lanes) |

## Inbox

New items land here until the next triage gives them a lane and a priority.

| id | item | source | added |
|---|---|---|---|
| I9040 | High: a version can be in many lineages (content addressing), but publish found a lineage from a version (modules.ts lineageOf, first match). With A: x+1 then x+3 and B: x+2 then x+1, publishing the same again dropped B from the exports, and the log put B's new version under A. Offer and log each lineage by its draft; publish(publish(M, P), P) = publish(M, P). | fourth outside review 12-26 | 2026-12-26 |
| I9041 | High: upgrade follows the lineage each use was taken from, not one found from the version. Same A/B case: upgrade 1 moved B along B's lineage and then along A's in the same run (B(5) = 8, not 6). A program keeps which lineage each reference follows (a table beside names; SHARING.md §2 already says a ref holds its lineage); downgrade and the editor's upgrade (files.ts) read it too. upgrade(upgrade(P, M), M) = upgrade(P, M), tested over edit sequences where lineages meet. | fourth outside review 12-26 | 2026-12-26 |
| I9042 | A module's names are by version, so a version two lineages share has one name, and an upgrade along A's lineage from that version says 'the author renamed B → A' when nobody renamed anything. Read the old name in the lineage being followed. | fourth outside review 12-26 | 2026-12-26 |
| I9043 | The verify message for a module published before a hash correction says to publish it again, but publishing into the same file keeps the old versions and fails the same way. Say to publish to a new module file (-o), which starts a new history; a migrating publish later. | fourth outside review 12-26 | 2026-12-26 |
| I9044 | Editor: the ' to ′ shortcut (typed.ts:4570-4585) rewrites the text before names are resolved, so with `tail′`, `my tail'` and `my tail′` defined, `my tail' + 1` gives 4, not 3: adding an unrelated definition changed what an exact name means. Resolve the exact name first; only an unresolved name tries the keyboard spellings, one match taken, more shown as a choice. Also `Bob's tail'`. | fourth outside review 12-26 | 2026-12-26 |
| I9045 | Plotter: an edge's crossing x = x0 + (x1 - x0)(y - y0)/(y1 - y0) rounds the product to one Fixed step first, so splitting a straight edge at its exact midpoint changes a pixel by 16 levels (215 vs 199; the evaluator, compiled JS and the hand JS alike). Compute it in raw steps at full precision until the division, in the program and plotter.ideal.js; add invariance tests: a split edge, reversed contours under nonzero, a rotated start vertex, an integer translation, a transparent shape added, a contour twice under even-odd. | fourth outside review 12-26 | 2026-12-26 |
| I9046 | Fixed: multiply then divide at full precision, as one library op with its rounding said (the review's mulDiv), for geometry, interpolation and physics. reference.ts and LIBRARY.md with it. | fourth outside review 12-26 | 2026-12-26 |
| I9047 | Representation regret: for each program in compiler/gaps, compile every legal whole-program representation choice (held reps), and record run time and the compiler's predicted cost. Report regret (chosen / best) and the gap from the best to hand-written, apart. The review measured Plotter: plain lists 2.15x faster than the chosen trees at 256/32, arrays between. Input to C414. | fourth outside review 12-26 | 2026-12-26 |
| I9048 | Editor: show what a destructive edit will do before it is done: hovering Remove, Clear or Delete shows the structure after it (hole, child kept, subtree gone), and the selected node, expression and subtree are told apart. Goes with I9023 (a delete removing more than meant). | fourth outside review 12-26 | 2026-12-26 |
| I1600 | Every List in a program gets one representation: plotter's are all `tree of List` (its few positional uses are take/drop in `stored` and item at on words), so 786,816 scanline bytes (512 x 64), edges and crossings built by cons/append/flatten and walked once are balanced trees: 33% of the JS profile, 58% of native's instructions. Choose per list, not per type, as the Bytes split (C188, C192) and Map key types (C358) do; first find which use picks the tree | GAPS round 30 PL1 | 2026-12-24 |
| I1601 | JavaScript Ints past 2^28 are BigInts (int.ts `small`), so every Fixed of a pixel or more (over 2^32 steps) does each + - < and shift on BigInt: 10% of plotter's profile plus much of GC. Keep Ints up to 2^53 as doubles (multiply checks its product), or lower Fixed with a double for its steps and a wide product | GAPS round 30 PL2 | 2026-12-24 |
| I1602 | A Map keyed by a dense range of Ints is a hash table (plotter's canvas Map Int Paint by y*w+x and each row's Map Int Fixed by x: 8%). Where int ranges bound the keys to 0..n and the map is built by put/update at and read by value at/entries of, keep it as an array with a mark per key | GAPS round 30 PL3 | 2026-12-24 |
| I1603 | Fixed has no Rounding: `whole part` and `floor` refuse a Fixed (written as shifted down(x.steps, 32)) | GAPS round 30 PL5a | 2026-12-24 |
| I1604 | A Fixed can't be written as a literal: a sixteenth is fixed(268435456). Read a literal where a Fixed is needed as the Fixed at or below it, rounded once, as Float32 literals are | GAPS round 30 PL5b | 2026-12-24 |
| I1605 | Refusals blame another overload: `whole part` of a Fixed product said "multiply needs Float64 or Int or Float32 or Algebraic or Rational here, got Fixed"; a constant mapping a counting-down function over range(256) said "map needs (Float64) -> a" beside the Diverge reason | GAPS round 30 PL5c | 2026-12-24 |
| I9036 | One way to lower an effect handler (SIMPLIFY-2026-12-23 §1): count which examples reach scalar.ts handleOps or C's fibers after the rests pass, then take native page asks for a permission or a file (c.ts:1964, the only user of fibers) through the shared scheduler and remove the fibers (c-rt.ts:1481-1636). Evidence: offer-file.test.ts, rests-pass.test.ts. | simplification pass 12-23 | 2026-12-23 |
| I9037 | Helpers written word for word in several passes (SIMPLIFY-2026-12-23 §3): SExpr size x4, reads x3, calls, typeAt, isLocal, found, op/iff/let_ in solved.ts and torn.ts, isObj. One copy each, in the module of its type. | simplification pass 12-23 | 2026-12-23 |
| I9038 | Exports nothing uses (SIMPLIFY-2026-12-23 §4): three "for a test" counters in branches-rt.ts no test reads, NO_DRAFTS, isPredicate, tupleSize, TEST_HANDLES, nodeCount; and the TERS_ONE_SCHEDULER that one-scheduler-page.test.ts sets and nothing reads. | simplification pass 12-23 | 2026-12-23 |
| I9039 | Low: remove the off switches of passes that have been the default for two weeks with no revert (SIMPLIFY-2026-12-23 §5): TERS_NO_RESTS, _SEARCHES, _EVIDENCE, _FLAT_MAPS, _LIST_SETS, _ZIPPED_MAPS, _CARRIED_FOLDS. Keep the _DEBUG ones. | simplification pass 12-23 | 2026-12-23 |
| I9032 | The Selected panel's comment box keeps showing the last node's comment, with the text cursor still in it, after another node is selected: the box doesn't update (the comment itself stays on its own node, Ersagun 2026-12-22). It should show the selected node's own comment, or an empty box. | Ersagun trying the graph, 2026-12-22 | 2026-12-22 |
| I9033 | Frames inside frames can't be told apart: no border, no shade. Ersagun's taste: no borders; alternate the shade per depth, or a box shadow. | Ersagun trying the graph, 2026-12-22 | 2026-12-22 |
| I9034 | Remove the type label floating over a tuple's thick edge ("a, a where a is a Number") and the click that splits the edge into its parts (DECIDED, Ersagun 2026-12-22: "Let's get rid of it"). The thick edge stays: he likes it. A type is shown on hover or in the Selected panel. | Ersagun trying the graph, 2026-12-22 | 2026-12-22 |
| I9035 | The example values floating along edges confused him, beside the type labels. Find what each shows and when; make them read as a value (styled as the Run panel's values) or show them on hover only. Bring a screenshot to Ersagun before changing more than the style. | Ersagun trying the graph, 2026-12-22 | 2026-12-22 |
| I9019 | Selecting a definition in the Programs list doesn't show its panel on the right; only selecting it in the blocks did. Opening a definition from the list should select it, as a click on its name in the blocks does. | first-subject task 1, run lengths (Ersagun 2026-12-22, mostly in the graph) | 2026-12-22 |
| I9020 | A new input can't be given a type when it's added: he wanted a List of something, found no way, and left it to inference. The input's panel should offer the type picker that a field's type already has. | first-subject task 1, run lengths (Ersagun 2026-12-22, mostly in the graph) | 2026-12-22 |
| I9021 | After a few edits in the graph, frames and the nodes inside them sat on top of one another and were hard to read; he deleted parts to recover. Reproduce with his steps (new program, a function, an input, a match on the list replaced by a fold, a Bool match inside) and find what Tidy leaves. | first-subject task 1, run lengths (Ersagun 2026-12-22, mostly in the graph) | 2026-12-22 |
| I9022 | Right-click on a hole in the graph sometimes opens nothing. Find which holes (in a frame, on a loose part, under a fold's arm) miss the menu. | first-subject task 1, run lengths (Ersagun 2026-12-22, mostly in the graph) | 2026-12-22 |
| I9023 | Deleting a loose node in the graph sometimes does nothing, and sometimes deletes the whole loose tree instead of the one node selected. He fell back to selecting the loose part's text in the blocks. Delete should take exactly what is selected. | first-subject task 1, run lengths (Ersagun 2026-12-22, mostly in the graph) | 2026-12-22 |
| I9026 | Copying a name from the blocks didn't give its text to paste into the Fill box; Ctrl+C copies parts. A selected name, or text selected inside a block, should copy as text. | first-subject task 1, run lengths (Ersagun 2026-12-22, mostly in the graph) | 2026-12-22 |
| I9027 | A type got pinned while he was writing, he thinks without asking for it, and he had to loosen it. Find what pins a type on a newcomer's path, and say so in the status line when it happens. | first-subject task 1, run lengths (Ersagun 2026-12-22, mostly in the graph) | 2026-12-22 |
| I9028 | Taking a pair apart: he first reached for a function (`first(pair)`) inside a Bool match and got a match he didn't expect. Then the pattern that worked prints `tuple(first, second)` while a pair built in the same arm prints `(first, second + 1)`. Print the pattern as `(first, second)`, and have the Fill box hint at the pattern when a pair is matched. | first-subject task 1, run lengths (Ersagun 2026-12-22, mostly in the graph) | 2026-12-22 |
| I9029 | A fold's arm for the list's rest gave him no idea where the list he was building came from, or whether it would come out reversed; he checked by running main. The arm's `with` name could say what it holds, for example on hover: "run lengths of the rest". | first-subject task 1, run lengths (Ersagun 2026-12-22, mostly in the graph) | 2026-12-22 |
| I9030 | The count in his pairs is typed `b where b is a Number`, though every count is a whole number written as `1` and `+ 1`. A newcomer expects `Int`; say why it's general, or default it. | first-subject task 1, run lengths (Ersagun 2026-12-22, mostly in the graph) | 2026-12-22 |
| I9015 | Names are presentation, tested as a property (second outside review 2026-12-20, which found I9012 and I9013 by hand): a generated test that renames every definition, parameter, field and case of checked programs (every example and the fuzz's programs), with random names, names that collide with the library's (`length`, `item at`, `map`) and names shared by two definitions, and checks that the evaluator and each compiled target give the same output and the same published hashes before and after. Also writing the definitions in another order and asking for exports in another order. Then a sweep of the compiler for names used to decide what code does (diagnostics and printed names are fine) | outside review 2026-12-20 §1, §2 | 2026-12-20 |
| I9011 | Deep expressions overflow the stack (R15 §3, confirmed again by an outside review 2026-12-20): a sum 400 deep makes compiled JS throw in scalar.ts (exprAt/expr/args), 1,000 deep makes the checker throw in infer.ts (exprAt/expr/letValue); the evaluator is fine. Tools and agents generate such trees, so fix the class, not long sums: the walks that recurse once per nested node (checker, lowering, and any other found by a generated deep tree of every node kind) made stack-safe, with a test that builds trees 10,000 deep of calls, lets, matches and lambdas and checks, lowers and runs them on every target. The R15 §3 todo tests in ters/ and compiler/ known-holes become plain tests | REVIEW-2026-12-14 §3; outside review 2026-12-20 | 2026-12-20 |
| I9002 | Without a GPU, the first open of Lights and panes still stalls the editor for about 4 s after I9001 (#4441): three 1,000 ms tasks back to back (I400 halves the size once per frame that runs out: full, half, quarter), then 0.3 s frames. Start a GPU-less page from the size its last CPU frame fitted, or step down further when a frame runs out by far. | QA-2026-12-20 L1 | 2026-12-20 |

## E: Editor

### Bugs

| id | item | source | pri | size | status |
|---|---|---|---|---|---|

### Foundations ([FOUNDATIONS-2026-11-03](docs/reports/reviews/FOUNDATIONS-2026-11-03.md))

| id | item | source | pri | size | status |
|---|---|---|---|---|---|

### Writing programs in the editor

| id | item | source | pri | size | status |
|---|---|---|---|---|---|

### Trying a program where it runs ([RUN-INPUTS-2026-11-17](docs/reports/RUN-INPUTS-2026-11-17.md))

Ersagun 2026-11-17: a program's inputs (arguments, files, standard input) are visible and editable in Run, with the example's own ready, so it can be tried without reading its code.

| id | item | source | pri | size | status |
|---|---|---|---|---|---|

### Speed of editing

| id | item | source | pri | size | status |
|---|---|---|---|---|---|

### Blind spots ([BLIND-SPOTS-2026-11-03](docs/reports/reviews/BLIND-SPOTS-2026-11-03.md))

| id | item | source | pri | size | status |
|---|---|---|---|---|---|

### What a good language needs ([ASPECTS-2026-11-03](docs/reports/reviews/ASPECTS-2026-11-03.md))

| id | item | source | pri | size | status |
|---|---|---|---|---|---|

### Plain words for newcomers ([OUTSIDER-READ-2026-11-03](docs/reports/reviews/OUTSIDER-READ-2026-11-03.md))

Rewrite only what the outside reader marked; the next outsider read checks it.

| id | item | source | pri | size | status |
|---|---|---|---|---|---|

## C: Compiler and targets

New targets and speed rank below every language item (Ersagun,
2026-10-24 07:01). Measurements and rounds: docs/reports/GAPS.md.

| id | item | source | added |
|---|---|---|---|
| C354 | **11-27 07:31 UTC (Ersagun): change how views hold lists.** Step A done (C354a, DONE.md): page lists as arrays; a frame 2.3x faster. C354b: keep, map and flat map over arrays work out only the new card (an add 0.96 -> 0.62 ms at 2000 cards). C354c: the column's redraw mounts only the new row (an add about 0.7 -> 0.5 ms). C354d: the tag set adds only the new card's tags (an add 0.59 -> 0.49 ms mean). C354e: a column drawn again with the rows it had (and maybe more at the end) finds them by value alone (the add phase at 2000 cards 1.94 -> 1.40 s). Left of an add (profiled 12-04): GC about a quarter, the view code about a sixth, html.ts `place` and `draw` about a fifth; the filter bar's chips and the history's items are drawn again whole each add (a dozen each, not O(cards)); `each`'s row matching and cells.ts `inserted`/`differences`. Tried 12-04 and not merged (C354f): a node's place and children kept on the node instead of html.ts's WeakMaps, about 5 to 10% of an add, within the bench's noise. C354g: the tags' flat map had lost its memo when map began running in order (C408); back, an add about 1.07 -> 0.80 ms. C354h: the keeps' copies for a closure (at stage's) are the prelude's code too, so they keep their answers; an add at 4000 cards about 1.2 -> 0.95 ms. C354i: `each` found each new row's old one by a walk over the old rows, comparing every card when a filter was cleared; now by the item and by a key equal items share (4000 cards: clearing a filter 1.4 s to 0.58 s, a search cleared 1.25 to 0.47 s). Left: shown cards' keep, whose closure searches text; mounting a card about 0.17 ms (html.ts `draw` and `place`, GC). **DECIDED 2026-11-26 22:44 UTC (Ersagun): build it in steps.** Step 1 measured 11-26 night and closed (0% on board; the cons cells, not the tests, are the cost; see the doc's "Measured" section). Steps: docs/design/INCREMENTAL-VIEWS-2026-11-26.md (1 keep and map follow edits, 2 sum and length, 3 the runtime takes the edits, 4 flatten). Incremental lists in a page's views: a card added flows through the view's `filter`, `keep`, `map`, `sum` and `flatten` as one edit, instead of the view running again over every card and the page runtime diffing the old and new lists. Measured on board at 2000 cards (11-26): adding a card costs 1.2 ms, against the ideal's 0.02 ms, and both halves are O(cards). About 0.9 s of the 2.3 s of adds is the program's own view code over every card (`shown cards`, `at stage`, `points of cards`, `filter bar`, flatten, reverse). About 1.3 s is the runtime: cells.ts `inserted` and `differences` walk both lists, and html.ts `redrawn` mounts every kid. These are already pointer walks (C287), so nothing local takes them under O(cards). Plan: (1) cells.ts already carries a list's `grown` edits to its `each` rows; carry them into a view's call, so a formula over a list that received inserts is given those edits with its last answer. (2) The library's list functions a view uses (`filter`, `keep`, `map`, `sum`, `length`, `flatten`) each get an edit rule: an insert at i is an insert of f(x) (map), an insert or nothing (filter, keep), an add (sum, length). The compiler marks a view's formula incremental only when it is made of these, and runs it again otherwise, so meaning never changes. (3) html.ts `redrawn` takes the edits instead of diffing the kids. Success: an add on board is O(1) in cards, and the session at 2000 cards gets several times faster; every page gives what it gave before. Prior art: self-adjusting computation (Umut Acar, "Self-Adjusting Computation", PhD thesis, CMU 2005; Acar, Blelloch, Harper, POPL 2002), and incremental view maintenance in databases (Gupta and Mumick, 1995). | Compiler lane board profile, 2026-11-26 | 2026-11-26 |

### Foundations ([FOUNDATIONS-2026-11-03](docs/reports/reviews/FOUNDATIONS-2026-11-03.md), in fix order)

| id | item | source | pri | size | status |
|---|---|---|---|---|---|

### Bugs and gaps found by programs

| id | item | source | pri | size | status |
|---|---|---|---|---|---|
| L266 | A faster checker: machine's 8,000 reached nodes took 1.5 s, about 190 µs a node; aim for 10x. L266a: 0.2 s warm. Next: compiling machine still checks it six times (firstArms three, bake, stage, fused folds: about 0.2 s each), L266b keeps the higher-order call analysis's answers between checks. L266c resolves arithmetic over what is reached, L266d reaches once. Left, in `ters compile machine` (8.8 s): the first check 1.1 s (warm it is 0.15 s; L266e found the once-per-process part, 0.45 s, not worth a snapshot); choosing representations 4.8 s, of it two whole checks of the program over the library (represented.ts and library-reps.ts, 0.7 and 0.8 s) and the choice's walks (choiceOf 2.4 s: splitByGroups, represent.ts uses and looped walking each definition's subtree again per type); lowering 3.5 s, of it first-arms' checks 0.6 s. With I316, machine's compile under half a second. C256 found the checks inside lowering are the checker's cost too: rechecking only what a pass changed (infer.ts inferRewritten) saved 0.2 s of machine's 3.1 but kept effects the passes had made more exact (drift, depot, sheet got Diverge back), so a faster whole check is the fix; and a layered check joined a first's thunk's row to the row around it (agent's first-arms took 5 of 7) Measured again 11-24 (Language lane): `ters compile machine` 4.1 s warm, 5.9 s with nothing kept, spread over about twenty passes, none above a second: the lowering 1.5 s (scalar 0.85, zero parts 0.2, owned arrays 0.1), choosing representations 1.0 s (splitting lists 0.25, the chooser's replay 0.13, the check of what it made 0.13 and carried 0.13), arithmetic's resolving 0.33 (spread tuples typing the reached library bodies, which lowering needs anyway), the check 0.9 (half of it library bodies typed when first asked). No one cut is worth more than 10%: the 10x is the redesign's per-definition lowering (COMPILER REDESIGN, stage 4). Triaged 12-05 (Language lane): what is left is the incremental compile's (L266af), so it waits with it | Ersagun 2026-11-17 ("Having to spend more than a second compiling them is kinda weird") | low | L | ⏸ with L266af |
| L266af | Incremental compile after edits, parts 2 to 5 (plan doc https://claude.ai/artifact/WaH3BBwr84Rai5dm6mddVn): definition keys kept by node objects; lowering per function kept (a stop's number is counted over the whole program today, so a kept function's stops need numbering of their own); the whole-program analyses (ownership, zero parts, arithmetic, first arms, reach) as per-definition summaries kept by key; the choice made from kept summaries with a per-definition rewrite. Each part checked by compiler/test/edits.test.ts and the 78-program sweep. Goal: machine's recompile after a one-definition edit under 0.3 s (1.48 s at part 1). Measured 11-23 (ters/bench/edits.ts machine, 1.3 s: check 0.04, choice 0.46, lowering 0.76, print 0.03): lowering per function as planned would keep only the scalar code and text (func 0.06 s, print 0.03 s); the rest of lowering is some 40 whole-program passes of 10 to 90 ms each (arithmetic 0.09, firstArms 0.04, ownedArrays's oneHolder 0.04, bake 0.035, reach 0.035, zeroParts 0.03, vouched 0.045, columns, useDirections, …), so the per-definition summaries (part 4) come first, the largest first. 11-24 (Language lane, L266ay): the nodes and walks now stay the same objects across an edit's recompile (all but the edited definition), 1.36 to 1.2 s; the rest is still flat (about 40 passes, each copying or scanning the whole node map: nodeIds, copyNodes, joinedOver and the collector together about a fifth), so the next step is each pass's result kept by the definition's walk. 11-24 later: a pass's result kept by walk needs a key of the definition's types too, and 31% of machine's node types are other objects after an edit (renumbered variables), so writing that key costs about what the pass does; instead, for an edit of a number within its class, lowering's front steps and its prepared steps (arithmetic, first arms, lets) take their last answer with the new value put in, as the choice does (literals-again.ts, the seeded ids moved on as if made), 820 to 680 ms; left: the scalar lowering itself (func 0.07 s), vouched and verify 0.06, bake and stage 0.05 (these read numbers), and the core IR passes, about 0.18 s. 11-25: #3295-#3301 (the choice's check, ownership, the verdict, the baked calls and the staging kept; three IR passes walk less) took it to about 0.45 s on the bench, 0.33 s for an edit that keeps a number on its side of 0; a 0 -> 1 edit stays a full recompile (the check's signs.ts reads whether a number is 0). #3307 found literals whose value, not only its class, a pass reads (a log of one, slice(t, 0, 1), one inside a divisor or a test's side: value-reads.ts) and takes no edit of those as a class edit. The IR passes read Int values (int-ranges, kept-arrays, kept-items, share-calls' keys), so they can't take a number edit as a patch. 11-25: the scalar lowering made again with the new values put in (0.18 s of 0.55 s) buys nothing on the bench, since the bake reads (readRuns: every literal under a run and in what it reaches) the literals the bench edits; cut (CUTS.md). The lever there is the bake telling only the literals its runs read; tried 11-25 (the evaluator telling each literal it compiles or reads): the same 344 reads on machine, 0% on four programs' benches, since the bench's edits are of literals the bake's runs do read (CUTS.md) 11-26 (Language lane): #3387, #3390, #3393 (value reads carried over, the choice's key and patch without walking every node, the passes before lowering taken again) and the Compiler lane's holders work (#3377-#3384): machine's number edit about 0.35 to 0.4 s on the bench (check 0.03, choice 0.01, lowering 0.3, print 0.03). Of lowering, lowerScalar about 0.15 (func 0.05, the front's replays 0.02, prepared 0.015, vouched 0.007) and the core IR passes about 0.15 (ownedArrays 0.04, ownedRecords 0.03, columns 0.02, zeroParts 0.015). Keeping func's output per definition needs the some 50 tables lowerOnceIn shares across definitions (funcs, index, shapes, records, closureCode, stop sites, kits …) replayed per definition: the planned part 3 is that redesign, not a cache over today's lowering 11-26 (Language lane, L266bf, Ersagun chose per-definition lowering 11-26): the core IR passes after the scalar lowering are taken again for a number edit with the new numbers put in (ir-again.ts; passes that read a number's value say so): machine's same-class number edit about 0.25 s (lowering 0.17: lowerScalar 0.11 with func 0.055, printing 0.035). Left for one-definition edits of any kind: the scalar lowering per definition and the passes per function. 11-26 evening (L266bg-bx, #3416-#3460): machine's body edit about 1 s (check 0.025, choice 0.13-0.2, lowering 0.7-0.9, print 0.035), the whole-program scans now per definition; part 3 measured first: keeping each function's scalar lowering saves at most 0.05-0.075 s (functions without callees 0.007), and the rest is part 4's passes (prepared 0.11, verdicts 0.055, zeroParts 0.07). Parked 11-26 by Ersagun (card); if taken again, part 4 first, largest pass first. Taken again 12-19: lists as sets walked once (#4439, machine body edit 1.44 to 1.32 s); the rest is about 40 passes each walking the whole program at 20 to 100 ms (holders 4 runs of about 25 ms, arithmetic 100, lowering's front 94, list splitting 81, verdicts 70), and trimming them saves about 5 ms each; per-function answers need the lowered functions kept between compiles. Parked again 12-19 by Ersagun (card). Replaced 12-20 by C415 (the compiler as cached queries), Ersagun's yes | Ersagun 2026-11-20 (card: incremental compile after edits) | 2026-11-20 | high | L | ⏸ replaced by C415 |

### Speed of the interpreter, round 2 (Ersagun 2026-11-22: flock ran interpreted at 0.5 fps after an edit whose compile failed; "Why is the interpreter THAT much slower though?")

Flock's page, interpreted in node, ticked twice a frame: 7.2 s a frame before L281i.

| id | item | source | pri | size | status |
|---|---|---|---|---|---|

### Instrument app ([INSTRUMENT-APP-2026-11-17](docs/reports/INSTRUMENT-APP-2026-11-17.md))

| id | item | source | pri | size | status |
|---|---|---|---|---|---|

### Speed of compiled code

| id | item | source | pri | size | status |
|---|---|---|---|---|---|

### Memory and layout (STABLE-REFERENCES.md §3 to §6)

All invisible to programs: no annotations or hints (Ersagun 2026-10-29).

| id | item | source | pri | size | status |
|---|---|---|---|---|---|

### Parallel and concurrent code on the targets

| id | item | source | pri | size | status |
|---|---|---|---|---|---|


### Mobile (Ersagun 2026-11-09: a goal; native compilation per platform a stretch goal, instead of a webview. Down since 2026-11-10 14:49, behind stable references, free lists and multithreading: "Platform stuff will eventually be solved anyway")

| id | item | source | pri | size | status |
|---|---|---|---|---|---|

### Desktop apps ([DESKTOP-APPS](docs/design/targets/DESKTOP-APPS.md); Ersagun 2026-11-23 10:08 TRT: go, macOS first, then Windows)

| id | item | source | pri | size | status |
|---|---|---|---|---|---|

### Blind spots ([BLIND-SPOTS-2026-11-03](docs/reports/reviews/BLIND-SPOTS-2026-11-03.md))

| id | item | source | pri | size | status |
|---|---|---|---|---|---|

### The spec ([SPEC](docs/language/SPEC.md) §12)

| id | item | source | pri | size | status |
|---|---|---|---|---|---|

### What a good language needs ([ASPECTS-2026-11-03b](docs/reports/reviews/ASPECTS-2026-11-03b.md))

| id | item | source | pri | size | status |
|---|---|---|---|---|---|

### Compiled output without names or unneeded machinery ([DEBUG-AND-SPEED-2026-11-04](docs/design/targets/DEBUG-AND-SPEED-2026-11-04.md))

| id | item | source | pri | size | status |
|---|---|---|---|---|---|

### Someday

| id | item | source | pri | size | status |
|---|---|---|---|---|---|

## L: Language and library

Numbers first (Ersagun, 2026-10-24 07:01), then the rest of
LANGUAGE-REVIEW-2026-10-24. Anything that only adds a target ranks below
all of these.

### Foundations ([FOUNDATIONS-2026-11-03](docs/reports/reviews/FOUNDATIONS-2026-11-03.md), in fix order)

| id | item | source | pri | size | status |
|---|---|---|---|---|---|

### Bugs and gaps found by programs

| id | item | source | pri | size | status |
|---|---|---|---|---|---|

### Ersagun's current asks

| id | item | source | pri | size | status |
|---|---|---|---|---|---|
| C415 | The compiler as cached queries (Ersagun 2026-12-20, from the second outside review §8; replaces L266af): every fact the compiler works out (types, effects, directions, ownership, representations, each pass's per-definition summary, each function's IR and code) a query keyed by definition, caching its answer and what it read, with early cutoff, so an edit redoes only what it touched (a comment nothing, a number one function). Design note [QUERIES-2026-12-20](docs/design/targets/QUERIES-2026-12-20.md), five steps; goal machine's body edit under 0.1 s (1.32 s now). Reported before building | Ersagun 2026-12-20 (second outside review §8) | P2 | L | waiting: bugs and L426, L427, C414 first |
| L424 | Constrained values: a partly solved answer (`x + y = 10`, `total(xs) = 10`) held as a value a program can narrow, pin, ask and take values from, instead of skipped. Design note [CONSTRAINED-VALUES-2026-12-20](docs/design/relations-and-effects/CONSTRAINED-VALUES-2026-12-20.md): the solver's state as a library type, its linear part as an affine space, in four steps. Waits on Ersagun's three choices in the note (lifting arithmetic, name, first example) | Ersagun 2026-12-20, from an outside review | P2 | L | ⏸ waiting on Ersagun |
| C414 | One cost model for choosing representations (Ersagun 2026-12-20, from the second outside review §7): today each choice (lists as arrays, records as columns, maps as trees or tables, in place or copied) is made by its own pass and rule. Write the choice as one optimisation: each value's legal representations, each operation's cost in each, the cost of converting where two meet, and memory, minimised over the program subject to ownership and the target. Start by measuring how far today's choices (represent.ts, library-reps.ts, columns.ts, holders.ts) already fit it and where two passes' choices fight; design note first, reported before building | Ersagun 2026-12-20 (second outside review §7) | P2 | L | |
| L427 | Ordered and unordered search (Ersagun 2026-12-20, from the second outside review §6): SPEC §7.4 makes the evaluator's search order part of meaning, which stops the compiler from starting a conjunction with its smaller side. Add an unordered way to ask for a use's answers (a set, or a search whose order is not promised) beside today's ordered `all`/`first`, so a pure query can be reordered, planned like a database query, or run in parallel, while ordered ones keep today's order and effects. Design note first (names, what `first` means unordered, how effects inside an unordered search are refused or made order-free, which strategies to expose), reported before building | Ersagun 2026-12-20 (second outside review §6) | P2 | L | |
| L426 | What a direction promises, said and checked (Ersagun 2026-12-20, from the second outside review §5): a direction written by hand (SPEC §7.6) may give fewer answers than the relation, or another first one, so adding one can change what `all` returns. Each direction says which promise it keeps: exactly one answer where defined, every answer (complete), only valid answers (sound, some may be missing), or one chosen by a stated rule (canonical); the search's own directions are complete. The checker refuses a caller that needs a promise the direction doesn't make (`all` over a sound-only direction), and a compiler pass may swap a direction only for one with the same promise or a stronger one. Design note first (where the promise is written: a mark on the direction, its effect row, or its type), reported before building; directions.test.ts checks each promise as a law | Ersagun 2026-12-20 (second outside review §5) | P2 | L | |
| L280b | Per-definition summaries (jobs used per type, calls in a loop) kept in `.lab/` by content hash; a pick whose facts come out the same is reused without the chooser (early cutoff). Measured 2026-11-20 (machine, warm ~0.42 s a choice, CPU profile over 13 runs, no check cache): deciding (choose, uses, looped, listBoundary, inPlace, keyed, generic, listGroups, listFree) about 30%, rewriting (represent, splitLists, stable ids) about 23%, checking the rewrite (infer, carriedChoice) about 36%, the passes before it (fuse walks, fold items, holders, reach) about 8%. A saved pick alone skips the 30%; the rest needs the rewritten definitions and their checks kept by hash too. Part 1 done: the chooser's decisions kept on disk by the program's key (`.lab/decided`), taken by the next command (machine 4.5 -> 4.1 s, greenhouse-page 6.0 -> 5.2 s cold); left: per-definition summaries so an edit elsewhere keeps the decision. Measured 2026-11-22 (machine, cold, 0.84 s in choiceOf): splitByGroups 0.24 s, generic 0.20 s, uses 0.17 s, choose 0.08 s, looped 0.06 s; generic and uses read every definition's calls and their callees' schemes, so a summary per definition has to be keyed by its callees' too. A literal edit (the editor's drag, the 0.5 s goal) already skips the chooser Measured 2026-11-24 (machine, the chooser cold, 0.8 s in choiceOf): generic 0.20 s is nearly all the library bodies its callees are typed when first asked (looked, info.schemes), which the lowering needs after anyway, so keeping generic's answers per definition saves none of it; uses 0.13 s, splitByGroups 0.25 s (the rewrite itself). A per-definition summary would save about 0.2 s of a 4.5 s compile (under 5%), below the 10% bar: left until the redesign's per-definition lowering makes the summaries its own | Ersagun 2026-11-20 | P2 | M | ⏸ waits on L266af |

### Instrument app: tuner, metronome, looper ([INSTRUMENT-APP-2026-11-17](docs/reports/INSTRUMENT-APP-2026-11-17.md))

Ersagun 2026-11-17: "A universal instrument tuner, metronome, looper app. This I really want to develop." Ersagun said go 2026-11-17 19:00; the metronome first. L267, L268, L269, the metronome (L275) and the tuner with its signals and tunings modules (L272 to L274) stereo (L270) and minutes of audio in a cell (C261) are done (DONE.md). The looper (L276) and the strum tuner (L277) are done. Left: L271c beside them (L271b, WAV in the language, is done); the frets page (L278), L279, C271, C273, C260b and C269 are done. The compiled FFT is about 50 times hand-written JS (a 2048-sample autocorrelation takes 14 ms); C262 measures it.

| id | item | source | pri | size | status |
|---|---|---|---|---|---|

### Desktop apps ([DESKTOP-APPS](docs/design/targets/DESKTOP-APPS.md); Ersagun 2026-11-23 10:08 TRT: go, macOS first, then Windows)

| id | item | source | pri | size | status |
|---|---|---|---|---|---|

### Numbers (NUMBERS.md)

| id | item | source | pri | size | status |
|---|---|---|---|---|---|

### Data and representations (DATA-STRUCTURES.md, REPRESENTATIONS.md)

| id | item | source | pri | size | status |
|---|---|---|---|---|---|

### Effects and concurrency (ANSWERED-LATER.md, EFFECTS-REVIEW-2026-10-24)

| id | item | source | pri | size | status |
|---|---|---|---|---|---|

### Relations and totality (BACKWARDS.md, MODES.md)

| id | item | source | pri | size | status |
|---|---|---|---|---|---|

### Grammars, modules and sharing

| id | item | source | pri | size | status |
|---|---|---|---|---|---|

### Physics and planning ([PHYSICS-AND-PLANNING.md](docs/design/physics/PHYSICS-AND-PLANNING.md))

Ersagun 2026-11-01: fast bodies passing through each other, and A* for an
agent with inertia: built as L119 to L124 (DONE.md).

| id | item | source | pri | size | status |
|---|---|---|---|---|---|

### Someday

| id | item | source | pri | size | status |
|---|---|---|---|---|---|

### Blind spots ([BLIND-SPOTS-2026-11-03](docs/reports/reviews/BLIND-SPOTS-2026-11-03.md))

| id | item | source | pri | size | status |
|---|---|---|---|---|---|

### What a good language needs ([ASPECTS-2026-11-03](docs/reports/reviews/ASPECTS-2026-11-03.md))

| id | item | source | pri | size | status |
|---|---|---|---|---|---|

### Plain words for newcomers ([OUTSIDER-READ-2026-11-03](docs/reports/reviews/OUTSIDER-READ-2026-11-03.md))

| id | item | source | pri | size | status |
|---|---|---|---|---|---|

### The spec ([SPEC](docs/language/SPEC.md) §12)

| id | item | source | pri | size | status |
|---|---|---|---|---|---|

## G: Game ([GAME-READINESS-2026-11-17](docs/reports/GAME-READINESS-2026-11-17.md))

Ersagun 2026-11-17: a medium-sized original game to test Ters against current engines and languages. Ersagun said go for stage 1 on 2026-11-17 19:00 UTC; stage 2 (drawing with data) on 2026-11-22; stages 3 to 6 stay held. The lane column is a suggestion; each stage ends in a bigger-program round.

| id | item | lane | source | pri | size | status |
|---|---|---|---|---|---|---|
| G16e | Bakes of lists whose items hold lists, and Bytes (Arrays and records of them: G16e1) ([BAKING.md](docs/design/targets/BAKING.md)) | C | [BAKING](docs/design/targets/BAKING.md) | P3 | M | ⏸ the glider's land (G29d1) is an Array of records, met by G16e1; the rest waits for a game that needs it |
| G24 | Hot reload, PARKED 11-29 by Ersagun until a game needs it; left of [HOT-RELOAD](docs/design/editor/HOT-RELOAD.md): G24f a cell whose first value changed shape keeps what still fits (fields by name) | E | [GAME-READINESS-2026-11-17](docs/reports/GAME-READINESS-2026-11-17.md) | P2 | M | |

## T: Testing and fast feedback

The thread that owns `.github/workflows` and the browser checks. Plan:
docs/process/TESTING.md. T7 is in lane L.

| id | item | source | pri | size | status |
|---|---|---|---|---|---|

## Coordinator and process

Not lane work; the coordinator does these or asks Ersagun.

| id | item | source | pri | status |
|---|---|---|---|---|
| P7 | A foundation row every fourth item in each lane; the weekly review tracks kind tests across the code (2,805 on 11-03; 3,421 on 11-13), tests reached by a one-line text.ts edit (145/150 + 44/44 on 11-03; 139/219 + 91/125 on 11-13) and readers of a kind's fields | [FOUNDATIONS-2026-11-03](docs/reports/reviews/FOUNDATIONS-2026-11-03.md) §10 | P2 | |
| P8 | Add a LICENSE (and say what examples and programs written in Ters carry) once Ersagun picks one | [BLIND-SPOTS-2026-11-03](docs/reports/reviews/BLIND-SPOTS-2026-11-03.md) §3 | P3 | postponed (Ersagun 2026-11-10: until people want to use Ters) |
