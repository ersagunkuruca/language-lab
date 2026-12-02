# lights-page: Lights and panes

A dark room: a back wall with plain pillars in front of it, lit by three
lamps that flicker each on its own. Twelve panes of tinted glass stand
at their own depths and turn slowly, and three hundred sparks of light
drift among them.

It is the example of light in the GPU rows (BACKLOG G15 to G18, G26).

The back wall's light is baked (G16, G17; BAKING.md, LIGHTMAPS.md).
Each lamp is a bulb, so each place on the wall sees a share of 64 points
on it, and the pillars' shadows are soft; 32 short rays round each place
darken the corners. That is 160 × 120 places, seconds of work, and the
compiler bakes `back wall` to a file the page carries, so the page loads
in a fraction of a second. Its red, green and blue are each lamp's
light, so the room still flickers each lamp each tick.

The panes are drawn with depth (G26): see-through, since their colours
have an alpha, so each is tested against the depth but writes none, and
they are made farthest first so each is drawn over those behind it.
Each lamp has a shadow map (G15c, LIGHTS.md): a pass before the picture
draws the panes as the lamp sees them, keeping for each place the nearest
pane's depth and its tint. A pane is lit through by each lamp that
reaches it; where a nearer pane is in the way, the light comes through
coloured by that pane.

The sparks are a list made each tick, each a small light with its own
reach. The room sums the light of those within reach of each place
(`within reach`, G15b), which the compiler makes one loop over the
sparks, each tested where it is, with a grid of them by place built on
the GPU each tick, so a pixel tests only those filed in its own cell
(G15b2). Each spark casts a soft shadow past the pillars (G18c, G18d): the
room marches from a place toward the spark, each step as long as the
nearest pillar is far, reading the pillars' distance from `pillar
field`, a 256 × 192 picture of it baked as the wall is.

Every draw is on the GPU: their vertex and fragment functions lower to
WGSL.

Credits: the wall's light baked as Quake's lightmaps were (id Software,
1996), its soft shadows by distributed ray tracing (Robert L. Cook,
Thomas Porter and Loren Carpenter, SIGGRAPH 1984) over points spread by
Martin Roberts's R2 sequence ("The unreasonable effectiveness of
quasirandom sequences", 2018), its corners darkened after Sergei Zhukov,
Andrei Iones and Grigorij Kronin ("An ambient light illumination model",
1998); the pillars found in the way by the slab test (Timothy L. Kay and
James T. Kajiya, "Ray tracing complex scenes", SIGGRAPH 1986); the
sparks' soft shadows by sphere tracing (John C. Hart, "Sphere tracing",
1996) the pillars' distance as Íñigo Quílez marches a soft shadow ("Soft
shadows in raymarched SDFs", 2010), the distance kept as samples (Sarah
F. Frisken, Ronald N. Perry, Alyn P. Rockwood and Thouis R. Jones,
"Adaptively sampled distance fields", 2000); the panes at their depths
with a depth buffer (Edwin Catmull, 1974), see-through ones after the
opaque as engines keep a transparent queue; the panes' shadows by shadow
maps (Lance Williams, "Casting curved shadows on curved surfaces",
SIGGRAPH 1978); a fixed step after Glenn Fiedler's Fix Your Timestep
(2004).
