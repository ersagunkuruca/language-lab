# lights-page: Lights and panes

A room seen from its open front, a little down from eye height: a tiled
floor, pale walls, a grey ceiling, four square pillars from floor to
ceiling, and five panes of tinted glass standing on the floor, each
turning slowly. Three lamps, warm, cool and white, wander among them on
slow paths of their own: across the room, up and down, nearer and
farther. Each pillar's shadow swings round as a lamp passes, and each
pane throws its colour on the floor and the walls behind it. Drag on
the canvas to take the lamp seen nearest the pointer and move it, at its
own depth in the room; let go and it goes on along its path from there.

Every pixel is traced on the GPU (one draw over the whole canvas; its
fragment function lowers to WGSL). The ray from the eye meets the floor,
a wall or the ceiling, or a pillar first (the slab test). There, each
lamp's light falls off with the distance squared and:

- the pillars shadow it softly: the way to the lamp is marched, each
  step as long as the nearest pillar is far, keeping the narrowest the
  way gets for how far along (sphere tracing, a soft shadow as Íñigo
  Quílez marches one), so the shadow's edge widens away from the pillar;
- each pane the way crosses colours it with its tint, over an edge as
  soft as a small bulb's half shadow (by similar triangles: how far the
  pane is from the place for how far it is from the lamp).

Then the panes the eye's ray passes through tint what is behind them,
their thin rims show, the bulbs shine where they are in front of what
the ray meets, and the light is brought within what the screen shows by
Reinhard's operator.

Before 2026-12-16 this was a flat wall with pillars painted on it, its
openness baked, sparks of light drifting in front and panes casting
shadows through shadow maps. What it couldn't show was where anything
was. That program is kept unchanged as `compiler/test/programs/lights-gpu`
for the GPU tests of baking, shadow maps, the sparks' grid and depth.

Credits: every pixel traced through the scene after Turner Whitted
("An improved illumination model for shaded display", 1980); the pillars
met by the slab test (Timothy L. Kay and James T. Kajiya, "Ray tracing
complex scenes", SIGGRAPH 1986); their soft shadows by sphere tracing
(John C. Hart, "Sphere tracing", 1996) as Íñigo Quílez marches a soft
shadow ("Soft shadows in raymarched SDFs", 2010); the light brought
within the screen by Reinhard's operator (Erik Reinhard, Michael Stark,
Peter Shirley and James Ferwerda, "Photographic tone reproduction for
digital images", SIGGRAPH 2002); the panes spread by Martin Roberts' R2
sequence ("The unreasonable effectiveness of quasirandom sequences",
2018); a fixed step after Glenn Fiedler's Fix Your Timestep (2004). The
room, the program and the pane's soft coloured shadow are our own.
