# rain-page: Rain

Rain on a window on a bright afternoon, a park behind it. Drops strike
the glass all the time, about 85 a second, each tick five chances of one,
so they come steadily and never in a burst. Most are small beads, more of
them tiny; one in fifty is a big splash.

Drops that touch merge. Each tick every drop looks at the drops within
twice the biggest radius (`neighbours`), finds which of those touching it
is biggest, and is taken in by it; the drop that takes others in keeps
their volume (radius cubed), and its place and speed become theirs weighed
by volume, so a bead barely moves a big drop but two of a size meet in the
middle, and the step across that a merge makes carries on as drift, so a
running drop sways toward the drops it takes in.

Each drop has a grip of its own, how firmly the glass holds it: a drop
bigger than its grip lets go is pulled down, so middling drops slide too,
slowly, while one of the same size with a firmer grip waits. A drop runs
faster the bigger it is, but its speed levels off at a top speed however
big it grows; now and then it catches for a moment, and it drifts a little
across. Running down, it takes in the beads in its way and now and then
leaves a little of itself behind as a small drop, more often the bigger
and faster it is, so a running drop stops growing and its trail holds
only a few small drops until the rain fills it again. Drag across the
glass to wipe it.

Each drop is a small lens: the park seen through it upside down and wide,
darker toward its rim, with a glint. The park is an HDR picture, its sun
tens of times brighter than its sky, and the page rolls bright light off
toward white (1 − e^(−exposure · light)) before the screen's gamma.

## The pictures

The program holds two pictures, `sky data` and `view data`, as bytes in
base64 text, so the page and the editor have them with nothing to read.
Both come from Greg Zaal's Rooitou Park HDRI (Poly Haven, CC0:
https://polyhaven.com/a/rooitou_park), its 1k `.hdr`, made by
`node examples/rain-page/sky.ts rooitou_park_1k.hdr > pictures.json`.
The sky is every direction a drop can bend the light from, 200° across
and 140° up, one texel a degree; the view is the window's own 75° view,
blurred a little, as behind a glass the eye is focused on. A byte is 0 to
255, so each part c of the light is kept as √(c / (1 + c)) and the page
gives it back as s² / (1 − s²).

The night rain of 20,000 drops that was this example until 2026-12-15,
the subject of the GPU rows G12 to G15a, is kept unchanged for their tests
as `compiler/test/programs/rain-gpu`. Rain's hail and its lights became
examples of their own in the rain split (G28): `shapes-page` and
`lights-page`.

Credits: the park is Greg Zaal's Rooitou Park HDRI (Poly Haven, CC0).
Prior art: drops on glass that merge and slide, clearing a trail through
the small ones, as in Lucas Bebber's Rain & Water Effect Experiments
(Codrops, 2015,
https://tympanus.net/codrops/2015/11/04/rain-water-effect-experiments/).
Random numbers by Park and Miller's minimal standard generator (1988); a
fixed step after Glenn Fiedler's Fix Your Timestep (2004).
