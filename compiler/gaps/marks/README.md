# marks

GAPS.md round 29's program (docs/reports/GAPS.md): a subset of Markdown
turned into HTML, with warnings about the document.

```
ters run compiler/gaps/marks notes.md
```

(`ters run` overflows Node's default stack while lowering it, GAPS.md
round 29 MK1: until that is fixed, `ters compile` it and run the module,
or use `ters run --evaluator`.)

marks reads:

- headings (`#`, `##`, `###`), paragraphs, bullet lists (`- `), ordered
  lists (`3. `, starting from the first item's number), block quotes
  (`> `), fenced code (` ``` `) and rules (`---`);
- in text: backslash escapes, code spans, `**strong**` and `*emphasis*`,
  links `[text](address)`, `[text][name]`, `[name][]` and `[name]` by a
  definition `[name]: address` (names in any case), and footnotes
  `[^name]` by a definition `[^name]: text`.

It prints the HTML, the footnotes cited (numbered in the order first
cited), a contents of the headings (each with an id made from its title,
`-2`, `-3` and on for a title used again) and a summary. Its warnings go
to standard error with the line they're about: a link or footnote that
isn't defined, one defined twice or never used, and a code block not
closed. A missing file exits with 1, a wrong number of arguments with 2.

How it's built:

1. the definitions are read first, under a handler of `warn` that keeps
   the warnings in the state;
2. the lines go through two pipes: a blocks stage that receives lines and
   sends blocks, and a render stage that receives blocks and prints each;
3. rendering asks the document three questions, as the program's own
   effect `Marks`: a link's address (`link to`), a footnote's number
   (`note number`) and a heading's id (`heading id`). A handler answers
   them from the definitions and the state (`with state`), which keeps
   the links used, the footnotes cited, the ids given and the contents;
4. a handler around each block says its warnings with the block's line.

**It was written through the MCP** (`ters mcp`'s tools, called in process
by a driver in the project's files, `gaps-round29/drive.ts`, from the text
in `gaps-round29/marks.txt`): one `define` and one `replace` of text per
definition, types included. `code.json` is the source.

## Credits

- Which blocks and inlines there are, and how they read, after the
  CommonMark spec (John MacFarlane, https://spec.commonmark.org), much
  simplified: blocks don't nest, the first closer ends a span, no lazy
  lines. Footnotes and heading ids as GitHub's Markdown has them.
- Stages as pipes after Ohad Kammar, Sam Lindley and Nicolas Oury,
  "Handlers in action" (ICFP 2013).
- Handlers that keep a state after Gordon Plotkin and Matija Pretnar,
  "Handlers of algebraic effects" (ESOP 2009).

The program, the sample and the ideal JavaScript are written fresh.
