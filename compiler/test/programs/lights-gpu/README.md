# lights-gpu: Lights and panes for the GPU tests

`ters/examples/lights-page` as it was on 2026-12-15, before the demo was
rebuilt as a room seen in perspective (Ersagun 12-16: what the flat
scene was in 3D couldn't be read). Kept here, unchanged, as the subject
of the tests of what it exercised:

- the back wall's openness and the pillars' distance baked to files
  (G16, G17; `compiler/test/lightmap.test.ts`),
- sixty sparks summed by `within reach` over a grid built on the GPU
  (G15b2; `compiler/test/gpu-grid.test.ts`),
- see-through panes drawn with depth and each lamp's shadow map
  (G26, G15c; `ters/test/lights.test.ts`),
- soft shadows marched through a field of the pillars' distance (G18c,
  G18d).

It is not shown in the editor's examples. What it draws: a flat back
wall with pillars, three lamps wandering in front of it and twelve
turning panes of tinted glass whose coloured shadows fall on the wall.

Credits: as the example had them (see `docs/language/CREDITS.md`, the
`examples/lights-page` row of 2026-12-02): the wall's openness baked as
Quake's lightmaps were (id Software, 1996), corners darkened after
Zhukov, Iones and Kronin (1998), the slab test (Kay and Kajiya, 1986),
soft shadows by sphere tracing (Hart, 1996) as Íñigo Quílez marches them
(2010), the distance kept as samples (Frisken et al., 2000), the depth
buffer (Catmull, 1974), shadow maps (Lance Williams, 1978), and a fixed
step after Glenn Fiedler (2004).
