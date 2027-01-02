# Testing: fast feedback, only what changed

**Current since 2026-11-14: §8** (tests selected by the lines they ran, a
cheapest cover before a merge, passes remembered, reviews on a schedule, a
red names its commit). Sections 1 to 7 are the history that led there.

2026-10-23. A design note, written before changing anything. Ersagun's
ask: the 10 minutes between a merge and seeing it live breaks the
iteration loop; test only what changed; don't let tests pin a design we
want to leave (his example: five tests about `cons` would keep us a Lisp);
look at what kinds of testing actually work; consider testing inside the
language.

The short version: **deploy first, test after, and test only what the
change can reach.** The site goes live about 2 minutes after a merge
instead of 10 to 23. The checks still run, but on the part that changed,
and the slow exhaustive sweeps run on a rotating slice per change and in
full once a night. Rules for what a test may say keep tests about the
language, not about today's implementation. Later, the examples' saved
values become the tests, checked by the editor on save, only for the
definitions whose hash changed.

## 1. Where the time goes

Measured on main at `4e4bf4d` (this container, 4 cores; the GitHub runner
has 2) and from the last Pages runs on GitHub.

**Merge to live.** Pages runs build (3 s), all unit tests (3.6 to 5.7 min),
the browser smoke tests (5.3 to 5.8 min), the GPU check (5 s), then deploy
(1.3 min). That is 10.5 to 13 minutes of one job. Merges that land during a
run wait for it, so #251, merged at 20:01, went live at 20:24: **23
minutes.** And when anything in the suite fails, nothing deploys at all:
right now (20:33) run 232 is red in `smoke-shaders`, so the live site is
stuck at #251 although four PRs have merged since. One failing check about
one shader picture holds back every other change.

**Unit tests, by file** (seconds, run one at a time; the runner does two
at a time):

| file | s | what is slow |
|---|---:|---|
| ters `palette.test.ts` | 120 | every palette filling in calculus (59), backwards (49), queens (18) |
| ters `lang.test.ts` | 95 | one test, 97 s: every third filling in algebra and **queens again** |
| ters `agreement.test.ts` | 60 | forward and backwards agree: raymarch (30), wc (19), chapters (4) |
| ters `dots.test.ts` | 58 | a dot on every wire: physics (33), relations (14), queens (12) |
| ters `toplevel.test.ts` | 18 | |
| the other 30 ters files | 40 | most are under 1 s, mostly Node starting up |
| compiler, 16 files | 23 | |
| invertible | 2 | |

**Ten tests take 330 of the 410 seconds.** All ten are sweeps: "for every
X in example Y, a law holds". They are good tests (section 4), they are
just exhaustive, on every merge, whatever changed.

**Browser smoke** (`npm run smoke`, 328 s here): every definition of every
example, about 2.2 s each, most of it waiting out 500 ms click timeouts.

| program | s | defs |
|---|---:|---:|
| Countdown numbers | 63 | 17 (main alone 32) |
| Shader: ray marching | 47 | 16 |
| Calculus | 32 | 21 |
| Relations, as saved by an older editor | 29 | 16 |
| Unit converter | 19 | 14 |
| Run backwards | 19 | 12 |
| Shader: ripples | 18 | 6 |
| Conjugation | 17 | 10 |
| Numbers & physics | 17 | 8 |
| the other five | 49 | 26 |

`smoke-shaders` takes 34 s and the GPU check 5 s.

**What merges touch** (the ~50 merges since 2026-10-22 12:00, ignoring
`.md` and pictures): compiler only 12, editor only 14, docs only 4, and
the language core (`ters/src`, `library`) about 20. So more than
half of the merges cannot affect most of the suite: a compiler-only change
can't change what the editor's palette offers, and an editor-only change
can't change whether forward and backwards agree in `wc`.

**But the import graph alone is too coarse.** 47 of the 54 test files
import, through some chain, the whole language core (`model.ts`,
`infer.ts`, `types.ts`, `std.ts` ...), so "run the tests that import a
changed file" selects nearly everything for any core change. And 26 test
files read `examples/` at run time, which no import graph sees. Granularity
has to come from the **data**: which examples and which definitions a
change can reach.

## 2. What the research says (short, honest)

