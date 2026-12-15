# rain-gpu: rain-page for the GPU tests

`ters/examples/rain-page` as it was on 2026-12-15, before the rain demo
became a daytime simulation whose drops merge (and so whose tick is no
longer one map over its drops). Kept here, unchanged, as the subject of
the GPU rows' tests: G12 (the slide as a compute kernel of words),
G13 (the drops kept on the GPU between ticks), G14 (culling, through its
Closer button) and G15a (the lamps, a list a fragment reads).

20,000 Float32 drops on the glass at night, three lamps behind it. Each
tick is one map over the drops; the frame is one pass with two draws.

Credits: random numbers by the ZX81's generator (Sinclair Research,
1981); a fixed step after Glenn Fiedler's Fix Your Timestep (2004).
