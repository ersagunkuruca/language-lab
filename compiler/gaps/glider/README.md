# glider: the glider as a benchmark (G29g)

The game of `ters/examples/glider-page` (G29a to G29e) run as a program,
for GAPS.md game round 7. It makes the land (129 by 129 corners, each lit
by the low sun with a walk toward it for shadows), prints the sum of
their light, then flies the first course with the right key held the
whole time (the glider circles and slowly comes down, crashes, and
starts over) for n ticks (3,600 when not given), logging every 600:
where the glider is, the rings flown, whether it is down, and how high
the 240 motes have risen in all.

`node compiler/gaps/bench-glider.ts` runs it against glider.ideal.js
and glider.ideal.c, the same game written by hand. Every way's lines
must agree.

Built from the page by /mnt/project-files/game-glider/g29g.ts (a
project file, not in the repository): main replaced, and `lit sum`,
`risen sum`, `line` and `flew` added.

Credits: the game is after Nintendo's Pilotwings (1990), an influence.
