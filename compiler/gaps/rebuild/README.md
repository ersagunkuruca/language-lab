# rebuild

GAPS.md round 26's program (docs/reports/GAPS.md): an incremental build,
kept as Cells formulas, that builds again only what an edit reaches.

```
ters run compiler/gaps/rebuild project.txt
```

A project names sources (`source lex Token Lexer scan`: a name and its
words; a word that starts with a capital letter is public), modules
(`module lexer lex text`: a name, its source and the modules it imports),
the targets to show (`target backend`), and then edits (`edit lex …`, a
source's new words) and builds (`build`). `#` starts a comment. rebuild:

1. reads and checks the project (names given once, sources and modules
   that exist, no edit after the last build) and says which line is
   wrong;
2. puts the modules in an order where each comes after what it imports,
   a layer at a time, or says which modules import each other;
3. makes a cell for each source, and three formulas for each module: its
   interface (the public words of its source, sorted), its object (an
   Adler-32 hash of its source and its imports' interfaces) and its link
   (a hash of its object and its imports' links);
4. for each step writes the edited sources' cells and reads every
   formula again, then says which interfaces, objects and links changed,
   and the targets' links. A formula is computed again only when a cell
   it reads has changed, so a private edit stops at the module's
   interface;
5. builds the last step again from scratch and says whether it came out
   the same.

Usage errors exit with 2, a bad project with 1 and `rebuild: …` on
stderr.

**It was written through the MCP** (`ters mcp`'s tools, called in process
by a driver in the project's files, `gaps-round26/drive.ts`): one `define`
and one or more `replace`s of text a definition, types included.
`code.json` is the source.

## Credits

- Formulas computed again only when what they read has changed, and only
  when read, are the Cells runtime's, after Milo's Reactively (2022).
- The order is Kahn's: A. B. Kahn, "Topological sorting of large
  networks", Communications of the ACM 5(11), 1962.
- The hashes are Adler-32, Mark Adler's (RFC 1950), here over character
  codes.
- The hand-written JavaScript (`rebuild.ideal.js`) stops at a value that
  came out the same, a build system's early cutoff as named in Andrey
  Mokhov, Neil Mitchell and Simon Peyton Jones, "Build systems à la
  carte", ICFP 2018.

The program, the project and the ideal JavaScript are written fresh.
