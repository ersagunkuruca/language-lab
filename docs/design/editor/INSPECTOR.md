# Inspector: editing what the game holds (design note for BACKLOG G22, 2026-11-29)

Stage 6 of the game plan ([GAME-READINESS-2026-11-17](../../reports/GAME-READINESS-2026-11-17.md)).
Row G22 asks for an entity list and an inspector, where a picked entity's
fields are edited with the editor's number scrubbing. G21's scene view
([SCENE-VIEW.md](SCENE-VIEW.md)) gives the pick: which item of which list,
and where that list lives in the page's state.

## What engines do

- **Unity's Inspector**: a selected object's components, each a list of
  fields. A number's label is dragged to change it, while the game plays.
  Changes made in play mode are undone when play stops.
- **Godot's remote scene tree**: the running game's nodes, listed beside
  the editor, and any one of them inspected and edited live.
- **Unity's Hierarchy, Unreal's World Outliner**: every entity in the scene,
  listed, where a click selects it, the same as a click in the scene view.

## What Ters already gives

A game's state is a cell, or a few cells (`now = cell(start)`). The tick
writes the next state into it. The views that read it run again. A pick
(G21d1) names the instance's list by the cell and the fields down to it,
and the item's place in that list. So the place of any field of a picked
item is a path into a cell: fields, then the item, then fields. That is
the `Step[]` that `Cells.write(cell, value, at)` already takes. It is the
same write a page's own handler makes, so an edit from the inspector is a
change the game sees on its next tick. No new mechanism is needed.

## In the editor

- **The inspector** replaces the value printed under the page with the
  item as a tree of its fields. The fields are named by the item's case,
  and nested records fold. The tree is read again from each new frame, by
  the same place the outline follows, so the values move as the game runs.
- **Numbers scrub.** Each number field drags sideways the way a number
  literal does in the graph (scrub.ts: the same rate, the same Shift and
  Alt, and Escape to undo). A click types the number in. Each move writes
  the cell at the field's path. A list kept on the GPU (G13b) can't be
  written, and says so.
- **Not saved.** An edit changes the running state only, as Unity's play
  mode does. Restart puts the start back. Keeping a state across a change
  to the code is G24. Writing a tuned number back into the program is G23's
  tables, or a literal edited in the graph.
- **The entity list** lists the lists in the state, each with its path and
  count (`now › drops, 12,000`). It is found the way a pick's place is
  found: breadth first from the cells, with lists not walked into. Opening
  one pages through its items, a hundred at a time. A click on an item picks
  it: it is outlined, and the inspector shows it.

## What a place can't follow

An item is followed by its index, as the outline is. When the list drops
an item before it (a drop hits the floor), the index then names the next
one. Ters values have no identity of their own. A game that keeps ids, a
Pool (L280f) or a Map, can be followed by its key (`Step` `{ key }`) instead.
That is the inspector following a key where the list has one, a later
step if a game needs it.

## Steps

1. **G22a** This note.
2. **G22b** The inspector: the picked item as a tree of named fields, read
   again from each new frame.
3. **G22c** Edits: a number field scrubs or is typed, and writes the page's
   cell at its path. The new state copies only the path down to the field
   (scenePick.ts `setAt`): records as they were made, an array, or a list's
   cells up to the item, the rest shared. A list read from an array or kept
   as a view isn't written, and says so.
4. **G22d** The entity list: the state's lists, their counts, their items
   paged, and a click that picks an item. The item is found again in the
   state by its list's fields when chosen, and a canvas whose latest frame
   draws that list (by identity, raster.ts `pickedOf`) outlines it; one no
   frame draws is inspected without an outline.

## Credits

The dragged number label is Unity's Inspector (credited for the graph's
scrubbing, E272). The live tree of a running game is Godot's remote scene
tree.
