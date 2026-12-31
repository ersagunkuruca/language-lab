# satchel

GAPS.md round 31's program (docs/reports/GAPS.md): files packed into a ZIP
archive, and listed, checked and unpacked again.

```
ters run compiler/gaps/satchel pack out.zip notes.txt photo.bin
ters run compiler/gaps/satchel list out.zip
ters run compiler/gaps/satchel check out.zip
ters run compiler/gaps/satchel unpack out.zip folder
```

What it packs opens with `unzip` and Python's `zipfile`, and it reads what
they and zlib write. Packing a file:

1. finds, for each place, the last place before it with the same three
   bytes, and follows those back, 32 at most, for the longest repeat of 3
   to 258 bytes in the 32,768 before. A repeat is put off by a byte when
   the next place has a longer one;
2. makes blocks of the literals and copies: one block, or its halves'
   where those come out shorter, down to 2,048 tokens. Each is written the
   shortest of three ways: its bytes as they are (`s` in the report), by
   the codes deflate fixes (`f`), or by codes of its own (`d`);
3. keeps the file as it is when that is no longer.

Unpacking reads bits with their place as `State`, walks each code as a
tree, and compares every file's size and CRC-32 with the directory's. A
file that is damaged says how, the others are still unpacked, and the exit
code is 1. A name that leads out of the folder is refused both ways.

Not done: encrypted archives, ZIP64, dates (every file says 1 January
1980, so the same files give the same archive) and making folders, so
`unpack` needs them to be there.

**It was written through the MCP** (`ters mcp`'s tools, called in process
by a driver in the project's files, `gaps-round31/drive.ts`, from the text
in `gaps-round31/satchel.txt`): one `define` and one `replace` of text per
definition, types included. `code.json` is the source.

## Credits

- The formats: ZIP (PKWARE, APPNOTE.TXT) and deflate (Phil Katz's format,
  RFC 1951 by L. Peter Deutsch), whose tables of lengths, distances and
  fixed codes these are.
- Repeats as copies of earlier data: Jacob Ziv and Abraham Lempel, "A
  universal algorithm for sequential data compression" (IEEE Transactions
  on Information Theory, 1977). Following places with the same three bytes
  back, and putting a repeat off by a byte: zlib's deflate (Jean-loup
  Gailly and Mark Adler). No code of theirs is used.
- Codes: David Huffman, "A method for the construction of
  minimum-redundancy codes" (1952), kept to 15 bits by package-merge:
  Lawrence Larmore and Daniel Hirschberg, "A fast algorithm for optimal
  length-limited Huffman codes" (Journal of the ACM 37(3), 1990).
- CRC-32 by a table of 256 remainders: Dilip V. Sarwate, "Computation of
  cyclic redundancy checks via table look-up" (CACM 31(8), 1988).
