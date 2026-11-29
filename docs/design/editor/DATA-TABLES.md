# Game data as tables (design note for BACKLOG G23, 2026-11-29)

Stage 6 of the game plan ([GAME-READINESS-2026-11-17](../../reports/GAME-READINESS-2026-11-17.md)).
Row G23 asks for a game's data (levels, spawn tables, tuning) kept in files
the program reads, and edited as data rather than as text. The report names
the files Run already gives a program (RUN-INPUTS, E273-E277). Those are
shown in Run as a text box, one file at a time, and kept in this browser.

## What engines do

- **Unity's ScriptableObjects and Unreal's Data Tables**: rows of one
  struct, edited as a grid in the editor and imported from CSV or JSON. A
  column is a field, so each cell gets the field's own editor.
- **Spreadsheets as the source** (many studios, Google Sheets exported to
  CSV): designers tune numbers in a grid, and the game reads the file.
- **Godot's resources**: data files with an inspector of their own.

The common part is that a file of records reads best as a grid. A column
is a field, a row is a record, and a number is scrubbed rather than typed.

## What Ters already gives

A program reads its files through the world (`read file`), and Run gives
it the example's files and any you changed, kept in this browser. ledger
reads `book.csv`. A page asks for "files" and gets them as its folder
(pageFiles.ts). What's missing is the grid, and a way for the numbers to
scrub.

## In the editor

- **A table where a file is one.** A file whose lines all split into the
  same number of fields, by commas or by tabs, opens as a table. That's a
  `.csv` or `.tsv`, or any file shaped like one. A switch goes between the
  Table and the Text. A first line written as a comment (`# date,account`)
  or as words over numbers is the head. Other files stay text.
- **Edits keep the file.** A changed cell writes back only its own line.
  It is quoted only where it must be (RFC 4180: a separator, a quote or a
  line break in it), with the file's own separator and line ending. Lines
  you didn't touch stay byte for byte, so a diff of the file shows only
  what changed.
- **Numbers scrub.** A column whose cells are all numbers drags sideways
  as literals and the inspector's fields do (scrub.ts). Its cells are
  right-aligned. Rows can be added, removed and moved. Sorting by a
  column changes only the view, never the file.
- **A page's files too.** The same table opens under a page that reads
  files. An edit is written to the page's folder, and the page sees it the
  next time it reads. Keeping the game running across a change to its code
  is G24.

## Not in G23

- The program's own types aren't read to type the columns. A column is a
  number when its cells are. Reading a column's type from the record the
  program parses the line into is a later step, if a file needs it.
- JSON and other nested data stay text.

## Steps

1. **G23a** This note.
2. **G23b** A table file in Run's Files opens as a table: the head, cells
   edited in place, and only the changed line written back.
3. **G23c** Number columns scrub, and rows are added, removed and moved.
   Sorting changes only the view.
4. **G23d** A page's files in the same table under the page. Closed as
   covered: a page's files are Run's (one store, `lab:<title>:`,
   pageFiles.ts), so Run's Files beside the page already shows them as a
   table, and a page reads its folder when it asks, so it sees an edit at
   its next read. No page example ships a table file to try it on.

## Credits

Data Tables are Unreal's, and the grid of one struct is Unity's
ScriptableObject inspector. Quoting follows RFC 4180 (Shafranovich, 2005).
