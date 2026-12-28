// The node view of a typed program. Same tree as the blocks, drawn as data
// flow, left to right:
//   a call       a node; its inputs are ports, its arguments are wired in
//   a variable   a wire: every use fans out from where it's bound (a
//                function's or case's port, or a let's dot). Any binding can
//                instead be shown as named: a let node where it's bound and a
//                small get node next to every use, with no long wires. Same
//                binding, another look; it's a view (layout.json).
//   a function   a frame; its parameters are ports on the frame's left edge
//   a let        a dot on a wire, as in Blender's node editor: the value flows
//                into the dot and a wire runs from it to every use. The name
//                sits on the dot (unnamed dots show a handle, •1).
//   match, fold  a node like any call: the value, then one function per case
//                (a frame whose parameters are the case's fields and, for a
//                fold, the already-folded parts). `if` is a match on Bool.
//   a list       [3, 1, 2] is one node with an input per item
//   effects      a badge on every node whose call performs one (Choice,
//                Console, Diverge), and on handlers the effect they remove.
//
// Wiring is editing: drag a port or a dot onto an input to use that variable
// there; inputs it can't reach (out of scope, wrong type) are dimmed while
// you drag and say why. Drag a node's output onto an input to share its value
// there: that puts a dot on its wire. Click a wire to put a dot on it. Drag an
// input's wire into empty space to leave a hole there.
//
// Where things are: the automatic layout places everything; a node you move
// keeps the place you gave it (layout.json), in world coordinates, so moving
// one never moves another. Frames are drawn around whatever they hold.
// Shift-click or shift-drag picks several; dragging one of them moves them
// all. Tidy (right-click) spaces out all of them or the picked ones
// (graphLayout.ts). Where wires cross, the later one hops over (a bridge);
// where one runs under a node, the hidden stretch is drawn faintly over it
// (a tunnel). NODE-EDITOR.md says why.

import type { Code, Id, NodeOf, Use } from "../ters/src/model.ts";
import { children, isCall, isUse, subtree, ownerOfTypeParts, portsOf, resolveRefs, useTarget, type Call, nodeValues } from "../ters/src/model.ts";
import type { Presentation } from "../ters/src/presentation.ts";
import type { Info } from "../ters/src/lang/infer.ts";
import { ASSOCIATIVE, chainOperands, CONS, NIL, S, SIGS, TRUE, FALSE, TUPLE_MAX } from "../ters/src/lang/std.ts";
import { tupleVariant } from "../ters/src/lang/std-values.ts";
import { CHOICE, DIVERGE, showIn, showType, type Type } from "../ters/src/lang/types.ts";
import { holeWithUnit, withUnits } from "../ters/src/lang/unit-types.ts";
import { connectDrag, follow, infiniteCanvas, moveDrag, s, svgPoint, type Canvas, type Pos } from "./canvas.ts";
import { litLabel, sigType, typeOf as shownType } from "./typed.ts";
import { partPort, tuplePlace } from "../ters/src/lang/results.ts";
import { answerKeys } from "../ters/src/lang/ports.ts";
import { arrange, crossingsOf, curve, curvePoints, frameBoxes, hopPath, overlaps, placeLabels, route, tidy, tunnels, type Box, type TFrame, type TNode, type TWire } from "./graphLayout.ts";
import { planSolve } from "../ters/src/lang/solve.ts";
import { B } from "../ters/src/prelude.ts";

// Why a builtin's call can give no answer, when its inputs aren't known to
// be fine (FLOAT-VALUES-2026-11-01.md, L125b).
const NO_ANSWER: Record<Id, string> = {
  [B.div]: "when what it divides by is 0, and that isn't ruled out here",
  [S.mod]: "when what it divides by is 0, and that isn't ruled out here",
  [B.sqrt]: "at a negative number, and that isn't ruled out here",
  [B.log]: "at 0 or a negative number, and that isn't ruled out here",
  [B.pow]: "for 0 to a negative power or a negative number to a fractional one, and that isn't ruled out here",
};
import { solveMode } from "../ters/src/lang/modes.ts";
import { portLabel } from "../ters/src/lang/equations.ts";
import { implementationOps, isOperation } from "../ters/src/lang/records.ts";
import { foldFrom, looseParts, takenApart } from "../ters/src/lang/render.ts";
import { flattened, matchRows, patternText, sharedOtherwise } from "../ters/src/lang/patterns.ts";

const tw = (t: string, px = 7.4) => t.length * px;

export type MenuTarget = { kind: "hole" | "node" | "binder" | "frame" | "space"; id?: Id };

export interface GraphHooks {
  // Drawn by drawNow, a task after it's laid out (E319k: a large
  // definition's layout and drawing were one task of 190 to 260 ms).
  later?: boolean;
  selected: Id | null;
  select: (id: Id | null) => void;
  open: (id: Id) => void;
  // A double-click on a definition call's filled input turns the call
  // around at that input; on what a turned call gives, turns it back
  // (E168b). False when it isn't one.
  turn?: (id: Id) => boolean;
  // null when allowed, else why not
  canUse: (binder: Id, slot: Id) => string | null;
  use: (binder: Id, slot: Id) => void;
  clear: (slot: Id) => void;
  // A click on a wire: `at`, where the dot goes, and where the value is now
  // (kept there).
  addDot: (slot: Id, at?: { dot: Pos; keep: Record<Id, Pos> }) => void;
  // Sharing a node's output: a check per input, and the edit.
  canShare: (from: Id) => (slot: Id) => string | null;
  share: (from: Id, slot: Id) => void;
  // Where nodes were put (world coordinates), and saving some.
  at: Record<Id, Pos>;
  // Nodes made bigger by hand (I49), and resizing one: null gives it its
  // own size again.
  sizes?: Record<Id, { w: number; h: number }>;
  resized?: (id: Id, to: { w: number; h: number } | null) => void;
  // A multiple selection's frame dragged by a corner (E171): where the
  // picked nodes go, and with Shift their sizes too (null: their own).
  spread?: (at: Record<Id, Pos>, sizes: Record<Id, { w: number; h: number } | null>) => void;
  moved: (to: Record<Id, Pos>, note?: string) => void;
  // Bindings shown as a let node with get nodes instead of wires.
  named: Set<Id>;
  // A page's main: one Html tree, opened on its top-left like any other,
  // not on its steps (QA10 L1).
  page?: boolean;
  // Frames drawn folded into one box, and folding or unfolding one.
  folded?: Set<Id>;
  // Groups of picked nodes (and frames) drawn in a frame of their own, by
  // the group's id: a view (layout.json), folded like any other frame.
  groups?: Record<Id, Id[]>;
  // Matches drawn as the nested tree they are, not as rows of patterns
  // (PATTERNS.md). A view.
  tree?: Set<Id>;
  // Each call with effects numbered in the order it runs (E265). A view.
  order?: boolean;
  fold?: (frame: Id) => void;
  // The + under a list's or a + b + c's inputs: one more, at the end.
  addItem?: (row: Id) => void;
  // A value (a binding, or a node's output) dropped on a row's +.
  addFrom?: (row: Id, from: Id, binding: boolean) => void;
  // The definition's loose parts (drafts.ts), drawn beside it, each in a
  // dashed frame whose output can be wired into an empty input.
  loose?: Id[];
  // Their inputs that stand for a variable of the definition (drafts.ts).
  home?: Record<Id, Id>;
  // An input of a list or a chain dropped on another of its inputs: it
  // moves there.
  reorder?: (item: Id, onto: Id) => void;
  // Why a drop of one input onto another in its row wouldn't move it, said
  // during the drag (a Float64 sum's or product's items stay put, I276).
  // null when the input isn't in a row.
  canReorder?: (item: Id) => ((onto: Id) => string | null) | null;
  // Right-click: what was under the pointer, where (screen and world).
  menu?: (target: MenuTarget, screen: Pos, world: Pos) => void;
  // The program's choices by the node they are about (E292), what each
  // says on hover; a click on a node's badge opens its row.
  choices?: Map<Id, string>;
  choice?: (id: Id) => void;
  // Values from a run on example inputs (src/lang/trace.ts), already shown
  // as text, by node and by variable.
  values?: Map<Id, string>;
  // What a value is, in words, where it says more than the value: a
  // multivector's blades (grades.ts describeMask, L43d). Shown on hover.
  kinds?: Map<Id, string>;
}

// What the editor can ask of a drawn graph.
export interface GraphView extends Canvas {
  // Space out every node, or only these (a frame stands for what it holds).
  tidy: (only: Id[] | null) => void;
  picked: () => Id[];
  // Pick or unpick one, as shift-click does (the menu's way, for touch).
  pick: (id: Id) => void;
  // The nodes these stand for: themselves, and a frame's contents.
  expand: (ids: Id[]) => Id[];
  // The frame a node is drawn in, or a frame's own (null: none); undefined
  // when it isn't drawn.
  frameOf: (id: Id) => Id | null | undefined;
  // Where a node is drawn now, if it is.
  posOf: (id: Id) => Pos | undefined;
  unpickAll: () => void;
  // Drawn, if it was made `later` and isn't yet.
  drawNow: () => void;
}

const HANDLES: Record<Id, Id> = { [S.all]: CHOICE, [S.count]: CHOICE, [S.first]: CHOICE, [S.fuel]: DIVERGE };

// When a long press last opened a menu, and when a touch last did. The
// graph is drawn again when a menu opens, so these outlive one drawing: the
// tap that ends a long press lands on the new one, and isn't a click.
let held = 0, menuAt = 0;

// Where each graph's nodes were placed when last drawn, so an edit keeps
// them there. Not saved: a reload lays the graph out afresh.
const drawnAt = new Map<string, Map<Id, Pos & { frame: Id | null }>>();
// The last press on a node's resize corner, across redraws: two in a row
// give it its own size again (I49).
let lastGrip: { id: Id; at: number } | null = null;

// The longest a title or a case's row reads before it is shortened.
const APART = 24;
// Layer children put in a frame when a large graph is first drawn (E319k).
const PART = 600;
// How far a definition's inputs reach left of its boxes, for a fit made
// before the graph is drawn (spacetime's rapidity picture: 36).
const PLAN_LEFT = 36;
// A function's frame titled by its parameters, which its dots already
// show by name: past APART it reads (…) => (Ersagun 2026-10-29).
function paramsTitle(names: string[], rest?: string): string {
  const full = `(${names.join(", ")})${rest ? ` with ${rest}` : ""} =>`;
  return full.length > APART ? `(…)${rest ? ` with ${rest}` : ""} =>` : full;
}

// Picked nodes, per graph: kept across redraws, not saved.
const pickedBy = new Map<string, Set<Id>>();

// `key` names the window onto this graph, so redrawing keeps where you were.
// How far down and across a page's first rows reach, in world units:
// about a pane at the zoom a graph opens at.
const PAGE_ROWS = 900, PAGE_COLS = 1000, PAGE_BAND = 120;
export function typedGraph(code: Code, pres: Presentation, info: Info | null, defId: Id, hooks: GraphHooks, key = defId): GraphView {
  const scene = build(code, pres, info, defId, hooks);
  // An action opens on its steps, the column they run down: the
  // definition's own, not those of an action inside it. A page doesn't.
  const depth = (u: Id) => { let n = 0; for (let f = scene.items.get(u)?.frame ?? scene.frames.get(u)?.parent ?? null; f; f = scene.frames.get(f)?.parent ?? null) n++; return n; };
  const top = Math.min(...[...scene.items.keys()].map(depth));
  const steps = hooks.page ? [] : (scene.chains ?? []).find((c) => c.every((u) => depth(u) === top)) ?? [];
  const at = (id: Id) => canvas.world.querySelector(`[data-id="${CSS.escape(id)}"]`);
  // A page's tree opens on its first rows: the leftmost node of a pane's
  // height from the top at the left, the topmost at the top (QA
  // 2026-10-31 L1).
  const firstRows = () => {
    // A frame shares its id with what it draws: not a node.
    const els = [...scene.items.keys()].map(at).filter((e): e is Element => !!e && !e.classList.contains("rg"));
    const a = canvas.world.getScreenCTM()?.a ?? 1, bs = els.map((e) => e.getBoundingClientRect());
    const top = Math.min(...bs.map((b) => b.top));
    // The top band (main's lets, in Tumble) is kept whole: when it ends
    // right of a pane's width from the leftmost, the window slides right
    // to its end (QA 2026-11-01 L2, I104).
    const rows = bs.filter((b) => b.top < top + PAGE_ROWS * a);
    const bandEnd = Math.max(...bs.filter((b) => b.top < top + PAGE_BAND * a).map((b) => b.right));
    const left = Math.max(Math.min(...rows.map((b) => b.left)), bandEnd - PAGE_COLS * a);
    return els.filter((_, i) => bs[i].left >= left && bs[i].left < left + PAGE_COLS * a && bs[i].top < top + PAGE_ROWS * a);
  };
  const canvas = infiniteCanvas(key, "tgraph", () => (hooks.page ? firstRows() : steps.map(at).filter((e): e is Element => !!e)));
  const picked = pickedBy.get(key) ?? new Set<Id>();
  pickedBy.set(key, picked);
  for (const l of hooks.loose ?? []) {
    const part = build(code, pres, info, l, hooks, true, scene.frames.has(defId) ? defId : null);
    // Below what's drawn so far, the first time it's placed; after that it
    // stays where it was drawn, as every node does.
    const bottom = Math.max(0, ...[...scene.items.values()].map((it) => it.auto.y + tall(it)));
    for (const it of part.items.values()) it.auto = { x: it.auto.x, y: it.auto.y + bottom + 40 };
    for (const k of ["items", "frames", "sources"] as const) for (const [id, v] of part[k] as Map<Id, never>) (scene[k] as Map<Id, never>).set(id, v);
    scene.wires.push(...part.wires.map((w) => ({ ...w, cls: `${w.cls} faded` })));
    for (const id of part.lit) scene.lit.add(id);
    scene.faded ??= new Set();
    for (const id of part.items.keys()) scene.faded.add(id);
  }
  for (const [g, members] of Object.entries(hooks.groups ?? {})) group(scene, g, members);
  autoArrange(scene, hooks.folded);
  for (const p of [...picked]) if (!scene.items.has(p) && !scene.frames.has(p)) picked.delete(p);
  const shown = (at: Record<Id, Pos>) => fold(scene, at, hooks.folded);
  // An edit doesn't lay the graph out again (Ersagun 2026-10-27: no tidy
  // whenever I do anything): what was drawn stays where it was, and only
  // what's new gets a place, spaced out from the rest. Tidy everything is
  // still on the menu.
  const last = drawnAt.get(key);
  if (last) {
    // A node now in another frame (a group made a function) is placed
    // afresh too: its old place was in the frame it left.
    const fresh = new Set([...scene.items.keys()].filter((k) => (!last.has(k) || last.get(k)!.frame !== (scene.items.get(k)!.frame ?? null)) && !hooks.at[k]));
    // A new node starts where the fresh layout puts it relative to the
    // nearest node that stays along the wires (what it feeds, mostly),
    // moved as that node was.
    const arranged = new Map([...scene.items].map(([k, it]) => [k, it.auto]));
    const next = new Map<Id, Id[]>();
    for (const w of scene.wires) {
      const a = "item" in w.from ? w.from.item : null, b = "item" in w.to ? w.to.item : null;
      if (a && b) { next.set(a, [...(next.get(a) ?? []), b]); next.set(b, [...(next.get(b) ?? []), a]); }
    }
    for (const k of fresh) {
      const seen = new Set([k]);
      let ring = [k], near: Id | undefined;
      while (ring.length && !near) {
        ring = ring.flatMap((x) => next.get(x) ?? []).filter((x) => !seen.has(x) && (seen.add(x), true));
        near = ring.find((x) => last.has(x) && !fresh.has(x));
      }
      // A let's dot is wired only to a frame's result and to its uses (I137:
      // Make function's `part` landed where the fresh layout had it,
      // past everything): it goes with what stays nearest it there.
      if (!near) {
        const a = arranged.get(k)!;
        let best = Infinity;
        for (const [x, p] of arranged) if (last.has(x) && !fresh.has(x)) { const d = Math.hypot(p.x - a.x, p.y - a.y); if (d < best) { best = d; near = x; } }
      }
      if (!near) continue;
      const a = arranged.get(k)!, was = hooks.at[near] ?? last.get(near)!, now = arranged.get(near)!;
      scene.items.get(k)!.auto = { x: a.x + was.x - now.x, y: a.y + was.y - now.y };
    }
    for (const [k, it] of scene.items) { const p = last.get(k); if (p && !fresh.has(k) && !hooks.at[k]) it.auto = { x: p.x, y: p.y }; }
    // Spaced out only nearby: a node inside a frame of kept nodes can be
    // pushed off without end as the frame grows around it, so a place far
    // from where it started is not taken.
    if (fresh.size && fresh.size < scene.items.size)
      for (const [k, p] of Object.entries(tidyScene(shown(hooks.at), hooks.at, fresh))) {
        const it = scene.items.get(k);
        if (it && fresh.has(k) && Math.hypot(p.x - it.auto.x, p.y - it.auto.y) < 600) it.auto = p;
      }
    if (fresh.size) clearFresh(scene, shown, hooks.at, fresh);
  }
  // A frame just unfolded opens where its box was, over whatever it now
  // covers: nothing else moves (Ersagun 2026-11-01, replacing I57's
  // spacing out). Tidy puts things apart when wanted.
  drawnAt.set(key, new Map([...scene.items].map(([k, it]) => [k, { ...it.auto, frame: it.frame ?? null }])));
  let waiting = !!hooks.later, drawing = 0;
  const draw = (at: Record<Id, Pos>) => { waiting = false; drawing++; canvas.world.removeAttribute("data-drawing"); canvas.world.replaceChildren(...render(shown(at), hooks, at, picked)); };
  // A large graph's first drawing goes in a part of each layer a frame:
  // the browser's styling and layout of 10,000 elements at once was one
  // task of 300 ms (E319k). Fitted and mapped once all of it is in.
  canvas.planned = () => {
    const sc = shown(hooks.at), { pos, boxes } = placeAll(sc, hooks.at);
    const rs = [...[...sc.items.values()].map((it) => ({ ...pos.get(it.key)!, w: wide(it), h: tall(it) })), ...boxes.values()];
    if (!rs.length) return null;
    // Past the boxes on the left: the definition's inputs, their dots and values.
    const x = Math.min(...rs.map((r) => r.x)) - PLAN_LEFT, y = Math.min(...rs.map((r) => r.y));
    const box = { x, y, width: Math.max(...rs.map((r) => r.x + r.w)) - x, height: Math.max(...rs.map((r) => r.y + r.h)) - y };
    const st = hooks.page ? [] : steps.map((id) => pos.get(id)).filter((p): p is Pos => !!p);
    return { box, start: st.length ? { l: Math.min(...st.map((p) => p.x)), t: Math.min(...st.map((p) => p.y)) } : null };
  };
  const drawInParts = (at: Record<Id, Pos>) => {
    draw(at);
    const run = drawing, layers = [...canvas.world.children];
    const kids = layers.map((l) => [...l.childNodes]);
    const total = kids.reduce((n, k) => n + k.length, 0), frames = Math.ceil(total / PART);
    if (frames < 2) return;
    canvas.world.setAttribute("data-drawing", "");
    for (const l of layers) l.replaceChildren();
    let i = 0;
    const next = () => {
      if (run !== drawing) return;
      i++;
      layers.forEach((l, k) => { const from = Math.floor((kids[k].length * (i - 1)) / frames), to = Math.floor((kids[k].length * i) / frames); l.append(...kids[k].slice(from, to)); });
      if (i < frames) requestAnimationFrame(next); else canvas.world.removeAttribute("data-drawing");
    };
    next();
  };
  if (!waiting) draw(hooks.at);
  // A node being resized, drawn at the size so far with its wires: the
  // definition built again with that size, the node and its wires taken
  // from it (Ersagun 2026-11-01: the wires only caught up on release).
  // Several at once for a selection's frame dragged with Shift (E171).
  const preview = (sizes: Record<Id, { w: number; h: number } | null>, at: Record<Id, Pos> = hooks.at): boolean => {
    const given = { ...hooks.sizes };
    for (const [id, z] of Object.entries(sizes)) { if (z) given[id] = z; else delete given[id]; }
    const next = build(code, pres, info, defId, { ...hooks, sizes: given });
    const ids = new Set(Object.keys(sizes).filter((id) => next.items.has(id) && scene.items.has(id)));
    if (!ids.size) return false;
    for (const id of ids) { const old = scene.items.get(id)!; scene.items.set(id, { ...next.items.get(id)!, auto: old.auto, frame: old.frame }); }
    const touches = (w: Wire) => ("item" in w.from && ids.has(w.from.item)) || ("item" in w.to && ids.has(w.to.item));
    scene.wires = [...scene.wires.filter((w) => !touches(w)), ...next.wires.filter(touches)];
    draw(at);
    return true;
  };
  interact(canvas, scene, hooks, picked, draw, preview);
  // Tidy beside Fit, lit while parts lie over one another (I9021: Tidy
  // everything was only in the canvas's menu, and wasn't found).
  const tools = canvas.tools;
  if (tools) {
    const b = document.createElement("button");
    b.type = "button"; b.className = "btn tidy"; b.textContent = "Tidy";
    b.title = "Lay it all out afresh, nothing over anything";
    b.addEventListener("click", () => tidyAll(null));
    tools.prepend(b);
    // Worked out after the drawing, off the first paint.
    setTimeout(() => {
      const n = overlapCount(shown(hooks.at), hooks.at);
      b.className = n ? "btn tidy on" : "btn tidy";
      if (n) b.title = `${n === 1 ? "Two parts lie" : `Parts lie`} over one another: lay it all out afresh`;
    }, 0);
  }
  return {
    ...canvas,
    picked: () => [...picked],
    pick: (id) => { if (!picked.delete(id)) picked.add(id); },
    unpickAll: () => picked.clear(),
    drawNow: () => { if (waiting) drawInParts(hooks.at); },
    frameOf: (id) => scene.items.get(id)?.frame ?? (scene.frames.has(id) ? scene.frames.get(id)!.parent : undefined),
    posOf: (id) => { const it = scene.items.get(id); return it ? hooks.at[id] ?? { x: it.auto.x, y: it.auto.y } : undefined; },
    expand: (ids) => [...expand(scene, ids)],
    tidy: (only) => tidyAll(only),
  };
  function tidyAll(only: Id[] | null) {
    const moved = only?.length === 1 && scene.frames.has(only[0]) ? arrangeInside(scene, hooks.at, hooks.folded, only[0])
      : only ? unfoldMoves(scene, hooks.at, tidyScene(shown(hooks.at), hooks.at, expand(scene, only)))
      : changed(scene, hooks.at, arrangeAll(scene, hooks.folded));
    const n = Object.keys(moved).length;
    const frame = only?.length === 1 && scene.frames.has(only[0]);
    hooks.moved(moved, n ? `Tidied ${frame ? "what's inside" : only ? "those nodes" : "the graph"}: ${n} moved. Only the layout changed.` : only && !frame ? "Already tidy: nothing overlaps." : "Already tidy: laying it out again moves nothing.");
  }
}

