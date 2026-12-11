# glider-page: Glider

Fly a paper glider through four rings in order, then land on the pad
before dusk. The next ring is gold, flown rings are green, and the rest
are white. A landing counts only on the pad, after every ring, under
16 m/s and with the wings level. Touching the ground anywhere else is a
crash, and the flight starts over a second and a half later. The light
lasts three minutes and dims over the second half. When it's gone the
flight ends.

The glider only comes down: nose down to gain speed, nose up to trade
the speed back for height, and too slow it stalls and the nose drops.
Left and right lean it, and leaning turns it.

This is the 3D game Ersagun chose on 2026-12-11 for the held Game rows
([GAME-3D-2026-12-11](../../../docs/design/GAME-3D-2026-12-11.md)).
Built so far: the flight (G29a), and the course, the landing and dusk
(G29b). Thermals (G29c) and the hills baked (G29d) come next. Until
thermals come, the course is flown on one long glide from 210 m, so
every ring sits lower than the last.

- **Flight:** a fixed step of a sixtieth of a second. The speed changes
  by gravity along the nose and drag against the square of the speed. The
  heading turns by g·tan(bank)/speed, as a level turn does. The pitch
  settles back to a glide with no key held.
- **Hills:** `height(x, z)`, a sum of six round hills and a gentle roll,
  sampled on a 65 by 65 grid into a mesh. Each corner carries how
  squarely its slope faces the low sun.
- **Rings:** a ring counts when a tick's step crosses the ring's plane
  inside its rim (a segment against a disc). Each ring is a torus mesh
  made in Ters and drawn at its own place and turn.
- **Picture:** one pass with depth. The hills and the glider are drawn
  through a chase camera, in perspective with w set to the distance so
  that the GPU clips what's behind the camera. Everything fades into the
  haze with distance, and dusk is a see-through quad drawn over it all.

Credits: a course of rings flown in order and ending in a landing, as a
game, after Nintendo's Pilotwings (1990), an influence. The page's
credits line says the same.
