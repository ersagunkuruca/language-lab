# plotter

GAPS.md round 30's program (docs/reports/GAPS.md): a scene of filled
outlines drawn into a PNG.

```
ters run compiler/gaps/plotter scene.txt out.png
```

A scene file has a `size w h` (1 to 4096 each way), an optional
`background r g b`, colours (`colour name r g b a`, each part 0 to 255, a
the opacity) and shapes, painted in the order they come:

- `fill name nonzero` or `fill name evenodd`, then outlines of `move x
  y`, `line x y`, `curve kx ky x y` (a quadratic curve by k) and `close`,
  then `end`. A `move` or the `end` closes the outline before it;
- `circle name x y r` and `rect name x y w h`.

Coordinates are in pixels, as whole numbers or decimals (`12`, `-3`,
`4.25`), and may lie past the canvas. `#` starts a comment.

plotter:

1. reads the scene into Fixed numbers (steps of 2⁻³², the same bits on
   every machine), each curve split at its middle until it is within a
   sixteenth of a pixel of its edges, a circle as eight quadratic curves;
2. paints each shape a row at a time: four scanlines through each row
   cross the edges, the spans inside by the shape's rule cover each
   pixel by how much of it they cross, and the colour goes over the
   pixel by that share of its opacity;
3. writes the canvas as a PNG (RGBA, 8 bits): its rows in a zlib stream
   of stored deflate blocks, with the CRC-32 of each chunk and the
   Adler-32 of the data;
4. prints each shape's edges and pixels, how many pixels were painted,
   the file's size and the CRC-32 of the pixels.

Usage errors exit with 2, a bad scene with 1 and `plotter: line n: …` on
stderr. `scene.txt` is a sample: a hill, a sun, a window with a hole by
the even-odd rule, and a ribbon.

**It was written through the MCP** (`ters mcp`'s tools, called in process
by a driver in the project's files, `gaps-round30/drive.ts`, from the text
in `gaps-round30/plotter.txt`): one `define` and one `replace` of text per
definition, types included. `code.json` is the source.

## Credits

- Filling by the nonzero and even-odd winding rules as PostScript fills
  (Adobe, PostScript Language Reference); coverage from several
  scanlines through a pixel is the textbook supersampled scanline fill.
- Curves split at their middle: de Casteljau's construction.
- Painting a colour over another by its opacity: source over, after
  Thomas Porter and Tom Duff, "Compositing digital images" (SIGGRAPH
  1984).
- The file: PNG (W3C, Portable Network Graphics Specification), zlib
  (RFC 1950, with Mark Adler's Adler-32) and deflate's stored blocks (RFC
  1951). CRC-32 by a table of 256 remainders after Dilip V. Sarwate,
  "Computation of cyclic redundancy checks via table look-up" (CACM
  31(8), 1988).

The program, the scene and the ideal JavaScript are written fresh.
