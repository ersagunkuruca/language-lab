# liquid-page: Liquid

A marbling bath. Five dyes fill it, slow currents fold them into veins, and
every second or so a drop of fresh dye falls in and spreads. Moving the
pointer combs the dyes, and pressing pours gold. Four sizes of bath hold
8,192 to 524,288 grains; it opens at 131,072, which take 6.6 ms a frame
on an RTX 40 card.

The liquid is a plain list of `Grain` records. A step is two maps over it.
The first finds how crowded each grain is by the grains `within reach` of
it: the more crowded, the harder they push, and a second push near each
grain keeps any two from meeting. The second map moves each grain by its
neighbours' pushes, some of their speed, the currents and the hand. Eight
steps make a frame.

Grains let mix would end as speckle, an even mud. So a grain with hardly
any of its own dye around it takes on a neighbour's: the dyes meet in clean
lines however long the page runs, and thin veins last.

Nothing in the program says where it runs. Both maps capture the list they
map, and each neighbour fold reads a grid the compiler makes (G32,
[GPU-DATA](../../../docs/design/targets/GPU-DATA.md)). `liquid-page.decisions`
holds the two maps `GPU close`: a kernel's divisions and square roots are
close to the CPU's, not the same, so the compiler doesn't put them there
unasked. The list then stays on the GPU from step to step and is drawn from
there. Without WebGPU a step compares every pair of grains, which is far
too slow at these sizes (I5004), and the page says so.

The picture is three passes. Two draw every grain as a soft spot into a
film: how much of each dye is at a place, and how high the paint stands
there, pale dyes above dark ones. The last draws each place's share of dyes
toward the greatest, so they meet in a clean line, and lights the slopes
between high and low as wet paint under a window.

Credits: the crowding, the second push up close and its use for a liquid
after Simon Clavet, Philippe Beaudoin and Pierre Poulin, "Particle-based
viscoelastic fluid simulation" (SCA 2005), stepped more simply here, with
no springs; the grid filed by atomic counts and sorted, which the compiler
makes, after Simon Green, "Particle simulation using CUDA" (NVIDIA, 2010).
The look is that of marbled paper, *ebru* in Turkish: dyes dropped on a
bath and combed. The idea of a liquid to stir as a language's demo is the
Blood language's site's (Anomaly, 2026), and so is lighting it as something
wet; none of its code is used.