// ---------------------------------------------------------------- the scene
//
// The graph as flat lists: items (anything drawn at one place: a node, a
// pill, a dot), frames (drawn around what they hold), and wires between
// ends. The automatic layout gives every item a place; saved places win.

type End =
  | { item: Id; dx: number; dy: number }   // a point on an item
  | { frame: Id; port: number; right?: boolean } // a frame's parameter port; right: one of its results
  | { frameOut: Id };                      // a frame's output, on its right edge
interface Item {
  key: Id;
  frame: Id | null;
  w: number; h: number;
  auto: Pos;
  draw: (g: SVGGElement) => void;
  out?: Pos;            // where its value leaves, for the value chip
  value?: Id;           // whose value the chip shows
  solid: boolean;       // wires running under it are drawn as tunnels
  label?: Box;          // words drawn outside it (a dot's name), relative to it
  name?: string;        // what it is called, for a folded box that holds it
  note?: string;       // its own comment (E291), said by a folded box that holds it
  top?: number;         // its comment's row, the top of its box (E316): pos is the box's top, its body starts below the row
  ran?: number;         // its place in the order effects run (E265), shown
  own?: { w: number; h: number }; // its own size, when it can be resized
}
// note and top: its own comment, the top row of its box (I381, as an item's).
interface Frame { id: Id; parent: Id | null; title: string; cls: string; note?: string; hints?: Map<Id, string>; top?: number; wiresIn?: true; binders: Id[]; labels: string[]; results?: Id[]; resultLabels?: string[]; out: End | null; pad: [number, number, number, number]; minH: number; minW: number }
// tuple: a wire carrying a tuple is drawn bundled, one thick wire (E167b,
// PORTS-2026-11-01.md §5). Its parts aren't written on it, and it doesn't
// fan out (I9034, Ersagun 2026-12-22: "Let's get rid of it").
interface Wire { from: End; to: End; cls: string; edge?: Id; use?: { dot: Id; ref: Id }; flow: boolean; tuple?: true }
interface Scene {
  items: Map<Id, Item>;
  frames: Map<Id, Frame>;
  wires: Wire[];
  sources: Map<Id, End>;     // where each binder's value comes from
  result: End | null;        // the definition's result
  defId: Id;
  lit: Set<Id>;              // highlighted with the selection: a binding's uses
  faded?: Set<Id>;           // items of loose parts, drawn faded
  chains?: Id[][];           // an action's steps, in the order they run
  then?: [End, End][];       // from each step to the next
}

// A laid-out piece, in its own coordinates: how far it reaches, where its
// output is (as a point for the layout and an end for wires), and where
// each of its items goes.
interface Sub { w: number; h: number; outX: number; outY: number; out: End; at: Map<Id, Pos> }
const shift = (into: Map<Id, Pos>, sub: Sub, x: number, y: number) => { for (const [k, p] of sub.at) into.set(k, { x: p.x + x, y: p.y + y }); };

// A let whose value is a use with no body (L211): the use's produced
// ports are its outputs, each wired straight to what reads it, so the let's
// dot isn't drawn when nothing reads the value whole. Per program: each
// let's binder with its value, and the refs to each binder.
const letsOf = new WeakMap<Code["nodes"], { value: Map<Id, Id>; refs: Map<Id, Id[]>; reader: Map<Id, Id>; holder: Map<Id, Id> }>();
function lets(code: Code) {
  let m = letsOf.get(code.nodes);
  if (!m) {
    m = { value: new Map(), refs: new Map(), reader: new Map(), holder: new Map() };
    for (const n of nodeValues(code.nodes)) {
      if (isCall(n)) {
        const l = code.nodes[n.fn];
        if (l?.kind === "lambda") l.params.forEach((b, i) => { if (n.args[i]) { m!.value.set(b, n.args[i]); m!.holder.set(n.args[i], b); } });
        else if (n.args.length === 1) m.reader.set(n.args[0], n.id);
      }
      else if (n.kind === "ref" && code.nodes[n.target]?.kind === "binder") m.refs.set(n.target, [...(m.refs.get(n.target) ?? []), n.id]);
    }
    letsOf.set(code.nodes, m);
  }
  return m;
}
// The output End of a bodyless use's i-th produced port, by this key.
const portKey = (use: Id, i: number) => `${use}.port.${i}`;

