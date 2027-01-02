# Pick on a page's words and buttons (design note for BACKLOG I4072, 2027-01-02)

Not built. Found while changing Crew, Sheet and Board (I4061 to I4071):
Pick, under a running page, finds what a canvas shows
([SCENE-VIEW](SCENE-VIEW.md)). On a page of words and buttons it says No
canvas to pick from (I4066). To find the code of a button, one reads main
or searches for its text, and a text put together from parts can't be
searched for.

## What it would do

Pick, then a press on an element of the page, selects the call that made
it in the graph and the text, and opens the definition it is in. Of the
calls an element went through, that is the innermost one written in the
program itself: `worker row`'s `div`, neither the library's `tag` inside
`div` nor main's call of `worker row`. While Pick is on, the press doesn't
reach the page, as on a canvas.

Both ways below need the page to know which value each element was made
from. `mountHtml` (ters/src/lang/html.ts) makes one element from one Html
value, so it can keep that pair in a WeakMap, for the editor only. What
differs is how a value knows its call.

## Two ways

**A. The compiled preview keeps it.** In the editor's build of the page,
each call in the program's own definitions that gives an Html notes its id
with the value it gives, unless the value has one already. A page saved or
built has none of this, as with the ids kept for Show where it stopped
(C143). The answer is there at the press. About 300 lines over two or
three PRs: the compiler, the page's runtime, the editor.

**B. main is run again in the evaluator at the press**, with the cells as
they are now, and the same note is made there. The compiler stays as it
is. Crew runs its simulation again for this, so a press would take
seconds on the larger pages. The two runs must also make the same elements
in the same order for a press on one to find the other.

A is the one to try first.

## What could go wrong

- The compiler merges, moves and drops calls: an Html that never changes
  is made once, a small definition is written out where it is called. A
  note on each call stops some of that, so the preview could be slower
  than the built page, or differ from it. Try this first, on Crew, Board
  and Sheet: the time of an update with the notes and without.
- A call drawn by `map` leads to the one call that draws every row. Which
  item it was is known only from the values beside it.
- `classed`, `named` and the like give a new element made from another, so
  the press finds them and not the `p` inside. That is the nearest thing
  written, and ↑ Outer and the graph lead on from there.
- A `part` is made again by itself when a cell changes. Its elements are
  new, and their notes come from the run that made them.

## Prior art, to credit when it is built

Element pickers that open the source of what is pressed:
[LocatorJS](https://www.locatorjs.com) for React and others, the inspector
of Svelte's Vite plugin, Vue DevTools' "open in editor". They go by the
component and line a build step wrote on each element, as way A does.
