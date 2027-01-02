// Programs that were open when a tab ended without leaving the page: a
// program that fills the memory takes the tab with it, and as opening one
// runs it (its values, its page, the compiler's working out ahead), it took
// the tab at every opening, and no other program could be reached (I4080).
// Such a program isn't run by itself until it is edited or asked to.
//
// Each tab has a mark with the program it shows, taken away when the page is
// left or hidden, and holds a lock of the same name: a mark with no lock is of
// a tab that is gone. A browser without locks takes every mark as such.
const MARK = "ters-open:", ENDED = "ters-ended";
type Locks = { request(name: string, f: () => Promise<void>): Promise<void>; query(): Promise<{ held?: { name?: string }[] }> };

export function lastOpen(shown: () => string) {
  const own = MARK + Math.random().toString(36).slice(2), locks = (navigator as { locks?: Locks }).locks;
  let ended = new Set<string>();
  // Without storage nothing opens by itself again, so there is nothing to note.
  const quietly = (f: () => void) => { try { f(); } catch { /* as above */ } };
  const read = () => { ended = new Set(JSON.parse(localStorage.getItem(ENDED) ?? "[]")); };
  const write = () => localStorage.setItem(ENDED, JSON.stringify([...ended]));
  const mark = () => quietly(() => { if (!document.hidden) localStorage.setItem(own, shown()); });
  const gone = () => quietly(() => localStorage.removeItem(own));
  const ready = (async () => {
    const live = new Set((await locks?.query().catch(() => null))?.held?.map((l) => l.name));
    quietly(() => {
      read();
      const left = Object.keys(localStorage).filter((k) => k.startsWith(MARK) && k !== own && !live.has(k));
      for (const k of left) { ended.add(localStorage.getItem(k)!); localStorage.removeItem(k); }
      if (left.length) write();
    });
    void locks?.request(own, () => new Promise(() => {})).catch(() => {});
    mark();
    window.addEventListener("pagehide", gone);
    window.addEventListener("pageshow", mark);
    document.addEventListener("visibilitychange", () => (document.hidden ? gone() : mark()));
    window.addEventListener("storage", (e) => { if (e.key === ENDED) quietly(read); });
  })();
  return {
    // Once what ended is known.
    ready,
    mark,
    ended: (program: string) => ended.has(program),
    // It may run again.
    lift(program: string) { if (ended.delete(program)) quietly(write); },
  };
}
