# Data that stays on the GPU (design note for BACKLOG G13, 2026-11-27)

Stage 3 of the game plan ([GAME-READINESS-2026-11-17](../../reports/GAME-READINESS-2026-11-17.md)),
after G12. Its example is examples/rain-page: 20,000 Float32 drops slid by
one map a tick and drawn as 20,000 instances. Since G12b the slide can be
a WebGPU kernel (gpu-maps.ts). Each tick still sends the drops up (five
words a drop, 400 KB), runs the kernel, reads the drops back (400 KB), and
the frame then sends them up again as the draw's instances. The CPU only
carries the drops from one GPU job to the next. This note says how they stay
on the GPU instead, and how answers stay the evaluator's.

## What others do

- **Arrays on the device** (JAX, CuPy, PyTorch's `cuda` tensors): an array
  made by a kernel stays in GPU memory. A host read copies it back, and
  blocks or is awaited (`jax.device_get`, `.item()`).
- **GPU particles** (Unity's VFX Graph, the WebGPU compute-particles
  samples): the particles live in a storage buffer. A compute pass updates
  it, and the draw reads the same buffer by instance index. The CPU never
  sees a particle.

A Ters program names no buffer (NO EXPLICIT SELECTION). So the compiler
finds where a list can live on the GPU, and the runtime keeps it there.

## Which lists stay

A list stays on the GPU when everything that reads it can read a buffer:

- the item list of a map or keep that has a kernel (gpu-maps.ts), as a
  G12 page's handler sends away;
- a draw's instance list (gpu-draws.ts);
- the field of a record it is put in and taken out of again (rain-page's
  `Pane.drops`), when every other read of that field is one of the above.

A list anything else reads (a fold on the CPU, a view's `sum`, an equality,
a show) is held on the CPU, as today. This is BACKLOG G13's "a column only
kernels and draws touch". It's decided per field of a record type, by
walking every read of the field in what main reaches, the way
pool-shapes.ts finds the jobs a pool's items are given. A list built on the
CPU (`start pane`'s scattered drops) is sent up once, when a kernel or a
draw first takes it.

## The value: a list held on the GPU

At run time such a list is a `GpuItems`: the buffer of its items' words
(the kernel's output, a leaf a word, as G12b lays them out), the count, and
the item's class, which the answers are made of if it is ever read. A
kernel given a `GpuItems` binds its buffer as its items and writes a new
one. A draw given one binds it as its instances. Nothing is copied. The old
buffer is freed when the field is written again and no other value holds
it.

A read on the CPU that the compiler didn't foresee can't happen, because a
list with such a read stays on the CPU. Tests and the editor's value
viewers do read one: they await `items()`, which maps the buffer back.

## Answers stay the evaluator's

A kernel gives an item back when it can't work it out as the CPU would: an
Int past 32 bits, an Int made a number past 2²⁴, a step budget run out
(wgsl.ts's `lab_fuel = -1`). Today the CPU then works that item out from
the item it still has. With the items on the GPU it has none. So:

1. The kernel also counts the items it gave back, in a 4-byte buffer.
2. The tick waits for that count, 4 bytes, not 400 KB (the handler's
   Pending, as G12b's map waits for its answers).
3. If the count is 0, the new buffer is the field's. If it isn't, the
   runtime maps the old buffer back, works the given-back items out on the
   CPU, and sends the fixed items up. That costs a readback, and only on a
   tick that has one.
4. The steps: a function that surely ends takes none outside a budget
   (C179), so a total map spends nothing. A map that may not end still
   reads back its steps (n floats), because the handler's budget must
   come out as the evaluator's.

So every answer is the evaluator's, bit for bit (G12's exactness, and
G12c's `GPU close` where a person held it so).

As built in G13b, a tick always read back each item's steps (n floats,
80 KB for rain-page's drops against 480 KB of answers and steps); since
G13c3 a kept tick reads back 12 bytes, the steps summed on the GPU. Where
one was given back, the answers come back too and the tick's list is an
ordinary one, sent up again by the next kernel or draw that takes it. The
4-byte count, for a map that surely ends, is left for G13c.

## Steps

- **G13a** (done, gpu-resident.ts): find the lists that can stay, per
  record field (a pass beside pool-shapes.ts).
- **G13b** (done, gpu-device.ts, gpu-resident.ts `keptOnGpu`,
  branches-rt.ts, gpu-frame.ts): one device for a page's kernels and
  frames; `GpuItems` from a resident map's kernel, taken by the next
  tick's kernel and bound by the draw as its instances. The draw is
  told the layout of every leaf of an instance, in the kernel's order, so
  the kernel's buffer is its instances as it is (a draw whose instance isn't
  the kernel's answer leaf for leaf keeps the list on the CPU). Lists stay
  only while the frames draw with WebGPU. The program's decisions say so
  as a placement entry (`Pane's drops: GPU between ticks; among CPU, GPU
  between ticks`), and a person can hold one on the CPU.
- **G13c** (done): what a kept list costs where it isn't
  kept. G13c1: the kernel's steps aren't filled before a run; every item's
  run writes its own. G13c2: the draw reads the leaves it needs by their
  place (pipeline constants, gpu-draws.ts `kept`), so an ordinary list of
  drops sends the 3 words the vertex reads and a kept one is bound as its
  5. G13c3: a kept tick's steps are summed on the GPU (how many were
  given back, and the others' steps as a 64-bit sum, branches-rt.ts
  `SUMMED`): 12 bytes come back, not 4 an item; the steps and answers
  only where an item was given back.
- **G13d**: rain-page measured: CPU time a tick and bytes moved, against a
  hand-written WebGPU rain.

## Who holds a kept list (I394, 2026-11-30)

A kept tick's answers are a new list, and the one before used to be freed
only when the JavaScript collector found it unreachable. The list is a small
object, so it never did: rain at 20,000 drops held 154 MB after 80 s. Now
the runtime frees it by who holds it, not by age.

- **Only cells hold one between events.** gpu-resident.ts already keeps a
  list on the GPU only where a value holding its record goes to the page's
  cells, to the field again, or to definitions. It now also asks that a
  function capturing such a value is only called or continued with (a
  map's rest), never kept in a value: a button's handler holding an old
  pane would keep its list on the CPU. So when no handler runs, a list is
  held by cells or by nothing.
- **Cells count.** Each write of a cell, and each cell made, counts the
  kept lists in the old value and the new (gpu-device.ts `cellHolds`),
  looking through records only: a list's cells and other cases' values
  can't hold one. A value too big to look through, or a function in a
  cell, and nothing goes back from then on (the collector frees them, as
  before).
- **Freed when no handler runs.** At the end of the cells' flush, with no
  handler running (a GPU wait keeps its batch open), every list made since
  or let go by its last cell, and held by none now, goes back
  (`cellsQuiet`). A handler that slid the drops twice frees the middle
  list; one taken back frees what it made. An attempt taken back writes
  its cells back, so the counts come back too.
- **Back to the kernel.** A list's buffer, and the run's small ones (its
  items sent up, steps, the job, the captures, the sum and the readback),
  wait by site, size and use, two of a kind at most (branches-rt.ts
  `bufferOf`, `returned`). The next tick writes into the buffer of the
  list before last. A freed list's `items()` refuse.

Rain-page's test (gpu-maps.test.ts, G13b) makes no buffer after its
fourth tick; it made six a tick before.

## A tick that doesn't wait for the GPU (G27a, 2026-12-04)

A kept tick (G13b) sends the slide's kernel, then waits for 12 bytes to
come back: how many items the kernel gave back, and the steps the others
spent (G27c). The handler throws a held wait (`Pending`), and the tick's
pane exists only once `mapAsync` answers, a frame or more after the
submit on a GPU. So rain can't tick faster than a readback, and a frame
can't hold two ticks. By hand nothing comes back (GAPS game round 6, RA1).

Those 12 bytes answer two questions. Once G27d is done, rain needs to ask
neither:

- **Steps.** A page's handler runs under a budget (html.ts, a million
  steps), and the kernel's steps are taken from it. But compiled code
  spends steps only where it may not end, in a loop or a recursion
  (`lab_fuel` in the kernel's code, gpu-maps.ts). A kernel whose code
  spends none adds nothing to the budget, so its sum is 0 and needn't be
  read.
- **Given back.** An item is given back when the kernel's run of it says
  no answer (`lab_none`: a checked Int operation that overflowed, a
  division by zero, a failed match) or runs out of its fuel (2²⁴ steps an
  item). A kernel that spends no steps can't run out, so it can give an
  item back only where its code sets `lab_none`.

**The change.** A kernel that spends no steps and never sets `lab_none`
reads nothing back. Its dispatch is submitted and the tick goes
on with the answers as a `GpuItems` at once, with no wait. This needs
the device and the pipeline in hand, which they are from the page's load
(C375). The validation scope is still popped, but no longer waited for.
If it reports an error, the site leaves the GPU for later ticks and the
error is logged. The first run of a site still waits, as it does now, so
a mistake in the bindings shows before any tick goes on without waiting.
A kernel that can give an item back waits as it does now.

**Rain's slide can give an item back.** `next seed`,
`first(remainder(75 · (s + 1), 65537), else 1) − 1`, checks `+`, `·` and
`−` for overflow. The seeds stay in [−1, 65535], so none of the checks
can trip. G27d leaves them out: int-ranges.ts gets a range per record
field, the join of what every make of the record puts there, worked out
with the functions' inputs until nothing changes. The kernel then checks
only what a range doesn't cover. With G27d, rain's slide can't give an
item back, and its ticks don't wait.

**Not built: checked a tick late.** A kernel that can give an item back
could still go on at once and be checked a tick later, redoing that tick
on the CPU when an item was given back. But by then the next tick has
run from its answers, handlers may have written cells from them, and a
frame has drawn them. Redoing a tick means taking all of that back, which
is an attempt across events that the page doesn't have. No example needs
it once G27d lands, so it waits for one.

Steps:
- **G27a1 (done):** no readback for a kernel that spends no steps and never
  sets `lab_none` (branches-rt.ts `gpuMap`; gpu-maps.ts says which
  kernels those are). A test kernel with no checks ticks with no
  `mapAsync`.
- **G27d (done):** a range per record field (int-ranges.ts), and the kernel's
  checks left out where a range shows they can't trip. Rain-page's
  ticks then read nothing back.

## A kernel that reads its neighbours (G32, 2026-12-28)

A liquid's grain is pushed by the grains near it, so its step is
`map(grains, (g) => stepped grain(g, grains, h, box))`: the map's function
captures the list it maps. A kernel took only words (Ints, Bools,
Float32s) as captures, so this map stayed on the CPU, at every pair of
grains. Now a kernel may capture one list too (gpu-lists.ts):

- **The list** is bound as its items' words. A list kept on the GPU is its
  own buffer, the same one the kernel takes its items from, so nothing is
  copied. The rule of "Which lists stay" gains a place a list may go: a
  page's map's function, as that one list.
- **The grid.** A fold over the items `within reach` of a place reads only
  those filed in the place's cell, as a draw's does (G15b2). A draw's grid
  has a thread a cell reading every item, which suits a room's sparks. A
  kernel's is filed again before every run, for tens of thousands of
  items, so there a thread an item puts it in the at most 3 by 3 cells its
  reach overlaps, wherever the cell's atomic count says. The counts lose
  the list's order, so a last pass sorts each cell: `within reach` gives
  the items in the list's order, and a fold may depend on it. Filing by
  atomic counts is Simon Green's (*Particle Simulation using CUDA*,
  NVIDIA, 2010).
- **What filing costs (G34, 2026-12-29).** Timed pass by pass on an RTX 40
  card, 131,072 grains took 20 ms a frame of eight steps (43 frames a
  second on the page), 16 of them filing the grid. Every thread read the
  grid's header with atomic loads, which wait for one another on one word.
  Now the passes read a copy of the header that isn't atomic, only the
  cells' counts are atomics, side by side, and Shell's sort (Donald Shell,
  1959) orders a cell instead of an insertion sort:

  | ms a frame | before | plain loads | and Shell's sort |
  | --- | --- | --- | --- |
  | 131,072 grains | 20.0 | 8.7 | 6.4 |
  | 524,288 grains | 122.7 | 31.3 | 24.9 |

  The grains are the same bit for bit. Of the 6.4 ms, 2.8 sort, 1.0 file
  and 2.4 are the liquid's two maps.
- **One grid for two maps (G35).** The liquid's first map finds how crowded
  each grain is and leaves it where it is, so its answers would be filed
  as its items were. The compiler sees that: it follows which of the item's
  fields the kernel hands on as given, and which of them the grid's place
  and reach read (gpu-lists.ts `keepsGrid`). Where the next map's grid is
  filed by the same functions (their text compared without second names
  for a parameter, G38), it reads the one already there. On the same
  card 131,072 grains take 4.5 ms a frame and 524,288 take 16.0. These
  times and the table's are of a liquid's first 50 frames or so, while
  neighbours are still near one another in the list.
- **The list laid out by place (G36).** Once a liquid has mixed, a grain's
  neighbours lie anywhere in the list, and reading them misses the card's
  cache: a frame takes twice as long as at the start. So where a map reads
  the list it maps, and its answers stay on the GPU, the kernel reads a
  copy of the list in the order of the grid's cells, and works through it
  in that order. The order is found by counting (items a cell, their
  running sums, then each item's place) and kept for 32 filings, since
  grains move little in one. Answers go to the item's own place in the list
  and a cell is still sorted by the list's order, so the grains are the
  same bit for bit. Sorting particles by cell so that neighbours are read
  from nearby memory is also Green's. The whole page on the same card, its
  frames run one after another without waiting for the screen, before and
  after taken in turns:

  | ms a frame | G35 | laid out by place |
  | --- | --- | --- |
  | 131,072 grains, just begun | 12 | 9.5 |
  | 131,072 grains, mixed | 19 | 10 |
  | 524,288 grains, just begun | 36 | 35 |
  | 524,288 grains, mixed | 66 | 40 |
- **A cell holds 96 items.** One with more, or places that aren't finite,
  reads every item: slower, never another answer.
- **Several runs a tick.** A tick may dispatch without waiting while at
  most two runs were unfinished (G27a), so a liquid's eight steps a frame
  would have waited six times. The limit counts handlers now, not runs.
- **More kernels are sure.** A square root inside `first(…, else …)` has
  its missing answer looked at there, so the kernel never gives an item
  back; and counting a fold's items down can't overflow.

Such a kernel divides and takes square roots, so its answers are close to
the CPU's, not the same: it needs `GPU close` in the program's decisions
(G12), and a page without WebGPU still compares every pair (I5004). A
command-line program, whose maps no kernel takes, files the list on a grid
of the same kind before the map (compiler/src/reach-grids.ts, I5004a).
compiler/test/gpu-captured-lists.test.ts steps 2,048 grains both ways: after six
steps the sums of their fields agree to 1 part in 10,000, and so do they
when what a grain feels is made to depend on its neighbours' order.

Out for now: two captured lists (WebGPU promises eight storage buffers a
stage, and one list uses seven), and places of three numbers.

**With no GPU after all (I9006).** Where the browser gives none, a map held
there is timed on the CPU for 10 ms. One that would take more than a tenth
of a second doesn't run: its handler stops, its writes undone, and the
page says why. Shorter ones run there with the same answers but for the
last bits.

**One map to the next (G32b).** A steadier liquid takes two maps a step:
one finds how crowded each grain is, the next pushes them by it. The
record written between them is gone in the lowered code, so the first's
answers never reach the kept field; a map's answers may now go to another
such map, as its items or as its list, and stay. The grid has as many
cells as there are items, up to the 128 MiB every WebGPU device can bind:
about 345,000 cells, more than half a million grains at rest need.

## What stays out

- **Async reads in views.** A view that reads a list holds it on the CPU.
  Waiting inside a view isn't something views do.
- **Pools and columns on the GPU.** A Pool's tables or a column split stay
  on the CPU for now. G12's "columns sent as they are" comes first.