// `owner`: for a loose part, the frame of the definition it lies loose
// from, where its nodes are drawn, greyed.
function build(code: Code, pres: Presentation, info: Info | null, defId: Id, hooks: GraphHooks, loose = false, owner: Id | null = null): Scene {
  const names = pres.names;
  const node = (id: Id) => code.nodes[id];
  const name = (id: Id) => names[id] ?? (node(id)?.kind === "builtin" ? (node(id) as NodeOf<"builtin">).op : "?");
  const typeOf = (id: Id) => shownType(info, id, names) ?? "";
  // The definition's own type with the units its signature shows, a pin's
  // too (L252, QA 11-15 Q1), as the text's signature line shows it.
  const defType = (id: Id) => {
    const t = info?.typeOf.get(id), w = t && withUnits(code, id, info!.subst.zonk(t), names);
    return w ? showIn(w.type, w.names, info!.subst) : typeOf(id);
  };
  const sel = (id: Id) => (hooks.selected === id ? " sel" : "");
  const errs = new Set((info?.errors ?? []).map((e) => e.id));
  const dotOf = (id: Id): Id | null => {
    const n = node(id);
    return n?.kind === "ref" && node(n.target)?.kind === "binder" ? n.target : null;
  };
  // A loose part's inputs stand for variables of its definition: their
  // uses are get nodes with those names, as it has no frame of its own.
  const lp = loose ? looseParts(code, defId, hooks.home ?? {}) : null;
  const looseIns = new Set(lp?.params ?? []);
  // A step done for its effect: `_ = print(…)`, or a binder with no name
  // that nothing reads (one written in text as `print(…); 0` has none). An
  // unnamed one was drawn as a let's dot called "?", out of the steps'
  // column and numbering (Ersagun 2026-11-22: "weird decisions for the last
  // action").
  const reads = new Set<Id>();
  { const d = node(defId); if (d) for (const x of subtree(code, d.id)) { const r = node(x); if (r?.kind === "ref") reads.add(r.target); } }
  const quiet = (b: Id) => name(b) === "_" || (names[b] === undefined && !reads.has(b));
  const named = (b: Id) => (hooks.named.has(b) || looseIns.has(b)) && !quiet(b);
  // A let's binder holding a use with no body, shown without its dot: the
  // use and its produced ports (L211).
  const fedBy = (b: Id): { use: Id; ports: string[] } | null => {
    if (named(b) || quiet(b)) return null;
    const v = lets(code).value.get(b), u = v ? node(v) : undefined;
    if (!isUse(u) || u.body !== undefined) return null;
    const ports = answerKeys(code, u);
    return ports.length ? { use: u.id, ports } : null;
  };
  // A part read of such a binder, b.<port>: a wire from that port.
  const partOf = (id: Id): string | null => {
    const n = node(id);
    if (!isCall(n) || n.args.length !== 1) return null;
    const f = node(n.fn), b = dotOf(n.args[0]);
    const at = f?.kind === "ref" ? tuplePlace(f.target) : null;
    const fed = b && at ? fedBy(b) : null;
    return fed && fed.ports.length === at![1] ? portKey(fed.use, at![0]) : null;
  };
  // Drawn without its dot: one port, whose one ref is a wire from it; or
  // several, all read by part. A one-port value read twice keeps its dot,
  // as any shared value does: without it the port fed two inputs with no
  // dot to see, select or drag, and a drag of the port onto either input
  // was refused as "already that" (I201, Ersagun 2026-11-11).
  const dotless = (b: Id): boolean => {
    const fed = fedBy(b);
    return !!fed && (fed.ports.length === 1 ? (lets(code).refs.get(b) ?? []).length <= 1 : (lets(code).refs.get(b) ?? []).every((r) => { const p = lets(code).reader.get(r); return !!p && !!partOf(p); }));
  };
  // A loose part's own result: its output wires the part back in, even
  // when it is a lone pill (a literal has no other output).
  const looseTop = lp?.expr;
  const titled = (el: SVGElement, t: string) => { if (t) el.append(s("title", {}, t)); return el; };

  const items = new Map<Id, Item>();
  const frames = new Map<Id, Frame>();
  const wires: Wire[] = [];
  const sources = new Map<Id, End>();
  const chains: Id[][] = [], then: [End, End][] = [];
  const usesOf = new Map<Id, Id[]>();
  let frame: Id | null = null;   // the frame being laid out

  // A node's size: what it shows, or bigger where it was made bigger by
  // hand (I49).
  // Each resizable node's own size, what it shows (its smallest).
  const natural = new Map<Id, { w: number; h: number }>();
  const sized = (id: Id, w: number, h: number): [number, number] => {
    natural.set(id, { w, h });
    const z = hooks.sizes?.[id];
    return z ? [Math.max(w, z.w), Math.max(h, z.h)] : [w, h];
  };
  // The corner a selected node is resized by: drag it either way, down to
  // the node's own size, or double-click it for that size again. Drawn
  // last, over the node's words and ports, with a square to grab rather
  // than its two thin strokes (Ersagun 2026-11-01: "I have to wiggle my
  // mouse pixel by pixel").
  const grip = (g: SVGGElement, id: Id, w: number, h: number) => {
    const own = natural.get(id);
    if (!hooks.resized || hooks.selected !== id || !own) return;
    const at = { "data-resize": id, "data-w": String(w), "data-h": String(h), "data-min-w": String(own.w), "data-min-h": String(own.h) };
    const handle = s("g", { class: "grip", ...at });
    handle.append(s("rect", { x: w - 16, y: h - 16, width: 18, height: 18, class: "grip-hit" }), s("path", { d: `M${w - 12} ${h - 2} L${w - 2} ${h - 12} M${w - 7} ${h - 2} L${w - 2} ${h - 7}` }));
    g.append(titled(handle, "Drag to resize this node; double-click for its own size"));
  };
  // A node's choices (E292), a fork on its top right corner. Its comment
  // is the line above it (E316, Ersagun 2026-11-26), drawn by render.
  const noteMark = (g: SVGGElement, key: Id, w: number) => {
    const ch = hooks.choices?.get(key);
    if (ch) g.append(choiceMark(key, w - 9, -7, ch));
  };
  // How wide a node is for its comment's row to say its first line, up
  // to a cap past which it's cut (I382: a value's or a get's 30 px said "n…").
  // A node resized by hand keeps the width given it, its comment cut to
  // fit (I9031: a comment widened it, and it couldn't be made narrower).
  const noteW = (key: Id): number => {
    const c = key !== defId && !hooks.sizes?.[key] ? pres.comments[key] : undefined;
    return c ? Math.min(NOTEMAX, tw(resolveRefs(c, (r) => pres.names[r] ?? r).split("\n")[0], NOTEPX) + 16) : 0;
  };
  const item = (key: Id, w: number, h: number, draw: (g: SVGGElement) => void, extra: Partial<Item> = {}): Sub => {
    const drawn = (g: SVGGElement) => { draw(g); grip(g, key, w, h); noteMark(g, key, w); };
    const own = natural.get(key);
    const c = key !== defId ? pres.comments[key] : undefined;
    // A comment is the node's top row, inside its box, which the layout
    // and Tidy count like the rest of it (E316).
    const top = c ? NOTEH : 0;
    items.set(key, { key, frame, w, h, auto: { x: 0, y: 0 }, draw: drawn, solid: true, ...(own && hooks.resized ? { own } : {}), ...(c ? { note: resolveRefs(c, (r) => pres.names[r] ?? r), top } : {}), ...extra });
    return { w, h: h + top, outX: w, outY: top + h / 2, out: { item: key, dx: w, dy: h / 2 }, at: new Map([[key, { x: 0, y: 0 }]]) };
  };
  // A use of a binding wired into (item, dx, dy): a wire from its source,
  // or nothing here when the use is drawn as a get node.
  const useAt = (ref: Id, dot: Id, to: End) => {
    // The source is filled in once every source is known.
    wires.push({ from: { item: "", dx: 0, dy: 0 }, to, cls: "use", use: { dot, ref }, flow: false });
    usesOf.set(dot, [...(usesOf.get(dot) ?? []), ref]);
  };

  const effectsOf = (call: Call): { does: string[]; handles?: string; why?: string } => {
    // Effects this call itself brings in: from the callee's own signature,
    // not from the row it was unified with here.
    const f = node(call.fn);
    if (f.kind !== "ref" || !info) return { does: [] };
    let t: Type | undefined;
    if (SIGS[f.target]) t = sigType(info, f.target);
    else if (info.schemes.get(f.target)) t = info.schemes.get(f.target)!.type;
    const z = t ? info.subst.zonk(t) : null;
    // A `/` (or sqrt, log, ^, mod, or a definition with only such a
    // Choice) whose inputs are known to be fine here has no Choice here
    // (L125b): only the calls that can give no answer say so.
    const answered = info.answered?.has(call.id);
    // An effect's operation (random(), get state()) does its effect
    // (E265): its signature is the effect's, not a scheme of its own.
    const op = !t && node(f.target)?.kind === "variant" ? ownerOfTypeParts(code).get(f.target) : undefined;
    const td = op ? node((node(op) as NodeOf<"def">).body ?? "") : undefined;
    if (op && td?.kind === "typedef" && td.effect) return { does: [name(op)] };
    const does = z?.t === "fn" ? z.eff.effs.filter((e) => !(answered && e === CHOICE)).map(name) : [];
    const handles = HANDLES[f.target] ? name(HANDLES[f.target]) : undefined;
    const why = does.includes(name(CHOICE)) ? NO_ANSWER[f.target] : undefined;
    return { does, handles, why };
  };

  // The order a definition's calls with effects run in (E265; SPEC 5.1:
  // a call's inputs left to right, then the call; a let's value, then
  // what follows). Each number says what runs before what in one run of
  // the definition. A function written in place runs when it's called,
  // maybe many times, so its calls are numbered on their own, from 1 (one
  // with no inputs given to a call runs inside it, and is numbered on); a
  // match's cases each go on from what came before, as only one runs.
  const runOrder = (() => {
    const at = new Map<Id, number>();
    if (!hooks.order) return at;
    const seqs: Id[][] = [];
    const walk = (id: Id | null | undefined, seq: Id[], seen: Set<Id>): Id[] => {
      const n = id ? node(id) : undefined;
      if (!n || seen.has(n.id)) return seq;
      seen.add(n.id);
      if (n.kind === "lambda") { const own = walk(n.body, [], seen); if (own.length) seqs.push(own); return seq; }
      if (n.kind === "match" || n.kind === "fold") {
        const before = walk(n.scrutinee, seq, seen);
        let longest = before;
        for (const a of [...n.arms.map((x) => (node(x) as NodeOf<"arm">).body), ...(n.kind === "match" && n.otherwise ? [n.otherwise] : [])]) {
          const arm = walk(a, [...before], seen);
          seqs.push(arm);
          if (arm.length > longest.length) longest = arm;
        }
        // Each case numbered on from the scrutinee; what follows the match
        // on from the longest.
        return longest;
      }
      if (isUse(n)) {
        // A call read sideways: what it's given, then it, then its body.
        for (const a of Object.values(n.given)) seq = walk(a, seq, seen);
        return n.body ? walk(n.body, seq, seen) : seq;
      }
      if (isCall(n)) {
        const f = node(n.fn);
        if (f?.kind === "lambda") { for (const a of n.args) seq = walk(a, seq, seen); seen.add(f.id); return walk(f.body, seq, seen); }
        // A thunk given to a call runs inside it, then and there (first's
        // `() => read whole number(…)`, a handler's body): numbered on.
        for (const a of n.args) { const l = node(a); if (l?.kind === "lambda" && !l.params.length && !seen.has(a)) { seen.add(a); seq = walk(l.body, seq, seen); } else seq = walk(a, seq, seen); }
        if (effectsOf(n).does.length) seq.push(n.id);
        return seq;
      }
      for (const c of children(n)) seq = walk(c, seq, seen);
      return seq;
    };
    const d = node(defId);
    const top = d?.kind === "def" && d.body ? walk(node(d.body)?.kind === "lambda" ? (node(d.body) as NodeOf<"lambda">).body : d.body, [], new Set()) : [];
    // A case's calls share numbers with the other cases': each seq is a
    // path, and a call keeps the first number it was given.
    for (const q of [top, ...seqs]) q.forEach((c, i) => { if (!at.has(c)) at.set(c, i + 1); });
    return at;
  })();

  const holeType = (id: Id) => {
    const hi = info?.holes.get(id);
    if (!hi) return "";
    const w = holeWithUnit(code, defId, id, info!.subst.zonk(hi.expected), names);
    return w ? showIn(w.type, w.names, info!.subst) : showIn(hi.expected, names, info!.subst);
  };

  const pill = (id: Id, text: string, cls: string, src?: Id, more?: string): Sub => {
    const w = Math.max(28, tw(text) + 18, noteW(id)), h = 24;
    return item(id, w, h, (g) => {
      const r = titled(s("rect", { width: w, height: h, rx: 12, class: `pill ${cls}${sel(id)}${errs.has(id) ? " err" : ""}`, "data-id": id }), [typeOf(id), more].filter(Boolean).join("\n\n"));
      g.append(r, s("text", { x: w / 2, y: 16, class: "pl", "text-anchor": "middle" }, text));
      if (src) r.setAttribute("data-src", src);
      if (cls.includes("hole")) r.setAttribute("data-slot", id);
      else r.setAttribute("data-move", id);
      if (id === looseTop && !cls.includes("hole")) g.append(titled(s("circle", { cx: w, cy: h / 2, r: 5, class: "outp", "data-out": id }), "Drag onto an empty input to wire this part in"));
    // A literal says its value already; a hole has none.
    }, { value: cls.includes("hole") || cls === "lit" ? undefined : id, out: { x: w, y: h / 2 } });
  };

  // A use that isn't wired straight into a call's input: a small end for
  // the wire, or a get node.
  const useNode = (ref: Id, dot: Id): Sub => {
    if (named(dot)) {
      const sub = pill(ref, name(dot), "var get");
      const it = items.get(ref)!;
      it.value = undefined;
      const draw = it.draw;
      it.draw = (g) => {
        draw(g);
        const r = g.firstChild as SVGElement;
        r.setAttribute("data-slot", ref);
        titled(r, `${name(dot)}${typeOf(ref) ? ` : ${typeOf(ref)}` : ""}: a get node, a use of ${name(dot)}. Drag its dot to use ${name(dot)} elsewhere too`);
        g.append(s("circle", { cx: it.w, cy: it.h / 2, r: 4, class: "src", "data-src": dot }));
      };
      usesOf.set(dot, [...(usesOf.get(dot) ?? []), ref]);
      return sub;
    }
    const sub = item(ref, 10, 18, (g) => g.append(titled(s("circle", { cx: 5, cy: 9, r: 4, class: `inp use${sel(ref)}`, "data-slot": ref, "data-id": ref }), `${name(dot)}${typeOf(ref) ? ` : ${typeOf(ref)}` : ""}`)), { solid: false });
    useAt(ref, dot, { item: ref, dx: 1, dy: 9 });
    return sub;
  };

  // An input's argument: laid out to its left, or (a variable shown as a
  // wire) nothing, the wire comes from the variable's source.
  // The functions given to for some, whose own for somes they take in.
  const someArgs = new Set<Id>();
  const arg = (a: Id): Sub | null => {
    const d = dotOf(a);
    if (d && !named(d)) return null;
    if (partOf(a)) return null;
    return lay(a);
  };

  const lay = (id: Id): Sub => {
    const n = node(id);
    const d = dotOf(id);
    if (d) return useNode(id, d);
    const pk = partOf(id);
    if (pk) {
      const sub = item(id, 10, 18, (g) => g.append(titled(s("circle", { cx: 5, cy: 9, r: 4, class: `inp use${sel(id)}`, "data-slot": id, "data-id": id }), typeOf(id))), { solid: false });
      useAt(id, pk, { item: id, dx: 1, dy: 9 });
      return sub;
    }
    if (isUse(n)) return solve(id, n);
    switch (n.kind) {
      // A text node is clipped shorter than in the blocks: a node is read
      // at a glance, and the whole text is on hover (Ersagun 2026-10-29).
      case "lit": { const l = n.digits !== undefined ? { short: n.digits, full: undefined } : litLabel(n.value, 18); return pill(id, l.short, "lit", undefined, l.full); }
      case "hole": return pill(id, `□ ${holeType(id)}`.trim(), "hole");
      case "ref": {
        const t = node(n.target);
        return pill(id, name(n.target), t?.kind === "variant" ? "con" : "fnref");
      }
      case "lambda": {
        // (y) => (angle) => … is one function of two things to the reader:
        // one frame with both parameters.
        const params = [...n.params];
        let body = n.body;
        for (let b = node(body); b?.kind === "lambda"; b = node(body)) { params.push(...b.params); body = b.body; }
        // for some((length) => for some((angle) => …)) is one frame with
        // both unknowns under one for some node (CONFUSING.md item 5).
        if (someArgs.has(id)) for (let c = node(body); ; c = node(body)) {
          const lam = isCall(c) && !dotOf(body) && node(c.fn)?.kind === "ref" && (node(c.fn) as NodeOf<"ref">).target === S.exists && c.args.length === 1 && !dotOf(c.args[0]) ? node(c.args[0]) : null;
          if (lam?.kind !== "lambda") break;
          params.push(...lam.params); body = lam.body;
        }
        // A function of nothing is an action, run when what it's given to
        // asks: first(queens(8), else nil) in the text.
        // A function that names its results (L128b) gives each part to
        // its own port on the right edge, a tuple(…) of them not drawn.
        const own = portsOf(code.nodes, id), rs = own && !own.condition ? own.results : [];
        return region(id, params.length ? paramsTitle(params.map(name)) : "action", params, body, "lam", rs, tupleParts(body, rs.length));
      }
      case "match": return takenApart(code, info, n) && !hooks.tree?.has(id) ? apartStep(id, n) : cases(id, n);
      case "fold": return cases(id, n);
      case "call": {
        if (node(n.fn).kind === "lambda") return letRegion(n);
        // A fold to a function, applied to its starts: one fold node with
        // a port per start, each case's frame given them by name, as the
        // text reads it (fold placed from distance = 1).
        const from = foldFrom(code, n, name);
        return from ? cases(id, from.fold, { args: n.args, lams: new Map(from.arms.map((x) => [x.arm.id, x.lam])) }) : call(id, n);
      }
      default: return pill(id, n.kind, "lit");
    }
  };

  // [3, 1, 2] is list of(3, 1, 2), or cons(3, cons(1, cons(2, nil))) as
  // older programs keep it: drawn as the one list it is, an input per
  // item, as the text shows it.
  const listItems = (id: Id): Id[] | null => {
    // Written as one `list of` call (L181), its inputs are the items.
    const top = node(id), tf = isCall(top) ? node(top.fn) : null;
    if (isCall(top) && tf?.kind === "ref" && tf.target === S.listOf) return [...top.args];
    const out: Id[] = [];
    for (let n = node(id); ; n = node((n as Call).args[1])) {
      if (n.kind === "ref" && n.target === NIL) return out;
      const f = isCall(n) ? node(n.fn) : null;
      if (f?.kind !== "ref" || f.target !== CONS || !isCall(n) || dotOf(n.args[1])) return null;
      out.push(n.args[0]);
    }
  };
  // The nil a list made of cons cells ends in, drawn as its last input so
  // another list can take its place (I9025: cons((head, 1), nil) was drawn
  // as a list of one, with no place for the rest that was to come). A
  // `list of` call has none: its items are all it has.
  const listEnd = (id: Id): Id | null => {
    let at = id;
    for (let n = node(at); isCall(n) && node(n.fn)?.kind === "ref" && (node(n.fn) as NodeOf<"ref">).target === CONS; n = node(at)) at = n.args[1];
    return at === id ? null : at;
  };

  // Arguments stacked in a column left of a box, each wired into its input.
  // `box` is drawn at (bx, by); portY gives each input's height on it.
  const withArgs = (inputs: Id[], kids: (Sub | null)[], bw: number, bh: number, boxKey: Id, portY: (i: number, by: number) => number, cls: (i: number) => string = () => ""): { sub: Omit<Sub, "out" | "outX" | "outY">; bx: number; by: number } => {
    const gap = 8;
    const ks = kids.map((k) => k ?? { w: 0, h: 18 });
    const colW = Math.max(0, ...ks.map((k) => k.w));
    const kidsH = ks.reduce((a, k) => a + k.h, 0) + gap * Math.max(0, ks.length - 1);
    const h = Math.max(kidsH, bh);
    const bx = kids.length ? colW + 34 : 0, by = (h - bh) / 2;
    const at = new Map<Id, Pos>();
    at.set(boxKey, { x: bx, y: by });
    let y = (h - kidsH) / 2;
    kids.forEach((k, i) => {
      const to: End = { item: boxKey, dx: 0, dy: portY(i, 0) };
      if (!k) {
        const dt = dotOf(inputs[i]) ?? partOf(inputs[i]);
        if (dt) useAt(inputs[i], dt, to);
      } else {
        shift(at, k, colW - k.w, y);
        wires.push({ from: k.out, to, cls: cls(i), edge: inputs[i], flow: true });
      }
      y += ks[i].h + gap;
    });
    return { sub: { w: bx + bw, h, at }, bx, by };
  };

  // A call: arguments stacked on the left, wired into the node's inputs.
  // A part of a tuple read by position, named as the function that gave
  // it named that result (L128b): first(r) reads .drift. What it's read
  // from is followed through lets and definitions to that function.
  const partName = (field: Id, from: Id): string | null => { const port = partPort(code, field, from); return port && names[port] ? names[port] : null; };
  const call = (id: Id, n: Call): Sub => {
    const f = node(n.fn);
    const nota = f.kind === "ref" ? pres.style.notation[f.target] : undefined;
    const list = listItems(id);
    // A field read is labelled .x, so what's wired in reads as p.x.
    const field = f.kind === "ref" && node(f.target)?.kind === "field" && !isOperation(code, f.target);
    // An implementation is drawn as the interface at its type, one input
    // per operation, named (BACKLOG E152): not as a call of its record.
    const ops = implementationOps(code, n.fn);
    const at = ops ? /^(\S+) (.+)$/.exec(typeOf(id)) : null;
    const port = field && n.args.length === 1 ? partName(f.target, n.args[0]) : null;
    const label = list ? "list" : at ? `${at[1]} at ${at[2]}` : port ? `.${port}` : f.kind === "ref" ? (nota?.glyph?.trim() || `${field ? "." : ""}${name(f.target)}`) : "apply";
    // a ++ b ++ c is one ++ node with three inputs, as the text writes it;
    // an inner ++ with a dot on it stays its own node.
    const end = list ? listEnd(id) : null;
    const inputs = (list && (end ? [...list, end] : list)) ?? chainOperands(code, id, (a) => !!dotOf(a)) ?? (f.kind === "ref" ? n.args : [n.fn, ...n.args]);
    // An input with nothing in it is drawn as an empty port, not a node
    // (NODE-EDITOR.md "Loose parts", rule 3): click it for the palette.
    const empty = (a: Id) => node(a)?.kind === "hole";
    // A list written in place as an input, sum([1, 2, 3]), is drawn on the
    // node itself: a socket per item, bracketed, and an empty one after
    // them that adds an item, clicked or wired to (E166, PORTS-2026-11-01.md
    // §4; prior art: Blender's multi-input sockets). The list node isn't
    // drawn: it is the port. An empty list stays a value of its own.
    const inPlace = (a: Id): Id[] | null => {
      if (list || ops || f.kind !== "ref" || inputs !== n.args || empty(a) || dotOf(a)) return null;
      const items = listItems(a);
      return items?.length ? items : null;
    };
    const rows: { a: Id; list?: Id; add?: boolean }[] = inputs.flatMap((a) => {
      const items = inPlace(a);
      return items ? [...items.map((x) => ({ a: x, list: a })), { a, list: a, add: true }] : [{ a }];
    });
    if (f.kind === "ref" && f.target === S.exists && n.args.length === 1) someArgs.add(n.args[0]);
    const kids = rows.map((r) => (r.add || empty(r.a) ? null : arg(r.a)));
    const eff = effectsOf(n);
    const badge = [...eff.does, ...(eff.handles ? [`handles ${eff.handles}`] : [])].join(" · ");
    // A definition's call names its ports, as its solve does, so a call and
    // the same box used another way read alike (E168b, PORTS-2026-11-01.md
    // §3): fall(distance, speed, gravity, time). One input, an operator's
    // glyph, or a list on a port goes without.
    const d = f.kind === "ref" ? node(f.target) : null;
    const params = d?.kind === "def" && d.body && node(d.body)?.kind === "lambda" ? (node(d.body) as NodeOf<"lambda">).params : null;
    const named = !!params && params.length === n.args.length && params.length > 1 && !nota?.glyph?.trim() && rows.length === inputs.length && inputs === n.args;
    const portNames = ops && ops.length === n.args.length ? ops.map(name) : named ? params!.map(name) : null;
    // A list, or a chain of one operation, takes one more input at its +.
    const grows = !!hooks.addItem && (!!list || (f.kind === "ref" && ASSOCIATIVE.has(f.target) && n.args.length === 2));
    const plus = grows ? 16 : 0;
    const [bw, bh] = sized(id, Math.max(44, noteW(id), tw(label, 8.2) + 24, badge ? tw(badge, 6.4) + 16 : 0, portNames ? Math.max(...portNames.map((l) => tw(l, 6.6))) + 30 : 0),
      (portNames ? 30 + rows.length * 20 : Math.max(30, rows.length * 18 + 12)) + (badge ? 14 : 0) + plus);
    const top = badge ? 14 : 0;
    const portY = (i: number) => (portNames ? top + 30 + i * 20 : top + ((bh - top - plus) / (rows.length + 1)) * (i + 1));
    item(id, bw, bh, (g) => {
      g.append(titled(s("rect", { width: bw, height: bh, rx: 7, class: `cn${eff.does.length ? " eff" : ""}${eff.handles ? " handler" : ""}${sel(id)}${errs.has(id) ? " err" : ""}`, "data-id": id, "data-move": id }), typeOf(id)));
      if (badge) g.append(titled(s("text", { x: bw / 2, y: 11, class: "badge", "text-anchor": "middle" }, badge), eff.why ? `Choice: it can give no answer, ${eff.why}` : badge));
      const ran = ranOf(id);
      if (ran) g.append(effectBadge(String(ran), `${ran === 1 ? "The first" : `Number ${ran}`} of the calls with effects here to run (${badge}): a call's inputs run left to right, then the call; a function written in place numbers its own from 1, as it runs when it's called (one with no inputs given to a call runs there, and goes on from it)`));
      g.append(s("text", { x: bw / 2, y: portNames ? top + 19 : top + (bh - top) / 2 + 5, class: "cl", "text-anchor": "middle" }, label));
      portNames?.forEach((l, i) => g.append(s("text", { x: 9, y: portY(i) + 4, class: "portl" }, l)));
      // Each list's bracket, under its sockets.
      for (const l of new Set(rows.flatMap((r) => (r.list ? [r.list] : [])))) {
        const ys = rows.flatMap((r, i) => (r.list === l ? [portY(i)] : []));
        g.append(titled(s("rect", { x: -8, y: ys[0] - 8, width: 16, height: ys[ys.length - 1] - ys[0] + 16, rx: 8, class: `list-port${sel(l)}${errs.has(l) ? " err" : ""}`, "data-id": l }), `${typeOf(l)}: a list written in place, a socket per item`));
      }
      rows.forEach((r, i) => {
        if (!r.add) return;
        const add = s("g", { class: "add-inp", ...(hooks.addItem ? { "data-add": r.list! } : {}) });
        add.append(s("circle", { cx: 0, cy: portY(i), r: 5 }), s("text", { x: 0, y: portY(i) + 3.5, "text-anchor": "middle" }, "+"));
        g.append(titled(add, "Add an item to this list: click, or drag a value here"));
      });
      // An empty input takes a click a few pixels around it too: drawn
      // small, it was a few pixels wide when zoomed out (I9022).
      const hit = (a: Id, i: number, say: string) => titled(s("circle", { cx: 0, cy: portY(i), r: 5, class: "hit", "data-slot": a, "data-id": a }), say);
      rows.forEach(({ a, add }, i) => add || (empty(a)
        ? g.append(s("circle", { cx: 0, cy: portY(i), r: 5, class: `inp empty${sel(a)}${errs.has(a) ? " err" : ""}`, "data-slot": a, "data-id": a }), hit(a, i, `${holeType(a) ? `${holeType(a)}: ` : ""}empty. Click it for the palette, or drag a value onto it`))
        : g.append(titled(s("circle", { cx: 0, cy: portY(i), r: 5, class: "inp", "data-slot": a }), typeOf(a)))));
      if (grows) {
        const add = s("g", { class: "add-inp", "data-add": id });
        add.append(s("circle", { cx: 0, cy: bh - 11, r: 6 }), s("text", { x: 0, y: bh - 7.5, "text-anchor": "middle" }, "+"));
        g.append(titled(add, list ? "Add an item at the end" : "Add an input at the end"));
      }
      g.append(titled(s("circle", { cx: bw, cy: bh / 2, r: 5, class: "outp", "data-out": id }), "Drag onto another input to share this value there"));
    }, { value: id, out: { x: bw, y: bh / 2 }, name: label === "list" || label === "apply" ? undefined : field ? label.slice(1) : label, ...(ranOf(id) ? { ran: ranOf(id) } : {}) });
    const { sub, bx, by } = withArgs(rows.map((r) => r.a), kids, bw, bh, id, portY);
    return { ...sub, outX: bx + bw, outY: by + bh / 2, out: { item: id, dx: bw, dy: bh / 2 } };
  };

  // A frame: binder ports on its left edge, the body inside, out on the right.
  const PAD = 10, HEAD = 20;
  const portsW = (binders: Id[]) => Math.max(0, ...binders.map((b) => tw(name(b), 6.8) + 18));
  // A definition's results (RESULTS.md) are ports on its right edge, one
  // output each, as a network's outer ports were before #41.
  // parts: the body's tuple(…) arguments, one per result, each laid out
  // and wired to its result port (a lambda's named results, L128b).
  const region = (id: Id, title: string, binders: Id[], body: Id, cls: string, results: Id[] = [], parts: Id[] | null = null): Sub => {
    const outer = frame;
    frame = id;
    const pw = portsW(binders), ph = Math.max(binders.length, results.length && results.length + (parts ? 0 : 1)) * 22;
    binders.forEach((b, i) => sources.set(b, { frame: id, port: i }));
    results.forEach((b, i) => sources.set(b, { frame: id, port: i, right: true }));
    const b = parts ? column(parts, (p, i) => wires.push({ from: p.out, to: { frame: id, port: i, right: true }, cls: "", edge: parts[i], flow: true })) : lay(body);
    frame = outer;
    // Its comment, the box's top row above its title (I381, E316).
    const c = id !== defId ? pres.comments[id] : undefined;
    const top = c ? NOTEH : 0, head = HEAD + top;
    const bx = Math.max(pw + 14, PAD), innerH = Math.max(ph + 8, b.h);
    const by = head + (innerH - b.h) / 2;
    const at = new Map<Id, Pos>();
    shift(at, b, bx, by);
    const rw = results.length ? portsW(results) + 14 : 22;
    const w = Math.max(bx + b.w + rw, tw(title, 6.6) + 20), h = head + innerH + PAD;
    frames.set(id, { id, parent: outer, title, cls, ...(c ? { note: resolveRefs(c, (r) => pres.names[r] ?? r), top } : {}), binders, labels: binders.map(name), ...(results.length ? { results, resultLabels: results.map(name) } : {}), out: parts ? null : b.out, pad: [bx, head, rw, PAD], minH: head + ph + 8 + PAD, minW: tw(title, 6.6) + 36 });
    return { w, h, outX: w, outY: by + b.outY, out: { frameOut: id }, at };
  };

  // Pieces one under another, each told where it ended up.
  const column = (ids: Id[], each: (p: Sub, i: number) => void): Sub => {
    const at = new Map<Id, Pos>();
    const subs = ids.map(lay);
    let y = 0;
    subs.forEach((p, i) => { shift(at, p, 0, y); each(p, i); y += p.h + 14; });
    const h = Math.max(0, y - 14), w = Math.max(0, ...subs.map((p) => p.w));
    return { w, h, outX: w, outY: h / 2, out: subs[0].out, at };
  };
  // The parts of a tuple(…) body, when it has as many as the results.
  const tupleParts = (body: Id, n: number): Id[] | null => {
    if (n < 2 || n > TUPLE_MAX) return null;
    const b = node(body), f = isCall(b) ? node(b.fn) : undefined;
    return isCall(b) && f?.kind === "ref" && f.target === tupleVariant(n) && b.args.length === n ? b.args : null;
  };

  // A relation used in one direction: the given ports are inputs on the
  // left, the solved ones are sources on the right (all from the same
  // solution), and what follows uses them. The badge says whether it's
  // pure: Choice when the solver can find several answers or none.
  const solve = (id: Id, n: Use): Sub => {
    const of = useTarget(code.nodes, n);
    const label = (k: string) => (k === "out" ? "result" : portLabel(code, names, of, k));
    // A use that gives its ports as a tuple (L211) binds none: it has one
    // output, the tuple, like a call.
    const bound = n.binds ?? {}, boundKeys = Object.keys(bound);
    // Used the way the definition declares (RESULTS.md), it reads as a
    // call with one output per result, and its relation holding (= true)
    // goes without saying; another direction says "solve".
    const fd = code.nodes[of]?.kind === "def" ? (code.nodes[of] as NodeOf<"def">) : null;
    const fp = fd ? portsOf(code.nodes, of) : null, rs = fp?.condition ? fp.results : [];
    const declared = !!rs.length && rs.length === boundKeys.length && rs.every((r) => boundKeys.includes(r));
    const holds = (v: Id) => { const t = code.nodes[v]; return t?.kind === "ref" && t.target === "std.bool.true"; };
    const fl = fp?.condition ? [...fp.inputs, ...fp.results] : fd?.body && code.nodes[fd.body]?.kind === "lambda" ? (code.nodes[fd.body] as NodeOf<"lambda">).params : [];
    const at = (k: string) => (fl.includes(k) ? fl.indexOf(k) : fl.length);
    const givenKeys = Object.keys(n.given).filter((k) => !(declared && k === "out" && holds(n.given[k]))).sort((a, b) => at(a) - at(b));
    const inputs = givenKeys.map((k) => n.given[k]);
    const kids = inputs.map(arg);
    // Its mode (MODES.md, E160): how many answers it can give and whether
    // it ends, from the analysis the relational search runs by; the
    // solver's plan says the same of a builtin's equations.
    let badge = "", why = "";
    try {
      const plan = planSolve(code, n);
      const v = plan.mode === "relational" ? solveMode(code, n, names) : null;
      if (v) {
        const { fail, many } = v.answers;
        badge = `${fail || many ? "Choice · " : ""}${many ? (fail ? "any number of answers" : "one answer or more") : fail ? "one answer or none" : "one answer"}${v.ends ? "" : " · may not end"}${v.stuck.length ? " · stuck" : ""}`;
        why = [...v.loops.map((l) => `May not end: ${l}`), ...v.stuck.map((x) => `Stuck: ${x}`)].join("\n");
      } else badge = plan.status === "underdetermined" ? `needs ${plan.needMore} more` : plan.unique ? "one answer" : `Choice${plan.many ? " · several answers" : ""}${plan.canFail ? " · may have none" : ""}`;
    } catch {}
    const choice = /Choice|needs|stuck|may not end/.test(badge);
    const title = `${declared ? "" : "solve "}${pres.style.notation[of]?.glyph?.trim() || name(of)}`;
    // With no body (L211) its produced ports are its outputs, one per row,
    // each wired to what reads it; the value whole, when something reads
    // it so (a dot is drawn), leaves from a last row.
    const produced = n.body === undefined ? answerKeys(code, n) : [];
    const holder = lets(code).holder.get(id);
    const whole = produced.length > 1 && !(holder && dotless(holder));
    const outKeys = n.body === undefined ? (produced.length ? [...produced, ...(whole ? ["(all)"] : [])] : ["(all)"]) : [];
    const rows = Math.max(givenKeys.length, boundKeys.length, outKeys.length);
    // A solved port reads "port → its name" when the two differ: sized as
    // drawn, so a row's two labels don't run together (BACKLOG I132).
    const outLabel = (k: string) => { const b = bound[k]; return name(b) === label(k) ? label(k) : `${label(k)} → ${name(b)}`; };
    const outText = (k: string) => (k === "(all)" ? "all" : label(k));
    const lw = (i: number) => (givenKeys[i] ? tw(label(givenKeys[i]), 6.6) : 0), rw = (i: number) => (boundKeys[i] ? tw(outLabel(boundKeys[i]), 6.6) : outKeys[i] ? tw(outText(outKeys[i]), 6.6) : 0);
    const bw = Math.max(70, noteW(id), tw(title, 8.2) + 24, tw(badge, 6.4) + 16, ...Array.from({ length: rows }, (_, i) => lw(i) + rw(i) + 36));
    const top = 34;
    const bh = top + rows * 20 + 6;
    const portY = (i: number) => top + i * 20 + 8;
    boundKeys.forEach((k, i) => sources.set(bound[k], { item: id, dx: bw + 6, dy: portY(i) }));
    produced.forEach((_, i) => sources.set(portKey(id, i), { item: id, dx: bw, dy: portY(i) }));
    item(id, bw, bh, (g) => {
      g.append(titled(s("rect", { width: bw, height: bh, rx: 7, class: `cn rel${choice ? " eff" : ""}${sel(id)}${errs.has(id) ? " err" : ""}`, "data-id": id, "data-move": id }), typeOf(id)));
      g.append(titled(s("text", { x: bw / 2, y: 12, class: "badge", "text-anchor": "middle" }, badge), why));
      g.append(s("text", { x: bw / 2, y: 27, class: "cl", "text-anchor": "middle" }, title));
      givenKeys.forEach((k, i) => {
        g.append(titled(s("circle", { cx: 0, cy: portY(i), r: 5, class: "inp", "data-slot": n.given[k] }), typeOf(n.given[k])));
        g.append(s("text", { x: 9, y: portY(i) + 4, class: "portl" }, label(k)));
      });
      outKeys.forEach((k, i) => {
        // The one output that is the whole value shares it when dragged.
        const all = k === "(all)" || outKeys.length === 1;
        g.append(s("text", { x: bw - 9, y: portY(i) + 4, class: "portl", "text-anchor": "end" }, outText(k)));
        g.append(titled(s("circle", { cx: bw, cy: portY(i), r: 5, class: "outp", "data-turn": id, ...(all ? { "data-out": id } : {}) }), all ? "Drag onto another input to share this value there" : `${label(k)}: wired to what reads it`));
      });
      boundKeys.forEach((k, i) => {
        const b = bound[k];
        g.append(s("text", { x: bw - 9, y: portY(i) + 4, class: "portl", "text-anchor": "end" }, outLabel(k)));
        g.append(titled(s("circle", { cx: bw, cy: portY(i), r: 6, class: `src${sel(b)}`, "data-src": b, "data-id": b }), `${name(b)}${typeOf(b) ? ` : ${typeOf(b)}` : ""}`));
      });
    }, { name: title });
    const { sub, bx, by } = withArgs(inputs, kids, bw, bh, id, portY);
    if (n.body === undefined) { const oy = portY(outKeys.length - 1); return { ...sub, outX: bx + bw, outY: by + oy, out: { item: id, dx: bw, dy: oy } }; }
    const body = lay(n.body);
    const x = bx + bw + 40, y = Math.max(0, (sub.h - body.h) / 2);
    shift(sub.at, body, x, y);
    return { w: Math.max(sub.w, x + body.w), h: Math.max(sub.h, y + body.h), outX: x + body.outX, outY: y + body.outY, out: body.out, at: sub.at };
  };

  // Statements, `print error(…); 2`: a run of lets with a step done for
  // its effect. They're drawn as one "in order" node, an input each, top
  // to bottom, the value it gives last (Ersagun 2026-11-22: "Would
  // variadic input to a 'ordered actions' node work better?").
  const ranOf = (id: Id) => runOrder.get(id);
  const statements = (id: Id): boolean => {
    for (let c = node(id); isCall(c) && node(c.fn).kind === "lambda"; ) {
      const lam = node(c.fn) as NodeOf<"lambda">;
      if (lam.params.some(quiet)) return true;
      c = node(lam.body);
    }
    return false;
  };
  const acting = (v: Id) => subtree(code, v).some((x) => { const c = node(x); return isCall(c) && effectsOf(c).does.length > 0; });

  // A let: each value flows into its dot; wires from the dot run to the
  // uses. A dot nothing reads (`_ = print(…)`) is a step done for its
  // effect, before what follows. Shown named, the dot is a let node.
  const letRegion = (n: Call): Sub => {
    // A run of lets is one column of steps, then what they lead to.
    const steps: [Id, Id][] = [];
    let rest: Id = n.id;
    for (let c = node(rest); isCall(c) && node(c.fn).kind === "lambda"; c = node(rest)) {
      const lam = node(c.fn) as NodeOf<"lambda">;
      lam.params.forEach((p, i) => steps.push([p, (c as Call).args[i]]));
      rest = lam.body;
    }
    const at = new Map<Id, Pos>();
    // Statements: each step done for its effect, and each named one that
    // acts, is an input of the in order node.
    const ordered = steps.some(([b]) => quiet(b));
    const inOrder = ordered ? steps.filter(([b, v]) => quiet(b) || acting(v)).map(([b]) => b) : [];
    const portY = new Map<Id, number>(), portFrom = new Map<Id, End>();
    const vals = steps.map(([, v]) => lay(v));
    const colW = Math.max(0, ...vals.map((v) => v.w));
    // Steps done only for their effects (print this, then that) read top
    // to bottom, the last one included: nothing flows sideways, so each
    // starts at the left edge, as lines of text do. Lets line up on the
    // right, where their dots are.
    const sequence = steps.every(([b]) => quiet(b));
    let y = 0, w = 0, h = 0, right = 0;
    vals.forEach((v, i) => {
      const b = steps[i][0];
      const vx = sequence ? 0 : colW - v.w;
      shift(at, v, vx, y);
      const py = y + v.outY, x = (sequence ? vx + v.outX : Math.max(colW, vx + v.outX)) + 22;
      const fed = dotless(b) ? fedBy(b) : null;
      portY.set(b, py);
      if (quiet(b)) {
        // Done for its effect: no dot, its value wires into its input.
        portFrom.set(b, v.out);
        right = Math.max(right, vx + v.w);
      } else if (fed) {
        // A use with no body read only by its ports: they are the wires'
        // sources, and no dot is drawn (L211). One port is the value.
        if (fed.ports.length === 1) sources.set(b, sources.get(portKey(fed.use, 0))!);
        right = Math.max(right, vx + v.w);
      } else if (named(b)) {
        // A let node: `name =`, its value wired in; its uses are get nodes.
        const label = `${name(b)} =`;
        const bw = Math.max(44, noteW(b), tw(label, 8.2) + 20), bh = 26;
        item(b, bw, bh, (g) => {
          g.append(titled(s("rect", { width: bw, height: bh, rx: 7, class: `cn letn${sel(b)}`, "data-id": b, "data-move": b }), `${name(b)}${typeOf(b) ? ` : ${typeOf(b)}` : ""}: a let node. Its uses are get nodes; drag its dot to use it elsewhere`));
          g.append(s("text", { x: bw / 2, y: 17, class: "cl", "text-anchor": "middle" }, label));
          g.append(s("circle", { cx: 0, cy: bh / 2, r: 5, class: "inp" }));
          g.append(titled(s("circle", { cx: bw, cy: bh / 2, r: 5, class: `src${sel(b)}`, "data-src": b, "data-id": b }), "Drag onto an input to use it there"));
        }, { value: b, out: { x: bw, y: bh / 2 } });
        at.set(b, { x, y: py - bh / 2 });
        wires.push({ from: v.out, to: { item: b, dx: 0, dy: bh / 2 }, cls: "", flow: true });
        sources.set(b, { item: b, dx: bw, dy: bh / 2 });
        right = Math.max(right, x + bw);
      } else {
        const r = 6;
        item(b, 2 * r, 2 * r, (g) => {
          g.append(titled(s("circle", { cx: r, cy: r, r, class: `reroute${sel(b)}`, "data-src": b, "data-id": b, "data-move": b }), `${name(b)}${typeOf(b) ? ` : ${typeOf(b)}` : ""}. Drag from here to use it; right-click to show it as a let node`));
          g.append(s("text", { x: r, y: -4, class: `dotl${names[b] === undefined ? " anon" : ""}`, "text-anchor": "middle" }, name(b)));
        }, { value: b, out: { x: 2 * r, y: r }, solid: false, label: { x: r - tw(name(b), 6.8) / 2, y: -16, w: tw(name(b), 6.8), h: 14 } });
        at.set(b, { x, y: py - r });
        // The dot shows the value; the node feeding it needn't say it again.
        if ("item" in v.out && items.get(v.out.item)) items.get(v.out.item)!.value = undefined;
        wires.push({ from: v.out, to: { item: b, dx: 0, dy: r }, cls: "", flow: true });
        sources.set(b, { item: b, dx: 2 * r, dy: r });
        right = Math.max(right, x + 2 * r + tw(name(b), 6.8) / 2);
      }
      if (!quiet(b)) portFrom.set(b, sources.get(b) ?? v.out);
      w = Math.max(w, right);
      h = Math.max(h, y + v.h);
      y += v.h + 18;
    });
    const valsH = Math.max(0, y - 18);
    const body = lay(rest);
    // An action's steps run top to bottom: they keep that order in one
    // column wherever the layout puts them, and a dashed line leads from
    // each to the next (Ersagun 2026-10-26: "are they run in sequence?").
    if (sequence && steps.length) {
      const unit = (e: End) => ("item" in e ? e.item : "frameOut" in e ? e.frameOut : null);
      chains.push([...vals.map((v) => unit(v.out)), unit(body.out)].filter((u): u is Id => !!u));
    }
    if (ordered) {
      // The value it gives goes under the steps, in the same column, and
      // into the last input; the node's output is that value.
      const bx = sequence ? 0 : Math.max(0, colW - body.w);
      shift(at, body, bx, y);
      const ys = [...inOrder.map((b) => portY.get(b)!), y + body.outY];
      const froms = [...inOrder.map((b) => portFrom.get(b)!), body.out];
      const down = Math.max(0, 28 - ys[0]);
      if (down) for (const p of at.values()) p.y += down;
      const top = ys[0] + down - 28, nw = 74, last = ys.at(-1)! - ys[0] + 28, nh = last + 14;
      const key = n.id, nx = Math.max(w, bx + body.w) + 40;
      item(key, nw, nh, (g) => {
        g.append(titled(s("rect", { width: nw, height: nh, rx: 7, class: `cn order${sel(key)}`, "data-id": key, "data-move": key }), `In order: each input runs after the one above it, and the last is the value it gives${typeOf(key) ? ` : ${typeOf(key)}` : ""}`));
        g.append(s("text", { x: nw / 2, y: 17, class: "cl", "text-anchor": "middle" }, "in order"));
        ys.forEach((py, i) => {
          const dy = py - ys[0] + 28, step = inOrder[i];
          g.append(titled(s("circle", { cx: 0, cy: dy, r: 5, class: "inp", ...(step ? { "data-id": step } : {}) }), step ? `Step ${i + 1} of ${ys.length}. Right-click to do it earlier or later` : `Step ${i + 1} of ${ys.length}, the value it gives`));
          g.append(s("text", { x: 11, y: dy + 4, class: "portl" }, String(i + 1)));
        });
        g.append(s("circle", { cx: nw, cy: last, r: 5, class: "outp" }));
      }, { out: { x: nw, y: last } });
      at.set(key, { x: nx, y: top });
      froms.forEach((f, i) => wires.push({ from: f, to: { item: key, dx: 0, dy: ys[i] - ys[0] + 28 }, cls: "", flow: true }));
      const oy = top + last;
      return { w: nx + nw, h: Math.max(h, y + body.h) + down, outX: nx + nw, outY: oy, out: { item: key, dx: nw, dy: last }, at };
    }
    const bx = sequence ? 0 : right + 26;
    const by = sequence ? y : Math.max(0, (Math.max(valsH, body.h) - body.h) / 2);
    shift(at, body, bx, by);
    return { w: Math.max(w, bx + body.w), h: Math.max(h, valsH, by + body.h), outX: bx + body.outX, outY: by + body.outY, out: body.out, at };
  };

  // A value taken apart, `tuple(position, velocity) = simulate(inputs)`,
  // is a step like a let (Ersagun 2026-11-14: the match node, with its
  // "then" input holding the rest of the definition, was the language's
  // insides showing): the value goes into a node with an output per name,
  // and what follows is drawn after it, using those outputs.
  const apartStep = (id: Id, n: NodeOf<"match">): Sub => {
    const arm = node(n.arms[0]) as NodeOf<"arm">;
    const at = new Map<Id, Pos>();
    const v = lay(n.scrutinee);
    shift(at, v, 0, 0);
    const title = `${name(arm.variant)}(…) =`;
    const lw = Math.max(0, ...arm.binds.map((b) => tw(name(b), 6.8)));
    const bw = Math.max(64, noteW(id), tw(title, 8.2) + 24, lw + 30), bh = 30 + arm.binds.length * 20;
    const portY = (i: number) => 30 + i * 20;
    item(id, bw, bh, (g) => {
      g.append(titled(s("rect", { width: bw, height: bh, rx: 7, class: `cn letn${sel(id)}${errs.has(id) ? " err" : ""}`, "data-id": id, "data-move": id }), `${name(arm.variant)}(${arm.binds.map(name).join(", ")}) = …: the value taken apart, a name for each part`));
      g.append(s("text", { x: bw / 2, y: 19, class: "cl", "text-anchor": "middle" }, title));
      g.append(titled(s("circle", { cx: 0, cy: 15, r: 5, class: "inp", "data-slot": n.scrutinee }), typeOf(n.scrutinee)));
      arm.binds.forEach((b, i) => {
        g.append(s("text", { x: bw - 10, y: portY(i) + 4, class: "portl", "text-anchor": "end" }, name(b)));
        g.append(titled(s("circle", { cx: bw, cy: portY(i), r: 5, class: `src${sel(b)}`, "data-src": b, "data-id": b }), `${name(b)}${typeOf(b) ? ` : ${typeOf(b)}` : ""}. Drag from here to use it`));
      });
    }, { out: { x: bw, y: portY(0) } });
    const x = v.w + 22, y = Math.max(0, v.outY - 15);
    at.set(id, { x, y });
    wires.push({ from: v.out, to: { item: id, dx: 0, dy: 15 }, cls: "", flow: true });
    arm.binds.forEach((b, i) => sources.set(b, { item: id, dx: bw, dy: portY(i) }));
    const body = lay(arm.body);
    const bx = x + bw + 40, by = 0;
    shift(at, body, bx, by);
    return { w: bx + body.w, h: Math.max(v.h, y + bh, by + body.h), outX: bx + body.outX, outY: by + body.outY, out: body.out, at };
  };

  // if, match and fold are ordinary nodes: the value goes in first, then one
  // function per case, each drawn as a frame whose parameters are that
  // case's fields (and, for a fold, the parts already folded). Only the
  // chosen case's function runs.
  const cases = (id: Id, n: NodeOf<"match"> | NodeOf<"fold">, from?: { args: Id[]; lams: Map<Id, NodeOf<"lambda">> }): Sub => {
    let armNodes = n.arms.map((a) => node(a) as NodeOf<"arm">);
    const isIf = n.kind === "match" && armNodes.length === 2 && armNodes.every((a) => [TRUE, FALSE].includes(a.variant));
    // An if reads then, else, whatever order the arms were stored in.
    if (isIf) armNodes = [...armNodes].sort((a, b) => (a.variant === TRUE ? -1 : b.variant === TRUE ? 1 : 0));
    const type = armNodes[0] && info?.owner.get(armNodes[0].variant);
    // A match on an effect's operations handles that effect (LANGUAGE.md,
    // "Effects you define"), and says so, as the blocks and text do.
    const typeBody = type && (node(type) as NodeOf<"def">)?.body ? node((node(type) as NodeOf<"def">).body!) : null;
    const handles = n.kind === "match" && typeBody?.kind === "typedef" && !!typeBody.effect;
    // One case on a one-case type only takes the value apart, as the text's
    // halves(front, back) = split(tail) does; its function runs next.
    const apart = n.kind === "match" && takenApart(code, info, n);
    const starts = from ? from.lams.get(armNodes[0].id)!.params : [];
    // Taking a value apart names its fields once, on the frame that gets
    // them; the node itself says only whose, when they'd make it long
    // (Ersagun 2026-10-29).
    const fields = apart ? `${name(armNodes[0].variant)}(${armNodes[0].binds.map(name).join(", ")}) =` : "";
    const title = from ? `fold${type ? ` ${name(type)}` : ""} from ${starts.map(name).join(", ")}` : isIf ? "if" : apart ? (fields.length > APART ? `${name(armNodes[0].variant)}(…) =` : fields) : `${handles ? "handle" : n.kind}${type ? ` ${name(type)}` : ""}`;
    const labels = [isIf ? "condition" : "value"];
    const inputs: Id[] = [n.scrutinee];
    // Steps handled or matched on, `handle split book(…); 0`, are framed:
    // drawn loose, the steps read as run before the handle, outside it.
    const sc = node(n.scrutinee);
    const kids: (Sub | null)[] = [isCall(sc) && node(sc.fn).kind === "lambda" && !statements(n.scrutinee) ? region(n.scrutinee, "", [], n.scrutinee, "arm") : arg(n.scrutinee)];
    from?.args.forEach((a, i) => { labels.push(name(starts[i])); inputs.push(a); kids.push(arg(a)); });
    const values = inputs.length;
    // A case with nothing to name is a value, not a function: what it gives
    // is drawn wired straight into its port, with no () => frame round it
    // (CONFUSING.md item 2): an if's then and else, a case like nil.
    const plain = new Set<number>();
    // One whose value comes after steps (print this, then 2) is framed all
    // the same: drawn loose, its steps read as the definition's own, run
    // before the match (Ersagun 2026-11-22, chapters' main: "the action
    // ordering … is broken in both views").
    const addCase = (at: Id, binders: Id[], body: Id, title: string) => {
      const b = node(body);
      if (binders.length || (isCall(b) && node(b.fn).kind === "lambda" && !statements(body))) {
        if (!binders.length) title = ""; inputs.push(at); kids.push(region(at, title, binders, body, "arm")); return; }
      plain.add(inputs.length); inputs.push(body); kids.push(arg(body));
    };
    // A case that only takes one of its fields apart further draws as one
    // row per inner case, the way the text reads it: one port and one frame
    // per row, its names all on that frame's left (PATTERNS.md).
    // A match on values (L164c): an input per value, labelled with it (E225).
    const valueOf = (arm: NodeOf<"arm">) => { const v = arm.value ? node(arm.value) : null; return v?.kind === "lit" ? litLabel(v.value, 18).short : null; };
    const byValue = armNodes.some((a) => a.value);
    const all = n.kind === "match" && !handles && !isIf && !apart && !byValue && !hooks.tree?.has(id) ? matchRows(code, info, n) : null;
    // A case that says what the otherwise says is drawn once, as the
    // otherwise, as the text reads it (sharedOtherwise): chapters' main drew
    // the usage message twice, once for a list of one (Ersagun 2026-11-22).
    const rows = all && flattened(all) ? (n.kind === "match" && n.otherwise ? sharedOtherwise(code, all, n.otherwise).rows : all) : null;
    for (const r of rows ?? []) {
      const pat = patternText(r.pat, name, name);
      labels.push(pat.length > APART ? `${pat.slice(0, APART - 1)}…` : pat);
      addCase(r.at, r.binds, r.body, paramsTitle(r.binds.map(name)));
    }
    for (const arm of rows ? [] : armNodes) {
      const results = arm.results.filter((r): r is Id => r !== null);
      const lam = from?.lams.get(arm.id);
      const params = [...arm.binds, ...results, ...(lam?.params ?? [])];
      labels.push(isIf ? (arm.variant === TRUE ? "then" : "else") : apart ? "then" : valueOf(arm) ?? name(arm.variant));
      // An operation answered later binds the rest after its inputs, read as
      // the text reads it: (item) with rest (ANSWERED-LATER.md).
      const op = handles ? node(arm.variant) : null;
      const later = op?.kind === "variant" && op.later && arm.binds.length === op.fields.length + 1;
      addCase(arm.id, params, lam ? lam.body : arm.body, later ? paramsTitle(arm.binds.slice(0, -1).map(name), name(arm.binds.at(-1)!)) : paramsTitle(params.map(name)));
      // A fold's answer for a field, on hover, says what it holds (I9029:
      // where the list he was building came from, and whether reversed).
      const fr = n.kind === "fold" ? frames.get(arm.id) : undefined;
      if (fr) arm.results.forEach((r, i) => { if (r) (fr.hints ??= new Map()).set(r, `${name(r)}: what this fold gives for ${name(arm.binds[i])}, worked out before this case runs`); });
    }
    if (n.kind === "match" && n.otherwise) { labels.push("otherwise"); addCase(n.otherwise, [], n.otherwise, ""); }
    const lw = Math.max(0, ...labels.map((l) => tw(l, 6.6)));
    const bw = Math.max(64, noteW(id), tw(title, 8.2) + 24, lw + 30);
    const bh = 30 + inputs.length * 20;
    const portY = (i: number) => 30 + i * 20;
    item(id, bw, bh, (g) => {
      g.append(titled(s("rect", { width: bw, height: bh, rx: 7, class: `cn case${sel(id)}${errs.has(id) ? " err" : ""}`, "data-id": id, "data-move": id }), typeOf(id)));
      g.append(s("text", { x: bw / 2, y: 19, class: "cl", "text-anchor": "middle" }, title));
      labels.forEach((l, i) => {
        const value = i < values, given = plain.has(i);
        g.append(titled(s("circle", { cx: 0, cy: portY(i), r: 5, class: value || given ? "inp" : "inp fn", ...(value || given ? { "data-slot": inputs[i] } : {}) }), value ? (i ? `${l} starts as this` : typeOf(n.scrutinee)) : given ? `what it gives for ${l}: ${typeOf(inputs[i])}` : `the function for ${l}`));
        g.append(s("text", { x: 9, y: portY(i) + 4, class: "portl" }, l));
      });
      g.append(titled(s("circle", { cx: bw, cy: bh / 2, r: 5, class: "outp" }), typeOf(id)));
    }, { value: id, out: { x: bw, y: bh / 2 }, name: title });
    const { sub, bx, by } = withArgs(inputs, kids, bw, bh, id, portY, (i) => (i < values || plain.has(i) ? "" : "fn"));
    // Only the value's wire can take a dot: a case's function isn't a value.
    for (const wr of wires) if (wr.to && "item" in wr.to && wr.to.item === id && wr.cls === "fn") wr.edge = undefined;
    return { ...sub, outX: bx + bw, outY: by + bh / 2, out: { item: id, dx: bw, dy: bh / 2 } };
  };

  // A data type: each case is a constructor, so it's drawn as one: a node
  // whose inputs are its fields and whose output is a value of the type.
  const typeText = (tid: Id): string => {
    const t = node(tid);
    if (t.kind === "tfun") return `(${t.params.map(typeText).join(", ")}) -> ${typeText(t.result)}`;
    const r = t as NodeOf<"tref">;
    return [name(r.target), ...r.args.map((a) => { const x = typeText(a); return x.includes(" ") ? `(${x})` : x; })].join(" ");
  };
  const typeFrame = (td: NodeOf<"typedef">): Sub => {
    // An effect is a typedef too: its cases are its operations, and each
    // says what it gives back to whoever performs it.
    const title = td.interface ? `interface ${name(defId)}: its operations` : td.effect ? `effect ${name(defId)}: one operation per case` : `type ${name(defId)}: one constructor per case`;
    frames.set(defId, { id: defId, parent: null, title, cls: "def", binders: [], labels: [], out: null, pad: [22, 30, 22, 14], minH: 0, minW: tw(title, 6.6) + 24 });
    frame = defId;
    const at = new Map<Id, Pos>();
    let y = 30, w = 0;
    // An interface: one node per operation, saying its type. Its record's
    // constructor is what an implementation calls, not part of the
    // interface's own picture (BACKLOG E141).
    if (td.interface) for (const f of td.variants.flatMap((v) => (node(v) as NodeOf<"variant">).fields)) {
      const label = typeText((node(f) as NodeOf<"field">).type);
      const bw = Math.max(64, noteW(f), tw(name(f), 8.2) + 24, tw(label, 6.6) + 22), bh = 48;
      const k = item(f, bw, bh, (g) => {
        g.append(titled(s("rect", { width: bw, height: bh, rx: 7, class: `cn${sel(f)}`, "data-id": f, "data-move": f }), `${name(f)}: an operation of ${name(defId)}, ${label}. Each implementation says how its type does it`));
        g.append(s("text", { x: bw / 2, y: 19, class: "cl", "text-anchor": "middle" }, name(f)));
        g.append(s("text", { x: 9, y: 38, class: "portl" }, label));
      });
      shift(at, k, 22, y);
      w = Math.max(w, 22 + bw + 22);
      y += bh + 12;
    }
    else for (const v of td.variants) {
      const { fields: fs, returns } = node(v) as NodeOf<"variant">;
      const labels = fs.map((f) => `${name(f)}: ${typeText((node(f) as NodeOf<"field">).type)}`);
      const gives = returns ? `returns ${typeText(returns)}` : "";
      const bw = Math.max(64, noteW(v), tw(name(v), 8.2) + 24, ...labels.map((l) => tw(l, 6.6) + 22), gives ? tw(gives, 6.6) + 22 : 0);
      const bh = Math.max(30, 28 + fs.length * 18) + (gives ? 18 : 0);
      const k = item(v, bw, bh, (g) => {
        g.append(titled(s("rect", { width: bw, height: bh, rx: 7, class: `cn${sel(v)}`, "data-id": v, "data-move": v }), td.effect ? `${name(v)}: an operation of ${name(defId)}${gives ? `; it ${gives}` : ""}` : `${name(v)}: makes a ${name(defId)}`));
        g.append(s("text", { x: bw / 2, y: 19, class: "cl", "text-anchor": "middle" }, name(v)));
        fs.forEach((f, i) => {
          g.append(titled(s("circle", { cx: 0, cy: 32 + i * 18, r: 5, class: `inp${sel(f)}`, "data-id": f }), labels[i]));
          g.append(s("text", { x: 9, y: 36 + i * 18, class: "portl" }, labels[i]));
        });
        if (gives) g.append(s("text", { x: 9, y: 36 + fs.length * 18, class: "portl" }, gives));
        g.append(titled(s("circle", { cx: bw, cy: bh / 2, r: 5, class: "outp" }), name(defId)));
      });
      shift(at, k, 22, y);
      w = Math.max(w, 22 + bw + 22);
      y += bh + 12;
    }
    frame = null;
    return { w, h: y, outX: w, outY: y / 2, out: { frameOut: defId }, at };
  };

  // The definition itself: its parameters, its body, its result.
  const def = node(defId) as NodeOf<"def">;
  const body = def.body ? node(def.body) : null;
  // A definition with results is titled by the direction it declares, as
  // the text shows it: its inputs, the effects of finding them, the results.
  // Its ports as model.ts portsOf reads them (L225c), in either stored form.
  const ports = portsOf(code.nodes, defId), declared = ports?.condition ? ports : null;
  const resultsType = (p: { inputs: Id[]; results: Id[] }) => {
    const effs = info?.directions?.get(defId), bare = (q: Id) => typeOf(q).split(" where ")[0];
    if (!effs || ![...p.inputs, ...p.results].every((q) => typeOf(q))) return defType(defId);
    return `(${p.inputs.map(bare).join(", ")}) ${effs.length ? `-[${effs.map(name).join(", ")}]->` : "->"} ${p.results.map((r) => `${name(r)}: ${bare(r)}`).join(", ")}`;
  };
  let top: Sub;
  // A loose part is drawn where it lay, among its definition's nodes,
  // greyed, with no frame of its own (Ersagun 2026-11-14: "they already get
  // grayed out, why change their position at all?").
  if (lp) {
    frame = owner; top = lay(lp.expr); frame = null;
    // A loose function's own frame wires the part back in by its end.
    const f = frames.get(lp.expr);
    if (f) { f.wiresIn = true; f.title = `${f.title} · loose, not used yet`; }
    // What it is, on hover: no frame says it.
    const it = items.get(lp.expr);
    if (it) {
      const draw = it.draw;
      it.draw = (g) => {
        draw(g);
        const el = g.querySelector("rect, circle");
        const t = el?.querySelector("title");
        const say = `loose : ${typeOf(lp.expr)}, not used yet. Drag its output onto an empty input to wire it in`;
        if (t) t.textContent = `${say}\n\n${t.textContent}`; else el?.append(s("title", {}, say));
      };
    }
  }
  else if (body?.kind === "lambda" && declared) top = region(defId, `${name(defId)} : ${resultsType(declared)}`, declared.inputs, body.body, "def", declared.results);
  else if (body?.kind === "lambda") top = region(defId, `${name(defId)} : ${defType(defId)}`, body.params, body.body, "def");
  else if (body?.kind === "typedef") top = typeFrame(body);
  else if (body) top = lay(def.body!);
  else top = pill(defId, `${name(defId)}: nothing yet`, "lit");
  for (const [k, p] of top.at) items.get(k)!.auto = p;

  // Use wires get their source now that every source is known; uses whose
  // binding is shown named are get nodes and have no wire.
  const all: Wire[] = [];
  for (const w of wires) {
    if (!w.use) { all.push(w); continue; }
    const src = sources.get(w.use.dot);
    if (src) all.push({ ...w, from: src });
  }
  for (const w of all) {
    const v = w.use?.ref ?? w.edge, t = v && info?.typeOf.get(v);
    const z = t ? info!.subst.zonk(t) : null;
    if (z?.t !== "con" || !/^std\.tuple\d$/.test(z.id)) continue;
    w.tuple = true;
  }
  // What lights up with the selection: a binding and all its uses.
  const lit = new Set<Id>();
  const sb = hooks.selected ? (usesOf.has(hooks.selected) ? hooks.selected : dotOf(hooks.selected)) : null;
  if (sb) { lit.add(sb); for (const u of usesOf.get(sb) ?? []) lit.add(u); }
  return { items, frames, wires: all, sources, result: body?.kind === "typedef" ? null : top.out, defId, lit, chains, then };
}

