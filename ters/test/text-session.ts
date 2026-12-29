// An empty program for the text reader's tests, and a function's body read
// from text into it.
import { mkdtempSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { Session } from "../mcp/session.ts";

export function session() {
  const dir = mkdtempSync(join(tmpdir(), "round16-"));
  writeFileSync(join(dir, "code.json"), JSON.stringify({ defs: [], nodes: {} }));
  writeFileSync(join(dir, "names.default.json"), "{}");
  const s = new Session(dir);
  // A function's body from text: its view without ids, or why not.
  const fill = (name: string, params: string[], text: string) => {
    s.define(name, "function", params);
    try { s.replace(/□(#\w+)/.exec(s.view(name))![1], text); } catch (e) { return `refused: ${(e as Error).message}`; }
    // Without its signature, ids and the step ids in the left column.
    return s.view(name).replace(/#\w+/g, "").split("\n").filter((l) => !/ : /.test(l)).map((l) => l.replace(/^[0-9a-v]{4,5}\s+/, "").trim()).join("\n");
  };
  return { s, fill };
}
