# glider-page: Glider

Fly a paper glider through four rings in order, then land on the pad
before dusk. The next ring is gold, flown rings are green, and the rest
are white. A landing counts only on the pad, after every ring, under
20 m/s and with the wings level. Touching the ground anywhere else is a
crash, and the flight starts over a second and a half later. The light
lasts four minutes and dims over the last two. When it's gone the
flight ends.

Nose down to gain speed, nose up to trade the speed back for height,
and pulled up too far its wings stall and the nose drops. The keys work
as a pilot's stick (G31e): up or W pushes the nose down, down or S pulls
it up. Left and right (A and D) lean it, and leaning turns it. Nothing of this
is written as a rule: the keys only turn the elevator and the ailerons,
and the rest comes from the air's push on the glider's surfaces.

This is the 3D game Ersagun chose on 2026-12-11 for the held Game rows
([GAME-3D-2026-12-11](../../../docs/design/GAME-3D-2026-12-11.md)).
Built so far: the flight (G29a), the course, the landing and dusk
(G29b), thermals (G29c), the hills on a finer grid, shadowed and baked
(G29d1), the glider's shadow (G29d2), three courses (G29e), the desktop
app (G29f), and the flight worked out from the air's push on each surface
(G31a), and the world made half as large (G31b): the hills are a
kilometre square. The flight starts at 80 m, too low to reach the
second ring on one glide: circle in a thermal to climb.

- **Flight (G31a):** a fixed step of a sixtieth of a second. The glider
  is a rigid body: a place and a velocity, an attitude (a quaternion) and
  a spin about its own three axes. Four flat surfaces carry it, the two
  wings (tipped up 8.6° toward their tips), the tailplane and the fin.
  Each tick the air each surface meets (the glider's velocity, plus its
  spin times the surface's distance from the middle, less the rising air
  of a thermal) gives that surface an angle to the air and a speed. Lift,
  square to that air, and drag, against it, are each half the air's
  density times the speed squared times the area times a coefficient of
  the angle: in line with it up to the stall angle (20°; a real wing
  stalls nearer 15°, later is kinder to a player), with drag from
  the skin and from the lift, and blending over 6° into a flat plate's
  (lift sin 2a, drag 1.9 sin² a). The pushes move the glider and, by
  where they act, turn it. The glide settles at about 12 m/s and 11 m
  on for every metre down; the stall, the nose dropping, the turn from a
  lean and the wings coming level by themselves all come out of this.
  The keys turn the elevator (the whole tailplane, 8° either way) and the
  ailerons (2.9°, opposite on each wing), a little at a time.
- **Engine (G31c):** unseen, it pushes along the nose: 6 N always, and
  as much again as the lift is costing in drag. A plain glider loses
  about 17 m of height in a dive and a pull-up; with the engine it comes
  back to about where it started, so speed can be spent on height and
  height on speed, and only the skin's drag is lost. In still air it
  still sinks about a quarter of a metre a second (Ersagun 2026-12-15:
  help the player, don't lose their energy).
- **Hills:** `height(x, z)`, a sum of six round hills made rough by four
  layers of smooth noise (G31f, Ersagun 2026-12-16: more detail), each
  half as wide and half as high as the one before, from 110 m swells
  of 9 m to 14 m bumps. The noise is value noise: a height fixed at
  each whole-numbered corner by scrambling whole numbers (exact in
  Float32 too, so the GPU, which reads `height` to lay the pad, the
  motes and the shadow, agrees with the CPU), blended smoothly between
  them, each layer turned so no two line up. Around the pad the land is
  levelled to the pad's height, blending back over 80 m. All of it is
  sampled on a 129 by 129 grid (`land`, an Array of corners). Each
  corner carries its height and how brightly the low sun lights it: how
  squarely its slope faces the sun, and nothing of the sun where a walk
  of 360 m toward it meets a hill (`in sun`). The mesh is made from the
  grid, and the glider touches the ground on the grid's triangles
  (`ground at`), so it touches what is drawn.
- **Baked:** `land` is the same every flight and costly to make (about
  140 ms compiled, mostly the walks toward the sun). The compiler
  weighs it and carries it made in the page instead: 133 KB, read back
  in about 5 ms (G16e1, [BAKING.md](../../../docs/design/targets/BAKING.md)).
  Nothing in the program asks for this; `ters decisions` shows the
  choice, and a person can hold it either way.
- **Rings:** a ring counts when a tick's step crosses the ring's plane
  inside its rim (a segment against a disc). Each ring is a torus mesh
  made in Ters and drawn at its own place and turn.
- **Thermals:** three rising columns, each strongest at its middle and
  fading to nothing 60 m out and above 140 m. `air(p)` is the sum of
  their lift where the glider is: air the glider flies through, so it
  meets its wings from lower down and they lift more.
- **Motes:** 240 specks of dust drifting up each column, spun around
  it, so a thermal can be seen from far off. Each tick maps the list of
  motes to the next one, and each is drawn as an instance of a small
  quad facing the camera. The map runs on the CPU for now: it is not yet
  offered to the GPU, so G12e and G12f stay open.
- **The glider's shadow:** the glider's mesh drawn a second time, each
  corner carried down along the sun's light to the ground and laid
  1.5 m above it, see-through and dark. It shows from just off the
  ground to about 75 m up, fading as the glider climbs.
- **Courses:** three, chosen under the picture. The first starts at
  80 m. The second starts at 72.5 m in thermals 85% as strong. The
  third starts at 70 m, first dips into the valley between the two
  southern hills, and must climb out of it; its last rings are low.
  Rings are 12 m round. The pad is 160 m long and 24 m wide: a glider
  floats a long way before it settles. A scripted pilot in the
  evaluator (project files, `game-glider/g31a/ap.ts`), steering only
  with the keys, wins each one, with 2:21, 1:10 and 2:25 of light to
  spare: for it the weaker air of the second costs the most.
- **Picture:** one pass with depth. The hills and the glider are drawn
  through a chase camera, in perspective with w set to the distance so
  that the GPU clips what's behind the camera. Everything fades into the
  haze with distance, and dusk is a see-through quad drawn over it all.

Credits: a course of rings flown in order and ending in a landing, as a
game, after Nintendo's Pilotwings (1990), an influence. The page's
credits line says the same.
