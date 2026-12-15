# lights-page: Lights and panes

A dark room: a back wall with plain pillars in front of it, lit by three
lamps, each travelling on its own slow path, so the shadows and streaks
past the pillars swing round. Twelve panes of tinted glass stand at
their own depths and turn slowly, and sixty sparks of light drift among
them. Drag to move the nearest lamp; let go and it goes on along its
path from there.

It is the example of light in the GPU rows (BACKLOG G15 to G18, G26).

The back wall's openness is baked (G16, G17; BAKING.md, LIGHTMAPS.md):
32 short rays round each place of it find the pillars near, darkening
the corners. That is 160 × 120 places, and the compiler bakes `back
wall` to a file the page carries. The lamps' light on it is worked out
as the room is drawn, wherever they hang: from each place the room
marches toward each lamp past the pillars, as for the sparks below, so
the shadows are soft and move with a lamp.

The panes are drawn with depth (G26): see-through, since their colours
have an alpha, so each is tested against the depth but writes none, and
they are made farthest first so each is drawn over those behind it.
The lamps hang in front of the panes, and each has a shadow map (G15c,
LIGHTS.md): a pass before the picture draws the panes as the lamp sees
them, carried on to the back wall, keeping for each place the nearest
pane's depth and its tint. Where a pane is in a lamp's way, the lamp's
light on the wall, and on the panes behind it, comes through coloured by
that pane, so each pane throws a coloured shadow on the wall that slides
and grows as the lamp moves. The pillars stand a little in front of the
wall, so their shadows fall away from each lamp.

The sparks are a list made each tick, each a small light with its own
reach. The room sums the light of those within reach of each place
(`within reach`, G15b), which the compiler makes one loop over the
sparks, each tested where it is, with a grid of them by place built on
the GPU each tick, so a pixel tests only those filed in its own cell
(G15b2). Each spark casts a soft shadow past the pillars (G18c, G18d): the
room marches from a place toward the spark, as toward a lamp, each step as long as the
nearest pillar is far, reading the pillars' distance from `pillar
field`, a 256 × 192 picture of it baked as the wall is.

Every draw is on the GPU: their vertex and fragment functions lower to
WGSL.

Credits: the wall's openness baked as Quake's lightmaps were (id
Software, 1996), its corners darkened after Sergei Zhukov,
Andrei Iones and Grigorij Kronin ("An ambient light illumination model",
1998); the pillars found in the way by the slab test (Timothy L. Kay and
James T. Kajiya, "Ray tracing complex scenes", SIGGRAPH 1986); the
lamps' and sparks' soft shadows by sphere tracing (John C. Hart, "Sphere tracing",
1996) the pillars' distance as Íñigo Quílez marches a soft shadow ("Soft
shadows in raymarched SDFs", 2010), the distance kept as samples (Sarah
F. Frisken, Ronald N. Perry, Alyn P. Rockwood and Thouis R. Jones,
"Adaptively sampled distance fields", 2000); the panes at their depths
with a depth buffer (Edwin Catmull, 1974), see-through ones after the
opaque as engines keep a transparent queue; the panes' shadows by shadow
maps (Lance Williams, "Casting curved shadows on curved surfaces",
SIGGRAPH 1978); a fixed step after Glenn Fiedler's Fix Your Timestep
(2004).
