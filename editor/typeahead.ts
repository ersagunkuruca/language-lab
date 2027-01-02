// Letters typed in an open menu go to the item they start, as a desktop's
// menus do (I4068): "make d" is Make definition. The same letter again goes
// on to the next item it starts.

// The item `typed` picks, from the one at `at`: one that starts with it, or
// else has a word that does. -1 for none.
export function startsAt(labels: string[], typed: string, at: number): number {
  const q = typed.toLowerCase(), same = [...q].every((c) => c === q[0]);
  const find = (q: string, from: number, test: (l: string) => boolean) => {
    for (let k = 0; k < labels.length; k++) { const i = (from + k + labels.length) % labels.length; if (test(labels[i].toLowerCase())) return i; }
    return -1;
  };
  const look = (q: string, from: number) => {
    const i = find(q, from, (l) => l.startsWith(q));
    return i >= 0 ? i : find(q, from, (l) => l.includes(` ${q}`));
  };
  // A first letter looks past the item it is on; more of a word may stay.
  const i = look(q, q.length === 1 ? at + 1 : Math.max(at, 0));
  return i < 0 && same && q.length > 1 ? look(q[0], at + 1) : i;
}

// What has been typed so far, forgotten after a pause.
const PAUSE = 1000;
export function typeahead(now: () => number = Date.now) {
  let typed = "", last = 0;
  return {
    // Whether a key belongs to what is being typed: Space does only inside it.
    takes: (key: string) => key.length === 1 && (key !== " " || (typed !== "" && now() - last < PAUSE)),
    to(labels: string[], key: string, at: number): number {
      typed = now() - last < PAUSE ? typed + key : key;
      last = now();
      return startsAt(labels, typed, at);
    },
    forget() { typed = ""; },
  };
}
