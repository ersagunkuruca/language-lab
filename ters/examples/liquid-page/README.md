# liquid-page: Liquid

A block of dyed liquid falls into a tank, breaks against the far wall and
settles in layers. Drag to stir it. Four sizes of tank hold 8,192 to
524,288 grains.

The liquid is a plain list of `Grain` records. A step is two maps over it.
The first finds how crowded each grain is by the grains `within reach` of
it: too crowded pushes them apart, too sparse pulls them together, and a
second push near each grain keeps any two from meeting. The second map
moves each grain by its neighbours' pushes, some of their speed, gravity
and the hand. Eight steps make a frame.

Nothing in the program says where it runs. Both maps capture the list they
map, and each neighbour fold reads a grid the compiler makes (G32,
[GPU-DATA](../../../docs/design/targets/GPU-DATA.md)). `liquid-page.decisions`
holds the two maps `GPU close`: a kernel's divisions and square roots are
close to the CPU's, not the same, so the compiler doesn't put them there
unasked. The list then stays on the GPU from step to step and is drawn from
there. Without WebGPU a step compares every pair of grains, which is far
too slow at these sizes (I5004).

A bigger tank is wider and taller in grains, with less gravity, so the
grains at the bottom carry the same weight. Its waves take longer to cross.

The picture is two passes: every grain drawn as a soft spot of its dye into
a film, then the film cut where it is thick enough, and lit along its edges.

Credits: the crowding, the second push up close and its use for a liquid
after Simon Clavet, Philippe Beaudoin and Pierre Poulin, "Particle-based
viscoelastic fluid simulation" (SCA 2005), stepped more simply here, with
no springs; the grid filed by atomic counts and sorted, which the compiler
makes, after Simon Green, "Particle simulation using CUDA" (NVIDIA, 2010).
The idea of a liquid to stir as a language's demo is the Blood language's
site's (Anomaly, 2026); none of its code is used.
