# Hot reload (design note for BACKLOG G24, 2026-11-29)

Stage 6 of the game plan ([GAME-READINESS-2026-11-17](../../reports/GAME-READINESS-2026-11-17.md)).
Row G24 asks that an edit recompile under the running game and keep its
state: the state is a cell, and the code under it changes.

## What engines do

- **Unity** reloads the scripts' domain after a change and serializes what
  it can across: fields of a supported type come back, the rest start
  again. In play mode the default is to wait until play stops.
- **Unreal's Live Coding** patches the changed functions into the running
  game. Objects keep their memory, so a changed layout is the risky case.
- **Erlang** keeps two versions of a module, and a process moves to the
  new one at its next call, its state carried by a `code_change` it
  writes itself.
- **Elm's time-travelling debugger** replays the events under new code,
  so the state is always what the new code makes of what was done.

The common part is that state that still fits is kept, and the rest is
said to start again.

## What Ters already does

This is most of G24, built as E279a and I109 (pagePanel.ts). After an
edit the page goes on with the last version while the new one compiles
off the editor's thread. Then the new version takes over and is handed
the cells (cells.ts `handOver`): each cell that changed while the page ran
is written into the same cell of the new version, matched by place. A
cell is carried over when its first value is the same in both versions.
When a cell was added or taken away, the page starts from the beginning
and says "Restarted". Constants aren't cells (DECIDED 11-20), so an edit
of a constant changes what the code reads and keeps the cells.

## Measured

Greenhouse (`greenhouse-page`), the editor built from main, the page
running compiled, `walk speed` edited from 1.6 to 2.4 and on:

| | time to the new page |
|---|---|
| browser, edit, first two | 9.8 s, 10.1 s |
| browser, back to a version made before | 0.35 s |
| node, the same compile fresh | 9.7 s |
| node, the same compile after one before it | 4.1-4.5 s |

In node the compile after an edit takes 1.7-2.2 s to check and choose
representations, 1.0-1.5 s to lower, 0.45 s to print the page as
saved and 0.35 s to print the preview's. In the browser each compile
had a worker of its own, made for it and stopped after it, so every
edit's compile was a fresh one: none of the checks, choices or lowering
kept from the last compile was there.

No "Restarted" was said, but the state wasn't kept: played for a while,
dawn 1:16 away, the edited version showed it 1:29 away, its night begun
again. Greenhouse's state holds a Map (its pool) and a record of
functions each moth is given, and `handOver` carried only plain data, so
it left that cell at its first value and said nothing (G24d).

## Steps

1. **G24a** This note.
2. **G24b** One compile worker kept for the page's versions, so an edit's
   compile reads what the last one kept. An edit made while one compiles
   waits for it (the latest only), and a compile running for over 20 s is
   stopped for a fresh worker, as every one was before. A shipped
   example's page is compiled once more in the kept worker after it
   shows, so the first edit isn't a fresh compile. Measured on
   greenhouse as above: 3.0-4.0 s to the new page, from 9.8-10.1 s. Two
   edits 1.5 s apart: the second's page in 6.6 s, after the first's
   compile.
3. **G24c** The page swaps in before the page as saved (Open in a tab,
   Save page) is printed: the worker answers twice, the page first, and
   Open in a tab asks the same kept worker. Greenhouse: 2.8-3.0 s to the
   new page, and Open in a tab right after an edit in 0.2 s.
4. **G24d** A compiled game's state carried. A page's compiled version
   runs on a copy of its own runtime, so the last version's Maps (table.ts
   Table), arrays and entries are another copy's classes: they're made
   again of this copy's, held as the new version's first value holds the
   one at their place. A function the last version made at the start and
   holds still pairs with the new first value's at the same place, so the
   page runs the edited code; one it made since (a closure over what was
   done) can't be carried, and the page starts afresh, saying so, not with
   that cell alone at its start. Greenhouse, played and edited: dawn 1:16
   away before, 1:10 after the swap.
5. **G24e** The pick and the inspector (G21, G22) found again after the
   swap, by the same place: the same list in the state and the same item,
   outlined from the new version's first frame that draws it, the
   inspector writing to the new version's cell. Greenhouse: item 2 of its
   pool picked, walk speed edited, item 2 shown again and a field typed
   into it.
6. **G24f** A cell whose first value changed shape (a field added to a
   record) keeps what still fits, field by field, instead of starting
   from its new first value.

## Credits

Unity's domain reload, Unreal's Live Coding, Erlang's code_change and
Elm's time-travelling debugger, as above.
