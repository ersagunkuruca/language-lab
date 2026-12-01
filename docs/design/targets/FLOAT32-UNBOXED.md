# A Float32 is its number in compiled JavaScript (C373)

## Why

The Float32 type (L286) is a type of one variant with one field, a
Float64 rounded to binary32 at every step. C already holds it by value
as a `float` (c.ts `binary32`). WebAssembly holds it as a struct.
Compiled JavaScript holds it as an object of its own:
`new K5(Math.fround(x))`, read back as `(x.f0 ?? x.fields[0])`.

rain's drop is a record of four Float32s and an Int, so every drop is
five objects. Ersagun's 2,000,000-drop run on 12-01 started late. A heap
sample of the page's first 5 s on SwiftShader shows:

| where | allocated |
|---|---|
| `scattered`'s fresh drops (`f6`) | 394 MB |
| a cons list of the 2,000,000 indices (`int range`) | 107 MB |
| the list of drops as an array, for the first frame (`fromList`) | 130 MB |
| the drops packed into words for the GPU (`wordsOf`) | 96 MB |
| `remainder`'s answers (a list of one) | 55 MB |

The collector takes about 1.2 s of that start. Any page that computes
with Float32 on the CPU pays the same cost each time it makes one.

## What changes

In the core IR, before JavaScript is written (core-js.ts), a Float32
type becomes `f64`, wherever it appears:
- as a value's type;
- as a field;
- as a list's or an array's item;
- as a parameter or a result.

The record it was becomes its field:
- making `float32(x)` is `x`;
- reading its field is the value itself;
- a match on it binds the value.

The number is already rounded where it is made (`Math.fround`), and
every operation on a Float32 rounds again, so nothing about the
arithmetic changes. Two Float32s are equal exactly when their numbers
are, as before.

## Where a Float32 still meets an object

Compiled code reads a record's fields as `f0 ?? fields[0]` because a
record can come from outside it: from the evaluator, a host, an event, a
bake, a worker's message, or a cell's value written by the runtime. Each
of these places either has to box the number or unbox the object:
- **Into compiled code.** Values typed Float32 come from the runtime:
  cell reads, decoded bakes, worker answers (`Ye`/`Bu` rebuild
  `{tag, fields}`), and events. They are unboxed where they enter:
  `typeof v === "number" ? v : v.f0 ?? v.fields[0]`. This happens once
  per value, not once per read.
- **Out of compiled code.** These are the runtime's generic functions
  that walk a value by its tag: show, structural equality and hashing in
  Maps and Sets, the bake encoder, a worker message's encoder (`he`),
  and a cell's write. Each one is either given the value boxed, at a
  call whose type says Float32, or taught that an untagged number where
  the type says Float32 is one. The first is local to core-js; the
  second spreads into the runtime. Box at the call, unless a call site
  turns out to be hot.
- **GPU packing.** The leaf paths (`Leaf.path`) step through the
  Float32's field. They drop that last step, and `leafOf` reads the
  number. gpu-maps.ts `rebuilt` already treats a Float32 leaf as `f64`.

## Steps

- **C373a** (done, compiler/test/float32-boundaries.test.ts). This is a
  static list of the runtime calls given a value whose type holds a
  Float32, in the five programs that use one. hail's Float32s never reach
  the runtime.
  - **rain and rain-page:** cells (`cells.cell` and `cells.write`, with a
    deep path whose field positions step into a Float32's field), the
    frame's draw (`frame.draw`, which packs a drop's leaves for its
    vertex), and the slide's map (`map.worth`, which sends the drops to
    the GPU or the workers).
  - **sparks and mnist-page:** the array operations (`array.*`) on arrays
    whose item is or holds a Float32, which core-js prints inline, and
    mnist's cells.

  So the boxing lives in four places, not throughout the runtime:
  - a cell's deep paths lose the step into a Float32;
  - the frame's and the GPU's leaf paths lose it too;
  - the workers' answers come back as numbers already, since the workers
    run the same compiled code;
  - arrays of Float32 hold numbers, which is what a Float32Array would
    hold.
- **C373b** (done). core-js prints making a Float32 as its number and reading
  its field as the value itself; a Float32 variable starts at 0. The IR
  keeps the record, so the GPU analyses, the cells' deep paths and the
  other targets are unchanged. Where the runtime walks a leaf path into
  one (branches-rt.ts `leafOf` and `madeLike`, the draws' packers in
  gpu-draws.ts `packsOf`, and the frames' `part`/`fieldOf`), a number met
  where the path steps into a Float32 is that Float32. Rain at 2,000,000
  drops, its first 5 s on SwiftShader: 1,210 MB allocated before, 531 MB
  after, and the collector's share about 1.8 to 3.2 s before against 1.0
  to 1.2 s after (a busy machine, two runs each).
- **C373c.** Only if a boxing call shows up in a profile: teach that
  runtime function about the number.
- **C374** (done). Held as numbers, a record's Float32 fields are V8's
  double fields, held as their first value was. Rain made drops with a
  whole 0 in a field and later one with a fraction, which retired the
  drop's hidden class, so each of the 2,000,000 drops migrated when the
  first frame packed it (800 to 1,200 ms, 30 ms before C373). core-js now
  makes each class with a number field once where it defines it, its
  numbers fractions, and keeps that record on the class (`$first`): not
  kept, its hidden classes are collected with it.

The int range and `remainder` lists in the table are separate costs, not
part of this row.
