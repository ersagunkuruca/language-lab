# glider-page: Glider

A paper glider over rolling hills in the late afternoon. It only comes
down: nose down to gain speed, nose up to trade the speed back for
height, and too slow it stalls and the nose drops. Left and right lean
it, and leaning turns it. Touching the ground ends the flight, and a
second and a half later it starts over.

This is the first step (G29a) of the 3D game Ersagun chose on 2026-12-11
for the held Game rows ([GAME-3D-2026-12-11](../../../docs/design/GAME-3D-2026-12-11.md)).
The course of rings, the landing and the dusk clock come next (G29b),
then thermals (G29c) and the hills baked (G29d).

- **Flight:** a fixed step of a sixtieth of a second. The speed changes
  by gravity along the nose and drag against the square of the speed. The
  heading turns by g·tan(bank)/speed, as a level turn does. The pitch
  settles back to a glide with no key held.
- **Hills:** `height(x, z)`, a sum of six round hills and a gentle roll,
  sampled on a 65 by 65 grid into a mesh. Each corner carries how
  squarely its slope faces the low sun.
- **Picture:** one pass with depth. The hills and the glider are drawn
  through a chase camera, in perspective with w set to the distance so
  that the GPU clips what's behind the camera. Both fade into the haze
  with distance.

Credits: a course of rings flown in order and ending in a landing, as a
game, after Nintendo's Pilotwings (1990), an influence. The page's
credits line says the same.
