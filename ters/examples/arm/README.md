# arm: Arm on a rail

An arm with four joints slides along a rail and carries a cup. Drag its hand
or the ball, and the rest follows.

The program says only what is allowed (`possible`): where the hand is for
these joints, how far each joint bends, where the rail ends, and that no part
of the arm goes through the ball or the rail. That is a `Space` of scenes. A
switch narrows it by one more condition: the cup stands level, or the base
stays where it is. Nothing says how to find the joints for a hand (robotics
calls that inverse kinematics), or how to get round the ball.

Each frame of a drag moves the hand or the ball a little towards the pointer
and asks for the allowed scene nearest to that (`nearest in`). The hand and the
ball are measured in pixels and the joints in radians, so the arm would sooner
bend a lot than let either of them move. So it goes round the ball where it
can, pushes it where it can't, and reaches as far as it can towards a pointer
out of reach.

It is the nearest scene around the last one. With the ball in the way the arm
may stay on its side of it, though there is a way over.

BACKLOG L424f, L424j. Tested by `test/arm.test.ts`.
