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
| I1606 | **Bug, P0: native programs crash.** Two threads listing hash-table Maps at once share qsort's table (c.ts `lab__sort_tN`, a plain static). `_Thread_local` by hand ends it. A program of 4 definitions crashes every time. ▶ Language lane | [GAPS](docs/reports/GAPS.md) round 31 SA1 | 2026-12-31 |
| I1607 | **Bug.** `text of utf8` takes overlong bytes: C0 AF reads as `/`, C0 80 as NUL, on every target. Refuse a character spelled in more bytes than it needs (RFC 3629) | [GAPS](docs/reports/GAPS.md) round 31 SA2 | 2026-12-31 |
| I1608 | **Bug.** `attempt(command)`, where `command` is an input whose type is still open, reads as `attempt(() => command)`: it runs nothing and says nothing, and prints back without the `() =>`. I478 settled only names whose type is known | [GAPS](docs/reports/GAPS.md) round 31 SA3 | 2026-12-31 |
| I1609 | satchel's Lists and Maps are kept as trees; held as written and as hash tables, packing 1 MB goes from 10 to 1 s natively and 13 to 2 s in JavaScript. One `smallest key` on a small Map and appends of short lists decide it. With C414's estimates | [GAPS](docs/reports/GAPS.md) round 31 SA4 | 2026-12-31 |
| I1610 | `with state` keeps its state in a cell (I583b) wherever no rest can run twice, not only when the other way is refused: checking 1 MB of text goes from 1.9 to 0.25 s natively, 4.0 to 1.2 s in JavaScript | [GAPS](docs/reports/GAPS.md) round 31 SA5 | 2026-12-31 |
| I1611 | JavaScript and WebAssembly make a constant array again at every use when its type is written in place anywhere in the program: satchel with Lists as arrays, 9.5 to 1.2 s with it kept. Ask it of the constant, not of its type | [GAPS](docs/reports/GAPS.md) round 31 SA6 | 2026-12-31 |
| I1612 | JavaScript searches the handler stack at every operation, even where the handler is known: 0.70 to 0.40 s on satchel's check, after I1610 and I1613 | [GAPS](docs/reports/GAPS.md) round 31 SA7 | 2026-12-31 |
| I1613 | Bytes made from an Array go through a list, a tree and a list: 1.19 to 0.73 s in JavaScript on satchel's check, after I1610. Drop a List made and at once unmade; whether the library gets a part of some Bytes and the Bytes of an Array is Ersagun's call | [GAPS](docs/reports/GAPS.md) round 31 SA8 | 2026-12-31 |
| I1614 | Native: a function that is one call (`at(d, i) = byte at(d, i, 0)`) isn't inlined in the loop that calls it: packing text 0.64 to 0.53 s, after I1609 | [GAPS](docs/reports/GAPS.md) round 31 SA9 | 2026-12-31 |
| I4008 | **Bug.** A value of another type typed into Run's box shows a JavaScript error, "Values stopped: Cannot read properties of undefined (reading '0')" (2 for `a` in Glider's `scaled`, a Vec3). Say what type the input takes | found fixing I9009 | 2026-12-31 |
| I9039 | Low: remove the off switches of passes that have been the default for two weeks with no revert (SIMPLIFY-2026-12-23 §5). Left (TERS_NO_EVIDENCE, _SEARCHES, _RESTS and _CARRIED_FOLDS are gone, I9039a to I9039c), with the day each reaches two weeks: TERS_NO_FLAT_MAPS, _LIST_SETS and _ZIPPED_MAPS 2027-01-01. Keep the _DEBUG ones. | simplification pass 12-23 | 2026-12-23 |
| I9063 | PARKED until a program needs it (sized 2026-12-27, Language lane). Publishing decides by name whether two drafts of one content go through: one definition when they share a name, refused when they don't (modules.ts `publish`, L223). By kind instead: alike functions and values become one version whatever they are called, but only at the same type, their pins compared by type identity and not as printed; at different types, and for alike types, refused under either naming. Blocked on both names surviving: `exports` and `names` hold one name per version, so a program that loads the module finds only the last. Why not now: nothing in the repo publishes a module, the refusal says what to do (make them differ, or keep one), and the change reaches the module's offers, the renderer, the text reader, the typed lines, the graph's labels and the palette. The smallest way seen: a use carries its own name in the names table, by the ref's id, written when the text or the palette names it so; the renderer shows that before the version's name, and `follows` is read from it. Then `library` offers each lineage under its own name, and `publish` stops asking names. Refusing both was tried too: a recursive group with alike members then can't be published (I9010, I9040). | I9015 | 2026-12-26 |
| I9011 | What is left of deep expressions overflowing the stack (I9011a to I9011c, DONE.md: the checker, the evaluator and every target take thousands of levels). Compiled, two kinds of definition past about 300 levels are not cut and still throw RangeError: one that calls itself from that far down with more to do after (`1 + f(x)`), and one read backwards. The evaluator runs them. No program has hit either | REVIEW-2026-12-14 §3; outside review 2026-12-20 | 2026-12-20 |
| I5004 | PARKED until a program needs it (looked at 2026-12-30, Compiler lane: of all the pages only liquid-page asks for items within reach, and it needs WebGPU to draw, where its maps run on the GPU). What is left of a fold over `within reach` comparing every item on the CPU (I5004a, DONE.md: command-line programs file the list on a grid): a page's still does, where it has no WebGPU or its map isn't held on the GPU. The grid would have to stay out of the way of the map's kernel, which finds the items by its own | liquid-gpu, [GPU-DATA](docs/design/targets/GPU-DATA.md) | 2026-12-28 |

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
| C415 | The compiler as cached queries (Ersagun 2026-12-20, from the second outside review §8; replaces L266af): every fact the compiler works out (types, effects, directions, ownership, representations, each pass's per-definition summary, each function's IR and code) a query keyed by definition, caching its answer and what it read, with early cutoff, so an edit redoes only what it touched (a comment nothing, a number one function). Design note [QUERIES-2026-12-20](docs/design/targets/QUERIES-2026-12-20.md), five steps; goal machine's body edit under 0.1 s (1.1 s now, 1.55 s before). Ersagun 2026-12-28 (card): build all five. Done: step 1 (C415a, the engine), step 2 in part (C415b, an edit that changes no code redoes nothing), step 4's first passes (C415c, lists used as sets; C415d, marks written on copies; C415e, unchanged functions the same objects; C415f, who holds what kept per function), and the stages before lowering on the edited definition only (C415g), and columns and zero parts made cheaper (C415h), edits of a number made faster again (C415l), the choice of representations on what the edit touched (C415m), and small programs that stay small (C415n), and the first steps on the edited definition also where a search was replaced by its first way (C415o), and the last storage choice taken again in more programs (I3005) | Ersagun 2026-12-20 (second outside review §8) | P2 | L | in progress: the passes after lowering |
| L424g | Spaces in WebAssembly and C, which refuse them: they would have to carry a solver to run time. Waits for a program that needs it | Ersagun 2026-12-27 | P2 | L | outside-review thread |
| L280b | Per-definition summaries (jobs used per type, calls in a loop) kept in `.lab/` by content hash; a pick whose facts come out the same is reused without the chooser (early cutoff). Measured 2026-11-20 (machine, warm ~0.42 s a choice, CPU profile over 13 runs, no check cache): deciding (choose, uses, looped, listBoundary, inPlace, keyed, generic, listGroups, listFree) about 30%, rewriting (represent, splitLists, stable ids) about 23%, checking the rewrite (infer, carriedChoice) about 36%, the passes before it (fuse walks, fold items, holders, reach) about 8%. A saved pick alone skips the 30%; the rest needs the rewritten definitions and their checks kept by hash too. Part 1 done: the chooser's decisions kept on disk by the program's key (`.lab/decided`), taken by the next command (machine 4.5 -> 4.1 s, greenhouse-page 6.0 -> 5.2 s cold); left: per-definition summaries so an edit elsewhere keeps the decision. Measured 2026-11-22 (machine, cold, 0.84 s in choiceOf): splitByGroups 0.24 s, generic 0.20 s, uses 0.17 s, choose 0.08 s, looped 0.06 s; generic and uses read every definition's calls and their callees' schemes, so a summary per definition has to be keyed by its callees' too. A literal edit (the editor's drag, the 0.5 s goal) already skips the chooser Measured 2026-11-24 (machine, the chooser cold, 0.8 s in choiceOf): generic 0.20 s is nearly all the library bodies its callees are typed when first asked (looked, info.schemes), which the lowering needs after anyway, so keeping generic's answers per definition saves none of it; uses 0.13 s, splitByGroups 0.25 s (the rewrite itself). A per-definition summary would save about 0.2 s of a 4.5 s compile (under 5%), below the 10% bar: left until the redesign's per-definition lowering makes the summaries its own | Ersagun 2026-11-20 | P2 | M | ⏸ waits on L266af |
| L434 | The editor's smoke gets stuck on about one night in three (10 of 27 since 12-01), always with the page idle, at a different program each time and never in a container here. It now says what it last asked of the browser and stops after three minutes at one place. The Nightly of 2026-12-28 (run 52329031797) passed whole, the first since 11-30. Next: read that from the first Nightly that gets stuck | Nightly, REVIEW-2026-12-28 §3 | P1 | S | Language lane |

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
