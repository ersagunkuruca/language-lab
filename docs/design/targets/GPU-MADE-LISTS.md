# A list kept on the GPU is made there (C376)

## Why

On Ersagun's run of rain at 2,000,000 drops (12-02, after C374 and C375),
the first frame came at about 700 ms. By hand it came at 283 ms.

Before that frame there is one task of about 470 ms. It makes the
starting drops:

    drops = map(int range(n), scattered)

A profile of that task on SwiftShader (662 ms here) splits it like this:
- 166 ms in the program: the library's `map` (`po`/`bo`) calling
  `scattered` on each index;
- 467 ms in the collector: the 2,000,000 drops, the 2,000,000 cells of
  the int range's list, and the map's list.

Then the first tick packs the drops (24 MB) and sends them to the GPU.
They never come back, because the drops are a resident field (G13b,
gpu-resident.ts): only the slide's kernel and the draw read them.

So the CPU builds two million records only to pack them into words for a
buffer.

## What changes

A list written into a resident field and made as
`map(int range(n), f)` is made on the GPU when the page's frames draw
with WebGPU. In that case:
- `f` has a kernel of words (gpu-maps.ts): it takes an Int and gives a
  record of Float32 and Int leaves, the same leaves as the field's items;
- one dispatch of n threads runs the kernel, with item i being i itself,
  and writes the items' words into a new buffer;
- that buffer is the list, a `GpuItems` (gpu-device.ts), as the slide's
  answers already are.

Nothing is made on the CPU: no records, no list of the int range, no
24 MB send.

The meaning is the same:
- `f` is pure, and the GPU's arithmetic is the CPU's (the same `inexact`
  check and `.decisions` close as the slide's kernel).
- Where the frames don't draw with WebGPU (no WebGPU, the device not yet
  there, or the field held on the CPU), the list is made on the CPU as
  today.
- Read back (`GpuItems.items()`), each item is made as a record of the
  field's item type. core-js gives the runtime one such record to make
  them like, a zero of the type, since there is no item to copy.

## Where it lives

- **gpu-resident.ts:** a write into a resident field whose value is
  `map(int range(n), f)` is a made site. It is resident as the slide's
  sites are. Its kernel's out leaves must be the field's leaves.
- **gpu-maps.ts:** a made kernel takes no item buffer and computes
  `lab_item = gid`; otherwise it is `recordKernel` with an Int item.
- **core-js.ts:** such a call is printed as
  `R.madeOnGpu(site, n, f, like, () => <the map as today>)`.
- **branches-rt.ts:**
  - `madeOnGpu` makes the GpuItems when `framesOnGpu()` and the device
    is ready;
  - its pipeline is asked for when the page loads (C375). If the
    pipeline isn't ready yet, the call waits for it once, as a Pending,
    as the slide's first run does;
  - otherwise it runs the CPU path.

## Steps

- **C376a** (done). A made site found and its kernel emitted (gpu-resident.ts,
  gpu-maps.ts), listed by a test on rain and rain-page, with no change
  at run time.
- **C376b** (done). core-js and the runtime make the list on the GPU. A
  browser test (gpu-maps.test.ts G13b) checks that rain-page's starting
  drops made there, read back, are the CPU's bit for bit, and that no
  drop is ever sent. How it landed:
  - The page waits for the list as it starts: main throws a Pending,
    which is asked again from the start (core-page.ts `startCorePage`
    runs main in `cells.attempt` and mounts once it's ready). The
    editor's preview, which can't wait yet, makes the list on the CPU
    (cells.ts `mountedWaiting`).
  - The list's buffer is from the slide's pool (`pool`), so the next
    tick writes into it (G27b).
  - A frame drawn without WebGPU reads the list made again as written
    (`GpuItems.cpu`, raster.ts).
  - Here on SwiftShader at 2,000,000 drops: no start task over 50 ms
    and no drops sent, with the first frame at about 400 ms.
- **C376c** (done). Ersagun's run after #3777, 2,000,000 drops: the
  first frame at 260 to 307 ms against 257 ms by hand, no start task over
  50 ms, no drops sent, the GPU's steady time 4.3 to 4.5 ms.

The tick's own start task (about 157 ms before) no longer shows as a
long task on that run.
