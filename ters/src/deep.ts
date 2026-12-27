// Recursion on a stack of its own (I9011).
//
// A function that walks a program calls itself once per level, and a program
// a tool wrote may nest thousands of levels, past what JavaScript's stack
// holds. `deep` makes such a function from its one step: a generator that
// yields the input it would have called itself with and is given the answer.
// What is open is kept in an array, so only memory bounds the depth. (The
// trampoline of functional languages, with a generator for the rest.)

export function deep<A, R>(step: (a: A) => Generator<A, R, R>): (a: A) => R {
  return (a) => {
    const open = [step(a)];
    for (let given: R | undefined; ;) {
      const r = open[open.length - 1].next(given!);
      if (!r.done) { open.push(step(r.value)); given = undefined; continue; }
      open.pop();
      if (!open.length) return r.value;
      given = r.value;
    }
  };
}