- **Most tests never fail.** Google's TAP: of 5.5 million affected test
  targets over a month, 63 thousand ever failed; about 1.2% actually caught
  a breakage or a fix; of the targets that both passed and failed, 41% were
  flaky. Targets more than 10 dependency edges from the change never broke
  in their data. TAP runs only the *affected* targets (reverse build
  dependencies of the changed files) and batches changes.
  ([Memon et al., ICSE-SEIP 2017](https://huang.isis.vanderbilt.edu/cs8395-f23/paper/google-testing-icse-seip-17.pdf))
  *Applies:* run what the change reaches; batch the rest. Prior art for
  section 3.
- **Even "affected" is too many.** Facebook's predictive test selection
  learned which tests a change is likely to break and caught over 99.9% of
  faulty changes running under a third of the affected tests, halving the
  cost ([Machalica et al., ICSE-SEIP 2019](https://ar5iv.arxiv.org/html/1810.05286)).
  *Applies:* we are far too small to learn from history, but the lesson
  that a sample per change plus a full run later loses almost nothing does.
- **Coverage is a poor target.** Coverage is not strongly correlated with
  a suite's ability to find faults once suite size is accounted for
  (Inozemtseva and Holmes, ICSE 2014). Mutation testing (change the code,
  see whether any test notices) is a better yardstick: mutants are coupled
  with real faults, and at Google developers shown surviving mutants wrote
  more and better tests
  ([Petrović et al., ICSE 2021](https://arxiv.org/abs/2103.07189v1)).
  *Applies:* no coverage numbers as goals; an occasional mutation pass in
  the critical review tells us whether tests are worth their time.
- **Properties pay off where a law exists.** Thirty property-based testing
  users at Jane Street got the most from model or reference comparisons
  (17/30), round trips such as encode/decode (11/30) and algebraic laws
  (11/30); a third found bugs nothing else did. The cost is writing the
  properties and generators; they want them to run in 50 ms to 30 s
  ([Goldstein et al., ICSE 2024](https://cis.upenn.edu/~bcpierce/papers/icse24-pbt-in-practice)).
  QuickCheck (Claessen and Hughes, 2000) and Hypothesis (MacIver et al.,
  2019) are the standard tools. *Applies:* our best tests already are
  this kind: forward/backward agreement is a round trip, "every filling
  type-checks" is a law. Our language runs functions backwards, so it can
  *generate* inputs of a type itself (section 6).
- **Cache by hash.** Unison "caches test results unless the functions in a
  particular test's dependency graph receive a new hash"
  ([Unison docs](https://www.unison-lang.org/docs/usage-topics/testing)).
  *Applies:* we hash definitions too (`hash.ts`), so a check of a
  definition can be skipped until it or something it uses changes. This
  is prior art for section 6, credited there.
- **Goodhart's law**, in Strathern's wording: "when a measure becomes a
  target, it ceases to be a good measure" (Strathern 1997, after Goodhart
  1975). Ersagun's point goes further: a suite also *steers the design*,
  because whatever the tests describe feels load-bearing. Kent Beck's
  [Test Desiderata](https://kentbeck.github.io/TestDesiderata/) names the
  property we want: tests should be *structure-insensitive*, changing
  only when behaviour changes.

## 3. The plan

### T1. Deploy first, test after

`pages.yml` builds and deploys, nothing else: about **2 minutes** from
merge to live (the deploy step itself is 1.3 min). A separate workflow,
**Check main**, runs on the same push, after it, and *reports*: a red
check on the commit, which the next PR fixes (or reverts). It never blocks
the site. Trade-off: a broken change is live for the few minutes until
someone sees the red check. For a ters with one user who wants to see the
change, that beats a correct site 20 minutes late, and today's failure
shows the other risk is real too: one red check freezes every change.

Check main runs the files a merge reaches in six parallel jobs, shared out
by how long each took, as the Nightly does (T15, 2026-11-13). In one job, a
merge that reached most files ran past the 20-minute timeout. The run is
then cancelled, so it never finishes, so the next one diffs from the same
old commit and reaches even more: 94 of its last 100 runs were cancelled.

A nightly full run (T5) moves a `good` tag; running the Pages workflow by
hand on `good` puts the last fully checked site back if ever needed.

Since 2026-12-20 (P11, after an outside review asked for a known-good
channel beside the fast one) the site has two channels: the root is main's
newest commit as before, and [`/stable/`](https://ersagunkuruca.github.io/language-lab/stable/)
is the newest commit on main that Check main passed. pages.yml runs again
when Check main finishes green, builds that commit once (cached by commit)
and writes it under `stable/`, with the commit in `stable/COMMIT`. Merges
are as fast as before; a link given to someone else points at `/stable/`.
Both channels are one origin, so they share the browser's storage: your
programs saved in the editor are the same in both. When the root's editor
changes how it saves, the stable one may not read the newer form until it
catches up (the store's key, `projectional-editor-v5`, names its version).

What each level promises, since Check main runs the tests a change reaches
and a slice of the big sweeps, not every test (the third outside review,
2026-12-20, asked for this to be said):

| Level | Promise |
| --- | --- |
| The site's root | main's newest commit; typechecked before merging, the affected tests run before merging by the lane |
| `/stable/` | the newest commit Check main passed: the tests the change reaches and the sweeps' slice. Never another commit: with no green run found, the deploy fails rather than put main's newest there |
| The `good` tag | the newest commit the nightly full run (T5) passed: every test and whole sweeps. Running Pages by hand on it puts that site up |

### T2. Run only what the change reaches

One script, `npm run affected [base]` (default: the last commit Check main
passed), used by CI and by every thread before pushing:

1. `git diff --name-only base..HEAD`.
2. Docs and pictures only: run nothing.
3. Each changed `.ts`/`.js` file: the test files that import it, through
   the import graph (TAP's affected targets).
4. Each changed `examples/<name>/`: the example tests for **that example
   only**. Tests that loop over examples read a list from `EXAMPLES=`
   (all when unset), so `palette.test.ts` with `EXAMPLES=physics` checks
   physics alone. `npm run smoke -- --only "Numbers & physics"` already
   exists inside smoke.ts (`visit(saved, only)`); it gets a flag.
5. A change to the language core reaches every example, so it runs every
   test, but the sweeps in their per-change size (T3).
6. A change to `editor/` runs the unit tests that import it and the quick
   smoke (T4); `compiler/` runs compiler tests plus the three ters
   tests that import it.

Expected on the runner: compiler-only change about 40 s, editor-only
about 1.5 min, one example about 1 min, core about 3 min. Today every
case is 10 to 13 min.

### T3. Sweeps: a rotating slice per change, all of it nightly

The ten slow tests keep their laws but take a slice: `SWEEP=1/8` checks
every eighth target, starting at an offset taken from the commit hash, so
eight consecutive changes cover everything; `SWEEP=all` (nightly, and
locally on request) checks all. Also drop `lang.test.ts`'s copy of the
palette sweep over queens, which `palette.test.ts` already covers. Unit
time on a core change: about 410 s of CPU to about 90.

### T4. A quicker smoke (Editor lane)

Per change: each program's first definition and `main`, plus the gestures
it does once per program (Tab, tidy, let and get); every definition
nightly. And cut the waits: a click on something that isn't there costs
a 500 ms timeout, up to six per definition. Expected about 1 min instead
of 5.5.

Done (T4): per change each program's first definition, its `main` and an
eighth of the rest (a different eighth each run, by `SWEEP_AT`, so eight
runs cover them all), every one with `SWEEP=all`. The waits were clicks on
a graph's frames, which are mostly under their own contents: 402 timed-out
clicks a run, 203 of its 340 s. The smoke now clicks the first six parts
whose middle a click actually reaches. Here: 5 min 40 s became 1 min 22 s
per change, and 2 min 17 s for every definition.

### T5. Nightly full run

Once a night, asked for at 21:17 UTC (GitHub starts it six to eight hours
later, before the 06:45 QA), only if main changed since the last `good` tag: every test,
every sweep in full, every definition in the smoke, the GPU check. Green
moves `good`; red posts in the project and goes to the top of the backlog
as a P0. This is where an interaction between distant parts of the code is
caught, a day late at most.

Since I208 (2026-11-12, Ersagun's OK on the minutes) it runs as parallel
jobs: four shares of the test files (`affected.ts --all --shard i/4`,
balanced by ters/test/nightly-times.json, which `SWEEP=all affected.ts
--time` measures) and the browser tests (`--all --browser-only`); `good`
moves when all five pass. One job had hit its 30-minute limit every night
from 10-31: 195 CPU-minutes of test files, core-js alone 24 minutes.
Measure the times again when a share nears its 45-minute limit.

Shares are dealt by the test map's times, so all shares of one run must use
one map. With each fetching its own, seven files fell between shares on
2027-01-02, and one of them was red on main (I2093). On one machine the
first share keeps its map for the others of the same changes; if the
changes differ, `affected.ts` says to run every share again. On GitHub the
first job names the map's commit (`TEST_MAP_AT`) for all of them.

### T8. The browser tests leave the per-merge run (2026-10-29)

Ersagun, 2026-10-29: the browser tests take too long and cost either
Actions minutes or Claude tokens. By then the smoke had grown back from
T4's 1 min 22 s to 8.5 of Check main's 10 minutes (unit tests: 20 s), and
almost every merge reached it, about 14 merges a day, so roughly 140
billed minutes a day. Timed here: 6 min opening 59 definitions (one, Page:
Tumble / tap places, takes 52 s alone) and 4 min for 37 editing scenarios.

Now `npm run affected` leaves the browser tests out unless given `--all`
(the nightly run) or `--browser`. Check main is the unit tests only, about
a minute; the browser tests run once a night, when main changed, and a red
nightly is fixed first. Threads no longer run the smoke before every push.

Next, so editor breaks are caught per merge again without a browser:
every example's every definition drawn in Node on a fake page, the
editing scenarios as plain tests of the edits, and a browser check of
about 30 s for what only a browser can show.

### T9. Every definition drawn in Node

`test/draws-programs.ts` (run by `draws.test.ts` and `draws-2.test.ts`,
every other program in each) bundles editor/main.ts as the page is built and runs
it on happy-dom's document in Node (no layout, no canvas, a Run worker that
never answers). It opens each example from the picker, a fresh page each,
and shows the first definition, `main` and an eighth of the rest, with
their values; `SWEEP=all` shows all 240. It fails on anything the page
throws or logs, a run or values that stop with an error, or a list shown
as `cons(…)` in the blocks, and does the same for programs saved by an
older editor. A page is collected as it closes (left to Node, 48 of them grew
to 7.4 GB and slowed the run past its limit, I9062), and pages share the
library's kept checks, as a browser's visits do. Here: about 65 s per change and 2.5 min for every
definition, where the browser took 6 min for 59. A view made to throw on
Eight queens' `safe` fails it. `affected.ts` runs it when anything the
editor imports, or its page, changes.

Left to the browser for now (T10, T11): the graph's clicks by position,
Tab and Shift+F10, Tidy, folding, and the 37 editing scenarios.

### T10. The editing scenarios in Node

`test/editor-page.ts` is the editor's page from T9 plus a stand-in for the
part of Playwright's page the smoke used: `locator` (with `hasText`,
`first`, `nth`, `:text-is`, `:has-text`), `click` as a person makes it
(pointer and mouse down and up, then click or the context menu), `fill`,
`selectOption`, `keyboard.press` and `type`. A gesture by position
(`boundingBox`, `mouse`, `evaluate`) says it needs a browser. So
`test/editing-scenarios.ts` holds the smoke's scenarios word for word (run
in thirds by `editing.test.ts`, `editing-2.test.ts` and `editing-3.test.ts`,
side by side), and a
scenario moves when it passes there: 13 of 31, about 100 s, each checked
to fail when its expectation is changed. They left editor/smoke.ts.

The 18 left drag, drop, measure places or scroll (T11).

### T11. Drags in Node, and what is left for the browser

happy-dom has no layout, so `test/editor-page.ts` gives each element a
box of its own (a small square in a grid, in the order it is first asked
for) and `elementFromPoint` finds the element whose box holds the point.
A drag from one element's box to another's then reaches the element the
scenario meant; `evaluate` runs its function in the page. Six more
scenarios pass and moved: 19 in Node, about 2.5 min, run when the editor
changes. Whatever compares places (an edit keeps the graph's places,
steps in one column, the first view, scrolling) or needs an iframe, a
download, reactive.html or the phone layout stays in `editor/smoke.ts`,
now a nightly browser check of about 3 minutes instead of 10: per program
only its first definition's keyboard, menus, Tidy, map and folding, and
Run in a worker once. The rule from here: a scenario that passes in Node
moves there.

The app pages have a nightly browser check of their own since 2027-01-01
(`editor/apps-smoke.ts`, about 3 minutes, I4031): each opened, each of its
controls pressed once, failing on any error a page throws or logs and on a
page wider than a phone. Pond's buttons had failed for weeks with every
test passing (I4029), since the tests ran its functions and not its page.

### T6. Rules against the paradigm pin (WORKFLOW.md)

- **Tests speak the language's terms.** They state what a program does
  (an example's output, run and compiled printing the same), or a law
  (forward and backwards agree, a round trip, an equality law, every
  palette offer type-checks). Not the shape of an implementation: node
  kinds, private function names, internal data layout, wording of UI text
  unless that text is the feature.
- **Quantify over the examples, don't enumerate cases.** A law over every
  example tests the next example for free, and doesn't make today's
  representation feel load-bearing. Five tests about `cons` cells pin
  `cons`; one law "a list read back from the blocks is the list written"
  survives a switch to arrays.
- **Every test says what it protects** in its first comment. When a design
  goes, its tests go **in the same PR**, and the PR says so. That is
  normal, not cheating. What stays forbidden is weakening a test while the
  intended behaviour is the same, or skipping one to get green.
- **A time budget.** A test file should take under 5 s per change; slower
  ones are sweeps and take a slice (T3).
- **No coverage targets.** Whether the tests are worth their time is
  judged in the critical review, sometimes with a mutation pass, not by a
  number to raise.

Honest check of where we stand: the slow tests are *not* paradigm pins.
All ten are language-level laws over examples, which is the kind worth
keeping; they are slow because they are exhaustive, which T3 fixes. Three
test files mention `cons` directly (`numbers`, `toplevel`, compiler
`compile`); they should be read against these rules in the next review.

### T6b. Who sees a red check

Check main posts a failure into the project the way the routines do, so
the lane that owns the files picks it up. No waiting for a notice that
never comes (the stall of 2026-10-23 morning).

## 4. Cost

Pages + tests today: about 10.5 runner minutes per merge that isn't
cancelled by the next one. After: deploy about 2, Check main about 1 to 3
on average, nightly full run about 11 once a day. On a busy day of 30
merges that is roughly 90 to 150 runner minutes, against roughly 150 to
200 today, so within the cost rule. The extra job start per merge is
about 20 s. If a week's numbers come out higher, Check main batches:
newest pending commit only, diffing from the last run that finished its
tests, green or red, so a cancelled run loses nothing. (From the last green
one, until I110: with none for a while, each run tested everything, ran
into the 20-minute timeout and so never went green.)

## 5. What we give up

- A broken change can be live for minutes. Mitigated by the red check,
  the `good` tag, and the fact that only one person uses the site.
- Something a slice skipped is found up to a day late, by the nightly run.
  TAP and Facebook's data say such misses are rare; ours will tell us. If
  the nightly run catches something per-change runs missed more than once
  a week, widen the slice.
- The `EXAMPLES=` and `SWEEP=` conventions are a little more machinery in
  the tests. It is two lines per sweep.

## 6. Later: tests in the language

The design is [TESTS-IN-THE-LANGUAGE.md](../design/testing/TESTS-IN-THE-LANGUAGE.md) (T7a to T7e).

The editor already keeps values to run a definition with
(`examples.json`, by definition hash), shows what every node makes of
them, and checks a program incrementally (`infer(code, names, {from,
only})`). Three steps would turn that into the main test suite:

1. **Accepted answers.** Next to a definition's saved inputs, keep the
   answer it gave when you said "that's right". The editor shows a tick
   when today's answer is the same, the difference when it isn't, and a
   button to accept the new one. A test is then written by clicking,
   speaks only in values, and can't pin an implementation. Prior art:
   expect tests (Jane Street's `ppx_expect`) and snapshot tests.
2. **Laws as definitions.** A law is a function to Bool, say
   `inverse(f, f(x)) = x`, run over values. Values come from the saved
   inputs, and from the language itself: running a constructor backwards
   enumerates small values of a type, as SmallCheck does (Runciman et al.,
   2008) and in the spirit of QuickCheck. A `Check` effect reports a
   failure; the editor's handler shows it on the definition, CI's handler
   fails the run.
3. **Re-check only what changed.** A result is kept under the hash of the
   definition and everything it uses (and of the evaluator's own build),
   and is reused until one of those changes. Prior art: Unison's cached
   test results. On save the editor re-checks the dependents of what you
   edited, so the feedback is immediate, and CI runs exactly the checks
   whose hashes changed.

These would gradually replace the TypeScript sweeps that loop over
examples. They are a language design item, for after T1 to T6.

## 7. Recommended order and lanes

| id | what | lane | size |
|---|---|---|---|
| T1 | Deploy first; Check main reports | workflows ("GitHub Actions cost" thread) | small |
| T2 | `npm run affected`, `EXAMPLES=` in example sweeps | process (this thread) | medium |
| T3 | Sweep slices, drop the duplicate queens sweep | process (this thread) | small |
| T4 | Quick smoke per change, full nightly; shorter waits | E | small |
| T5 | Nightly full run, `good` tag, red goes to the project | workflows | small |
| T6 | Testing rules in WORKFLOW.md; review the three `cons` tests | process | small |
| T7 | Accepted answers, laws, hash-cached checks in the editor | L, then E | large |
| T8 | Browser tests nightly only; editor checks without a browser | process, then E | medium |
| T9 | Every definition drawn by the editor in Node (happy-dom) | process | medium |
| T10 | Editing scenarios in Node, on a stand-in for Playwright's page | process | medium |
| T11 | Drags in Node too; a short nightly browser check for real layout | process | medium |

2026-11-03: the full unit run had grown from 410 s to 35 to 40 minutes;
[TEST-SPEED-2026-11-03](../reports/TEST-SPEED-2026-11-03.md) has why, and
rows T12 to T14 (and L216, L217) the fixes.

T1 alone gives back most of the 10 minutes. T2 to T4 make the checks
themselves fast, also for threads before they push. T7 is the interesting
one and the one that fits the language best.

## 8. 2026-11-14: select by what a test ran (T16)

Ersagun, 2026-11-14: "Why do we keep having the same discussion again and
again? I don't like to wait so much. I want the testing to be as granular
as possible. And I don't want to pay for compute (or tokens) where the
answer is 'YES 1+1 STILL EQUALS 2' … We don't have to catch everything
right when they break."

**Why it kept coming back.** Four rounds (10-23 this note, 10-29 browser
tests nightly, 11-03 the fast set, 11-13 all of affected before a merge)
each made the full run cheaper or moved it, and none made selection finer:

1. A test file is picked by imports, and the graph is flat: 270 of 372
   test files import `infer.ts` directly, so any change to the core
   reaches nearly all of them. §1 said on 10-23 that granularity has to
   come from the data; it was never built. The suite grew from 7
   CPU-minutes to about 204 (nightly-times.json), and slices, slow.json
   and shards kept up only for a while.
2. The rule before a merge swung: picked by hand (11-05), main red through
   eight merges, all of affected (I251, 11-13), 10 to 15 minutes a merge.
   Each red pushed toward more, each wait toward less; there was no
   principled middle.
3. Nothing remembered a pass: the same test on the same code ran before
   the merge, after it in Check main, at night, and again after a fix.

**The plan.** The tool decides what runs; lanes don't choose.

- **T16a The test map.** Check main and the Nightly run each test file alone
  with V8's precise coverage of functions on (started by `test/reads.mjs`
  in every process, child processes too; NODE_V8_COVERAGE's block coverage,
  first used, made evaluator-heavy runs nine times slower, fingerprint 8 s
  to 72 s, so lines are those of functions that ran; about 20% there) and `test/reads.mjs` preloaded, and record, per test
  file, the lines it ran and the data files it read (test-map.ts). The
  map lives on the branch `test-map` (one file, one commit, no history).
  Prior art: dynamic regression test selection, Ekstazi (Gligoric,
  Eloussi and Marinov, ISSTA 2015), which tracks files; this tracks lines.
- **T16b Select by changed lines.** A change reaches a test when the test
  ran a line it changes (comments, blank lines and type-only edits left
  out) or read a file it changes. Before a merge, of those, only a
  cheapest set that still runs every changed line at least once (greedy
  weighted set cover over the lines, by each file's seconds), so a big
  end-to-end test stays out when smaller ones run the same lines. Test
  suite minimisation by set cover is prior art (Harrold, Gupta and Soffa,
  TOSEM 1993).
- **T16c Remember passes; review on a schedule.** A test runs again only
  when a line it ran or a file it read changed since its entry's commit,
  or when its review is due: each clean run doubles its interval (1, 2, 4,
  then 7 days), and a failure or an edit to the test resets it to a day.
  Like spaced repetition (Leitner boxes), applied to tests that keep
  passing. Every test still runs at least weekly on the code of the day.
- **T16d A red finds its culprit.** A file that fails in CI is bisected
  between its last pass and now, by itself, and the run names the commit
  (and PR) that broke it. That makes catching a break a day late cheap.
  Since T19 (2026-11-29) the map also learns from it: the test file
  becomes a breaker of each code file that commit changed (`breakers` in
  map.json, the newest six a file), and before a merge of a change to one
  of them it runs first, whatever its time. This is prioritizing by
  failure history (Elbaum, Malishevsky and Rothermel, IEEE TSE 2002).
  And a file that passes in more than half of the longest a file may take
  is named in the run's summary (T20), before it is stopped there.
- **T16e The rule.** WORKFLOW.md says one command before a merge, and
  trusting it; no hand-picked sets, no full rerun after a fix.

**Measured (T16b, 2026-11-14)** on a map of 165 test files and the last
five merges. By imports, #2667 (io.ts, library-store.ts) reached 229
files, 10 to 15 minutes. By the map, 145 files ran a line it changed (its
top-level lines run in every importer), and the cover was 5 files, 18 s.
#2666 (and/or in run.ts): 4 files, 9 s. #2664 and #2663: 2 files, 18 s.
#2662: 3 files, 12 s. The other files that ran the lines run after the
merge in Check main, where minutes are free (the repository is public).

**Built:** T16a #2668 (and #2672), T16b #2673, T16c #2674, T16d #2675,
T16e this rule in WORKFLOW.md (#2676). Follow-ups worth measuring once the map is
full: a top-level line (an import, a `const`) runs in every importer, so
Check main still reaches most files for a change to the core's top level;
narrowing that by which names a test's code uses is the next step if Check
main grows long. The editor's bundled tests go by imports until their
coverage can be mapped back through a source map.

What we give up: a break that only a test the cover left out would see is
caught after the merge, and one in a test due in a week, within a week,
with its culprit named. Ersagun accepted that ("we don't have to catch
everything right when they break").

## 9. 2026-11-27: lessons from Ephyra (T18)

[EPHYRA-LESSONS-2026-11-27](../reports/EPHYRA-LESSONS-2026-11-27.md) compares our
generated tests with [Ephyra](https://github.com/datadog-labs/ephyra)'s. Rows T18a to
T18g. T18a: `node ters/test/reach.ts [test]` prints, from the test map, how much of
`compiler/src` and `ters/src/lang` a test runs next to all tests, by file, and the
files it never enters (default: the generated programs, 65% and 45% on 11-27).
T18b: the Nightly's `seed` job runs the generated programs at the night's seed; a seed that
finds a difference goes into `compiler/test/fuzz-seeds.json` with the row that fixes it, replayed by
every run as a todo until that row is done.
T18c: a run that finds a difference prints its first one cut down (compiler/test/fuzz-shrink.ts,
`SHRINK=0` skips it).
T18d: `node ters/test/injections.ts` puts each past fix in `ters/test/injections/` back and checks
a test catches it and `affected.ts` picks that test (the Nightly's `injections` job). A bug fix
whose test would catch it again gets an entry: its fix reversed as `injection.patch` (implementation
files only) and `meta.json` (`bug`, `what`, `tests`).
T18e: each generated program also runs under `FUZZ_HOLDS` (default 2) random holds of Map, Set and
List, as a `.decisions` file may write them; every engine must print what the evaluator prints, and
an engine refusing a hold the chooser took is a difference too.
T18f: `node compiler/test/fuzz-reference.ts [--ref good] [seed…]` runs the generated programs on today's
evaluator and on an older commit's (a git worktree, each on its own library) and lists the answers that
differ; the Nightly's `reference` job compares with the day-old main. A difference is a meaning that
changed: a bug unless a DONE.md row says it was meant.
T18g: ters/test/edit-sequences.test.ts makes seeded sequences of MCP edits (replace, rename, comment,
undo) on copies of examples; after each, a refused edit changed nothing, the kept check says what a
check from scratch says, the saved files read back the same, and an undo gives back the program; two
sequences from one start merge as merge-files.ts should. A broken law is cut down to the steps it needs
and kept in the file's KEPT list, a todo naming its row. The Nightly's `seed` job runs it at the night's seed.
I4004: ters/test/backwards-questions.ts makes small random calls and asks for the inputs from the result.
A solved answer, run forward, must give the result, and a search that ends must have an answer the
original inputs fit; ters/test/backwards-random.test.ts checks 40 at one seed. A rule missing from
relate.ts mostly breaks neither, as the search just gives up or goes on, so the Nightly's `backwards` job
(ters/test/backwards-reference.ts, ten minutes at the night's seed) also compares with the day-old main:
an answer lost or a search that no longer ends is red, with the seed and the command that asks again.
