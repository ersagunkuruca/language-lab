// A definition's structure (split out of main.ts, E228m): its inputs, a
// data type's cases and fields, an effect's or an interface's operations,
// the implementations a type has, the type pickers they use, and the
// + New definition form. What it reads of the editor comes through
// `StructureHost`.
import { nodesOfKindIn, fieldWayOf, get, isCall, isPublished, type Id, type Node, type NodeOf, nodeValues, withNodes } from "../ters/src/model.ts";
import type { Names } from "../ters/src/presentation.ts";
import type { Pos } from "./canvas.ts";
import type { Pins } from "../ters/src/lang/signatures.ts";
import { NUMBER, STRING, type Type } from "../ters/src/lang/types.ts";
import { BOOL } from "../ters/src/lang/std.ts";
import { implementationKey } from "../ters/src/lang/infer.ts";
import { LIBRARY } from "../ters/src/lang/library.ts";
import * as Top from "../ters/src/lang/toplevel.ts";
import * as T from "./typed.ts";
import { edit, h, head, type Kid } from "./dom.ts";
import { typeName } from "./palette.ts";
import type { Doc, UI } from "./main.ts";
import type { Where } from "./whereRuns.ts";
import { gpuRefusals } from "../ters/src/lang/profiles.ts";
import { usedBy } from "./usedBy.ts";

export interface StructureHost {
  doc(): Doc;
  ui: UI;
  // Do an edit that was checked (main.ts applyT).
  applyT(e: T.LooseEdit, then?: () => void, place?: Record<Id, Pos>, pins?: Pins): boolean;
  render(): void;
  // The cursor in the Fill box, where a hole is selected.
  toFill(): boolean;
  onePane(): boolean;
  topT(info: T.Info, r: Top.Top): T.TEdit;
  defBody(d: Id): Node | null;
  defNamed(name: string): Id | undefined;
  ownDefs(): Id[];
  typeText(tid: Id, names: Names): string;
  pinRow(info: T.Info, dname: string): HTMLElement;
  textField(id: string, label: string, placeholder: string, value?: string): { el: HTMLElement; input: HTMLInputElement };
  seg(name: string, value: string, options: [string, string][]): HTMLElement;
  // Where it can run (whereRuns.ts): undefined while that's worked out.
  whereRuns(def: Id): Where | "failed" | undefined;
}

