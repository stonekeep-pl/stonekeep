/**
 * Functions of Python that nothing in the project names. Python has no `private` and no `export`: every
 * function of a module can be imported, so only a name that begins with an underscore (`_wyslij`,
 * `__policz`) says "nobody outside calls this", and only such functions and methods are judged. A name with
 * two underscores at both ends (`__init__`, `__str__`) is called by Python itself and is always in use.
 *
 * As for the other languages the test is the name, not the call: the name anywhere in any Python file of
 * the project keeps the function in use, as an identifier, inside a text (`getattr(self, "_wyslij")`, a
 * name of a task, a path in the settings) or in a comment. A decorator keeps it in use (a route, a task, a
 * signal, a fixture), and so does a file that reaches names by a text made at run time (`getattr`,
 * `globals()`, `__dict__`, `eval`).
 */
import { unnamed, type Candidate, type Mention } from '../unused.js';
import type { PyClass, PyDef, PyFile, PyStmt } from './ast.js';

/** A name the code computes: every private name of the file, and of a class the file names, may be meant. */
const COMPUTED =
  /\b(?:getattr|setattr|hasattr|globals|locals|vars|eval|exec|methodcaller|attrgetter)\s*\(|__dict__|__getattr(?:ibute)?__|\binspect\.|\bimportlib\b/;
const PRIVATE = /^_(?!_\w*__$)\w+$/;
const WORD = /\b_\w+\b/g;

export function unusedPython(
  files: readonly { file: string; text: string; tree: PyFile }[],
): Set<PyDef> {
  const candidates: Candidate<PyDef>[] = [];
  const own = new Set<string>();
  const classOf = new Map<PyDef, string>();
  const open: string[] = [];
  const openFiles = new Set<string>();
  for (const { file, text, tree } of files) {
    if (COMPUTED.test(text)) {
      open.push(text);
      openFiles.add(file);
    }
    const add = (node: PyDef, cls: PyClass | undefined): void => {
      if (!PRIVATE.test(node.name) || node.decorators.length > 0) return;
      candidates.push({
        node,
        name: node.name,
        file,
        from: node.start,
        to: node.end,
        isShared: true,
      });
      own.add(`${file}\u0000${node.nameSpan.start}`);
      if (cls) classOf.set(node, cls.name);
    };
    const visit = (body: readonly PyStmt[], cls: PyClass | undefined, depth: number): void => {
      if (depth > 40) return;
      for (const s of body) {
        if (s.kind === 'def') add(s, cls);
        else if (s.kind === 'class') visit(s.body, s, depth + 1);
        else if (s.kind === 'if') {
          visit(s.body, cls, depth + 1);
          visit(s.orelse, cls, depth + 1);
        } else if (s.kind === 'try') {
          visit(s.body, cls, depth + 1);
          for (const h of s.handlers) visit(h.body, cls, depth + 1);
          visit(s.orelse, cls, depth + 1);
        }
      }
    };
    visit(tree.body, undefined, 0);
  }
  if (candidates.length === 0) return new Set();
  const names = new Set(candidates.map((c) => c.name));
  const mentions: Mention[] = [];
  for (const { file, text } of files)
    for (const m of text.matchAll(WORD)) {
      const [name] = m;
      // `self.__policz` is written as it is declared; Python's own longer name for it is never written
      if (names.has(name) && !own.has(`${file}\u0000${m.index}`))
        mentions.push({ name, file, at: m.index });
    }
  const isOpen = (c: Candidate<PyDef>): boolean => {
    if (openFiles.has(c.file)) return true;
    const cls = classOf.get(c.node);
    return cls !== undefined && open.some((text) => new RegExp(`\\b${cls}\\b`).test(text));
  };
  return unnamed(
    candidates.filter((c) => !isOpen(c)),
    mentions,
  );
}
