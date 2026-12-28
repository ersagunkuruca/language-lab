# arm: Two-joint arm

Drag the hand, and the shoulder and elbow follow.

The program says where a pose puts the hand (`hand place`), and nothing
about how to find a pose for a hand (robotics calls that inverse
kinematics). `poses(place)` is the `Space` of every pose with the hand
there, and `nearest in` asks it for the one nearest to the pose the arm is
in, so the joints turn as little as they can. The elbow keeps bending the
way it bends. Beyond its reach the arm stretches towards the pointer.

BACKLOG L424f. Tested by `test/arm.test.ts`.
