# distances

GAPS.md round 28's program (docs/reports/GAPS.md): the Levenshtein
distance of every pair of lines in a file, added up.

```
ters run compiler/gaps/distances compiler/gaps/distances/kitten.txt
```

prints `texts: 4, pairs: 6, total distance: 29` and a credits line.

A line's distance to another is the fewest characters dropped, added or
changed to turn one into the other. `distance` works the table out a row
at a time: a fold over the second text's characters carries the row
above, and each row is a fold over the first text's characters beside
the row above's cells (above-left and above), carrying the cell just
worked out to its left. `pair distances` maps `distance` over every pair,
each once, and `report` adds them up. Nothing in it picks a
representation, a loop, threads, SIMD or a GPU: those are the compiler's
to choose.

**It was written through the MCP** (`ters mcp`'s tools, called in process
by a driver in the project's files, `gaps-round28/drive.ts`, from the text
in `gaps-round28/distances.txt`): one `define` and one `replace` of text per
definition, types included. `code.json` is the source.

## Credits

- Edit distance: V. I. Levenshtein, "Binary codes capable of correcting
  deletions, insertions, and reversals", Soviet Physics Doklady 10(8),
  1966 (in Russian, 1965). Prior art.
- A row at a time, from the row above: R. A. Wagner and M. J. Fischer,
  "The string-to-string correction problem", JACM 21(1), 1974. Prior art.
- The round itself was prompted by a chart that leostera posted
  (December 2026, Apple M5 Max) ranking scalar, SIMD, GPU (Metal) and FPGA
  versions of this benchmark across languages, and the benchmark is the
  levenshtein one of bddicken/languages
  (https://github.com/bddicken/languages): every pair of lines, the
  distances added up. Influence: the shape of the work, not its code or
  its word list. The texts the round measures are made up
  (compiler/gaps/distances.ts `texts`), shaped like that list.

The hand-written ways (compiler/gaps/distances.ideal.c, .ideal.js,
.ideal-gpu.js) name the techniques they use and where they come from.