// ---------------------------------------------------------------- groups
//
// A group is a frame that holds what was picked: nodes, and frames with
// what they hold, all from one frame. It is drawn, laid out, moved and
// folded as a frame is, and changes nothing but the view (BACKLOG E111).
// A group whose members aren't all here, or aren't all in one frame, isn't
// drawn.

function group(scene: Scene, g: Id, members: Id[]) {
  const where = members.map((m) => scene.items.get(m)?.frame ?? (scene.frames.has(m) ? scene.frames.get(m)!.parent : undefined));
  if (members.length < 2 || where.some((w) => w === undefined || w !== where[0])) return;
  const parent = where[0] ?? null;
  scene.frames.set(g, { id: g, parent, title: "group", cls: "group", binders: [], labels: [], out: null, pad: [12, 26, 12, 12], minH: 0, minW: 80 });
  for (const m of members) {
    const it = scene.items.get(m);
    if (it) it.frame = g;
    else scene.frames.set(m, { ...scene.frames.get(m)!, parent: g });
  }
}

// ---------------------------------------------------------------- folding
//
// A folded frame is drawn as one box where the frame was: what it holds
// is hidden, a wire between the inside and the outside starts at the
// box's right edge (a value leaving) or ends at its left edge (a value
// coming in), and wires wholly inside are not drawn. It has no place of
// its own: it sits where its contents put the frame, so moving it moves
// them, and unfolding finds them where they were. A view: layout.json.
// (Influence: Houdini's minimized network boxes.)

