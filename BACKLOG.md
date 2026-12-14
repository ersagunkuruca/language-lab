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
| G Game | "Work through the Game rows" | the glider (Ersagun 2026-12-11, [GAME-3D](docs/design/GAME-3D-2026-12-11.md)); G12e, G12f, G16c, G16e when its steps meet them |
| L Language and library | "Build a tuner, metronome and looper app" | L271c |
| T Testing | "Learn from Ephyra for our bug finding" | no open row (T18a-g done 2026-11-27; findings C366 and I387 are rows for their lanes) |

## Inbox

New items land here until the next triage gives them a lane and a priority.

| id | item | source | added |
|---|---|---|---|
| I1250 | A fold carrying a value left to right (`fold xs from a = init`, cases giving functions of the carried value) compiles to a closure per item made first, then called through one call deeper per item; past a thousand deep JavaScript runs heap copies. 52% of distances' one-thread JavaScript. Lower it as a loop with the value in a variable, and `cons(x, go(…))` written front to back (TRMC) | GAPS round 28 D1 | 2026-12-14 |
| I1251 | zipped, drop and map that feed a fold build their lists only to be read once (distances' `columns`: three lists a row, 23% of one-thread JavaScript). Read their sources by position inside the fold, as C23 did for characters | GAPS round 28 D2 | 2026-12-14 |
| I1252 | A row made again each step while the last is let go (distances: GC 16% of one-thread JavaScript): after I1250, write the new row in place of a dead one, two buffers kept across the steps | GAPS round 28 D3 | 2026-12-14 |
| I1253 | A pure flat map on threads is cut into one block per core by position, so uneven items (distances' pairs: row i has n − i − 1, long texts first) leave cores idle: native 2.5x on 4 cores, JavaScript 1.9x, hand C round-robin 3.9x. Cut by work, or in more blocks than cores taken as threads free up | GAPS round 28 D4 | 2026-12-14 |
| I1254 | MCP text: `fold xs from a = init` (as the view prints it) isn't read back (session.ts foldIn), and `(x) => a = …; …` in a fold case reads `a = …` as an equality unless the body is in parentheses | GAPS round 28 D7 | 2026-12-14 |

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
| C306 | Matrix products natively at NumPy's speed: blocked for the cache, vectorised, on the pool's threads. NumPy runs mnist's Adam pass over 60,000 digits in 0.69 s, `ters native` in 15.6 s, the ideal JS in 4.6 s. After C302 and C303 (DG8). C306a done (native one-axis products, 2×4 sums at once: Adam at 10,000 digits 1.5 to 1.19 s, ideal 1.04 s). C306b done (the same at Dual: Newton 1000×3 4.0–4.4 to 3.2–3.7 s). Measured after C306b: products are now 8% of Adam's instructions and 17% of Newton's, so the pool's threads would buy under 10% there. The program's own `dot` (one matrix row by one digit) is 28% and 43%. Each `dot` is one sum in order, so it can't be split or vectorised without changing the bits, and NumPy's speed needs sums added in another order (a meaning call). Stopped here: native Adam 1.19 s, ideal 1.04 s. Reordered sums, measured 2026-11-26 after Ersagun allowed them behind a `.decisions` entry (sums stay in order by default): mnist's C edited by hand so `dot` keeps 4 partial sums (added (a0 + a1) + (a2 + a3), then the rest in order). Adam at 10,000 digits went from about 2.21 to 2.12 s for the whole run (~5%), and Newton 1000×3 at Dual got slower (5.1 to 5.3-6.0 s). The hot `dot` is one weight's gradient over the batch, walking the pixels 784 apart, so memory sets its speed, not the order of adds. Not built (under 10%). Working out neighbouring items of that tabulation together keeps the bits and needs no entry: 4 weights a row apart at once, each sum still in order. A C sketch of the gradient (32 × 784 weights over 100 digits) went from 1.3 to 0.42 ms a batch with the same bits, but that is about 0.09 s of the run (~4%), so it isn't built either. gprof of that run: building an Array of Int from a list (`array of`, reading the files' bytes) 25%, `readBytes` 14%, cells made (`lab_new`, 56 million) 12%, the strided `dot` 11% Measured again 2026-12-13 (Editor lane): native Adam at 60000 digits 2.8 s, NumPy 0.75 s, ideal JS 4.6 s. The biggest piece left that the compiler could cut is each batch's input table built from the bytes (`table of` over `pixel`): per pixel a chain of four small calls, closure and record copies and releases, and Int arithmetic checked for big numbers. That table hand-written directly in the C: 2.8 to 2.15 s (-23%, same output). No general step found reaching 10% alone: cc's inlining settings (`-finline-functions`, max-inline-insns-auto 40) -11% on mnist but mixed on the other native benches (typeset 701 to 824 ms, greenhouse threads 2.3 to 3.3 s, single runs); every small function inline (C317's rule for all, 121 to 609 inline functions) -6.5%; the chain's copy and release pairs dropped by hand about -5%; gcc's `flatten` on the per-item loop didn't finish compiling in 30 minutes. Not built. | GAPS.md round 22 (mnist) | 2026-11-23 |
| C354 | **11-27 07:31 UTC (Ersagun): change how views hold lists.** Step A done (C354a, DONE.md): page lists as arrays; a frame 2.3x faster. C354b: keep, map and flat map over arrays work out only the new card (an add 0.96 -> 0.62 ms at 2000 cards). C354c: the column's redraw mounts only the new row (an add about 0.7 -> 0.5 ms). C354d: the tag set adds only the new card's tags (an add 0.59 -> 0.49 ms mean). C354e: a column drawn again with the rows it had (and maybe more at the end) finds them by value alone (the add phase at 2000 cards 1.94 -> 1.40 s). Left of an add (profiled 12-04): GC about a quarter, the view code about a sixth, html.ts `place` and `draw` about a fifth; the filter bar's chips and the history's items are drawn again whole each add (a dozen each, not O(cards)); `each`'s row matching and cells.ts `inserted`/`differences`. Tried 12-04 and not merged (C354f): a node's place and children kept on the node instead of html.ts's WeakMaps, about 5 to 10% of an add, within the bench's noise. C354g: the tags' flat map had lost its memo when map began running in order (C408); back, an add about 1.07 -> 0.80 ms. C354h: the keeps' copies for a closure (at stage's) are the prelude's code too, so they keep their answers; an add at 4000 cards about 1.2 -> 0.95 ms. Left: shown cards' keep, whose closure searches text. **DECIDED 2026-11-26 22:44 UTC (Ersagun): build it in steps.** Step 1 measured 11-26 night and closed (0% on board; the cons cells, not the tests, are the cost; see the doc's "Measured" section). Steps: docs/design/INCREMENTAL-VIEWS-2026-11-26.md (1 keep and map follow edits, 2 sum and length, 3 the runtime takes the edits, 4 flatten). Incremental lists in a page's views: a card added flows through the view's `filter`, `keep`, `map`, `sum` and `flatten` as one edit, instead of the view running again over every card and the page runtime diffing the old and new lists. Measured on board at 2000 cards (11-26): adding a card costs 1.2 ms, against the ideal's 0.02 ms, and both halves are O(cards). About 0.9 s of the 2.3 s of adds is the program's own view code over every card (`shown cards`, `at stage`, `points of cards`, `filter bar`, flatten, reverse). About 1.3 s is the runtime: cells.ts `inserted` and `differences` walk both lists, and html.ts `redrawn` mounts every kid. These are already pointer walks (C287), so nothing local takes them under O(cards). Plan: (1) cells.ts already carries a list's `grown` edits to its `each` rows; carry them into a view's call, so a formula over a list that received inserts is given those edits with its last answer. (2) The library's list functions a view uses (`filter`, `keep`, `map`, `sum`, `length`, `flatten`) each get an edit rule: an insert at i is an insert of f(x) (map), an insert or nothing (filter, keep), an add (sum, length). The compiler marks a view's formula incremental only when it is made of these, and runs it again otherwise, so meaning never changes. (3) html.ts `redrawn` takes the edits instead of diffing the kids. Success: an add on board is O(1) in cards, and the session at 2000 cards gets several times faster; every page gives what it gave before. Prior art: self-adjusting computation (Umut Acar, "Self-Adjusting Computation", PhD thesis, CMU 2005; Acar, Blelloch, Harper, POPL 2002), and incremental view maintenance in databases (Gupta and Mumick, 1995). | Compiler lane board profile, 2026-11-26 | 2026-11-26 |

### Foundations ([FOUNDATIONS-2026-11-03](docs/reports/reviews/FOUNDATIONS-2026-11-03.md), in fix order)

| id | item | source | pri | size | status |
|---|---|---|---|---|---|

### Bugs and gaps found by programs

| id | item | source | pri | size | status |
|---|---|---|---|---|---|
| L266 | A faster checker: machine's 8,000 reached nodes took 1.5 s, about 190 µs a node; aim for 10x. L266a: 0.2 s warm. Next: compiling machine still checks it six times (firstArms three, bake, stage, fused folds: about 0.2 s each), L266b keeps the higher-order call analysis's answers between checks. L266c resolves arithmetic over what is reached, L266d reaches once. Left, in `ters compile machine` (8.8 s): the first check 1.1 s (warm it is 0.15 s; L266e found the once-per-process part, 0.45 s, not worth a snapshot); choosing representations 4.8 s, of it two whole checks of the program over the library (represented.ts and library-reps.ts, 0.7 and 0.8 s) and the choice's walks (choiceOf 2.4 s: splitByGroups, represent.ts uses and looped walking each definition's subtree again per type); lowering 3.5 s, of it first-arms' checks 0.6 s. With I316, machine's compile under half a second. C256 found the checks inside lowering are the checker's cost too: rechecking only what a pass changed (infer.ts inferRewritten) saved 0.2 s of machine's 3.1 but kept effects the passes had made more exact (drift, depot, sheet got Diverge back), so a faster whole check is the fix; and a layered check joined a first's thunk's row to the row around it (agent's first-arms took 5 of 7) Measured again 11-24 (Language lane): `ters compile machine` 4.1 s warm, 5.9 s with nothing kept, spread over about twenty passes, none above a second: the lowering 1.5 s (scalar 0.85, zero parts 0.2, owned arrays 0.1), choosing representations 1.0 s (splitting lists 0.25, the chooser's replay 0.13, the check of what it made 0.13 and carried 0.13), arithmetic's resolving 0.33 (spread tuples typing the reached library bodies, which lowering needs anyway), the check 0.9 (half of it library bodies typed when first asked). No one cut is worth more than 10%: the 10x is the redesign's per-definition lowering (COMPILER REDESIGN, stage 4). Triaged 12-05 (Language lane): what is left is the incremental compile's (L266af), so it waits with it | Ersagun 2026-11-17 ("Having to spend more than a second compiling them is kinda weird") | low | L | ⏸ with L266af |
| L266af | Incremental compile after edits, parts 2 to 5 (plan doc https://claude.ai/artifact/WaH3BBwr84Rai5dm6mddVn): definition keys kept by node objects; lowering per function kept (a stop's number is counted over the whole program today, so a kept function's stops need numbering of their own); the whole-program analyses (ownership, zero parts, arithmetic, first arms, reach) as per-definition summaries kept by key; the choice made from kept summaries with a per-definition rewrite. Each part checked by compiler/test/edits.test.ts and the 78-program sweep. Goal: machine's recompile after a one-definition edit under 0.3 s (1.48 s at part 1). Measured 11-23 (ters/bench/edits.ts machine, 1.3 s: check 0.04, choice 0.46, lowering 0.76, print 0.03): lowering per function as planned would keep only the scalar code and text (func 0.06 s, print 0.03 s); the rest of lowering is some 40 whole-program passes of 10 to 90 ms each (arithmetic 0.09, firstArms 0.04, ownedArrays's oneHolder 0.04, bake 0.035, reach 0.035, zeroParts 0.03, vouched 0.045, columns, useDirections, …), so the per-definition summaries (part 4) come first, the largest first. 11-24 (Language lane, L266ay): the nodes and walks now stay the same objects across an edit's recompile (all but the edited definition), 1.36 to 1.2 s; the rest is still flat (about 40 passes, each copying or scanning the whole node map: nodeIds, copyNodes, joinedOver and the collector together about a fifth), so the next step is each pass's result kept by the definition's walk. 11-24 later: a pass's result kept by walk needs a key of the definition's types too, and 31% of machine's node types are other objects after an edit (renumbered variables), so writing that key costs about what the pass does; instead, for an edit of a number within its class, lowering's front steps and its prepared steps (arithmetic, first arms, lets) take their last answer with the new value put in, as the choice does (literals-again.ts, the seeded ids moved on as if made), 820 to 680 ms; left: the scalar lowering itself (func 0.07 s), vouched and verify 0.06, bake and stage 0.05 (these read numbers), and the core IR passes, about 0.18 s. 11-25: #3295-#3301 (the choice's check, ownership, the verdict, the baked calls and the staging kept; three IR passes walk less) took it to about 0.45 s on the bench, 0.33 s for an edit that keeps a number on its side of 0; a 0 -> 1 edit stays a full recompile (the check's signs.ts reads whether a number is 0). #3307 found literals whose value, not only its class, a pass reads (a log of one, slice(t, 0, 1), one inside a divisor or a test's side: value-reads.ts) and takes no edit of those as a class edit. The IR passes read Int values (int-ranges, kept-arrays, kept-items, share-calls' keys), so they can't take a number edit as a patch. 11-25: the scalar lowering made again with the new values put in (0.18 s of 0.55 s) buys nothing on the bench, since the bake reads (readRuns: every literal under a run and in what it reaches) the literals the bench edits; cut (CUTS.md). The lever there is the bake telling only the literals its runs read; tried 11-25 (the evaluator telling each literal it compiles or reads): the same 344 reads on machine, 0% on four programs' benches, since the bench's edits are of literals the bake's runs do read (CUTS.md) 11-26 (Language lane): #3387, #3390, #3393 (value reads carried over, the choice's key and patch without walking every node, the passes before lowering taken again) and the Compiler lane's holders work (#3377-#3384): machine's number edit about 0.35 to 0.4 s on the bench (check 0.03, choice 0.01, lowering 0.3, print 0.03). Of lowering, lowerScalar about 0.15 (func 0.05, the front's replays 0.02, prepared 0.015, vouched 0.007) and the core IR passes about 0.15 (ownedArrays 0.04, ownedRecords 0.03, columns 0.02, zeroParts 0.015). Keeping func's output per definition needs the some 50 tables lowerOnceIn shares across definitions (funcs, index, shapes, records, closureCode, stop sites, kits …) replayed per definition: the planned part 3 is that redesign, not a cache over today's lowering 11-26 (Language lane, L266bf, Ersagun chose per-definition lowering 11-26): the core IR passes after the scalar lowering are taken again for a number edit with the new numbers put in (ir-again.ts; passes that read a number's value say so): machine's same-class number edit about 0.25 s (lowering 0.17: lowerScalar 0.11 with func 0.055, printing 0.035). Left for one-definition edits of any kind: the scalar lowering per definition and the passes per function. 11-26 evening (L266bg-bx, #3416-#3460): machine's body edit about 1 s (check 0.025, choice 0.13-0.2, lowering 0.7-0.9, print 0.035), the whole-program scans now per definition; part 3 measured first: keeping each function's scalar lowering saves at most 0.05-0.075 s (functions without callees 0.007), and the rest is part 4's passes (prepared 0.11, verdicts 0.055, zeroParts 0.07). Parked 11-26 by Ersagun (card); if taken again, part 4 first, largest pass first | Ersagun 2026-11-20 (card: incremental compile after edits) | 2026-11-20 | high | L | ⏸ parked 11-26 |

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
| L421 | `piped` and `steps of Send` on the compiled targets (L421a, DONE, made `Pipe` the steps of Send on the evaluator). compiler/src/scalar.ts takes only std's State as an effect the program's own handlers answer (`libraryOwn`), so main calling piped is refused on JS, C and WASI, as it was before L421a. With Send and Receive added there, `steps of Send` driven by hand agrees on all four, but piped prints the producer's sends before the consumer's gets on JavaScript and stops on C and WASI ("illegal cast"), while the same pipe written with the program's own `Put a` and `Get a` effects agrees on all four (probes /mnt/project-files/probes/l421-piped-compiled.txt). Test: the channels tests the same on all four targets | Ersagun 2026-12-14 (card, effects and monads discussion https://claude.ai/artifact/UhPm5wP6SzFDtDFufPCFVK) | P2 | S | open |
| L422 | SPEC and LANGUAGE.md, one paragraph per known limit: (a) an operation with a type of its own (`await(ticket: Ticket a) returns a`) can't be passed as a value or stepped, since its case would need a type for every `a` (rank 2) and its data form a field of some type; that is why `Branch` forgets the ticket's type and awaits again, and why step 4c works on the lowered code (Koka's System F core and OCaml 5's GADT effects with a polymorphic handler field pay for it with first-class polymorphism); (b) a rest runs once, so a monad that resumes several times (lists, distributions) can't be a program's own effect, and Choice is built in | Ersagun 2026-12-14 (card, effects and monads discussion https://claude.ai/artifact/UhPm5wP6SzFDtDFufPCFVK) | P2 | S | open |
| L423 | LANGUAGE.md's bridge table recast as reify and reflect: `optional`/`value of`, `all`/`one of`, `attempt`/`value or abort`, `steps of E`; the rule "every effect has its steps (its free monad); each handler picks a monad" (Choice is Maybe under first, List under all). Credits in the text and CREDITS.md: Moggi 1991, Plotkin and Power 2003, Plotkin and Pretnar 2009, Filinski "Representing monads" 1994 (influence) | Ersagun 2026-12-14 (card, effects and monads discussion https://claude.ai/artifact/UhPm5wP6SzFDtDFufPCFVK) | P3 | S | open |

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
| G12e | A map whose answer is a record of another type than its item, as a GPU kernel of words (G12's tail: now only a map made like its item, or of one leaf, crosses) | C | [GAME-READINESS-2026-11-17](docs/reports/GAME-READINESS-2026-11-17.md) | P3 | M | ⏸ the glider's motes (G29c) are columns mapped on the CPU, not offered away yet; next try with G29g |
| G12f | Items held as columns sent to a kernel as they are, not rows packed (G12's tail) | C | [GAME-READINESS-2026-11-17](docs/reports/GAME-READINESS-2026-11-17.md) | P3 | M | ⏸ the glider's motes (G29c) are columns mapped on the CPU, not offered away yet; next try with G29g |
| G16c | Bakes read on WebAssembly ([BAKING.md](docs/design/targets/BAKING.md); JavaScript and C read them now, G16c1) | C | [BAKING](docs/design/targets/BAKING.md) | P3 | M | ⏸ until an example run on WebAssembly has a bake that pays |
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
