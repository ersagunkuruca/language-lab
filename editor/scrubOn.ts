// A number dragged sideways (scrub.ts's rates): the inspector's fields
// (G22c) and a table file's number cells (G23c). A press without a drag is
// a click; Escape mid-drag puts back the value it began with.
import { scrubbed, scrubStep } from "./scrub.ts";

export interface ScrubOpts {
  // The value a drag begins from, or undefined when there's none to drag.
  start: () => number | undefined;
  // Each value the drag reaches, then the last (done) or the first again.
  put: (x: number, done: boolean) => void;
  click: () => void;
  // While a drag goes on, so what shows it isn't refreshed under it.
  busy?: (on: boolean) => void;
  // Let a press through as it is (an input already being typed in).
  skip?: () => boolean;
}

export function scrubOn(el: HTMLElement, o: ScrubOpts): void {
  el.classList.add("scrub");
  el.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || o.skip?.()) return;
    const begin = o.start();
    if (begin === undefined) return;
    e.preventDefault();
    el.setPointerCapture?.(e.pointerId);
    let from = begin, x0 = e.clientX, at = begin, dragged = false;
    let step = scrubStep(from, false, e);
    o.busy?.(true);
    const move = (m: PointerEvent) => {
      const st = scrubStep(from, false, m);
      // Shift or Alt pressed mid-drag goes on from where it is.
      if (st.rate !== step.rate || st.int !== step.int) { from = at; x0 = m.clientX; step = st; }
      if (!dragged && Math.abs(m.clientX - x0) < 3) return;
      dragged = true;
      at = scrubbed(from, m.clientX - x0, step.rate, step.int);
      o.put(at, false);
    };
    const stop = (keep: boolean) => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      window.removeEventListener("keydown", esc, true);
      o.busy?.(false);
      if (!dragged) { o.click(); return; }
      o.put(keep ? at : begin, true);
    };
    const up = () => stop(true);
    const esc = (k: KeyboardEvent) => { if (k.key === "Escape") { k.preventDefault(); k.stopPropagation(); dragged = true; stop(false); } };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    window.addEventListener("keydown", esc, true);
  });
}