// An effect's place in the order they run (E265): a number in a ring just
// left of a box's top, wider for a range a folded box holds. Beside the
// box, not on its corner: there it sat on a title above it, a frame's or
// the signature line (QA 11-15 Q4), and the box's own words start inside.
// Its inputs come in lower down the same edge.
// A node's comment as the line above it (E316): as wide as the node, cut
// with an ellipsis, the whole comment on hover.
const NOTEH = 16;
const tall = (it: { h: number; top?: number }) => it.h + (it.top ?? 0);
const wide = (it: { w: number }) => it.w;
// The comment as the node's own top row (E316, Ersagun 2026-11-26: part
// of the node, never a line floating above it): the node's box grown
// upward by the row, in its frame and background, so it moves and selects
// with the node; the first line cut to the box's width, the whole on hover.
const NOTEPX = 6.2, NOTEMAX = 180;
function noteRow(g: SVGGElement, w: number, top: number, text: string): void {
  const box = [...g.children].find((c) => c.tagName === "rect" && Number(c.getAttribute("width")) === w) as SVGElement | undefined;
  if (box) {
    box.setAttribute("y", String(Number(box.getAttribute("y") ?? 0) - top));
    box.setAttribute("height", String(Number(box.getAttribute("height") ?? 0) + top));
  }
  const shown = cut(text, w - 14);
  const row = s("g", { class: "cmt-row" });
  row.append(s("text", { x: 7, y: -top + 12 }, shown), s("line", { x1: 6, x2: w - 6, y1: -1.5, y2: -1.5 }));
  // The whole comment on hover, before what the box says of itself.
  const said = box ? [...box.children].find((c) => c.tagName === "title") : undefined;
  if (said) said.textContent = `${text}\n\n${said.textContent}`; else (box ?? row).append(s("title", {}, text));
  // In the row the box grew by, where none of the node's words or ports are.
  g.append(row);
}
// A comment's first line cut to a width, … where it goes on.
function cut(text: string, w: number): string {
  const first = text.split("\n")[0];
  const fits = Math.max(1, Math.floor(w / NOTEPX));
  return first.length > fits || first !== text ? `${first.slice(0, Math.max(1, fits - 1)).trimEnd()}…` : first;
}
// An open frame's comment: its top row, above its title, cut short of
// the fold toggle (I381); the whole comment on hover over the frame.
function frameNote(x: number, y: number, w: number, top: number, text: string): SVGElement {
  const row = s("g", { class: "cmt-row" });
  row.append(s("text", { x: x + 10, y: y + 12 }, cut(text, w - 44)), s("line", { x1: x + 6, x2: x + w - 6, y1: y + top - 1.5, y2: y + top - 1.5 }));
  return row;
}
// A speech mark on a folded box's top right corner, saying it hides nodes with comments (how
// many, past one); the comment on hover.
function commentMark(w: number, text: string, n = 1, top = 0): SVGElement {
  const o = s("g", { class: "cmt-mark", transform: `translate(${w - 9} ${-7 - top})` });
  const bw = n > 1 ? 24 : 16;
  o.append(s("path", { d: `M2 0 H${bw - 2} Q${bw} 0 ${bw} 2 V9 Q${bw} 11 ${bw - 2} 11 H7 L3 15 L4 11 H2 Q0 11 0 9 V2 Q0 0 2 0 Z` }));
  if (n > 1) o.append(s("text", { x: bw / 2, y: 8.5, "text-anchor": "middle" }, String(n)));
  else o.append(s("path", { class: "cmt-lines", d: "M4 4 H12 M4 7 H10" }));
  o.append(s("title", {}, text));
  return o;
}
// A fork on a box's top right corner, saying the compiler made a decision
// about it (E292); what it decided on hover, its row in Decisions on a click.
function choiceMark(id: Id, x: number, y: number, text: string): SVGElement {
  const o = s("g", { class: "choice-mark", "data-choice": id, transform: `translate(${x} ${y})` });
  o.append(s("rect", { x: 0, y: 0, width: 15, height: 13, rx: 3 }), s("path", { class: "choice-fork", d: "M2.5 6.5 H6 L11.5 3 M6 6.5 L11.5 10" }));
  o.append(s("title", {}, text));
  return o;
}
function effectBadge(text: string, why: string): SVGElement {
  const o = s("g", { class: "effn" }), w = Math.max(18, tw(text, 6.2) + 10), x = -4 - w / 2;
  o.append(w > 18 ? s("rect", { x: x - w / 2, y: 0, width: w, height: 18, rx: 9 }) : s("circle", { cx: x, cy: 9, r: 9 }), s("text", { x, y: 12.5, "text-anchor": "middle" }, text));
  o.append(s("title", {}, why));
  return o;
}

