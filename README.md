# language-lab: home of Ters

**Ters is a structural, bidirectional programming language that separates
what a program means from how it is written, displayed and executed.** A
program is a tree you edit, not text you type; its definitions run
backwards as well as forwards; and the compiler, not the program, decides
how values are laid out in memory and where the code runs. *Ters* is
Turkish for "reverse" or "inside out", and it rhymes with *terse*. The repo
keeps its older name, language-lab.

Ters is a research language. Its ideas are built and run real programs on
several targets, but it is not ready for production use.

Try it in [the editor](https://ersagunkuruca.github.io/language-lab/), and
start with [the learn page](https://ersagunkuruca.github.io/language-lab/learn.html). The
site follows every merge; [/stable/](https://ersagunkuruca.github.io/language-lab/stable/)
is the last version whose tests passed.

## Three things to see

- **One program, several views.** Open any example in
  [the editor](https://ersagunkuruca.github.io/language-lab/): its text, its
  blocks and its graph are views of the same tree, and names and comments
  are kept beside it, so changing a view or a name never changes the
  program.
- **One definition, several directions.** In
  [the unit converter](https://ersagunkuruca.github.io/language-lab/apps/converter.html),
  type into any field and the others follow: the page runs its definitions
  backwards to find the inputs that give what you typed
  ([BACKWARDS.md](docs/language/BACKWARDS.md)).
- **Plain functional code, compiled for the machine.** Lists written as
  `cons`/`nil` become arrays, records become columns, and arithmetic becomes
  GPU shaders ([shaders.html](https://ersagunkuruca.github.io/language-lab/shaders.html)),
  or native code through C with `ters native`.

## What Ters pulls apart

Most languages tie these pairs together. Ters keeps them separate:

| Usually one thing | In Ters |
|---|---|
| A program and its text | The program is a tree; text, blocks and graph are views of it |
| A definition and its name | Everything is referred to by id, published code by a hash of its content; names are a layer beside the code |
| A function and its direction | A definition runs forwards, or backwards to find its inputs |
| A value and its memory layout | The compiler picks how each value is stored (an array, columns, a machine integer) from how it is used |
| An algorithm and where it runs | One meaning, compiled to JavaScript, WebAssembly, C and GPU shaders |

## Prior art

Each idea has been done before; what Ters tries is putting them in one
language where they help each other.

| Idea | Done before in |
|---|---|
| Definitions named by a hash of their content | [Unison](https://www.unison-lang.org) |
| Editing the tree, not the text | JetBrains MPS, Intentional Programming |
| Running definitions backwards, with a fair search | miniKanren; functional logic languages such as Curry |
| Modes and how many answers a call gives | Mercury |
| Effects in the types, answered by handlers | Koka, Eff |
| Functional code compiled for parallel hardware | Futhark |

[CREDITS.md](docs/language/CREDITS.md) lists every influence, prior work and
adapted piece of code, feature by feature. The framing above, the three
things to see and the two tables follow an outside review of the project
(ChatGPT, 2026-12-20).

## What is here

- `editor/`: the editor, a web page where you build a program by picking
  pieces rather than typing text. It is [the site itself](https://ersagunkuruca.github.io/language-lab/).
- `ters/`: the language: the type checker, the evaluator (which runs a
  program directly), the code that runs definitions backwards, the standard
  library and the examples. See `ters/README.md`.
- `compiler/`: turns a checked program into JavaScript, WebAssembly, or C
  for native programs, and its arithmetic into GPU shaders (WGSL, the web's
  shader language; [shaders.html](https://ersagunkuruca.github.io/language-lab/shaders.html)).
- `invertible/`: the solver that finds the inputs of an arithmetic
  formula from its result, which is how arithmetic runs backwards.

Web apps written in Ters, built onto the site:
[the unit converter](https://ersagunkuruca.github.io/language-lab/apps/converter.html),
[two dice](https://ersagunkuruca.github.io/language-lab/apps/dice.html),
[Pig](https://ersagunkuruca.github.io/language-lab/apps/pig.html) (a dice game),
[Tumble](https://ersagunkuruca.github.io/language-lab/apps/tumble.html) (a match-three puzzle),
[the guitar pedal](https://ersagunkuruca.github.io/language-lab/apps/pedal.html) (live sound),
[Bounce](https://ersagunkuruca.github.io/language-lab/apps/bounce.html) (balls bouncing, in 2D and 3D),
[Constructions](https://ersagunkuruca.github.io/language-lab/apps/constructions.html) (geometry of points and lines),
[Compass](https://ersagunkuruca.github.io/language-lab/apps/compass.html) (ruler and compass, with circles),
[Arm on a rail](https://ersagunkuruca.github.io/language-lab/apps/arm.html) (drag its hand or the ball, and four joints work out how to follow),
[Spacetime](https://ersagunkuruca.github.io/language-lab/apps/spacetime.html) (special relativity you can drag)
and the nested to-do list in [reactive.html](https://ersagunkuruca.github.io/language-lab/reactive.html).
Bounce, Constructions, Compass and Spacetime do their geometry in Clifford
algebras, one algebra for rotations, reflections and motions. The same
pages build as phone apps: a web app (`ters build-app`), or a native
Android or iPhone app drawn with the phone's own views, with no web view
(`ters build-native-app`, [NATIVE-APPS.md](docs/design/targets/NATIVE-APPS.md)).

## The `ters` command

`ters` is Ters's command line, `ters/cli/ters.ts`. After `npm ci` in `ters/`,
run it as `npm run ters -- <command>` there (or `node cli/ters.ts <command>`).
Without a clone, `ters` is one file the site serves (Node 22.18 is all it
needs): `curl -LO https://ersagunkuruca.github.io/language-lab/ters.mjs`,
then `node ters.mjs <command>`. `node ters.mjs git-setup` in another
repository makes its `git diff` and merges read program files
([DIFF.md](docs/design/tools/DIFF.md)).
`ters` with no command lists every command. The main ones:

- `ters run` runs a saved program's `main`, compiled, or with the
  evaluator where it doesn't compile; `ters check` lists its errors and each
  definition's type; `ters test` runs its tests.
- `ters compile` turns it into a JavaScript module, `ters native` into a
  native program through C, and `ters wasi` into a WebAssembly command.
  `ters build-web` builds a page as one HTML file, and `ters build-app` and
  `ters build-native-app` build it as a phone app.
- `ters diff` says what changed between two versions of a program,
  definition by definition and node by node, and `ters git-setup` makes
  this clone's `git diff` and merges use it on program files
  ([DIFF.md](docs/design/tools/DIFF.md)).
- `ters mcp` is an MCP server, so a language model can view, edit, run and
  test a program ([MCP.md](docs/design/tools/MCP.md)).
- `ters publish`, `ters fetch` and `ters upgrade` share definitions as
  versioned modules ([SHARING.md](docs/design/sharing/SHARING.md)).

[RUNNING.md](docs/learn/RUNNING.md) says how each way of running a program
works.

## Building

The editor has no packages of its own and uses `ters/`'s: run `npm ci` in
`ters/`, then `npm run build-editor`. `ters build-web <program>` builds
one app as a page, and `editor/build.ts` builds every app onto the site
(`docs/design/targets/WEB.md`). Open the built site over http (for example
`python3 -m http.server` at the repo's root, where it is built): opened from disk, the editor can't read
what the build compiled, so Run compiles on the page, a few times slower.

## Goals

Each goal says whether it's built, partly built, or a rule we hold to.

- **No text syntax.** A program is a tree, edited structurally in the
  editor. There is no parser, on purpose, so there are no syntax errors and
  no arguments about formatting. *Built.*
- **Names and comments live apart from the program.** The code refers to
  everything by an id. Names, comments and notation are kept in separate
  files beside the program, so a rename never breaks anything, and how code reads (operators, infix or
  prefix, nesting) is a view you choose. A program is saved as JSON, one
  node per line, so a change reads well in git, and `ters diff` shows it
  by definition ([SAVED-FORMAT.md](docs/design/tools/SAVED-FORMAT.md)).
  *Built; more views to come.*
- **Definitions run both ways.** The same definition computes forwards or
  solves backwards for its inputs, as with a relation
  ([BACKWARDS.md](docs/language/BACKWARDS.md)). *Built: arithmetic is
  solved directly, and anything else by searching for inputs that fit.*
- **Effects are in the types.** Randomness, input and output show in a
  function's type and are answered by handlers. *Built.*
- **Plain style, fast code.** Programs are written in plain functional style
  (lists as `cons`/`nil`, numbers as `zero`/`succ`) and compile to fast code.
  How a value is stored in memory (its representation: a list as an array,
  a `succ`/`zero` number as a machine integer) is chosen by the compiler,
  never by the program. *Partly built, on every target: numbers as machine
  integers, maps as balanced trees or hash tables, sets as balanced trees, and lists as
  arrays where the program reads them by position, chosen from how the
  program uses them. The rest is in
  [NUMBERS.md](docs/design/numbers/NUMBERS.md), "Where this stands".*
- **One uniform system.** A program is made of a few kinds of nodes
  (calls, functions, references, data types). No feature gets a kind of
  its own or a special case: a feature that needs one is rethought instead. *A rule we hold to.*
- **Targets don't bend the language.** Ters runs in the evaluator and
  compiles to JavaScript, WebAssembly, native code through C, GPU shaders,
  web pages, phone apps and live audio. Each target's quirks stay in how it
  is hosted and never change what the language means. *Targets built; the
  rule holds.*
- **Tests in the language.** A test is a definition that checks something,
  run by `ters test`. *Built.*

## Docs

[the docs index](docs/README.md) lists every document by what you'd read it for, with
how much of each is built.

## Planning

Open work from every source is in [BACKLOG.md](BACKLOG.md): what is being
worked on next at the top, then the open items by theme. Finished items are in
[DONE.md](docs/process/DONE.md); how work is picked and run is in [WORKFLOW.md](docs/process/WORKFLOW.md).

## Credits

The language is Ersagun's design, but many of its ideas were had before,
and some code is adapted from other people's work: Inigo Quilez's distance
functions in the ray-marching shader, Gosper's continued-fraction arithmetic
(for exact real numbers), Solid.js's reactivity (pages that update
themselves), miniKanren's search (running definitions backwards), Unison's
hashing (naming each definition by a hash of its content), and more.
[docs/language/CREDITS.md](docs/language/CREDITS.md) lists every influence,
prior work and adaptation we know of, feature by feature, and the rule for
crediting new ones.
