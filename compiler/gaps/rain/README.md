# rain

rain-page as a benchmark (GAPS.md game round 6, BACKLOG G27): the round
of stages 3 and 4, compute and data kept on the GPU, and lights. The
program is `examples/rain-page` as it was on 2026-11-28 with its drops
and three lamps (#3576), before the fireflies, the wall, the hail and the
fronds: 20,000 drops, each tick one map over them (a compute kernel, the
drops kept on the GPU between ticks), and a frame of one pass with two
draws, the glass with its lamps' glow summed over a list and every drop
a small square.

`compiler/gaps/rain.ideal-gpu.js` is the same rain written by hand for
WebGPU. `node compiler/gaps/bench-rain.ts` counts what each asks of the
GPU; `GPU=1 node compiler/gaps/bench-rain.ts 20000 200000 2000000` times
both on a real GPU.