export function structure(host: StructureHost) {
  const { doc, ui, applyT, render, toFill, onePane, topT, defBody, defNamed, ownDefs, typeText, pinRow, textField, seg, whereRuns } = host;
  const node = (id: Id) => doc().code.nodes[id];
  // What a button would do, worked out once a version of the program: the
  // side column is drawn again on each of the worker's answers, and a large
  // definition's Delete alone took 40 to 100 ms each time (E319k).
  let onceFor: { code: object; sh: object; m: Map<string, unknown> } | null = null;
  const once = <R>(key: string, f: () => R): R => {
    const d = doc();
    if (onceFor?.code !== d.code || onceFor.sh !== d.names.short) onceFor = { code: d.code, sh: d.names.short, m: new Map() };
    if (!onceFor.m.has(key)) onceFor.m.set(key, f());
    return onceFor.m.get(key) as R;
  };
  // A type, picked the way it's written: what it starts with (Float64, Int, a
  // data type, one of the type's own parameters) and, for one that takes
  // arguments, a picker for each, nested: Pair, then Int and Text. `none`
  // adds a first choice of no type at all; a type the pickers can't show
  // (a function's) is kept until another is picked.
  // A field's type as the pickers write one: a tref of trefs, or null.
  function typeSpecOf(t: Id): Top.TypeSpec | null {
    const n = node(t);
    if (n?.kind !== "tref") return null;
    const args = n.args.map(typeSpecOf);
    return args.every(Boolean) ? { target: n.target, args: args as Top.TypeSpec[] } : null;
  }

  function typePicker(id: string, type: Id, names: Names, current: Id | null, changed: () => void, none?: string, variant?: Id) {
    // The program's own types before the library's, and a name both have
    // marked on the library's (E217).
    const all = Top.typeHeads(doc().code, type, variant), mine = (x: { target: Id }) => LIBRARY.code.nodes[x.target]?.kind !== "def";
    const heads = [...all.filter(mine), ...all.filter((x) => !mine(x))];
    const label = (x: { target: Id }) => {
      const n = names[x.target] ?? x.target;
      return !mine(x) && heads.some((y) => y !== x && (names[y.target] ?? y.target) === n) ? `${n} · library` : n;
    };
    const specOf = (t: Id): Top.TypeSpec | null => {
      const n = node(t);
      if (n.kind !== "tref") return null;
      const args = n.args.map(specOf);
      return args.every(Boolean) ? { target: n.target, args: args as Top.TypeSpec[] } : null;
    };
    const kept = current ? specOf(current) : null;
    const one = (at: Top.TypeSpec | null, sid: string | undefined, top: boolean): { el: HTMLElement; spec: () => Top.TypeSpec | null } => {
      const odd = top && current && !kept ? typeText(current, names) : null;
      const select = h("select", sid ? { id: sid } : { "aria-label": "argument" },
        top && none ? h("option", { value: "none", selected: !current }, none) : null,
        odd ? h("option", { value: "kept", selected: true }, odd) : null,
        ...heads.map((x, i) => h("option", { value: String(i), selected: !odd && at?.target === x.target }, label(x)))) as HTMLSelectElement;
      if (!at && !odd && !(top && none)) select.value = "0";
      const args = h("div", { class: "type-args" });
      let parts: { el: HTMLElement; spec: () => Top.TypeSpec | null }[] = [];
      const fill = (given: Top.TypeSpec[]) => {
        const head = heads[Number(select.value)];
        parts = head ? Array.from({ length: head.arity }, (_, i) => one(given[i] ?? null, undefined, false)) : [];
        args.replaceChildren(...parts.map((p) => p.el));
      };
      fill(at?.args ?? []);
      select.addEventListener("change", (e) => { e.stopPropagation(); fill([]); changed(); });
      return {
        el: h("div", { class: "type-pick" }, select, args),
        spec: () => {
          const head = heads[Number(select.value)];
          if (!head) return null;
          const xs = parts.map((p) => p.spec());
          return xs.every(Boolean) ? { target: head.target, args: xs as Top.TypeSpec[] } : null;
        },
      };
    };
    return one(kept, id, true);
  }

  // Run a top-level edit; `then` adjusts what's shown once it's in.
  // A call typed of a name nothing has yet (E180): a definition of that
  // name, its inputs named after what the call gives it (a name typed there,
  // or in1, in2…), its body a hole. The typed text stays, and reads now.
  function makeNamed(info: T.Info, name: string): HTMLElement {
    const ins = T.callInputs(ui.query, name) ?? [];
    // A name typed there, or in1, in2… as Make a function names them: one
    // word, so it reads without ‹ › (I143).
    const named = ins.map((x, i) => /^[\p{L}_][\p{L}\p{N}_' ]*$/u.test(x) && !ins.slice(0, i).includes(x));
    const unnamed = named.filter((n) => !n).length;
    let k = 0;
    const params = ins.map((x, i) => (named[i] ? x : unnamed > 1 ? `in${++k}` : "in"));
    const b = h("button", { class: "btn", type: "button" }, `Make a definition named ${name}`);
    b.title = `${name}(${params.join(", ")}), its body a hole to fill later; what's typed here then reads`;
    b.addEventListener("click", () => {
      const keep = ui.query, at = ui.selected, was = doc();
      runTop(info, Top.newDefinition(doc().code, doc().names.short, name, { kind: "function", params }));
      if (doc() === was) return;
      // Back at the hole it was typed in, the typed text kept.
      ui.selected = at;
      ui.query = keep;
      ui.note = `Made ${name}(${params.join(", ")}), its body a hole to fill later. Enter fills this one with what's typed.`;
      render();
      const f = document.getElementById("f-query") as HTMLInputElement | null;
      f?.focus();
    });
    return b;
  }

  function runTop(info: T.Info, r: Top.Top, then?: (r: Extract<Top.Top, { ok: true }>) => void) {
    // Before drawing: drawn first, a deleted definition would still be the
    // open one, with its nodes gone.
    applyT(topT(info, r), r.ok && then ? () => then(r) : undefined);
  }

  // Adds one of several (a type's cases, a case's fields): what it is added
  // to stays selected, with the cursor in the field for the next one's name.
  function addOn(e: T.LooseEdit, field: string) {
    const at = ui.selected;
    if (!applyT(e)) return;
    ui.selected = at;
    render();
    document.getElementById(field)?.focus();
  }

  const row = (...kids: Kid[]) => h("div", { class: "srow" }, ...kids);
  const pick = (id: Id, label: string, detail?: string) => h("button", { class: "slink", type: "button", "data-act": "goto-node", "data-target": id }, label, detail ? h("span", { class: "opt-d" }, ` ${detail}`) : null);

  // An interface's implementations (INTERFACES.md): the ones there are, and
  // one to write for a type that has none.
  function implementFor(r: ReturnType<typeof T.implement>) {
    applyT(r, () => { if (r.ok) { ui.back = [ui.def]; ui.def = r.code.defs.at(-1)!; } }, undefined, r.ok ? r.pin : undefined);
  }
  function implementButton(info: T.Info, iface: Id, type: Type, label: string): HTMLElement {
    const r = T.implement(doc().code, doc().names.short, info, iface, type);
    return edit(label, "A definition of the interface's record at this type, a hole for each operation", r, () => implementFor(r));
  }

  // A data type's side: each interface, and how this type does it or a
  // button to write how.
  function interfacesOfType(info: T.Info, names: Names): HTMLElement {
    const type: Type = { t: "con", id: ui.def, args: [] }, dname = names[ui.def] ?? "this type";
    const out = h("div", {}, head("Interfaces", { file: "code", tip: `An interface is a set of operations, like Trig's sin and cos. Implementing one for ${dname} defines each operation at ${dname}; the operation then works on a ${dname} wherever it's used.` }));
    for (const iface of T.interfaces(doc().code)) {
      const d = info.implementations?.get(implementationKey(iface, type));
      // Worked out when clicked, not on every draw: one per interface cost a
      // whole check each, 0.4 s a draw of a new type (E196).
      const go = d ? null : h("button", { class: "btn", type: "button", title: "A definition of the interface's record at this type, a hole for each operation" }, "Implement");
      go?.addEventListener("click", () => implementFor(T.implement(doc().code, doc().names.short, info, iface, type)));
      out.append(row(d ? pick(d, names[iface] ?? iface, `by ${names[d] ?? d}`) : h("span", {}, names[iface] ?? iface), go));
    }
    return out;
  }

  function implementationsPanel(info: T.Info, names: Names): HTMLElement {
    const iface = ui.def, dname = names[iface] ?? "this interface";
    const out = h("div", {}, head("Implementations", { file: "code", tip: `How a type does ${dname}: a definition of its record at that type, a hole for each operation. Uses of ${dname}'s operations at that type then call it directly.` }));
    const have = [...(info.implementations ?? new Map<string, Id>())].filter(([k]) => k.startsWith(`${iface}|`)).map(([, d]) => d);
    if (!have.length) out.append(h("p", { class: "hint" }, "None"));
    for (const d of have) out.append(row(pick(d, names[d] ?? d, T.typeOf(info, d, names) ?? "")));
    const types = T.implementable(doc().code, info, iface);
    if (!types.length) return out;
    const sel = h("select", { id: "f-implement" }, ...types.map((t, i) => h("option", { value: String(i) }, typeName(info, t, names)))) as HTMLSelectElement;
    const go = h("button", { class: "btn", type: "button" }, "Implement");
    go.addEventListener("click", () => implementFor(T.implement(doc().code, doc().names.short, info, iface, types[+sel.value])));
    out.append(h("label", { class: "field", for: "f-implement" }, h("span", {}, "Type"), sel), h("div", { class: "acts" }, go));
    return out;
  }

  // What an interface's operation takes, (a) or (a, a), and what it gives.
  function operationPickers(a: Id, names: Names, inputs = 1, gave: Id = a) {
    const an = names[a] ?? "a";
    const takes = h("select", { id: "f-op-takes" }, ...[1, 2].map((k) => h("option", { value: String(k), selected: k === inputs }, `(${Array(k).fill(an).join(", ")})`))) as HTMLSelectElement;
    const gives = h("select", { id: "f-op-gives" }, ...([[a, an], [BOOL, "Bool"], [STRING, "Text"], [NUMBER, "Float64"]] as [Id, string][]).map(([v, l]) => h("option", { value: v, selected: v === gave }, l))) as HTMLSelectElement;
    return { takes, gives };
  }

  // A data type's words, or an effect's: an effect's cases are operations,
  // and their fields are what each is given.
  function words(type: Id) {
    const effect = !!(defBody(type) as { effect?: true } | null)?.effect;
    return effect ? { effect, case: "operation", cases: "operations", field: "input", fields: "inputs" } : { effect, case: "case", cases: "cases", field: "field", fields: "fields" };
  }
  const cap = (s: string) => s[0].toUpperCase() + s.slice(1);

  function structurePanel(info: T.Info, names: Names): HTMLElement | null {
    const code = doc().code, sh = doc().names.short;
    const sel = ui.selected ?? ui.def;
    const n = node(sel);
    const body = defBody(ui.def);
    const own = ownDefs();
    const dname = names[ui.def] ?? "this definition";
    const out = h("div", { class: "structure" });

    if (sel === ui.def && body?.kind === "typedef" && body.interface) {
      // An interface's operations are its record's fields, each a function
      // of its type a (INTERFACES.md).
      const variant = body.variants[0], a = body.params[0];
      out.append(head("Operations", { file: "code", tip: `Every implementation of ${dname} gets a hole for a new operation.` }));
      for (const f of get(code, variant, "variant").fields) {
        const r = Top.removeField(code, sh, variant, f);
        out.append(row(pick(f, names[f] ?? "operation", typeText(get(code, f, "field").type, names)), edit("×", "Remove operation", r, () => runTop(info, r), "btn mini")));
      }
      const c = textField("f-new-op", "New operation", "its name");
      const { takes, gives } = operationPickers(a, names);
      const add = h("button", { class: "btn", type: "button" }, "Add operation");
      add.addEventListener("click", () => runTop(info, Top.addOperation(code, sh, ui.def, c.input.value, +takes.value, gives.value === a ? null : gives.value)));
      c.input.addEventListener("keydown", (e) => { if (e.key === "Enter") add.click(); });
      out.append(c.el, h("label", { class: "field", for: "f-op-takes" }, h("span", {}, "Takes"), takes), h("label", { class: "field", for: "f-op-gives" }, h("span", {}, "Gives"), gives), h("div", { class: "acts" }, add), implementationsPanel(info, names));
    } else if (sel === ui.def && body?.kind === "typedef") {
      // How it's stored, when the program writes representations for it:
      // the compiler's choice for what main does, shown and never asked for
      // (REPRESENTATIONS.md; Ersagun 2026-10-30: "I want the compiler to choose").
      const st = T.storedAs(code, info, names, ownDefs(), ui.def, defNamed("main") ?? null);
      if (st) out.append(head("Stored as", { tip: `The compiler's choice when main runs: the cheapest for the jobs main uses (${st.jobs.map((j) => names[j] ?? j).join(", ")}).` }), h("p", { class: "hint stored" }, st.rep));
      // `unique` (model.ts): kept apart from a type of the same shape when
      // hashed. Shown, not set here: it is written in text (E209).
      if (body.unique) out.append(row(h("span", { title: "Kept apart from any other type of the same shape when the program is hashed, as Unison's unique type is" }, "Unique"), h("span", { class: "opt-d" }, ` “${body.unique}”`)));
      // An effect is a data type whose cases are operations: the same panel,
      // in its words.
      const w = words(ui.def);
      if (!body.row) out.append(typeParams(info, names, ui.def, body.params, w.effect ? "effect" : "type"));
      // Pure (L69d2): a host's function of its inputs, in no row.
      if (w.effect && !body.row) {
        const cb = h("input", { id: "f-pure", type: "checkbox", checked: !!body.pure }) as HTMLInputElement;
        cb.addEventListener("change", () => runTop(info, Top.setPure(code, sh, ui.def, cb.checked)));
        out.append(h("label", { class: "field check", for: "f-pure", title: body.pure ? "Its operations are in no row: the program's host answers them (hosts/js.js), on your word that each is a function of its inputs, as a hash or a parser is. A test may still answer them with a match." : "Only if every operation is a function of its inputs that the host answers (a hash, a parser): it then leaves every row. Never the clock, files, the network or randomness." }, cb, h("span", {}, "Pure")));
      }
      out.append(head(cap(w.cases), { file: "code", tip: body.effect
        ? "Calling an operation performs it; a match on the computation that performs it handles it, one case per operation, and every such match gets a case for a new one. Select an operation to give it inputs and say what it gives back."
        : "Every match and fold over this type gets an arm for a new case, with a hole to fill. Select a case to give it fields." }));
      for (const v of body.variants) {
        const fs = get(code, v, "variant").fields;
        out.append(row(pick(v, names[v] ?? w.case, fs.length ? `(${fs.map((f) => names[f] ?? w.field).join(", ")})` : ""),
          edit("×", `Remove ${w.case}`, { ok: true }, () => runTop(info, Top.removeCase(code, sh, ui.def, v)), "btn mini")));
      }
      const c = textField("f-new-case", `New ${w.case}`, "its name");
      const add = h("button", { class: "btn", type: "button" }, `Add ${w.case}`);
      // The type stays selected, so the next case is typed straight after
      // (E183); select a case to give it fields.
      add.addEventListener("click", () => addOn(T.addCase(code, sh, info, ui.def, c.input.value, []), "f-new-case"));
      c.input.addEventListener("keydown", (e) => { if (e.key === "Enter") add.click(); });
      out.append(c.el, h("div", { class: "acts" }, add));
      // The steps of an effect (L229): a derived type and handler, made once.
      if (body.effect) {
        const r = Top.makeSteps(code, sh, ui.def);
        out.append(h("div", { class: "acts" }, edit(`Make steps of ${dname}`, `A Steps of ${dname} type and a steps of ${dname} function that runs a computation to its next operation`, r, () => runTop(info, r))));
      }
      if (!body.effect && !body.params.length) out.append(interfacesOfType(info, names));
    } else if (sel === ui.def && isPublished(ui.def)) {
      // A published definition is read-only; copying it in is how you change it.
      const r = T.copyIntoProgram(code, sh, info, ui.def, dname);
      out.append(head("Published", { tip: "Named by its content, so it can't change. Copy it into this program to edit your own version; this program's calls switch to the copy." }),
        h("p", { class: "hint" }, `${ui.def.slice(0, 9)}…`),
        h("div", { class: "acts" }, edit("Copy into my program", "A copy of your own, used by this program", r, () => { if (r.ok) { ui.def = r.select!; ui.back = []; applyT(r); } })));
      return out;
    } else if (sel === ui.def) {
      out.append(pinRow(info, dname));
      // A way of an interface's operation (E210): which, what it costs, and
      // back to an ordinary definition.
      const way = fieldWayOf(code.nodes, ui.def);
      if (way) {
        const cost = (node(ui.def) as NodeOf<"def">).cost;
        const iface = info.owner.get(way);
        const ci = h("input", { id: "f-way-cost", type: "number", min: "0", step: "1", value: cost == null ? "" : String(cost), placeholder: "1", autocomplete: "off" }) as HTMLInputElement;
        ci.addEventListener("change", () => runTop(info, Top.setWay(code, sh, ui.def, { cost: ci.value.trim() === "" ? null : Number(ci.value) })));
        out.append(head(["Way of ", pick(way, names[way] ?? "an operation"), iface ? " · " : "", iface ? pick(iface, names[iface] ?? "its interface") : ""], { file: "code" }),
          h("label", { class: "field", for: "f-way-cost", title: "What it costs besides what it uses (the usual is 1): the compiler takes the cheapest way that ends in what an implementation gives" }, h("span", {}, "Cost"), ci),
          h("div", { class: "acts" }, edit("Make ordinary", `No longer a way of ${names[way] ?? "the operation"}: a definition like any other`, { ok: true }, () => runTop(info, Top.setWay(code, sh, ui.def, null)))));
      }
      // An implementation: how each operation is worked out, the
      // compiler's pick, shown and never asked for (WAYS.md step 5, L96;
      // Ersagun 2026-10-30: "I want the compiler to choose").
      const picks = T.waysOfImplementation(code, ui.def);
      if (picks?.some((p) => !p.given || p.way)) {
        out.append(head("Ways chosen", { tip: "The compiler's pick: the cheapest way that ends in what this implementation gives. An operation left to its ways is worked out from the others, and a way can beat one written here when it costs less." }));
        for (const p of picks) out.append(row(pick(p.field, names[p.field] ?? "operation",
          p.missing ? "missing: no way ends in what it gives" : p.way ? `by ${names[p.way] ?? "a way"}${p.given ? " (cheaper than written)" : ""}` : "as written")));
      }
      // Where it can run, the compiler's answer (L22a, REVIEW-2026-10-22b
      // §5): a profile is told, never asked for, as an effect is.
      const where = whereRuns(ui.def);
      out.append(head("Build targets", { tip: "Where the compiler can build it. The evaluator and compiled JavaScript run everything. A GPU shader holds numbers, Bools and records of them, and nothing that may not finish; WebAssembly and C hold data on a heap too." }));
      if (where === undefined) {
        // Told from types at once (L22b, profiles.ts), while the compiler
        // works out its own answer: a definition that takes or gives what a
        // shader can't hold, or calls one, can't run on the GPU.
        const told = gpuRefusals(code, info, names, ownDefs()).get(ui.def);
        if (told) out.append(row(h("span", { class: "key" }, "GPU shader"), h("span", { class: "opt-d" }, ` no: ${dname} ${told}`)));
        out.append(h("p", { class: "hint", role: "status", title: told ? "The GPU answer is read off its type; the compiler is checking the rest" : undefined }, told ? "Checking the rest…" : "Checking…"));
      }
      else if (where === "failed") out.append(h("p", { class: "hint", title: "The compiler stopped before it could say" }, "Unknown"));
      else {
        const said = (why: string | null) => (why === null ? "yes" : `no: ${dname} ${why}`);
        out.append(row(h("span", { class: "key" }, "GPU shader"), h("span", { class: "opt-d" }, ` ${said(where.gpu)}`)),
          row(h("span", { class: "key" }, "WebAssembly, C"), h("span", { class: "opt-d" }, ` ${said(where.native)}`)),
          row(h("span", { class: "key" }, "JavaScript"), h("span", { class: "opt-d" }, " yes")));
      }
      const params = body?.kind === "lambda" ? body.params : [];
      out.append(head("Inputs", { file: "code", tip: params.length ? "Every call gets a hole for a new input, so none is missing an argument." : body?.kind === "lambda" ? "None, so it's an action: run where it's called, each time." : "None, so it's a value: computed once. Adding an input makes it a function." }));
      if (!params.length) {
        out.append(h("p", { class: "hint" }, body?.kind === "lambda" ? "None · action" : "None · value"));
        // One into the other (E181): symbols() everywhere becomes symbols.
        if (body && body.kind !== "typedef" && !(body.kind === "lambda" && body.results?.length)) {
          const turn = h("button", { class: "btn", type: "button" }, body.kind === "lambda" ? "Make value" : "Make action");
          turn.title = body.kind === "lambda" ? `Computed once; its calls ${dname}() read ${dname}` : `Run where it's called; its reads call ${dname}()`;
          turn.addEventListener("click", () => runTop(info, Top.toggleValue(code, sh, ui.def)));
          out.append(h("div", { class: "acts" }, turn));
        }
      }
      params.forEach((p) => out.append(paramRow(info, names, p)));
      const c = textField("f-new-input", "New input", "name");
      const add = h("button", { class: "btn", type: "button" }, "Add input");
      add.addEventListener("click", () => runTop(info, Top.addParameter(code, sh, ui.def, c.input.value)));
      c.input.addEventListener("keydown", (e) => { if (e.key === "Enter") add.click(); });
      out.append(c.el, h("div", { class: "acts" }, add));
    } else if (n?.kind === "binder" && body?.kind === "lambda" && body.params.includes(sel)) {
      out.append(head(["Input of ", pick(ui.def, dname)], { file: "code" }), paramRow(info, names, sel));
      return out;
    } else if (innerLambda(sel)) {
      const lam = innerLambda(sel)!;
      out.append(head("Inputs", { file: "code", tip: "What it's passed to has to take the new inputs, or the edit is refused." }));
      if (!lam.params.length) out.append(h("p", { class: "hint" }, "None"));
      lam.params.forEach((p) => out.append(paramRow(info, names, p, lam.id)));
      const c = textField("f-new-input", "New input", "name");
      const add = h("button", { class: "btn", type: "button" }, "Add input");
      add.addEventListener("click", () => runTop(info, Top.addParameter(code, sh, lam.id, c.input.value)));
      c.input.addEventListener("keydown", (e) => { if (e.key === "Enter") add.click(); });
      out.append(c.el, h("div", { class: "acts" }, add));
      return out;
    } else if (n?.kind === "binder" && innerLambda(inputOf(sel))) {
      out.append(head("Input", { file: "code" }), paramRow(info, names, sel, inputOf(sel)!));
      return out;
    } else if (n?.kind === "variant") {
      const type = info.owner.get(sel)!;
      const w = words(type);
      out.append(head(cap(w.fields), { file: "code", tip: w.effect ? "Every call of it gets a hole for a new input, and every case that handles it a name." : "Every place that makes this case gets a hole for a new field, and every arm for it a name." }));
      const fs = n.fields;
      if (!fs.length) out.append(h("p", { class: "hint" }, w.effect ? "None" : "None · constant"));
      // A field several cases share (L168): which others have it (E227).
      const td = node((node(type) as NodeOf<"def">).body!) as NodeOf<"typedef">;
      const rootOf = (f: Id) => (node(f) as NodeOf<"field">).same ?? f;
      const sharers = (f: Id) => td.variants.filter((v) => v !== sel && (node(v) as NodeOf<"variant">).fields.some((x) => rootOf(x) === rootOf(f)));
      for (const f of fs) {
        const others = w.effect ? [] : sharers(f);
        out.append(row(pick(f, names[f] ?? w.field, typeText(get(code, f, "field").type, names)),
          others.length ? h("span", { class: "chip", title: `The same field: .${names[f] ?? w.field} reads and sets it on any of these cases` }, `also in ${others.map((v) => names[v] ?? v).join(", ")}`) : null,
          edit("×", `Remove ${w.field}`, Top.removeField(code, sh, sel, f), () => runTop(info, Top.removeField(code, sh, sel, f)), "btn mini")));
      }
      const c = textField("f-new-field", `New ${w.field}`, "its name");
      const t = typePicker("f-new-field-type", type, names, null, () => {}, undefined, w.effect ? sel : undefined);
      const add = h("button", { class: "btn", type: "button" }, `Add ${w.field}`);
      // The case stays selected, so the next field is typed straight after,
      // and a name half typed is this case's, not the next one's (I4044).
      c.input.dataset.for = sel;
      add.addEventListener("click", () => { const sp = t.spec(); if (sp) addOn(topT(info, Top.addField(code, sh, type, sel, c.input.value, sp)), "f-new-field"); });
      c.input.addEventListener("keydown", (e) => { if (e.key === "Enter") add.click(); });
      // Or another case's field, the same one (L168, E227): one not here yet,
      // that isn't itself another's.
      const mine = new Set(fs.map(rootOf));
      const theirs = w.effect ? [] : td.variants.filter((v) => v !== sel).flatMap((v) => (node(v) as NodeOf<"variant">).fields.filter((f) => !(node(f) as NodeOf<"field">).same && !mine.has(f)).map((f) => [v, f] as const));
      const same = theirs.map(([v, f]) => {
        const spec = typeSpecOf(get(code, f, "field").type);
        const r = spec ? Top.addField(code, sh, type, sel, names[f] ?? "field", spec) : { ok: false as const, reason: "its type can't be written here" };
        const shared: Top.Top = r.ok ? (() => { const made = (r.code.nodes[sel] as NodeOf<"variant">).fields.at(-1)!; return { ...r, code: { ...r.code, nodes: withNodes(r.code.nodes, { [made]: { ...(r.code.nodes[made] as NodeOf<"field">), same: f } }) }, note: `${r.note} It is ${names[v] ?? v}'s ${names[f] ?? "field"}, the same one: .${names[f] ?? "field"} reads it on either case.` }; })() : r;
        return edit(`${names[f] ?? "field"}, as ${names[v] ?? v}'s`, `The same field as ${names[v] ?? v}'s ${names[f] ?? "field"} (${typeText(get(code, f, "field").type, names)})`, shared, () => runTop(info, shared));
      });
      out.append(c.el, h("label", { class: "field", for: "f-new-field-type" }, h("span", {}, "Type"), t.el), h("div", { class: "acts" }, add),
        same.length ? h("div", { class: "acts" }, h("span", { class: "hint", title: "Another case's field, the same one: reading it works on either case" }, "Shared:"), ...same) : "");
      if (w.effect) {
        // What the handler answers it with: the value the call gives back.
        const now = n.returns ? typeText(n.returns, names) : null;
        const r = typePicker("f-returns", type, names, n.returns ?? null, () => {
          const sp = r.spec();
          if (sp || (r.el.querySelector("select") as HTMLSelectElement).value === "none") runTop(info, Top.setReturns(code, sh, sel, sp));
        }, "nothing: it never returns", sel);
        out.append(h("label", { class: "field", for: "f-returns", title: now ? `A call of ${names[sel] ?? "it"} is worth the ${now} its handler answers with` : `Like abort: performing ${names[sel] ?? "it"} ends what performs it, and the handler's case gives the result instead` }, h("span", {}, "Gives back"), r.el));
        // Answered later (ANSWERED-LATER.md): the case gets the rest too.
        if (n.returns) {
          const cb = h("input", { id: "f-later", type: "checkbox", checked: !!n.later }) as HTMLInputElement;
          cb.addEventListener("change", () => runTop(info, Top.setLater(code, sh, sel, cb.checked)));
          out.append(h("label", { class: "field check", for: "f-later", title: `Its handler's case also gets the rest of the computation, written ${names[sel] ?? "it"}(…) with rest, to resume once, now or later, or drop. A generator's yield, a page's fetch.` }, cb, h("span", {}, "Answered later")));
        }
      }
      // Private (L79, E209): the program that declares the type builds it;
      // a program using the type builds one with its functions.
      if (!w.effect && !(defBody(type) as NodeOf<"typedef"> | null)?.interface) {
        const cb = h("input", { id: "f-private", type: "checkbox", checked: !!n.private }) as HTMLInputElement;
        cb.addEventListener("change", () => runTop(info, Top.setPrivate(code, sh, sel, cb.checked)));
        out.append(h("label", { class: "field check", for: "f-private", title: `Only this program builds a ${names[sel] ?? "case"}: a program that uses ${names[type] ?? "the type"} builds one with this program's functions, so they can keep a rule (a sorted list, a checked range). Others still read and match it.` }, cb, h("span", {}, "Private")));
      }
      // An operation's own type, fresh at each call (`await : Ticket a → a`).
      if (w.effect) out.append(typeParams(info, names, type, n.params ?? [], "operation", sel));
      out.append(h("div", { class: "acts" }, edit(`Remove ${w.case}`, `Remove this ${w.case} from the ${w.effect ? "effect" : "type"}`, Top.removeCase(code, sh, type, sel), () => runTop(info, Top.removeCase(code, sh, type, sel), () => { ui.selected = null; }), "btn danger")));
      return out;
    } else if (n?.kind === "field" && (defBody(info.owner.get(sel) ?? "") as { interface?: true } | null)?.interface) {
      // An interface's operation: what it takes and gives (BACKLOG E142).
      const iface = info.owner.get(sel)!, td = defBody(iface) as NodeOf<"typedef">, a = td.params[0];
      const was = code.nodes[n.type] as NodeOf<"tfun">;
      const gave = (code.nodes[was.result] as NodeOf<"tref">).target;
      const { takes, gives } = operationPickers(a, names, was.params.length, gave);
      const change = h("button", { class: "btn", type: "button" }, "Change");
      change.addEventListener("click", () => runTop(info, Top.setOperation(code, sh, iface, sel, +takes.value, gives.value === a ? null : gives.value)));
      const variant = td.variants[0];
      out.append(head(["Operation of ", pick(iface, names[iface] ?? "the interface")], { file: "code", tip: "An implementation's part for it becomes a hole when what it takes or gives changes." }),
        h("label", { class: "field", for: "f-op-takes" }, h("span", {}, "Takes"), takes), h("label", { class: "field", for: "f-op-gives" }, h("span", {}, "Gives"), gives),
        h("div", { class: "acts" }, change, edit("Remove operation", `Remove it from ${names[iface] ?? "the interface"}`, Top.removeField(code, sh, variant, sel), () => runTop(info, Top.removeField(code, sh, variant, sel), () => { ui.selected = iface; }), "btn danger")));
      // Its ways (WAYS.md, E210): definitions that compute it from the
      // interface's other operations, so an implementation can leave it to
      // them; the compiler picks the cheapest that ends in what's given.
      const op = names[sel] ?? "it", ways = code.defs.filter((d) => (code.nodes[d] as NodeOf<"def">).way === sel);
      out.append(head("Ways", { file: "code", tip: `A way computes ${op} from ${names[iface] ?? "the interface"}'s other operations, so an implementation can leave it to its ways.` }));
      if (!ways.length) out.append(h("p", { class: "hint" }, "None"));
      for (const d of ways) { const cost = (code.nodes[d] as NodeOf<"def">).cost; out.append(row(pick(d, names[d] ?? "a way", cost != null ? `cost ${cost}` : ""))); }
      const wc = textField("f-new-way", "New way", "its name, or one is made");
      const addWay = h("button", { class: "btn", type: "button" }, "Add way");
      addWay.addEventListener("click", () => runTop(info, Top.addWay(code, sh, iface, sel, wc.input.value), (r) => { ui.back = [ui.def]; ui.def = r.select; ui.selected = null; }));
      wc.input.addEventListener("keydown", (e) => { if (e.key === "Enter") addWay.click(); });
      out.append(wc.el, h("div", { class: "acts" }, addWay));
      return out;
    } else if (n?.kind === "field") {
      const variant = nodesOfKindIn(code.nodes, "variant").find((v) => v.kind === "variant" && v.fields.includes(sel)) as NodeOf<"variant">;
      const type = info.owner.get(sel)!;
      const t = typePicker("f-field-type", type, names, n.type, () => { const sp = t.spec(); if (sp) runTop(info, Top.setFieldType(code, sh, sel, sp)); });
      const w = words(type);
      out.append(head([`${cap(w.field)} of `, pick(variant.id, names[variant.id] ?? `a ${w.case}`)], { file: "code" }),
        h("label", { class: "field", for: "f-field-type" }, h("span", {}, "Type"), t.el),
        h("div", { class: "acts" }, edit(`Remove ${w.field}`, `Remove it from the ${w.case}`, Top.removeField(code, sh, variant.id, sel), () => runTop(info, Top.removeField(code, sh, variant.id, sel), () => { ui.selected = variant.id; }), "btn danger")));
      return out;
    } else return null;

    const del = own.length > 1 ? once(`delete ${ui.def}`, () => Top.deleteDefinition(code, sh, ui.def)) : { ok: false as const, reason: "it's the program's only definition" };
    // What opens next is the program's own: the one after it in the list, or
    // before it. The edit's pick could be the library's Console (I4036).
    const at = own.indexOf(ui.def), beside = own[at + 1] ?? own[at - 1];
    // Duplicating checks the whole program, so it's worked out on the click.
    const typeDef = code.nodes[(code.nodes[ui.def] as NodeOf<"def">).body ?? ""]?.kind === "typedef";
    const dup = () => { const r = T.duplicate(code, sh, info, ui.def); if (r.ok) { ui.def = r.select!; ui.back = []; } applyT(r); };
    // A function used in one place goes inside it, as a let (E251); the
    // let's Make it a definition brings it out again.
    const inside = once(`inside ${ui.def}`, () => T.insideOf(code, ui.def));
    const putIn = () => { const r = T.putInside(code, sh, info, ui.def); if (r.ok) { ui.def = r.select!; ui.selected = null; ui.back = []; } applyT(r); };
    // Who uses it, each opening at the use (I4070).
    const uses = once(`uses ${ui.def}`, () => usedBy(code, own, ui.def));
    if (uses.length) out.append(h("details", { class: "alts" }, h("summary", {}, `Used by ${uses.length}`),
      ...uses.map((u) => { const k = uses.filter((x) => x.def === u.def); return h("button", { class: "slink", type: "button", "data-act": "goto-stop", "data-def": u.def, "data-target": u.at }, names[u.def] ?? "a definition", k.length > 1 ? h("span", { class: "opt-d" }, ` ${k.indexOf(u) + 1} of ${k.length}`) : null); })));
    out.append(h("div", { class: "acts" },
      "host" in inside ? edit(`Put inside ${names[inside.host] ?? "its one use"}`, `${dname} as a let in ${names[inside.host] ?? "the definition using it"}, the one place it's used: the same meaning, one definition fewer. Undo puts it back`, { ok: true }, putIn) : null,
      edit(`Duplicate ${dname}`, "A copy to change, next to it; the original stays as it is", typeDef ? { ok: false, reason: "the copy's cases would share the original's names: make a new type with + New definition" } : { ok: true }, dup),
      edit(`Delete ${dname}`, "Delete this definition", del, () => runTop(info, del, () => { ui.def = beside; ui.selected = null; ui.back = []; }), "btn danger")));
    return out;
  }

  // A data type's, an effect's or an operation's type parameters (E198):
  // each removable while no type names it, and a new one added by name (a,
  // then b, … when none is given). Selecting one renames it.
  function typeParams(info: T.Info, names: Names, type: Id, params: Id[], what: "type" | "effect" | "operation", variant?: Id): HTMLElement {
    const code = doc().code, sh = doc().names.short;
    const whose = names[variant ?? type] ?? `this ${what}`;
    const out = h("div", {}, head("Type parameters", { file: "code", tip: what === "operation" ? "Fresh at each call. With none, its inputs and what it gives back use the effect's types." : `A type parameter makes ${whose} generic, like List a. With none, it holds the same types wherever it's used.` }));
    if (!params.length) out.append(h("p", { class: "hint" }, "None"));
    for (const p of params) {
      const r = Top.removeTypeParameter(code, sh, type, p);
      out.append(row(pick(p, names[p] ?? "a"), edit("×", "Remove type parameter", r, () => runTop(info, r), "btn mini")));
    }
    const id = variant ? "f-new-op-param" : "f-new-type-param";
    const c = textField(id, "New type parameter", "a lower-case name, or a, b, … if empty");
    const add = h("button", { class: "btn", type: "button" }, "Add type parameter");
    add.addEventListener("click", () => runTop(info, Top.addTypeParameter(code, sh, type, c.input.value, variant)));
    c.input.addEventListener("keydown", (e) => { if (e.key === "Enter") add.click(); });
    out.append(c.el, h("div", { class: "acts" }, add));
    return out;
  }

  function paramRow(info: T.Info, names: Names, p: Id, of: Id = ui.def) {
    const code = doc().code, sh = doc().names.short;
    const mv = (by: -1 | 1) => once(`move ${of} ${p} ${by}`, () => Top.moveParameter(code, sh, of, p, by));
    const rm = once(`remove ${of} ${p}`, () => Top.removeParameter(code, sh, of, p, true));
    return row(pick(p, names[p] ?? "input"),
      edit("↑", "Move earlier", mv(-1), () => runTop(info, mv(-1)), "btn mini"),
      edit("↓", "Move later", mv(1), () => runTop(info, mv(1)), "btn mini"),
      // A used input can go too: its uses become holes, to fill or clear.
      edit("×", once(`used ${p}`, () => T.usesOf(code, p).length) ? "Remove input: where it's used becomes a hole" : "Remove input", rm, () => runTop(info, rm, (r) => { ui.selected = r.select !== of ? r.select : of === ui.def ? null : of; }), "btn mini"));
  }

  // A function written inside a body, (x) => …, passed to map or keep say:
  // not a definition's own, and not a let (a function applied right where it
  // is written, drawn as dots). Its inputs are edited like a definition's.
  function innerLambda(id: Id | null): NodeOf<"lambda"> | null {
    const n = id ? node(id) : null;
    if (n?.kind !== "lambda" || n.id === defBody(ui.def)?.id) return null;
    return nodeValues(doc().code.nodes).some((c) => isCall(c) && c.fn === n.id) ? null : n;
  }
  const inputOf = (binder: Id) => nodeValues(doc().code.nodes).find((l) => l.kind === "lambda" && l.params.includes(binder))?.id ?? null;

  // The library's type (data, effect or interface) of that name, if any.
  function libraryTypeNamed(name: string): Id | undefined {
    return LIBRARY.code.defs.find((d) => LIBRARY.names[d] === name && (LIBRARY.code.nodes[d] as NodeOf<"def">).body !== undefined && LIBRARY.code.nodes[(LIBRARY.code.nodes[d] as NodeOf<"def">).body!]?.kind === "typedef");
  }

  // + New: a function (with its inputs), a value, or a data type.
  function newDefinitionForm(info: T.Info): HTMLElement {
    const name = textField("f-def-name", "Name", "");
    const kind = ui.newKind;
    const extra = kind === "function" ? textField("f-def-inputs", "Inputs", "a, b, … (none: an action)")
      : kind === "type" ? textField("f-def-case", "First case", "a name, e.g. circle")
      : kind === "effect" ? textField("f-def-case", "First operation", "a name, e.g. ask")
      : kind === "interface" ? textField("f-def-case", "First operation", "a name, e.g. sin") : null;
    const go = h("button", { class: "btn", type: "button" }, "Create");
    go.addEventListener("click", () => {
      const shape: Top.Shape = kind === "function" ? { kind, params: (extra!.input.value).split(",").map((x) => x.trim()).filter(Boolean) }
        : kind === "type" ? { kind, firstCase: extra!.input.value }
        : kind === "effect" || kind === "interface" ? { kind, firstOperation: extra!.input.value } : { kind: "value" };
      // A type named like one of the library's would read as either, in the
      // type pickers and in every message after (E217: clinic's own Event
      // beside std's). Renaming refuses it the same way (Top.nameClash).
      const lib = kind === "type" || kind === "effect" || kind === "interface" ? libraryTypeNamed(name.input.value.trim()) : null;
      if (lib) { ui.note = `Refused: the library has a type named ${name.input.value.trim()}${LIBRARY.comments[lib] ? ` (${LIBRARY.comments[lib].split(/[.:]/)[0]})` : ""}; two would read the same. Nothing changed.`; ui.refused = true; ui.touched = []; return render(); }
      runTop(info, Top.newDefinition(doc().code, doc().names.short, name.input.value, shape), (r) => {
        ui.back = [ui.def];
        ui.def = r.code.defs.at(-1)!;
        ui.selected = kind === "type" || kind === "effect" || kind === "interface" ? null : r.select;
        ui.mode = null;
      });
      // A type's next case, or an effect's or interface's next operation, is
      // typed straight after (I9106).
      if (!toFill() && !onePane()) (document.getElementById("f-new-case") ?? document.getElementById("f-new-op"))?.focus();
    });
    for (const f of [name, extra]) f?.input.addEventListener("keydown", (e) => { if (e.key === "Enter") go.click(); });
    return h("div", { class: "insp" },
      head("New definition", { file: "code", tip: kind === "function" ? "Function: takes inputs and gives back a value; with no inputs it's an action you can run."
        : kind === "value" ? "Value: one value, computed once."
        : kind === "type" ? "Data type: cases, each with fields, like an enum whose cases carry data."
        : kind === "interface" ? "Interface: operations a type can have, like Trig's sin and cos, written once for any type a; each type that implements it says what they do there."
        : "Effect: operations a computation can ask for. Calling one performs it; whoever runs the computation answers it with a match, one case per operation." }),
      seg("new-kind", kind, [["function", "Function"], ["value", "Value"], ["type", "Data type"], ["effect", "Effect"], ["interface", "Interface"]]),
      name.el, extra?.el ?? null,
      h("div", { class: "acts" }, go, h("button", { class: "btn", type: "button", "data-act": "new-def" }, "Cancel")));
  }
  return { implementButton, makeNamed, newDefinitionForm, pick, row, runTop, structurePanel, words };
}
