// The placements held in Decisions (E292, L280h), as the document keeps
// them beside the types' held rows: a site's id and the row it is held to.
// Set for the next lowering here by the worker (runWorker.ts) and by the
// site's build (prebuild.ts, build.ts), so both compile a page the same.
import type { Id } from "../ters/src/model.ts";
import { keepOnMainThread, shareAlways } from "../compiler/src/scalar.ts";
import { allowClose } from "../compiler/src/gpu-maps.ts";
import { CLOSE, heldPlaces } from "../ters/cli/choices.ts";

// On the main thread, a command-line program's on worker threads from its
// first items, a page's on the GPU though its arithmetic is only close to
// the CPU's (G12), or how many workers main starts (L280e), 0 to 64.
export const isPool = (row: string) => /^\d+$/.test(row);
export const isPlace = (row: string) => row === "main thread" || row === "worker threads" || row === CLOSE || isPool(row);

// Holds them until the next call, and gives the types' held rows, the rest.
export function placed(held: readonly [Id, string][] = []): [Id, string][] {
  const on = (row: string) => held.filter(([, r]) => r === row).map(([id]) => id);
  keepOnMainThread(on("main thread"), []);
  const pool = held.find(([, r]) => isPool(r)), n = pool && Number(pool[1]);
  shareAlways(on("worker threads"), [], on(CLOSE).map((id): [Id, "GPU"] => [id, "GPU"]), [], [], n !== undefined ? [["JavaScript", n], ["JavaScript page", n]] : []);
  allowClose(on(CLOSE));
  return held.filter(([, r]) => !isPlace(r));
}

// What an example ships held: the maps its decisions file (L280a) holds
// `GPU close`.
export const heldIn = (lines: readonly string[]): Record<Id, string> => Object.fromEntries(heldPlaces(lines).close.map((id) => [id, CLOSE]));
