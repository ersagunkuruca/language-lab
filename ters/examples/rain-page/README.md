# rain-page: Rain

Rain on a window at night: 20,000 drops on the glass, three lamps
glowing behind it. Most drops are small beads that cling where they
strike; one in thirty-two is big and runs down, now and then catching,
drawn long with its tail above it. Each drop is a small lens: the lamps'
light seen through it from the side away from them, a glint, a darker
rim. Drag across the glass to wipe the drops away; the rain strikes the
glass again elsewhere. Closer looks at the glass's middle two, then four
times as close, then at the whole glass again; at four times most drops
are outside the picture, which is what culling (G14) skips.

It is the example of the GPU rows G12 to G14. Each drop is a record of
Float32s, as a graphics card keeps them, and each tick is one map over
the drops, so the tick can run as a compute kernel (G12) on data that
never leaves the GPU (G13). The picture is one frame with two draws: the
glass behind, one quad, and every drop, a small square shaded as a lens.

Every product in a drop's slide is by a power of two, so it is exact
(the drops' sizes too, and where a new one strikes: each of across and
up two seeds' spots, one halved, added and wrapped, as the generator's
neighbours fall in rows). A GPU may fuse a·b + c into one rounding; with
exact products that gives the same Float32 as the CPU, so a kernel's
drops are the evaluator's.

Both draws go to the GPU: their vertex and fragment functions lower to
WGSL. The slide is a compute kernel too (G12b), each drop crossing as
five words, and the page runs it there once the GPU is the quicker
(G12d). The drops are kept on the GPU between ticks (G13): slid by the
kernel and drawn from its buffer, made there at the start (C376).

The lamps are a list of three records, made each tick as they flicker,
and the glass's fragment function sums their glow over the list (G15a,
LIGHTS.md), as each drop's does for its lens. The list goes to the GPU
as a storage buffer, its length then each lamp's three numbers, so one
shader serves any number of lamps.

Rain's hail and its lights are examples of their own since the rain
split (G28): `shapes-page` (the physics) and `lights-page` (the light).

Credits: random numbers by the ZX81's generator (Sinclair Research,
1981); a fixed step after Glenn Fiedler's Fix Your Timestep (2004).
