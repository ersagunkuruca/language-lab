# What the compiler takes for granted

To make fast code the compiler leaves out questions whose answer it thinks it
knows: this Int is small, nobody else holds this array, this call can't fail.
It isn't told where it is wrong. The program just gives a wrong answer, and
for most of these facts every example can print the right thing all the same.
In December 2026 a list's tree was taken to have a small size, all 135
programs agreed before and after, and only reading the change caught it.

So each fact is listed here with why it holds and what notices when it
doesn't. "Notices" was tried, not guessed: the fact was made false in the
compiler, and the test failed. The programs named are in
[`compiler/test/assumed/`](../../../compiler/test/assumed/), each run on the
evaluator, compiled JavaScript, C and WebAssembly by
`assumed-programs.test.ts` and `assumed-programs-2.test.ts`.

**A pass that assumes something new** adds a row here, a program that asks for
the case where it would be wrong, and is tried once with the fact made false.
Look first for a way to share: a list appended to itself 60 times has 2^60
items in 60 cells.

## Numbers

| Taken for granted | Where | Why it holds | Noticed by |
| --- | --- | --- | --- |
| An Int's range is known, so its sum or product isn't asked whether it is large (JavaScript, WebAssembly) | `int-ranges.ts` | Each range is worked out from written numbers, remainders and sizes, and joined over every branch and call | `ranges`, `doubled`; an i31 taken one bit too wide: `int-ranges.test.ts` |
| The remainder of a number not below 0 is the machine's | `int-ranges.ts` | The same ranges | `ranges` |
| A Map's or a Set's size is a small Int | `prelude-ids.ts` `TREE_SIZES` | Every item is a node in memory, and no library function puts a node in a tree twice. Not so for a list's tree | `doubled` |
| A loop's count stays below 2^62 | `untagged-ints.ts` | It starts below 2^61 and steps by less than 2^31, so passing 2^62 takes over 2^30 steps, and then it stops with a reason | `counts`, `maps` |
| A narrow loop's sums stay in an int64 | `narrow-loops.ts` | Its counts are asked, each round, to be below 2^30, and intervals show the rest | `narrow` |
| A Float64 found finite isn't asked again | `finite-checks.ts` | It is bound once, and a finite number stays finite. Two at most 2^1000 have a finite sum | `finite`, `stops` |
| A sum of squares below a bound is finite | `late-checks.ts` | It can't be below 0, so an infinite one or a NaN is on the other side of the comparison | `stops` |
| A divisor that isn't 0 has an answer | `signs.ts` | Only until it is rounded: `x * x` can be too small for a Float64. The compiler asks again with rounding (I2038) | `assumed-facts.test.ts` |
| A count kept as a byte is from 0 to 255 | `array-view.ts`, `c.ts`, `wasm-rt.ts` | Asked at every write; the first other number makes the array whole again | `arrays`, `lets` |

## Arrays and records

| Taken for granted | Where | Why it holds | Noticed by |
| --- | --- | --- | --- |
| A sum or difference of two of a loop's counts fits an int64, and one that isn't a small Int is past the end of any array (C) | `positions.ts` | A count is a small Int, under 2^62 either way, and no array has 2^62 items | `positions`: cut to 32 bits, or taken the wrong way round |
| A walk's places are all in the array | `checked-once.ts` | The first and the last are asked once, and the last without overflow | `walks` |
| Nobody else holds a value, so it is changed in place | `holders.ts` | One holder is lost where a value is given twice, read after it was given, captured, or lent and kept | `fresh`, `arrays`, `lets`, `maps`, `recs` |
| A function given a record counts each part it takes out, and the caller frees what it lent | `c.ts` `lent` | Lent only where nothing in it is kept or changed; taking out a Map, an array or a record holding one is keeping it (I2055) | `threads-handed`, with each count taken away in turn |
| A call marked as last is the last thing its function does | `inline-small.ts`, `chosen-parts.ts` | A helper put in place in its caller loses the mark (`untail`) | `last-call` |
| An array made a list to be an array again is that array | `round-trips.ts`, `written-arrays.ts` | A tree's items are the list it was made from, and a function is given the array only for an input it does nothing else with (I1613) | `arrays-handed`, `round-trips` |
| A state in a cell is what passing it along gives | `state-cells.ts` | Only where no rest but with state's own is kept in the program, and no search changes the state (I1610) | `state-cells.test.ts` |
| A definition's array that is kept is never written into | `owned-arrays.ts` `keptConstants` | It is kept only where every write in place is still to an array nobody else holds with it kept, and later passes ask with that known (I1611) | `consts`, `consts-lists` |
| An array's buffer stays where it is for a round of a loop (JavaScript) | `open-arrays.ts` | A round is followed in order, and anything that might move the buffer ends it | `open`, `fresh` |
| A field given back as it was read needn't be written (JavaScript) | `unchanged-columns.ts` | The value is the one read from the same array and place, and nothing but reads touched the array between (I3015) | `fuzz-loops-2.test.ts`, seed 7001 |
| A loop printed inside the loop that calls it never leaves the outer one (JavaScript) | `core-js.ts` `nestedLoop` | Each way it answers goes through `leave`, which leaves its own block (I3016) | `nested`, `fuzz-loops-2.test.ts` |
| A value written out whole is never freed or changed | `c.ts` `laidOut` | Its count is 0, which no drop lowers and no change in place accepts | `static`, `arrays`, `doubled` |
| The newest version of a shared array can be copied out and written in place from then on (JavaScript) | `array-view.ts` `replaceIn` | The older versions keep the old array and its notes, which are no longer added to, and every later write goes through the one holding the copy | `versions`, `owned-arrays.test.ts`: the older array written as well, a note left out, or none copied |

