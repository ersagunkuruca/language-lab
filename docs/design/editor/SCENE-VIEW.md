# Scene view: picking what the game drew (design note for BACKLOG G21, 2026-11-28)

Stage 6 of the game plan ([GAME-READINESS-2026-11-17](../../reports/GAME-READINESS-2026-11-17.md)),
go from Ersagun on 2026-11-28. Row G21 asks for the game's frame drawn
beside the graph, and a click on it that picks an entity. Half of that is
there already: a page that renders (FRAMES.md) runs in the side column,
beside the graph, and draws every frame. The missing half is the pick. A
click on the picture should say which thing it hit, which list of the
game's state that thing is in, and which definitions draw it. G22's
inspector then edits what was picked.

## What engines do

- **An id buffer** (Unity's scene picking, Unreal's hit proxies, Blender's
  selection buffer): the scene is drawn once more, each object in a colour
  that is its id, and the pixel under the cursor is read back. This is
  exact for any shape, because it is the drawing itself.
- **Rays against bounds** (physics raycasts, three.js `Raycaster`): a ray
  from the eye is tested against each object's bounds or mesh. It needs
  the shapes on the CPU, and the same transform the vertex stage did.
- **A separate scene view** (Unity, Godot): an editor camera, apart from
  the game's own view, where clicks pick and the game's input doesn't run.

## What a Ters frame already gives

A frame is a value (FRAMES.md): passes, each a list of draws, each draw a
mesh, a list of instances and two functions. The editor's page keeps the
latest frame it drew for each canvas (frame-render.ts). raster.ts already
draws any frame on the CPU, by calling each draw's vertex function for each
instance's corners, and filling the triangles.

So the id buffer costs nothing new. It is raster.ts drawing the latest
frame once more, at the click, keeping for each pixel the nearest (pass,
draw, instance) instead of a colour. That's the same drawing as the GPU's,
with depth, `discard` (a fragment with no answer) and the vertex
functions' own placing, so a pick never disagrees with the picture. It runs
only on a click, not every frame. Only the pixel under the cursor
matters, so triangles whose box misses that pixel are skipped before
any fragment is asked.

What it hits is an instance: an item of the draw's instance list, a value.
That is the entity, as ENTITIES.md writes one (an item of the world's
lists or pools). Which list of the state it lives in is found by walking
the page's state for the instance list itself: a draw over `s.birds` gets
the very list the state holds, so the walk finds its path (`birds`), and
the instance's index is its index there. A draw over a list the frame
made (`kept(s.birds, near)`, a list of one `[s]`) has no path. The pick
then names the draw and the instance, and says the list was made in the
frame.

## In the editor

- **Pick**, a toggle under the page. While it is on, a click on a canvas
  that renders goes to the pick, not to the game, and the page keeps
  running. A separate paused copy would show a frame the game has already
  moved past. Esc or a second press turns Pick off.
- **What was picked** shows under the page, as one line and the value:
  the state's path and index (`birds 1,204`), or the draw's place and the
  instance's index when the list has no path, then the instance printed
  as Run prints values. The draw's vertex function is selected in the
  graph, so the definitions that place and colour the thing are one click
  away.
- **Outline.** The picked instance is drawn once more over the picture, in
  the editor's selection colour, for as long as it stays picked, read again
  from each new frame by its pass, draw and index (G21d2), so a list the
  frame made is outlined too.

## Not in G21

- Lists that stay on the GPU between ticks (G13b, rain's drops) have no
  values on the CPU to pick from. Their draws are skipped by the pick and
  named as such (`drops: on the GPU`). Reading one instance back is a
  later row if a game needs it.
- Paint pages (marks drawn on a 2D canvas) are not frames. Picking a mark
  by its box is easy to add after, if a page asks for it.
- Editing what was picked is G22. Keeping the game's state across an edit
  is G24.

## Steps

1. **G21a** this note.
2. **G21b** `pickedAt(frame, width, height, x, y, call)` in raster.ts:
   the nearest (pass, draw, instance) under a pixel, or none, with tests
   against frames whose drawing frames.test already checks (overlapping
   instances with depth, a discarded fragment, a texture pass that is
   never picked).
3. **G21c** Pick under the page. The page keeps each canvas's latest frame,
   and that frame's pick, where the editor can read it, a click picks, and
   what was picked shows. The pick is the page runtime's own raster.ts: a
   compiled page runs with a runtime of its own, whose textures the
   editor's copy of raster.ts can't see. Tried on rain-page, the one page
   in the picker that renders.
4. **G21d1** The path in the state and the draw's vertex function. The
   picked list is looked for in the page's kept cells by identity, breadth
   first, so the nearest holder names it (`cell › field › field`); a list the
   frame made has no place. The vertex function is the evaluator closure's
   lambda, or the id a compiled draw's site now carries; Show selects its
   definition in the graph.
5. **G21d2** The outline of the picked instance from each new frame: the
   same pass, draw and place in the list, its corners placed again by the
   vertex function alone (raster.ts `outlineOf`, no fragment asked). The
   mesh's rim, the edges only one triangle has, is stroked on a canvas over
   the page's that no press reaches.

## Credits

The id buffer is Unity's and Unreal's scene picking (Unreal calls it hit
proxies), and OpenGL's selection mode before them. Juan Pineda's edge
functions (1988) are what raster.ts fills triangles with, as noted there.
