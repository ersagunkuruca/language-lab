# flock-page: Flock

Not a game: 300 birds in a 120 m box, drawn in 3D. Each
bird looks only at the birds within ten metres and does three things:
keeps apart from the nearest, flies the way they fly, and stays with them.
A point that roams the box draws the whole flock after it, and the walls
push back. Out of that come the swirls and the long ribbons.

Drag the sky with a finger or the mouse to turn and tilt the camera, or
click it and use the arrows or WASD. It turns slowly by itself while
nothing turns it.

The birds are a list of records, flown 30 times a second. Each tick
asks std's `neighbours` for the birds within ten metres of each bird,
and each bird reads only those. The program says what it wants, every
pair within reach; the compiler finds them on a grid of 10 m cells
(L280g), so a bird is compared only with the birds in its own cell and
the 26 around it. The picture is canvas marks drawn in perspective: each bird two
triangles, a wing each side of its body, swept back from its nose and
turned along its flight in 3D, its wingtips a little raised. A canvas mark
has no triangle, so each triangle is painted as four lines across it, each
as thick as its quarter of the triangle shows deep, and outlined in the
night's colour so a bird stays apart from the one behind it. The birds are
painted farthest first, paler the nearer they are, over the floor's grid,
the box's edges and all their shadows on the floor.

The page flew 2,000 birds until 2026-12-15, each a short line; that read as
a blur, so it flies fewer, larger, bird-shaped ones.
compiler/gaps/flock still flies thousands, for measuring. Each frame runs the ticks the time since
the last one holds, two at most.

compiler/gaps/flock is the same flock without the page, for measuring
(GAPS.md, game round 3). Both were written through the MCP by
`/mnt/project-files/game-g7/flock.ts`, a driver kept in the project files.

Credits: the birds flock by Craig Reynolds's boids ("Flocks, herds and
schools", SIGGRAPH 1987), each looking only at the birds within reach,
found on a grid of cells (Jon Bentley, Donald Stanat and E. Hollins
Williams, "The complexity of finding fixed-radius near neighbors", 1977); random numbers by Stephen Park and Keith Miller's minimal
standard generator (1988); a fixed step after Glenn Fiedler's "Fix Your
Timestep!" (2004).