const FOLDH = 44;
// The longest name, and the longest line, a folded box lists, and the
// longest title it shows: narrow, all of it on hover (Ersagun 2026-11-22:
// "can we make collapsed frames narrower by default?").
const HOLDN = 12, HOLDS = 16, FOLDT = 24;
const clip = (t: string, n: number) => (t.length > n ? `${t.slice(0, n - 1)}…` : t);
function fold(scene: Scene, at: Record<Id, Pos>, folded?: Set<Id>): Scene {
  const parent = (f: Id) => scene.frames.get(f)?.parent ?? null;
  // The outermost folded frame among f and the frames around it.
  const hider = (f: Id | null): Id | null => {
    let out: Id | null = null;
    for (let p = f; p; p = parent(p)) if (folded?.has(p) && p !== scene.defId) out = p;
    return out;
  };
  if (![...scene.frames.keys()].some((f) => hider(f))) return scene;
  const { boxes } = placeAll(scene, at);
  // A box says what it holds: the calls inside, the first few by name,
  // in a line short enough not to widen the box (Ersagun 2026-10-29).
  const holds = (f: Id) => {
    const inside = [...scene.items.values()].filter((it) => hider(it.frame) === f);
    const count = new Map<string, number>();
    for (const it of inside) if (it.name) count.set(it.name, (count.get(it.name) ?? 0) + 1);
    const names = [...count].map(([n, k]) => `${n.length > HOLDN ? `${n.slice(0, HOLDN - 1)}…` : n}${k > 1 ? ` ×${k}` : ""}`);
    if (!names.length) return `${inside.length} node${inside.length === 1 ? "" : "s"} inside`;
    let line = names[0];
    for (const n of names.slice(1)) { if (line.length + n.length + 2 > HOLDS) return `${line}, …`; line += `, ${n}`; }
    return line;
  };
  // The numbers of the calls with effects it holds (E265, QA 11-15 Q2):
  // folded, they'd be hidden, so the box says them, `2–5`, or `3, 7` where
  // others run between.
  const ran = (f: Id) => {
    const ns = [...scene.items.values()].filter((it) => it.ran && hider(it.frame) === f).map((it) => it.ran!).sort((a, b) => a - b);
    const us = [...new Set(ns)];
    if (!us.length) return "";
    const runs: string[] = [];
    for (let i = 0; i < us.length;) { let j = i; while (j + 1 < us.length && us[j + 1] === us[j] + 1) j++; runs.push(j > i ? `${us[i]}–${us[j]}` : `${us[i]}`); i = j + 1; }
    return runs.join(", ");
  };
  // The comments of the nodes a folded frame hides: its mark, with how many.
  // The frames it hides say theirs too (I381).
  const notes = (f: Id, w: number, top: number): SVGElement[] => {
    const all = [...[...scene.items.values()].filter((it) => it.note && hider(it.frame) === f).map((it) => it.note!),
      ...[...scene.frames.values()].filter((g) => g.note && g.id !== f && g.parent && hider(g.parent) === f).map((g) => g.note!)];
    return all.length ? [commentMark(w, all.join("\n\n"), all.length, top)] : [];
  };
  const size = (f: Frame) => ({ w: Math.max(tw(clip(f.title, FOLDT), 6.6) + 44, tw(holds(f.id), 6.4) + 20), h: FOLDH });
  const items = new Map<Id, Item>();
  for (const it of scene.items.values()) if (!hider(it.frame)) items.set(it.key, it);
  const frames = new Map<Id, Frame>();
  for (const f of scene.frames.values()) {
    const by = hider(f.id);
    if (!by) { frames.set(f.id, f); continue; }
    if (by !== f.id) continue;
    const b = boxes.get(f.id)!, { w, h } = size(f);
    items.set(f.id, {
      key: f.id, frame: f.parent, w, h, auto: { x: b.x, y: b.y }, solid: true,
      // Its own comment, its top row as an item's (I381).
      ...(f.note ? { note: f.note, top: f.top } : {}),
      draw: (g) => g.append(
        ((r) => (r.append(s("title", {}, `${f.title}\n${holds(f.id)}`)), r))(s("rect", { width: w, height: h, rx: 9, class: `rg ${f.cls} folded`, "data-id": f.id, "data-move": f.id, "data-frame": f.id })),
        s("text", { x: 10, y: 16, class: "rt" }, clip(f.title, FOLDT)),
        s("text", { x: 10, y: 34, class: "fold-n" }, holds(f.id)),
        foldToggle(w - 16, 16, f.id, "▸", "Unfold"),
        // The comments of the nodes it hides (QA 11-22b L3: folded,
        // they showed nowhere).
        ...notes(f.id, w, f.top ?? 0),
        ...(ran(f.id) ? [effectBadge(ran(f.id), `The calls with effects inside run as number ${ran(f.id)} here: unfold it to see which`)] : []),
      ),
    });
  }
  // Where an end is drawn now, and the folded box it is inside, if any.
  const edge = (f: Id, from: boolean): End => ({ item: f, dx: from ? items.get(f)!.w : 0, dy: FOLDH / 2 });
  const map = (e: End, from: boolean): { e: End; in: Id | null } => {
    if ("item" in e) { const f = hider(scene.items.get(e.item)?.frame ?? null); return f ? { e: edge(f, from), in: f } : { e, in: null }; }
    if ("frame" in e) { const f = hider(e.frame); return f ? { e: edge(f, from), in: f } : { e, in: null }; }
    const f = hider(parent(e.frameOut));
    if (f) return { e: edge(f, from), in: f };
    return hider(e.frameOut) ? { e: edge(e.frameOut, true), in: null } : { e, in: null };
  };
  const wires: Wire[] = [];
  for (const w of scene.wires) {
    const a = map(w.from, true), b = map(w.to, false);
    if (a.in && a.in === b.in) continue;
    wires.push({ ...w, from: a.e, to: b.e });
  }
  // An action's step-to-step dashes, the same: inside one folded box they
  // go with it (they used to be drawn from the graph's corner, I61).
  const then: [End, End][] = [];
  for (const [x, y] of scene.then ?? []) {
    const a = map(x, true), b = map(y, false);
    if (!(a.in && a.in === b.in)) then.push([a.e, b.e]);
  }
  for (const f of frames.values()) if (f.out) { const o = map(f.out, true); if (o.in) frames.set(f.id, { ...f, out: o.e }); }
  const sources = new Map<Id, End>();
  for (const [k, e] of scene.sources) { const m = map(e, true); if (!m.in) sources.set(k, m.e); }
  return { ...scene, items, frames, wires, then, sources, result: scene.result && map(scene.result, true).e };
}

function foldToggle(x: number, y: number, f: Id, glyph: string, title: string): SVGElement {
  const t = s("text", { x, y, class: "fold-t", "data-fold": f }, glyph);
  t.append(s("title", {}, title));
  return t;
}

// What tidy says of a folded box, said of what it holds: they move with it.
// Exact for a layout worked out in steps (arrangeAll): rounding there made
// each pass start a pixel off the last, so a graph opened a pixel away
// from where Tidy everything puts it (I56).
function unfoldMoves(scene: Scene, at: Record<Id, Pos>, moved: Record<Id, Pos>, exact = false): Record<Id, Pos> {
  const out: Record<Id, Pos> = {};
  const { pos, boxes } = placeAll(scene, at);
  for (const [k, p] of Object.entries(moved)) {
    if (scene.items.has(k)) { out[k] = p; continue; }
    const b = boxes.get(k);
    if (!b) continue;
    // A box's place can be fractional: contents that round to where they
    // are haven't moved.
    for (const c of expand(scene, [k])) {
      const q = pos.get(c)!;
      if (exact) { out[c] = { x: q.x + p.x - b.x, y: q.y + p.y - b.y }; continue; }
      const x = Math.round(q.x + p.x - b.x), y = Math.round(q.y + p.y - b.y);
      if (x !== Math.round(q.x) || y !== Math.round(q.y)) out[c] = { x, y };
    }
  }
  return out;
}

// ---------------------------------------------------------------- drawing

const HEADH = 20;
// Where a frame's ports start: below its title, and its comment's row.
const headOf = (f: { top?: number } | undefined) => HEADH + (f?.top ?? 0);
// How many pairs of boxes lie partly over one another: nodes, and frames
// that neither holds the other. Edits move nothing, so a frame that grew
// can lie over its neighbours until Tidy (I9021).
// The same for a definition's graph as first laid out, with places given.
export const graphOverlaps = (code: Code, pres: Presentation, info: Info | null, defId: Id, hooks: GraphHooks): number => overlapCount(build(code, pres, info, defId, hooks), hooks.at);
function overlapCount(scene: Scene, at: Record<Id, Pos>): number {
  const { pos, boxes } = placeAll(scene, at);
  // A node never holds a node; a frame holds what lies wholly inside it.
  const rs = [...[...scene.items.values()].map((it) => ({ ...pos.get(it.key)!, w: wide(it), h: tall(it), frame: false })), ...[...boxes.values()].map((b) => ({ ...b, frame: true }))];
  const inside = (a: Box, b: Box) => a.x >= b.x - 1 && a.y >= b.y - 1 && a.x + a.w <= b.x + b.w + 1 && a.y + a.h <= b.y + b.h + 1;
  const meet = (a: Box, b: Box) => a.x < b.x + b.w - 1 && b.x < a.x + a.w - 1 && a.y < b.y + b.h - 1 && b.y < a.y + a.h - 1;
  let n = 0;
  for (let i = 0; i < rs.length; i++) for (let j = i + 1; j < rs.length; j++) {
    const a = rs[i], b = rs[j];
    if (meet(a, b) && !(b.frame && inside(a, b)) && !(a.frame && inside(b, a))) n++;
  }
  return n;
}

interface Placed { pos: Map<Id, Pos>; boxes: Map<Id, Box>; point: (e: End) => Pos }
function placeAll(scene: Scene, at: Record<Id, Pos>): Placed {
  const pos = new Map<Id, Pos>();
  for (const [k, it] of scene.items) pos.set(k, at[k] ?? it.auto);
  const fb = frameBoxes(
    [...scene.items.values()].map((it) => ({ id: it.key, ...pos.get(it.key)!, w: wide(it), h: tall(it), frame: it.frame })),
    [...scene.frames.values()].map((f) => ({ id: f.id, parent: f.parent, pad: f.pad, minH: f.minH })),
  );
  for (const [id, b] of fb) { const f = scene.frames.get(id)!; if (b.w < f.minW) b.w = f.minW; }
  const point = (e: End): Pos => {
    if ("item" in e) { const p = pos.get(e.item) ?? { x: 0, y: 0 }; return { x: p.x + e.dx, y: p.y + e.dy + (scene.items.get(e.item)?.top ?? 0) }; }
    if ("frame" in e) { const b = fb.get(e.frame)!; return { x: b.x + (e.right ? b.w : 0), y: b.y + headOf(scene.frames.get(e.frame)) + 4 + e.port * 22 + 11 }; }
    const b = fb.get(e.frameOut)!, f = scene.frames.get(e.frameOut)!;
    // Below the result ports, when there are some, so the two don't meet.
    const y = f.out ? point(f.out).y : b.y + b.h / 2;
    return { x: b.x + b.w, y: f.results?.length ? Math.max(y, b.y + headOf(f) + 4 + f.results.length * 22 + 11) : y };
  };
  return { pos, boxes: fb, point };
}

// How each wire runs, and where it's under a node, by everything that
// decides it: where the wires' ends, the nodes, frames and titles are. A
// redraw that moves nothing (a selection, values come) takes them from here:
// each wire found its way past every one before it again, most of the time a
// big graph took to draw (L432). The last few drawings.
interface WireWay { d: string; runs: [Pos, Pos][] }
const WAYS = 8;
const ways = new Map<string, WireWay[]>();
function wayOf(key: string, find: () => WireWay[]): WireWay[] {
  const got = ways.get(key) ?? find();
  ways.delete(key);
  ways.set(key, got);
  if (ways.size > WAYS) ways.delete(ways.keys().next().value!);
  return got;
}

// A port by where it is: what a wire leaves from and its value's chip share.
const atKey = (p: Pos) => `${Math.round(p.x)},${Math.round(p.y)}`;

