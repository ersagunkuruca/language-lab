# The evaluator on rain-page's wall texel, 2026-11-29

[REVIEW-2026-11-29](reviews/REVIEW-2026-11-29.md) §3 asked for a profile:
rain-page's `back wall` took 481 s in the evaluator against 2.1 s
compiled to JavaScript, about 25 ms a texel. This note says where a
texel's time went, what was fixed (L281m), and what is left. It follows
[INTERPRETER-SPEED-2026-11-21](INTERPRETER-SPEED-2026-11-21.md).

## How it was measured

`wall texel` called 800 times through `makeRunner`, in node 22 in this
container, warm, with `node --cpu-prof`. The script is not committed.

## Where a texel went

A texel traces 64 rays to the lamps and 32 short ones round it. Each ray
is tested against the pots and leaves inside `first(… / …, else …)`: the
division can fail, so the test is a search.

Inside a search the evaluator runs in continuation-passing style (run.ts
`searchNode`). Every call was a `callSearch`: each argument worked out
with a closure for what follows, the builtin called through a list made
for its one value, and that list walked. A ray's products and
differences are a few dozen such calls. A direct run (L281j) does the
same arithmetic as plain JavaScript, but a direct run stops at the
search's edge.

| part, share of the run | before | after L281m |
|---|---|---|
| `handledDirect` and all under it (the searches) | 33.8% | 14.7% |
| `callSearch` itself | 12.7% | under 1% |
| the collector | 6.9% | 4.2% |

## What was fixed (L281m)

A call inside a search whose parts are literals, names, fields read and
one-valued number builtins is now worked out directly, with no
continuation made (run.ts `quickOf`). Where a builtin can't say (a
division by 0, an overflow, a number that isn't a Float64 or an Int in
range) the direct try gives up and the search works the call out as
before, so a failure, a choice among the inputs and exact numbers behave
as they did (ters/test/search-quick.test.ts).

| | before | after |
|---|---|---|
| a texel | 26.2 ms | 14.9 ms |
| `back wall`, 160 × 120 | 481 s | 264 s |
| `probe light` | 19 s | 11.2 s |
| `leaf field` | 3.7 s | 1.2 s |
| rain.test.ts (its wall at 16 × 12, #3632) | 124 s | 109 s |

## What is left

After the fix a texel's time is the tree walker's own, spread thin
(self time):

| where | share |
|---|---|
| a number builtin called directly (run.ts, the two-input call of L281j) | 14.5% |
| a function called: its inputs put in a new scope (`target`) | 13.5% |
| a name found by walking its scope | 9.4% |
| the quick path of L281m | 6.1% |
| `enter` | 5.6% |
| + and − through invertible's `eval` (expr.js) | 4.8% |
| the collector | 4.2% |

No single part is 10% of what compiled code saves: compiled JavaScript
is still about 125 times quicker on the wall. The two leads, neither
built:

1. **Names by place, not by walk.** L281k measured this on flock at 2.0
   cells a read and closed it. Here a ray test sits under more lets, and
   the walk is 9.4%. A slot per name in a frame per call is how Lua and
   CPython keep locals (Ierusalimschy, de Figueiredo and Celes, "The
   Implementation of Lua 5.0", 2005). It changes every `Direct`, so it
   is a redesign of the direct run, not a row.
2. **+ and − without the port object.** They run through invertible's
   balance (`at[ins[0]] = x; solve(at)`). A direct `(x, y) => x + y` for
   the forward direction would take most of the 4.8%.

Neither is proposed now. The page never runs the evaluator on the wall
(build-web bakes it compiled), and tests shrink what they bake (#3632).
The next step that would pay is running a value compiled where the
evaluator is used for speed, which is the compiler's job already.
