# shapes-page: Shapes

Circles and bars fall into a box, one every half second, bounce, roll
and settle into a pile. Drag across the box to push them; a fast push
throws them about. Each shape stays forty seconds, then fades, so the box never fills.

It shows rigid bodies written as plain records and lists (BACKLOG G19,
RIGID-BODIES.md). Each tick finds which shapes may touch by std's
`neighbours` (a grid), then solves every touch by sequential impulses,
ten passes. Each touch keeps what it pushed last tick and starts the next
tick from it, so a pile rests instead of jittering. That state is an
ordinary `Map` from the two shapes' numbers to the push, carried in the
page's state like any other value.

A bar is twice as long as it is thick. Whether it touches another is
found by separating axes, each bar's two sides tried as the line between
them, and where by clipping the face that meets the other against its
sides, so a bar lying on another touches at two points and stays level.
The floor and the walls are bodies nothing moves; so is the pointer,
whose speed is found from where it was the tick before.

A shape falling fast would be found touching the floor only once it is
well into it, and pushing the overlap out would throw it back up. So the
floor is looked for as far below a shape as it may fall in a tick, and a
touch found before the two meet lets the shape come as near as it is
apart and no nearer (speculative contacts). That stops a falling shape
dead where it meets the floor, so the floor's bounce is given after the
ten passes, in one more pass over the touches that were pushed and hit
hard (Box2D v3's restitution step).

The same physics, with a `main` that piles a thousand discs, is
`compiler/gaps/hail`, raced against hand-written C by
`compiler/gaps/bench-hail.ts` (GAPS.md game round 5).

Credits: sequential impulses after Erin Catto ("Iterative dynamics with
temporal coherence", GDC 2005; "Fast and simple physics using sequential
impulses", GDC 2006) and his Box2D Lite, the overlap pushed out as Jürgen
Baumgarte stabilised constraints (1972); the bars' touches by separating
axes (Stefan Gottschalk, Ming C. Lin and Dinesh Manocha, "OBBTree", 1996)
and clipping (Dirk Gregorius, "Robust contact creation for physics
simulations", GDC 2013; Box2D Lite); speculative contacts after Paul
Firth (2011) and Erin Catto ("Continuous collision", GDC 2013), their
bounce after Box2D v3's restitution step (Erin Catto, MIT licence); a fixed
step after Glenn Fiedler's Fix Your Timestep (2004); random numbers by
the ZX81's generator (Sinclair Research, 1981).