function render(scene: Scene, hooks: GraphHooks, at: Record<Id, Pos>, picked: Set<Id>): SVGElement[] {
  const { pos, boxes, point } = placeAll(scene, at);
  const depth = (f: Id | null): number => (f ? 1 + depth(scene.frames.get(f)!.parent) : 0);

  // What's selected is drawn over what isn't, with the frames around it up
  // to the outermost under the definition: an unfolded frame doesn't hide
  // under its neighbours (Ersagun 2026-10-29). Each layer below has a
  // second group drawn after all of the first.
  const parentOf = (f: Id) => scene.frames.get(f)?.parent ?? null;
  const chosen = hooks.selected ?? null;
  let top: Id | null = chosen && scene.frames.has(chosen) ? chosen : chosen ? scene.items.get(chosen)?.frame ?? null : null;
  while (top && parentOf(top) && parentOf(top) !== scene.defId) top = parentOf(top);
  if (top === scene.defId) top = null;
  const within = (f: Id | null): boolean => { for (let p = f; p; p = parentOf(p)) if (p === top) return true; return false; };
  const liftItem = (k: Id) => k === chosen || within(scene.items.get(k)?.frame ?? null);
  const lifted = (e: End) => ("item" in e ? liftItem(e.item) : within("frame" in e ? e.frame : e.frameOut));
  const pair = (cls?: string) => { const a = s("g", cls ? { class: cls } : {}), b = s("g", cls ? { class: cls } : {}); return (up: boolean) => (up ? b : a); };

  // Frames, outermost first, so inner ones sit on top.
  const frameL = pair("frames"), portL = pair("ports");
  const sel = (id: Id) => (hooks.selected === id ? " sel" : "");
  for (const f of [...scene.frames.values()].sort((a, b) => depth(a.parent) - depth(b.parent))) {
    const frameG = frameL(within(f.id)), portG = portL(within(f.id));
    const b = boxes.get(f.id)!;
    // A frame in a frame is shaded the other way from the one it's in, so
    // each reads apart without a border (I9033, Ersagun 2026-12-22).
    const deep = depth(f.id) > 1 && depth(f.id) % 2 === 1 ? " deep" : "";
    const r = s("rect", { x: b.x, y: b.y, width: b.w, height: b.h, rx: 9, class: `rg ${f.cls}${deep}${sel(f.id)}${picked.has(f.id) ? " picked" : ""}`, "data-id": f.id, "data-frame": f.id });
    if (f.id !== scene.defId) r.setAttribute("data-move", f.id);
    const t = f.top ?? 0;
    frameG.append(r, s("text", { x: b.x + 10, y: b.y + t + 14, class: "rt" }, f.title));
    if (f.note) {
      frameG.append(frameNote(b.x, b.y, b.w, t, f.note));
      r.append(s("title", {}, f.note));
    }
    if (f.id !== scene.defId && hooks.fold) frameG.append(foldToggle(b.x + b.w - 16, b.y + t + 14, f.id, "▾", "Fold into one box"));
    // A function's frame is what a placement is about (E292).
    const ch = hooks.choices?.get(f.id);
    if (ch) frameG.append(choiceMark(f.id, b.x + b.w - (f.id !== scene.defId && hooks.fold ? 46 : 24), b.y + t + 5, ch));
    const port = (right: boolean) => (bd: Id, i: number) => {
      const p = point({ frame: f.id, port: i, right });
      const c = s("circle", { cx: p.x, cy: p.y, r: 6, class: `src${right ? " res" : ""}${sel(bd)}${scene.lit.has(bd) ? " lit" : ""}`, "data-src": bd, "data-id": bd });
      const hint = f.hints?.get(bd);
      if (hint) c.append(s("title", {}, hint));
      portG.append(c);
    };
    f.binders.forEach(port(false));
    f.results?.forEach(port(true));
    if (f.out) {
      const o = point({ frameOut: f.id });
      portG.append(f.cls === "loose" || f.wiresIn
        ? (() => { const c = s("circle", { cx: o.x, cy: o.y, r: 5, class: "outp", "data-out": f.id }); c.append(s("title", {}, "Drag onto an empty input to wire this part in")); return c; })()
        : s("circle", { cx: o.x, cy: o.y, r: 4, class: "outp" }));
    }
  }

  // Wires: each as points, so crossings can be found; a wire that crosses
  // one drawn before it hops over it.
  const wireL = pair("wires");
  const marks = s("g", { class: "tunnels" });
  const solid: { key: Id; box: Box }[] = [];
  for (const it of scene.items.values()) if (it.solid) { const p = pos.get(it.key)!; solid.push({ key: it.key, box: { x: p.x, y: p.y, w: wide(it), h: tall(it) } }); }
  const endItem = (e: End) => ("item" in e ? e.item : null);
  const drawn: Pos[][] = [];
  const titles: Box[] = [...scene.frames.values()].map((f) => { const b = boxes.get(f.id)!; return { x: b.x + 6, y: b.y + 2, w: Math.max(tw(f.title, 6.6), f.note ? b.w - 20 : 0) + 8, h: 16 + (f.top ?? 0) }; });
  const all = [...scene.wires];
  // A frame's own result wire: from what it holds to its right edge.
  for (const f of scene.frames.values()) if (f.out) all.push({ from: f.out, to: { frameOut: f.id }, cls: "", flow: false });
  // Frames a wire neither starts nor ends in are in its way too, however
  // tall (BACKLOG E110); it doesn't tunnel under one, though: a frame is a
  // background.
  const open = [...scene.frames.keys()].map((k) => boxes.get(k)!);
  const touches = (q: Pos, b: Box) => q.x >= b.x - 2 && q.x <= b.x + b.w + 2 && q.y >= b.y - 2 && q.y <= b.y + b.h + 2;
  const wireWay = (w: Wire): WireWay => {
    const a = point(w.from), b = point(w.to);
    const ends = new Set([endItem(w.from), endItem(w.to)]);
    const others = solid.filter((x) => !ends.has(x.key)).map((x) => x.box);
    // Around the nodes in the way, where it can; under them (a tunnel) where not.
    const walls = open.filter((f) => !touches(a, f) && !touches(b, f)).map((f) => ({ ...f, reach: f.h }));
    const { pts, bent } = route(a, b, [...others, ...walls], drawn, titles);
    const hops = crossingsOf(pts, drawn);
    const d = hops.length || bent ? hopPath(pts, hops) : curve(a.x, a.y, b.x, b.y);
    drawn.push(pts);
    return { d, runs: tunnels(pts, others) };
  };
  const made = wayOf(JSON.stringify([all.map((w) => [point(w.from), point(w.to), endItem(w.from), endItem(w.to)]), solid, open, titles]), () => all.map(wireWay));
  all.forEach((w, i) => {
    const way = made[i];
    const wireG = wireL(lifted(w.from) && lifted(w.to));
    if (w.use) {
      const on = hooks.selected === w.use.dot || hooks.selected === w.use.ref;
      wireG.append(s("path", { d: way.d, class: "use-hit", "data-id": w.use.ref }), s("path", { d: way.d, class: `tw use${on ? " lit" : ""}` }));
    } else if (w.edge) {
      wireG.append(s("path", { d: way.d, class: "edge-hit", "data-edge": w.edge }), s("path", { d: way.d, class: `tw ${w.cls}`, "data-edge": w.edge }));
    } else wireG.append(s("path", { d: way.d, class: `tw ${w.cls}` }));
    if (w.tuple) wireG.lastElementChild!.classList.add("bundle");
    // Which value went along it (I9035).
    if (hooks.values) for (const el of [...wireG.children].slice(w.use || w.edge ? -2 : -1)) el.setAttribute("data-from", atKey(point(w.from)));
    // Under a node: the hidden stretch, drawn faintly over it.
    for (const run of way.runs) {
      marks.append(s("path", { d: `M${run.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" L")}`, class: `tunnel${w.use ? " use" : ""}` }));
    }
  });

  // From each step of an action to the next: straight, dashed, under the items.
  for (const [a0, b0] of scene.then ?? []) {
    const a = point(a0), b = point(b0), wireG = wireL(lifted(a0) && lifted(b0));
    const l = Math.hypot(b.x - a.x, b.y - a.y) || 1, ux = (b.x - a.x) / l, uy = (b.y - a.y) / l;
    const head = (k: number) => `${(b.x - ux * 6 + k * uy * 3.5).toFixed(1)},${(b.y - uy * 6 - k * ux * 3.5).toFixed(1)}`;
    wireG.append(s("path", { d: `M${a.x.toFixed(1)},${a.y.toFixed(1)} L${b.x.toFixed(1)},${b.y.toFixed(1)}`, class: "then" }), s("path", { d: `M${head(1)} L${b.x.toFixed(1)},${b.y.toFixed(1)} L${head(-1)}`, class: "then head" }));
  }

  // Items.
  const itemL = pair("items");
  for (const it of scene.items.values()) {
    const itemG = itemL(liftItem(it.key));
    const p = pos.get(it.key)!;
    const g = s("g", { transform: `translate(${p.x},${p.y + (it.top ?? 0)})` }) as SVGGElement;
    if (scene.faded?.has(it.key)) g.classList.add("faded");
    it.draw(g);
    if (it.top && it.note) noteRow(g, it.w, it.top, it.note);
    // A folded frame is drawn as an item: selected, it's outlined like one.
    if (hooks.selected === it.key) g.querySelector("rect.folded")?.classList.add("sel");
    if (picked.has(it.key)) g.prepend(s("rect", { x: -4, y: -4 - (it.top ?? 0), width: wide(it) + 8, height: tall(it) + 8, rx: 9, class: "picked" }));
    if (scene.lit.has(it.key)) g.classList.add("lit");
    itemG.append(g);
  }
  // Frame parameter names, above everything in their frame.
  const nameL = pair();
  for (const f of scene.frames.values()) {
    f.binders.forEach((bd, i) => {
      const p = point({ frame: f.id, port: i });
      const t = s("text", { x: p.x + 9, y: p.y - 6, class: "portl halo" }, f.labels[i]);
      const hint = f.hints?.get(bd);
      if (hint) t.append(s("title", {}, hint));
      nameL(within(f.id)).append(t);
    });
    f.results?.forEach((bd, i) => {
      const p = point({ frame: f.id, port: i, right: true });
      nameL(within(f.id)).append(s("text", { x: p.x - 9, y: p.y - 6, class: "portl halo", "text-anchor": "end" }, f.resultLabels![i]));
    });
  }

  // The definition's result.
  const out = s("g");
  if (scene.result) { const r = point(scene.result); out.append(s("text", { x: r.x + 8, y: r.y + 4, class: "portl halo" }, "frameOut" in scene.result && scene.frames.get(scene.result.frameOut)?.results?.length ? "holds" : "result")); }

  // Values: a chip by the output it came from, shown while its wire or port
  // is pointed at (I9035: all at once, they read as part of the program).
  const vals = s("g", { class: "vals" });
  if (hooks.values) {
    const want: { text: string; kind?: string; at: Pos; w: number; h: number; left?: boolean }[] = [];
    const add = (id: Id, at: Pos, left = false) => {
      const v = hooks.values!.get(id);
      if (v === undefined) return;
      const text = v.length > 60 ? `${v.slice(0, 59)}…` : v;
      const kind = hooks.kinds?.get(id);
      want.push({ text, kind, at, w: Math.max(tw(text, 6.4), kind ? tw(kind, 6.4) : 0) + 8, h: kind ? 28 : 15, left });
    };
    for (const it of scene.items.values()) if (it.value && it.out) { const p = pos.get(it.key)!; add(it.value, { x: p.x + it.out.x, y: p.y + (it.top ?? 0) + it.out.y }); }
    for (const f of scene.frames.values()) f.binders.forEach((bd, i) => add(bd, point({ frame: f.id, port: i }), true));
    for (const f of scene.frames.values()) f.results?.forEach((bd, i) => add(bd, point({ frame: f.id, port: i, right: true })));
    for (const [b, e] of scene.sources) if ("item" in e && e.item !== b && !scene.items.has(b)) add(b, point(e));
    // Nodes, and the words already on the picture: parameter names, frame
    // titles, the result.
    const obstacles = solid.map((x) => x.box);
    for (const f of scene.frames.values()) {
      const b = boxes.get(f.id)!;
      obstacles.push({ x: b.x + 6, y: b.y + 2, w: tw(f.title, 6.2) + 8, h: 16 });
      f.labels.forEach((l, i) => { const p = point({ frame: f.id, port: i }); obstacles.push({ x: p.x + 6, y: p.y - 17, w: tw(l, 6.8) + 6, h: 14 }); });
    }
    if (scene.result) { const r = point(scene.result); obstacles.push({ x: r.x + 6, y: r.y - 8, w: 50, h: 16 }); }
    for (const it of scene.items.values()) if (it.label) { const p = pos.get(it.key)!; obstacles.push({ ...it.label, x: p.x + it.label.x, y: p.y + (it.top ?? 0) + it.label.y }); }
    for (const v of want) {
      // Only one shows at a time, so each is placed as if alone. Drawn from
      // the port outwards, it can grow to stay readable zoomed out (page.html).
      const sp = placeLabels([v], obstacles)[0] ?? { x: v.at.x + 6, y: v.at.y - v.h - 3 };
      const g = s("g", { class: "val", "data-at": atKey(v.at), transform: `translate(${v.at.x},${v.at.y})` }), chip = s("g", {});
      const x = sp.x - v.at.x, y = sp.y - v.at.y;
      chip.append(s("rect", { x, y, width: v.w, height: v.h, rx: 4 }), s("text", { x: x + 4, y: y + 11 }, v.text));
      if (v.kind) chip.append(s("text", { x: x + 4, y: y + 24, class: "val-kind" }, v.kind));
      g.append(chip);
      vals.append(g);
    }
  }
  // A multiple selection's frame, with a corner to drag at each end (E171).
  const spread = s("g", { class: "spread" });
  const units = hooks.spread && picked.size > 1 ? spreadUnits(scene, at, picked) : [];
  if (units.length > 1) {
    // Its sides stand off the nodes by more than their own ports' reach,
    // so the frame's ports don't read as one row of rings with the nodes'
    // inputs; its top stays under any title or signature line it would
    // cover (QA-2026-11-01b F8, I130).
    const b = union(units.map((u) => u.box)), m = 12, mx = 26;
    let mt = m;
    for (const f of scene.frames.values()) {
      const fb = boxes.get(f.id);
      if (!fb || picked.has(f.id)) continue;
      const t = { x: fb.x + 6, y: fb.y + 2, w: tw(f.title, 6.2) + 8, h: 16 };
      if (t.x < b.x + b.w + mx && b.x - mx < t.x + t.w && t.y < b.y && b.y - mt < t.y + t.h) mt = Math.max(4, b.y - (t.y + t.h) - 2);
    }
    spread.append(s("rect", { x: b.x - mx, y: b.y - mt, width: b.w + 2 * mx, height: b.h + mt + m, rx: 10, class: "spread-box" }));
    for (const c of ["nw", "ne", "sw", "se"]) {
      const x = c.includes("w") ? b.x - mx : b.x + b.w + mx, y = c.includes("n") ? b.y - mt : b.y + b.h + m;
      const g = s("g", { class: `spread-grip ${c}`, "data-spread": c });
      g.append(s("rect", { x: x - 9, y: y - 9, width: 18, height: 18, class: "grip-hit" }), s("rect", { x: x - 4, y: y - 4, width: 8, height: 8, rx: 1.5, class: "spread-dot" }), s("title", {}, "Drag to spread the picked nodes apart or draw them together; hold Shift to resize them too"));
      spread.append(g);
    }
    // The frame's ports (E167, PORTS-2026-11-01.md §5): each value wired
    // in from outside on its left, each value wired out on its right,
    // one port per value: the inputs and results Make function
    // would give the picked nodes.
    const items = new Set(units.flatMap((u) => u.keys));
    const frames = new Set<Id>();
    for (const f of scene.frames.values()) for (let p: Id | null = f.id; p; p = scene.frames.get(p)?.parent ?? null) if (picked.has(p)) { frames.add(f.id); break; }
    const inside = (e: End) => ("item" in e ? items.has(e.item) : frames.has("frame" in e ? e.frame : e.frameOut));
    const ins = new Map<string, number>(), outs = new Map<string, number>();
    for (const w of scene.wires) {
      const a = inside(w.from), z = inside(w.to);
      if (!a && z && !ins.has(JSON.stringify(w.from))) ins.set(JSON.stringify(w.from), point(w.to).y);
      if (a && !z && !outs.has(JSON.stringify(w.from))) outs.set(JSON.stringify(w.from), point(w.from).y);
    }
    const ports = (ys: number[], x: number, cls: string, title: string) => {
      // Spread along the edge in the order the wires meet it, never closer than 14.
      let last = -Infinity;
      for (const y0 of ys.sort((p, q) => p - q)) {
        const y = Math.min(b.y + b.h + m - 6, Math.max(y0, last + 14, b.y - mt + 6));
        last = y;
        const c = s("circle", { cx: x, cy: y, r: 4, class: `spread-port ${cls}` });
        c.append(s("title", {}, title));
        spread.append(c);
      }
    };
    ports([...ins.values()], b.x - mx, "in", "A value wired in from outside: an input Make function would give");
    ports([...outs.values()], b.x + b.w + mx, "out", "A value wired out: a result Make function would give");
  }
  return [...[false, true].flatMap((up) => [frameL(up), wireL(up), portL(up), ...(up ? [] : [marks]), itemL(up), nameL(up)]), out, vals, spread];
}

// ---------------------------------------------------------------- tidy

// Items to move together: a frame stands for everything inside it.
function expand(scene: Scene, ids: Id[]): Set<Id> {
  const out = new Set<Id>();
  const inside = (it: Item, f: Id) => { for (let p = it.frame; p; p = scene.frames.get(p)?.parent ?? null) if (p === f) return true; return false; };
  for (const id of ids) {
    if (scene.items.has(id)) out.add(id);
    if (scene.frames.has(id)) for (const it of scene.items.values()) if (inside(it, id)) out.add(it.key);
  }
  return out;
}

// What a multiple selection's frame moves (E171): each picked node or
// frame that isn't inside another picked frame, its box, and the nodes it
// carries.
function spreadUnits(scene: Scene, at: Record<Id, Pos>, picked: Set<Id>): { id: Id; box: Box; keys: Id[] }[] {
  const { pos, boxes } = placeAll(scene, at);
  const parent = (id: Id) => scene.items.get(id)?.frame ?? scene.frames.get(id)?.parent ?? null;
  const under = (id: Id) => { for (let f = parent(id); f; f = scene.frames.get(f)?.parent ?? null) if (picked.has(f)) return true; return false; };
  return [...picked].filter((id) => !under(id)).flatMap((id) => {
    const it = scene.items.get(id), p = pos.get(id);
    const box = it && p ? { x: p.x, y: p.y, w: wide(it), h: tall(it) } : boxes.get(id);
    return box ? [{ id, box, keys: [...expand(scene, [id])] }] : [];
  });
}
const union = (bs: Box[]): Box => {
  const x = Math.min(...bs.map((b) => b.x)), y = Math.min(...bs.map((b) => b.y));
  return { x, y, w: Math.max(...bs.map((b) => b.x + b.w)) - x, h: Math.max(...bs.map((b) => b.y + b.h)) - y };
};

// The scene as tidy and arrange see it: boxes, frames and wires.
function asLayout(scene: Scene, at: Record<Id, Pos>) {
  const { pos, boxes } = placeAll(scene, at);
  const nodes: TNode[] = [...scene.items.values()].map((it) => ({ id: it.key, ...pos.get(it.key)!, w: wide(it), h: tall(it), frame: it.frame }));
  const frames: TFrame[] = [...scene.frames.values()].map((f) => ({ id: f.id, parent: f.parent, pad: f.pad, minH: f.minH }));
  const wires: TWire[] = [];
  for (const w of scene.wires) {
    const end = (e: End): [string, number, number] | null => {
      if ("item" in e) return [e.item, e.dx, e.dy + (scene.items.get(e.item)?.top ?? 0)];
      if ("frame" in e) { const b = boxes.get(e.frame); return b ? [e.frame, e.right ? b.w : 0, headOf(scene.frames.get(e.frame)) + 4 + e.port * 22 + 11] : null; }
      const b = boxes.get(e.frameOut);
      return b ? [e.frameOut, b.w, b.h / 2] : null;
    };
    const a = end(w.from), b = end(w.to);
    if (a && b) wires.push({ from: a[0], fx: a[1], fy: a[2], to: b[0], tx: b[1], ty: b[2], flow: w.flow });
  }
  return { pos, nodes, frames, wires };
}

// A graph nobody has moved is drawn as Tidy everything draws it, so the
// two are one layout: folded frames are laid out as the boxes they are
// drawn as, after their contents are laid out inside them.
//
// One layout per shape of graph (BACKLOG E200): a click that only changes
// the selection builds the same scene again, so it gets the layout it got
// before instead of a new one (half of a click in Constructions). The key
// is everything the layout reads: the nodes with their sizes and places,
// the frames, the wires, the steps and which frames are folded.
const arranged = new Map<string, Record<Id, Pos>>();
function autoArrange(scene: Scene, folded?: Set<Id>) {
  // A folded frame is laid out as its box, whose width is its title's and
  // the names of the calls inside it: those are read too.
  const { nodes, frames, wires } = asLayout(scene, {});
  const shut = [...folded ?? []].sort();
  const boxes = shut.length ? [[...scene.frames.values()].map((f) => [f.title, f.minW]), [...scene.items.values()].map((it) => it.name ?? null)] : null;
  const key = JSON.stringify([nodes, frames, wires, scene.chains ?? null, shut, boxes]);
  const kept = arranged.get(key);
  if (kept) { for (const [k, p] of Object.entries(kept)) scene.items.get(k)!.auto = { ...p }; return; }
  // Twice: arrange breaks ties by where things already are, and Tidy
  // everything starts from this layout, not from the one the graph was
  // built with, so one pass left it moving a pixel here and there (I56).
  let last: Record<Id, Pos> = {};
  for (let i = 0; i < 2; i++) for (const [k, p] of Object.entries((last = arrangeAll(scene, folded)))) scene.items.get(k)!.auto = p;
  arranged.set(key, Object.fromEntries(Object.entries(last).map(([k, p]) => [k, { ...p }])));
  if (arranged.size > 24) arranged.delete(arranged.keys().next().value!);
}

// Where everything goes, laid out afresh: each folded frame's contents as
// they'd be with it open and the folded frames inside it shut, innermost
// first, then the whole with every folded frame as the box it's drawn as.
function arrangeAll(scene: Scene, folded?: Set<Id>): Record<Id, Pos> {
  const cur: Record<Id, Pos> = {};
  const { nodes, frames, wires } = asLayout(scene, {});
  for (const [k, p] of arrange(nodes, frames, wires, scene.chains)) cur[k] = p;
  if (!folded?.size) return cur;
  const parent = (f: Id) => scene.frames.get(f)?.parent ?? null;
  const depth = (f: Id) => { let n = 0; for (let p = parent(f); p; p = parent(p)) n++; return n; };
  const inside = (fr: Id | null, f: Id) => { for (let p = fr; p; p = parent(p)) if (p === f) return true; return false; };
  for (const f of [...folded].filter((g) => scene.frames.has(g)).sort((a, b) => depth(b) - depth(a))) {
    const shut = new Set([...folded].filter((g) => g !== f && !inside(f, g)));
    for (const [k, p] of Object.entries(unfoldMoves(scene, cur, tidyScene(fold(scene, cur, shut), cur, null), true)))
      if (inside(scene.items.get(k)?.frame ?? null, f)) cur[k] = p;
  }
  Object.assign(cur, unfoldMoves(scene, cur, tidyScene(fold(scene, cur, folded), cur, null), true));
  return cur;
}

// What moved from where it's drawn now.
function changed(scene: Scene, at: Record<Id, Pos>, to: Record<Id, Pos>): Record<Id, Pos> {
  const { pos } = placeAll(scene, at);
  const out: Record<Id, Pos> = {};
  for (const [k, p] of Object.entries(to)) { const o = pos.get(k); if (!o || Math.round(o.x) !== Math.round(p.x) || Math.round(o.y) !== Math.round(p.y)) out[k] = { x: Math.round(p.x), y: Math.round(p.y) }; }
  return out;
}

// Tidy what's inside a frame lays its contents out afresh, as Tidy
// everything would (arrange, steps and folded frames included), and keeps
// the frame's corner where it is.
function arrangeInside(scene: Scene, at: Record<Id, Pos>, folded: Set<Id> | undefined, f: Id): Record<Id, Pos> {
  const fresh = arrangeAll(scene, folded);
  const was = placeAll(scene, at).boxes.get(f), now = placeAll(scene, { ...at, ...fresh }).boxes.get(f);
  if (!was || !now) return {};
  const to: Record<Id, Pos> = {};
  for (const k of expand(scene, [f])) to[k] = { x: fresh[k].x + was.x - now.x, y: fresh[k].y + was.y - now.y };
  return changed(scene, at, to);
}

