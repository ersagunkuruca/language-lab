# liquid-page: Liquid

A liquid that floats on the bare page. A few slow wells drift about and pull
it into one body that leans, pinches and rounds itself again, and four drops
circle it, dip in and tear away. Holding the pointer pulls the liquid to it
and turns what it holds from one ink to the other, blue to orange or back.
Four sizes have 8,192 to 524,288 grains; it opens at 131,072, which take
6.5 ms a frame on an RTX 40 card.

The liquid is a plain list of `Grain` records. A step is two maps over it.
The first finds how crowded each grain is by the grains `within reach` of
it: the more crowded, the harder they push, and a second push near each
grain keeps any two from meeting. The second map moves each grain by its
neighbours' pushes, some of their speed, the wells and the hand. Where
grains are sparse they pull a little and don't push, which holds the liquid
together. Eight steps make a frame.

Grains let mix would end as speckle. So a grain with few of its own ink
around it takes on a neighbour's: the inks meet in clean lines however long
the page runs. Every few seconds a patch turns over by itself, so neither
ink wins.

Nothing in the program says where it runs. Both maps capture the list they
map, and each neighbour fold reads a grid the compiler makes (G32,
[GPU-DATA](../../../docs/design/targets/GPU-DATA.md)). `liquid-page.decisions`
holds the two maps `GPU close`: a kernel's divisions and square roots are
close to the CPU's, not the same, so the compiler doesn't put them there
unasked. The list then stays on the GPU from step to step and is drawn from
there. Without WebGPU a step compares every pair of grains, which is far
too slow at these sizes (I5004), and the page says so.

The picture starts as a film: every grain a soft spot in a small texture.
Blurred a little and then a lot, the film says how the surface leans at a
place, as if the liquid were round, and so how light it is there. Then every
grain draws a dot in one flat tone of its ink, deep, full, pale or nearly
white, by that light and a number of its own. No tone is ever mixed: the
grains do the shading. The canvas is cleared to the page's own colour, so it
has no edge.

Credits: the crowding, the second push up close and its use for a liquid
after Simon Clavet, Philippe Beaudoin and Pierre Poulin, "Particle-based
viscoelastic fluid simulation" (SCA 2005), stepped more simply here, with
no springs; the grid filed by atomic counts and sorted, which the compiler
makes, after Simon Green, "Particle simulation using CUDA" (NVIDIA, 2010).
The Blood language's site (Anomaly, 2026) has a liquid to pull as its demo;
that idea, and a liquid that floats free with drops circling it, shaded by
dots its grains carry and lit as something wet, follow it. None of its code
is used.
