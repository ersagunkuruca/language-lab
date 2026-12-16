# mnist-page

A small network learns to read handwritten digits while you watch. It has
196 inputs (a 14 × 14 digit), 24 tanh units and 10 outputs, and it learns
by backpropagation and Adam, a batch of 50 digits a frame. It computes in
32-bit floats (Float32), what a GPU computes in, and its layers are matrix
products written with `contracted`: the pixels by the hidden weights, the
hidden units by the output weights, and their transposes on the way back.
The canvas shows
120 test digits with the network's guess under each, green when right and
red when not, and the mean loss of each pass over the training digits.

    ters build-web examples/mnist-page -o digits.html

Learn runs a batch every frame until Pause. Step runs one batch, and Start
over goes back to the starting weights. A pass over the 6000 training
digits is 120 batches, two seconds at 60 frames a second. In a browser it
names about 850 of the 1000 test digits right after the first pass and
about 900 after eight.

Under the canvas is a pad to draw a digit on. When the pen lifts, the
drawing is made into what the network reads, the way MNIST's digits were
made: fitted into a 20 × 20 box, placed in 28 × 28 with its centre of
mass in the middle, then shrunk to 14 × 14. Beside the pad are that
14 × 14 image, the network's guess and a bar for each digit's chance; the
guess follows the learning, so a drawing left on the pad is read better
as the network learns. Clear empties the pad.

The digits are inside the program, as one base64 text read into an array
of bytes, so the page loads with nothing to fetch (920 KB). They are
MNIST's first 6000 training digits and first 1000 test digits, each shrunk to
14 × 14 by averaging 2 × 2 pixels and kept to 16 shades. `prep.py` makes
them from MNIST's four files.

The program was written through the MCP. Its driver is `mnist-page.ts` in
the project's files. The whole-dataset version, raced against NumPy and
PyTorch, is `compiler/gaps/mnist`.

## Credits

- Data: the MNIST database of handwritten digits, by Yann LeCun, Corinna
  Cortes and Christopher J. C. Burges, licensed under Creative Commons
  Attribution-Share Alike 3.0. The 7000 shrunk digits in this program are
  derived from it and shared under the same licence.
- Reading a drawing: fitted into 20 × 20 and placed by its centre of
  mass in 28 × 28, as LeCun, Cortes and Burges describe making MNIST's
  digits (prior art).
- Backpropagation: Rumelhart, Hinton and Williams, "Learning
  representations by back-propagating errors" (*Nature*, 1986).
- Adam: Diederik Kingma and Jimmy Ba, "Adam: a method for stochastic
  optimization" (ICLR 2015).
- Starting weights: Park and Miller's minimal standard generator
  ("Random number generators: good ones are hard to find", *CACM* 31(10),
  1988), scaled by one over the square root of each unit's inputs.

The credits line on the page says the same.