// Tidy everything lays it all out afresh (arrange), the same every time;
// tidying some only spaces those out from where they are.
// What's new after an edit gets a free place (BACKLOG I126): tidy moves
// new nodes one at a time, each only a short way, so after Make it a
// function the new call, its reads and the function's frame could sit on
// what stays. Each new unit (a frame whose nodes are all new, as one
// block, or a new node of its own) that still covers something is moved
// up or down to the nearest place that covers nothing, or else below
// everything. What stays doesn't move.
function clearFresh(scene: Scene, shown: (at: Record<Id, Pos>) => Scene, at: Record<Id, Pos>, fresh: Set<Id>) {
  const GAP = 14, STEP = 12;
  const contents = (id: Id): Id[] => (scene.items.has(id) ? [id] : [...expand(scene, [id])]);
  const isFresh = (id: Id) => { const ks = contents(id); return ks.length > 0 && ks.every((k) => fresh.has(k)); };
  const move = (id: Id, dy: number) => { for (const k of contents(id)) { const it = scene.items.get(k)!; it.auto = { x: it.auto.x, y: it.auto.y + dy }; } };
  const view = () => {
    const v = shown(at), { nodes, frames } = asLayout(v, at);
    const parent = new Map(frames.map((f) => [f.id, f.parent]));
    const ups = (f: Id | null | undefined) => { const out: Id[] = []; for (let p = f; p; p = parent.get(p) ?? null) out.push(p); return out; };
    return { nodes, frames, ups, boxes: frameBoxes(nodes, frames) };
  };
  // The units, outermost first: a new frame inside a new frame goes with it.
  const v0 = view();
  const unitFrames = v0.frames.filter((f) => isFresh(f.id) && !(f.parent && isFresh(f.parent))).map((f) => f.id);
  const inUnit = (n: TNode) => v0.ups(n.frame).some((f) => unitFrames.includes(f));
  const units = [...unitFrames, ...v0.nodes.filter((n) => isFresh(n.id) && !inUnit(n)).sort((p, q) => p.y - q.y).map((n) => n.id)];
  const pending = new Set(units);
  for (const u of units) {
    pending.delete(u);
    const { nodes, frames, ups, boxes } = view();
    const own = nodes.find((n) => n.id === u);
    const b = own ? { x: own.x, y: own.y, w: own.w, h: own.h } : boxes.get(u);
    if (!b) continue;
    const around = ups(own ? own.frame : frames.find((f) => f.id === u)?.parent);
    const within = (n: TNode) => !own && ups(n.frame).includes(u);
    const skip = (id: Id, fr: Id | null | undefined) => pending.has(id) || ups(fr).some((f) => pending.has(f));
    const others: Box[] = [
      ...nodes.filter((n) => n.id !== u && !within(n) && !skip(n.id, n.frame)),
      ...frames.filter((g) => g.id !== u && !around.includes(g.id) && !ups(g.parent).includes(u) && !skip(g.id, g.parent)).map((g) => boxes.get(g.id)!),
    ];
    const hits = (dy: number) => others.some((o) => o.x < b.x + b.w + GAP / 2 && b.x - GAP / 2 < o.x + o.w && o.y < b.y + dy + b.h + GAP / 2 && b.y + dy - GAP / 2 < o.y + o.h);
    if (!hits(0)) continue;
    let dy: number | null = null;
    for (let i = 1; i <= 40 && dy === null; i++) for (const d of [i * STEP, -i * STEP]) if (dy === null && !hits(d)) dy = d;
    move(u, dy ?? Math.max(...others.map((o) => o.y + o.h)) + GAP - b.y);
  }
}

function tidyScene(scene: Scene, at: Record<Id, Pos>, only: Set<Id> | null): Record<Id, Pos> {
  const { pos, nodes, frames, wires } = asLayout(scene, at);
  if (only) return Object.fromEntries(tidy(nodes, frames, wires, only));
  const moved: Record<Id, Pos> = {};
  for (const [k, p] of arrange(nodes, frames, wires, scene.chains)) { const o = pos.get(k)!; if (p.x !== o.x || p.y !== o.y) moved[k] = p; }
  return moved;
}

// ---------------------------------------------------------------- gestures

// Clicks select (shift-click picks several); double-click opens a
// definition. Dragging: a node's body moves it (and every other picked
// node); a port or dot wires that variable into an input; a node's output
// shares its value with an input; an input dragged into space is cleared;
// shift-drag on empty space picks what the box touches. Right-click asks
// the editor for a menu.
function interact(canvas: Canvas, scene: Scene, hooks: GraphHooks, picked: Set<Id>, draw: (at: Record<Id, Pos>) => void, preview?: (sizes: Record<Id, { w: number; h: number } | null>, at?: Record<Id, Pos>) => boolean) {
  const root = canvas.root;
  // A click on empty space deselects; a press that panned doesn't.
  let down = { x: 0, y: 0 };
  root.addEventListener("pointerdown", (e) => { down = { x: e.clientX, y: e.clientY }; });
  // The value that went along the wire, or out of the port, pointed at. A
  // finger has no hover: its first tap on a wire shows the value, and a tap
  // on a wire whose value shows puts a dot there, as a click does.
  let tapped = false;
  const showValue = (e: PointerEvent) => {
    const from = (e.target as Element).closest?.("[data-from]")?.getAttribute("data-from");
    const w = from ? null : world(canvas, e);
    let shown = false, fresh = false;
    for (const v of canvas.world.querySelectorAll(".val")) {
      const key = v.getAttribute("data-at")!, [x, y] = key.split(",").map(Number);
      const on = !shown && (from ? key === from : Math.hypot(w!.x - x, w!.y - y) <= 8);
      if (on) { shown = true; fresh = !v.classList.contains("on"); }
      v.classList.toggle("on", on);
    }
    return fresh;
  };
  if (hooks.values) {
    root.addEventListener("pointerdown", (e) => { tapped = e.pointerType === "touch" && showValue(e); });
    root.addEventListener("pointermove", (e) => { if (e.pointerType !== "touch" && !e.buttons) showValue(e); });
    root.addEventListener("pointerleave", (e) => { if (e.pointerType !== "touch") for (const v of canvas.world.querySelectorAll(".val.on")) v.classList.remove("on"); });
  }
  root.addEventListener("click", (e) => {
    if (Date.now() - menuAt < 800) return;
    if (tapped && (e.target as Element).closest("[data-from]")) { tapped = false; return; }
    const folding = (e.target as Element).closest("[data-fold]")?.getAttribute("data-fold");
    if (folding) return hooks.fold?.(folding);
    const choosing = (e.target as Element).closest("[data-choice]")?.getAttribute("data-choice");
    if (choosing) return hooks.choice?.(choosing);
    const edge = (e.target as Element).closest("[data-edge]");
    if (edge && !e.shiftKey) {
      // A dot can change how the rest would be laid out (its let wraps the
      // part of the body that uses it), so everything stays where it is now,
      // and the dot's middle goes on the click; a dot is 12 across. Tidy
      // everything lays it out afresh.
      const w = world(canvas, e), { pos } = placeAll(scene, hooks.at);
      const keep = Object.fromEntries([...pos].filter(([k]) => !hooks.at[k]).map(([k, q]) => [k, { x: Math.round(q.x), y: Math.round(q.y) }]));
      return hooks.addDot(edge.getAttribute("data-edge")!, { dot: { x: Math.round(w.x - 6), y: Math.round(w.y - 6) }, keep });
    }
    if ((e.target as Element).closest("[data-resize]")) return;
    const t = (e.target as Element).closest("[data-move], [data-id]");
    if (e.shiftKey) {
      const k = t?.getAttribute("data-move") ?? t?.getAttribute("data-id");
      if (k && (scene.items.has(k) || scene.frames.has(k))) {
        // The node selected before the first shift-click is the first of
        // the picked, so the order of clicks doesn't change what's picked
        // (Ersagun 2026-11-01).
        // Not a frame it's inside: opening a definition selects it whole
        // (I9019), and it was picked with its own nodes, so Group was off
        // for them (L430).
        const sel = hooks.selected;
        const inside = (f: Id | null | undefined): boolean => !!f && (f === sel || inside(scene.frames.get(f)?.parent));
        if (!picked.size && sel && sel !== k && !inside(scene.items.get(k)?.frame ?? scene.frames.get(k)?.parent) && (scene.items.has(sel) || scene.frames.has(sel))) picked.add(sel);
        picked.has(k) ? picked.delete(k) : picked.add(k);
        draw(hooks.at);
      }
      return;
    }
    const id = (e.target as Element).closest("[data-id]")?.getAttribute("data-id");
    if (id) { if (picked.size) picked.clear(); hooks.select(id); }
    else if (Math.hypot(e.clientX - down.x, e.clientY - down.y) < 4) { if (picked.size) { picked.clear(); draw(hooks.at); } hooks.select(null); }
  });
  root.addEventListener("dblclick", (e) => {
    // A bare use's output turns it back as a solved binder's does (L211).
    const port = (e.target as Element).closest("circle.inp[data-slot], circle.src[data-src], circle.outp[data-turn]");
    const at = port?.getAttribute("data-slot") ?? port?.getAttribute("data-src") ?? port?.getAttribute("data-turn");
    if (at && hooks.turn?.(at)) return;
    const t = (e.target as Element).closest("[data-id]");
    if (t) hooks.open(t.getAttribute("data-id")!);
  });
  // A touch held still for half a second is a right-click: iOS has none.
  // Where the browser has its own (Android), the first of the two wins.
  let letGo = () => {}, waiting = false;
  root.addEventListener("pointerdown", (ev) => {
    if (ev.pointerType !== "touch") return;
    // A second finger is a pinch, not a long press.
    if (waiting) return letGo();
    const at = { x: ev.clientX, y: ev.clientY }, t = ev.target as Element;
    const mv = (e: PointerEvent) => { if (Math.hypot(e.clientX - at.x, e.clientY - at.y) > 8) letGo(); };
    const timer = setTimeout(() => {
      letGo();
      held = Date.now();
      t.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: at.x, clientY: at.y }));
    }, 500);
    waiting = true;
    letGo = () => { waiting = false; clearTimeout(timer); window.removeEventListener("pointermove", mv); window.removeEventListener("pointerup", letGo); window.removeEventListener("pointercancel", letGo); };
    window.addEventListener("pointermove", mv);
    window.addEventListener("pointerup", letGo);
    window.addEventListener("pointercancel", letGo);
  });
  root.addEventListener("contextmenu", (e) => {
    if (!hooks.menu) return;
    e.preventDefault();
    // A finger still down: the browser's own long press, which can come
    // before ours when the page is busy, and doesn't always say it's a
    // touch (a contextmenu that is a MouseEvent has no pointerType).
    const touching = waiting;
    letGo();
    if (e.isTrusted && Date.now() - held < 1000) return;
    // Ours (a long press) or the browser's from a touch: a tap will follow.
    if (!e.isTrusted || touching || (e as PointerEvent).pointerType === "touch") menuAt = Date.now();
    const el = e.target as Element;
    const hole = el.closest(".pill.hole, circle.inp.empty, circle.hit")?.getAttribute("data-slot");
    // A let node is its value's name: the same menu as a dot's.
    const src = el.closest("[data-src]")?.getAttribute("data-src") ?? el.closest("rect.letn")?.getAttribute("data-id");
    const fr = el.closest("[data-frame]")?.getAttribute("data-frame");
    const id = el.closest("[data-id]")?.getAttribute("data-id");
    const slot = el.closest("[data-slot]")?.getAttribute("data-slot");
    const target: MenuTarget = hole ? { kind: "hole", id: hole }
      : src ? { kind: "binder", id: src }
      : fr && fr !== scene.defId ? { kind: "frame", id: fr }
      : id && !fr ? { kind: "node", id }
      : slot ? { kind: "node", id: slot }
      : { kind: "space" };
    hooks.menu(target, { x: e.clientX, y: e.clientY }, world(canvas, e));
  });
  root.addEventListener("pointerdown", (ev) => {
    if (ev.button !== 0) return;
    const start = ev.target as Element;
    // The corner of a selected node: drag to resize it (I49), bigger or
    // back down to its own size. The node and its wires follow the
    // pointer, a frame at a time; the graph is laid out at the new size on
    // release.
    // A corner of a multiple selection's frame (E171): drag it and the
    // picked nodes spread apart or draw together, about the opposite
    // corner, each keeping its size; with Shift held they are resized by
    // as much too (Ersagun 2026-11-01).
    const corner = start.closest("[data-spread]")?.getAttribute("data-spread");
    if (corner && hooks.spread) {
      ev.preventDefault();
      ev.stopPropagation();
      const units = spreadUnits(scene, hooks.at, picked);
      const all = union(units.map((u) => u.box));
      const west = corner.includes("w"), north = corner.includes("n");
      const anchor = { x: west ? all.x + all.w : all.x, y: north ? all.y + all.h : all.y };
      const from = { x: west ? all.x : all.x + all.w, y: north ? all.y : all.y + all.h };
      const { pos } = placeAll(scene, hooks.at);
      let now: Record<Id, Pos> = {}, sizes: Record<Id, { w: number; h: number } | null> = {}, frame = 0, shift = ev.shiftKey;
      const keys = (e: KeyboardEvent | PointerEvent) => { shift = e.shiftKey; };
      window.addEventListener("keydown", keys);
      window.addEventListener("keyup", keys);
      window.addEventListener("pointermove", keys);
      let d = { x: 0, y: 0 };
      const show = () => {
        frame = 0;
        const ratio = (to: number, a: number, f: number) => (Math.abs(f - a) < 1 ? 1 : Math.max(0.1, (to - a) / (f - a)));
        const sx = ratio(from.x + d.x, anchor.x, from.x), sy = ratio(from.y + d.y, anchor.y, from.y);
        now = {}; sizes = {};
        for (const u of units) {
          const it = scene.items.get(u.id);
          const own = shift && it?.own ? it.own : null;
          const w = own ? Math.max(own.w, Math.round(u.box.w * sx)) : u.box.w, h = own ? Math.max(own.h, Math.round(u.box.h * sy)) : u.box.h;
          if (own) sizes[u.id] = w <= own.w && h <= own.h ? null : { w, h };
          const cx = anchor.x + (u.box.x + u.box.w / 2 - anchor.x) * sx, cy = anchor.y + (u.box.y + u.box.h / 2 - anchor.y) * sy;
          const dx = Math.round(cx - w / 2 - u.box.x), dy = Math.round(cy - h / 2 - u.box.y);
          for (const k of u.keys) { const p = pos.get(k)!; now[k] = { x: p.x + dx, y: p.y + dy }; }
        }
        const at = { ...hooks.at, ...now };
        if (!(Object.keys(sizes).length && preview?.(sizes, at))) draw(at);
      };
      moveDrag(root, ev, (dx, dy) => { d = { x: dx, y: dy }; frame ||= requestAnimationFrame(show); }, (moved) => {
        if (frame) { cancelAnimationFrame(frame); show(); }
        window.removeEventListener("keydown", keys);
        window.removeEventListener("keyup", keys);
        window.removeEventListener("pointermove", keys);
        if (moved) hooks.spread!(now, sizes);
      }, canvas.zoom());
      return;
    }
    const grab = start.closest("[data-resize]");
    if (grab && hooks.resized) {
      ev.preventDefault();
      ev.stopPropagation();
      const id = grab.getAttribute("data-resize")!, w0 = +grab.getAttribute("data-w")!, h0 = +grab.getAttribute("data-h")!;
      const minW = +(grab.getAttribute("data-min-w") ?? w0), minH = +(grab.getAttribute("data-min-h") ?? h0);
      // A second press in a row (a pointerdown's detail is always 0): its
      // own size again.
      const again = lastGrip?.id === id && ev.timeStamp - lastGrip.at < 450;
      lastGrip = { id, at: ev.timeStamp };
      if (again) { lastGrip = null; hooks.resized(id, null); return; }
      let size = { w: w0, h: h0 }, frame = 0;
      const show = () => {
        frame = 0;
        if (preview?.({ [id]: size })) return;
        // Without a preview, the box alone follows.
        const g = canvas.world.querySelector(`[data-resize="${CSS.escape(id)}"]`)?.parentElement;
        const box = g?.querySelector(":scope > rect");
        box?.setAttribute("width", String(size.w));
        box?.setAttribute("height", String(size.h));
      };
      moveDrag(root, ev, (dx, dy) => {
        size = { w: Math.max(minW, Math.round(w0 + dx)), h: Math.max(minH, Math.round(h0 + dy)) };
        frame ||= requestAnimationFrame(show);
      }, (moved) => {
        if (frame) cancelAnimationFrame(frame);
        if (!moved || (size.w === w0 && size.h === h0)) return;
        hooks.resized!(id, size.w <= minW && size.h <= minH ? null : size);
      }, canvas.zoom());
      return;
    }
    const add = start.closest("[data-add]")?.getAttribute("data-add");
    if (add && hooks.addItem) { ev.preventDefault(); hooks.addItem(add); return; }
    // A step done only for its effect has no value to wire: a drag moves it.
    const src = start.closest("[data-src]:not(.silent)")?.getAttribute("data-src");
    const out = start.closest("[data-out]")?.getAttribute("data-out");
    const slot = start.closest("circle.inp, circle.hit")?.getAttribute("data-slot");
    const mv = start.closest("[data-move]")?.getAttribute("data-move");
    // Alt-drag moves anything, dots included (a plain drag from a dot wires),
    // and so does a drag from a picked dot: the way to move one by touch.
    if (!ev.altKey && !(src && mv && picked.has(src)) && (src || out || slot)) {
      ev.preventDefault();
      const check = src ? (t: string) => hooks.canUse(src, t) : out ? hooks.canShare(out) : slot ? hooks.canReorder?.(slot) ?? null : null;
      // A value can also go on a list's or a chain's +: a new item, wired to it.
      // A wire drawn from an input goes either way: onto an output, which is
      // then wired into it, as a drag the other way would (Ersagun
      // 2026-11-14), or onto another input of the same call (a reorder).
      const targets = (src || out) && hooks.addFrom ? "[data-slot], [data-add]" : slot ? "[data-slot], [data-out], [data-src]:not(.silent)" : "[data-slot]";
      const shares = new Map<Id, (slot: Id) => string | null>();
      const toInput = (t: Element): string | null => {
        const from = t.getAttribute("data-src"), o = t.getAttribute("data-out");
        if (from) return hooks.canUse(from, slot!);
        if (!shares.has(o!)) shares.set(o!, hooks.canShare(o!));
        return shares.get(o!)!(slot!);
      };
      const verdict = (t: Element): string | null =>
        t.hasAttribute("data-add") ? null
        : slot && !t.hasAttribute("data-slot") ? toInput(t)
        : check ? check(t.getAttribute("data-slot")!) : null;
      connectDrag(root, ev, targets, check || slot ? verdict : null, (target) => {
        const to = target?.getAttribute("data-slot");
        const row = target?.getAttribute("data-add");
        const fromSrc = target?.getAttribute("data-src"), fromOut = target?.getAttribute("data-out");
        if (row && (src || out)) hooks.addFrom?.(row, (src ?? out)!, !!src);
        else if (src && to) hooks.use(src, to);
        else if (out && to) hooks.share(out, to);
        else if (slot && !to && fromSrc) hooks.use(fromSrc, slot);
        else if (slot && !to && fromOut) hooks.share(fromOut, slot);
        else if (slot && !to) hooks.clear(slot);
        else if (slot && to && to !== slot) hooks.reorder?.(slot, to);
      });
    } else if (mv) {
      ev.preventDefault();
      const group = picked.has(mv) && picked.size > 1 ? [...picked] : [mv];
      const keys = [...expand(scene, group)];
      const { pos } = placeAll(scene, hooks.at);
      const from = new Map(keys.map((k) => [k, pos.get(k)!]));
      let now: Record<Id, Pos> = {};
      moveDrag(root, ev, (dx, dy) => {
        now = Object.fromEntries(keys.map((k) => [k, { x: Math.round(from.get(k)!.x + dx), y: Math.round(from.get(k)!.y + dy) }]));
        draw({ ...hooks.at, ...now });
      }, (moved) => { if (moved) hooks.moved(now); }, canvas.zoom());
    } else if (ev.shiftKey && !start.closest("[data-id]")) {
      // Pick with a box.
      ev.preventDefault();
      const a = world(canvas, ev);
      const box = s("rect", { class: "marquee" });
      canvas.world.append(box);
      const mv2 = (e: PointerEvent) => {
        const b = world(canvas, e);
        box.setAttribute("x", String(Math.min(a.x, b.x))); box.setAttribute("y", String(Math.min(a.y, b.y)));
        box.setAttribute("width", String(Math.abs(b.x - a.x))); box.setAttribute("height", String(Math.abs(b.y - a.y)));
      };
      follow(ev, mv2, (e, cut) => {
        if (cut) { box.remove(); return; }
        const b = world(canvas, e);
        const r = { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) };
        const { pos } = placeAll(scene, hooks.at);
        for (const it of scene.items.values()) { const p = pos.get(it.key)!; if (overlaps(r, { x: p.x, y: p.y, w: wide(it), h: tall(it) })) picked.add(it.key); }
        draw(hooks.at);
      });
    }
  });
}

// The pointer in world coordinates.
function world(canvas: Canvas, e: { clientX: number; clientY: number }): Pos {
  const p = svgPoint(canvas.root, e);
  const m = canvas.world.transform.baseVal.consolidate()?.matrix;
  if (!m) return p;
  return { x: (p.x - m.e) / m.a, y: (p.y - m.f) / m.d };
}