## Text

| Taken for granted | Where | Why it holds | Noticed by |
| --- | --- | --- | --- |
| A text grows in place | `c-rt.ts` `text.concat` | Only where it has one holder, or by one atomic step into room no text sees | `text` |
| A place in an all-ASCII text is its byte | `c-rt.ts` | It has as many characters as bytes | `json` |
| The byte remembered for a character is right | `c-rt.ts` | The text never changes, and the pair is written in one step | `json` |
| A piece's ends are in the text | `c-rt.ts` | Both are cut to the text's length | `text` |
| A text's size fits a uint32_t | `c-rt.ts` `LAB_TEXT_MAX` | Asked wherever a text is made (I2040) | `assumed-facts.test.ts` |

## Threads

A run that is right can still be right by luck, so these tests also run under
the C compiler's thread sanitizer, which reports what two threads used at once
(`raced` in `c-harness.ts`).

| Taken for granted | Where | Why it holds | Noticed by |
| --- | --- | --- | --- |
| Only one thread is in here: a plain `static` in the C has one user | `c.ts`, `c-rt.ts` | Anything work on the threads can reach is each thread's own, given as an input, atomic or behind a lock. What is left belongs to the world and the page, which only the main thread touches (I1606) | `threads`, `c-threads.test.ts`, `c-draws.test.ts` |
| Nobody else is changing this array or Map: a push takes the free slot after its items, a put or a read of an older version changes the newest one's table | `c.ts` (`lab_array_push`, `lab__change`, `lab__reroot`) | Checked where it runs: a count with its shared bit, or none taken (0), is one other threads may hold, and it is copied first (I1606) | `threads-shared` |

## Failure

| Taken for granted | Where | Why it holds | Noticed by |
| --- | --- | --- | --- |
| A call always answers, so it isn't asked whether it did | `answering.ts` | Its body has no failure outside a search, nor has any function it calls | `fails`, `finite`, `json`, `maps` |
| A call moved before a loop can't stop the program, so a loop of no rounds still ends | `can-stop.ts`, asked by `hoist.ts` | Nothing it reaches uses a Float64 that may have overflowed or calls `stop with`: the definitions it names, and the orders, sums and ways to show of the types in it | `lifted`, `hoist.test.ts`: the rule taken out, or a type's own order not followed |

## The library

| Taken for granted | Where | Why it holds | Noticed by |
| --- | --- | --- | --- |
| A library function the compiler knows by id is still that function | `prelude-ids.ts` | The build stops at an id that names nothing in the library (I2035) | `prelude-ids.test.ts` |

## Tried and not a fact

`holders.ts` says a closure's own first input may have more than one holder.
Saying it has one changes no answer. That input is always the function itself,
nothing writes into a function, and what it captured is followed apart from it.

## Planted, and noticed by nothing

Ten faults were planted in the newest passes on 12-31 (I2043). The random
programs noticed eight. For these two no program is known that would:

- `open-arrays.ts`: an array write put off to the end of a loop's turn, when
  the new array is read before that (the check of `reads1`). The check that a
  write may move past what follows it refuses the same loops, as far as tried.
- `unchanged-columns.ts`: a column that a loop writes back unchanged, when the
  value written was read at another place (`r.j === j.i`).

A change to either check needs a program aimed at it first.
